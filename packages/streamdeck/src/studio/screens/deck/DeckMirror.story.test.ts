import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Router } from 'effect/ui';
import { Story } from 'effect/ui/testing';
import { StudioRoute } from '../routes.ts';
import type { Input } from '../../../device/Device.ts';
import { Selection } from '../../editor/Grid.ts';
import { catalogue, snapshot } from '../../testing/fixtures.ts';
import { findOperation, findPreset } from '../../editor/Catalogue.ts';
import { DeckDraft, DeckDraftMessage } from './DeckDraft.ts';
import {
  DeckMirrorNoDeps,
  MirrorEvents,
  MirrorKnob,
  MirrorMessage,
  MirrorScreen,
  SendInput,
} from './DeckMirror.ts';

/** The device input the last command sent. */
const sent = (s: {
  readonly pending: ReadonlyArray<{ readonly command: { readonly args: unknown } }>;
}) => (s.pending.at(-1)?.command.args as { inputs: ReadonlyArray<Input> }).inputs;

describe('Studio knob, driven with a mouse', () => {
  const knob = { dial: 2, zoom: 0.5, size: 90 };

  it.effect('a short click is a press and release of the knob', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MirrorKnob, knob);
      s.send(MirrorMessage.PressedKnob({ y: 100 })).expectNone();
      s.send(MirrorMessage.ReleasedKnob()).expectExact(SendInput);
      assert.deepStrictEqual(sent(s), [
        { _tag: 'DialDown', dial: 2 },
        { _tag: 'DialUp', dial: 2 },
      ]);
      s.resolve(SendInput, MirrorMessage.Sent());
    }),
  );

  it.effect('a drag turns it a step per 12 device pixels, without pressing it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MirrorKnob, knob);
      s.send(MirrorMessage.PressedKnob({ y: 100 }));
      // At half size, 6 screen pixels are 12 on the device: under `travel`, still a press.
      s.send(MirrorMessage.MovedKnob({ y: 94 })).expectNone();
      s.send(MirrorMessage.MovedKnob({ y: 82 })).expectExact(SendInput);
      assert.deepStrictEqual(sent(s), [{ _tag: 'DialRotate', dial: 2, delta: 3 }]);
      s.resolve(SendInput, MirrorMessage.Sent());
      s.send(MirrorMessage.MovedKnob({ y: 88 })).expectExact(SendInput);
      assert.deepStrictEqual(sent(s), [{ _tag: 'DialRotate', dial: 2, delta: -1 }]);
      s.resolve(SendInput, MirrorMessage.Sent());
      s.send(MirrorMessage.ReleasedKnob()).expectNone();
    }),
  );

  it.effect('held still, it is held down: holds and push-turns reach the deck', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MirrorKnob, knob);
      s.send(MirrorMessage.PressedKnob({ y: 100 }));
      s.send(MirrorMessage.ElapsedKnobPress()).expectExact(SendInput);
      assert.deepStrictEqual(sent(s), [{ _tag: 'DialDown', dial: 2 }]);
      s.resolve(SendInput, MirrorMessage.Sent());
      s.send(MirrorMessage.MovedKnob({ y: 88 })).expectExact(SendInput);
      assert.deepStrictEqual(sent(s), [{ _tag: 'DialRotate', dial: 2, delta: 2 }]);
      s.resolve(SendInput, MirrorMessage.Sent());
      s.send(MirrorMessage.ReleasedKnob()).expectExact(SendInput);
      assert.deepStrictEqual(sent(s), [{ _tag: 'DialUp', dial: 2 }]);
      s.resolve(SendInput, MirrorMessage.Sent());
    }),
  );

  it.effect('the wheel turns it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MirrorKnob, knob);
      s.send(MirrorMessage.TurnedKnob({ steps: -2 })).expectExact(SendInput);
      assert.deepStrictEqual(sent(s), [{ _tag: 'DialRotate', dial: 2, delta: -2 }]);
      s.resolve(SendInput, MirrorMessage.Sent());
    }),
  );
});

describe('Studio touch screen, driven with a mouse', () => {
  // Segment 1 of 200 px, 100 px tall, drawn at half size.
  const screen = { surface: 'screen:1:1', from: 1, span: 1, segment: 200, height: 100, zoom: 0.5 };
  const centre = { x: 300, y: 50 };

  it.effect('a click is a tap at the segment, a held press a long press', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MirrorScreen, screen);
      s.send(MirrorMessage.PressedScreen({ x: 10 })).send(MirrorMessage.ReleasedScreen({ x: 12 }));
      s.expectExact(SendInput);
      assert.deepStrictEqual(sent(s), [{ _tag: 'TouchTap', position: centre, hold: false }]);
      s.resolve(SendInput, MirrorMessage.Sent());

      s.send(MirrorMessage.PressedScreen({ x: 10 })).send(MirrorMessage.ElapsedScreenHold());
      assert.deepStrictEqual(sent(s), [{ _tag: 'TouchTap', position: centre, hold: true }]);
      s.resolve(SendInput, MirrorMessage.Sent());
      // The long press is reported; its release adds nothing.
      s.send(MirrorMessage.ReleasedScreen({ x: 10 })).expectNone();
    }),
  );

  it.effect('a right-click on a segment or a panel opens it in the editor', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MirrorScreen, screen);
      s.send(MirrorMessage.PressedScreen({ x: 10 }))
        .send(MirrorMessage.RightClicked())
        .emitted(MirrorEvents.Inspected())
        .expectNone();
      // The press it interrupted adds nothing on release.
      s.send(MirrorMessage.ReleasedScreen({ x: 10 })).expectNone();
      const panel = yield* Story.make(MirrorScreen, { ...screen, surface: 'screen:1:3', span: 3 });
      panel.send(MirrorMessage.RightClicked()).emitted(MirrorEvents.Inspected()).expectNone();
    }),
  );

  it.effect('a drag sideways is a swipe, scaled to the device', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MirrorScreen, screen);
      s.send(MirrorMessage.PressedScreen({ x: 100 })).send(MirrorMessage.ReleasedScreen({ x: 70 }));
      assert.deepStrictEqual(sent(s), [
        { _tag: 'TouchSwipe', from: centre, to: { x: 240, y: 50 } },
      ]);
      s.resolve(SendInput, MirrorMessage.Sent());
    }),
  );

  it.effect('a tap on a panel lands inside it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MirrorScreen, {
        ...screen,
        surface: 'screen:2:4',
        from: 2,
        span: 4,
      });
      s.send(MirrorMessage.PressedScreen({ x: 0 })).send(MirrorMessage.ReleasedScreen({ x: 0 }));
      assert.deepStrictEqual(sent(s), [
        { _tag: 'TouchTap', position: { x: 800, y: 50 }, hold: false },
      ]);
      s.resolve(SendInput, MirrorMessage.Sent());
    }),
  );
});

