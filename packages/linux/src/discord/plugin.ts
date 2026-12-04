import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema, Stream } from 'effect';
import { SecureRandom } from 'effect/crypto';
import * as Bridge from '../bridge.ts';
import { IntegrationError } from '../errors.ts';
import { Command, CommandError } from '../process/command.ts';
import * as Sources from '../sources.ts';
import * as State from '../state.ts';
import { DiscordConnection, DiscordOAuth } from './connection.ts';
import { DiscordTransport } from './ipc.ts';
import { AppInput, PublicConnection } from './contract.ts';
import { Discord } from './discord.ts';

const Voice = Schema.Struct({ mute: Schema.Boolean, deaf: Schema.Boolean });

const VoiceSource = Source.make('discord.voice', {
  title: 'Voice',
  description: 'Whether Discord mutes the microphone and deafens the output.',
  value: Voice,
  icon: 'headphones',
  present: ({ mute, deaf }) => ({
    icon: deaf ? 'headphone-off' : mute ? 'mic-off' : 'mic',
    title: 'Discord',
    value: deaf ? 'Deafened' : mute ? 'Muted' : 'Live',
    tone: deaf || mute ? 'danger' : 'positive',
  }),
});
const Muted = Source.make('discord.mute', {
  title: 'Microphone',
  description: 'Whether Discord does not transmit the microphone (muted or deafened).',
  value: Schema.Boolean,
  icon: 'mic',
  present: (muted) => ({
    icon: muted ? 'mic-off' : 'mic',
    title: 'Microphone',
    value: muted ? 'Muted' : 'Live',
    tone: muted ? 'danger' : 'positive',
  }),
});
const Deafened = Source.make('discord.deafen', {
  title: 'Deafen',
  description: 'Whether Discord deafens the output.',
  value: Schema.Boolean,
  icon: 'headphones',
  present: (deaf) => ({
    icon: deaf ? 'headphone-off' : 'headphones',
    title: 'Sound',
    value: deaf ? 'Deafened' : 'Live',
    tone: deaf ? 'danger' : 'positive',
  }),
});
const Connection = Source.make('discord.connection', {
  title: 'Connection',
  description: 'Whether a Discord application is configured and authorized for RPC.',
  value: PublicConnection,
  icon: 'link',
  present: ({ configured, authorized }) => ({
    icon: 'link',
    title: 'Discord',
    value: authorized ? 'Authorized' : configured ? 'Not authorized' : 'Not configured',
    tone: authorized ? 'positive' : 'warning',
  }),
});

const ToggleMute = Action.make('discord.toggle-mute', {
  title: 'Toggle mute',
  description: 'Mutes or unmutes the Discord microphone.',
  output: Voice,
  error: IntegrationError,
  icon: 'mic-off',
  feedback: () => Source.ref(Muted, {}),
});
const ToggleDeafen = Action.make('discord.toggle-deafen', {
  title: 'Toggle deafen',
  description: 'Deafens or undeafens Discord.',
  output: Voice,
  error: IntegrationError,
  icon: 'headphone-off',
  feedback: () => Source.ref(Deafened, {}),
});
const SetMute = Action.make('discord.set-mute', {
  title: 'Set mute',
  description: 'Mutes or unmutes the Discord microphone.',
  input: Schema.Struct({ muted: Schema.Boolean }),
  output: Voice,
  error: IntegrationError,
  icon: 'mic-off',
  feedback: () => Source.ref(Muted, {}),
});
const SetDeafen = Action.make('discord.set-deafen', {
  title: 'Set deafen',
  description: 'Deafens or undeafens Discord.',
  input: Schema.Struct({ deafened: Schema.Boolean }),
  output: Voice,
  error: IntegrationError,
  icon: 'headphone-off',
  feedback: () => Source.ref(Deafened, {}),
});
const Reconnect = Action.make('discord.reconnect', {
  title: 'Reconnect',
  description: 'Drops the Discord RPC session and connects again.',
  icon: 'refresh-cw',
});
const ShareScreen = Action.make('discord.share-screen', {
  title: 'Share screen',
  description: 'Runs the command configured in STREAMDECK_DISCORD_SCREEN_SHARE (JSON argv).',
  error: Schema.Union([IntegrationError, CommandError]),
  icon: 'screen-share',
});
const Configure = Action.make('discord.configure', {
  title: 'Configure application',
  description: 'Saves the Discord application (client ID and secret) used for RPC authorization.',
  input: AppInput,
  error: IntegrationError,
  icon: 'settings',
  feedback: () => Source.ref(Connection, {}),
});
const Authorize = Action.make('discord.authorize', {
  title: 'Authorize',
  description:
    'Asks Discord to authorize the configured application; confirm the prompt in Discord.',
  error: IntegrationError,
  icon: 'key-round',
  feedback: () => Source.ref(Connection, {}),
});

const MuteKey = Preset.make('discord.mute-key', {
  title: 'Mute',
  description: 'Mutes or unmutes your Discord microphone, and shows it.',
  icon: 'mic-off',
  surface: 'key',
  tile: () => ({ tap: { action: 'discord.toggle-mute', input: {} } }),
});
const DeafenKey = Preset.make('discord.deafen-key', {
  title: 'Deafen',
  description: 'Deafens or undeafens you on Discord, and shows it.',
  icon: 'headphone-off',
  surface: 'key',
  tile: () => ({ tap: { action: 'discord.toggle-deafen', input: {} } }),
});

export const plugin = Plugin.make('discord', {
  title: 'Discord',
  description: 'Voice controls of the Discord desktop client over local RPC.',
  icon: 'headphones',
  actions: [
    ToggleMute,
    ToggleDeafen,
    SetMute,
    SetDeafen,
    Reconnect,
    ShareScreen,
    Configure,
    Authorize,
  ],
  sources: [VoiceSource, Muted, Deafened, Connection],
  presets: [MuteKey, DeafenKey],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const discord = yield* Discord;
    const connection = yield* DiscordConnection;
    const command = yield* Command;
    const oauth = yield* Effect.context<
      DiscordTransport | DiscordOAuth | SecureRandom.SecureRandom
    >();
    const voice = State.values(discord.observe);
    return {
      'discord.toggle-mute': () => discord.toggle('mute'),
      'discord.toggle-deafen': () => discord.toggle('deaf'),
      'discord.set-mute': ({ muted }) => discord.set('mute', muted),
      'discord.set-deafen': ({ deafened }) => discord.set('deaf', deafened),
      'discord.reconnect': () => discord.reconnect,
      'discord.share-screen': () =>
        Bridge.run('STREAMDECK_DISCORD_SCREEN_SHARE').pipe(Effect.provideService(Command, command)),
      'discord.configure': (input) => connection.configure(input),
      'discord.authorize': () =>
        connection.connect.pipe(Effect.andThen(discord.reconnect), Effect.provideContext(oauth)),
      'discord.voice': () => voice,
      'discord.mute': () => voice.pipe(Stream.map(({ mute, deaf }) => mute || deaf)),
      'discord.deafen': () => voice.pipe(Stream.map(({ deaf }) => deaf)),
      'discord.connection': () => Sources.poll(connection.publicState, '2 seconds'),
    };
  }),
);
