import { Config, ConfigProvider, Effect, Schema } from 'effect';

/** An action and its JSON input, as a gesture runs it. */
export const Binding = Schema.Struct({ action: Schema.String, input: Schema.Json });
export type Binding = typeof Binding.Type;

/** An action or source whose face a surface shows. */
export const Show = Schema.Struct({ operation: Schema.String, input: Schema.Json });
export type Show = typeof Show.Type;

/** Where a preset goes: a key, or a dial (its knob and its screen segment). */
export const Surface = Schema.Literals(['key', 'dial']);
export type Surface = typeof Surface.Type;

/**
 * What a preset puts on its surface: a binding per gesture and what it shows.
 * A key uses tap, hold, double and release; a dial turn, pushTurn, press,
 * hold, double, release, and on its screen touch, touchHold, touchDouble,
 * swipeLeft and swipeRight.
 */
export const Bindings = Schema.Struct({
  label: Schema.optional(Schema.String),
  icon: Schema.optional(Schema.String),
  tap: Schema.optional(Binding),
  hold: Schema.optional(Binding),
  double: Schema.optional(Binding),
  release: Schema.optional(Binding),
  turn: Schema.optional(Binding),
  pushTurn: Schema.optional(Binding),
  press: Schema.optional(Binding),
  touch: Schema.optional(Binding),
  touchHold: Schema.optional(Binding),
  touchDouble: Schema.optional(Binding),
  swipeLeft: Schema.optional(Binding),
  swipeRight: Schema.optional(Binding),
  show: Schema.optional(Show),
});
export type Bindings = typeof Bindings.Type;

/** A struct of plain fields: what Config can read from a tile's saved values. */
export type ConfigSchema = Schema.Struct<Schema.Struct.Fields>;

/**
 * A ready-made tile a plugin offers, to drop on a deck. Its `config` is what
 * the user sets per tile (which app, which mixer slot); `tile` turns a
 * complete config into the tile's bindings, with the plugin's own actions and
 * sources. A tile may be placed before it is configured: it waits, showing
 * "Set up", until its config resolves.
 */
// oxlint-disable-next-line systemcontrol/schema-data -- holds the config Schema and the function that builds the tile.
export interface Preset<C extends ConfigSchema = ConfigSchema> {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly icon: string | undefined;
  readonly surface: Surface;
  readonly config: C;
  readonly tile: (config: C['Type']) => Bindings;
}

// oxlint-disable-next-line typescript/no-explicit-any -- erases the contravariant tile function
export type Any = Preset<any>;

const none = Schema.Struct({});

export const make = <C extends ConfigSchema = typeof none>(
  id: string,
  options: {
    readonly title: string;
    readonly description: string;
    readonly icon?: string;
    readonly surface: Surface;
    readonly config?: C;
    readonly tile: (config: C['Type']) => Bindings;
  },
): Preset<C> => ({
  id,
  title: options.title,
  description: options.description,
  icon: options.icon,
  surface: options.surface,
  config: (options.config ?? none) as C,
  tile: options.tile,
});

/** A preset resolved for one tile: its bindings, or what it still needs. */
export const Resolved = Schema.Union([
  Schema.TaggedStruct('Ready', {
    title: Schema.String,
    icon: Schema.optional(Schema.String),
    tile: Bindings,
  }),
  Schema.TaggedStruct('Unconfigured', {
    title: Schema.String,
    icon: Schema.optional(Schema.String),
    message: Schema.String,
  }),
]);
export type Resolved = typeof Resolved.Type;

/**
 * Resolves a tile's config with Effect's Config module: the values saved on
 * the tile first, then the configuration the app runs with (the environment
 * by default), so a plugin can take a default from there. Missing or invalid
 * values leave the tile unconfigured, with Config's message saying which.
 */
export const resolve = (preset: Any, values: unknown): Effect.Effect<Resolved> =>
  Effect.flatMap(Effect.service(ConfigProvider.ConfigProvider), (ambient) =>
    Config.schema(preset.config)
      .parse(ConfigProvider.orElse(ConfigProvider.fromUnknown(values ?? {}), ambient))
      .pipe(
        Effect.map((config): Resolved => ({
          _tag: 'Ready',
          title: preset.title,
          ...(preset.icon === undefined ? {} : { icon: preset.icon }),
          tile: preset.tile(config),
        })),
        Effect.catch((error) =>
          Effect.succeed<Resolved>({
            _tag: 'Unconfigured',
            title: preset.title,
            ...(preset.icon === undefined ? {} : { icon: preset.icon }),
            message: error.message,
          }),
        ),
      ),
  );
