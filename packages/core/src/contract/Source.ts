import { NoInput, type Codec } from './Action.ts';
import type { Face, Panel } from './Face.ts';

/**
 * Live data a plugin publishes: a Stream of values for a given input, such as
 * a unit's state or the default sink's volume. The latest value is what a tile
 * shows; a query is the first element.
 *
 * Handlers should emit only on change and share one upstream watch per input;
 * the Registry already shares one subscription per (source, input) across
 * every consumer.
 */
export interface Source<
  Id extends string = string,
  I extends Codec = Codec,
  A extends Codec = Codec,
> {
  readonly _tag: 'Source';
  readonly id: Id;
  readonly title: string;
  readonly description: string;
  readonly input: I;
  readonly value: A;
  readonly icon: string | undefined;
  /** How a value looks on a tile. Without it, surfaces show the value as text. */
  readonly present: ((value: A['Type'], input: I['Type']) => Face) | undefined;
  /**
   * The detailed view a deck can open across several screen segments.
   * Without it, the panel shows the tile's face, larger.
   */
  readonly panel: ((value: A['Type'], input: I['Type']) => Panel) | undefined;
}

// oxlint-disable-next-line typescript/no-explicit-any -- erases the contravariant present type
export type Any = Source<string, any, any>;

export const make = <const Id extends string, A extends Codec, I extends Codec = NoInput>(
  id: Id,
  options: {
    readonly title: string;
    readonly description: string;
    readonly value: A;
    readonly input?: I;
    readonly icon?: string;
    readonly present?: (value: A['Type'], input: I['Type']) => Face;
    readonly panel?: (value: A['Type'], input: I['Type']) => Panel;
  },
): Source<Id, I, A> => ({
  _tag: 'Source',
  id,
  title: options.title,
  description: options.description,
  input: (options.input ?? NoInput) as I,
  value: options.value,
  icon: options.icon,
  present: options.present,
  panel: options.panel,
});

/** A source with its input: what a tile or a feedback link watches. */
// oxlint-disable-next-line systemcontrol/schema-data -- holds a Source definition, which no Schema describes.
export interface Ref {
  readonly source: Any;
  readonly input: unknown;
}

export const ref = <S extends Any>(source: S, input: S['input']['Type']): Ref => ({
  source,
  input,
});
