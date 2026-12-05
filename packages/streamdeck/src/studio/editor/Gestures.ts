import { Schema } from 'effect';
import type { Binding, Dial, Tile } from '../../profile/Profile.ts';

/** Where an operation can sit on a key or dial: a gesture, or what it shows. */
export const Slot = Schema.Literals([
  'tap',
  'hold',
  'double',
  'release',
  'turn',
  'pushTurn',
  'press',
  'touch',
  'touchHold',
  'touchDouble',
  'swipeLeft',
  'swipeRight',
  'show',
]);
export type Slot = typeof Slot.Type;

export const Gesture = Schema.Struct({ slot: Slot, label: Schema.String });
export type Gesture = typeof Gesture.Type;

export const keyGestures: ReadonlyArray<Gesture> = [
  { slot: 'tap', label: 'Press' },
  { slot: 'double', label: 'Double press' },
  { slot: 'hold', label: 'Hold' },
  { slot: 'release', label: 'Release' },
];

export const dialGestures: ReadonlyArray<Gesture> = [
  { slot: 'turn', label: 'Turn' },
  { slot: 'pushTurn', label: 'Push-turn' },
  { slot: 'press', label: 'Press' },
  { slot: 'double', label: 'Double press' },
  { slot: 'hold', label: 'Hold' },
  { slot: 'release', label: 'Release' },
  { slot: 'touch', label: 'Touch' },
  { slot: 'touchHold', label: 'Long touch' },
  { slot: 'touchDouble', label: 'Double touch' },
  { slot: 'swipeLeft', label: 'Swipe ←' },
  { slot: 'swipeRight', label: 'Swipe →' },
];

export const shows: Gesture = { slot: 'show', label: 'Shows' };

/** The fields a slot's engine fills in: a turn's `delta`. */
export const omitted = (slot: Slot): ReadonlyArray<string> =>
  slot === 'turn' || slot === 'pushTurn' ? ['delta'] : [];

/** What sits in a slot, as a binding (what it shows too). */
export const bindingAt = (surface: Tile | Dial | undefined, slot: Slot): Binding | undefined => {
  if (surface === undefined) return undefined;
  if (slot === 'show')
    return surface.show && { action: surface.show.operation, input: surface.show.input };
  return (surface as Readonly<Record<string, Binding | undefined>>)[slot];
};

/** Each operation a surface uses, with the slots it's in. */
export const uses = (
  surface: Tile | Dial | undefined,
  kind: 'Key' | 'Dial',
): ReadonlyMap<string, ReadonlyArray<Slot>> => {
  const found = new Map<string, Array<Slot>>();
  for (const { slot } of [...(kind === 'Key' ? keyGestures : dialGestures), shows]) {
    const binding = bindingAt(surface, slot);
    if (binding !== undefined)
      found.set(binding.action, [...(found.get(binding.action) ?? []), slot]);
  }
  return found;
};
