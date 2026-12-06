import { assert, it } from '@effect/vitest';
import { Effect, Layer, PlatformError, Stream } from 'effect';
import { ChildProcessSpawner } from 'effect/process';
import { TestClock } from 'effect/testing';
import { AudioMeter, loudest, loudness, silent, step } from './meter.ts';
import type { MeterSource } from './meter.ts';

it('a level reads on a 60 dB scale', () => {
  assert.strictEqual(loudness(0), 0);
  assert.strictEqual(loudness(1), 1);
  assert.closeTo(loudness(0.1), 2 / 3, 1e-9); // −20 dB
  assert.strictEqual(loudness(0.0001), 0); // below −60 dB
});

it('the level jumps up and eases down; the peak holds, then falls', () => {
  let state = step(silent, 1, 66);
  assert.deepStrictEqual([state.level, state.peak], [1, 1]);
  state = step(state, 0, 66);
  // Easing down, not dropping to silence.
  assert.isAbove(state.level, 0.9);
  assert.strictEqual(state.peak, 1);
  for (let i = 0; i < 10; i++) state = step(state, 0, 66);
  // 726 ms: still held.
  assert.strictEqual(state.peak, 1);
  for (let i = 0; i < 4; i++) state = step(state, 0, 66);
  // Past the hold: falling, and never under the level.
  assert.isBelow(state.peak, 1);
  assert.isAtLeast(state.peak, state.level);
  for (let i = 0; i < 100; i++) state = step(state, 0, 66);
  assert.deepStrictEqual([state.level, state.peak], [0, 0]);
});

it('reads the loudest sample of 16-bit audio', () => {
  const bytes = new Uint8Array(new Int16Array([100, -16384, 3000]).buffer);
  assert.strictEqual(loudest(bytes), 0.5);
});

/** The `parec` command lines a meter of `source` starts. */
const started = (source: MeterSource) =>
  Effect.gen(function* () {
    const commands: Array<ReadonlyArray<string>> = [];
    const spawner = Layer.succeed(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make((command) => {
        if (command._tag === 'StandardCommand')
          commands.push([command.command, ...command.args.map(String)]);
        return Effect.fail(
          PlatformError.systemError({ _tag: 'NotFound', module: 'ChildProcess', method: 'spawn' }),
        );
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const meter = yield* AudioMeter;
        yield* meter.levels(source).pipe(Stream.runDrain, Effect.forkScoped);
        yield* TestClock.adjust('200 millis');
      }),
    ).pipe(Effect.provide(AudioMeter.layer.pipe(Layer.provide(spawner))));
    return commands;
  });

it.effect('every capture is marked a monitor, so desktops never see a microphone', () =>
  Effect.gen(function* () {
    const streams = yield* started({ _tag: 'Streams', indexes: [12, 34] });
    const output = yield* started({ _tag: 'Output' });
    assert.strictEqual(streams.length, 2);
    assert.strictEqual(output.length, 1);
    for (const command of [...streams, ...output]) {
      assert.strictEqual(command[0], 'parec');
      assert.include(command, '--property=stream.monitor=true');
    }
    assert.deepStrictEqual(
      [...streams, ...output].map((command) => command[1]),
      ['--monitor-stream=12', '--monitor-stream=34', '--device=@DEFAULT_MONITOR@'],
    );
  }),
);
