import { opensPage } from '../../profile/Profile.ts';
import { Schema } from 'effect';
import type { Operation } from '@systemcontrol/core/registry/Registry.ts';
import { formFields } from './Forms.ts';
import type { Binding, Dial, Page, PresetRef, Profile, Tile } from '../../profile/Profile.ts';

/**
 * Pure edits of a draft profile, as the Studio's editor makes them. Every
 * function returns a new profile and leaves its argument untouched, so the
 * editor keeps a plain value it can compare with the saved one.
 */

export const Gesture = Schema.Literals(['tap', 'hold', 'double']);
export type Gesture = typeof Gesture.Type;

export const DialGesture = Schema.Literals(['turn', 'press']);
export type DialGesture = typeof DialGesture.Type;

export const openPage = 'deck.open-page';
export const back = 'deck.back';

/** Structural equality of JSON-like values, ignoring key order. */
export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, i) => same(value, b[i]))
    );
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = Object.entries(b).filter(([, value]) => value !== undefined);
  return (
    left.length === right.length &&
    left.every(([key, value]) => same(value, (b as Record<string, unknown>)[key]))
  );
};

export const findPage = (profile: Profile, id: string): Page | undefined =>
  profile.pages.find((page) => page.id === id);

const updatePage = (profile: Profile, id: string, f: (page: Page) => Page): Profile => ({
  ...profile,
  pages: profile.pages.map((page) => (page.id === id ? f(page) : page)),
});

const withEntry = <A>(record: Readonly<Record<string, A>>, index: number, value: A | undefined) => {
  const { [String(index)]: _, ...rest } = record;
  return value === undefined ? rest : { ...rest, [String(index)]: value };
};

/** A tile with nothing on it is no tile: the key shows as empty. */
export const meaningful = <A extends object>(value: A | undefined): A | undefined =>
  value !== undefined && Object.values(value).some((field) => field !== undefined)
    ? value
    : undefined;

/** Puts `tile` on a key of a page; `undefined` (or an empty tile) clears it. */
export const setKey = (
  profile: Profile,
  page: string,
  index: number,
  tile: Tile | undefined,
): Profile =>
  updatePage(profile, page, (current) => ({
    ...current,
    keys: withEntry(current.keys, index, meaningful(tile)),
  }));

/** Puts `dial` on a dial of a page; `undefined` (or an empty dial) clears it. */
export const setDial = (
  profile: Profile,
  page: string,
  index: number,
  dial: Dial | undefined,
): Profile =>
  updatePage(profile, page, (current) => ({
    ...current,
    dials: withEntry(current.dials, index, meaningful(dial)),
  }));

/** Exchanges two keys of a page; moving onto an empty key is a swap with nothing. */
export const swapKeys = (profile: Profile, page: string, from: number, to: number): Profile =>
  from === to
    ? profile
    : updatePage(profile, page, (current) => {
        const moving = current.keys[String(from)];
        const target = current.keys[String(to)];
        return { ...current, keys: withEntry(withEntry(current.keys, from, target), to, moving) };
      });

/** Sets or clears one field of a tile or dial, dropping fields left `undefined`. */
export const assign = <A extends object, K extends keyof A>(
  value: A | undefined,
  key: K,
  next: A[K] | undefined,
): A => {
  const { [key]: _, ...rest } = (value ?? {}) as A;
  return (next === undefined || next === '' ? rest : { ...rest, [key]: next }) as A;
};

/** The first empty key of a page, preferring `preferred` when it is empty. */
export const firstEmptyKey = (
  page: Page,
  keyCount: number,
  preferred?: number,
): number | undefined => {
  if (preferred !== undefined && preferred < keyCount && page.keys[String(preferred)] === undefined)
    return preferred;
  for (let index = 0; index < keyCount; index++)
    if (page.keys[String(index)] === undefined) return index;
  return undefined;
};

export const firstEmptyDial = (page: Page, dialCount: number): number | undefined => {
  for (let index = 0; index < dialCount; index++)
    if (page.dials[String(index)] === undefined) return index;
  return undefined;
};

const slug = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'page';

/** A page id derived from its name, unique in the profile. */
export const pageId = (profile: Profile, name: string): string => {
  const base = slug(name);
  let id = base;
  for (let n = 2; findPage(profile, id) !== undefined; n++) id = `${base}-${n}`;
  return id;
};

/** Adds an empty page and returns its id. */
export const addPage = (
  profile: Profile,
  name: string,
): { readonly profile: Profile; readonly id: string } => {
  const id = pageId(profile, name);
  return {
    profile: { ...profile, pages: [...profile.pages, { id, name, keys: {}, dials: {} }] },
    id,
  };
};

export const folderKey = (page: Page): Tile => ({
  label: page.name,
  icon: 'folder',
  tap: { action: openPage, input: { page: page.id } },
});

export const backKey: Tile = {
  label: 'Back',
  icon: 'arrow-left',
  tap: { action: back, input: {} },
};

/**
 * A folder: a new page whose first key goes back, opened by a folder key
 * placed at `index` of `parent`.
 */
