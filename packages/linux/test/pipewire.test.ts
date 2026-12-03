import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import { Pipewire } from '../src/pipewire/pipewire.ts';
import * as PipewirePlugin from '../src/pipewire/plugin.ts';
import { makeCommand, registryWith, settle } from './command-fixture.ts';

const source = (name: string, description: string, mute: boolean) => ({
  index: 1,
  name,
  description,
  mute,
  volume: { 'front-left': { value: 65536, value_percent: '80%', db: '0 dB' } },
});

it.effect('pipewire mic tile follows pactl events and cycles past monitor sources', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let muted = false;
      let fallback = 'UMC1820_Mic_AUX2';
      const command = yield* makeCommand((invocation) =>
        invocation.includes('get-default-source')
          ? `${fallback}\n`
          : invocation.includes('list')
            ? JSON.stringify([
                source('UMC1820_Mic_AUX2', 'XLR microphone', muted),
                source('speaker_input.monitor', 'Monitor of speaker', false),
                source('UMC1820_Mic_AUX3', 'AUX3 microphone', false),
              ])
            : invocation[0] === 'pactl'
              ? ''
              : undefined,
      );
      const registry = yield* registryWith(
        PipewirePlugin.layer,
        Pipewire.layerWithoutDependencies,
        command.layer,
      );
      const faces = yield* registry
        .face('pipewire.toggle-muted', { kind: 'source' })
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* settle;
      yield* registry.invoke('pipewire.toggle-muted', { kind: 'source' });
      muted = true;
      yield* command.emit("Event 'change' on source #45", 'subscribe');
      yield* settle;
      yield* TestClock.adjust('1 second');
      assert.deepStrictEqual(
        (yield* Fiber.join(faces)).map(
          (face) => face._tag === 'Ready' && [face.value.icon, face.value.value],
        ),
        [
          ['mic', '80 %'],
          ['mic-off', 'Muted'],
        ],
      );
      assert.strictEqual(
        yield* registry.invoke('pipewire.cycle-default', { kind: 'source' }),
        'UMC1820_Mic_AUX3',
      );
      fallback = 'UMC1820_Mic_AUX3';
      assert.strictEqual(
        yield* registry.invoke('pipewire.cycle-default', { kind: 'source' }),
        'UMC1820_Mic_AUX2',
      );
      assert.deepStrictEqual(
        command.runs.filter((run) => run[1]?.startsWith('set-')).map((run) => run.slice(1)),
        [
          ['set-source-mute', '@DEFAULT_SOURCE@', 'toggle'],
          ['set-default-source', 'UMC1820_Mic_AUX3'],
          ['set-default-source', 'UMC1820_Mic_AUX2'],
        ],
      );
    }),
  ),
);
