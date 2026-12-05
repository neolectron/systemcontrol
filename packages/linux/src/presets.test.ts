import { assert, it } from '@effect/vitest';
import type { Codec } from '@systemcontrol/core/contract/Action.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import { ConfigProvider, Effect, Schema } from 'effect';
import { plugins } from './plugins.ts';

/** A complete config for each preset that needs one, as a user would set it. */
const examples: Readonly<Record<string, unknown>> = {
  'audio.mixer-slot': { slot: 1 },
  'systemd.service-key': { scope: 'system', unit: 'jellyfin.service' },
  'monitor.disk-key': { mount: '/' },
  'tokitoki.window-key': { account: 'claude-code/default', window: 'claude:five_hour' },
  'tokitoki.account-dial': { account: 'claude-code/default' },
  'desktop.app-key': { applications: ['spotifast.desktop', 'spotify.desktop'] },
};

const operations = new Map<string, { readonly kind: string; readonly input: Codec }>(
  plugins.flatMap((plugin) => [
    ...plugin.actions.map(
      (action) => [action.id, { kind: 'action', input: action.input }] as const,
    ),
    ...plugin.sources.map(
      (source) => [source.id, { kind: 'source', input: source.input }] as const,
    ),
  ]),
);

/**
 * Every preset the plugins ship, resolved as the engine resolves it: each
 * binding names an action that exists and whose input decodes (a turn's
 * `delta` included), and what it shows exists too. A preset wired to the
 * wrong action or input fails here rather than on a key.
 */
it.effect('every shipped preset resolves to bindings the plugins accept', () =>
  Effect.gen(function* () {
    const presets = plugins.flatMap((plugin) => plugin.presets);
    assert.isAbove(presets.length, 6);
    for (const preset of presets) {
      const resolved = yield* Preset.resolve(preset, examples[preset.id] ?? {}, { dials: 6 });
      assert.strictEqual(resolved._tag, 'Ready', `${preset.id}: ${JSON.stringify(resolved)}`);
      if (resolved._tag !== 'Ready') continue;
      if (preset.surface === 'strip') assert.lengthOf(resolved.strip ?? [], 6, preset.id);
      for (const tile of [resolved.tile, ...(resolved.strip ?? [])]) {
        const { label: _, icon: __, show, ...gestures } = tile;
        for (const [gesture, binding] of Object.entries(gestures)) {
          if (binding === undefined) continue;
          const action = operations.get(binding.action);
          assert.strictEqual(action?.kind, 'action', `${preset.id} ${gesture}: ${binding.action}`);
          const input =
            gesture === 'turn' || gesture === 'pushTurn'
              ? { ...(binding.input as object), delta: 1 }
              : binding.input;
          const decoded = Schema.decodeUnknownExit(action?.input ?? Schema.Never)(input);
          assert.strictEqual(
            decoded._tag,
            'Success',
            `${preset.id} ${gesture} input: ${String(decoded)}`,
          );
        }
        if (show !== undefined) {
          const shown = operations.get(show.operation);
          assert.isDefined(shown, `${preset.id} shows ${show.operation}`);
          assert.strictEqual(
            Schema.decodeUnknownExit(shown?.input ?? Schema.Never)(show.input)._tag,
            'Success',
            `${preset.id} show input`,
          );
        }
      }
    }
    // A preset that needs a value is unconfigured without it, and says which.
    const slot = presets.find((preset) => preset.id === 'audio.mixer-slot');
    const missing = yield* Preset.resolve(slot ?? presets[0]!, {});
    assert.strictEqual(missing._tag, 'Unconfigured');
    assert.include(missing._tag === 'Unconfigured' ? missing.message : '', 'slot');
  }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({}))),
);