describe('Studio deck in Use', () => {
  const route = StudioRoute.Deck({ search: { mode: 'use', pane: 'library' } });
  const props = {
    layout: snapshot().layout,
    page: 'music',
    zoom: 1,
    route,
    light: { state: 'connected', caption: '', label: 'Connected' } as const,
  };

  it.effect('a double click is two presses, as the device reports a double press', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckMirrorNoDeps, props);
      s.keepPending('surfaces');
      s.loaded('catalogue', catalogue);
      const inputs: Array<Input> = [];
      for (const message of [
        MirrorMessage.PressedKey({ index: 3 }),
        MirrorMessage.ReleasedKey({ index: 3 }),
        MirrorMessage.PressedKey({ index: 3 }),
        MirrorMessage.ReleasedKey({ index: 3 }),
      ]) {
        s.send(message).expectExact(SendInput);
        inputs.push(...sent(s));
        s.resolve(SendInput, MirrorMessage.Sent());
      }
      assert.deepStrictEqual(inputs, [
        { _tag: 'KeyDown', key: 3 },
        { _tag: 'KeyUp', key: 3 },
        { _tag: 'KeyDown', key: 3 },
        { _tag: 'KeyUp', key: 3 },
      ]);
    }),
  );

  it.effect(
    'a right-click opens the key or dial in the inspector, on the page the deck shows',
    () =>
      Effect.gen(function* () {
        const s = yield* Story.make(DeckMirrorNoDeps, props);
        s.keepPending('surfaces');
        s.loaded('catalogue', catalogue);
        s.send(MirrorMessage.InspectedKey({ index: 3 }))
          .sent(DeckDraft, DeckDraftMessage.OpenedPage({ page: 'music' }))
          .sent(
            DeckDraft,
            DeckDraftMessage.SelectedSurface({ selection: Selection.Key({ index: 3 }) }),
          )
          // …and switches to Edit, where the change can be saved.
          .expectExact(Router.PatchSearch);
        assert.deepInclude(s.pending[0]?.command.args, { route, patch: { mode: 'edit' } });
        s.resolve(Router.PatchSearch, 'navigated');
        s.send(MirrorMessage.InspectedDial({ index: 2 }))
          .sent(DeckDraft, DeckDraftMessage.OpenedPage({ page: 'music' }))
          .sent(
            DeckDraft,
            DeckDraftMessage.SelectedSurface({ selection: Selection.Dial({ index: 2 }) }),
          )
          .expectExact(Router.PatchSearch);
        s.resolve(Router.PatchSearch, 'navigated');
      }),
  );

  it.effect('a library item dropped on the live deck opens Edit with it placed and selected', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckMirrorNoDeps, props);
      s.keepPending('surfaces');
      s.loaded('catalogue', catalogue);
      const toggle = findOperation(catalogue, 'demo.toggle');
      const slot = findPreset(catalogue, 'demo.slot');
      if (toggle === undefined || slot === undefined) throw new Error('fixtures');
      const key = Selection.Key({ index: 5 });
      s.send(
        MirrorMessage.Dropped({
          target: key,
          data: { 'application/x-deck-operation': 'demo.toggle' },
        }),
      )
        .sent(DeckDraft, DeckDraftMessage.OpenedPage({ page: 'music' }))
        .sent(DeckDraft, DeckDraftMessage.Placed({ operation: toggle, input: {}, target: key }))
        .expectExact(Router.PatchSearch);
      assert.deepInclude(s.pending[0]?.command.args, { route, patch: { mode: 'edit' } });
      s.resolve(Router.PatchSearch, 'navigated');
      const dial = Selection.Dial({ index: 1 });
      s.send(
        MirrorMessage.Dropped({
          target: dial,
          data: {
            'application/x-deck-preset': 'demo.slot',
            'application/x-deck-preset-config': '{"slot":2}',
          },
        }),
      )
        .sent(DeckDraft, DeckDraftMessage.OpenedPage({ page: 'music' }))
        .sent(
          DeckDraft,
          DeckDraftMessage.PlacedPreset({ preset: slot, target: dial, config: { slot: 2 } }),
        )
        .expectExact(Router.PatchSearch);
      s.resolve(Router.PatchSearch, 'navigated');
    }),
  );

  it.effect('a right-click on a knob opens its dial, without turning or pressing it', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MirrorKnob, { dial: 2, zoom: 0.5, size: 90 });
      s.send(MirrorMessage.RightClicked()).emitted(MirrorEvents.Inspected()).expectNone();
    }),
  );
});
