import { Effect, Layer, Stream, type Scope } from 'effect';
import type * as Action from './Action.ts';
import type * as Preset from './Preset.ts';
import type * as Source from './Source.ts';
import { Registry } from '../registry/Registry.ts';

/**
 * A named set of actions and sources. The definition is pure contract, so the
 * Studio, the CLI and the MCP server can list it without running anything;
 * `toLayer` supplies the implementation, like `RpcGroup.toLayer`.
 *
 * Every action and source id starts with `<plugin id>.`.
 */
export interface Plugin<
  Id extends string = string,
  A extends Action.Any = Action.Any,
  S extends Source.Any = Source.Any,
> {
  readonly id: Id;
  readonly title: string;
  readonly description: string;
  readonly icon: string | undefined;
  /**
   * CSS for how this plugin's faces and panels look on a deck, keyed by their
   * `look`, e.g. `[data-look='call'] .face-value { color: #5865f2 }`. A deck
   * scopes it to the plugin's own surfaces, so it can't restyle anything else.
   */
  readonly styles: string | undefined;
  readonly actions: ReadonlyArray<A>;
  readonly sources: ReadonlyArray<S>;
  /** Ready-made tiles of this plugin's actions and sources, to drop on a deck. */
  readonly presets: ReadonlyArray<Preset.Any>;
  /**
   * Builds the handlers once, registers them with the `Registry` for the
   * Layer's lifetime and unregisters them when it closes. Handlers capture the
   * services they need while building, so they require none at call time.
   */
  readonly toLayer: <E, R>(
    build: Effect.Effect<Handlers<A, S>, E, R>,
  ) => Layer.Layer<never, E, Exclude<R, Scope.Scope> | Registry>;
}

export type Any = Plugin<string, Action.Any, Source.Any>;

export type ActionHandler<A extends Action.Any> = (
  input: A['input']['Type'],
) => Effect.Effect<A['output']['Type'], A['error']['Type']>;

export type SourceHandler<S extends Source.Any> = (
  input: S['input']['Type'],
) => Stream.Stream<S['value']['Type'], unknown>;

export type Handlers<A extends Action.Any, S extends Source.Any> = {
  readonly [X in A as X['id']]: ActionHandler<X>;
} & {
  readonly [X in S as X['id']]: SourceHandler<X>;
};

export const make = <
  const Id extends string,
  const A extends ReadonlyArray<Action.Any> = readonly [],
  const S extends ReadonlyArray<Source.Any> = readonly [],
>(
  id: Id,
  options: {
    readonly title: string;
    readonly description: string;
    readonly icon?: string;
    readonly styles?: string;
    readonly actions?: A;
    readonly sources?: S;
    readonly presets?: ReadonlyArray<Preset.Any>;
  },
): Plugin<Id, A[number], S[number]> => {
  const actions = options.actions ?? ([] as unknown as A);
  const sources = options.sources ?? ([] as unknown as S);
  const seen = new Set<string>();
  const presets = options.presets ?? [];
  for (const operation of [...actions, ...sources, ...presets]) {
    if (!operation.id.startsWith(`${id}.`))
      throw new Error(`Plugin ${id}: ${operation.id} must start with "${id}."`);
    if (seen.has(operation.id)) throw new Error(`Plugin ${id}: ${operation.id} is declared twice.`);
    seen.add(operation.id);
  }
  const plugin: Plugin<Id, A[number], S[number]> = {
    id,
    title: options.title,
    description: options.description,
    icon: options.icon,
    styles: options.styles,
    actions,
    sources,
    presets,
    toLayer: (build) =>
      Layer.effectDiscard(
        Effect.gen(function* () {
          const handlers = yield* build;
          const registry = yield* Registry;
          yield* registry.register(plugin, handlers as Readonly<Record<string, unknown>>);
        }),
      ),
  };
  return plugin;
};
