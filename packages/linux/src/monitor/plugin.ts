import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import type { Face } from '@systemcontrol/core/contract/Face.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import { Effect, Schedule, Schema, Stream } from 'effect';
import { Disk, Disks } from './disks.ts';
import { Gpu, Monitor, Temperature, Usage } from './monitor.ts';

const gigabytes = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
/** A size short enough for a key: 870 GB, 1.8 TB. */
const size = (bytes: number) =>
  bytes >= 1000 ** 4
    ? `${(bytes / 1000 ** 4).toFixed(1)} TB`
    : `${Math.round(bytes / 1000 ** 3)} GB`;
/** How a disk is called on a key: its mount's last folder, or System for /. */
export const diskName = (mount: string) =>
  mount === '/' ? 'System' : (mount.split('/').findLast((part) => part !== '') ?? mount);
const rate = (bytes: number) =>
  bytes >= 1024 ** 2
    ? `${(bytes / 1024 ** 2).toFixed(1)} MB/s`
    : `${Math.round(bytes / 1024)} kB/s`;
const load = (ratio: number): Face['tone'] =>
  ratio >= 0.9 ? 'danger' : ratio >= 0.7 ? 'warning' : 'neutral';
const heat = (celsius: number): Face['tone'] =>
  celsius >= 85 ? 'danger' : celsius >= 70 ? 'warning' : 'neutral';

const UsageSource = Source.make('monitor.usage', {
  title: 'System usage',
  description: 'CPU, memory, network, temperatures and GPU, sampled every two seconds.',
  value: Usage,
  icon: 'activity',
});
const CpuSource = Source.make('monitor.cpu', {
  title: 'CPU',
  description: 'CPU usage in percent with its recent history.',
  value: Schema.Struct({ percent: Schema.Number, history: Schema.Array(Schema.Number) }),
  icon: 'cpu',
  present: ({ percent }) => ({
    icon: 'cpu',
    title: 'CPU',
    value: `${Math.round(percent)} %`,
    fill: Math.min(1, percent / 100),
    tone: load(percent / 100),
  }),
});
const MemorySource = Source.make('monitor.memory', {
  title: 'Memory',
  description: 'Used and total memory in bytes.',
  value: Usage.fields.memory,
  icon: 'memory-stick',
  present: ({ usedBytes, totalBytes }) => ({
    icon: 'memory-stick',
    title: 'RAM',
    value: gigabytes(usedBytes),
    fill: totalBytes > 0 ? usedBytes / totalBytes : 0,
    tone: load(totalBytes > 0 ? usedBytes / totalBytes : 0),
  }),
});
const GpuSource = Source.make('monitor.gpu', {
  title: 'GPU',
  description: 'GPU busy percentage, video memory and power draw.',
  value: Schema.NullOr(Gpu),
  icon: 'microchip',
  present: (gpu) =>
    gpu === null
      ? { icon: 'microchip', title: 'GPU', value: 'n/a' }
      : {
          icon: 'microchip',
          title: gpu.watts === null ? 'GPU' : `GPU ${Math.round(gpu.watts)} W`,
          value: `${gpu.busy} %`,
          fill: Math.min(1, gpu.busy / 100),
          tone: load(gpu.busy / 100),
        },
});
const TemperatureSource = Source.make('monitor.temperature', {
  title: 'Temperature',
  description: 'Temperature of a hwmon chip, e.g. k10temp (CPU), amdgpu (GPU), nvme (disk).',
  input: Schema.Struct({ chip: Schema.String }),
  value: Schema.NullOr(Temperature),
  icon: 'thermometer',
  present: (sensor, { chip }) => ({
    icon: 'thermometer',
    title: sensor?.label || chip,
    value: sensor === null ? 'n/a' : `${Math.round(sensor.celsius)} °C`,
    tone: sensor === null ? 'neutral' : heat(sensor.celsius),
  }),
});
const NetworkSource = Source.make('monitor.network', {
  title: 'Throughput',
  description: 'Download and upload rates of the physical interfaces.',
  value: Usage.fields.network,
  icon: 'arrow-down-up',
  present: ({ rxBytesPerSecond, txBytesPerSecond }) => ({
    icon: 'arrow-down-up',
    title: `↑ ${rate(txBytesPerSecond)}`,
    value: `↓ ${rate(rxBytesPerSecond)}`,
  }),
});

const DiskSource = Source.make('monitor.disk', {
  title: 'Disk',
  description: 'How full the disk mounted at a path is.',
  input: Schema.Struct({ mount: Schema.String }),
  value: Schema.NullOr(Disk),
  icon: 'hard-drive',
  present: (disk, { mount }) =>
    disk === null
      ? { icon: 'hard-drive', title: diskName(mount), value: 'n/a', tone: 'neutral' }
      : {
          icon: 'hard-drive',
          title: `${diskName(disk.mount)} · ${size(disk.totalBytes)}`,
          value: `${Math.round((disk.usedBytes / disk.totalBytes) * 100)} %`,
          fill: Math.min(1, disk.usedBytes / disk.totalBytes),
          tone: load(disk.usedBytes / disk.totalBytes),
        },
});

/** A ready disk tile per disk mounted now. */
const DisksSource = Source.make('monitor.disks', {
  title: 'Disks',
  description: 'A ready disk tile for each disk mounted now.',
  value: Preset.Offers,
  icon: 'hard-drive',
});

/** A disk on a key: how full it is, the tile filling as it does. */
const DiskKey = Preset.make('monitor.disk-key', {
  title: 'Disk',
  description: 'How full a disk is.',
  icon: 'hard-drive',
  surface: 'key',
  config: Schema.Struct({
    mount: Schema.String.annotate({ title: 'Mounted at', description: 'Such as / or /mnt/data.' }),
  }),
  offers: DisksSource,
  tile: ({ mount }) => ({ show: { operation: 'monitor.disk', input: { mount } } }),
});

export const plugin = Plugin.make('monitor', {
  title: 'System monitor',
  description: 'Live CPU, memory, GPU, temperature and network usage.',
  icon: 'activity',
  sources: [
    UsageSource,
    CpuSource,
    MemorySource,
    GpuSource,
    TemperatureSource,
    NetworkSource,
    DiskSource,
    DisksSource,
  ],
  presets: [DiskKey],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const { usage } = yield* Monitor;
    const disks = yield* Disks;
    /** The disks now, then every 30 seconds: a disk fills slowly. */
    const mounted = Stream.fromEffectSchedule(disks.list, Schedule.spaced('30 seconds'));
    const view = <A>(select: (usage: Usage) => A) => usage.pipe(Stream.map(select));
    return {
      'monitor.usage': () => usage,
      'monitor.cpu': () => view(({ cpu, cpuHistory }) => ({ percent: cpu, history: cpuHistory })),
      'monitor.memory': () => view(({ memory }) => memory),
      'monitor.gpu': () => view(({ gpu }) => gpu),
      'monitor.temperature': ({ chip }) =>
        view(({ temperatures }) => temperatures.find((sensor) => sensor.chip === chip) ?? null),
      'monitor.network': () => view(({ network }) => network),
      'monitor.disk': ({ mount }) =>
        mounted.pipe(Stream.map((all) => all.find((disk) => disk.mount === mount) ?? null)),
      'monitor.disks': () =>
        mounted.pipe(
          Stream.map((all) =>
            all.map((disk) => ({ title: diskName(disk.mount), config: { mount: disk.mount } })),
          ),
        ),
    };
  }),
);
