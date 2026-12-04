import { Registry, type PluginInfo } from '@systemcontrol/core/registry/Registry.ts';
import { Context, Effect, FileSystem, Layer, Path, Stream, SubscriptionRef } from 'effect';

/**
 * A plugin's styles, nested under its own surfaces: a rule can only reach
 * what the plugin draws, never another plugin's keys or the deck itself.
 */
export const scoped = (plugins: ReadonlyArray<PluginInfo>) =>
  plugins
    .flatMap((plugin) =>
      plugin.styles === undefined ? [] : [`[data-plugin='${plugin.id}'] {\n${plugin.styles}\n}`],
    )
    .join('\n');

/**
 * The one stylesheet the deck is drawn with: deck.css, then every plugin's
 * scoped styles. The device's renderer and the Studio both take it from here,
 * so they can't disagree. It follows edits to deck.css and plugins coming
 * and going.
 */
export class DeckStyle extends Context.Service<
  DeckStyle,
  { readonly css: SubscriptionRef.SubscriptionRef<string> }
>()('@systemcontrol/streamdeck/DeckStyle') {
  static readonly layer = Layer.effect(
    DeckStyle,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const registry = yield* Registry;
      const file = yield* path.fromFileUrl(new URL('../surfaces/deck.css', import.meta.url));
      const read = fs.readFileString(file);
      const base = yield* SubscriptionRef.make(yield* read);
      const css = yield* SubscriptionRef.make('');
      // Edits to deck.css apply at once, without a restart.
      yield* fs.watch(file).pipe(
        Stream.mapEffect(() => read),
        Stream.runForEach((text) => SubscriptionRef.set(base, text)),
        Effect.ignore,
        Effect.forkScoped,
      );
      yield* Stream.zipLatest(SubscriptionRef.changes(base), registry.catalogue).pipe(
        Stream.runForEach(([deck, plugins]) =>
          SubscriptionRef.set(css, [deck, scoped(plugins)].filter(Boolean).join('\n')),
        ),
        Effect.forkScoped,
      );
      yield* SubscriptionRef.set(css, [yield* read, scoped(yield* registry.plugins)].join('\n'));
      return { css };
    }),
  );
}
