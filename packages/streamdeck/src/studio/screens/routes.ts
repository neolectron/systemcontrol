import { Effect, Schema } from 'effect';
import { Route } from 'effect/ui';

export const DeckMode = Schema.Literals(['use', 'edit']);
export type DeckMode = typeof DeckMode.Type;

/** The side column's tabs. */
export const Pane = Schema.Literals(['library', 'activity', 'settings']);
export type Pane = typeof Pane.Type;

export const Outcome = Schema.Literals(['success', 'failure']);
export type Outcome = typeof Outcome.Type;

/**
 * The Studio: one screen, the deck. Its mode, the side column's tab and
 * every filter live in the URL,
 * so a reload or a shared link shows the same thing.
 */
export const StudioRoute = Route.union({
  Deck: Route.make('/', {
    search: {
      mode: DeckMode.pipe(Schema.withDecodingDefaultKey(Effect.succeed('use' as const))),
      /** The side column's tab. */
      pane: Pane.pipe(Schema.withDecodingDefaultKey(Effect.succeed('library' as const))),
      /** The activity tab's filter. */
      outcome: Schema.optional(Outcome),
    },
  }),
  NotFound: Route.make('/*'),
});
export type StudioRoute = typeof StudioRoute.Type;
