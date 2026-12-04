import { Effect, Schema, Stream } from 'effect';
import { TextLine } from '../ui/Text.ts';
import { Knob } from './DeckState.ts';
import { Query } from 'effect/ui';
import { BackendError, DeckBackend, LiveFace, LivePanel, Snapshot } from './DeckBackend.ts';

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

/** The physical knobs: each view turns and presses its knobs with them. */
export class HardwareKnobs extends Query.StreamService<HardwareKnobs>()('deck/HardwareKnobs', {
  success: Schema.Array(Knob),
  error: BackendError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const backend = yield* DeckBackend;
      return () => backend.knobs;
    }),
  );
}
