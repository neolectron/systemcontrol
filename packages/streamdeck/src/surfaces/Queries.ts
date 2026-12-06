import { Effect, Schema, Stream } from 'effect';
import { TextLine } from './Text.ts';
import { Show } from '../profile/Profile.ts';
import { VarFaces, varFaces } from './Styled.ts';
import { Query } from 'effect/ui';
import {
  BackendError,
  DeckBackend,
  LiveFace,
  LivePanel,
  LiveScreen,
  Snapshot,
} from './DeckBackend.ts';

/** The profile, the current page, the device layout and its connection. */
export class DeckSnapshot extends Query.StreamService<DeckSnapshot>()('deck/Snapshot', {
  success: Snapshot,
  error: BackendError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return () => backend.snapshot;
    }),
  );
}

/** How an operation looks right now. Keys showing the same thing share one entry. */
export class TileFace extends Query.StreamService<TileFace>()('deck/TileFace', {
  args: { operation: Schema.String, input: Schema.Json },
  success: LiveFace,
  error: BackendError,
  idleTimeToLive: '10 seconds',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return ({ operation, input }) => backend.face(operation, input);
    }),
  );
}

/** The faces of a key's or dial's named sources, for the `{variables}` of its texts. */
export class SurfaceVars extends Query.StreamService<SurfaceVars>()('deck/SurfaceVars', {
  args: { vars: Schema.Record(Schema.String, Show) },
  success: VarFaces,
  error: BackendError,
  idleTimeToLive: '10 seconds',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return ({ vars }) => varFaces(vars, backend.face);
    }),
  );
}

/** An operation's detailed view, for a panel open on the touch screen. */
export class PanelView extends Query.StreamService<PanelView>()('deck/PanelView', {
  args: { operation: Schema.String, input: Schema.Json },
  success: LivePanel,
  error: BackendError,
  idleTimeToLive: '10 seconds',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return ({ operation, input }) => backend.panel(operation, input);
    }),
  );
}

/** How a strip app lays the touch screen out right now. */
export class StripScreen extends Query.StreamService<StripScreen>()('deck/StripScreen', {
  args: { operation: Schema.String, input: Schema.Json },
  success: LiveScreen,
  error: BackendError,
  idleTimeToLive: '10 seconds',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return ({ operation, input }) => backend.screen(operation, input);
    }),
  );
}

/**
 * How wide lines of a key or a screen are, measured by the device's renderer
 * with its fonts, so the device and the browser agree on what fits.
 */
export class TextWidths extends Query.StreamService<TextWidths>()('deck/TextWidths', {
  args: { lines: Schema.Array(TextLine) },
  success: Schema.Array(Schema.Number),
  error: BackendError,
  idleTimeToLive: '1 minute',
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return ({ lines }) => Stream.fromEffect(backend.textWidths(lines));
    }),
  );
}
