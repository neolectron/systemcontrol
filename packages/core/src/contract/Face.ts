import { Schema } from 'effect';

/** How a value reads at a glance; every surface maps tones to its own palette. */
export const Tone = Schema.Literals(['neutral', 'active', 'positive', 'warning', 'danger']);
export type Tone = typeof Tone.Type;

/**
 * What a source value looks like on a key, a dial segment, a web card or a
 * terminal line. Plain data, so every surface draws the same thing.
 */
/**
 * What a face is about, beyond how it looks, so other plugins can recognise
 * it: the app behind a mixer slot, named as the desktop names it.
 */
export const About = Schema.Struct({
  app: Schema.optional(
    Schema.Struct({
      /** Its id, such as its binary or desktop entry: `spotifast`, `firefox`. */
      key: Schema.String,
      name: Schema.String,
    }),
  ),
});
export type About = typeof About.Type;

export const Face = Schema.Struct({
  /** Icon name from the shared icon set. */
  icon: Schema.optional(Schema.String),
  /** Short label, e.g. a unit or a device name. */
  title: Schema.optional(Schema.String),
  /** The value, e.g. `Running`, `42 %`, `3`. */
  value: Schema.optional(Schema.String),
  tone: Schema.optional(Tone),
  /** 0 to 1, drawn as a bar or an arc. */
  progress: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  /**
   * 0 to 1, drawn as the tile's background rising from the bottom in the
   * tone's colour, like a glass filling: a load such as CPU or memory.
   */
  fill: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  /**
   * A level drawn as a ring around the icon, 0 to 1. Past `mark` (the
   * nominal level, such as 100 % of a volume that boosts to 200 %) it turns
   * yellow, then red.
   */
  gauge: Schema.optional(
    Schema.Struct({
      value: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
      mark: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
    }),
  ),
  /**
   * A live level over the gauge, like a VU meter: `level` follows the sound,
   * `peak` is a mark floating at the recent highest. Both 0–1.
   */
  meter: Schema.optional(
    Schema.Struct({
      level: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
      peak: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
    }),
  ),
  /** A picture drawn in place of the icon, such as an app icon (data: or http: URL). */
  image: Schema.optional(Schema.String),
  /** Artwork filling the whole tile, such as album art; text sits on a dark band over it. */
  art: Schema.optional(Schema.String),
  /**
   * The panel a tap opens when the surface has nothing else bound: an
   * operation of the plugin's own and its input. For another plugin's view,
   * say what the face is `about` instead and let that plugin expand it.
   */
  opens: Schema.optional(Schema.Struct({ operation: Schema.String, input: Schema.Json })),
  /**
   * What the face is about. When it doesn't open a panel itself, the Registry
   * asks the plugins' expanders and opens the first that recognises it.
   */
  about: Schema.optional(About),
  /** Nothing to show here, such as an empty mixer slot: a panel may cover it. */
  vacant: Schema.optional(Schema.Boolean),
  /**
   * A look of the plugin's own, styled by the plugin's `styles`: drawn as
   * `data-look`, inside an element marked with the plugin's id.
   */
  look: Schema.optional(Schema.String),
});
export type Face = typeof Face.Type;

/**
 * A source's detailed view, drawn across several screen segments when a
 * binding opens it (Spotify's now playing, a Discord call). Plain data like
 * a Face, so the deck, the browser and a terminal draw it alike.
 */
export const Panel = Schema.Struct({
  title: Schema.String,
  /** The second line, e.g. the artists or the channel. */
  subtitle: Schema.optional(Schema.String),
  /** Small text at the right, e.g. `1:23 / 3:45`. */
  detail: Schema.optional(Schema.String),
  icon: Schema.optional(Schema.String),
  /** Artwork shown large at the left, such as album art. */
  art: Schema.optional(Schema.String),
  tone: Schema.optional(Tone),
  progress: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  /** As a Face's `look`. */
  look: Schema.optional(Schema.String),
});
export type Panel = typeof Panel.Type;

/** A Face as a Panel, for sources without a panel of their own. */
export const panelOf = (face: Face, fallback: string): Panel => ({
  title: face.title ?? fallback,
  ...(face.value === undefined ? {} : { subtitle: face.value }),
  ...(face.icon === undefined ? {} : { icon: face.icon }),
  ...((face.art ?? face.image) === undefined ? {} : { art: face.art ?? face.image }),
  ...(face.tone === undefined ? {} : { tone: face.tone }),
  ...((face.progress ?? face.fill) === undefined ? {} : { progress: face.progress ?? face.fill }),
});
