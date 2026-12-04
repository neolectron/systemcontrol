import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Story } from 'effect/ui/testing';
import { DeckDial, DialMessage, RunDialAction, shown } from '../src/deck/DeckDial.ts';
import type { Dial } from '../src/deck/Profile.ts';

const bind = (action: string) => ({ action, input: { target: 'master' } });
const props = (dial: Dial) => ({ index: 0, dial, width: 200, height: 100, knob: 90 });
const start = (dial: Dial) =>
  Effect.gen(function* () {
    const s = yield* Story.make(DeckDial, props(dial));
    if (shown(dial) !== undefined) s.keepPending('face');
    s.keepPending('hardware');
    return s;
  });
const ran = (s: {
  readonly pending: ReadonlyArray<{ readonly command: { readonly args: unknown } }>;
}) => (s.pending[0]?.command.args as { binding: { action: string; input: unknown } }).binding;
const pressKnob = DialMessage.PressedKnob({ button: 0, y: 100 });

describe('DeckDial knob', () => {
  it.effect('coalesces turns into one call, and turns while pressed into a push-turn', () =>
    Effect.gen(function* () {
      const s = yield* start({
        turn: bind('audio.adjust-volume'),
        pushTurn: bind('media.seek'),
        press: bind('audio.toggle-mute'),
      });
      s.send(DialMessage.TurnedDial({ delta: 2 })).send(DialMessage.TurnedDial({ delta: 1 }));
      s.send(DialMessage.ElapsedTurnWindow()).expectExact(RunDialAction);
      assert.deepStrictEqual(ran(s), {
        action: 'audio.adjust-volume',
        input: { target: 'master', delta: 3 },
      });
      s.resolve(RunDialAction, DialMessage.SucceededAction());

      s.send(pressKnob).send(DialMessage.TurnedDial({ delta: -2 }));
      s.send(DialMessage.ElapsedTurnWindow()).expectExact(RunDialAction);
      assert.deepStrictEqual(ran(s), {
        action: 'media.seek',
        input: { target: 'master', delta: -2 },
      });
      s.resolve(RunDialAction, DialMessage.SucceededAction());
      // The press turned, so releasing it is not a press.
      s.send(DialMessage.ReleasedKnob()).expectNone();
    }),
  );

  it.effect('presses, holds and double presses like a key', () =>
    Effect.gen(function* () {
      const s = yield* start({
        press: bind('a.press'),
        hold: bind('a.hold'),
        double: bind('a.double'),
        release: bind('a.release'),
      });
      s.send(pressKnob).send(DialMessage.ElapsedKnobHold()).expectExact(RunDialAction);
      assert.strictEqual(ran(s).action, 'a.hold');
      s.resolve(RunDialAction, DialMessage.SucceededAction());
      s.send(DialMessage.ReleasedKnob()).expectExact(RunDialAction);
      assert.strictEqual(ran(s).action, 'a.release');
      s.resolve(RunDialAction, DialMessage.SucceededAction());

      s.send(pressKnob).send(DialMessage.ReleasedKnob()).expectExact(RunDialAction);
      s.resolve(RunDialAction, DialMessage.SucceededAction());
      s.send(pressKnob).send(DialMessage.ReleasedKnob()).expectExact(RunDialAction, RunDialAction);
      assert.deepStrictEqual(
        s.pending.map(
          (pending) => (pending.command.args as { binding: { action: string } }).binding.action,
        ),
        ['a.double', 'a.release'],
      );
      s.resolve(RunDialAction, DialMessage.SucceededAction());
      s.resolve(RunDialAction, DialMessage.SucceededAction());
    }),
  );

  it.effect('a drag on the knob turns it instead of pressing it', () =>
    Effect.gen(function* () {
      const s = yield* start({
        turn: bind('audio.adjust-volume'),
        press: bind('audio.toggle-mute'),
      });
      s.send(pressKnob)
        .send(DialMessage.MovedKnob({ y: 90 }))
        .expectNone();
      s.send(DialMessage.MovedKnob({ y: 64 }));
      s.send(DialMessage.ElapsedTurnWindow()).expectExact(RunDialAction);
      assert.deepStrictEqual(ran(s).input, { target: 'master', delta: 3 });
      s.resolve(RunDialAction, DialMessage.SucceededAction());
      s.send(DialMessage.ReleasedKnob()).expectNone();
    }),
  );
});

