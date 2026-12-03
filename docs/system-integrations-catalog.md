# System integrations catalog

Candidate Linux bindings for `@systemcontrol/linux` plugins on `frostbit`
(NixOS unstable, niri, Noctalia 5.5.0, PipeWire 1.6, systemd 262). Every entry is
an Effect service exposing Schema'd **actions** (mutations) and **sources**
(queries, live streams). Adapters (Stream Deck tile/dial, CLI, MCP, HTTP) are
built on top by `packages/core`.

Researched 2026-12-03 from `~/dev/nixfiles` and read-only probes of the live
session. Nothing was started, stopped or changed.

## Transport findings

| Finding                                                                                                                                                                                                                                  | Consequence                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `busctl --json=short call/get-property/set-property` returns typed `{type,data}` JSON on both buses.                                                                                                                                     | One shared `Dbus` service, already the pattern in `mpris.ts`.                                                                                                      |
| `busctl monitor` (BecomeMonitor) is **denied** on the system bus for a normal user; allowed on the session bus.                                                                                                                          | Do not use `monitor` for system services.                                                                                                                          |
| `busctl --json=short -N infinity wait [SERVICE] OBJECT INTERFACE SIGNAL` (systemd ≥ 257) registers a plain `AddMatch`, works unprivileged on **both** buses and streams one JSON payload per line until killed. Payload only, no header. | Generic signal Stream: one long-lived `busctl wait` process per (bus, sender, path, interface, member), shared between subscribers. Exact object path is required. |
| Subscribe-then-read: start the `wait` process, then `GetAll`, then fold `PropertiesChanged` (with invalidated names re-read).                                                                                                            | Generic `properties(…)` live state Stream without polling.                                                                                                         |
| systemd only broadcasts unit `PropertiesChanged` while some client has called `Manager.Subscribe`. The user bus has active subscribers; the system bus is not guaranteed.                                                                | systemd units: signals as a trigger plus a slow shared backstop poll.                                                                                              |
| Noctalia owns `org.freedesktop.Notifications` with **non-standard `GetNotifications() → aa{sv}`** and `InvokeAction(us)`, plus `dev.noctalia.Mpris` and a large `noctalia msg` IPC CLI.                                                  | Notifications list/dismiss/invoke/DND are fully reachable.                                                                                                         |
| No `bluez` on the system bus, no backlight, UPower DisplayDevice `IsPresent=false` (desktop).                                                                                                                                            | Bluetooth, laptop brightness and battery are P2 (generic, inactive here).                                                                                          |
| `niri msg --json event-stream` is event-based for workspaces/windows/outputs/keyboard layouts.                                                                                                                                           | Niri needs no polling.                                                                                                                                             |
| `tailscale status --json`; `tailscale` CLI has no event stream (`tailscale debug watch-ipn` is debug-only).                                                                                                                              | One shared poll (5 s) or the LocalAPI socket `/var/run/tailscale/tailscaled.sock` (`/localapi/v0/watch-ipn-bus`, streamed JSON).                                   |
| `dsh` web UI (`http://192.168.1.10:3198`) requires its boot token; `dsh --profile headless [--json] [--session-id] task` exists.                                                                                                         | DSH tiles via the headless CLI; web API needs a token from the owner.                                                                                              |

## Live inventory (frostbit)

- **System units**: jellyfin (8096), sonarr (8990 here), radarr (7878), prowlarr (9696),
  bazarr (6765), qbittorrent (8080; VueTorrent via nginx 127.0.0.1:8082), nginx,
  docker (+ `docker-prune.timer`), tailscaled, NetworkManager, dnsmasq, avahi,
  power-profiles-daemon, upower, udisks2, ydotoold, sunshine (installed, autostart off),
  timers `nix-gc`, `nix-optimise`, `fstrim`, `logrotate`.
- **User units**: niri, pipewire, pipewire-pulse, wireplumber, tuyau (PipeWire
  patchbay), vicinae (launcher), opencode, opencodex, dsh-mcp-gateway,
  dsh-mcp-tunnel, streamdeck-studio, xdg-desktop-portal(-gnome/-gtk/-kde),
  speech-dispatcher, gcr-ssh-agent.
- **Session bus**: `org.freedesktop.Notifications` + `org.kde.StatusNotifierWatcher`
  (Noctalia), `org.mpris.MediaPlayer2.spotifast`, `…chromium.instance*` (Chrome),
  Discord SNI, `org.freedesktop.ScreenSaver`, `org.gnome.Shell.Screenshot`,
  `org.gnome.Mutter.ScreenCast`/`DisplayConfig` (niri), `org.freedesktop.portal.Desktop`,
  `org.freedesktop.secrets`.
