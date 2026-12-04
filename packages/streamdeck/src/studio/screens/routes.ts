import { Effect, Schema } from 'effect';
import { Route } from 'effect/ui';

export const DeckMode = Schema.Literals(['use', 'edit']);
export type DeckMode = typeof DeckMode.Type;

export const Outcome = Schema.Literals(['success', 'failure']);
export type Outcome = typeof Outcome.Type;

/**
 * The Studio's screens. The deck's mode and every filter live in the URL,
 * so a reload or a shared link shows the same thing.
 */
export const StudioRoute = Route.union({
  Deck: Route.make('/', {
    search: { mode: DeckMode.pipe(Schema.withDecodingDefaultKey(Effect.succeed('use' as const))) },
  }),
  Plugins: Route.make('/plugins', { search: { q: Schema.optional(Schema.String) } }),
  Activity: Route.make('/activity', { search: { outcome: Schema.optional(Outcome) } }),
  Settings: Route.make('/settings'),
  NotFound: Route.make('/*'),
});
export type StudioRoute = typeof StudioRoute.Type;
