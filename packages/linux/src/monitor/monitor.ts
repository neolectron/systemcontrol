import { Clock, Context, Effect, FileSystem, Layer, Path, Schedule, Schema, Stream } from 'effect';

export const Temperature = Schema.Struct({
  chip: Schema.String,
  label: Schema.String,
  celsius: Schema.Number,
});
export type Temperature = typeof Temperature.Type;

export const Gpu = Schema.Struct({
  busy: Schema.Number,
  vramUsedBytes: Schema.Number,
  vramTotalBytes: Schema.Number,
  watts: Schema.NullOr(Schema.Number),
});
export type Gpu = typeof Gpu.Type;

export const Usage = Schema.Struct({
  /** CPU busy percentage since the previous sample. */
  cpu: Schema.Number,
  /** The latest CPU percentages, oldest first, for sparklines. */
  cpuHistory: Schema.Array(Schema.Number),
  memory: Schema.Struct({ usedBytes: Schema.Number, totalBytes: Schema.Number }),
  network: Schema.Struct({ rxBytesPerSecond: Schema.Number, txBytesPerSecond: Schema.Number }),
  temperatures: Schema.Array(Temperature),
  gpu: Schema.NullOr(Gpu),
});
export type Usage = typeof Usage.Type;

export class MonitorError extends Schema.TaggedError<MonitorError>()('MonitorError', {
  message: Schema.String,
}) {}

/** One reading of the counters, in jiffies and bytes, to diff with the next. */
export const Sample = Schema.Struct({
  at: Schema.Number,
  cpu: Schema.Struct({ busy: Schema.Number, total: Schema.Number }),
  memory: Usage.fields.memory,
  network: Schema.Struct({ rx: Schema.Number, tx: Schema.Number }),
  temperatures: Usage.fields.temperatures,
  gpu: Usage.fields.gpu,
});
export type Sample = typeof Sample.Type;

/** First line of /proc/stat: user nice system idle iowait irq softirq steal… jiffies. */
export const parseCpu = (stat: string): Sample['cpu'] => {
  const fields = (stat.split('\n')[0] ?? '').trim().split(/\s+/).slice(1).map(Number);
  const total = fields.slice(0, 8).reduce((sum, value) => sum + value, 0);
  const idle = (fields[3] ?? 0) + (fields[4] ?? 0);
  return { busy: total - idle, total };
};

export const parseMemory = (meminfo: string): Usage['memory'] => {
  const kilobytes = (key: string) =>
    Number(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(meminfo)?.[1] ?? 0) * 1024;
  const totalBytes = kilobytes('MemTotal');
  return { usedBytes: totalBytes - kilobytes('MemAvailable'), totalBytes };
};

const virtual = /^(lo|veth|docker|br-|tailscale|virbr|tun|wg)/;
/** Received and sent bytes of the physical interfaces in /proc/net/dev. */
export const parseNetwork = (netdev: string): Sample['network'] =>
  netdev
    .split('\n')
    .slice(2)
    .map((line) => line.trim().split(/[:\s]+/))
    .filter(([name]) => name !== undefined && name !== '' && !virtual.test(name))
    .reduce(
      (sum, fields) => ({
        rx: sum.rx + Number(fields[1] ?? 0),
        tx: sum.tx + Number(fields[9] ?? 0),
      }),
      {
        rx: 0,
        tx: 0,
      },
    );

const history = 30;
const percent = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;

/** Derives rates from two consecutive samples; the first sample reports averages since boot. */
export const usage = (
  previous: Sample | undefined,
  current: Sample,
  cpuHistory: ReadonlyArray<number>,
): Usage => {
  const seconds = previous === undefined ? 0 : (current.at - previous.at) / 1000;
  const cpu =
    previous === undefined
      ? percent(current.cpu.busy, current.cpu.total)
      : percent(current.cpu.busy - previous.cpu.busy, current.cpu.total - previous.cpu.total);
  const rate = (now: number, before: number | undefined) =>
    before === undefined || seconds <= 0 ? 0 : Math.max(0, Math.round((now - before) / seconds));
  return {
    cpu,
    cpuHistory: [...cpuHistory, cpu].slice(-history),
    memory: current.memory,
    network: {
      rxBytesPerSecond: rate(current.network.rx, previous?.network.rx),
      txBytesPerSecond: rate(current.network.tx, previous?.network.tx),
    },
    temperatures: current.temperatures,
    gpu: current.gpu,
  };
};

