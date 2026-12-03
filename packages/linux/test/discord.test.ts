import { NodeCrypto } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import { ConfigProvider, Effect, Layer, Redacted, Stream } from 'effect';
import { DiscordConnection, DiscordOAuth } from '../src/discord/connection.ts';
import { Discord } from '../src/discord/discord.ts';
import * as DiscordPlugin from '../src/discord/plugin.ts';
import { makeCommand } from './command-fixture.ts';
import { discord } from './discord-fixture.ts';
import { first, ready, registryOf } from './registry-fixture.ts';

const oauth = Layer.succeed(DiscordOAuth, { exchange: () => Effect.die('unused') });
const connection = Layer.succeed(DiscordConnection, {
  publicState: Effect.succeed({ clientId: '123456', configured: true, authorized: true }),
  configure: () => Effect.succeed(undefined),
  connect: Effect.succeed(undefined),
  options: Effect.succeed(undefined),
});

it.live(
  'discord plugin toggles voice settings, reflects them as faces and runs the share bridge',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fake = yield* discord;
        const command = yield* makeCommand(() => '');
        const registry = yield* registryOf(
          DiscordPlugin.layer.pipe(
            Layer.provide(
              Discord.serviceLayer(
                Effect.succeed({ clientId: 'test', accessToken: Redacted.make('test') }),
              ),
            ),
            Layer.provide(
              Layer.mergeAll(fake.layer, connection, oauth, command.layer, NodeCrypto.layer),
            ),
          ),
        );
        const voice = yield* registry.watch('discord.voice', {}).pipe(
          Stream.filter((state) => state._tag === 'Ready'),
          Stream.runHead,
          Effect.timeout('2 seconds'),
        );
        assert.deepStrictEqual(
          voice._tag === 'Some' && voice.value,
          ready({ mute: true, deaf: false }),
        );
        assert.deepStrictEqual(yield* registry.invoke('discord.toggle-mute', {}), {
          mute: false,
          deaf: false,
        });
        assert.deepStrictEqual(yield* first(registry.face('discord.toggle-mute', {})), [
          ready({ icon: 'mic', title: 'Microphone', value: 'Live', tone: 'positive' as const }),
        ]);
        yield* fake.change({ mute: false, deaf: true });
        const deafened = yield* registry.face('discord.toggle-deafen', {}).pipe(
          Stream.filter((state) => state._tag === 'Ready' && state.value.value === 'Deafened'),
          Stream.runHead,
          Effect.timeout('2 seconds'),
        );
        assert.ok(deafened._tag === 'Some');
        assert.deepStrictEqual(yield* first(registry.watch('discord.connection', {})), [
          ready({ clientId: '123456', configured: true, authorized: true }),
        ]);
        const missing = yield* Effect.flip(registry.invoke('discord.share-screen', {}));
        assert.strictEqual((missing.error as { _tag: string })._tag, 'IntegrationError');
        yield* registry.invoke('discord.share-screen', {}).pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                STREAMDECK_DISCORD_SCREEN_SHARE: '["share-screen","--now"]',
              }),
            ),
          ),
        );
        assert.deepStrictEqual(command.runs, [['share-screen', '--now']]);
      }),
    ),
);
