import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Story } from 'effect/ui/testing';
import { snapshot } from '../../testing/fixtures.ts';
import { StudioRoute } from '../routes.ts';
import { lightOf } from './DeckLogo.ts';
import {
  DeckScreenMessage,
  DeckScreenNoDeps,
  casingHead,
  deckScale,
  deckZoom,
  paneWidth,
} from './DeckScreen.ts';
import { SavePrefs } from '../components/Prefs.ts';

const route = StudioRoute.Deck({ search: { mode: 'use', pane: 'library' } });

const start = Effect.gen(function* () {
  const s = yield* Story.make(DeckScreenNoDeps, { route });
  s.keepPending('snapshot');
  s.keepPending('link');
  return s;
});
/** The layout saved, as `prefs`. */
const saved = (s: Effect.Success<typeof start>, prefs: object) => {
  s.expectExact(SavePrefs);
  assert.deepStrictEqual(s.pending[0]?.command.args, { prefs });
  s.resolve(SavePrefs, undefined);
};

describe('DeckScreen', () => {
  it.effect('the handle drags the side column within bounds, and the width is kept', () =>
    Effect.gen(function* () {
      const s = yield* start;
      // What this browser saved before.
      s.loaded('prefs', { pane: 400 });
      // A move without a press does nothing.
      s.send(DeckScreenMessage.MovedResizer({ x: 100 }));
      assert.isNull(s.model.pane);
      // The column is on the right: dragging left 100 px widens it by 100.
      s.send(DeckScreenMessage.PressedResizer({ x: 1000 })).send(
        DeckScreenMessage.MovedResizer({ x: 900 }),
      );
      assert.strictEqual(s.model.pane, 500);
      s.send(DeckScreenMessage.MovedResizer({ x: -5000 }));
      assert.strictEqual(s.model.pane, paneWidth.max);
      s.send(DeckScreenMessage.MovedResizer({ x: 5000 }));
      assert.strictEqual(s.model.pane, paneWidth.min);
      // Saved once, when let go.
      s.send(DeckScreenMessage.ReleasedResizer());
      assert.isNull(s.model.drag);
      saved(s, { pane: paneWidth.min });
      s.send(DeckScreenMessage.PressedResizerKey({ key: 'ArrowLeft' }));
      assert.strictEqual(s.model.pane, paneWidth.min + 24);
      saved(s, { pane: paneWidth.min + 24 });
    }),
  );
});

describe('the deck size', () => {
  it.effect('the slider sets it within bounds, and it is kept', () =>
    Effect.gen(function* () {
      const s = yield* start;
      s.loaded('prefs', {});
      s.send(DeckScreenMessage.ChangedZoom({ zoom: 0.8 }));
      assert.strictEqual(s.model.zoom, 0.8);
      saved(s, { zoom: 0.8 });
      s.send(DeckScreenMessage.ChangedZoom({ zoom: 5 }));
      assert.strictEqual(s.model.zoom, deckZoom.max);
      saved(s, { zoom: deckZoom.max });
    }),
  );
});

describe('the deck logo', () => {
  const up = AsyncResult.success(true);
  it('lights green when connected, red when unplugged or the engine is away', () => {
    assert.strictEqual(lightOf(AsyncResult.success(snapshot()), up).state, 'connected');
    const unplugged = lightOf(
      AsyncResult.success({
        ...snapshot(),
        status: { _tag: 'Disconnected', reason: 'No deck found' },
      }),
      up,
    );
    assert.strictEqual(unplugged.state, 'unplugged');
    assert.include(unplugged.label, 'No deck found');
    // Away after being seen: the last deck stays, the light says it reconnects.
    const away = lightOf(AsyncResult.success(snapshot()), AsyncResult.success(false));
    assert.deepInclude(away, { state: 'offline', caption: 'Reconnecting…' });
    assert.strictEqual(lightOf(AsyncResult.initial(), AsyncResult.success(false)).state, 'offline');
    assert.strictEqual(lightOf(AsyncResult.initial(), AsyncResult.initial()).state, 'connecting');
  });
});

it('the deck is drawn at the chosen size, smaller only when its column is', () => {
  const deck = { width: 1500, height: 1000 };
  assert.strictEqual(deckScale(0.5, { width: 3000, height: 3000 }, deck), 0.5);
  assert.strictEqual(deckScale(0.8, { width: 3000, height: 3000 }, deck), 0.8);
  // A narrow column: (798 - 48) / 1500.
  assert.strictEqual(deckScale(0.8, { width: 798, height: 3000 }, deck), 0.5);
});

it('the casing bar stays readable: a small deck gets a taller casing top', () => {
  const plain = { frame: 40, head: 31 };
  // Full size: the default top is enough with the frame (40 + 31 ≥ 44).
  assert.strictEqual(casingHead(plain, 1), 31);
  // At 30 %, 44 px on screen needs 147 device pixels: 107 above the frame.
  assert.strictEqual(casingHead(plain, 0.3), 107);
});
