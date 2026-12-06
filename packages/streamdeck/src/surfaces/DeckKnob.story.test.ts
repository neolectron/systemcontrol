import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Story } from 'effect/ui/testing';
import { DeckKnob, KnobEvents, KnobMessage, RunKnobAction, shown } from './DeckKnob.ts';
import type { Dial } from '../profile/Profile.ts';

const bind = (action: string) => ({ action, input: { target: 'master' } });
const start = (dial: Dial) =>
  Effect.gen(function* () {
    const s = yield* Story.make(DeckKnob, { index: 0, dial, size: 90 });
    if (shown(dial) !== undefined) s.keepPending('face');
    return s;
  });
const ran = (s: {
  readonly pending: ReadonlyArray<{ readonly command: { readonly args: unknown } }>;
}) => (s.pending[0]?.command.args as { binding: { action: string; input: unknown } }).binding;
const press = KnobMessage.PressedKnob();

describe('DeckKnob', () => {
  it.effect('coalesces turns into one call, and turns while pressed into a push-turn', () =>
    Effect.gen(function* () {
      const s = yield* start({
        turn: bind('audio.adjust-volume'),
        pushTurn: bind('media.seek'),
        press: bind('audio.toggle-mute'),
      });
      s.send(KnobMessage.TurnedKnob({ delta: 2 }))
        .emitted(KnobEvents.Revealed({ on: true }))
        .send(KnobMessage.TurnedKnob({ delta: 1 }));
      s.send(KnobMessage.ElapsedTurnWindow()).expectExact(RunKnobAction);
      assert.deepStrictEqual(ran(s), {
        action: 'audio.adjust-volume',
        input: { target: 'master', delta: 3 },
      });
      s.resolve(RunKnobAction, KnobMessage.SucceededAction());

      s.send(press).send(KnobMessage.TurnedKnob({ delta: -2 }));
      s.send(KnobMessage.ElapsedTurnWindow()).expectExact(RunKnobAction);
      assert.deepStrictEqual(ran(s), {
        action: 'media.seek',
        input: { target: 'master', delta: -2 },
      });
      s.resolve(RunKnobAction, KnobMessage.SucceededAction());
      // The press turned, so releasing it is not a press.
      s.send(KnobMessage.ReleasedKnob()).expectNone();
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
      s.send(press).send(KnobMessage.ElapsedKnobHold()).expectExact(RunKnobAction);
      assert.strictEqual(ran(s).action, 'a.hold');
      s.resolve(RunKnobAction, KnobMessage.SucceededAction());
      s.send(KnobMessage.ReleasedKnob()).expectExact(RunKnobAction);
      assert.strictEqual(ran(s).action, 'a.release');
      s.resolve(RunKnobAction, KnobMessage.SucceededAction());

      s.send(press).send(KnobMessage.ReleasedKnob()).expectExact(RunKnobAction);
      s.resolve(RunKnobAction, KnobMessage.SucceededAction());
      s.send(press).send(KnobMessage.ReleasedKnob()).expectExact(RunKnobAction, RunKnobAction);
      assert.deepStrictEqual(
        s.pending.map(
          (pending) => (pending.command.args as { binding: { action: string } }).binding.action,
        ),
        ['a.double', 'a.release'],
      );
      s.resolve(RunKnobAction, KnobMessage.SucceededAction());
      s.resolve(RunKnobAction, KnobMessage.SucceededAction());
    }),
  );

  it.effect('tells the deck when its value shows and goes, and when an action fails', () =>
    Effect.gen(function* () {
      const s = yield* start({ turn: bind('audio.adjust-volume') });
      assert.isFalse(s.model.revealed);
      // Once each, so whatever lies above the knob (a segment, a panel) can show it.
      s.send(KnobMessage.TurnedKnob({ delta: 1 })).emitted(KnobEvents.Revealed({ on: true }));
      s.send(KnobMessage.ElapsedTurnWindow()).expectExact(RunKnobAction);
      s.resolve(RunKnobAction, KnobMessage.FailedAction({ reason: 'No output' })).emitted(
        KnobEvents.Failed({ reason: 'No output' }),
      );
      s.send(KnobMessage.ElapsedReveal()).emitted(KnobEvents.Revealed({ on: false }));
      s.send(KnobMessage.ExpiredFailure()).emitted(KnobEvents.Failed({ reason: null }));
      assert.isNull(s.model.failure);
    }),
  );
});