describe('DeckDial screen', () => {
  it.effect('taps, double taps, long presses and swipes', () =>
    Effect.gen(function* () {
      const s = yield* start({
        touch: bind('s.tap'),
        touchDouble: bind('s.double'),
        touchHold: bind('s.hold'),
        swipeLeft: bind('s.left'),
        swipeRight: bind('s.right'),
      });
      const tap = (x: number) =>
        s.send(DialMessage.PressedScreen({ button: 0, x })).send(DialMessage.ReleasedScreen({ x }));
      tap(50).expectNone();
      s.send(DialMessage.ElapsedScreenDouble()).expectExact(RunDialAction);
      assert.strictEqual(ran(s).action, 's.tap');
      s.resolve(RunDialAction, DialMessage.SucceededAction());

      tap(50);
      tap(52).expectExact(RunDialAction);
      assert.strictEqual(ran(s).action, 's.double');
      s.resolve(RunDialAction, DialMessage.SucceededAction());

      s.send(DialMessage.PressedScreen({ button: 0, x: 150 })).send(
        DialMessage.MovedScreen({ x: 90 }),
      );
      s.send(DialMessage.ReleasedScreen({ x: 20 })).expectExact(RunDialAction);
      assert.strictEqual(ran(s).action, 's.left');
      s.resolve(RunDialAction, DialMessage.SucceededAction());
      s.send(DialMessage.PressedScreen({ button: 0, x: 20 })).send(
        DialMessage.ReleasedScreen({ x: 160 }),
      );
      assert.strictEqual(ran(s).action, 's.right');
      s.resolve(RunDialAction, DialMessage.SucceededAction());

      s.send(DialMessage.PressedScreen({ button: 0, x: 50 })).send(DialMessage.ElapsedScreenHold());
      assert.strictEqual(ran(s).action, 's.hold');
      s.resolve(RunDialAction, DialMessage.SucceededAction());
      s.send(DialMessage.ReleasedScreen({ x: 50 })).expectNone();

      s.send(DialMessage.LongPressedScreen()).expectExact(RunDialAction);
      assert.strictEqual(ran(s).action, 's.hold');
      s.resolve(RunDialAction, DialMessage.SucceededAction());
    }),
  );

  it.effect('a screen tap falls back to the knob press, and ignores other buttons', () =>
    Effect.gen(function* () {
      const s = yield* start({ press: bind('audio.toggle-mute') });
      s.send(DialMessage.PressedScreen({ button: 2, x: 10 })).expectNone();
      s.send(DialMessage.PressedScreen({ button: 0, x: 10 }))
        .send(DialMessage.ReleasedScreen({ x: 10 }))
        .expectExact(RunDialAction);
      assert.strictEqual(ran(s).action, 'audio.toggle-mute');
      s.resolve(RunDialAction, DialMessage.SucceededAction());
    }),
  );
});

describe('DeckDial mixer slot', () => {
  // The old mixer's binding: turn changes the volume, a knob press mutes.
  const slot: Dial = {
    turn: { action: 'audio.adjust-volume', input: { target: 'slot:1' } },
    press: { action: 'audio.toggle-mute', input: { target: 'slot:1' } },
    show: { operation: 'audio.volume', input: { target: 'slot:1' } },
  };
  const spotify = {
    _tag: 'Ready' as const,
    value: {
      title: 'Spotify',
      value: '30 %',
      gauge: { value: 0.15, mark: 0.5 },
      opens: { operation: 'media.now-playing', input: { player: 'spotify' } },
    },
  };

  it.effect('a screen tap opens the panel the face offers; the knob press still mutes', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckDial, { ...props(slot), index: 1, dials: 6 });
      s.loaded('face', spotify);
      s.keepPending('hardware');
      s.keepPending('widths');
      s.send(DialMessage.PressedScreen({ button: 0, x: 10 }))
        .send(DialMessage.ReleasedScreen({ x: 10 }))
        .expectExact(RunDialAction);
      assert.deepStrictEqual(ran(s), {
        action: 'deck.show-panel',
        input: {
          operation: 'media.now-playing',
          input: { player: 'spotify' },
          from: 1,
          span: 4,
        },
      });
      s.resolve(RunDialAction, DialMessage.SucceededAction());
      s.send(pressKnob).send(DialMessage.ReleasedKnob()).expectExact(RunDialAction);
      assert.strictEqual(ran(s).action, 'audio.toggle-mute');
      s.resolve(RunDialAction, DialMessage.SucceededAction());
    }),
  );

  it.effect('shows the value in the ring while the knob is used, then the icon again', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckDial, { ...props(slot), index: 1, dials: 6 });
      s.loaded('face', spotify);
      s.keepPending('hardware');
      s.keepPending('widths');
      assert.isFalse(s.model.revealed);
      s.send(DialMessage.TurnedDial({ delta: 1 }));
      assert.isTrue(s.model.revealed);
      s.send(DialMessage.ElapsedTurnWindow()).expectExact(RunDialAction);
      s.resolve(RunDialAction, DialMessage.SucceededAction());
      s.send(DialMessage.ElapsedReveal());
      assert.isFalse(s.model.revealed);
    }),
  );

  it.effect('scrolls a name only when the renderer measured it wider than the screen', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckDial, { ...props(slot), index: 1, dials: 6 });
      s.loaded('face', spotify);
      s.keepPending('hardware');
      // The lines a gauge face draws: the name, then the value inside the ring.
      assert.deepStrictEqual(s.queryInfo.find((query) => query.name === 'widths')?.args, {
        lines: [
          { text: 'Spotify', size: 15, bold: false },
          { text: '30 %', size: 100, bold: true },
        ],
      });
      s.loaded('widths', [52, 190]);
      assert.isFalse(s.subscriptions.some((key) => key.startsWith('scroll')));
      s.loaded('widths', [260, 190]);
      assert.isTrue(s.subscriptions.some((key) => key.startsWith('scroll')));
    }),
  );
});