- **System bus**: `org.freedesktop.login1`, `systemd1`, `NetworkManager`, `UPower`,
  `net.hadess.PowerProfiles` (`power-saver`, `balanced`), `UDisks2`, `Avahi`, `timesync1`.
- **Apps**: Discord, Steam (+ gamescope, gamemode, Proton GE), Google Chrome,
  OBS, Spotify/Spotifast, Ghostty, Zed, Dolphin, Bitwarden, Codex desktop,
  WiFi Audio Streaming, Chataigne, music production, Sunshine, Piper/ratbagd.
- **Hardware**: hwmon `k10temp` (CPU), `amdgpu` (GPU temp/power/fan), `nvme`;
  UMC1820 audio interface, C922 webcam, two outputs DP-1 / HDMI-A-1.

## Catalog

Legend: **⚠** dangerous, adapters must confirm. Streams marked _event_ need no
polling; _poll_ means one shared poll for all subscribers.

### P0

#### Power & session — `power/`

- Mechanism: logind `org.freedesktop.login1.Manager` (system bus):
  `Suspend(b)`, `Hibernate(b)`, `Reboot(b)`, `PowerOff(b)`, `CanSuspend/CanHibernate/CanReboot/CanPowerOff → s`,
  `ListInhibitors → a(ssssuu)`, `ScheduleShutdown(st)`, `CancelScheduledShutdown`,
  properties `PreparingForSleep`, `PreparingForShutdown`, `IdleHint`, `BlockInhibited`;
  session `org.freedesktop.login1.Session.Lock()` (`/org/freedesktop/login1/session/auto`), `LockedHint`.
  PowerProfiles `net.hadess.PowerProfiles` `ActiveProfile` (rw), `Profiles`, `PerformanceDegraded`.
  Noctalia `caffeine-*` idle inhibitor, `dpms-on/off`.
- Actions: `lock`, `suspend` ⚠, `hibernate` ⚠, `reboot` ⚠, `poweroff` ⚠,
  `scheduleShutdown({ inSeconds })` ⚠, `cancelShutdown`, `setPowerProfile({ profile })`,
  `cyclePowerProfile`, `setCaffeine({ enabled })`, `toggleCaffeine`, `screensOff`, `screensOn`.
- Sources: `capabilities` (query), `powerProfile` (_event_, PropertiesChanged on PowerProfiles),
  `inhibitors` (query), `session` locked/idle (_event_ on login1 session properties),
  `sleeping` (_event_ `PrepareForSleep(b)` signal), battery via UPower DisplayDevice (_event_, absent here).
- Tile: lock button, power profile toggle with state icon, caffeine toggle,
  hold-to-confirm suspend/poweroff. Dial: none.

#### systemd units — `systemd/`

- Mechanism: `org.freedesktop.systemd1.Manager` on system and user buses:
  `StartUnit/StopUnit/RestartUnit/ReloadUnit(ss) → o`, `EnableUnitFiles/DisableUnitFiles`,
  `GetUnit`, `LoadUnit`, `ListUnitsByNames(as)`, signal `JobRemoved(uoss)`;
  per unit `org.freedesktop.systemd1.Unit` properties `ActiveState`, `SubState`,
  `LoadState`, `UnitFileState`, `Description`, `ActiveEnterTimestamp`.
  System unit mutations go through polkit (wheel; may prompt). Logs: `journalctl [--user] -u X -o json -n N [-f]`.
- Actions: `start`, `stop` ⚠, `restart` ⚠, `reload`, `enable`, `disable` ⚠ —
  `{ scope: 'system' | 'user', unit }`; `openWeb({ unit })` for units with a known URL.
- Sources: `unit({ scope, unit })` live state (_event_ PropertiesChanged on the
  unit path, plus shared backstop poll); `units({ scope, pattern })` list (query);
  `logs({ scope, unit, lines })` (query), `followLogs` (_event_ `journalctl -f -o json`).
- Known web URLs: jellyfin `http://localhost:8096`, sonarr `:8990`, radarr `:7878`,
  prowlarr `:9696`, bazarr `:6765`, qbittorrent `:8082` (VueTorrent).
- Tile: a service tile shows green/red state, press opens the web UI, long-press
  restarts. A “media stack” multi-tile monitors all six.

#### Notifications — `notifications/`

