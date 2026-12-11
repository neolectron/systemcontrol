import { Context, Schema, type Effect, type Scope } from 'effect';

export const Size = Schema.Struct({ width: Schema.Int, height: Schema.Int });
export type Size = typeof Size.Type;
export const Point = Schema.Struct({ x: Schema.Number, y: Schema.Number });
export type Point = typeof Point.Type;

/** A Stream Deck's controls, read from the device (or assumed while it is unplugged). */
export const Layout = Schema.Struct({
  model: Schema.String,
  columns: Schema.Int,
  rows: Schema.Int,
  key: Size,
  dials: Schema.Int,
  /** The touch strip above the dials, if any. */
  lcd: Schema.NullOr(Size),
});
export type Layout = typeof Layout.Type;

export const keyCount = (layout: Layout) => layout.columns * layout.rows;

/** A deck found on USB, with the layout its product id means. */
export const DeviceInfo = Schema.Struct({
  path: Schema.String,
  vendorId: Schema.Int,
  productId: Schema.Int,
  layout: Layout,
});
export type DeviceInfo = typeof DeviceInfo.Type;

/** The Stream Deck + XL this setup is built around; assumed until a device is found. */
export const plusXl: Layout = {
  model: 'Stream Deck + XL',
  columns: 9,
  rows: 4,
  key: { width: 112, height: 112 },
  dials: 6,
  lcd: { width: 1200, height: 100 },
};

/** Hardware input. The web preview produces the same events. */
export const Input = Schema.Union([
  Schema.TaggedStruct('KeyDown', { key: Schema.Int }),
  Schema.TaggedStruct('KeyUp', { key: Schema.Int }),
  Schema.TaggedStruct('DialDown', { dial: Schema.Int }),
  Schema.TaggedStruct('DialUp', { dial: Schema.Int }),
  Schema.TaggedStruct('DialRotate', { dial: Schema.Int, delta: Schema.Int }),
  Schema.TaggedStruct('TouchTap', { position: Point, hold: Schema.Boolean }),
  Schema.TaggedStruct('TouchSwipe', { from: Point, to: Point }),
]);
export type Input = typeof Input.Type;

/** Packed RGBA pixels, row by row: what the renderer draws and the HID writer takes. */
export const Rgba = Schema.Struct({
  width: Schema.Int,
  height: Schema.Int,
  data: Schema.Uint8Array,
});
export type Rgba = typeof Rgba.Type;

export class DeviceError extends Schema.TaggedError<DeviceError>()('DeviceError', {
  operation: Schema.String,
  message: Schema.String,
}) {}

/** An open device. Writes fail with DeviceError once it is gone. */
export interface Connection {
  readonly info: DeviceInfo;
  readonly key: (index: number, image: Rgba) => Effect.Effect<void, DeviceError>;
  readonly lcd: (x: number, image: Rgba) => Effect.Effect<void, DeviceError>;
  readonly brightness: (percent: number) => Effect.Effect<void, DeviceError>;
  readonly serial: Effect.Effect<string, DeviceError>;
}

export interface Observer {
  readonly input: (input: Input) => void;
  readonly failed: (error: DeviceError) => void;
}

/** The USB boundary: HID in production, an in-memory deck in tests and demos. */
export class Driver extends Context.Service<
  Driver,
  {
    readonly list: Effect.Effect<ReadonlyArray<DeviceInfo>, DeviceError>;
    readonly open: (
      info: DeviceInfo,
      observer: Observer,
    ) => Effect.Effect<Connection, DeviceError, Scope.Scope>;
  }
>()('@systemcontrol/streamdeck/Driver') {}
