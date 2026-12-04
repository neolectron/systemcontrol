import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Expand from '@systemcontrol/core/contract/Expand.ts';
import type { About, Face, Panel } from '@systemcontrol/core/contract/Face.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Option, Result, Schema, Stream } from 'effect';
import { IntegrationError } from '../errors.ts';
import * as State from '../state.ts';
import * as Artwork from './artwork.ts';
import { MediaPlayers } from './media.ts';
import * as Mpris from './mpris.ts';
import { MprisRegistry } from './mpris-registry.ts';
import { keyForApplication, Spotify } from './spotify.ts';

/** What MPRIS accepts as a player's bus name. */
const BusName = Schema.String.check(
  Schema.isPattern(
    /^org\.mpris\.MediaPlayer2\.[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)*$/,
  ),
  Schema.isMaxLength(255),
);
const Player = Schema.Union([Schema.Literals(['active', 'spotify']), BusName])
  .annotate({
    description:
      '"active" (default) for the player that last played, "spotify" for Spotify or Spotifast, or an MPRIS bus name listed by media.players.',
  })
  .pipe(Schema.withDecodingDefaultKey(Effect.succeed('active' as const)));
const PlayerInput = Schema.Struct({ player: Player });
type PlayerInput = typeof PlayerInput.Type;

const Status = Schema.Literals(['Playing', 'Paused', 'Stopped']);
const Loop = Schema.Literals(['None', 'Track', 'Playlist']);
const Micros = Schema.NullOr(Schema.Number.check(Schema.isFinite()));
const Playback = Schema.Struct({
  player: Schema.String,
  status: Status,
  title: Schema.String,
  artists: Schema.Array(Schema.String),
  positionMicros: Micros,
  durationMicros: Micros,
  shuffle: Schema.NullOr(Schema.Boolean),
  loop: Schema.NullOr(Loop),
  artwork: Schema.NullOr(Schema.String),
});
type Playback = typeof Playback.Type;
const PlayerInfo = Schema.Struct({
  busName: Schema.String,
  name: Schema.String,
  status: Status,
  title: Schema.String,
  artists: Schema.Array(Schema.String),
});

