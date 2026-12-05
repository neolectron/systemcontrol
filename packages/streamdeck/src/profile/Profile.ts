import { Schema } from 'effect';

/** A plugin action and its JSON input, as every adapter receives it. */
export const Binding = Schema.Struct({
  action: Schema.String,
  input: Schema.Json,
});
export type Binding = typeof Binding.Type;

/** An action or source whose face a tile shows. */
export const Show = Schema.Struct({
  operation: Schema.String,
  input: Schema.Json,
});
export type Show = typeof Show.Type;

/**
 * A plugin's ready-made tile and the config set for it here, possibly
 * incomplete: the engine turns it into bindings once its config resolves.
 */
export const PresetRef = Schema.Struct({ id: Schema.String, config: Schema.Json });
export type PresetRef = typeof PresetRef.Type;

/**
 * One key. Each gesture runs its own action; `release` runs whenever the key
 * comes back up (or the press is cancelled), so hold + release make a
 * push-to-talk. The key shows `show`, or the face of its tap action (a toggle
 * shows the state it toggles).
 */
export const Tile = Schema.Struct({
  label: Schema.optional(Schema.String),
  /** A plugin's preset; the bindings set here override its own. */
  preset: Schema.optional(PresetRef),
  icon: Schema.optional(Schema.String),
  tap: Schema.optional(Binding),
  hold: Schema.optional(Binding),
  double: Schema.optional(Binding),
  release: Schema.optional(Binding),
  show: Schema.optional(Show),
});
export type Tile = typeof Tile.Type;

/**
 * One dial: its knob and the touch-screen segment above it, with every
 * gesture the hardware has. Turning runs `turn`, or `pushTurn` while the knob
 * is held down, with the rotation merged into the input as `delta`. The knob
 * presses like a key (`press`, `hold`, `double`, `release`). The segment
 * takes taps (`touch`, falling back to `press`), long presses, double taps
 * and horizontal swipes.
 */
export const Dial = Schema.Struct({
  label: Schema.optional(Schema.String),
  /** A plugin's preset; the bindings set here override its own. */
  preset: Schema.optional(PresetRef),
  icon: Schema.optional(Schema.String),
  turn: Schema.optional(Binding),
  pushTurn: Schema.optional(Binding),
  press: Schema.optional(Binding),
  hold: Schema.optional(Binding),
  double: Schema.optional(Binding),
  release: Schema.optional(Binding),
  touch: Schema.optional(Binding),
  touchHold: Schema.optional(Binding),
  touchDouble: Schema.optional(Binding),
  swipeLeft: Schema.optional(Binding),
  swipeRight: Schema.optional(Binding),
  show: Schema.optional(Show),
});
export type Dial = typeof Dial.Type;

export const PageId = Schema.String.check(Schema.isMinLength(1));

/** A screenful of keys and dials. Folders are pages opened by `deck.open-page`. */
export const Page = Schema.Struct({
  id: PageId,
  name: Schema.String,
  /** Keys by index; a missing index is an empty key. */
  keys: Schema.Record(Schema.String, Tile),
  dials: Schema.Record(Schema.String, Dial),
  /**
   * A plugin's strip preset: the app that fills every dial of the page. A
   * dial set here overrides it at that index.
   */
  strip: Schema.optional(PresetRef),
});
export type Page = typeof Page.Type;

export const Profile = Schema.Struct({
  home: PageId,
  pages: Schema.Array(Page),
});
export type Profile = typeof Profile.Type;

/** Whether a key opens page `id`: a folder key. */
export const opensPage = (tile: Tile, id: string) =>
  [tile.tap, tile.hold, tile.double].some((binding) => {
    const input = binding?.input;
    return (
      binding?.action === 'deck.open-page' &&
      typeof input === 'object' &&
      input !== null &&
      !Array.isArray(input) &&
      (input as Record<string, unknown>)['page'] === id
    );
  });

/** The pages to switch between: home and every page no key opens (folders aside). */
export const topPages = (profile: Profile): ReadonlyArray<Page> =>
  profile.pages.filter(
    (page) =>
      page.id === profile.home ||
      !profile.pages.some((other) =>
        Object.values(other.keys).some((tile) => opensPage(tile, page.id)),
      ),
  );

const blank: Page = { id: 'home', name: 'Home', keys: {}, dials: {} };
export const empty: Profile = { home: 'home', pages: [blank] };

/** Where the deck is: the page stack, home first. Persisted, so a restart lands on the same page. */
export const Navigation = Schema.Struct({ stack: Schema.Array(PageId) });
export type Navigation = typeof Navigation.Type;

export const page = (profile: Profile, navigation: Navigation): Page => {
  const id = navigation.stack.at(-1) ?? profile.home;
  return (
    profile.pages.find((candidate) => candidate.id === id) ??
    profile.pages.find((candidate) => candidate.id === profile.home) ??
    blank
  );
};
