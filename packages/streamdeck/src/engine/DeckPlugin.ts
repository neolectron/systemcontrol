import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import * as Json from '@systemcontrol/core/contract/Json.ts';
import { Store } from '@systemcontrol/core/store/Store.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Effect, Option, Schema, Stream, SubscriptionRef } from 'effect';
import { shown } from '../surfaces/DeckDial.ts';
import { Deck, Status } from '../device/Deck.ts';
import { DeckState } from '../profile/DeckState.ts';
import { page } from '../profile/Profile.ts';
import { resolveProfile } from './Presets.ts';
import { exportProfile, ProfileFile, review } from '../profile/ProfileFile.ts';

const Percent = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
const Settings = Schema.Struct({ brightness: Percent });

/** What a preset tile shows until its config is complete. */
const Setup = Source.make('deck.setup', {
  title: 'Set up',
  description: 'The face of a preset tile that still needs its configuration.',
  icon: 'settings-2',
  input: Schema.Struct({
    title: Schema.String,
    icon: Schema.optional(Schema.String),
    message: Schema.String,
  }),
  value: Schema.Null,
  present: (_, { title, icon }) => ({
    icon: icon ?? 'settings-2',
    title,
    value: 'Set up',
    tone: 'warning',
  }),
});
const CurrentPage = Source.make('deck.page', {
  title: 'Current page',
  description: 'The page the deck shows.',
  icon: 'layout-grid',
  value: Schema.Struct({ id: Schema.String, name: Schema.String, depth: Schema.Int }),
  present: (current) => ({ icon: 'layout-grid', title: 'Page', value: current.name }),
});
const Connection = Source.make('deck.status', {
  title: 'Deck connection',
  description: 'Whether the Stream Deck is plugged in, and which model it is.',
  icon: 'usb',
  value: Status,
  present: (status) =>
    status._tag === 'Connected'
      ? { icon: 'usb', title: status.model, value: 'Connected', tone: 'positive' }
      : { icon: 'unplug', title: 'Stream Deck', value: 'Unplugged', tone: 'warning' },
});
const Brightness = Source.make('deck.brightness', {
  title: 'Brightness',
  description: 'The deck backlight, in percent.',
  icon: 'sun',
  value: Percent,
  present: (percent) => ({
    icon: 'sun',
    title: 'Brightness',
    value: `${percent} %`,
    progress: percent / 100,
  }),
});

/** The imported profile couldn't be saved. */
export class ImportFailed extends Schema.TaggedError<ImportFailed>()('ImportFailed', {
  message: Schema.String,
}) {}