- Mechanism: `org.freedesktop.Notifications` (Noctalia): `Notify`, `CloseNotification(u)`,
  `InvokeAction(us)`, **`GetNotifications → aa{sv}`**, signals `NotificationClosed(uu)`,
  `ActionInvoked(us)`. Incoming notifications are method calls, not signals:
  observe them with `busctl --user monitor` on `Notify` (allowed on the session bus)
  or re-read `GetNotifications` on `NotificationClosed`/after `Notify`. Noctalia CLI:
  `notification-dnd-set/status/toggle`, `notification-clear-active`,
  `notification-clear-history`, `notification-invoke-latest`.
- Actions: `notify({ summary, body, urgency?, timeoutMs? })`, `dismiss({ id })`,
  `dismissAll`, `clearHistory` ⚠, `invoke({ id, action })`, `invokeLatest`,
  `setDnd({ enabled })`, `toggleDnd`.
- Sources: `active` list (_event_: monitor `Notify` + `NotificationClosed`, then
  `GetNotifications`), `incoming` stream, `dnd` (query; no change signal → shared poll 2 s).
- Tile: unread count badge, DND toggle, “open latest” button.

#### Audio (PipeWire) — existing `audio.ts`, extend in `pipewire/`

- Mechanism: `pactl --format=json` (existing), `wpctl status/inspect/set-default/set-volume/set-mute`,
  `pw-dump --monitor` (JSON event stream of the graph, no polling), Noctalia
  `volume-*`, `mic-*` (with OSD).
- Actions: existing app/master volume; add `setDefaultSink({ id })`,
  `setDefaultSource`, `setMicMuted({ muted })`, `toggleMic`, `cycleSink`.
- Sources: replace the 500 ms poll with `pw-dump --monitor`; `devices`, `defaults`, `mic`.
- Tile/dial: mic mute with live state (P0 for calls), dial per app volume, output switcher.

#### Tailscale — `tailscale/`

- Mechanism: `tailscale status --json` (`BackendState`, `Self`, `Peer{HostName,Online,ExitNode,ExitNodeOption,TailscaleIPs,OS,LastSeen,RxBytes,TxBytes}`),
  `tailscale up/down`, `tailscale set --exit-node=<ip|name>|--exit-node=`,
  `tailscale ping`. Live: LocalAPI `watch-ipn-bus` on the tailscaled socket, else shared poll.
- Actions: `up`, `down` ⚠ (cuts remote access, incl. this deck if remote), `setExitNode({ peer | null })`.
- Sources: `status` (_poll_ 5 s shared), `peers`.
- Tile: connected indicator, exit-node toggle, peer online dots (frostkvm…).

#### Desktop / niri — existing `desktop.ts`, extend in `niri/`

- Mechanism: `niri msg --json workspaces|windows|outputs|focused-window|keyboard-layouts`,
  `niri msg action <…>`, `niri msg --json event-stream` (_event_).
- Actions: `focusWorkspace({ index|name })`, `focusWindow({ id })`, `closeWindow` ⚠,
  `toggleFullscreen`, `toggleFloating`, `moveWindowToWorkspace`, `toggleOverview`,
  `screenshot({ kind: 'screen'|'window'|'region' })`, `powerOffMonitors`, `switchLayout`.
- Sources: `workspaces`, `windows`, `focusedWindow`, `overview` (all _event_).
- Tile: workspace pager with urgent highlight, focused app icon.

### P1

#### Noctalia shell — `noctalia/`

- Mechanism: `noctalia msg …` (see `noctalia msg --help`), `status` JSON (`barVisible`, `panelOpen`, `locked`).
- Actions: `nightlight toggle/force`, `wallpaper next/random`, `bar toggle`,
  `panel open/toggle({ id })` (launcher, control-center), `osd toggle`,
  `colorScheme set`, `theme mode` (already `appearance.ts`), `screenshot-region/window/fullscreen`,
  `annotate`, `clipboard copy`, `keyboard-layout-cycle`, `workspace-alert-*`.
- Sources: `status` (query/poll), `wallpaper`, `colorScheme`.

#### Network (NetworkManager) — `network/`

- Mechanism: `org.freedesktop.NetworkManager`: `ActiveConnections`, `State`,
  `Connectivity`, `ActivateConnection(ooo)`, `DeactivateConnection(o)`,
  `Devices` / `Device.State`; signal `StateChanged(u)`. `nmcli -t` as fallback.
