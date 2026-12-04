import type { Effect, Option } from 'effect';
import type { About } from './Face.ts';
import type * as Source from './Source.ts';

/**
 * A plugin offering a detailed view for things other plugins show: given what
 * a face is about (an app, say), its handler answers with the input of
 * `source` that shows it, or none. The mixer shows Spotify's volume; the media
 * plugin recognises Spotify and expands it into its now-playing panel, without
 * either knowing the other.
 */
// oxlint-disable-next-line systemcontrol/schema-data -- holds the source whose panel it opens.
export interface Expand<Id extends string = string, S extends Source.Any = Source.Any> {
  readonly id: Id;
  readonly title: string;
  readonly description: string;
  /** The source whose panel shows what was recognised. */
  readonly source: S;
}

export type Any = Expand<string, Source.Any>;

/** Recognises what a face is about: the input of the expander's source, or none. */
export type Handler<X extends Any> = (
  about: About,
) => Effect.Effect<Option.Option<X['source']['input']['Type']>>;

export const make = <const Id extends string, S extends Source.Any>(
  id: Id,
  options: { readonly title: string; readonly description: string; readonly source: S },
): Expand<Id, S> => ({ id, ...options });