export const plugin = Plugin.make('deck', {
  title: 'Stream Deck',
  description: 'Pages, folders and backlight of the Stream Deck.',
  icon: 'layout-grid',
  actions: [
    Action.make('deck.open-page', {
      title: 'Open page',
      description: 'Shows a page; Back returns to the page before it.',
      icon: 'folder-open',
      input: Schema.Struct({ page: Schema.String }),
    }),
    Action.make('deck.back', {
      title: 'Back',
      description: 'Returns to the previous page.',
      icon: 'arrow-left',
      feedback: () => Source.ref(CurrentPage, {}),
    }),
    Action.make('deck.home', {
      title: 'Home',
      description: 'Returns to the home page.',
      icon: 'house',
    }),
    Action.make('deck.next-page', {
      title: 'Next page',
      description: 'Shows the next page, round to the first; folders aside.',
      icon: 'chevron-right',
    }),
    Action.make('deck.previous-page', {
      title: 'Previous page',
      description: 'Shows the previous page, round to the last; folders aside.',
      icon: 'chevron-left',
    }),
    Action.make('deck.set-brightness', {
      title: 'Set brightness',
      description: 'Sets the backlight, in percent.',
      icon: 'sun',
      input: Schema.Struct({ percent: Percent }),
      feedback: () => Source.ref(Brightness, {}),
    }),
    Action.make('deck.show-panel', {
      title: 'Show panel',
      description:
        'Opens an action or source in a panel across the touch screen, such as what plays now. Runs again to close it.',
      icon: 'panel-top-open',
      input: Schema.Struct({
        operation: Schema.String.annotate({
          description: 'The action or source to show, e.g. media.now-playing.',
        }),
        input: Schema.optional(Schema.Json).annotate({
          description: 'Its input, e.g. {"player": "spotify"}.',
        }),
        from: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).annotate({
          description: 'The first screen segment it covers, from 0; the first by default.',
        }),
        span: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))).annotate({
          description: 'How many segments it covers; up to the end by default.',
        }),
        around: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).annotate({
          description:
            'Opens from this segment over free ones next to it (right first), never covering a segment that shows something; replaces `from`.',
        }),
        seconds: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).annotate({
          description:
            'Close it on its own after this many seconds. Without it, it stays open until it is tapped, the page changes or another panel opens.',
        }),
      }),
    }),
    Action.make('deck.hide-panel', {
      title: 'Hide panel',
      description: 'Closes the panel open on the touch screen.',
      icon: 'panel-top-close',
    }),
    Action.make('deck.adjust-brightness', {
      title: 'Adjust brightness',
      description: 'Changes the backlight by a number of percent; made for a dial.',
      icon: 'sun',
      input: Schema.Struct({ delta: Schema.Int }),
      feedback: () => Source.ref(Brightness, {}),
    }),
    Action.make('deck.export-profile', {
      title: 'Export profile',
      description:
        'The saved profile as a file to share: pages, keys, dials and strip apps, with the deck and the plugins it uses.',
      icon: 'download',
      output: ProfileFile,
    }),
    Action.make('deck.import-profile', {
      title: 'Import profile',
      description:
        'Replaces the saved profile with one exported elsewhere, and says what won’t work here.',
      icon: 'upload',
      danger: 'confirm',
      input: Schema.Struct({ file: ProfileFile }),
      output: Schema.Struct({ warnings: Schema.Array(Schema.String) }),
      error: ImportFailed,
    }),
  ],
  sources: [CurrentPage, Connection, Brightness, Setup],
});

/**
 * Where a panel opening from segment `anchor` goes: over the free segments
 * next to it, to the right first, then to the left, up to `span` wide. It
 * never covers a segment that shows something but its own.
 */