- Actions: `activate({ connection })`, `deactivate({ connection })` ⚠, `wifi({ enabled })`.
- Sources: `state`/`connectivity` (_event_ PropertiesChanged), `connections`.
- Here: two wired links (`Wired connection 1`, `usb-ethernet-no-default`), no wifi.

#### Docker — `docker/`

- Mechanism: `docker ps -a --format json`, `docker start/stop/restart`,
  `docker events --format json` (_event_), `docker stats --no-stream --format json`.
  The user can talk to the daemon directly.
- Actions: `start`, `stop` ⚠, `restart` ⚠ `{ container }`.
- Sources: `containers` (_event_ via `docker events`), `stats` (poll on demand).
- Tile: per-project status (geos-_, formula-assistant-dev-_), restart loops surfaced (`geos-maple-1` restarting).

#### Steam — `steam/`

- Mechanism: `steam steam://rungameid/<appid>`, `steam://open/bigpicture`,
  `steam://open/games`, `steam://store/<id>`; library from
  `~/.local/share/Steam/steamapps/appmanifest_*.acf` (VDF) + `libraryfolders.vdf`;
  running game: `~/.steam/registry.vdf` `RunningAppID` or process scan (`SteamAppId` env),
  niri windows with `app_id` `steam_app_<id>`.
- Actions: `launch({ appId })`, `bigPicture`, `openLibrary`.
- Sources: `library` (query, file watch), `running` (_event_ niri window events).
- Tile: favourite game launcher with Steam header art (`librarycache/<id>_header.jpg`).

#### Media (MPRIS) — existing; add Noctalia `dev.noctalia.Mpris`

- `GetPlayers`, `GetActivePlayer`, signals `PlayersChanged`, `ActivePlayerChanged`,
  `TrackChanged` (_event_), per-player volume/position. Can replace 1 s polling in
  `mpris.ts` with `PropertiesChanged` on `/org/mpris/MediaPlayer2`.

#### Discord / OBS / Spotify — existing services

- Discord RPC: add `selectVoiceChannel`, `setInputVolume`, PTT. OBS: scenes,
  recording, replay buffer, virtual cam. Keep existing.

#### System monitor — `monitor/`

- Mechanism: `/proc/stat`, `/proc/meminfo`, `/proc/loadavg`, `/proc/net/dev`,
  `/sys/class/hwmon/*/temp*_input` (k10temp Tctl, amdgpu edge/junction, nvme),
  amdgpu `gpu_busy_percent` under `/sys/class/drm/card*/device/`.
- Sources: `cpu`, `memory`, `temperatures`, `gpu`, `network throughput` (_poll_ 1–2 s, one shared
  sampler, ring buffer for sparklines).
- Tile/dial: CPU/GPU sparkline tiles, temperature alerts.

#### DeepSeek Harness (dsh) — `dsh/`

- Mechanism: `dsh --profile headless [--json] [--session-id id] "task"` (NDJSON
  run events); web API on `:3198` behind its boot token (unknown API surface).
  User units `dsh-mcp-gateway`, `dsh-mcp-tunnel` via systemd plugin.
- Actions: `ask({ prompt, sessionId? })` returns the final message; long-running.
- Sources: run events stream. Needs owner input for the web API/token.

#### Clipboard, screenshots, recording — `capture/`

- `wl-copy`/`wl-paste` (installed), Noctalia `clipboard-*`, `screenshot-*`,
  `org.gnome.Shell.Screenshot` (niri), niri `screenshot*` actions, OBS recording.
- Actions: `copy({ text })`, `screenshot({ kind, path? })`; Source: `clipboard` text.

### P2

| Domain                          | Mechanism                                                                                | Notes                                                  |
| ------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Bluetooth                       | bluez `org.bluez.Device1.Connect/Disconnect`, `Adapter1.Powered`; Noctalia `bluetooth-*` | No adapter/bluez on frostbit today.                    |
| Brightness                      | Noctalia `brightness-*` (ddc/backlight), `ddcutil`                                       | No backlight; external monitors need ddcutil (absent). |
| Battery                         | UPower `DisplayDevice`                                                                   | Desktop; useful for peripherals (`devices/*`).         |
| Disks                           | UDisks2 `Filesystem.Mount/Unmount`, `Block` props; `/mnt/data` health                    | Media stack binds to `mnt-data.mount`.                 |
| Chrome                          | MPRIS (`chromium.instance*`); CDP needs `--remote-debugging-port`                        | Tabs list needs a launch flag change in nixfiles.      |
| Sunshine                        | `sunshine.service` (system), web UI `https://localhost:47990`                            | Start/stop for streaming sessions via systemd plugin.  |
| Arr stack APIs                  | Sonarr/Radarr/Prowlarr REST (`/api/v3`, `X-Api-Key`), qBittorrent WebUI API              | Queue counts, download speed; needs API keys.          |
| Jellyfin API                    | `/Sessions` (now playing), `/System/Info`                                                | Needs API key.                                         |
| Avahi / timesync / OOM          | DBus                                                                                     | Low value.                                             |
| Keyboard (ZSA), mouse (ratbagd) | `org.freedesktop.ratbag1`                                                                | DPI profile switch.                                    |
| Nix                             | `nixos-rebuild` workflow, `nix flake update`                                             | Long running, ⚠, belongs in nixfiles tooling.          |

