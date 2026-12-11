import { Effect, Layer } from 'effect';
import type { StreamDeckModelInfo } from '@elgato-stream-deck/node';
import { DeviceError, Driver, type Connection, type DeviceInfo, type Layout } from './Device.ts';

const failure = (operation: string) => (cause: unknown) =>
  new DeviceError({ operation, message: cause instanceof Error ? cause.message : String(cause) });
const native = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: failure(operation) });

const layoutOf = (model: StreamDeckModelInfo): Layout => {
  const buttons = model.controls.filter((control) => control.type === 'button');
  const first = buttons.find((control) => 'pixelSize' in control);
  const lcd = model.controls.find((control) => control.type === 'lcd-segment');
  return {
    model: model.name,
    columns: Math.max(...buttons.map((control) => control.column)) + 1,
    rows: Math.max(...buttons.map((control) => control.row)) + 1,
    key: first && 'pixelSize' in first ? { ...first.pixelSize } : { width: 72, height: 72 },
    dials: model.controls.filter((control) => control.type === 'encoder').length,
    lcd: lcd && 'pixelSize' in lcd ? { ...lcd.pixelSize } : null,
  };
};

// Type-only imports above keep node-hid unloaded until a real device is used.
const library = native('load the HID driver', () => import('@elgato-stream-deck/node'));

export const layer = Layer.succeed(
  Driver,
  Driver.of({
    list: Effect.gen(function* () {
      const hid = yield* library;
      const nodeHid = yield* native('load node-hid', () => import('node-hid'));
      const devices = yield* native('list devices', () => nodeHid.devicesAsync());
      const found = new Map<string, DeviceInfo>();
      for (const device of devices) {
        const supported = hid.getStreamDeckDeviceInfo(device);
        if (supported)
          found.set(supported.path, {
            path: supported.path,
            vendorId: device.vendorId,
            productId: device.productId,
            layout: layoutOf(supported.modelInfo),
          });
      }
      return [...found.values()];
    }),
    open: (info, observer) =>
      Effect.gen(function* () {
        const hid = yield* library;
        const deck = yield* Effect.acquireRelease(
          native('open', () => hid.openStreamDeck(info.path, { resetToLogoOnClose: false })),
          (opened) =>
            native('close', () => opened.close()).pipe(
              Effect.ignore,
              Effect.ensuring(Effect.sync(() => opened.removeAllListeners())),
            ),
        );
        deck.on('error', (cause) => observer.failed(failure('read input')(cause)));
        deck.on('down', (control) =>
          observer.input(
            control.type === 'button'
              ? { _tag: 'KeyDown', key: control.index }
              : { _tag: 'DialDown', dial: control.index },
          ),
        );
        deck.on('up', (control) =>
          observer.input(
            control.type === 'button'
              ? { _tag: 'KeyUp', key: control.index }
              : { _tag: 'DialUp', dial: control.index },
          ),
        );
        deck.on('rotate', (control, delta) =>
          observer.input({ _tag: 'DialRotate', dial: control.index, delta }),
        );
        deck.on('lcdShortPress', (_, position) =>
          observer.input({ _tag: 'TouchTap', position: { ...position }, hold: false }),
        );
        deck.on('lcdLongPress', (_, position) =>
          observer.input({ _tag: 'TouchTap', position: { ...position }, hold: true }),
        );
        deck.on('lcdSwipe', (_, from, to) =>
          observer.input({ _tag: 'TouchSwipe', from: { ...from }, to: { ...to } }),
        );
        const lcd = deck.modelInfo.controls.find((control) => control.type === 'lcd-segment');
        return {
          info: { ...info, layout: layoutOf(deck.modelInfo) },
          key: (index, image) =>
            native('draw a key', () => deck.fillKeyBuffer(index, image.data, { format: 'rgba' })),
          lcd: (x, image) =>
            lcd
              ? native('draw the touch strip', () =>
                  deck.fillLcdRegion(lcd.id, x, 0, image.data, {
                    format: 'rgba',
                    width: image.width,
                    height: image.height,
                  }),
                )
              : Effect.void,
          brightness: (percent) => native('set brightness', () => deck.setBrightness(percent)),
          serial: native('read the serial number', () => deck.getSerialNumber()),
        } satisfies Connection;
      }),
  }),
);
