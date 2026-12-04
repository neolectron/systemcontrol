import { Schema } from 'effect';

export const Status = Schema.Literals(['Playing', 'Paused', 'Stopped']);
/** Pure playback clock, shared by MPRIS bindings and browser presentation. */
export const Sample = Schema.Struct({
  status: Status,
  positionMicros: Schema.NullOr(Schema.Number),
  sampledAt: Schema.Number,
  rate: Schema.Number,
  durationMicros: Schema.NullOr(Schema.Number),
});
export type Sample = typeof Sample.Type;
export const positionAt = (state: Sample, now: number) => {
  if (state.positionMicros === null) return null;
  const value =
    state.positionMicros +
    (state.status === 'Playing' ? Math.max(0, now - state.sampledAt) * 1000 * state.rate : 0);
  return Math.max(0, state.durationMicros === null ? value : Math.min(value, state.durationMicros));
};
