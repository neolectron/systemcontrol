import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema, Stream } from 'effect';
import { Niri, type Desktop } from '../niri/niri.ts';
import { CommandError } from '../process/command.ts';
import { AppId, Game, headerImage, Page, Steam } from './steam.ts';

export const RunningGame = Schema.Struct({ appId: AppId, title: Schema.String });
export type RunningGame = typeof RunningGame.Type;

/** Games started by Steam get the window app id `steam_app_<appid>`. */
const runningGames = (desktop: Desktop): ReadonlyArray<RunningGame> =>
  desktop.windows.flatMap((window) => {
    const appId = /^steam_app_(\d+)$/.exec(window.appId ?? '')?.[1];
    return appId === undefined ? [] : [{ appId, title: window.title ?? '' }];
  });

const GameInput = Schema.Struct({ appId: AppId });
const GameState = Schema.Struct({ game: Schema.NullOr(Game), running: Schema.Boolean });

const LibrarySource = Source.make('steam.library', {
  title: 'Steam library',
  description: 'Installed Steam games, most recently played first.',
  value: Schema.Array(Game),
  icon: 'gamepad-2',
});
const RunningSource = Source.make('steam.running', {
  title: 'Running game',
  description: 'The Steam game currently open, if any.',
  value: Schema.NullOr(RunningGame),
  icon: 'gamepad-2',
  present: (game) =>
    game === null
      ? { icon: 'gamepad-2', title: 'Steam', value: 'No game' }
      : {
          icon: 'gamepad-2',
          title: game.title,
          value: 'Playing',
          tone: 'active',
          art: headerImage(game.appId),
        },
});
const GameSource = Source.make('steam.game', {
  title: 'Game',
  description: 'One installed game and whether it is running.',
  input: GameInput,
  value: GameState,
  icon: 'gamepad-2',
  present: ({ game, running }, { appId }) => ({
    icon: 'gamepad-2',
    title: game?.name ?? appId,
    ...(running ? { value: 'Playing', tone: 'active' as const } : {}),
    art: headerImage(appId),
  }),
});

const Launch = Action.make('steam.launch', {
  title: 'Launch game',
  description: 'Starts a Steam game by app id.',
  input: GameInput,
  error: CommandError,
  icon: 'play',
  feedback: (input) => Source.ref(GameSource, input),
});
const Open = Action.make('steam.open', {
  title: 'Open Steam',
  description: 'Opens a Steam page: library, bigpicture, store, downloads, friends or settings.',
  input: Schema.Struct({ page: Page }),
  error: CommandError,
  icon: 'gamepad-2',
  feedback: () => Source.ref(RunningSource, {}),
});

export const plugin = Plugin.make('steam', {
  title: 'Steam',
  description: 'Launch installed Steam games and see what is running.',
  icon: 'gamepad-2',
  actions: [Launch, Open],
  sources: [LibrarySource, RunningSource, GameSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const steam = yield* Steam;
    const niri = yield* Niri;
    const running = niri.desktop.pipe(Stream.map(runningGames));
    return {
      'steam.launch': ({ appId }) => steam.launch(appId),
      'steam.open': ({ page }) => steam.open(page),
      'steam.library': () => Stream.fromEffect(steam.library),
      'steam.running': () => running.pipe(Stream.map((games) => games[0] ?? null)),
      'steam.game': ({ appId }) =>
        Stream.unwrap(
          Effect.map(steam.library, (library) => {
            const game = library.find((candidate) => candidate.appId === appId) ?? null;
            return running.pipe(
              Stream.map((games) => ({
                game,
                running: games.some((candidate) => candidate.appId === appId),
              })),
            );
          }),
        ),
    };
  }),
);
