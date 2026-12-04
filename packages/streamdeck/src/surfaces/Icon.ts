import { icons, type IconNode } from 'lucide';
import type { Html } from 'effect/ui/html';

const pascal = (name: string) =>
  name.replace(/(^|-)([a-z0-9])/g, (_, __: string, letter: string) => letter.toUpperCase());

/** Whether the shared icon set has `name` (a lucide name such as `volume-2`). */
export const exists = (name: string) => pascal(name) in icons;

/**
 * A lucide icon as `h` builders, so the deck and the browser draw it the same
 * way. Unknown names draw a neutral dot rather than nothing.
 */
export const icon = <M>(h: Html.H<M>, name: string, size: number, color = 'currentColor') => {
  const set: Readonly<Record<string, IconNode>> = icons;
  const nodes = set[pascal(name)] ?? icons.CircleDot;
  return h.svg
    .attrs({
      width: String(size),
      height: String(size),
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: color,
      'stroke-width': '1.75',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    })
    .children(
      ...nodes.map(([tag, attrs]) =>
        h
          .el(tag)
          .attrs(
            Object.fromEntries(
              Object.entries(attrs).map(([attribute, value]) => [attribute, String(value)]),
            ),
          ),
      ),
    );
};
