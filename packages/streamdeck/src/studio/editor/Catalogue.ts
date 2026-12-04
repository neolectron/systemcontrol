import { Operation, PluginInfo, PresetInfo } from '@systemcontrol/core/registry/Registry.ts';
import { Schema } from 'effect';

/** Lookups and search over the Registry catalogue, as the Studio shows it. */

export type Catalogue = ReadonlyArray<PluginInfo>;

export const operations = (catalogue: Catalogue): ReadonlyArray<Operation> =>
  catalogue.flatMap((plugin) => plugin.operations);

export const findOperation = (catalogue: Catalogue, id: string): Operation | undefined =>
  operations(catalogue).find((operation) => operation.id === id);

export const findPreset = (catalogue: Catalogue, id: string): PresetInfo | undefined =>
  catalogue.flatMap((plugin) => plugin.presets).find((preset) => preset.id === id);

export const findPlugin = (catalogue: Catalogue, id: string): PluginInfo | undefined =>
  catalogue.find((plugin) => plugin.id === id);

/** The title an operation goes by, or its id when the catalogue doesn't know it. */
export const titleOf = (catalogue: Catalogue, id: string): string =>
  findOperation(catalogue, id)?.title ?? id;

const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Every word of the query appears somewhere in `haystack`. */
export const matches = (query: string, ...haystack: ReadonlyArray<string | undefined>): boolean => {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const text = fold(haystack.filter((part) => part !== undefined).join(' '));
  return words.every((word) => text.includes(word));
};

/** A plugin a search found, with the presets and operations that matched. */
export const PluginMatch = Schema.Struct({
  plugin: PluginInfo,
  presets: Schema.Array(PresetInfo),
  actions: Schema.Array(Operation),
  sources: Schema.Array(Operation),
});
export type PluginMatch = typeof PluginMatch.Type;

/**
 * The plugins and operations a search shows. A plugin whose own title or
 * description matches shows all of its operations; otherwise only the
 * operations that match, and the plugin disappears when none do.
 */
export const searchPlugins = (catalogue: Catalogue, query: string): ReadonlyArray<PluginMatch> =>
  catalogue.flatMap((plugin) => {
    const whole =
      query.trim() === '' || matches(query, plugin.title, plugin.description, plugin.id);
    const found = (item: { title: string; description: string; id: string }) =>
      whole || matches(query, item.title, item.description, item.id, plugin.title);
    const kept = plugin.operations.filter(found);
    const presets = plugin.presets.filter(found);
    return kept.length === 0 && presets.length === 0
      ? []
      : [
          {
            plugin,
            presets,
            actions: kept.filter((operation) => operation.kind === 'action'),
            sources: kept.filter((operation) => operation.kind === 'source'),
          },
        ];
  });

/** What a picker offers: actions to run, or (for "Shows") actions and sources whose face a key can show. */
export type PickerKind = 'action' | 'face';

export const pickable = (catalogue: Catalogue, kind: PickerKind): ReadonlyArray<Operation> =>
  operations(catalogue).filter((operation) => kind === 'face' || operation.kind === 'action');

/** The operations a picker lists for `query`, matched on their own and their plugin's titles. */
export const searchOperations = (
  catalogue: Catalogue,
  kind: PickerKind,
  query: string,
): ReadonlyArray<Operation> =>
  pickable(catalogue, kind).filter((operation) =>
    matches(
      query,
      operation.title,
      operation.description,
      operation.id,
      findPlugin(catalogue, operation.plugin)?.title,
    ),
  );

/**
 * A plugin's hue, from its id: stable across searches and reloads, so each
 * plugin keeps its colour in the library.
 */
export const hueOf = (id: string): number => {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) % 360;
};