## Concepts from other Stream Deck ecosystems

Sources:
[Elgato Stream Deck SDK — actions, states, dials](https://docs.elgato.com/streamdeck/sdk/introduction/getting-started),
[OpenDeck](https://github.com/nekename/OpenDeck) (multi/toggle actions, per-app profile switching, Elgato SDK and [OpenAction](https://openaction.amankhanna.me/) plugins),
[StreamController plugin store](https://github.com/StreamController/StreamController-Store/blob/main/Plugins.json)
(OSPlugin, MediaPlugin, VolumeMixer, MicMute, AudioSwitcher, Battery, Counter, Countdown, Clocks, Weather, Requests, Speedtest, Pomodoro, HomeAssistant, Steam, Tailscale, nvtop/AMDGPUTop, GitHub, Sentry, Govee, Elgato Key Light, Codex/Claude usage, Hyprland),
[Bitfocus Companion modules](https://bitfocus.io/connections) (generic HTTP, TCP/UDP, WebSocket, OSC, MQTT, Home Assistant, OBS, Spotify, Discord).

| Concept                          | Where seen                       | Adaptation here                                                                               |
| -------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------- |
| Multi-action / sequence          | Elgato, OpenDeck, Companion      | Core composes actions with delays; each step is a plugin action call.                         |
| Toggle with state                | Elgato states, MicMute           | Every toggle action pairs with a boolean source (DND, caffeine, mic, unit active).            |
| Monitoring tile with sparkline   | nvtop, AMDGPUTop, Speedtest      | `monitor/` sampler with ring buffer source.                                                   |
| Countdown / pomodoro / stopwatch | Countdown, Pomodoro, Clocks      | Pure core plugin (Clock + PersistentState), no system binding.                                |
| Counter                          | Counter                          | Exists (`counters.ts`).                                                                       |
| Generic HTTP request / webhook   | Requests, Companion generic-http | `http/` action with Schema'd method/url/headers/body and response JSON pointer for tile text. |
| Run script with output           | OSPlugin                         | `command/` action: argv (never shell), timeout, stdout as tile text; ⚠ by default.            |
| Profile switch on focused app    | OpenDeck                         | niri `focusedWindow` source drives a deck page.                                               |
| Dial = continuous value          | Stream Deck+ dials               | Volume, power profile cycle, workspace scroll, brightness.                                    |
| Hold to confirm                  | common UX                        | Driven by the ⚠ `dangerous` flag on actions.                                                  |
| Home automation                  | Home Assistant, Govee, Hue       | P2: Home Assistant REST/WS if the owner runs it (not found on frostbit).                      |

## Implementation order

1. `dbus/` shared transport: call, get/set property, `signals` Stream (`busctl wait -N infinity`, shared), `properties` live Stream.
2. P0 domains: `power/`, `systemd/`, `notifications/`, `tailscale/`, then PipeWire events and niri actions.
3. P1: `noctalia/`, `network/`, `docker/`, `steam/`, `monitor/`, `dsh/`, `capture/`.

## Implementation status (2026-12-03)

Implemented as core plugins in `packages/linux/src/<domain>/` with fake-transport
tests through the Registry: `dbus` (shared transport), `power`, `systemd`,
`notifications`, `tailscale`, `noctalia`, `niri`, `launcher`, `steam`, `network`,
`docker`, `monitor`, then `pipewire` (default devices, mic mute), `clipboard`, `http`
(requests and JSON value tiles) and `script`. See the package README for the action and source list.

Remaining candidates: DeepSeek Harness (needs the web API token or a
headless-run design), Chrome tabs (needs a CDP port), Arr/Jellyfin
REST tiles (need API keys), Bluetooth and brightness (no hardware on frostbit),
UDisks2 mounts.
