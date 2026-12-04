import {
  NodeCrypto,
  NodeHttpClient,
  NodeHttpServer,
  NodeRuntime,
  NodeServices,
} from '@effect/platform-node';
import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';
import * as Telemetry from '@systemcontrol/core/telemetry/Telemetry.ts';
import * as Cli from '@systemcontrol/core/adapters/Cli.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import { Store } from '@systemcontrol/core/store/Store.ts';
import * as Plugins from '@systemcontrol/linux/plugins.ts';
import { Config, Effect, Layer, Metric, Option, Path, Schedule, Stdio } from 'effect';
import { Otlp, OtlpSerialization } from 'effect/observability';
import { Command, Flag } from 'effect/cli';
import * as Hid from './device/Hid.ts';
import * as Mock from './device/Mock.ts';
import * as Engine from './engine/Engine.ts';
import * as Server from './studio/rpc/Server.ts';

const platform = Layer.mergeAll(
  Telemetry.tracedProcesses.pipe(Layer.provideMerge(NodeServices.layer)),
  NodeCrypto.layerSecureRandom,
  NodeCrypto.layerDigest,
  NodeHttpClient.layerUndici,
);

/** The process itself, every 10 seconds: memory, CPU and how busy the event loop is. */
const runtimeMetrics = Layer.effectDiscard(
  Effect.gen(function* () {
    const rss = Metric.gauge('process.memory.rss', { description: 'Resident memory, in bytes.' });
    const heap = Metric.gauge('process.memory.heap_used', {
      description: 'V8 heap used, in bytes.',
    });
    const cpu = Metric.gauge('process.cpu.utilization', {
      description: 'Share of one core used since the last sample.',
    });
    const loop = Metric.gauge('nodejs.eventloop.utilization', {
      description: 'Share of time the event loop was busy since the last sample.',
    });
    let usage = process.cpuUsage();
    let at = performance.now();
    let busy = performance.eventLoopUtilization();
    const sample = Effect.suspend(() => {
      const now = performance.now();
      const used = process.cpuUsage(usage);
      const memory = process.memoryUsage();
      const utilization = performance.eventLoopUtilization(busy);
      const elapsed = Math.max(1, now - at) * 1000;
      usage = process.cpuUsage();
      at = now;
      busy = performance.eventLoopUtilization();
      return Effect.all([
        Metric.update(rss, memory.rss),
        Metric.update(heap, memory.heapUsed),
        Metric.update(cpu, (used.user + used.system) / elapsed),
        Metric.update(loop, utilization.utilization),
      ]);
    });
    yield* sample.pipe(Effect.repeat(Schedule.spaced('10 seconds')), Effect.forkScoped);
  }),
);

/**
 * Traces, metrics and logs over OTLP when the standard variables ask for it
 * (`OTEL_EXPORTER_OTLP_ENDPOINT` or per signal, and `OTEL_TRACES_EXPORTER=otlp`…);
 * otherwise nothing leaves the process. Logs still go to the console too.
 */
const telemetry = (command: string) =>
  Layer.mergeAll(
    Otlp.layerFromConfig({
      resource: {
        serviceName: 'systemcontrol',
        serviceVersion: '0.2.0',
        attributes: { 'systemcontrol.command': command },
      },
      loggerMergeWithExisting: true,
    }).pipe(Layer.provide(OtlpSerialization.layerProtobuf)),
    runtimeMetrics,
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
      const store = options.memory ? Store.layerMemory : Store.layerFile(directory);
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
      return yield* Layer.launch(app.pipe(Layer.provideMerge(telemetry('studio'))));
    }),
).pipe(Command.withDescription('Runs the Stream Deck and the Studio on http://127.0.0.1:<port>.'));

const main = Effect.gen(function* () {
  const argv = yield* (yield* Stdio.Stdio).args;
  return argv[0] === 'studio'
    ? yield* Command.runWith(studio, { version: '0.2.0' })(argv.slice(1))
    : yield* Cli.run(argv).pipe(
        Effect.provide(
          Layer.mergeAll(
            system({ memory: false, state: Option.none() }),
            telemetry(argv[0] ?? 'help'),
          ),
        ),
      );
});

NodeRuntime.runMain(main.pipe(Effect.provide(platform)));
