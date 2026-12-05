import type { Resolved } from '@systemcontrol/core/contract/Preset.ts';
import type { Dial, Tile } from './Profile.ts';

/** The source an unconfigured preset shows: its title, and "Set up". */
export const setup = 'deck.setup';

/**
 * A surface with its preset resolved: the preset's bindings under the ones
 * set on the surface, or, while its config is incomplete, only a "Set up"
 * face (with the surface's own label and icon) that runs nothing.
 */
export const withPreset = <A extends Tile | Dial>(surface: A, resolved: Resolved): A => {
  const { preset: _, ...own } = surface;
  if (resolved._tag === 'Ready') return { ...resolved.tile, ...own } as A;
  const title = own.label ?? resolved.title;
  const icon = own.icon ?? resolved.icon;
  const waiting: Tile & Dial = {
    ...(own.label === undefined ? {} : { label: own.label }),
    ...(own.icon === undefined ? {} : { icon: own.icon }),
    ...(own.color === undefined ? {} : { color: own.color }),
    ...(own.background === undefined ? {} : { background: own.background }),
    show: {
      operation: setup,
      input: { title, ...(icon === undefined ? {} : { icon }), message: resolved.message },
    },
  };
  return waiting as A;
};

/**
 * The dials a strip preset fills, by index, under the page's own dials. While
 * its config is incomplete the first dial asks to be set up and the rest stay
 * empty, so the strip is clearly the app's but runs nothing.
 */
export const stripDials = (
  resolved: Resolved,
  own: Readonly<Record<string, Dial>>,
): Readonly<Record<string, Dial>> => {
  const filled: Record<string, Dial> =
    resolved._tag === 'Ready'
      ? Object.fromEntries((resolved.strip ?? []).map((dial, index) => [String(index), dial]))
      : { '0': withPreset<Dial>({}, resolved) };
  return { ...filled, ...own };
};
