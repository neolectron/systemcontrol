import { Schema } from 'effect';
import type { Tone } from './Face.ts';
import type * as Source from './Source.ts';

/** Whether an adapter must ask before running the action (poweroff, stop a service…). */
export type Danger = 'none' | 'confirm';

/** A codec whose decoding and encoding need no services, so every adapter can run it. */
export type Codec = Schema.Codec<unknown, unknown, never, never>;

/** Parameter-free input. Adapters render it as an empty form, a flagless command, `{}` over HTTP. */
export const NoInput = Schema.Struct({});
export type NoInput = typeof NoInput;

/**
 * An operation a plugin performs. It is pure contract: the plugin's Layer
 * provides the handler, and every adapter (deck tile, CLI, MCP, HTTP) derives
 * its form, arguments and validation from these Schemas.
 */
export interface Action<
  Id extends string = string,
  I extends Codec = Codec,
  O extends Codec = Codec,
  E extends Codec = Codec,
> {
  readonly _tag: 'Action';
  readonly id: Id;
  readonly title: string;
  readonly description: string;
  readonly input: I;
  readonly output: O;
  readonly error: E;
  readonly danger: Danger;
  /** Icon name from the shared icon set; adapters without icons ignore it. */
  readonly icon: string | undefined;
  /** The colour its icon takes on a key, from the faces' palette: a power off is red. */
  readonly tone: Tone | undefined;
  /** The source that shows this action's effect, so a tile reflects it (a toggle shows on/off). */
  readonly feedback: ((input: I['Type']) => Source.Ref) | undefined;
}

// oxlint-disable-next-line typescript/no-explicit-any -- erases the contravariant handler types
export type Any = Action<string, any, any, any>;

export const make = <
  const Id extends string,
  I extends Codec = NoInput,
  O extends Codec = typeof Schema.Void,
  E extends Codec = typeof Schema.Never,
>(
  id: Id,
  options: {
    readonly title: string;
    readonly description: string;
    readonly input?: I;
    readonly output?: O;
    readonly error?: E;
    readonly danger?: Danger;
    readonly icon?: string;
    readonly tone?: Tone;
    readonly feedback?: (input: I['Type']) => Source.Ref;
  },
): Action<Id, I, O, E> => ({
  _tag: 'Action',
  id,
  title: options.title,
  description: options.description,
  input: (options.input ?? NoInput) as I,
  output: (options.output ?? Schema.Void) as O,
  error: (options.error ?? Schema.Never) as E,
  danger: options.danger ?? 'none',
  icon: options.icon,
  tone: options.tone,
  feedback: options.feedback,
});
