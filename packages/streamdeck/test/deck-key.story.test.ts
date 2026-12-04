import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { Story } from 'effect/ui/testing';
import { DeckKey, KeyMessage, RunKeyAction } from '../src/deck/DeckKey.ts';
import type { Tile } from '../src/deck/Profile.ts';

const tap = { action: 'media.play-pause', input: {} };
const hold = { action: 'media.next', input: {} };
const double = { action: 'media.previous', input: {} };
const props = (tile: Tile) => ({ index: 0, tile, width: 112, height: 112 });

describe('DeckKey gestures', () => {
  it.effect('a tap-only key runs on press, before the release', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckKey, props({ tap }));
      s.keepPending('face');
      s.send(KeyMessage.PressedKey()).expectExact(RunKeyAction);
      assert.deepStrictEqual(s.pending[0]?.command.args, { binding: tap });
      s.resolve(RunKeyAction, KeyMessage.SucceededAction());
      s.send(KeyMessage.ReleasedKey()).expectNone();
      assert.strictEqual(s.model.phase._tag, 'Idle');
    }),
  );

  it.effect('a key with a hold taps on a short release and holds after the delay', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckKey, props({ tap, hold }));
      s.keepPending('face');
      s.send(KeyMessage.PressedKey()).expectNone();
      assert.deepStrictEqual(s.subscriptions, ['hold:1']);
      s.send(KeyMessage.ReleasedKey()).expectExact(RunKeyAction);
      assert.deepStrictEqual(s.pending[0]?.command.args, { binding: tap });
      s.resolve(RunKeyAction, KeyMessage.SucceededAction());

      s.send(KeyMessage.PressedKey()).expectNone();
      s.send(KeyMessage.ElapsedHold()).expectExact(RunKeyAction);
      assert.deepStrictEqual(s.pending[0]?.command.args, { binding: hold });
      s.resolve(RunKeyAction, KeyMessage.SucceededAction());
      s.send(KeyMessage.ReleasedKey()).expectNone();
      assert.strictEqual(s.model.phase._tag, 'Idle');
    }),
  );

  it.effect('a double press runs its own action, a lone press waits for the window', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckKey, props({ tap, double }));
      s.keepPending('face');
      s.send(KeyMessage.PressedKey()).send(KeyMessage.ReleasedKey()).expectNone();
      assert.deepStrictEqual(s.subscriptions, ['double:1']);
      s.send(KeyMessage.PressedKey()).send(KeyMessage.ReleasedKey()).expectExact(RunKeyAction);
      assert.deepStrictEqual(s.pending[0]?.command.args, { binding: double });
      s.resolve(RunKeyAction, KeyMessage.SucceededAction());

      s.send(KeyMessage.PressedKey()).send(KeyMessage.ReleasedKey()).expectNone();
      s.send(KeyMessage.ElapsedDoubleWindow()).expectExact(RunKeyAction);
      assert.deepStrictEqual(s.pending[0]?.command.args, { binding: tap });
      s.resolve(RunKeyAction, KeyMessage.SucceededAction());
    }),
  );

  it.effect('a cancelled press runs nothing, and a failure shows until it expires', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckKey, props({ tap, hold }));
      s.keepPending('face');
      s.send(KeyMessage.PressedKey()).send(KeyMessage.CancelledPress()).expectNone();
      s.send(KeyMessage.ElapsedHold()).expectNone();
      assert.strictEqual(s.model.phase._tag, 'Idle');

      s.send(KeyMessage.PressedKey()).send(KeyMessage.ReleasedKey()).expectExact(RunKeyAction);
      s.resolve(RunKeyAction, KeyMessage.FailedAction({ reason: 'Unit not found' }));
      assert.strictEqual(s.model.failure, 'Unit not found');
      assert.include(s.subscriptions, 'failure:2');
      // "Failed" is a line to measure now.
      s.keepPending('widths');
      s.send(KeyMessage.ExpiredFailure());
      assert.isNull(s.model.failure);
    }),
  );

  it.effect('hold and release make a push-to-talk, and a cancelled press still releases', () =>
    Effect.gen(function* () {
      const start = { action: 'openai.dot-talk-start', input: {} };
      const stop = { action: 'openai.dot-talk-stop', input: {} };
      const s = yield* Story.make(DeckKey, props({ hold: start, release: stop }));
      s.keepPending('face');
      s.send(KeyMessage.PressedKey()).expectNone();
      s.send(KeyMessage.ElapsedHold()).expectExact(RunKeyAction);
      assert.deepStrictEqual(s.pending[0]?.command.args, { binding: start });
      s.resolve(RunKeyAction, KeyMessage.SucceededAction());
      s.send(KeyMessage.ReleasedKey()).expectExact(RunKeyAction);
      assert.deepStrictEqual(s.pending[0]?.command.args, { binding: stop });
      s.resolve(RunKeyAction, KeyMessage.SucceededAction());

      s.send(KeyMessage.PressedKey()).send(KeyMessage.ElapsedHold()).expectExact(RunKeyAction);
      s.resolve(RunKeyAction, KeyMessage.SucceededAction());
      s.send(KeyMessage.CancelledPress()).expectExact(RunKeyAction);
      assert.deepStrictEqual(s.pending[0]?.command.args, { binding: stop });
      s.resolve(RunKeyAction, KeyMessage.SucceededAction());
    }),
  );

  it.effect('an empty key ignores presses', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(DeckKey, { index: 3, width: 112, height: 112 });
      s.send(KeyMessage.PressedKey()).send(KeyMessage.ReleasedKey()).expectNone();
    }),
  );
});