export const addFolder = (
  profile: Profile,
  parent: string,
  index: number,
  name: string,
): { readonly profile: Profile; readonly id: string } => {
  const added = addPage(profile, name);
  const page = { ...(findPage(added.profile, added.id) as Page), keys: { '0': backKey } };
  const withPage = updatePage(added.profile, added.id, () => page);
  return { profile: setKey(withPage, parent, index, folderKey(page)), id: added.id };
};

/** Renames a page, and the folder keys that open it under its old name. */
export const renamePage = (profile: Profile, id: string, name: string): Profile => {
  const old = findPage(profile, id)?.name;
  const renamed = updatePage(profile, id, (page) => ({ ...page, name }));
  return {
    ...renamed,
    pages: renamed.pages.map((page) => ({
      ...page,
      keys: Object.fromEntries(
        Object.entries(page.keys).map(([index, tile]) => [
          index,
          tile.label === old && opensPage(tile, id) ? { ...tile, label: name } : tile,
        ]),
      ),
    })),
  };
};

const opens = (binding: Binding | undefined, id: string) =>
  binding?.action === openPage &&
  typeof binding.input === 'object' &&
  binding.input !== null &&
  !Array.isArray(binding.input) &&
  (binding.input as Record<string, unknown>)['page'] === id;

/** Whether some key of the profile opens page `id`. */
export const isOpened = (profile: Profile, id: string): boolean =>
  profile.pages.some((page) =>
    Object.values(page.keys).some(
      (tile) => opens(tile.tap, id) || opens(tile.hold, id) || opens(tile.double, id),
    ),
  );

/** The page whose key opens page `id`, if one does. */
const parentOf = (profile: Profile, id: string): Page | undefined =>
  profile.pages.find(
    (page) =>
      page.id !== id &&
      Object.values(page.keys).some(
        (tile) => opens(tile.tap, id) || opens(tile.hold, id) || opens(tile.double, id),
      ),
  );

/**
 * Where page `id` sits: the pages from a top page down to it, each opening
 * the next, such as Home › Lights › Desk.
 */
export const trail = (profile: Profile, id: string): ReadonlyArray<Page> => {
  const pages: Array<Page> = [];
  let current = findPage(profile, id);
  while (current !== undefined && !pages.some((page) => page.id === current?.id)) {
    pages.unshift(current);
    current = current.id === profile.home ? undefined : parentOf(profile, current.id);
  }
  return pages;
};

/**
 * Removes a page (never the home page), and every gesture that opened it;
 * a key left with nothing to do is cleared.
 */
export const removePage = (profile: Profile, id: string): Profile => {
  if (id === profile.home) return profile;
  const unlink = (tile: Tile): Tile | undefined => {
    const gestures = (['tap', 'hold', 'double'] as const).filter((gesture) =>
      opens(tile[gesture], id),
    );
    if (gestures.length === 0) return tile;
    const left = gestures.reduce<Tile>(
      (current, gesture) => assign(current, gesture, undefined),
      tile,
    );
    return left.tap || left.hold || left.double ? left : undefined;
  };
  return {
    ...profile,
    pages: profile.pages
      .filter((page) => page.id !== id)
      .map((page) => ({
        ...page,
        keys: Object.fromEntries(
          Object.entries(page.keys).flatMap(([index, tile]) => {
            const kept = unlink(tile);
            return kept === undefined ? [] : [[index, kept]];
          }),
        ),
      })),
  };
};

/** The name of the page a binding opens, for labels and breadcrumbs. */
export const pageName = (profile: Profile, id: string): string => findPage(profile, id)?.name ?? id;

/**
 * The gesture an operation dropped on a surface binds: a source is shown; an
 * action is a key's tap, a dial's turn when it takes a `delta`, else its press.
 */
export const slotFor = (operation: Operation, surface: 'Key' | 'Dial') =>
  operation.kind === 'source'
    ? ('show' as const)
    : surface === 'Key'
      ? ('tap' as const)
      : formFields(operation.input).some((field) => field.name === 'delta')
        ? ('turn' as const)
        : ('press' as const);

/** A surface with `operation` (and its `input`) bound where `slotFor` says. */
export const place = <A extends Tile | Dial>(
  surface: A | undefined,
  operation: Operation,
  input: Schema.Json,
  kind: 'Key' | 'Dial',
): A => {
  const slot = slotFor(operation, kind);
  return slot === 'show'
    ? assign(surface, 'show' as keyof A, { operation: operation.id, input } as A[keyof A])
    : assign(surface, slot as keyof A, { action: operation.id, input } as A[keyof A]);
};

/** A page with its strip app set, or removed. */
export const setStrip = (
  profile: Profile,
  page: string,
  strip: PresetRef | undefined,
): Profile => ({
  ...profile,
  pages: profile.pages.map((each) => {
    if (each.id !== page) return each;
    const { strip: _, ...rest } = each;
    return strip === undefined ? rest : { ...rest, strip };
  }),
});
