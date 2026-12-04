import * as Action from '@systemcontrol/core/contract/Action.ts';
import type { Face } from '@systemcontrol/core/contract/Face.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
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
 * Mixer order: apps keep their slot, gaps close up, a new app joins before
 * the apps that expand into a panel and those at the very end, so a player
 * sits next to the free slots its panel opens over. `audio.move-slot`
 * reorders them. Which apps expand is for other plugins to say: `expands`.
 */
const resolve = (target: string, keys: ReadonlyArray<string>) => {
  const slot = slotOf(target);
  return slot === undefined ? target : (keys[slot] ?? target);
};
export const assign = (
  previous: ReadonlyArray<string>,
  applications: ReadonlyArray<Application>,
  expands: ReadonlySet<string> = new Set(),
): ReadonlyArray<string> => {
  const last = (key: string) => expands.has(key);
  const present = new Set(applications.map(({ key }) => key));
  const keys = previous.filter((key) => present.has(key));
  for (const { key } of applications) {
    if (keys.includes(key)) continue;
    if (last(key)) keys.push(key);
    else {
      // Before the players at the end.
      let at = keys.length;
      while (at > 0 && last(keys[at - 1] ?? '')) at--;
      keys.splice(at, 0, key);
    }
  }
  return keys;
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
    'Applications playing audio in mixer order (the order of "slot:<n>" targets), with their volume and mute state.',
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
});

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

export const plugin = Plugin.make('audio', {
  title: 'Audio',
  description: 'Master and per-application volume through PipeWire.',
  icon: 'volume-2',
  actions: [SetVolume, AdjustVolume, SetMute, ToggleMute, MoveSlot],
  sources: [Streams, OutputSource, Volume],
  presets: [Mixer, MixerSlot, MasterVolume],
  styles,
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
    /** The apps another plugin expands into a panel: they go last, by the free slots. */
    const expanding = (applications: ReadonlyArray<Application>) =>
      Effect.map(
        Effect.filter(applications, ({ key, name }) =>
          Effect.map(registry.expand({ app: { key, name } }), Option.isSome),
        ),
        (found) => new Set(found.map(({ key }) => key)),
      );
    const ordered = (state: AudioState) =>
      Effect.flatMap(expanding(state.applications), (expands) =>
        Ref.updateAndGet(order, (previous) => assign(previous, state.applications, expands)),
      );
    const states = State.values(audio.observe).pipe(
      Stream.switchMap((state) =>
        Stream.concat(Stream.succeed(state), Stream.fromPubSub(reordered).pipe(Stream.as(state))),
      ),
      Stream.mapEffect((state) => Effect.map(ordered(state), (keys) => ({ state, keys }))),
    );
    const appKey = (target: string) =>
      slotOf(target) === undefined
        ? Effect.succeed(target)
        : Effect.map(Effect.flatMap(audio.state, ordered), (keys) => resolve(target, keys));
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
          Stream.map(({ state, keys }) => levelOf(state, resolve(target, keys))),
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
          Stream.map(({ state, keys }) => meterSource(state, resolve(target, keys))),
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
