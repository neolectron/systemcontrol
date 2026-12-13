import * as Action from '@systemcontrol/core/contract/Action.ts';
import type { Face } from '@systemcontrol/core/contract/Face.ts';
import type { Looks } from '@systemcontrol/core/contract/Looks.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Screen, type Region } from '@systemcontrol/core/contract/Strip.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Store } from '@systemcontrol/core/store/Store.ts';
import { Effect, Option, PubSub, Ref, Schema, Stream } from 'effect';
import { Base64 } from 'effect/encoding';
import { DesktopIcons } from '../desktop/icons.ts';
import * as State from '../state.ts';
import { Audio, AudioError, type Application, type AudioState } from './audio.ts';
import { MAX_MASTER_VOLUME_PERCENT, MAX_VOLUME_PERCENT } from './limits.ts';
import { AudioMeter, Meter, type MeterSource } from './meter.ts';
import * as Json from '@systemcontrol/core/contract/Json.ts';

const Percent = Schema.Number.check(Schema.isFinite());
const Target = Schema.String.annotate({
  description:
    '"master" for the default output, an application key listed by audio.streams, or "slot:<n>" for its n-th entry (from 0).',
});
const slotOf = (target: string) => {
  const match = /^slot:(\d+)$/.exec(target);
  return match ? Number(match[1]) : undefined;
};

/**
 * Mixer order: apps keep their place, gaps close up, a new app joins at the
 * end. `audio.move-slot` reorders them.
 */
export const assign = (
  previous: ReadonlyArray<string>,
  applications: ReadonlyArray<Application>,
): ReadonlyArray<string> => {
  const present = new Set(applications.map(({ key }) => key));
  const keys = previous.filter((key) => present.has(key));
  for (const { key } of applications) if (!keys.includes(key)) keys.push(key);
  return keys;
};

/** The app expanded into its panel, and how many app slots the mixer it was expanded on has. */
const Expanded = Schema.NullOr(Schema.Struct({ key: Schema.String, slots: Schema.Int }));
type Expanded = typeof Expanded.Type;

/**
 * Which app each slot holds. In mixer order; but an expanded app takes the
 * last app slot and every free one before it, which its panel covers, so
 * each knob under the panel turns it. The other apps keep the slots before
 * it, so nothing is ever under the panel. A slot target (`slot:<n>`) and the
 * knob under it follow this.
 */
export const arrange = (keys: ReadonlyArray<string>, expanded: Expanded): ReadonlyArray<string> => {
  if (expanded === null || !keys.includes(expanded.key) || expanded.slots < 1) return keys;
  const others = keys.filter((key) => key !== expanded.key).slice(0, expanded.slots - 1);
  return [...others, ...Array.from({ length: expanded.slots - others.length }, () => expanded.key)];
};

const resolve = (target: string, slots: ReadonlyArray<string>) => {
  const slot = slotOf(target);
  return slot === undefined ? target : (slots[slot] ?? target);
};

/** The order with `key` moved `by` places, kept inside the apps present. */
export const move = (keys: ReadonlyArray<string>, key: string, by: number) => {
  const from = keys.indexOf(key);
  if (from < 0) return keys;
  const to = Math.max(0, Math.min(keys.length - 1, from + by));
  const rest = keys.filter((each) => each !== key);
  return [...rest.slice(0, to), key, ...rest.slice(to)];
};
/** Where the mixer order is saved, so a restart keeps it. */
const orderKey = 'plugins/audio/order';
const TargetInput = Schema.Struct({ target: Target });
const Slots = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
  description: 'How many app slots the mixer has: its dials but the master.',
});
/** Icon theme names for apps whose audio key differs from their icon. */
const aliases: Readonly<Record<string, ReadonlyArray<string>>> = {
  chrome: ['google-chrome', 'chromium'],
  'google chrome': ['google-chrome'],
  firefox: ['firefox'],
  'com.spotify.client': ['spotify', 'spotify-client'],
  spotifast: ['spotifast', 'spotify'],
  vesktop: ['vesktop', 'discord'],
};

