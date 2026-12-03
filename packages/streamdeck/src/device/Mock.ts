import { Effect, Layer } from 'effect';
import {
  DeviceError,
  Driver,
  plusXl,
  type Connection,
  type DeviceInfo,
  type Input,
  type Observer,
  type Rgb,
} from './Device.ts';

export type Write =
  | { readonly kind: 'key'; readonly index: number; readonly image: Rgb }
  | { readonly kind: 'lcd'; readonly x: number; readonly image: Rgb }
  | { readonly kind: 'brightness'; readonly percent: number };

export const device: DeviceInfo = {
  path: 'mock://plus-xl',
  vendorId: 0x0fd9,
  productId: 0x00c6,
  layout: { ...plusXl, model: 'Mock Stream Deck + XL' },
};

/**
 * An in-memory deck for tests and `--mock`: records every write and lets a
 * test press keys, turn dials, and unplug or plug the device back in.
 */
export const make = (info: DeviceInfo = device) => {
  const writes: Array<Write> = [];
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
    plugged ? Effect.sync(() => void writes.push(write)) : Effect.fail(unplugged);
  return {
    layer,
    writes: writes as ReadonlyArray<Write>,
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
  };
};
