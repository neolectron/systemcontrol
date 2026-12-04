import { assert, describe, it } from '@effect/vitest';
import { Cause, Effect } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Story } from 'effect/ui/testing';
import { snapshot } from '../../testing/fixtures.ts';
import { StudioRoute } from '../routes.ts';
import { lightOf } from './DeckLogo.ts';
import { DeckScreenMessage, DeckScreenNoDeps, paneWidth } from './DeckScreen.ts';

const route = StudioRoute.Deck({ search: { mode: 'use', pane: 'library' } });

describe('DeckScreen', () => {
  it.effect('the handle drags the side column wider or narrower, within bounds', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckScreenNoDeps, { route });
      s.keepPending('snapshot');
      assert.strictEqual(s.model.pane, paneWidth.initial);
      // A move without a press does nothing.
      s.send(DeckScreenMessage.MovedResizer({ x: 100 }));
      assert.strictEqual(s.model.pane, paneWidth.initial);
      // The column is on the right: dragging left 100 px widens it by 100.
      s.send(DeckScreenMessage.PressedResizer({ x: 1000 })).send(
        DeckScreenMessage.MovedResizer({ x: 900 }),
      );
      assert.strictEqual(s.model.pane, paneWidth.initial + 100);
      s.send(DeckScreenMessage.MovedResizer({ x: -5000 }));
      assert.strictEqual(s.model.pane, paneWidth.max);
      s.send(DeckScreenMessage.MovedResizer({ x: 5000 }));
      assert.strictEqual(s.model.pane, paneWidth.min);
      s.send(DeckScreenMessage.ReleasedResizer());
      assert.isNull(s.model.drag);
      s.send(DeckScreenMessage.PressedResizerKey({ key: 'ArrowLeft' }));
      assert.strictEqual(s.model.pane, paneWidth.min + 24);
    }),
  );
});

describe('the deck logo', () => {
  it('lights green when connected, red when unplugged or the engine is unreachable', () => {
    assert.strictEqual(lightOf(AsyncResult.success(snapshot())).state, 'connected');
    const unplugged = lightOf(
      AsyncResult.success({
        ...snapshot(),
        status: { _tag: 'Disconnected', reason: 'No deck found' },
      }),
    );
    assert.strictEqual(unplugged.state, 'unplugged');
    assert.include(unplugged.label, 'No deck found');
    assert.strictEqual(lightOf(AsyncResult.failure(Cause.fail('down'))).state, 'offline');
    assert.strictEqual(lightOf(AsyncResult.initial()).state, 'connecting');
  });
});
