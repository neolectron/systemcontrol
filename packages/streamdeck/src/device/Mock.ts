import { Effect, Layer, Schema } from 'effect';
import {
  DeviceError,
  Driver,
  plusXl,
  type Connection,
  type DeviceInfo,
  type Input,
  type Observer,
  Rgba,
} from './Device.ts';

/** What the mock deck was told to show, in order. */
export const Write = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('key'), index: Schema.Int, image: Rgba }),
  Schema.Struct({ kind: Schema.Literal('lcd'), x: Schema.Int, image: Rgba }),
  Schema.Struct({ kind: Schema.Literal('brightness'), percent: Schema.Number }),
]);
export type Write = typeof Write.Type;

export const device: DeviceInfo = {
  path: 'mock://plus-xl',
  vendorId: 0x0fd9,
  productId: 0x00c6,
  layout: { ...plusXl, model: 'Mock Stream Deck + XL' },
};

/**
 * An in-memory deck for tests and `--mock`: records every write, keeps what
 * the screens show (each key's image, and the touch strip with every region
 * written over it), and lets a test press keys, turn dials, and unplug or
 * plug the device back in.
 */
export const make = (info: DeviceInfo = device) => {
  const writes: Array<Write> = [];
  const keys = new Map<number, Uint8Array>();
  const lcd = info.layout.lcd;
  const strip = new Uint8Array((lcd?.width ?? 0) * (lcd?.height ?? 0) * 4);
  const show = (write: Write) => {
    if (write.kind === 'key') keys.set(write.index, write.image.data);
    if (write.kind === 'lcd' && lcd)
      for (let row = 0; row < write.image.height; row++)
        strip.set(
          write.image.data.subarray(row * write.image.width * 4, (row + 1) * write.image.width * 4),
          (row * lcd.width + write.x) * 4,
        );
  };
  let plugged = true;
  let observer: Observer | undefined;
  let opens = 0;
  const unplugged = new DeviceError({ operation: 'write', message: 'The mock deck is unplugged.' });
  const layer = Layer.succeed(
    Driver,
    Driver.of({
      list: Effect.sync(() => (plugged ? [info] : [])),
      open: (_, watcher) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            opens++;
            observer = watcher;
          }),
          () =>
            Effect.sync(() => {
              observer = undefined;
            }),
        ).pipe(
          Effect.as<Connection>({
            info,
            key: (index, image) => record({ kind: 'key', index, image }),
            lcd: (x, image) => record({ kind: 'lcd', x, image }),
            brightness: (percent) => record({ kind: 'brightness', percent }),
            serial: Effect.succeed('MOCK0001'),
          }),
        ),
    }),
  );
  const record = (write: Write) =>
    plugged
      ? Effect.sync(() => {
          writes.push(write);
          show(write);
        })
      : Effect.fail(unplugged);
  return {
    layer,
    writes: writes as ReadonlyArray<Write>,
    /** What a key shows now: its last image, RGBA. */
    key: (index: number) => keys.get(index),
    /** What the touch strip shows now, RGBA. */
    strip: strip as Uint8Array,
    get opens() {
      return opens;
    },
    clear: Effect.sync(() => void writes.splice(0)),
    input: (input: Input) => Effect.sync(() => observer?.input(input)),
    unplug: Effect.sync(() => {
      plugged = false;
      observer?.failed(new DeviceError({ operation: 'read input', message: 'Unplugged.' }));
    }),
    plug: Effect.sync(() => {
      plugged = true;
    }),
    /** A read interrupted by a signal, as node-hid reports EINTR: the deck stays plugged in. */
    interrupt: Effect.sync(() => {
      observer?.failed(
        new DeviceError({
          operation: 'read input',
          message: 'could not read from HID device: Interrupted system call',
        }),
      );
    }),
  };
};
