import { Face, Panel } from '@systemcontrol/core/Face.ts';
import { InvocationError, Live } from '@systemcontrol/core/Registry.ts';
import { Context, Effect, Schema, Stream } from 'effect';
import { Status } from '../device/Deck.ts';
import { Layout } from '../device/Device.ts';
import { type Knob, OpenPanel } from './DeckState.ts';
import type { TextLine } from '../ui/Text.ts';
import { Navigation, Profile } from './Profile.ts';

/** Everything the deck view needs to draw a page. */
export const Snapshot = Schema.Struct({
  profile: Profile,
  navigation: Navigation,
  layout: Layout,
  status: Status,
  panel: Schema.NullOr(OpenPanel),
});
export type Snapshot = typeof Snapshot.Type;

export const LiveFace = Live(Face);
export const LivePanel = Live(Panel);

/** A broken link to the engine, as the browser sees a dropped websocket. */
export class BackendError extends Schema.TaggedError<BackendError>()('BackendError', {
  message: Schema.String,
}) {}

/**
 * What the deck components need from the engine. The server provides it
 * from the Registry and the Store; the browser provides it over RPC. The
 * components cannot tell the difference, which is what keeps the device and
 * the web preview in step.
 */
export class DeckBackend extends Context.Service<
  DeckBackend,
  {
    readonly snapshot: Stream.Stream<Snapshot, BackendError>;
    readonly face: (
      operation: string,
      input: Schema.Json,
    ) => Stream.Stream<Live<Face>, BackendError>;
    readonly panel: (
      operation: string,
      input: Schema.Json,
    ) => Stream.Stream<Live<Panel>, BackendError>;
    /** The physical knobs, so a view turns its knobs with the hardware. */
    readonly knobs: Stream.Stream<ReadonlyArray<Knob>, BackendError>;
    /** How wide lines are when drawn with the deck's fonts: the device's renderer measures. */
    readonly textWidths: (
      lines: ReadonlyArray<TextLine>,
    ) => Effect.Effect<ReadonlyArray<number>, BackendError>;
    readonly invoke: (
      action: string,
      input: Schema.Json,
    ) => Effect.Effect<Schema.Json, InvocationError | BackendError>;
  }
>()('@systemcontrol/streamdeck/DeckBackend') {}