const playing = (status: Playback['status']) => status === 'Playing';
/** Microseconds as `m:ss`. */
export const clock = (micros: number) => {
  const seconds = Math.max(0, Math.floor(micros / 1_000_000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
const NowPlaying = Source.make('media.now-playing', {
  title: 'Now playing',
  description: 'Track, artists, progress and album art of a player.',
  input: PlayerInput,
  value: Playback,
  icon: 'music',
  present: (playback): Face => ({
    icon: playing(playback.status) ? 'pause' : 'play',
    title: playback.artists.join(', ') || playback.player,
    value: playback.title || playback.status,
    tone: playing(playback.status) ? 'active' : 'neutral',
    ...(playback.positionMicros !== null && playback.durationMicros
      ? { progress: Math.min(1, Math.max(0, playback.positionMicros / playback.durationMicros)) }
      : {}),
    ...(playback.artwork ? { art: playback.artwork } : {}),
  }),
  panel: (playback): Panel => ({
    title: playback.title || playback.player,
    subtitle: playback.artists.join(', ') || playback.status,
    icon: playing(playback.status) ? 'pause' : 'play',
    tone: playing(playback.status) ? 'active' : 'neutral',
    ...(playback.positionMicros !== null && playback.durationMicros
      ? {
          progress: Math.min(1, Math.max(0, playback.positionMicros / playback.durationMicros)),
          detail: `${clock(playback.positionMicros)} / ${clock(playback.durationMicros)}`,
        }
      : {}),
    ...(playback.artwork ? { art: playback.artwork } : {}),
  }),
});
const Players = Source.make('media.players', {
  title: 'Media players',
  description: 'Controllable MPRIS players, the active one first.',
  value: Schema.Array(PlayerInfo),
  icon: 'list-music',
  present: (players) => ({
    icon: 'list-music',
    title: players[0]?.name ?? 'Media',
    value: players[0]?.title || (players.length === 0 ? 'No player' : players[0]?.status),
  }),
});
const Shuffle = Source.make('media.shuffle', {
  title: 'Shuffle',
  description: 'Whether a player shuffles, or null when it cannot.',
  input: PlayerInput,
  value: Schema.NullOr(Schema.Boolean),
  icon: 'shuffle',
  present: (shuffle) => ({
    icon: 'shuffle',
    title: 'Shuffle',
    value: shuffle === null ? 'Unsupported' : shuffle ? 'On' : 'Off',
    tone: shuffle ? 'active' : 'neutral',
  }),
});
const LoopSource = Source.make('media.loop', {
  title: 'Repeat',
  description:
    'The repeat mode of a player (None, Playlist, Track), or null when it cannot repeat.',
  input: PlayerInput,
  value: Schema.NullOr(Loop),
  icon: 'repeat',
  present: (loop) => ({
    icon: loop === 'Track' ? 'repeat-1' : 'repeat',
    title: 'Repeat',
    value: loop ?? 'Unsupported',
    tone: loop && loop !== 'None' ? 'active' : 'neutral',
  }),
});

const nowPlaying = (input: PlayerInput) => Source.ref(NowPlaying, input);
/** Playback toggles show what plays; skipping keys keep their own icon. */
const transport = <const Id extends string>(
  id: Id,
  title: string,
  description: string,
  icon: string,
  shows: boolean,
) =>
  Action.make(`media.${id}`, {
    title,
    description,
    input: PlayerInput,
    error: IntegrationError,
    icon,
    ...(shows ? { feedback: nowPlaying } : {}),
  });
const PlayPause = transport(
  'play-pause',
  'Play / pause',
  'Toggles playback of a player.',
  'play',
  true,
);
const Play = transport('play', 'Play', 'Starts or resumes playback.', 'play', true);
const Pause = transport('pause', 'Pause', 'Pauses playback.', 'pause', true);
const Stop = transport(
  'stop',
  'Stop',
  'Stops playback when the player allows it.',
  'square',
  false,
);
const Next = transport('next', 'Next track', 'Skips to the next track.', 'skip-forward', false);
const Previous = transport(
  'previous',
  'Previous track',
  'Goes back to the previous track.',
  'skip-back',
  false,
);
const Seek = Action.make('media.seek', {
  title: 'Seek',
  description: 'Moves within the track by a number of seconds, negative to go back.',
  input: Schema.Struct({
    player: Player,
    seconds: Schema.Number.check(Schema.isBetween({ minimum: -300, maximum: 300 })),
  }),
  error: IntegrationError,
  icon: 'fast-forward',
});
const ToggleShuffle = Action.make('media.toggle-shuffle', {
  title: 'Toggle shuffle',
  description: 'Turns shuffle on or off.',
  input: PlayerInput,
  error: IntegrationError,
  icon: 'shuffle',
  feedback: (input) => Source.ref(Shuffle, input),
});
const CycleLoop = Action.make('media.cycle-loop', {
  title: 'Cycle repeat',
  description: 'Switches the repeat mode: none, playlist, track.',
  input: PlayerInput,
  error: IntegrationError,
  icon: 'repeat',
  feedback: (input) => Source.ref(LoopSource, input),
});

const PresetPlayer = Schema.Struct({
  player: Player.annotate({ description: 'Which player; the one that last played by default.' }),
});
/** Play / pause on a key, showing what plays. */
const PlayPauseKey = Preset.make('media.play-pause-key', {
  title: 'Play / pause',
  description: 'Plays or pauses, and shows the track; hold for the next one.',
  icon: 'play',
  surface: 'key',
  config: PresetPlayer,
  tile: ({ player }) => ({
    tap: { action: 'media.play-pause', input: { player } },
    hold: { action: 'media.next', input: { player } },
    show: { operation: 'media.now-playing', input: { player } },
  }),
});
/** What plays on a dial: press to play or pause, swipe for tracks. */
const NowPlayingDial = Preset.make('media.now-playing-dial', {
  title: 'Now playing',
  description:
    'The track on the screen: press to play or pause, swipe for the previous or next track.',
  icon: 'music',
  surface: 'dial',
  config: PresetPlayer,
  tile: ({ player }) => ({
    press: { action: 'media.play-pause', input: { player } },
    swipeLeft: { action: 'media.previous', input: { player } },
    swipeRight: { action: 'media.next', input: { player } },
    show: { operation: 'media.now-playing', input: { player } },
  }),
});

/** An app another plugin shows (a mixer slot, say), expanded into what it plays. */
const PlayingApp = Expand.make('media.playing-app', {
  title: 'Now playing',
  description: 'The track an app plays, when it is a media player.',
  source: NowPlaying,
});

/**
 * The player an app is, if any: Spotify and Spotifast share one controller;
 * any other MPRIS player is matched by its process or bus name.
 */
export const playerFor = (
  about: About,
  players: ReadonlyArray<{ readonly busName: string; readonly name: string }>,
): Option.Option<string> => {
  const app = about.app;
  if (app === undefined) return Option.none();
  if (keyForApplication(app.key) !== undefined) return Option.some('spotify');
  const names = new Set([app.key.toLowerCase(), app.name.toLowerCase()]);
  const found = players.find(
    ({ busName, name }) =>
      names.has(name.toLowerCase()) ||
      names.has(shortName(busName).split('.')[0]?.toLowerCase() ?? ''),
  );
  return found === undefined ? Option.none() : Option.some(found.busName);
};

export const plugin = Plugin.make('media', {
  title: 'Media',
  description: 'Playback control of MPRIS players such as Spotify, browsers and video players.',
  icon: 'music',
  actions: [PlayPause, Play, Pause, Stop, Next, Previous, Seek, ToggleShuffle, CycleLoop],
  sources: [NowPlaying, Players, Shuffle, LoopSource],
  expands: [PlayingApp],
  presets: [PlayPauseKey, NowPlayingDial],
});

/** What every player target offers; each returns its own result, which callers ignore. */
interface Controls {
  readonly observe: Stream.Stream<
    Result.Result<{ readonly name: string; readonly playback: Mpris.State }, IntegrationError>
  >;
  readonly command: (command: Mpris.Command) => Effect.Effect<unknown, IntegrationError>;
  readonly seek: (seconds: number) => Effect.Effect<unknown, IntegrationError>;
  readonly toggleShuffle: Effect.Effect<unknown, IntegrationError>;
  readonly cycleLoop: Effect.Effect<unknown, IntegrationError>;
}

const named = (name: string) => Result.map((playback: Mpris.State) => ({ name, playback }));
const shortName = (busName: string) => busName.replace(/^org\.mpris\.MediaPlayer2\./, '');

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const media = yield* MediaPlayers;
    const spotify = yield* Spotify;
    const registry = yield* MprisRegistry;
    const artwork = yield* Artwork.make;
    const active: Controls = media;
    const spotifyControls: Controls = {
      ...spotify,
      observe: spotify.observe.pipe(Stream.map(named('Spotify'))),
    };
    const controls = ({ player }: PlayerInput): Effect.Effect<Controls, IntegrationError> =>
      player === 'active'
        ? Effect.succeed(active)
        : player === 'spotify'
          ? Effect.succeed(spotifyControls)
          : Effect.map(registry.player(player, shortName(player)), (api) => ({
              ...api,
              observe: api.observe.pipe(Stream.map(named(shortName(player)))),
            }));
    const run = (
      input: PlayerInput,
      f: (controls: Controls) => Effect.Effect<unknown, IntegrationError>,
    ) => Effect.asVoid(Effect.flatMap(controls(input), f));
    const playbacks = (input: PlayerInput) =>
      Stream.unwrap(Effect.map(controls(input), (target) => State.values(target.observe)));
    const command = (method: Mpris.Command) => (input: PlayerInput) =>
      run(input, (target) => target.command(method));
    return {
      'media.play-pause': command('PlayPause'),
      'media.play': command('Play'),
      'media.pause': command('Pause'),
      'media.stop': command('Stop'),
      'media.next': command('Next'),
      'media.previous': command('Previous'),
      'media.seek': ({ player, seconds }) => run({ player }, (target) => target.seek(seconds)),
      'media.toggle-shuffle': (input) => run(input, (target) => target.toggleShuffle),
      'media.cycle-loop': (input) => run(input, (target) => target.cycleLoop),
      'media.now-playing': (input) =>
        playbacks(input).pipe(
          Stream.mapEffect(({ name, playback }) =>
            Effect.map(artwork(playback.artUrl), (image) => ({
              player: name,
              status: playback.status,
              title: playback.title,
              artists: playback.artists,
              positionMicros: playback.positionMicros,
              durationMicros: playback.durationMicros,
              shuffle: playback.shuffle,
              loop: playback.loop,
              artwork: image,
            })),
          ),
        ),
      'media.playing-app': (about) =>
        media.state.pipe(
          Effect.map(({ players }) => players),
          // No player at all: only Spotify's name can still be recognised.
          Effect.orElseSucceed(() => []),
          Effect.map((players) => Option.map(playerFor(about, players), (player) => ({ player }))),
        ),
      'media.players': () =>
        media.observe.pipe(
          Stream.map((state) =>
            Result.isSuccess(state)
              ? state.success.players.map(({ busName, name, playback }) => ({
                  busName,
                  name,
                  status: playback.status,
                  title: playback.title,
                  artists: playback.artists,
                }))
              : [],
          ),
        ),
      'media.shuffle': (input) =>
        playbacks(input).pipe(Stream.map(({ playback }) => playback.shuffle)),
      'media.loop': (input) => playbacks(input).pipe(Stream.map(({ playback }) => playback.loop)),
    };
  }),
);