/** CPU, memory, network, sensors and AMD GPU usage, sampled from /proc and /sys every two seconds. */
export class Monitor extends Context.Service<
  Monitor,
  {
    readonly sample: Effect.Effect<Sample, MonitorError>;
    /** One sampler shared by every subscriber while any is active. */
    readonly usage: Stream.Stream<Usage, MonitorError>;
  }
>()('@systemcontrol/linux/monitor/Monitor') {
  static readonly layer = Layer.effect(
    Monitor,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const read = (file: string) => fs.readFileString(file);
      const optional = (file: string) =>
        read(file).pipe(
          Effect.map((text) => Number(text.trim())),
          Effect.orElseSucceed(() => null),
        );

      const sensors = Effect.gen(function* () {
        const root = '/sys/class/hwmon';
        const chips = yield* fs.readDirectory(root);
        const found = yield* Effect.forEach(chips, (chip) =>
          Effect.gen(function* () {
            const directory = path.join(root, chip);
            const name = (yield* read(path.join(directory, 'name'))).trim();
            const label = yield* read(path.join(directory, 'temp1_label')).pipe(
              Effect.map((text) => text.trim()),
              Effect.orElseSucceed(() => ''),
            );
            const temperature = yield* optional(path.join(directory, 'temp1_input'));
            const device = (file: string) => optional(path.join(directory, 'device', file));
            const busy = yield* device('gpu_busy_percent');
            const power = yield* optional(path.join(directory, 'power1_average'));
            const gpu: Gpu | null =
              busy === null
                ? null
                : {
                    busy,
                    vramUsedBytes: (yield* device('mem_info_vram_used')) ?? 0,
                    vramTotalBytes: (yield* device('mem_info_vram_total')) ?? 0,
                    watts: power === null ? null : power / 1e6,
                  };
            return {
              temperature:
                temperature === null
                  ? []
                  : [{ chip: name, label, celsius: Math.round(temperature / 100) / 10 }],
              gpu,
            };
          }),
        );
        return {
          temperatures: found.flatMap((entry) => entry.temperature),
          gpu: found.find((entry) => entry.gpu !== null)?.gpu ?? null,
        };
      });

      const sample = Effect.gen(function* () {
        const [stat, meminfo, netdev, hardware] = yield* Effect.all(
          [read('/proc/stat'), read('/proc/meminfo'), read('/proc/net/dev'), sensors],
          { concurrency: 'unbounded' },
        );
        return {
          at: yield* Clock.currentTimeMillis,
          cpu: parseCpu(stat),
          memory: parseMemory(meminfo),
          network: parseNetwork(netdev),
          ...hardware,
        } satisfies Sample;
      }).pipe(Effect.mapError((cause) => new MonitorError({ message: cause.message })));

      const usages = yield* Stream.fromEffectSchedule(sample, Schedule.spaced('2 seconds')).pipe(
        Stream.mapAccum(
          (): {
            readonly previous: Sample | undefined;
            readonly cpuHistory: ReadonlyArray<number>;
          } => ({
            previous: undefined,
            cpuHistory: [],
          }),
          (state, current) => {
            const next = usage(state.previous, current, state.cpuHistory);
            return [{ previous: current, cpuHistory: next.cpuHistory }, [next]] as const;
          },
        ),
        Stream.share({ capacity: 1, strategy: 'sliding', replay: 1 }),
      );
      return Monitor.of({ sample, usage: usages });
    }),
  );
}
