import { assert, it } from '@effect/vitest';
import { ConfigProvider, Effect, Fiber, FileSystem, Layer, Path, Stream } from 'effect';
import { Niri } from '../niri/niri.ts';
import * as SteamPlugin from './plugin.ts';
import { Steam, toGame } from './steam.ts';
import * as Vdf from './vdf.ts';
import { inScope, makeCommand, registryWith } from '../testing/command.ts';

const manifest = (appid: string, name: string, lastPlayed: string) =>
  `"AppState"\n{\n\t"appid"\t\t"${appid}"\n\t"name"\t\t"${name}"\n\t"LastPlayed"\t\t"${lastPlayed}"\n\t"SizeOnDisk"\t\t"42"\n}\n`;
const files: Record<string, string> = {
  '/home/me/.local/share/Steam/steamapps/libraryfolders.vdf':
    '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"/home/me/.local/share/Steam"\n\t\t"apps" { "1" "2" }\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"/mnt/games"\n\t}\n}\n',
  '/home/me/.local/share/Steam/steamapps/appmanifest_1070560.acf': manifest(
    '1070560',
    'Steam Linux Runtime 1.0 (scout)',
    '0',
  ),
  '/home/me/.local/share/Steam/steamapps/appmanifest_2060160.acf': manifest(
    '2060160',
    'The Farmer Was Replaced',
    '1796311283',
  ),
  '/mnt/games/steamapps/appmanifest_813780.acf': manifest(
    '813780',
    'Age of Empires II',
    '1796134031',
  ),
};
const filesystem = FileSystem.layerNoop({
  readFileString: (file) => Effect.succeed(files[file] ?? ''),
  readDirectory: (directory) =>
    Effect.succeed(
      Object.keys(files)
        .filter((file) => file.startsWith(`${directory}/`))
        .map((file) => file.slice(directory.length + 1))
        .concat(['appmanifest_813780.acf.123.tmp']),
    ),
});
const environment = Layer.mergeAll(
  filesystem,
  Path.layer,
  Layer.succeed(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord({ HOME: '/home/me' })),
);

it('steam parses KeyValues and skips its own runtimes', () => {
  const parsed = Vdf.parse(
    '"A"\n{\n\t"name"\t\t"say \\"hi\\""\n\t// comment\n\t"B" { "x" "1" }\n}\n',
  );
  assert.deepStrictEqual(parsed, { A: { name: 'say "hi"', B: { x: '1' } } });
  assert.isUndefined(toGame(Vdf.parse(manifest('1070560', 'Proton 9.0', '0'))));
});

it.effect(
  'steam lists every library, tracks the running game from niri windows and launches by link',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const command = yield* makeCommand((invocation) =>
          invocation[0] === 'systemd-run' ? '' : undefined,
        );
        const registry = yield* registryWith(
          SteamPlugin.layer,
          Layer.mergeAll(Steam.layerWithoutDependencies, Niri.layerWithoutDependencies).pipe(
            Layer.provide(environment),
          ),
          command.layer,
        );
        const library = yield* registry.invoke('steam.library', {}).pipe(Effect.flip);
        assert.strictEqual(library.reason, 'NotFound');
        const [games] = yield* registry
          .watch('steam.library', {})
          .pipe(Stream.take(1), Stream.runCollect);
        assert.deepStrictEqual(
          games?._tag === 'Ready' &&
            (games.value as ReadonlyArray<{ name: string }>).map((game) => game.name),
          ['The Farmer Was Replaced', 'Age of Empires II'],
        );
        const face = registry
          .face('steam.launch', { appId: '2060160' })
          .pipe(Stream.take(1), Stream.runCollect);
        const pending = yield* Effect.forkChild(face);
        yield* command.emit(
          JSON.stringify({ WorkspacesChanged: { workspaces: [] } }),
          'event-stream',
        );
        yield* command.emit(
          JSON.stringify({
            WindowsChanged: {
              windows: [
                {
                  id: 1,
                  title: 'TheFarmerWasReplaced',
                  app_id: 'steam_app_2060160',
                  pid: 1,
                  workspace_id: 1,
                  is_focused: true,
                },
              ],
            },
          }),
          'event-stream',
        );
        const [tile] = yield* Fiber.join(pending);
        assert.deepStrictEqual(tile, {
          _tag: 'Ready',
          value: {
            icon: 'gamepad-2',
            title: 'The Farmer Was Replaced',
            value: 'Playing',
            tone: 'active',
            art: 'https://cdn.cloudflare.steamstatic.com/steam/apps/2060160/header.jpg',
          },
        });
        yield* registry.invoke('steam.launch', { appId: '2060160' });
        const scope = inScope(command.runs.at(-1));
        assert.deepStrictEqual(scope?.argv, ['xdg-open', 'steam://rungameid/2060160']);
        assert.match(scope?.unit ?? '', /^app-systemcontrol-steam-[0-9a-f]+$/);
      }),
    ),
);
