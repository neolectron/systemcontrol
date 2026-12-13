import {
  Deferred,
  Cause,
  Clock,
  Context,
  Effect,
  Equal,
  Exit,
  Layer,
  Metric,
  Option,
  Schedule,
  Schema,
  Scope,
  Stream,
  SubscriptionRef,
} from 'effect';
import type * as Action from '../contract/Action.ts';
import type * as Expand from '../contract/Expand.ts';
import { panelOf, type About, type Face, type Panel } from '../contract/Face.ts';
import type * as Plugin from '../contract/Plugin.ts';
import * as Preset from '../contract/Preset.ts';
import * as Suggest from '../contract/Suggest.ts';
import type * as Source from '../contract/Source.ts';
import * as Json from '../contract/Json.ts';
import { Looks } from '../contract/Looks.ts';
import * as Telemetry from '../telemetry/Telemetry.ts';

/** Why an untyped invocation did not produce a value. Typed failures carry the action's encoded error. */
export class InvocationError extends Schema.TaggedError<InvocationError>()('InvocationError', {
  operation: Schema.String,
  reason: Schema.Literals(['NotFound', 'InvalidInput', 'Failed', 'Defect']),
  message: Schema.String,
  error: Schema.optional(Schema.Json),
}) {}

/** The latest state of a source: its value, or why it is unavailable (the Registry keeps retrying). */
export const Live = <A extends Schema.Top>(value: A) =>
  Schema.Union([
    Schema.TaggedStruct('Ready', { value }),
    Schema.TaggedStruct('Unavailable', { message: Schema.String }),
  ]);
export type Live<A> =
  | { readonly _tag: 'Ready'; readonly value: A }
  | { readonly _tag: 'Unavailable'; readonly message: string };

export const Operation = Schema.Struct({
  kind: Schema.Literals(['action', 'source']),
  id: Schema.String,
  plugin: Schema.String,
  title: Schema.String,
  description: Schema.String,
  icon: Schema.optional(Schema.String),
  danger: Schema.Literals(['none', 'confirm']),
  /** Whether a source draws a panel of its own, beyond its face. */
  panel: Schema.Boolean,
  /** JSON Schema documents of the JSON encodings. */
  input: Schema.Json,
  output: Schema.Json,
});
export type Operation = typeof Operation.Type;

/** One invocation, whichever adapter made it. */
export const Activity = Schema.Struct({
  id: Schema.Int,
  action: Schema.String,
  input: Schema.Json,
  at: Schema.Number,
  durationMs: Schema.Number,
  outcome: Schema.Literals(['success', 'failure']),
  message: Schema.optional(Schema.String),
});
export type Activity = typeof Activity.Type;

/** How many invocations the activity log keeps. */
const remembered = 200;

/** A preset as the catalogue lists it; `config` is the JSON Schema document of its config. */
export const PresetInfo = Schema.Struct({
  id: Schema.String,
  plugin: Schema.String,
  title: Schema.String,
  description: Schema.String,
  icon: Schema.optional(Schema.String),
  surface: Preset.Surface,
  config: Schema.Json,
  /** The source listing ready tiles of this preset (`Preset.Offers`), if it offers any. */
  offers: Schema.optional(Schema.String),
});
export type PresetInfo = typeof PresetInfo.Type;

export const PluginInfo = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.String,
  icon: Schema.optional(Schema.String),
  /** Ready-made tiles; `config` is the JSON Schema document of what each tile sets. */
  presets: Schema.Array(PresetInfo),
  /** CSS for the plugin's looks on a deck; see `Plugin.styles`. */
  styles: Schema.optional(Schema.String),
  /** The same looks as CSS property objects; see `Plugin.looks`. */
  looks: Schema.optional(Looks),
  operations: Schema.Array(Operation),
});
export type PluginInfo = typeof PluginInfo.Type;

