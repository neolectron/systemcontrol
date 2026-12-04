import * as Json from '@systemcontrol/core/Json.ts';
import { Store } from '@systemcontrol/core/Store.ts';
import { Effect, FileSystem, Layer, Option, Schema } from 'effect';
import type { Binding, Page, Profile, Tile } from './Profile.ts';

/**
 * The one-time import of the Stream Deck Studio profile (v2) that came before
 * systemcontrol, so an upgrade keeps every key, folder and counter.
 */

const Entry = Schema.Struct({
  id: Schema.String,
  binding: Schema.Struct({
    label: Schema.String,
    action: Schema.String,
    parameters: Schema.Record(Schema.String, Schema.Unknown),
  }),
});
type Entry = typeof Entry.Type;
const Items = Schema.Array(Schema.NullOr(Entry));
const V2 = Schema.Struct({
  version: Schema.Literal(2),
  zones: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      keys: Schema.Array(Schema.Int),
      items: Items,
      pinned: Schema.Record(Schema.String, Entry),
    }),
  ),
  folders: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, items: Items })),
});
type V2 = typeof V2.Type;
const Counts = Schema.Record(
  Schema.String,
  Schema.Struct({ start: Schema.Int, count: Schema.Int }),
);

const bind = (action: string, input: Schema.Json = {}): Binding => ({ action, input });
const open = (applications: ReadonlyArray<string>, windows: ReadonlyArray<string>) =>
  bind('desktop.open-app', { applications: [...applications], windows: [...windows] });
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** The old Studio's French defaults, in English; anything else is kept as written. */
const translations: Readonly<Record<string, string>> = {
  'Zone principale': 'Main',
  Raccourcis: 'Shortcuts',
  Outils: 'Tools',
  Retour: 'Back',
  Compteur: 'Counter',
  'Sombre / clair': 'Light / dark',
  'Média précédent': 'Previous',
  'Média lecture / pause': 'Play / pause',
  'Média suivant': 'Next',
  'Piste précédente': 'Previous track',
  'Lecture / pause': 'Play / pause',
  'Piste suivante': 'Next track',
  'Partager l’écran': 'Share screen',
  "Partager l'écran": 'Share screen',
  'Parler au dot': 'Talk to Dot',
  'Ouvrir Discord': 'Discord',
  'Hello depuis Effect': 'Hello from Effect',
  'argument avec espaces': 'argument with spaces',
  '$(pas un shell)': '$(not a shell)',
};
export const english = (phrase: string): string => {
  const numbered = /^(.+) (\d+)$/.exec(phrase);
  return (
    translations[phrase] ?? (numbered ? `${english(numbered[1] ?? '')} ${numbered[2]}` : phrase)
  );
};

