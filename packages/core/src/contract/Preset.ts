import { Config, ConfigProvider, Effect, Schema } from 'effect';
import type * as Source from './Source.ts';

/** An action and its JSON input, as a gesture runs it. */
export const Binding = Schema.Struct({ action: Schema.String, input: Schema.Json });
export type Binding = typeof Binding.Type;

/** An action or source whose face a surface shows. */
export const Show = Schema.Struct({ operation: Schema.String, input: Schema.Json });
export type Show = typeof Show.Type;

/**
 * Where a preset goes: a key, a dial (its knob and its screen segment), or
 * the whole strip, every dial of a page, as one plugin's app.
 */
export const Surface = Schema.Literals(['key', 'dial', 'strip']);

/** What a preset knows of the deck it lands on. */
export const Deck = Schema.Struct({ dials: Schema.Int });
export type Deck = typeof Deck.Type;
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

/**
 * A ready tile a plugin offers from what it sees now, such as a switch for a
 * service that runs: the preset's config filled in, so it works once dropped.
 */
export const Offer = Schema.Struct({
  title: Schema.String,
  icon: Schema.optional(Schema.String),
  config: Schema.Json,
});
export type Offer = typeof Offer.Type;
export const Offers = Schema.Array(Offer);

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
  /**
   * The tile's bindings from its config; for a strip, one per dial, given
   * how many dials the deck has (a missing entry leaves its dial empty).
   */
  readonly tile: (config: C['Type'], deck: Deck) => Bindings | ReadonlyArray<Bindings>;
  /**
   * A strip preset's touch screen, laid out live by the app: a source of the
   * same plugin whose value is a `Strip.Screen`. Without it, the screen is a
   * segment per dial, each showing its dial.
   */
  readonly screen: ((config: C['Type'], deck: Deck) => Show) | undefined;
  /** The source of the same plugin whose value lists ready tiles of this preset (`Offers`). */
  readonly offers: string | undefined;
}

// oxlint-disable-next-line typescript/no-explicit-any -- erases the contravariant tile function
export type Any = Preset<any>;

const none = Schema.Struct({});

type Options<C extends ConfigSchema> = {
  readonly title: string;
  readonly description: string;
  readonly icon?: string;
  readonly config?: C;
  /** A source whose value is `Offers`: tiles of this preset ready to drop, from live state. */
  readonly offers?: Source.Any & { readonly value: Schema.Codec<ReadonlyArray<Offer>, unknown> };
} & (
  | {
      readonly surface: 'key' | 'dial';
      readonly tile: (config: C['Type'], deck: Deck) => Bindings;
    }
  | {
      readonly surface: 'strip';
      readonly tile: (config: C['Type'], deck: Deck) => ReadonlyArray<Bindings>;
      readonly screen?: (config: C['Type'], deck: Deck) => Show;
    }
);

export const make = <C extends ConfigSchema = typeof none>(
  id: string,
  options: Options<C>,
): Preset<C> => ({
  id,
  title: options.title,
  description: options.description,
  icon: options.icon,
  surface: options.surface,
  config: (options.config ?? none) as C,
  tile: options.tile,
  screen: options.surface === 'strip' ? options.screen : undefined,
  offers: options.offers?.id,
});

/** A preset resolved for one tile: its bindings, or what it still needs. */
export const Resolved = Schema.Union([
  Schema.TaggedStruct('Ready', {
    title: Schema.String,
    icon: Schema.optional(Schema.String),
    tile: Bindings,
    /** A strip preset's bindings, one per dial. */
    strip: Schema.optional(Schema.Array(Bindings)),
    /** A strip preset's live screen layout, when it lays the screen out itself. */
    screen: Schema.optional(Show),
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
const isStrip = (tile: Bindings | ReadonlyArray<Bindings>): tile is ReadonlyArray<Bindings> =>
  Array.isArray(tile);

export const resolve = (
  preset: Any,
  values: unknown,
  deck: Deck = { dials: 0 },
): Effect.Effect<Resolved> =>
  Effect.flatMap(Effect.service(ConfigProvider.ConfigProvider), (ambient) =>
    Config.schema(preset.config)
      .parse(ConfigProvider.orElse(ConfigProvider.fromUnknown(values ?? {}), ambient))
      .pipe(
        Effect.map((config): Resolved => {
          const tile = preset.tile(config, deck);
          return {
            _tag: 'Ready',
            title: preset.title,
            ...(preset.icon === undefined ? {} : { icon: preset.icon }),
            ...(isStrip(tile) ? { tile: {}, strip: tile.slice(0, deck.dials) } : { tile }),
            ...(preset.screen === undefined ? {} : { screen: preset.screen(config, deck) }),
          };
        }),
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