/** A Schema as a JSON Schema document, with the fields' suggestion sources (`Suggest.from`). */
const jsonSchema = (schema: Schema.Top) =>
  Schema.toJsonSchemaDocument(schema, {
    includeAnnotationKey: (key) => key === Suggest.keyword,
  }) as unknown as Schema.Json;
const icon = (value: string | undefined) => (value === undefined ? {} : { icon: value });

const describe = (plugin: Plugin.Any): PluginInfo => ({
  id: plugin.id,
  title: plugin.title,
  description: plugin.description,
  ...icon(plugin.icon),
  ...(plugin.styles === undefined ? {} : { styles: plugin.styles }),
  ...(plugin.looks === undefined ? {} : { looks: plugin.looks }),
  presets: plugin.presets.map((preset) => ({
    id: preset.id,
    plugin: plugin.id,
    title: preset.title,
    description: preset.description,
    ...icon(preset.icon),
    surface: preset.surface,
    config: jsonSchema(preset.config),
    ...(preset.offers === undefined ? {} : { offers: preset.offers }),
  })),
  operations: [
    ...plugin.actions.map((action): Operation => ({
      kind: 'action',
      id: action.id,
      plugin: plugin.id,
      title: action.title,
      description: action.description,
      ...icon(action.icon),
      danger: action.danger,
      panel: false,
      input: jsonSchema(action.input),
      output: jsonSchema(action.output),
    })),
    ...plugin.sources.map((source): Operation => ({
      kind: 'source',
      id: source.id,
      plugin: plugin.id,
      title: source.title,
      description: source.description,
      ...icon(source.icon),
      danger: 'none',
      panel: source.panel !== undefined,
      input: jsonSchema(source.input),
      output: jsonSchema(source.value),
    })),
  ],
});

type Entry =
  | {
      readonly kind: 'action';
      readonly definition: Action.Action;
      readonly run: Plugin.ActionHandler<Action.Action>;
    }
  | {
      readonly kind: 'source';
      readonly definition: Source.Source;
      readonly watch: Plugin.SourceHandler<Source.Source>;
    };

const strict = { onExcessProperty: 'error' } as const;
const invalidInput = (id: string) => (error: Schema.SchemaError) =>
  new InvocationError({ operation: id, reason: 'InvalidInput', message: error.message });
/** A value without a `present`, at a glance: lists by their size, records by their title only. */
const glance = (value: unknown): string | undefined =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : Array.isArray(value)
      ? String(value.length)
      : undefined;
const presentWith =
  (source: Source.Source, input: unknown) =>
  (state: Live<unknown>): Live<Face> =>
    state._tag === 'Unavailable'
      ? state
      : {
          _tag: 'Ready',
          value: source.present?.(state.value, input) ?? {
            ...icon(source.icon),
            title: source.title,
            ...(glance(state.value) === undefined ? {} : { value: glance(state.value) }),
          },
        };
const panelWith = (source: Source.Source, input: unknown) => {
  const face = presentWith(source, input);
  return (state: Live<unknown>): Live<Panel> =>
    state._tag === 'Unavailable'
      ? state
      : {
          _tag: 'Ready',
          value:
            source.panel?.(state.value, input) ??
            panelOf((face(state) as { readonly value: Face }).value, source.title),
        };
};
const message = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};
/** How long a failing source waits before its next try: 2 s, doubling, at most 2 min. */
export const backoff = (attempt: number) => Math.min(2000 * 2 ** attempt, 120_000);

