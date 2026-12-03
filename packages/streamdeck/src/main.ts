import { NodeCrypto, NodeHttpServer, NodeRuntime, NodeServices } from '@effect/platform-node';
import { createServer } from 'node:http';
import * as Cli from '@systemcontrol/core/Cli.ts';
import { Registry } from '@systemcontrol/core/Registry.ts';
import { Store } from '@systemcontrol/core/Store.ts';
import * as Plugins from '@systemcontrol/linux/plugins.ts';
import { Config, Effect, Layer, Option, Path, Stdio } from 'effect';
import { Command, Flag } from 'effect/cli';
import * as Hid from './device/Hid.ts';
import * as Mock from './device/Mock.ts';
import * as Legacy from './deck/Legacy.ts';
import * as Engine from './engine/Engine.ts';
import * as Server from './studio/Server.ts';

const platform = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layerSecureRandom,
  NodeCrypto.layerDigest,
);

/** `$XDG_STATE_HOME/systemcontrol`, where the profile, navigation and plugin state live. */
const stateDirectory = Effect.gen(function* () {
  const path = yield* Path.Path;
  const xdg = yield* Config.option(Config.String('XDG_STATE_HOME'));
  const home = yield* Config.String('HOME');
  return path.join(
    Option.getOrElse(xdg, () => path.join(home, '.local', 'state')),
    'systemcontrol',
  );
});

/** The Store and the plugins, which keep some files (Discord's token) next to it. */
const system = (options: { readonly memory: boolean; readonly state: Option.Option<string> }) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const directory = Option.isSome(options.state) ? options.state.value : yield* stateDirectory;
      const discordConnectionFile = path.join(directory, 'discord-connection.json');
      const store = options.memory
        ? Store.layerMemory
        : Layer.provideMerge(
            Legacy.layer(
              path.join(path.dirname(directory), 'streamdeck-studio'),
              discordConnectionFile,
            ),
            Store.layerFile(directory),
          );
      return Plugins.layer({ discordConnectionFile }).pipe(
        Layer.provideMerge(Registry.layer),
        Layer.provideMerge(store),
      );
    }),
  );

/** The built web app (`pnpm build`). */
const bundle = Effect.gen(function* () {
  const path = yield* Path.Path;
  return yield* path.fromFileUrl(new URL('../web-dist/', import.meta.url));
});

const studio = Command.make(
  'studio',
  {
    port: Flag.Int('port').pipe(Flag.withDefault(3900), Flag.withDescription('Port on 127.0.0.1.')),
    production: Flag.Boolean('production').pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        'Serve the built web app; without it, run `pnpm dev:web` for hot reload.',
      ),
    ),
    mock: Flag.Boolean('mock').pipe(
      Flag.withDefault(false),
      Flag.withDescription('Use an in-memory deck, and in-memory state unless --state is given.'),
    ),
    state: Flag.Directory('state').pipe(
      Flag.optional,
      Flag.withDescription('Where to keep state.'),
    ),
    path: Flag.String('path').pipe(
      Flag.optional,
      Flag.withDescription('The device to use when several are plugged in.'),
    ),
  },
  (options) =>
    Effect.gen(function* () {
      const web = options.production ? yield* bundle : undefined;
      const deck = Engine.layer({ path: Option.getOrUndefined(options.path) }).pipe(
        Layer.provide(options.mock ? Mock.make().layer : Hid.layer),
      );
      const app = Server.layer({ port: options.port, web }).pipe(
        Layer.provide(
          NodeHttpServer.layer(createServer, { port: options.port, host: '127.0.0.1' }),
        ),
        Layer.provide(deck),
        Layer.provideMerge(
          system({ memory: options.mock && Option.isNone(options.state), state: options.state }),
        ),
      );
      return yield* Layer.launch(app);
    }),
).pipe(Command.withDescription('Runs the Stream Deck and the Studio on http://127.0.0.1:<port>.'));

const main = Effect.gen(function* () {
  const argv = yield* (yield* Stdio.Stdio).args;
  return argv[0] === 'studio'
    ? yield* Command.runWith(studio, { version: '0.2.0' })(argv.slice(1))
    : yield* Cli.run(argv).pipe(Effect.provide(system({ memory: false, state: Option.none() })));
});

NodeRuntime.runMain(main.pipe(Effect.provide(platform)));