/** The old plugin commands, as new actions. Unknown commands are dropped rather than guessed. */
const commands: Record<string, (input: Record<string, unknown>) => Omit<Tile, 'label'>> = {
  'appearance/toggle': () => ({ tap: bind('appearance.toggle-theme') }),
  'appearance/dark': () => ({ tap: bind('appearance.set-theme', { mode: 'dark' }) }),
  'appearance/light': () => ({ tap: bind('appearance.set-theme', { mode: 'light' }) }),
  'media/previous': () => ({ tap: bind('media.previous') }),
  'media/play-pause': () => ({ tap: bind('media.play-pause') }),
  'media/next': () => ({ tap: bind('media.next') }),
  'media/stop': () => ({ tap: bind('media.stop') }),
  'spotify/previous': () => ({ tap: bind('media.previous', { player: 'spotify' }) }),
  'spotify/play-pause': () => ({ tap: bind('media.play-pause', { player: 'spotify' }) }),
  'spotify/next': () => ({ tap: bind('media.next', { player: 'spotify' }) }),
  'spotify/launch': () => ({
    tap: open(['spotifast.desktop', 'spotify.desktop'], ['spotifast', 'spotify']),
  }),
  'spotify/launch-spotifast': () => ({ tap: open(['spotifast.desktop'], ['spotifast']) }),
  'discord/launch': () => ({ tap: open(['discord.desktop'], ['discord']) }),
  'discord/mute': () => ({ tap: bind('discord.toggle-mute') }),
  'discord/deafen': () => ({ tap: bind('discord.toggle-deafen') }),
  'discord/share-screen': () => ({ tap: bind('discord.share-screen') }),
  'obs/launch': () => ({
    tap: open(['com.obsproject.Studio.desktop', 'obs.desktop'], ['obs', 'com.obsproject.Studio']),
  }),
  'obs/record': () => ({ tap: bind('obs.toggle-record') }),
  'obs/stream': () => ({ tap: bind('obs.toggle-stream') }),
  'openai-apps/chatgpt': () => ({ tap: open(['chatgpt.desktop'], ['chatgpt', 'chatgpt-desktop']) }),
  'openai-apps/codex': () => ({
    tap: open(['codex-desktop.desktop', 'codex.desktop'], ['codex-desktop', 'codex']),
  }),
  'openai-apps/talk': () => ({
    hold: bind('openai.dot-talk-start'),
    release: bind('openai.dot-talk-stop'),
  }),
  'openai-apps/dot-call': () => ({ tap: bind('openai.dot-toggle-call') }),
};

const tile = (entry: Entry, pages: (zone: string) => Option.Option<string>): Tile | undefined => {
  const { label, action, parameters } = entry.binding;
  const keep = (rest: Omit<Tile, 'label'>): Tile => ({ label: english(label), ...rest });
  switch (action) {
    case 'plugin': {
      const command = commands[`${text(parameters['plugin'])}/${text(parameters['command'])}`];
      return command && keep(command(parameters));
    }
    case 'launch-app':
      return keep({ tap: open([text(parameters['application'])], []) });
    case 'run-command':
      return keep({
        tap: bind('script.run', {
          command: text(parameters['executable']),
          args: Array.isArray(parameters['arguments'])
            ? parameters['arguments'].map((argument) => english(text(argument)))
            : [],
          ...(text(parameters['directory']) ? { cwd: text(parameters['directory']) } : {}),
        }),
      });
    case 'counter': {
      const input = {
        id: entry.id,
        start: typeof parameters['start'] === 'number' ? parameters['start'] : 0,
      };
      return keep({
        icon: 'hash',
        tap: bind('counter.increment', input),
        show: { operation: 'counter.value', input },
      });
    }
    case 'open-folder':
      return keep({
        icon: 'folder',
        tap: bind('deck.open-page', { page: text(parameters['folder']) }),
      });
    case 'go-back':
      return keep({ icon: 'arrow-left', tap: bind('deck.back') });
    case 'page-next':
      return Option.match(pages(text(parameters['target'])), {
        onNone: () => undefined,
        onSome: (page) => keep({ icon: 'chevron-right', tap: bind('deck.open-page', { page }) }),
      });
    case 'page-previous':
      return keep({ icon: 'chevron-left', tap: bind('deck.back') });
    default:
      return undefined;
  }
};

const keys = (
  entries: ReadonlyArray<readonly [number, Entry | null | undefined]>,
  convert: (entry: Entry) => Tile | undefined,
) =>
  Object.fromEntries(
    entries.flatMap(([key, entry]) => {
      const converted = entry ? convert(entry) : undefined;
      return converted ? [[String(key), converted] as const] : [];
    }),
  );

const back: Tile = { label: 'Back', icon: 'arrow-left', tap: bind('deck.back') };

/** Where a zone's further page puts its Back key: where the zone's paging keys were, outside it. */
const backKey = (zone: ReadonlyArray<number>) =>
  Array.from({ length: 36 }, (_, key) => key).find((key) => !zone.includes(key)) ??
  zone.at(-1) ??
  0;

