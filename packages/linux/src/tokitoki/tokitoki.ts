import { Config, Context, Effect, Layer, PubSub, Schedule, Schema, Stream } from 'effect';
import { Command, type CommandError } from '../process/command.ts';

/** One quota window a provider reports for an account: a 5-hour session, a week, a model's pool. */
export const Window = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  scope: Schema.optional(Schema.String),
  usedPercent: Schema.Number,
  resetsAt: Schema.optional(Schema.String),
  /** How the use compares with an even burn over the window. */
  pace: Schema.optional(Schema.Struct({ status: Schema.optional(Schema.String) })),
});
export type Window = typeof Window.Type;

/** An AI account with its quota windows, as tokitoki reports it. */
export const Account = Schema.Struct({
  /** `provider/accountKey`, stable across refreshes: `claude-code/default`. */
  id: Schema.String,
  /** The vendor's short name: Claude, OpenAI, Copilot. */
  name: Schema.String,
  vendor: Schema.String,
  plan: Schema.optional(Schema.String),
  windows: Schema.Array(Window),
});
export type Account = typeof Account.Type;

/** What the AI accounts used: their quotas, and the spend of the day and the month. */
export const Usage = Schema.Struct({
  accounts: Schema.Array(Account),
  today: Schema.Struct({ costUsd: Schema.Number, tokens: Schema.Number, requests: Schema.Number }),
  monthCostUsd: Schema.Number,
});
export type Usage = typeof Usage.Type;

const Total = Schema.Struct({
  requests: Schema.Number,
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cacheReadTokens: Schema.Number,
  cacheWriteTokens: Schema.Number,
  costUsd: Schema.Number,
});

/** The parts of `tokitoki widget-payload --json` the deck reads; the rest is ignored. */
const Payload = Schema.fromJsonString(
  Schema.Struct({
    limits: Schema.Array(
      Schema.Struct({
        provider: Schema.String,
        accountKey: Schema.String,
        vendor: Schema.optional(Schema.String),
        plan: Schema.optional(Schema.String),
        // A window the provider hasn't measured yet has no use: it is left out.
        windows: Schema.Array(
          Schema.Struct({ ...Window.fields, usedPercent: Schema.optional(Schema.Number) }),
        ),
      }),
    ),
    today: Schema.Struct({ total: Total }),
    spendHealth: Schema.Struct({ monthToDate: Schema.Number }),
    providerRegistry: Schema.Record(
      Schema.String,
      Schema.Struct({ shortName: Schema.optional(Schema.String) }),
    ),
  }),
);

export class TokitokiError extends Schema.TaggedError<TokitokiError>()('TokitokiError', {
  message: Schema.String,
}) {}

/**
 * The payload as the deck uses it: accounts that report quota windows (an
 * account tokitoki only saw in history has none to show), named by vendor.
 */
export const parsePayload = (text: string): Effect.Effect<Usage, TokitokiError> =>
  Schema.decodeUnknownEffect(Payload)(text).pipe(
    Effect.mapError((error) => new TokitokiError({ message: error.message })),
    Effect.map(({ limits, today, spendHealth, providerRegistry }) => ({
      accounts: limits
        .map((limit) => ({
          ...limit,
          windows: limit.windows.flatMap((window): ReadonlyArray<Window> =>
            window.usedPercent === undefined
              ? []
              : [{ ...window, usedPercent: window.usedPercent }],
          ),
        }))
        .filter((limit) => limit.windows.length > 0)
        .map((limit) => {
          const vendor = limit.vendor ?? limit.provider;
          return {
            id: `${limit.provider}/${limit.accountKey}`,
            name: providerRegistry[vendor]?.shortName ?? vendor,
            vendor,
            ...(limit.plan === undefined ? {} : { plan: limit.plan }),
            windows: limit.windows,
          };
        }),
      today: {
        costUsd: today.total.costUsd,
        tokens:
          today.total.inputTokens +
          today.total.outputTokens +
          today.total.cacheReadTokens +
          today.total.cacheWriteTokens,
        requests: today.total.requests,
      },
      monthCostUsd: spendHealth.monthToDate,
    })),
  );

const failed = (error: CommandError) => new TokitokiError({ message: error.message });

/**
 * Usage of the AI accounts (Claude, Codex, Copilot…) through tokitoki, which
 * scans the harnesses' local history and polls the providers' quotas with the
 * logins already on the machine. One refresh a minute, shared by every tile.
 */
export class Tokitoki extends Context.Service<
  Tokitoki,
  {
    readonly usage: Stream.Stream<Usage, TokitokiError>;
    /** Polls the providers' quotas now, and refreshes every tile. */
    readonly refresh: Effect.Effect<void, TokitokiError>;
  }
>()('@systemcontrol/linux/tokitoki/Tokitoki') {
  static readonly layerWithoutCommand = Layer.effect(
    Tokitoki,
    Effect.gen(function* () {
      const command = yield* Command;
      const executable = yield* Config.String('TOKITOKI_COMMAND').pipe(
        Config.withDefault('tokitoki'),
      );
      const read = command
        .run(executable, ['widget-payload', '--json'])
        .pipe(Effect.mapError(failed), Effect.flatMap(parsePayload));
      const asked = yield* PubSub.unbounded<void>();
      const usage = yield* Stream.merge(
        Stream.fromSchedule(Schedule.spaced('1 minute')),
        Stream.fromPubSub(asked),
      ).pipe(
        Stream.prepend([undefined]),
        // A failed refresh is tried again (1, 2, 4 s) before the tiles say so.
        Stream.mapEffect(() =>
          read.pipe(Effect.retry({ schedule: Schedule.exponential('1 second'), times: 3 })),
        ),
        Stream.share({ capacity: 1, strategy: 'sliding', replay: 1 }),
      );
      return Tokitoki.of({
        usage,
        refresh: command
          .run(executable, ['poll'])
          .pipe(
            Effect.mapError(failed),
            Effect.andThen(PubSub.publish(asked, undefined)),
            Effect.asVoid,
          ),
      });
    }),
  );
  static readonly layer = Tokitoki.layerWithoutCommand.pipe(Layer.provide(Command.layer));
}