const AppStream = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  volume: Percent,
  muted: Schema.Boolean,
  mixedMute: Schema.Boolean,
  paused: Schema.Boolean,
});
const Output = Schema.Struct({ name: Schema.String, volume: Percent, muted: Schema.Boolean });
const Level = Schema.Struct({
  /** The application key, or `master`. */
  key: Schema.String,
  name: Schema.String,
  volume: Percent,
  muted: Schema.Boolean,
  max: Percent,
  /** The app's icon from the icon theme, as a data: URL. */
  image: Schema.optional(Schema.String),
  /** What it plays right now, as a VU meter. */
  meter: Schema.optional(Meter),
});
type Level = typeof Level.Type;

const levelFace = (level: Level): Face => ({
  icon: level.muted ? 'volume-x' : level.volume === 0 ? 'volume' : 'volume-2',
  title: level.name,
  value: level.muted ? 'Muted' : `${Math.round(level.volume)} %`,
  gauge: {
    value: level.muted ? 0 : Math.min(1, Math.max(0, level.volume / level.max)),
    mark: Math.min(1, 100 / level.max),
  },
  tone: level.muted ? 'danger' : 'neutral',
  ...(level.image === undefined ? {} : { image: level.image }),
  ...(level.meter === undefined ? {} : { meter: level.meter }),
  // Which app this is, so a plugin that knows it (a media player) can expand it.
  ...(level.key === 'master' ? {} : { about: { app: { key: level.key, name: level.name } } }),
});
const levelOf = (state: AudioState, target: string): Level | null => {
  if (target === 'master')
    return state.master
      ? {
          key: 'master',
          name: 'Master',
          volume: state.master.volume,
          muted: state.master.muted,
          max: MAX_MASTER_VOLUME_PERCENT,
        }
      : null;
  const app = state.applications.find((candidate) => candidate.key === target);
  return app
    ? {
        key: app.key,
        name: app.name,
        volume: app.volume,
        muted: app.muted,
        max: MAX_VOLUME_PERCENT,
      }
    : null;
};

/** What a target's meter listens to: the output, or the streams an app plays; nothing when muted or paused. */
const meterSource = (state: AudioState, target: string): MeterSource | null => {
  if (target === 'master') return state.master && !state.master.muted ? { _tag: 'Output' } : null;
  const app = state.applications.find((candidate) => candidate.key === target);
  if (app?.muted === true) return null;
  const playing = app?.streams.filter((stream) => !stream.paused) ?? [];
  return playing.length === 0
    ? null
    : { _tag: 'Streams', indexes: playing.map((stream) => stream.index).toSorted((a, b) => a - b) };
};

const Streams = Source.make('audio.streams', {
  title: 'Audio streams',
  description:
    'Applications playing audio in mixer order, with their volume and mute state. "slot:<n>" targets follow this order, but for an app expanded across the mixer, which takes the last slot.',
  value: Schema.Array(AppStream),
  icon: 'audio-lines',
  present: (streams) => ({
    icon: 'audio-lines',
    title: 'Audio',
    value: streams.length === 1 ? '1 app' : `${streams.length} apps`,
  }),
});
const OutputSource = Source.make('audio.output', {
  title: 'Audio output',
  description: 'The default output device with its volume and mute state.',
  value: Schema.NullOr(Output),
  icon: 'speaker',
  present: (output) =>
    output
      ? levelFace({
          key: 'master',
          name: 'Master',
          volume: output.volume,
          muted: output.muted,
          max: MAX_MASTER_VOLUME_PERCENT,
        })
      : { icon: 'speaker', title: 'Master', value: 'No output', tone: 'warning' },
});
const Volume = Source.make('audio.volume', {
  title: 'Volume',
  description: 'Volume and mute state of the master output, of an application or of a mixer slot.',
  input: TargetInput,
  value: Schema.NullOr(Level),
  icon: 'volume-2',
  present: (level, { target }) =>
    level
      ? levelFace(level)
      : slotOf(target) === undefined
        ? { icon: 'volume-x', title: target, value: 'Silent', tone: 'neutral' }
        : { title: 'No app', tone: 'neutral', vacant: true },
});

