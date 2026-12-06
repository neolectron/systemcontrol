import { Context, Effect, Layer, Ref, Schema, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

/**
 * A live level, as a VU meter shows it: `level` follows the sound (instant
 * up, easing down) and `peak` is the floating mark that holds the recent
 * highest level, then falls back. Both from 0 (−60 dB or quieter) to 1 (0 dB).
 */
export const Meter = Schema.Struct({
  level: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  peak: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
});
export type Meter = typeof Meter.Type;

/** What to listen to: an app's playback streams, or the default output. */
export const MeterSource = Schema.Union([
  Schema.TaggedStruct('Streams', { indexes: Schema.Array(Schema.Int) }),
  Schema.TaggedStruct('Output', {}),
]);
export type MeterSource = typeof MeterSource.Type;

/** The span of a meter, in dB below full scale. */
const range = 60;
/** How fast the level falls, in meter units per second. */
const fall = 1.2;
/** How long the peak mark stays before falling, and how fast it falls. */
const hold = 800;
const peakFall = 0.5;

/** A sample amplitude (0–1) on the meter's dB scale (0–1). */
export const loudness = (amplitude: number) =>
  amplitude <= 0 ? 0 : Math.min(1, Math.max(0, (20 * Math.log10(amplitude) + range) / range));

export const Ballistics = Schema.Struct({ ...Meter.fields, held: Schema.Number });
export type Ballistics = typeof Ballistics.Type;
export const silent: Ballistics = { level: 0, peak: 0, held: 0 };

/** One step of the meter: the loudest amplitude of the last `ms` milliseconds. */
export const step = (state: Ballistics, amplitude: number, ms: number): Ballistics => {
  const now = loudness(amplitude);
  const level = now >= state.level ? now : Math.max(now, state.level - (fall * ms) / 1000);
  if (now >= state.peak) return { level, peak: now, held: 0 };
  const held = state.held + ms;
  const peak = held < hold ? state.peak : Math.max(level, state.peak - (peakFall * ms) / 1000);
  return { level, peak, held };
};

/** The loudest sample (0–1) of signed 16-bit little-endian audio. */
export const loudest = (bytes: Uint8Array) => {
  let max = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at + 1 < bytes.byteLength; at += 2)
    max = Math.max(max, Math.abs(view.getInt16(at, true)));
  return max / 32768;
};

/** How often a meter moves. */
const every = 66;

/**
 * Live levels of what PipeWire plays, read through its PulseAudio monitor
 * streams with `parec`, one per stream, at a low rate.
 */
export class AudioMeter extends Context.Service<
  AudioMeter,
  { readonly levels: (source: MeterSource) => Stream.Stream<Meter> }
>()('@systemcontrol/linux/AudioMeter') {
  static readonly layer = Layer.effect(
    AudioMeter,
    Effect.gen(function* () {
      const processes = yield* ChildProcessSpawner.ChildProcessSpawner;
      const capture = (target: ReadonlyArray<string>, loudestSoFar: Ref.Ref<number>) =>
        Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* processes.spawn(
              ChildProcess.make(
                'parec',
                [
                  ...target,
                  // A meter only listens: a passive node never keeps the graph running, and
                  // desktop privacy indicators don't report it as a microphone in use.
                  '--property=node.passive=true',
                  '--raw',
                  '--format=s16le',
                  '--channels=1',
                  '--rate=8000',
                  '--latency-msec=40',
                ],
                { env: { LC_ALL: 'C' }, extendEnv: true },
              ),
            );
            yield* handle.stdout.pipe(
              Stream.runForEach((chunk) =>
                Ref.update(loudestSoFar, (max) => Math.max(max, loudest(chunk))),
              ),
            );
          }),
        );
      return AudioMeter.of({
        levels: (source) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const loudestSoFar = yield* Ref.make(0);
              const targets =
                source._tag === 'Output'
                  ? [['--device=@DEFAULT_MONITOR@']]
                  : source.indexes.map((index) => [`--monitor-stream=${index}`]);
              // A stream that can't be read only stays silent.
              yield* Effect.forEach(
                targets,
                (target) => capture(target, loudestSoFar).pipe(Effect.ignore, Effect.forkScoped),
                { discard: true },
              );
              return Stream.tick(`${every} millis`).pipe(
                Stream.mapEffect(() => Ref.getAndSet(loudestSoFar, 0)),
                Stream.scan(
                  (): Ballistics => silent,
                  (state, amplitude: number) => step(state, amplitude, every),
                ),
                Stream.map(({ level, peak }) => ({ level: quantize(level), peak: quantize(peak) })),
                Stream.changesWith((a, b) => a.level === b.level && a.peak === b.peak),
              );
            }),
          ),
      });
    }),
  );

  /** No meter, for tests and machines without `parec`. */
  static readonly none = Layer.succeed(AudioMeter, AudioMeter.of({ levels: () => Stream.never }));
}

/** To the nearest 2 %: finer moves aren't visible and would only redraw the deck. */
const quantize = (value: number) => Math.round(value * 50) / 50;
