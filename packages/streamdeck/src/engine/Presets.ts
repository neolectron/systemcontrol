import type { Deck, Resolved } from '@systemcontrol/core/contract/Preset.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Effect } from 'effect';
import { stripDials, withPreset } from '../profile/Presets.ts';
import type { Dial, Page, Profile, Tile } from '../profile/Profile.ts';

/** Every preset of a profile resolved, as the deck runs it; the saved profile keeps the references. */
export const resolveProfile = (profile: Profile, deck: Deck) =>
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
    // The strip app: its dials under the page's own, and the screen it lays out, if it does.
    const strip = (page: Page) =>
      page.strip === undefined
        ? Effect.succeed({ dials: page.dials, screen: undefined })
        : registry.preset(page.strip.id, page.strip.config, deck).pipe(
            Effect.catch((error) =>
              Effect.succeed<Resolved>({
                _tag: 'Unconfigured',
                title: page.strip?.id ?? '',
                message: error.message,
              }),
            ),
            Effect.map((resolved) => ({
              dials: stripDials(resolved, page.dials),
              screen: resolved._tag === 'Ready' ? resolved.screen : undefined,
            })),
          );
    const pages = yield* Effect.forEach(profile.pages, (page) =>
      Effect.flatMap(strip(page), (app) =>
        Effect.map(
          Effect.all({ keys: record(page.keys), dials: record(app.dials) }),
          ({ keys, dials }): Page => {
            const { strip: _, ...rest } = page;
            const screen = page.screen ?? app.screen;
            return { ...rest, keys, dials, ...(screen === undefined ? {} : { screen }) };
          },
        ),
      ),
    );
    return { ...profile, pages };
  });