const MixerScreen = Source.make('audio.mixer-screen', {
  title: 'Mixer screen',
  description:
    'How the Mixer strip app lays out the touch screen: a region per app slot, the expanded app’s panel over the free ones, and the master.',
  input: Schema.Struct({ slots: Slots }),
  value: Screen,
  icon: 'sliders-horizontal',
});

const feedback = ({ target }: { readonly target: string }) => Source.ref(Volume, { target });
const SetVolume = Action.make('audio.set-volume', {
  title: 'Set volume',
  description: `Sets the volume of the master output (0-${MAX_MASTER_VOLUME_PERCENT} %) or of an application (0-${MAX_VOLUME_PERCENT} %).`,
  input: Schema.Struct({
    target: Target,
    volume: Percent.check(Schema.isBetween({ minimum: 0, maximum: MAX_VOLUME_PERCENT })),
  }),
  error: AudioError,
  icon: 'volume-2',
  feedback,
});
const AdjustVolume = Action.make('audio.adjust-volume', {
  title: 'Adjust volume',
  description:
    'Changes the volume of the master output or of an application by a relative amount in percent.',
  input: Schema.Struct({ target: Target, delta: Percent }),
  error: AudioError,
  icon: 'volume-2',
  feedback,
});
const SetMute = Action.make('audio.set-mute', {
  title: 'Set mute',
  description: 'Mutes or unmutes the master output or every stream of an application.',
  input: Schema.Struct({ target: Target, muted: Schema.Boolean }),
  error: AudioError,
  icon: 'volume-x',
  feedback,
});
const MoveSlot = Action.make('audio.move-slot', {
  title: 'Move in the mixer',
  description:
    'Moves an application left (negative) or right (positive) in the mixer order, which "slot:<n>" targets follow. The order is saved.',
  input: Schema.Struct({ target: Target, by: Schema.Int }),
  error: AudioError,
  icon: 'arrow-left-right',
});
const Expand = Action.make('audio.expand', {
  title: 'Expand in the mixer',
  description:
    'Opens what an app shows in full (Spotify’s now playing, say) across the mixer: the app moves to the last slot, next to the master, and its panel covers every free slot. Runs again to close it.',
  input: Schema.Struct({ target: Target, slots: Slots }),
  error: AudioError,
  icon: 'panel-top-open',
});
const Collapse = Action.make('audio.collapse', {
  title: 'Collapse in the mixer',
  description: 'Closes the app expanded across the mixer.',
  icon: 'panel-top-close',
});
const ToggleMute = Action.make('audio.toggle-mute', {
  title: 'Toggle mute',
  description: 'Mutes or unmutes the master output or an application.',
  input: TargetInput,
  error: AudioError,
  icon: 'volume-x',
  feedback,
});

/** A mixer slot's dial: turn for its volume, press to mute, swipe to move the app. */
const slotTile = (slot: number) => {
  const target = `slot:${slot}`;
  return {
    turn: { action: 'audio.adjust-volume', input: { target } },
    press: { action: 'audio.toggle-mute', input: { target } },
    swipeLeft: { action: 'audio.move-slot', input: { target, by: -1 } },
    swipeRight: { action: 'audio.move-slot', input: { target, by: 1 } },
    show: { operation: 'audio.volume', input: { target } },
  };
};
const masterTile = () => ({
  turn: { action: 'audio.adjust-volume', input: { target: 'master' } },
  press: { action: 'audio.toggle-mute', input: { target: 'master' } },
  show: { operation: 'audio.volume', input: { target: 'master' } },
});

