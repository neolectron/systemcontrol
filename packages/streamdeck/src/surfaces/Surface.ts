import { Schema } from 'effect';

/**
 * A drawn surface (a key, a screen segment, a panel, a knob) as plain data:
 * the element tree the deck view rendered for it. The device rasterises it;
 * the Studio rebuilds it as DOM. Both show the one state the engine holds.
 */
export type SurfaceNode =
  | string
  | {
      readonly tag: string;
      readonly attrs: { readonly [name: string]: string };
      readonly children: ReadonlyArray<SurfaceNode>;
    };

export const SurfaceNode: Schema.Codec<SurfaceNode> = Schema.Union([
  Schema.String,
  Schema.Struct({
    tag: Schema.String,
    attrs: Schema.Record(Schema.String, Schema.String),
    children: Schema.Array(Schema.suspend((): Schema.Codec<SurfaceNode> => SurfaceNode)),
  }),
]);

const escape = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** A surface as HTML markup, as a browser would read it. */
export const html = (node: SurfaceNode): string =>
  typeof node === 'string'
    ? escape(node)
    : `<${node.tag}${Object.entries(node.attrs)
        .map(([name, value]) => ` ${name}="${escape(value)}"`)
        .join('')}>${node.children.map(html).join('')}</${node.tag}>`;

/** Whether two surfaces are the same tree. */
export const same = (a: SurfaceNode, b: SurfaceNode): boolean => {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (a.tag !== b.tag || a.children.length !== b.children.length) return false;
  const names = Object.keys(a.attrs);
  if (names.length !== Object.keys(b.attrs).length) return false;
  for (const name of names) if (a.attrs[name] !== b.attrs[name]) return false;
  return a.children.every((child, index) => same(child, b.children[index] as SurfaceNode));
};

/** A surface drawn anew, or gone (a panel closed, a page with fewer keys). */
export const SurfaceChange = Schema.Union([
  Schema.TaggedStruct('Drawn', { surface: Schema.String, node: SurfaceNode }),
  Schema.TaggedStruct('Removed', { surface: Schema.String }),
]);
export type SurfaceChange = typeof SurfaceChange.Type;

/** Marks a surface with the plugin it shows, so that plugin's scoped styles apply to it. */
export const pluginOf = (operation: string | undefined) => {
  const plugin = operation?.split('.')[0];
  return plugin === undefined || plugin === '' ? {} : { 'data-plugin': plugin };
};
