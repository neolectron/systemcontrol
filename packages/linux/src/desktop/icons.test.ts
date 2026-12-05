import { NodeServices } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { ConfigProvider, Effect, FileSystem, Path } from 'effect';
import { logoName, make } from './icons.ts';

it('names an app as its logo is named', () => {
  assert.strictEqual(logoName('jellyfin.service'), 'jellyfin');
  assert.strictEqual(logoName('Home Assistant'), 'home-assistant');
});

it.effect('without a theme icon, an app gets its logo from the bundled set, by name or alias', () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(path.join(root, 'svg'));
    yield* fs.writeFileString(path.join(root, 'svg', 'qbittorrent.svg'), '<svg/>');
    yield* fs.writeFileString(
      path.join(root, 'metadata.json'),
      '{"qbittorrent":{"aliases":["qBit Torrent"]}}',
    );
    const icons = yield* make.pipe(
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromUnknown({
          HOME: root,
          XDG_DATA_DIRS: path.join(root, 'none'),
          STREAMDECK_APP_ICONS: root,
        }),
      ),
    );
    const found = yield* icons.resolve('qbittorrent');
    assert.strictEqual(found?.contentType, 'image/svg+xml');
    assert.ok((yield* icons.resolve('qbit-torrent')) !== undefined);
    // A daemon, by its app's name.
    assert.ok((yield* icons.resolve('qbittorrentd')) !== undefined);
    assert.isUndefined(yield* icons.resolve('nothing-here'));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