/** The old audio mixer: the first five playing apps on the first dials, Master on the last. */
const mixer = Object.fromEntries(
  ['slot:0', 'slot:1', 'slot:2', 'slot:3', 'slot:4', 'master'].map((target, dial) => [
    String(dial),
    {
      turn: bind('audio.adjust-volume', { target }),
      press: bind('audio.toggle-mute', { target }),
      show: { operation: 'audio.volume', input: { target } },
    },
  ]),
);

/**
 * Old zones shared the deck and paged on their own; a page now fills the
 * deck. The first page of every zone becomes the home page, each further
 * zone page becomes its own page reached by the zone's "next page" key, and
 * folders become pages that start with a Back key.
 */
export const convert = (old: V2): Profile => {
  const extra = old.zones.flatMap((zone) => {
    const capacity = zone.keys.length;
    return Array.from(
      { length: Math.max(0, Math.ceil(zone.items.length / capacity) - 1) },
      (_, index) => ({
        zone,
        id: `${zone.id}-${index + 2}`,
        name: `${english(zone.name)} ${index + 2}`,
        items: zone.items.slice((index + 1) * capacity, (index + 2) * capacity),
      }),
    );
  });
  const pages = (zone: string) =>
    Option.fromNullishOr(extra.find((page) => page.zone.id === zone)?.id);
  const convertEntry = (entry: Entry) => tile(entry, pages);
  const home: Page = {
    id: 'home',
    name: 'Home',
    keys: {
      ...keys(
        old.zones.flatMap((zone) => zone.keys.map((key, slot) => [key, zone.items[slot]] as const)),
        convertEntry,
      ),
      ...keys(
        old.zones.flatMap((zone) =>
          Object.entries(zone.pinned).map(([key, entry]) => [Number(key), entry] as const),
        ),
        convertEntry,
      ),
    },
    dials: mixer,
  };
  const paged: ReadonlyArray<Page> = extra.map((page) => ({
    id: page.id,
    name: english(page.name),
    keys: {
      ...keys(
        page.zone.keys.map((key, slot) => [key, page.items[slot]] as const),
        convertEntry,
      ),
      [String(backKey(page.zone.keys))]: back,
    },
    dials: {},
  }));
  const folders: ReadonlyArray<Page> = old.folders.map((folder) => ({
    id: folder.id,
    name: english(folder.name),
    keys: {
      '0': back,
      ...keys(
        folder.items.map((entry, slot) => [slot + 1, entry] as const),
        convertEntry,
      ),
    },
    dials: {},
  }));
  return { home: 'home', pages: [home, ...paged, ...folders] };
};

/**
 * Imports `<directory>/profile.json`, its counters and the Discord
 * authorization once: only while the Store has no deck profile yet. Without
 * an old profile it does nothing.
 */
export const layer = (directory: string, discordConnectionFile: string) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const store = yield* Store;
      const profile = store.document('deck/profile', Schema.Unknown);
      if (Option.isSome(yield* profile.get)) return;
      const read = <S extends Schema.Codec<unknown, unknown>>(file: string, schema: S) =>
        fs
          .readFileString(`${directory}/${file}`)
          .pipe(
            Effect.flatMap(Json.parse),
            Effect.flatMap(Schema.decodeUnknownEffect(schema)),
            Effect.option,
          );
      const old = yield* read('profile.json', V2);
      if (Option.isNone(old)) return;
      yield* profile.set(convert(old.value));
      const counts = yield* read('profile.json.counters.json', Counts);
      if (Option.isSome(counts))
        yield* store.document('plugins/counter/state.v1', Counts).set(counts.value);
      const discord = `${directory}/profile.json.discord-connection.json`;
      if ((yield* fs.exists(discord)) && !(yield* fs.exists(discordConnectionFile)))
        yield* fs.copyFile(discord, discordConnectionFile);
      yield* Effect.logInfo(`Imported the Stream Deck Studio profile from ${directory}`);
    }),
  );
