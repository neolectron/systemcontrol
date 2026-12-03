import { Effect, Schema } from 'effect';
import { Query } from 'effect/ui';
import { BackendError, DeckBackend, LiveFace, Snapshot } from './DeckBackend.ts';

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
