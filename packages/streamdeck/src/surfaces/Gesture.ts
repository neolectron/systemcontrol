import { Schema } from 'effect';
import { Binding, type Tile } from '../profile/Profile.ts';

/** Long enough that a firm tap is not a hold; short enough not to feel stuck. */
export const holdAfter = '500 millis';
/** How long a release waits for a second press before running the tap. */
export const doubleWithin = '250 millis';

/**
 * Where a press is, for anything that can be pressed: a key, a dial's knob,
 * a segment of the touch screen. Pure, so each component runs the same rules
 * and a Story can check them.
 */
export const Phase = Schema.Union([
  Schema.TaggedStruct('Idle', {}),
  Schema.TaggedStruct('Down', { fired: Schema.Boolean }),
  Schema.TaggedStruct('Held', {}),
  Schema.TaggedStruct('AwaitingSecond', {}),
  Schema.TaggedStruct('DownAgain', {}),
]);
export type Phase = typeof Phase.Type;

export const idle: Phase = { _tag: 'Idle' };

/** What each way of pressing runs: a key's own gestures, which dials map theirs onto. */
export type Gestures = Pick<Tile, 'tap' | 'hold' | 'double' | 'release'>;

/** A gesture's next phase, and the bindings it runs now. */
export const Step = Schema.Struct({ phase: Phase, run: Schema.Array(Binding) });
export type Step = typeof Step.Type;

const step = (phase: Phase, ...run: ReadonlyArray<Binding | undefined>): Step => ({
  phase,
  run: run.filter((binding) => binding !== undefined),
});

/**
 * A press starts. With `eager`, a surface that can only be tapped runs the
 * tap at once; a touch screen is not eager, since the press may be a swipe.
 */
export const pressed = (phase: Phase, gestures: Gestures, eager: boolean): Step => {
  if (phase._tag === 'AwaitingSecond') return step({ _tag: 'DownAgain' });
  const immediate = eager && !gestures.hold && !gestures.double;
  return step({ _tag: 'Down', fired: immediate }, immediate ? gestures.tap : undefined);
};

export const released = (phase: Phase, gestures: Gestures): Step => {
  switch (phase._tag) {
    case 'Idle':
    case 'AwaitingSecond':
      return step(phase);
    case 'Down':
      if (phase.fired) return step(idle, gestures.release);
      return gestures.double
        ? step({ _tag: 'AwaitingSecond' }, gestures.release)
        : step(idle, gestures.tap, gestures.release);
    case 'DownAgain':
      return step(idle, gestures.double, gestures.release);
    case 'Held':
      return step(idle, gestures.release);
  }
};

/** The press ended without a release: the pointer left, or the device was unplugged. */
export const cancelled = (phase: Phase, gestures: Gestures): Step =>
  phase._tag === 'Idle' || phase._tag === 'AwaitingSecond'
    ? step(phase)
    : step(idle, gestures.release);

export const heldLong = (phase: Phase, gestures: Gestures): Step =>
  phase._tag === 'Down' && !phase.fired ? step({ _tag: 'Held' }, gestures.hold) : step(phase);

export const secondMissed = (phase: Phase, gestures: Gestures): Step =>
  phase._tag === 'AwaitingSecond' ? step(idle, gestures.tap) : step(phase);

/** The knob turned while held: the press no longer counts as a tap, hold or double press. */
export const heldPushed = (phase: Phase): Phase =>
  phase._tag === 'Down' || phase._tag === 'DownAgain' ? { _tag: 'Held' } : phase;

/** Whether a hold timer should run now. */
export const awaitsHold = (phase: Phase, gestures: Gestures) =>
  phase._tag === 'Down' && !phase.fired && gestures.hold !== undefined;

export const isDown = (phase: Phase) =>
  phase._tag === 'Down' || phase._tag === 'DownAgain' || phase._tag === 'Held';
