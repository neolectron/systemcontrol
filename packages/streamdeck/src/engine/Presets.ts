import type { Resolved } from '@systemcontrol/core/contract/Preset.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Effect } from 'effect';
import { withPreset } from '../profile/Presets.ts';
import type { Dial, Page, Profile, Tile } from '../profile/Profile.ts';

/** Every preset of a profile resolved, as the deck runs it; the saved profile keeps the references. */
export const resolveProfile = (profile: Profile) =>
  Effect.gen(function* () {
    const registry = yield* Registry;
    const surface = <A extends Tile | Dial>(value: A) =>
      value.preset === undefined
        ? Effect.succeed(value)
        : registry.preset(value.preset.id, value.preset.config).pipe(
            Effect.catch((error) =>
              Effect.succeed<Resolved>({
                _tag: 'Unconfigured',
                title: value.preset?.id ?? '',
                message: error.message,
              }),
            ),
            Effect.map((resolved) => withPreset(value, resolved)),
          );
    const record = <A extends Tile | Dial>(values: Readonly<Record<string, A>>) =>
      Effect.map(
        Effect.forEach(Object.entries(values), ([index, value]) =>
          Effect.map(surface(value), (resolved) => [index, resolved] as const),
        ),
        Object.fromEntries,
      );
    const pages = yield* Effect.forEach(profile.pages, (page) =>
      Effect.map(
        Effect.all({ keys: record(page.keys), dials: record(page.dials) }),
        ({ keys, dials }): Page => ({ ...page, keys, dials }),
      ),
    );
    return { ...profile, pages };
  });
