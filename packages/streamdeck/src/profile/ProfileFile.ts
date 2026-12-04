import type { PluginInfo } from '@systemcontrol/core/registry/Registry.ts';
import { Schema } from 'effect';
import { keyCount, type Layout } from '../device/Device.ts';
import { Profile } from './Profile.ts';

/**
 * A profile as a file to share: the pages, keys, dials and strip apps, the
 * deck it was made on and the plugins it uses, so an import can say what
 * won't fit. Plain JSON: plugin ids and inputs, never code or secrets.
 */
export const ProfileFile = Schema.Struct({
  kind: Schema.Literal('systemcontrol.profile'),
  deck: Schema.Struct({ model: Schema.String, keys: Schema.Int, dials: Schema.Int }),
  plugins: Schema.Array(Schema.String),
  profile: Profile,
});
export type ProfileFile = typeof ProfileFile.Type;

/** Every action, source and preset id a profile uses, once each, in order. */
export const usedIds = (profile: Profile): ReadonlyArray<string> => {
  const ids = new Set<string>();
  const visit = (value: unknown) => {
    if (typeof value !== 'object' || value === null) return;
    for (const [key, field] of Object.entries(value)) {
      if (typeof field !== 'object' || field === null) continue;
      const entry = field as {
        readonly action?: unknown;
        readonly operation?: unknown;
        readonly id?: unknown;
      };
      if (typeof entry.action === 'string') ids.add(entry.action);
      else if (typeof entry.operation === 'string') ids.add(entry.operation);
      else if ((key === 'preset' || key === 'strip') && typeof entry.id === 'string')
        ids.add(entry.id);
    }
  };
  for (const page of profile.pages) {
    for (const surface of [...Object.values(page.keys), ...Object.values(page.dials)])
      visit(surface);
    visit({ strip: page.strip });
  }
  return [...ids];
};

const pluginOf = (id: string) => id.split('.')[0] ?? id;

export const exportProfile = (profile: Profile, layout: Layout): ProfileFile => ({
  kind: 'systemcontrol.profile',
  deck: { model: layout.model, keys: keyCount(layout), dials: layout.dials },
  plugins: [...new Set(usedIds(profile).map(pluginOf))].toSorted(),
  profile,
});

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * What an imported profile does differently here, in plain words: tiles of
 * plugins or operations this machine doesn't have (they show "Unavailable"),
 * and keys or dials beyond this deck (kept, but not shown). Empty when it fits.
 */
export const review = (
  file: ProfileFile,
  here: { readonly catalogue: ReadonlyArray<PluginInfo>; readonly layout: Layout },
): ReadonlyArray<string> => {
  const known = new Set(
    here.catalogue.flatMap((plugin) => [
      ...plugin.operations.map((operation) => operation.id),
      ...plugin.presets.map((preset) => preset.id),
    ]),
  );
  const installed = new Set(here.catalogue.map((plugin) => plugin.id));
  const unknown = usedIds(file.profile).filter((id) => !known.has(id));
  const missingPlugins = [...new Set(unknown.map(pluginOf))].filter((id) => !installed.has(id));
  const missingOperations = unknown.filter((id) => installed.has(pluginOf(id)));
  const keys = keyCount(here.layout);
  const beyond = (
    count: number,
    record: (page: Profile['pages'][number]) => Readonly<Record<string, unknown>>,
  ) =>
    file.profile.pages.reduce(
      (total, page) =>
        total + Object.keys(record(page)).filter((index) => Number(index) >= count).length,
      0,
    );
  const extraKeys = beyond(keys, (page) => page.keys);
  const extraDials = beyond(here.layout.dials, (page) => page.dials);
  return [
    ...(missingPlugins.length > 0
      ? [
          `Plugins not installed here: ${missingPlugins.join(', ')}. Their tiles show “Unavailable”.`,
        ]
      : []),
    ...(missingOperations.length > 0
      ? [`Unknown to the installed plugins: ${missingOperations.join(', ')}.`]
      : []),
    ...(extraKeys > 0
      ? [
          `${plural(extraKeys, 'key')} beyond this deck’s ${keys} (made on a ${file.deck.model}): kept, not shown.`,
        ]
      : []),
    ...(extraDials > 0
      ? [`${plural(extraDials, 'dial')} beyond this deck’s ${here.layout.dials}: kept, not shown.`]
      : []),
  ];
};