export const place = (anchor: number, span: number, vacant: ReadonlyArray<boolean>) => {
  let from = anchor;
  let to = anchor;
  while (to - from + 1 < span && vacant[to + 1] === true) to++;
  while (to - from + 1 < span && vacant[from - 1] === true) from--;
  return { from, span: to - from + 1 };
};

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const deck = yield* Deck;
    const state = yield* DeckState;
    const store = yield* Store;
    const registry = yield* Registry;
    /** Whether each screen segment of the page shows nothing a panel would hide. */
    const vacancies = (dials: number) =>
      Effect.gen(function* () {
        // The dials as the deck runs them: a strip app's included, not only the saved ones.
        const profile = yield* resolveProfile(yield* state.profile.get.pipe(Effect.orDie), {
          dials,
        }).pipe(Effect.provideService(Registry, registry));
        const current = page(profile, yield* state.navigation.get.pipe(Effect.orDie));
        return yield* Effect.forEach(
          Array.from({ length: dials }, (_, index) => shown(current.dials[String(index)])),
          (show) =>
            show === undefined
              ? Effect.succeed(true)
              : registry.face(show.operation, show.input).pipe(
                  Stream.runHead,
                  Effect.map(
                    (live) =>
                      Option.isSome(live) &&
                      live.value._tag === 'Ready' &&
                      live.value.value.vacant === true,
                  ),
                  Effect.timeoutOrElse({
                    duration: '1 second',
                    orElse: () => Effect.succeed(false),
                  }),
                  Effect.orElseSucceed(() => false),
                ),
          { concurrency: 'unbounded' },
        );
      });
    const settings = store.document('deck/settings', Settings, { default: { brightness: 70 } });
    const setBrightness = (percent: number) =>
      settings.set({ brightness: Math.max(0, Math.min(100, percent)) }).pipe(Effect.orDie);
    // Apply the saved backlight now and after every replug.
    yield* SubscriptionRef.changes(deck.status).pipe(
      Stream.filter((status) => status._tag === 'Connected'),
      Stream.runForEach(() =>
        Effect.flatMap(settings.get, (saved) => deck.brightness(saved.brightness)),
      ),
      Effect.orDie,
      Effect.forkScoped,
    );
    yield* settings.changes.pipe(
      Stream.runForEach((saved) => deck.brightness(saved.brightness)),
      Effect.orDie,
      Effect.forkScoped,
    );
    const navigate = (to: Parameters<typeof state.navigate>[0]) =>
      state.navigate(to).pipe(Effect.orDie);
    const scope = yield* Effect.scope;
    let opened = 0;
    const close = (id?: number) =>
      SubscriptionRef.update(state.panel, (open) =>
        id === undefined || open?.id === id ? null : open,
      );
    return {
      'deck.open-page': (input) => navigate({ _tag: 'Open', page: input.page }),
      'deck.back': () => navigate({ _tag: 'Back' }),
      'deck.home': () => navigate({ _tag: 'Home' }),
      'deck.next-page': () => navigate({ _tag: 'Next' }),
      'deck.previous-page': () => navigate({ _tag: 'Previous' }),
      'deck.show-panel': (options) =>
        Effect.gen(function* () {
          const layout = yield* SubscriptionRef.get(deck.layout);
          const placed =
            options.around !== undefined && options.around < layout.dials
              ? place(options.around, options.span ?? layout.dials, yield* vacancies(layout.dials))
              : undefined;
          const from = placed?.from ?? Math.min(options.from ?? 0, Math.max(0, layout.dials - 1));
          const span =
            placed?.span ??
            Math.max(1, Math.min(options.span ?? layout.dials - from, layout.dials - from));
          const input = options.input ?? {};
          const open = yield* SubscriptionRef.get(state.panel);
          if (
            open?.operation === options.operation &&
            open.from === from &&
            Json.stringify(open.input) === Json.stringify(input)
          )
            return yield* close();
          const id = ++opened;
          yield* SubscriptionRef.set(state.panel, {
            id,
            operation: options.operation,
            input,
            from,
            span,
          });
          const seconds = options.seconds ?? 0;
          if (seconds > 0)
            yield* Effect.sleep(`${seconds} seconds`).pipe(
              Effect.andThen(close(id)),
              Effect.forkIn(scope),
            );
        }),
      'deck.hide-panel': () => close(),
      'deck.export-profile': () =>
        Effect.map(
          Effect.all([state.profile.get.pipe(Effect.orDie), SubscriptionRef.get(deck.layout)]),
          ([profile, layout]) => exportProfile(profile, layout),
        ),
      'deck.import-profile': ({ file }) =>
        Effect.gen(function* () {
          const warnings = review(file, {
            catalogue: yield* registry.plugins,
            layout: yield* SubscriptionRef.get(deck.layout),
          });
          yield* state
            .save(file.profile)
            .pipe(Effect.mapError((error) => new ImportFailed({ message: error.message })));
          return { warnings };
        }),
      'deck.set-brightness': ({ percent }) => setBrightness(percent),
      'deck.adjust-brightness': ({ delta }) =>
        Effect.flatMap(settings.get.pipe(Effect.orDie), (current) =>
          setBrightness(current.brightness + delta),
        ),
      'deck.page': () =>
        Stream.zipLatest(state.profile.changes, state.navigation.changes).pipe(
          Stream.map(([profile, navigation]) => {
            const current = page(profile, navigation);
            return { id: current.id, name: current.name, depth: navigation.stack.length };
          }),
        ),
      'deck.status': () => SubscriptionRef.changes(deck.status),
      'deck.setup': () => Stream.succeed(null),
      'deck.brightness': () => settings.changes.pipe(Stream.map((saved) => saved.brightness)),
    };
  }),
);
