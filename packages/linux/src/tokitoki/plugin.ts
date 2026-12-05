import * as Action from '@systemcontrol/core/contract/Action.ts';
import type { Face } from '@systemcontrol/core/contract/Face.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Clock, Effect, Schema, Stream } from 'effect';
import { Base64 } from 'effect/encoding';
import { DesktopIcons } from '../desktop/icons.ts';
import { Account, Tokitoki, TokitokiError, Usage, Window } from './tokitoki.ts';

/** Each vendor's logo in the bundled set, when it isn't named after the vendor. */
const logos: Readonly<Record<string, string>> = {
  anthropic: 'claude-ai',
  google: 'google-gemini',
  github: 'github-copilot',
  mistral: 'mistral-ai',
  zhipu: 'z-ai',
};

/** How long until `at`, short enough for a key: 45m, 3h10, 5d. */
export const until = (at: string | undefined, now: number): string | undefined => {
  if (at === undefined) return undefined;
  const minutes = Math.max(0, Math.round((Date.parse(at) - now) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 48 * 60)
    return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;
  return `${Math.round(minutes / 1440)}d`;
};

/** Red near the limit, orange when burning faster than the window allows. */
const toneOf = (window: Window): Face['tone'] =>
  window.usedPercent >= 90
    ? 'danger'
    : window.pace?.status === 'over' || window.usedPercent >= 70
      ? 'warning'
      : 'neutral';

const ratio = (window: Window) => Math.min(1, Math.max(0, window.usedPercent / 100));

/** One window of an account, with its logo and when it resets. */
export const WindowState = Schema.NullOr(
  Schema.Struct({
    account: Account,
    window: Window,
    /** When it was read, to count down to its reset. */
    at: Schema.Number,
    image: Schema.optional(Schema.String),
  }),
);

/** An account, its logo, and when it was read. */
export const AccountState = Schema.NullOr(
  Schema.Struct({ account: Account, at: Schema.Number, image: Schema.optional(Schema.String) }),
);

const WindowRef = Schema.Struct({
  account: Schema.String.annotate({
    title: 'Account',
    description: 'Such as claude-code/default.',
  }),
  window: Schema.String.annotate({ title: 'Window', description: 'Such as claude:five_hour.' }),
});
const AccountRef = Schema.Struct({
  account: Schema.String.annotate({
    title: 'Account',
    description: 'Such as claude-code/default.',
  }),
});

const WindowSource = Source.make('tokitoki.window', {
  title: 'AI quota window',
  description: 'How much of one quota window of an AI account is used, and when it resets.',
  input: WindowRef,
  value: WindowState,
  icon: 'gauge',
  present: (state, { window: id }) => {
    if (state === null) return { icon: 'gauge', title: id, value: 'n/a', tone: 'neutral' };
    const { account, window, at, image } = state;
    const resets = until(window.resetsAt, at);
    return {
      icon: 'gauge',
      ...(image === undefined ? {} : { image }),
      title: `${account.name} ${window.label}${resets === undefined ? '' : ` · ${resets}`}`,
      value: `${Math.round(window.usedPercent)} %`,
      fill: ratio(window),
      tone: toneOf(window),
    };
  },
});

const AccountSource = Source.make('tokitoki.account', {
  title: 'AI account',
  description: 'An AI account’s quotas: its first window as a ring, its second as a bar.',
  input: AccountRef,
  value: AccountState,
  icon: 'bot',
  present: (state, { account: id }) => {
    const [first, second] = state?.account.windows ?? [];
    if (state === null || first === undefined)
      return { icon: 'bot', title: id, value: 'n/a', tone: 'neutral' };
    const resets = until(first.resetsAt, state.at);
    return {
      icon: 'bot',
      ...(state.image === undefined ? {} : { image: state.image }),
      title: `${state.account.name}${resets === undefined ? '' : ` · ${resets}`}`,
      value:
        second === undefined
          ? `${Math.round(first.usedPercent)} %`
          : `${Math.round(first.usedPercent)} · ${Math.round(second.usedPercent)} %`,
      gauge: { value: ratio(first) },
      ...(second === undefined ? {} : { progress: ratio(second) }),
      tone: toneOf(second !== undefined && second.usedPercent > first.usedPercent ? second : first),
    };
  },
});

const SpendSource = Source.make('tokitoki.spend', {
  title: 'AI spend',
  description: 'What the coding agents cost today (and this month), from their local history.',
  value: Usage,
  icon: 'coins',
  present: ({ today, monthCostUsd }) => ({
    icon: 'coins',
    title: `AI today · $${monthCostUsd.toFixed(0)} mo`,
    value: `$${today.costUsd.toFixed(2)}`,
    tone: 'neutral',
  }),
});

/** A ready key for each quota window of each account. */
const WindowsSource = Source.make('tokitoki.windows', {
  title: 'AI quota windows',
  description: 'A ready key for each quota window of each AI account.',
  value: Preset.Offers,
  icon: 'gauge',
});

/** A ready dial for each AI account. */
const AccountsSource = Source.make('tokitoki.accounts', {
  title: 'AI accounts',
  description: 'A ready touch-screen dial for each AI account.',
  value: Preset.Offers,
  icon: 'bot',
});

const Refresh = Action.make('tokitoki.refresh', {
  title: 'Refresh AI quotas',
  description: 'Asks the providers for the accounts’ quotas now.',
  error: TokitokiError,
  icon: 'refresh-cw',
});

/** One quota window on a key: filling as it's used, its reset counting down. */
const WindowKey = Preset.make('tokitoki.window-key', {
  title: 'AI quota',
  description: 'One quota window of an AI account (a 5-hour session, a week), on a key.',
  icon: 'gauge',
  surface: 'key',
  config: WindowRef,
  offers: WindowsSource,
  tile: (ref) => ({
    show: { operation: 'tokitoki.window', input: ref },
    tap: { action: 'tokitoki.refresh', input: {} },
  }),
});

/** An account on the touch screen: its session as a ring, its week as a bar. */
const AccountDial = Preset.make('tokitoki.account-dial', {
  title: 'AI account',
  description: 'An AI account on the touch screen: its first quota as a ring, its second as a bar.',
  icon: 'bot',
  surface: 'dial',
  config: AccountRef,
  offers: AccountsSource,
  tile: (ref) => ({
    show: { operation: 'tokitoki.account', input: ref },
    touch: { action: 'tokitoki.refresh', input: {} },
  }),
});

/** The ready tiles: a key per window, a dial per account. */
export const windowOffers = (usage: Usage): ReadonlyArray<Preset.Offer> =>
  usage.accounts.flatMap((account) =>
    account.windows.map((window) => ({
      title: `${account.name} ${window.label}`,
      config: { account: account.id, window: window.id },
    })),
  );
export const accountOffers = (usage: Usage): ReadonlyArray<Preset.Offer> =>
  usage.accounts.map((account) => ({ title: account.name, config: { account: account.id } }));

export const plugin = Plugin.make('tokitoki', {
  title: 'AI usage',
  description: 'Quotas and spend of the AI accounts (Claude, Codex, Copilot…), through tokitoki.',
  icon: 'bot',
  actions: [Refresh],
  sources: [WindowSource, AccountSource, SpendSource, WindowsSource, AccountsSource],
  presets: [WindowKey, AccountDial],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const tokitoki = yield* Tokitoki;
    const icons = yield* DesktopIcons;
    const logo = (vendor: string) =>
      Effect.map(icons.resolve(logos[vendor] ?? vendor), (found) =>
        found === undefined
          ? undefined
          : `data:${found.contentType};base64,${Base64.encode(found.bytes)}`,
      );
    /** The account, read now, with its logo. */
    const account = (id: string) =>
      tokitoki.usage.pipe(
        Stream.mapEffect((usage) => {
          const found = usage.accounts.find((each) => each.id === id);
          return found === undefined
            ? Effect.succeed(undefined)
            : Effect.map(
                Effect.all([logo(found.vendor), Clock.currentTimeMillis]),
                ([image, at]) => ({
                  account: found,
                  at,
                  ...(image === undefined ? {} : { image }),
                }),
              );
        }),
      );
    return {
      'tokitoki.window': ({ account: id, window: windowId }) =>
        account(id).pipe(
          Stream.map((state) => {
            const window = state?.account.windows.find((each) => each.id === windowId);
            return state === undefined || window === undefined ? null : { ...state, window };
          }),
        ),
      'tokitoki.account': ({ account: id }) =>
        account(id).pipe(Stream.map((state) => state ?? null)),
      'tokitoki.spend': () => tokitoki.usage,
      'tokitoki.windows': () => tokitoki.usage.pipe(Stream.map(windowOffers)),
      'tokitoki.accounts': () => tokitoki.usage.pipe(Stream.map(accountOffers)),
      'tokitoki.refresh': () => tokitoki.refresh,
    };
  }),
);
