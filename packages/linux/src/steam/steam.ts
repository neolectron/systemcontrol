import { Config, Context, Effect, FileSystem, Layer, Path, Schema } from 'effect';
import { openInOwnScope } from '../process/app-scope.ts';
import { Command, CommandError } from '../process/command.ts';
import * as Vdf from './vdf.ts';

export const AppId = Schema.String.check(Schema.isPattern(/^\d+$/));

export const Game = Schema.Struct({
  appId: AppId,
  name: Schema.String,
  /** Unix milliseconds of the last launch, null when never played. */
  lastPlayed: Schema.NullOr(Schema.Number),
  sizeOnDisk: Schema.Number,
});
export type Game = typeof Game.Type;

export const Page = Schema.Literals([
  'library',
  'bigpicture',
  'store',
  'downloads',
  'friends',
  'settings',
]);
export type Page = typeof Page.Type;

export class SteamError extends Schema.TaggedError<SteamError>()('SteamError', {
  message: Schema.String,
}) {}

/** Steam's own runtimes and compatibility tools are installed like games but are not games. */
const tool = /^(Proton|Steam Linux Runtime|Steamworks Common)/;

export const headerImage = (appId: string) =>
  `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`;

export const toGame = (manifest: Vdf.Table): Game | undefined => {
  const state = Vdf.child(manifest, 'AppState');
  const appId = Vdf.text(state, 'appid');
  const name = Vdf.text(state, 'name');
  if (appId === undefined || name === undefined || tool.test(name)) return undefined;
  const lastPlayed = Number(Vdf.text(state, 'LastPlayed') ?? 0);
  return {
    appId,
    name,
    lastPlayed: lastPlayed > 0 ? lastPlayed * 1000 : null,
    sizeOnDisk: Number(Vdf.text(state, 'SizeOnDisk') ?? 0),
  };
};

/** The local Steam client: installed games from its manifests, launches through `steam://` links. */
export class Steam extends Context.Service<
  Steam,
  {
    /** Installed games of every library folder, most recently played first. */
    readonly library: Effect.Effect<ReadonlyArray<Game>, SteamError>;
    readonly launch: (appId: string) => Effect.Effect<void, CommandError>;
    readonly open: (page: Page) => Effect.Effect<void, CommandError>;
  }
>()('@systemcontrol/linux/steam/Steam') {
  static readonly layerWithoutDependencies = Layer.effect(
    Steam,
    Effect.gen(function* () {
      const command = yield* Command;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* Config.String('HOME');
      const dataHome = yield* Config.String('XDG_DATA_HOME').pipe(
        Config.withDefault(path.join(home, '.local', 'share')),
      );
      const root = path.join(dataHome, 'Steam');

      const read = (file: string) => Effect.map(fs.readFileString(file), Vdf.parse);
      const library = Effect.gen(function* () {
        const folders = Vdf.child(
          yield* read(path.join(root, 'steamapps', 'libraryfolders.vdf')),
          'libraryfolders',
        );
        const roots = Object.values(folders).flatMap((folder) =>
          typeof folder === 'object' && typeof folder['path'] === 'string' ? [folder['path']] : [],
        );
        const games = yield* Effect.forEach(roots, (libraryRoot) => {
          const apps = path.join(libraryRoot, 'steamapps');
          return fs.readDirectory(apps).pipe(
            Effect.map((files) => files.filter((file) => /^appmanifest_\d+\.acf$/.test(file))),
            Effect.flatMap((files) => Effect.forEach(files, (file) => read(path.join(apps, file)))),
            Effect.map((manifests) => manifests.flatMap((manifest) => toGame(manifest) ?? [])),
          );
        });
        return games.flat().toSorted((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));
      }).pipe(Effect.mapError((cause) => new SteamError({ message: cause.message })));

      const open = (url: string) => openInOwnScope(command, 'steam', url);
      return Steam.of({
        library,
        launch: (appId) => open(`steam://rungameid/${appId}`),
        open: (page) =>
          open(page === 'bigpicture' ? 'steam://open/bigpicture' : `steam://open/${page}`),
      });
    }),
  );
  static readonly layer = Steam.layerWithoutDependencies.pipe(Layer.provide(Command.layer));
}