/** A mixer dial: the app in one slot, turned, muted and reordered with a swipe. */
const MixerSlot = Preset.make('audio.mixer-slot', {
  title: 'Mixer slot',
  description:
    'A dial for the app in one mixer slot: turn for its volume, press to mute, swipe to move it.',
  icon: 'sliders-vertical',
  surface: 'dial',
  config: Schema.Struct({
    slot: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
      description: 'Which slot, from 0: the n-th app playing audio.',
    }),
  }),
  tile: ({ slot }) => slotTile(slot),
});
const MasterVolume = Preset.make('audio.master-volume', {
  title: 'Master volume',
  description: 'A dial for the default output: turn for the volume, press to mute.',
  icon: 'volume-2',
  surface: 'dial',
  tile: masterTile,
});

/** The mixer as the strip's app: a slot per dial, then the master on the last one. */
const Mixer = Preset.make('audio.mixer', {
  title: 'Mixer',
  description:
    'The whole touch strip as a mixer: the apps playing audio, one per dial, and the master volume on the last.',
  icon: 'sliders-horizontal',
  surface: 'strip',
  tile: (_, { dials }) => [
    ...Array.from({ length: Math.max(0, dials - 1) }, (__, slot) => slotTile(slot)),
    ...(dials > 0 ? [masterTile()] : []),
  ],
  // The mixer lays its screen out itself, to expand a player over the free slots.
  screen: (_, { dials }) => ({
    operation: 'audio.mixer-screen',
    input: { slots: Math.max(1, dials - 1) },
  }),
});

/** A slot of the mixer's screen: the app's volume; a tap expands it, or mutes it. */
const slotRegion = (
  slot: number,
  app: Application | undefined,
  expands: boolean,
  slots: number,
): Region => {
  const target = `slot:${slot}`;
  return {
    span: 1,
    show: { operation: 'audio.volume', input: { target } },
    ...(app === undefined
      ? {}
      : {
          touch: expands
            ? { action: 'audio.expand', input: { target, slots } }
            : { action: 'audio.toggle-mute', input: { target } },
          swipeLeft: { action: 'audio.move-slot', input: { target, by: -1 } },
          swipeRight: { action: 'audio.move-slot', input: { target, by: 1 } },
        }),
  };
};
const masterRegion: Region = {
  span: 1,
  show: { operation: 'audio.volume', input: { target: 'master' } },
  touch: { action: 'audio.toggle-mute', input: { target: 'master' } },
};

/** The mixer's own look on the strip: full-height rounded segments in the key colour. */
const styles = `
.deck-face[data-gauge] {
  width: calc(var(--w) - 4px);
  margin: 0 2px;
  border-radius: 10px;
  background-color: var(--key);
}
.deck-face[data-gauge][data-activity='pressed'] {
  background-color: var(--key-pressed);
}
`;

/** The same look as CSS objects, for a deck drawn on a canvas. */
const looks: Looks = [
  {
    when: { gauge: true },
    face: {
      marginLeft: '2px',
      marginRight: '2px',
      borderRadius: '10px',
      backgroundColor: '#24262e',
    },
  },
  { when: { gauge: true, activity: 'pressed' }, face: { backgroundColor: '#33363f' } },
];

