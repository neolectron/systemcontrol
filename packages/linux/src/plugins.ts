import { Layer } from 'effect';
import { FetchHttpClient } from 'effect/http';
import * as Appearance from './appearance/plugin.ts';
import * as Audio from './audio/plugin.ts';
import { AudioMeter } from './audio/meter.ts';
import { DesktopIcons } from './desktop/icons.ts';
import * as Clipboard from './clipboard/plugin.ts';
import * as Counters from './counters/plugin.ts';
import { Dbus } from './dbus/dbus.ts';
import * as Desktop from './desktop/plugin.ts';
import * as Discord from './discord/plugin.ts';
import { Docker } from './docker/docker.ts';
import * as DockerPlugin from './docker/plugin.ts';
import * as Http from './http/plugin.ts';
import * as Launcher from './launcher/plugin.ts';
import * as Media from './media/plugin.ts';
import { Monitor } from './monitor/monitor.ts';
import { Disks } from './monitor/disks.ts';
import * as MonitorPlugin from './monitor/plugin.ts';
import { Network } from './network/network.ts';
import * as NetworkPlugin from './network/plugin.ts';
import { Niri } from './niri/niri.ts';
import * as NiriPlugin from './niri/plugin.ts';
import { Noctalia } from './noctalia/noctalia.ts';
import * as NoctaliaPlugin from './noctalia/plugin.ts';
import * as Notes from './notes/plugin.ts';
import { Notifications } from './notifications/notifications.ts';
import * as NotificationsPlugin from './notifications/plugin.ts';
import * as Obs from './obs/plugin.ts';
import * as OpenAi from './openai/plugin.ts';
import { Pipewire } from './pipewire/pipewire.ts';
import * as PipewirePlugin from './pipewire/plugin.ts';
import * as PowerPlugin from './power/plugin.ts';
import { Power } from './power/power.ts';
import { Command } from './process/command.ts';
import * as Runtime from './runtime.ts';
import * as Script from './script/plugin.ts';
import * as SteamPlugin from './steam/plugin.ts';
import { Steam } from './steam/steam.ts';
import * as SystemdPlugin from './systemd/plugin.ts';
import { Systemd } from './systemd/systemd.ts';
import * as TailscalePlugin from './tailscale/plugin.ts';
import * as TokitokiPlugin from './tokitoki/plugin.ts';
import { Tokitoki } from './tokitoki/tokitoki.ts';
import { Tailscale } from './tailscale/tailscale.ts';

/** Every plugin definition, for listing without running anything. */
export const plugins = [
  PowerPlugin.plugin,
  SystemdPlugin.plugin,
  NotificationsPlugin.plugin,
  TailscalePlugin.plugin,
  NoctaliaPlugin.plugin,
  NiriPlugin.plugin,
  Launcher.plugin,
  SteamPlugin.plugin,
  NetworkPlugin.plugin,
  DockerPlugin.plugin,
  MonitorPlugin.plugin,
  PipewirePlugin.plugin,
  Clipboard.plugin,
  Http.plugin,
  Script.plugin,
  Audio.plugin,
  Media.plugin,
  Discord.plugin,
  Obs.plugin,
  Desktop.plugin,
  Appearance.plugin,
  Notes.plugin,
  Counters.plugin,
  OpenAi.plugin,
  TokitokiPlugin.plugin,
] as const;

const system = Layer.mergeAll(
  PowerPlugin.layer.pipe(Layer.provide(Power.layerWithoutDependencies)),
  SystemdPlugin.layer.pipe(Layer.provide([Systemd.layerWithoutDependencies, DesktopIcons.layer])),
  NotificationsPlugin.layer.pipe(Layer.provide(Notifications.layerWithoutDependencies)),
  TailscalePlugin.layer.pipe(Layer.provide(Tailscale.layerWithoutDependencies)),
  NoctaliaPlugin.layer.pipe(Layer.provide(Noctalia.layerWithoutDependencies)),
  NiriPlugin.layer,
  Launcher.layer,
  SteamPlugin.layer.pipe(Layer.provide(Steam.layerWithoutDependencies)),
  NetworkPlugin.layer.pipe(Layer.provide(Network.layerWithoutDependencies)),
  DockerPlugin.layer.pipe(Layer.provide(Docker.layerWithoutDependencies)),
  MonitorPlugin.layer.pipe(Layer.provide([Monitor.layer, Disks.layer])),
  PipewirePlugin.layer.pipe(Layer.provide(Pipewire.layerWithoutDependencies)),
  Clipboard.layer,
  Http.layer.pipe(Layer.provide(FetchHttpClient.layer)),
  Script.layer,
  TokitokiPlugin.layer.pipe(Layer.provide([Tokitoki.layerWithoutCommand, DesktopIcons.layer])),
).pipe(Layer.provide(Niri.layerWithoutDependencies), Layer.provide(Dbus.layerWithoutCommand));

const applications = (options: Options) =>
  Layer.mergeAll(
    Audio.layer.pipe(Layer.provide([Runtime.audio, DesktopIcons.layer, AudioMeter.layer])),
    Media.layer.pipe(Layer.provide(Runtime.media)),
    Discord.layer.pipe(Layer.provide(Runtime.discord(options.discordConnectionFile))),
    Obs.layer.pipe(Layer.provide(Runtime.obs)),
    Desktop.layer.pipe(Layer.provide(Runtime.desktop)),
    Appearance.layer.pipe(Layer.provide(Runtime.appearance)),
    Notes.layer.pipe(Layer.provide(Runtime.notes)),
    Counters.layer.pipe(Layer.provide(Runtime.counters)),
    OpenAi.layer.pipe(Layer.provide(Runtime.openai)),
  );

export interface Options {
  /** The saved Discord OAuth application and token (mode 0600). */
  readonly discordConnectionFile: string;
}

/**
 * Every plugin registered with the core `Registry`, with its live services.
 * Needs the platform services (`NodeServices.layer`), `Registry` and `Store`.
 * Building it starts no process: tools are spawned when an action runs or a
 * source is watched, and a missing tool makes that source unavailable.
 */
export const layer = (options: Options) =>
  Layer.merge(system, applications(options)).pipe(Layer.provide(Command.layer));
