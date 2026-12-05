import { assert, it } from '@effect/vitest';
import { Effect, Fiber, FileSystem, Layer, Path, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import { Monitor, parseCpu, parseMemory, parseNetwork } from './monitor.ts';
import * as MonitorPlugin from './plugin.ts';
import { Disks, parseDf } from './disks.ts';
import { makeCommand, registryWith, settle } from '../testing/command.ts';

const netdev = (rx: number, tx: number) =>
  [
    'Inter-|   Receive',
    ' face |bytes    packets',
    `    lo: 999999 1 0 0 0 0 0 0 999999 1 0 0 0 0 0 0`,
    `enp34s0: ${rx} 1 0 0 0 0 0 0 ${tx} 1 0 0 0 0 0 0`,
    `veth1: 5000 1 0 0 0 0 0 0 5000 1 0 0 0 0 0 0`,
  ].join('\n');

it('monitor parses /proc counters, ignoring virtual interfaces', () => {
  assert.deepStrictEqual(parseCpu('cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 2 3'), {
    busy: 150,
    total: 1000,
  });
  assert.deepStrictEqual(
    parseMemory('MemTotal:  1000 kB\nMemFree: 10 kB\nMemAvailable:   400 kB\n'),
    {
      usedBytes: 600 * 1024,
      totalBytes: 1000 * 1024,
    },
  );
  assert.deepStrictEqual(parseNetwork(netdev(1000, 200)), { rx: 1000, tx: 200 });
});

it.effect(
  'monitor derives CPU and network rates from consecutive samples of one shared sampler',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const files: Record<string, string> = {
          '/proc/stat': 'cpu  100 0 0 900 0 0 0 0',
          '/proc/meminfo': 'MemTotal: 1000 kB\nMemAvailable: 250 kB\n',
          '/proc/net/dev': netdev(0, 0),
          '/sys/class/hwmon/hwmon2/name': 'k10temp\n',
          '/sys/class/hwmon/hwmon2/temp1_label': 'Tctl\n',
          '/sys/class/hwmon/hwmon2/temp1_input': '91250\n',
        };
        const filesystem = FileSystem.layerNoop({
          readFileString: (file) => {
            const content = files[file];
            return content === undefined
              ? FileSystem.makeNoop({}).readFileString(file)
              : Effect.succeed(content);
          },
          readDirectory: () => Effect.succeed(['hwmon2']),
        });
        const command = yield* makeCommand();
        const registry = yield* registryWith(
          MonitorPlugin.layer,
          Layer.merge(
            Monitor.layer.pipe(Layer.provide(Layer.merge(filesystem, Path.layer))),
            Disks.layerWithoutCommand,
          ),
          command.layer,
        );
        const cpu = yield* registry
          .face('monitor.cpu', {})
          .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
        const network = yield* registry
          .face('monitor.network', {})
          .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
        const [temperature] = yield* registry
          .face('monitor.temperature', { chip: 'k10temp' })
          .pipe(Stream.take(1), Stream.runCollect);
        assert.deepStrictEqual(temperature, {
          _tag: 'Ready',
          value: { icon: 'thermometer', title: 'Tctl', value: '91 °C', tone: 'danger' },
        });
        yield* settle;
        files['/proc/stat'] = 'cpu  190 0 0 910 0 0 0 0';
        files['/proc/net/dev'] = netdev(4 * 1024 ** 2, 2048);
        yield* TestClock.adjust('2 seconds');
        assert.deepStrictEqual(
          (yield* Fiber.join(cpu)).map(
            (face) => face._tag === 'Ready' && [face.value.value, face.value.tone],
          ),
          [
            ['10 %', 'neutral'],
            ['90 %', 'danger'],
          ],
        );
        const [, rates] = yield* Fiber.join(network);
        assert.deepStrictEqual(rates?._tag === 'Ready' && rates.value.value, '↓ 2.0 MB/s');
      }),
    ),
);

const df = [
  'Filesystem     Type    1B-blocks          Used Mounted on',
  '/dev/sda2      ext4    869964460032  677338689536 /',
  '/dev/sda2      ext4    869964460032  677338689536 /nix/store',
  '/dev/sda1      vfat      1071624192     161882112 /boot',
  'tmpfs          tmpfs     8000000000        100000 /run',
  '/dev/sdb1      ext4   1967845998592 1815385808896 /mnt/my data',
].join('\n');

it('reads the disks from df: real devices once, under their shortest mount', () => {
  assert.deepStrictEqual(
    parseDf(df).map(({ mount, device }) => [mount, device]),
    [
      ['/', '/dev/sda2'],
      ['/boot', '/dev/sda1'],
      ['/mnt/my data', '/dev/sdb1'],
    ],
  );
});

it.effect('offers a ready tile per disk, which fills as full as the disk', () =>
  Effect.gen(function* () {
    const command = yield* makeCommand((invocation) => (invocation[0] === 'df' ? df : undefined));
    const registry = yield* registryWith(
      MonitorPlugin.layer,
      Layer.merge(
        Monitor.layer.pipe(Layer.provide(Layer.merge(FileSystem.layerNoop({}), Path.layer))),
        Disks.layerWithoutCommand,
      ),
      command.layer,
    );
    const [offers] = yield* registry
      .watch('monitor.disks', {})
      .pipe(Stream.take(1), Stream.runCollect);
    assert.deepStrictEqual(offers, {
      _tag: 'Ready',
      value: [
        { title: 'System', config: { mount: '/' } },
        { title: 'boot', config: { mount: '/boot' } },
        { title: 'my data', config: { mount: '/mnt/my data' } },
      ],
    });
    const [face] = yield* registry
      .face('monitor.disk', { mount: '/mnt/my data' })
      .pipe(Stream.take(1), Stream.runCollect);
    assert.ok(face?._tag === 'Ready');
    assert.closeTo(face.value.fill ?? 0, 0.92, 0.01);
    assert.strictEqual(face.value.value, '92 %');
  }).pipe(Effect.scoped),
);