export const plugin = Plugin.make('audio', {
  title: 'Audio',
  description: 'Master and per-application volume through PipeWire.',
  icon: 'volume-2',
  actions: [SetVolume, AdjustVolume, SetMute, ToggleMute, MoveSlot, Expand, Collapse],
  sources: [Streams, OutputSource, Volume, MixerScreen],
  presets: [Mixer, MixerSlot, MasterVolume],
  styles,
  looks,
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const audio = yield* Audio;
    const icons = yield* DesktopIcons;
    const saved = (yield* Store).document(orderKey, Schema.Array(Schema.String), { default: [] });
    const order = yield* Ref.make<ReadonlyArray<string>>(
      yield* saved.get.pipe(Effect.orElseSucceed(() => [])),
    );
    /** Order changes reach the faces at once, not at the next poll. */
    const reordered = yield* PubSub.unbounded<void>();
    const registry = yield* Registry;
    const meter = yield* AudioMeter;
    const expanded = yield* Ref.make<Expanded>(null);
    /** The panel another plugin shows for an app, if one does. */
    const panelOf = (app: Application) =>
      registry.expand({ app: { key: app.key, name: app.name } });
    /** The mixer order now; an expanded app that stopped playing is no longer expanded. */
    const ordered = (state: AudioState) =>
      Effect.gen(function* () {
        const keys = yield* Ref.updateAndGet(order, (previous) =>
          assign(previous, state.applications),
        );
        const open = yield* Ref.updateAndGet(expanded, (current) =>
          current !== null && keys.includes(current.key) ? current : null,
        );
        return { keys, expanded: open, slots: arrange(keys, open) };
      });
    const states = State.values(audio.observe).pipe(
      Stream.switchMap((state) =>
        Stream.concat(Stream.succeed(state), Stream.fromPubSub(reordered).pipe(Stream.as(state))),
      ),
      Stream.mapEffect((state) => Effect.map(ordered(state), (mixer) => ({ state, ...mixer }))),
    );
    const appKey = (target: string) =>
      slotOf(target) === undefined
        ? Effect.succeed(target)
        : Effect.map(Effect.flatMap(audio.state, ordered), ({ slots }) => resolve(target, slots));
    // An app's icon: its key or name as an icon theme name, first match.
    const appIcon = (key: string) =>
      Effect.gen(function* () {
        const names = [...new Set([key, key.toLowerCase(), ...(aliases[key.toLowerCase()] ?? [])])];
        for (const name of names) {
          const found = yield* icons.resolve(name);
          if (found) return `data:${found.contentType};base64,${Base64.encode(found.bytes)}`;
        }
        return undefined;
      });
    const master = (change: { readonly delta: number; readonly toggles: number }) =>
      Effect.flatMap(audio.master, (target) =>
        target
          ? audio.changeMaster(target, change)
          : Effect.fail(
              new AudioError({ operation: 'master', message: 'Default audio output unavailable.' }),
            ),
      );
    const change = (target: string, delta: number, toggles: number) =>
      target === 'master'
        ? master({ delta, toggles })
        : Effect.flatMap(appKey(target), (app) => audio.change(app, { delta, toggles }));
    return {
      'audio.set-volume': ({ target, volume }) =>
        target === 'master'
          ? audio.setMasterVolume(volume)
          : Effect.flatMap(appKey(target), (app) => audio.setVolume(app, volume)),
      'audio.adjust-volume': ({ target, delta }) => change(target, delta, 0),
      'audio.set-mute': ({ target, muted }) =>
        target === 'master'
          ? audio.setMasterMuted(muted)
          : Effect.flatMap(appKey(target), (app) => audio.setMuted(app, muted)),
      'audio.toggle-mute': ({ target }) => change(target, 0, 1),
      'audio.move-slot': ({ target, by }) =>
        Effect.gen(function* () {
          const key = yield* appKey(target);
          // Moving an app ends an expansion: the slots go back to the mixer order.
          yield* Ref.set(expanded, null);
          const keys = yield* Ref.updateAndGet(order, (current) => move(current, key, by));
          yield* saved
            .set(keys)
            .pipe(
              Effect.mapError(
                (error) => new AudioError({ operation: 'move-slot', message: error.message }),
              ),
            );
          yield* PubSub.publish(reordered, undefined);
        }),
      'audio.expand': ({ target, slots }) =>
        Effect.gen(function* () {
          const state = yield* audio.state;
          const key = yield* appKey(target);
          const app = state.applications.find((candidate) => candidate.key === key);
          if (app === undefined)
            return yield* new AudioError({ operation: 'expand', message: `No app in ${target}.` });
          if (Option.isNone(yield* panelOf(app)))
            return yield* new AudioError({
              operation: 'expand',
              message: `Nothing shows ${app.name} in full.`,
            });
          yield* Ref.update(expanded, (current) => (current?.key === key ? null : { key, slots }));
          yield* PubSub.publish(reordered, undefined);
        }),
      'audio.collapse': () =>
        Ref.set(expanded, null).pipe(Effect.andThen(PubSub.publish(reordered, undefined))),
      'audio.mixer-screen': ({ slots }) =>
        states.pipe(
          Stream.mapEffect(({ state, keys, expanded: open, slots: held }) => {
            const apps = (key: string | undefined) =>
              state.applications.find((candidate) => candidate.key === key);
            return Effect.gen(function* () {
              const panels = new Map(
                yield* Effect.forEach(keys, (key) => {
                  const app = apps(key);
                  return app === undefined
                    ? Effect.succeed([key, Option.none()] as const)
                    : Effect.map(panelOf(app), (panel) => [key, panel] as const);
                }),
              );
              const expands = (key: string | undefined) =>
                key !== undefined && Option.isSome(panels.get(key) ?? Option.none());
              const panel = open === null ? Option.none() : (panels.get(open.key) ?? Option.none());
              // Expanded: the other apps, then the panel over the free slots and the app's own.
              const others = Option.isNone(panel)
                ? []
                : held.slice(0, slots - 1).filter((key) => key !== open?.key);
              const regions: ReadonlyArray<Region> = Option.isSome(panel)
                ? [
                    ...others.map((key, slot) => slotRegion(slot, apps(key), expands(key), slots)),
                    {
                      span: slots - others.length,
                      panel: panel.value,
                      touch: { action: 'audio.collapse', input: {} },
                    },
                  ]
                : Array.from({ length: slots }, (_, slot) =>
                    slotRegion(slot, apps(held[slot]), expands(held[slot]), slots),
                  );
              return [...regions, masterRegion];
            });
          }),
        ),
      'audio.streams': () =>
        states.pipe(
          Stream.map(({ state, keys }) =>
            keys.flatMap((app) =>
              state.applications
                .filter((candidate) => candidate.key === app)
                .map(({ key, name, volume, muted, mixedMute, paused }) => ({
                  key,
                  name,
                  volume,
                  muted,
                  mixedMute,
                  paused,
                })),
            ),
          ),
        ),
      'audio.output': () =>
        states.pipe(
          Stream.map(({ state }) =>
            state.master
              ? { name: state.master.name, volume: state.master.volume, muted: state.master.muted }
              : null,
          ),
        ),
      'audio.volume': ({ target }) => {
        const levels = states.pipe(
          Stream.map(({ state, slots }) => levelOf(state, resolve(target, slots))),
          Stream.mapEffect((level) =>
            level === null || target === 'master'
              ? Effect.succeed(level)
              : Effect.map(appIcon(level.key), (image) =>
                  image === undefined ? level : { ...level, image },
                ),
          ),
        );
        // The live level follows the streams the target plays now; a new stream restarts it.
        const meters = states.pipe(
          Stream.map(({ state, slots }) => meterSource(state, resolve(target, slots))),
          Stream.changesWith((a, b) => Json.stringify(a) === Json.stringify(b)),
          Stream.switchMap((source) =>
            source === null
              ? Stream.succeed(undefined)
              : Stream.concat(Stream.succeed(undefined), meter.levels(source)),
          ),
        );
        return Stream.zipLatest(levels, meters).pipe(
          Stream.map(([level, live]) =>
            level === null || live === undefined ? level : { ...level, meter: live },
          ),
        );
      },
    };
  }),
);
