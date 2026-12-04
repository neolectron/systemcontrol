import { icons } from 'lucide';
import { exists } from '../../surfaces/Icon.ts';
import { matches } from './Catalogue.ts';

/** `ArrowDown01` → `arrow-down-0-1`, the name `Icon.icon` takes. */
export const kebab = (pascal: string): string =>
  pascal
    .replace(/([a-z])([A-Z0-9])/g, '$1-$2')
    .replace(/([0-9])([A-Za-z0-9])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();

/**
 * Every icon of the shared set once, by the name the deck understands.
 * Lucide keeps old names as aliases of the same drawing; the shortest wins.
 */
export const iconNames: ReadonlyArray<string> = (() => {
  const byDrawing = new Map<unknown, string>();
  for (const [pascal, drawing] of Object.entries(icons)) {
    const name = kebab(pascal);
    if (!exists(name)) continue;
    const current = byDrawing.get(drawing);
    if (current === undefined || name.length < current.length) byDrawing.set(drawing, name);
  }
  return [...byDrawing.values()].toSorted();
})();

/** Icons whose name matches every word of `query`, exact matches first. */
export const searchIcons = (query: string, limit: number): ReadonlyArray<string> => {
  const wanted = query.trim().toLowerCase().replace(/\s+/g, '-');
  const found = iconNames.filter((name) =>
    matches(query.replace(/-/g, ' '), name.replace(/-/g, ' ')),
  );
  const ranked = found.toSorted(
    (a, b) =>
      Number(b === wanted) - Number(a === wanted) ||
      Number(b.startsWith(wanted)) - Number(a.startsWith(wanted)),
  );
  return ranked.slice(0, limit);
};
