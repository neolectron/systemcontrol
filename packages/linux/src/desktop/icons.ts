import { Config, Context, Effect, FileSystem, Layer, Option, Path, Schema } from 'effect';

/** dashboard-icons' metadata: each logo's aliases, such as qBittorrent for qbittorrent. */
const Metadata = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.Struct({ aliases: Schema.optional(Schema.Array(Schema.String)) }),
  ),
);

/** A name as logos are named: lower case, words joined by dashes (`Home Assistant` is `home-assistant`). */
export const logoName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\.service$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * XDG application icons, then the logos of popular and self-hosted apps
 * (Jellyfin, Sonarr, qBittorrent…) from the dashboard-icons set the package
 * ships (`STREAMDECK_APP_ICONS`). Independent of any deck or renderer; no
 * network or shell lookup.
 */
export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* Config.String('HOME');
  const dataHome = yield* Config.String('XDG_DATA_HOME').pipe(
    Config.withDefault(path.join(home, '.local/share')),
  );
  const dataDirs = yield* Config.String('XDG_DATA_DIRS').pipe(
    Config.withDefault('/usr/local/share:/usr/share'),
  );
  const roots = [
    path.join(home, '.icons'),
    ...[dataHome, ...dataDirs.split(':')].map((root) => path.join(root, 'icons')),
  ];
  const logos = yield* Config.option(Config.String('STREAMDECK_APP_ICONS'));
  // Alias → logo, read once; without the set, no logos.
  const aliases = new Map<string, string>();
  if (Option.isSome(logos)) {
    const text = yield* fs
      .readFileString(path.join(logos.value, 'metadata.json'))
      .pipe(Effect.orElseSucceed(() => '{}'));
    const metadata = Option.getOrElse(Schema.decodeUnknownOption(Metadata)(text), () => ({}));
    for (const [name, { aliases: names }] of Object.entries(metadata))
      for (const alias of names ?? []) aliases.set(logoName(alias), name);
  }
  const cache = new Map<string, { bytes: Uint8Array; contentType: string } | undefined>();
  const resolve = (icon: string) =>
    Effect.gen(function* () {
      if (cache.has(icon)) return cache.get(icon);
      const candidates: string[] = [];
      if (path.isAbsolute(icon)) candidates.push(icon);
      else if (/^[\w.+-]+$/.test(icon)) {
        for (const root of roots)
          for (const theme of ['Papirus-Dark', 'Papirus', 'hicolor', 'Adwaita', 'breeze'])
            for (const size of [
              'scalable',
              '128x128',
              '256x256',
              '512x512',
              '64x64',
              '48x48',
              '32x32',
              '24x24',
              'symbolic',
            ])
              for (const extension of ['svg', 'png'])
                candidates.push(path.join(root, theme, size, 'apps', `${icon}.${extension}`));
        for (const root of [dataHome, ...dataDirs.split(':')])
          for (const extension of ['png', 'svg'])
            candidates.push(path.join(root, 'pixmaps', `${icon}.${extension}`));
        if (Option.isSome(logos)) {
          const name = logoName(icon);
          // A daemon is named after its app: tailscaled is tailscale.
          const app = name.endsWith('d') ? name.slice(0, -1) : name;
          for (const logo of new Set([name, aliases.get(name), app]))
            if (logo !== undefined && logo !== '')
              candidates.push(path.join(logos.value, 'svg', `${logo}.svg`));
        }
      }
      let result: { bytes: Uint8Array; contentType: string } | undefined;
      for (const filename of candidates) {
        const stat = yield* fs.stat(filename).pipe(Effect.orElseSucceed(() => undefined));
        if (!stat || Number(stat.size) > 1048576) continue;
        const contentType = filename.endsWith('.svg')
          ? 'image/svg+xml'
          : filename.endsWith('.png')
            ? 'image/png'
            : undefined;
        if (!contentType) continue;
        const bytes = yield* fs.readFile(filename).pipe(Effect.orElseSucceed(() => undefined));
        if (bytes?.length) {
          result = { bytes, contentType };
          break;
        }
      }
      if (cache.size >= 64) cache.delete(cache.keys().next().value ?? '');
      cache.set(icon, result);
      return result;
    });
  return { resolve };
});
export class DesktopIcons extends Context.Service<DesktopIcons, Effect.Success<typeof make>>()(
  '@systemcontrol/linux/DesktopIcons',
) {
  static readonly layer = Layer.effect(DesktopIcons, make);
}