export class Registry extends Context.Service<
  Registry,
  {
    /** Adds a plugin for the current Scope; its operations disappear when the Scope closes. */
    readonly register: (
      plugin: Plugin.Any,
      handlers: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    readonly plugins: Effect.Effect<ReadonlyArray<PluginInfo>>;
    /** The catalogue, then every change to it. */
    readonly catalogue: Stream.Stream<ReadonlyArray<PluginInfo>>;
    /** The latest invocations, newest first, then every change. */
    readonly activity: Stream.Stream<ReadonlyArray<Activity>>;
    /** Runs an action from JSON, as the CLI, MCP and HTTP adapters receive it. */
    readonly invoke: (id: string, input: unknown) => Effect.Effect<Schema.Json, InvocationError>;
    /** A source's live JSON value. One upstream subscription is shared per (source, input). */
    readonly watch: (
      id: string,
      input: unknown,
    ) => Stream.Stream<Live<Schema.Json>, InvocationError>;
    /** Runs an action with typed input and output. */
    readonly run: <A extends Action.Any>(
      action: A,
      input: A['input']['Type'],
    ) => Effect.Effect<A['output']['Type'], A['error']['Type'] | InvocationError>;
    /** A source's typed live value, sharing the same subscription as `watch`. */
    readonly observe: <S extends Source.Any>(
      source: S,
      input: S['input']['Type'],
    ) => Stream.Stream<Live<S['value']['Type']>, InvocationError>;
    /**
     * How an operation looks right now: a source through its `present`, an
     * action through its feedback source, or its static title and icon.
     */
    readonly face: (id: string, input: unknown) => Stream.Stream<Live<Face>, InvocationError>;
    /**
     * The detailed view of an operation, for a wide screen area: a source's
     * `panel`, else its face; an action shows its feedback source.
     */
    readonly panel: (id: string, input: unknown) => Stream.Stream<Live<Panel>, InvocationError>;
    /**
     * The panel that shows what a face is about: the first plugin whose
     * expander recognises it, as an operation and its JSON input.
     */
    readonly expand: (
      about: About,
    ) => Effect.Effect<Option.Option<{ readonly operation: string; readonly input: Schema.Json }>>;
    /** A preset resolved with a tile's saved config: its bindings, or what it still needs. */
    readonly preset: (
      id: string,
      config: unknown,
      deck?: Preset.Deck,
    ) => Effect.Effect<Preset.Resolved, InvocationError>;
  }
>()('@systemcontrol/core/Registry') {
  static readonly layer = Layer.effect(
    Registry,
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const entries = new Map<string, Entry>();
      const owners = new Map<string, Plugin.Any>();
      /** Expanders in registration order, with their handlers. */
      const expanders = new Map<
        string,
        {
          readonly definition: Expand.Expand<string, Source.Source>;
          readonly match: Expand.Handler<Expand.Expand<string, Source.Source>>;
        }
      >();
      const expand = (about: About) =>
        Effect.gen(function* () {
          for (const { definition, match } of expanders.values()) {
            const found = yield* match(about).pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () => Effect.succeedNone,
                  onSome: (input) =>
                    Schema.encodeEffect(Schema.toCodecJson(definition.source.input))(input).pipe(
                      Effect.map((json) =>
                        Option.some({
                          operation: definition.source.id,
                          input: json as Schema.Json,
                        }),
                      ),
                    ),
                }),
              ),
              // A failing or confused expander only means it doesn't recognise this.
              Effect.catchCause(() => Effect.succeedNone),
            );
            if (Option.isSome(found)) return found;
          }
          return Option.none();
        });
      /** A face that is about something and opens nothing gets the panel that expands it. */
      const expanded = (live: Live<Face>): Effect.Effect<Live<Face>> =>
        live._tag !== 'Ready' || live.value.about === undefined || live.value.opens !== undefined
          ? Effect.succeed(live)
          : Effect.map(expand(live.value.about), (opens) =>
              Option.isNone(opens)
                ? live
                : { ...live, value: { ...live.value, opens: opens.value } },
            );
      const findPreset = (id: string) =>
        [...owners.values()].flatMap((plugin) => plugin.presets).find((each) => each.id === id);
      const catalogue = yield* SubscriptionRef.make<ReadonlyArray<PluginInfo>>([]);
      const shared = new Map<string, Stream.Stream<Live<unknown>>>();
      // Running any action (a tap on a failing tile) wakes every source waiting to retry.
      let wake = Deferred.makeUnsafe<void>();
      const wakeSources = Effect.suspend(() => {
        const woken = wake;
        wake = Deferred.makeUnsafe<void>();
        return Deferred.succeed(woken, undefined);
      });
      const log = yield* SubscriptionRef.make<ReadonlyArray<Activity>>([]);
      let invocations = 0;
      const record = (
        action: string,
        input: unknown,
        at: number,
        failure: InvocationError | undefined,
      ) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          SubscriptionRef.update(log, (logged) =>
            [
              {
                id: ++invocations,
                action,
                input: (input ?? null) as Schema.Json,
                at,
                durationMs: now - at,
                outcome: failure ? ('failure' as const) : ('success' as const),
                ...(failure ? { message: failure.message } : {}),
              },
              ...logged,
            ].slice(0, remembered),
          ),
        );
      const publish = Effect.suspend(() =>
        SubscriptionRef.set(catalogue, [...owners.values()].map(describe)),
      );

      const entry = (id: string) =>
        Effect.fromNullishOr(entries.get(id)).pipe(
          Effect.mapError(
            () =>
              new InvocationError({
                operation: id,
                reason: 'NotFound',
                message: `Unknown operation ${id}.`,
              }),
          ),
        );

      const live = (
        source: Source.Source,
        watch: Plugin.SourceHandler<Source.Source>,
        input: unknown,
      ): Effect.Effect<Stream.Stream<Live<unknown>>, InvocationError> =>
        Effect.gen(function* () {
          const encoded = yield* Schema.encodeEffect(Schema.toCodecJson(source.input))(input).pipe(
            Effect.mapError(invalidInput(source.id)),
          );
          const key = `${source.id}\u0000${Json.stringify(encoded)}`;
          const existing = shared.get(key);
          if (existing) return existing;
          const attributes = { operation: source.id };
          // Logged once per outage: retries are counted, not logged.
          let failing = false;
          let attempt = 0;
          const pause = Effect.suspend(() =>
            Effect.raceFirst(Effect.sleep(backoff(attempt++)), Deferred.await(wake)),
          );
          const states: Stream.Stream<Live<unknown>> = watch(input).pipe(
            Stream.tap(() =>
              Effect.andThen(
                Effect.sync(() => {
                  failing = false;
                  attempt = 0;
                }),
                Metric.update(Metric.withAttributes(Telemetry.sourceUpdates, attributes), 1),
              ),
            ),
            Stream.map((value): Live<unknown> => ({ _tag: 'Ready', value })),
            Stream.catchCause((cause) =>
              Stream.fromEffect(
                Effect.all([
                  Metric.update(Metric.withAttributes(Telemetry.sourceFailures, attributes), 1),
                  failing
                    ? Effect.void
                    : Effect.logWarning(`Source ${source.id} failed: ${message(cause)}`).pipe(
                        Effect.annotateLogs({ ...attributes, cause: Cause.pretty(cause) }),
                        Effect.tap(() =>
                          Effect.sync(() => {
                            failing = true;
                          }),
                        ),
                      ),
                ]),
              ).pipe(
                Stream.as<Live<unknown>>({ _tag: 'Unavailable', message: message(cause) }),
                Stream.concat(Stream.fromEffectDrain(pause)),
                Stream.concat(Stream.failCause(cause)),
              ),
            ),
            Stream.retry(Schedule.forever),
            Stream.orDie,
            Stream.changesWith((a: Live<unknown>, b: Live<unknown>) => Equal.equals(a, b)),
          );
          const stream = yield* Stream.share(states, {
            capacity: 1,
            strategy: 'sliding',
            replay: 1,
          }).pipe(Scope.provide(scope));
          shared.set(key, stream);
          yield* Metric.update(Telemetry.sourcesWatched, shared.size);
          return stream;
        });

      /** A source's live value drawn one way, or an action's through its feedback source. */
      const shown = <A>(
        id: string,
        input: unknown,
        draw: (source: Source.Source, input: unknown) => (state: Live<unknown>) => Live<A>,
        plain: (action: Action.Action) => A,
      ) =>
        Stream.unwrap(
          Effect.gen(function* (): Effect.fn.Return<Stream.Stream<Live<A>>, InvocationError> {
            const found = yield* entry(id);
            const decoded = yield* Schema.decodeUnknownEffect(
              Schema.toCodecJson(found.definition.input),
              strict,
            )(input).pipe(Effect.mapError(invalidInput(id)));
            if (found.kind === 'source')
              return (yield* live(found.definition, found.watch, decoded)).pipe(
                Stream.map(draw(found.definition, decoded)),
              );
            const reflected = found.definition.feedback?.(decoded);
            const target = reflected && entries.get(reflected.source.id);
            if (!reflected || target?.kind !== 'source')
              return Stream.succeed<Live<A>>({ _tag: 'Ready', value: plain(found.definition) });
            return (yield* live(target.definition, target.watch, reflected.input)).pipe(
              Stream.map(draw(target.definition, reflected.input)),
            );
          }),
        );

      const service: Registry['Service'] = {
        register: (plugin, handlers) =>
          Effect.gen(function* () {
            if (owners.has(plugin.id))
              return yield* Effect.die(new Error(`Plugin ${plugin.id} is already registered.`));
            owners.set(plugin.id, plugin);
            for (const action of plugin.actions)
              entries.set(action.id, {
                kind: 'action',
                definition: action,
                run: handlers[action.id] as Plugin.ActionHandler<Action.Action>,
              });
            for (const expander of plugin.expands)
              expanders.set(expander.id, {
                definition: expander as Expand.Expand<string, Source.Source>,
                match: handlers[expander.id] as Expand.Handler<
                  Expand.Expand<string, Source.Source>
                >,
              });
            for (const source of plugin.sources)
              entries.set(source.id, {
                kind: 'source',
                definition: source,
                watch: handlers[source.id] as Plugin.SourceHandler<Source.Source>,
              });
            yield* publish;
            yield* Effect.addFinalizer(() =>
              Effect.gen(function* () {
                owners.delete(plugin.id);
                for (const expander of plugin.expands) expanders.delete(expander.id);
                for (const operation of [...plugin.actions, ...plugin.sources]) {
                  entries.delete(operation.id);
                  for (const key of shared.keys())
                    if (key.startsWith(`${operation.id}\u0000`)) shared.delete(key);
                }
                yield* publish;
              }),
            );
          }),
        preset: (id, config, deck) => {
          const found = findPreset(id);
          return found === undefined
            ? Effect.fail(
                new InvocationError({
                  operation: id,
                  reason: 'NotFound',
                  message: `Unknown preset ${id}.`,
                }),
              )
            : Preset.resolve(found, config, deck);
        },
        plugins: SubscriptionRef.get(catalogue),
        catalogue: SubscriptionRef.changes(catalogue),
        activity: SubscriptionRef.changes(log),
        invoke: (id, input) =>
          Effect.gen(function* () {
            yield* wakeSources;
            const found = yield* entry(id);
            if (found.kind !== 'action')
              return yield* new InvocationError({
                operation: id,
                reason: 'NotFound',
                message: `${id} is a source; watch it instead.`,
              });
            const action = found.definition;
            const decoded = yield* Schema.decodeUnknownEffect(
              Schema.toCodecJson(action.input),
              strict,
            )(input).pipe(Effect.mapError(invalidInput(id)));
            const output = yield* found.run(decoded).pipe(
              Effect.catchCause((cause) =>
                Cause.hasFails(cause)
                  ? Schema.encodeEffect(Schema.toCodecJson(action.error))(Cause.squash(cause)).pipe(
                      Effect.orDie,
                      Effect.flatMap((error) =>
                        Effect.fail(
                          new InvocationError({
                            operation: id,
                            reason: 'Failed',
                            message: message(cause),
                            error: error as Schema.Json,
                          }),
                        ),
                      ),
                    )
                  : Cause.hasInterruptsOnly(cause)
                    ? Effect.failCause(cause as Cause.Cause<never>)
                    : Effect.fail(
                        new InvocationError({
                          operation: id,
                          reason: 'Defect',
                          message: message(cause),
                        }),
                      ),
              ),
            );
            return (yield* Schema.encodeEffect(Schema.toCodecJson(action.output))(output).pipe(
              Effect.orDie,
            )) as Schema.Json;
          }).pipe((invocation) =>
            Effect.flatMap(Clock.currentTimeMillis, (at) =>
              invocation.pipe(
                Effect.tapError((error) => record(id, input, at, error)),
                Effect.tap(() => record(id, input, at, undefined)),
                Effect.onExit((exit) =>
                  Effect.flatMap(Clock.currentTimeMillis, (ended) => {
                    const outcome = Exit.isSuccess(exit)
                      ? 'ok'
                      : Cause.hasInterruptsOnly(exit.cause)
                        ? 'interrupted'
                        : Cause.findErrorOption(exit.cause).pipe(
                            Option.match({
                              onNone: () => 'defect',
                              onSome: (error) => (error.reason === 'Defect' ? 'defect' : 'failed'),
                            }),
                          );
                    return Effect.all([
                      Metric.update(
                        Metric.withAttributes(Telemetry.invocations, { operation: id, outcome }),
                        1,
                      ),
                      Telemetry.time(Telemetry.invocationDuration, at, ended, { operation: id }),
                    ]);
                  }),
                ),
                // Every run is a trace, or a span in the one that asked for it.
                Effect.withSpan(`invoke ${id}`, {
                  attributes: { 'systemcontrol.operation': id },
                }),
              ),
            ),
          ),
        watch: (id, input) =>
          Stream.unwrap(
            Effect.gen(function* (): Effect.fn.Return<
              Stream.Stream<Live<Schema.Json>>,
              InvocationError
            > {
              const found = yield* entry(id);
              if (found.kind !== 'source')
                return yield* new InvocationError({
                  operation: id,
                  reason: 'NotFound',
                  message: `${id} is an action; invoke it instead.`,
                });
              const source = found.definition;
              const decoded = yield* Schema.decodeUnknownEffect(
                Schema.toCodecJson(source.input),
                strict,
              )(input).pipe(Effect.mapError(invalidInput(id)));
              const encode = Schema.encodeEffect(Schema.toCodecJson(source.value));
              return (yield* live(source, found.watch, decoded)).pipe(
                Stream.mapEffect((state) =>
                  state._tag === 'Ready'
                    ? encode(state.value).pipe(
                        Effect.orDie,
                        Effect.map((value): Live<Schema.Json> => ({
                          _tag: 'Ready',
                          value: value as Schema.Json,
                        })),
                      )
                    : Effect.succeed(state),
                ),
              );
            }),
          ),
        run: (action, input) =>
          Effect.flatMap(entry(action.id), (found) =>
            found.kind === 'action'
              ? found.run(input)
              : Effect.die(new Error(`${action.id} is not an action.`)),
          ),
        observe: <S extends Source.Any>(source: S, input: S['input']['Type']) =>
          Stream.unwrap(
            Effect.flatMap(
              entry(source.id),
              (found): Effect.Effect<Stream.Stream<Live<S['value']['Type']>>, InvocationError> =>
                found.kind === 'source'
                  ? (live(source, found.watch, input) as Effect.Effect<
                      Stream.Stream<Live<S['value']['Type']>>,
                      InvocationError
                    >)
                  : Effect.die(new Error(`${source.id} is not a source.`)),
            ),
          ),
        face: (id, input) =>
          shown(id, input, presentWith, (action): Face => ({
            ...icon(action.icon),
            title: action.title,
            ...(action.tone === undefined ? {} : { tone: action.tone }),
          })).pipe(Stream.mapEffect(expanded)),
        expand,
        panel: (id, input) =>
          shown(id, input, panelWith, (action): Panel => ({
            title: action.title,
            ...icon(action.icon),
          })),
      };
      return service;
    }),
  );
}
