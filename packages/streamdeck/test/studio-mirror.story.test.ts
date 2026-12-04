import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Story } from 'effect/ui/testing';
import type { Input } from '../src/device/Device.ts';
import { MirrorKnob, MirrorMessage, MirrorScreen, SendInput } from '../web/app/deck/DeckMirror.ts';

/** The device input the last command sent. */
const sent = (s: {
  readonly pending: ReadonlyArray<{ readonly command: { readonly args: unknown } }>;
}) => (s.pending.at(-1)?.command.args as { inputs: ReadonlyArray<Input> }).inputs;

describe('Studio knob, driven with a mouse', () => {
  const knob = { dial: 2, zoom: 0.5 };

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
  const screen = { surface: 'dial:1', from: 1, span: 1, segment: 200, height: 100, zoom: 0.5 };
  const centre = { x: 300, y: 50 };

  it.effect('a click is a tap at the segment, a held press or right-click a long press', () =>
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

      s.send(MirrorMessage.LongPressedScreen()).expectExact(SendInput);
      assert.deepStrictEqual(sent(s), [{ _tag: 'TouchTap', position: centre, hold: true }]);
      s.resolve(SendInput, MirrorMessage.Sent());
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
        surface: 'panel:2:4',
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
