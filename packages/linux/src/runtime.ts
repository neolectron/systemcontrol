import { Layer } from 'effect';
import { SystemAppearance } from './appearance/appearance.ts';
import { layer as audioLayer } from './audio/audio.ts';
import { Counters } from './counters/counters.ts';
import { Desktop } from './desktop/desktop.ts';
import { DesktopIcons } from './desktop/icons.ts';
import { DiscordConnection, DiscordOAuth } from './discord/connection.ts';
import { configuredOptions, Discord } from './discord/discord.ts';
import { DiscordTransport } from './discord/ipc.ts';
import { MediaPlayers } from './media/media.ts';
import { MprisTransport } from './media/mpris.ts';
import { MprisRegistry } from './media/mpris-registry.ts';
import { Spotify } from './media/spotify.ts';
import { Dictation } from './notes/dictation.ts';
import { Notes } from './notes/notes.ts';
import { Speech } from './notes/speech.ts';
import { Obs } from './obs/obs.ts';
import { CodexPrompt } from './openai/codex-prompt.ts';
import { DotCall } from './openai/dot-call.ts';
import { TextSelection } from './openai/text-selection.ts';
import { TextTransform } from './openai/text-transform.ts';

/** The live services behind each plugin `layer`; build each once at the application root. */
export const audio = audioLayer;

/** One MPRIS controller per D-Bus player, shared by the active-player selection and Spotify. */
export const media = Layer.mergeAll(MediaPlayers.serviceLayer, Spotify.layer).pipe(
  Layer.provideMerge(MprisRegistry.layer),
  Layer.provide(MprisTransport.layer),
);

/** `connectionFile` holds the saved OAuth application and token (mode 0600). */
export const discord = (connectionFile: string) =>
  Discord.serviceLayer(configuredOptions).pipe(
    Layer.provideMerge(DiscordConnection.layer(connectionFile)),
    Layer.provideMerge(Layer.mergeAll(DiscordTransport.layer, DiscordOAuth.layer)),
  );

export const obs = Obs.layer;

export const desktop = Layer.merge(Desktop.layer, DesktopIcons.layer);

export const appearance = SystemAppearance.layer;

/** Needs the core `Store`. */
export const notes = Dictation.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(Notes.layer(), Speech.layer)),
);

/** Needs the core `Store`; the key keeps the counts saved by the previous Studio. */
export const counters = Counters.layer('plugins/counter/state.v1');

/** Needs `Command` for the dot talk bridges. */
export const openai = Layer.mergeAll(CodexPrompt.layer, TextSelection.layer, DotCall.layer).pipe(
  Layer.provideMerge(TextTransform.layer),
);
