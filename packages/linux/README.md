# System control

Effect v4 services for Linux audio, MPRIS players, Discord RPC, desktop applications and OBS. This package has
no dependency on Stream Deck, React or the Studio. Its Layers own polling,
connections, reconnection and cleanup. Consumers never start a monitor.

Import concrete modules with `.ts` extensions; there is no barrel or build step.
Node 24 executes these TypeScript sources directly with `noEmit`. Platform I/O
uses Effect's process, socket, HTTP, filesystem, clock and crypto services.

## Use a service

```ts
import { NodeRuntime, NodeServices } from '@effect/platform-node';
import { Console, Effect } from 'effect';
import { Audio, layer } from '@systemcontrol/linux/audio/audio.ts';

const program = Effect.gen(function* () {
  const audio = yield* Audio;
  yield* Console.log(yield* audio.state);
  // Only execute these when the caller actually wants to change the system:
  // yield* audio.setVolume('spotifast', 45);
  // yield* audio.setMuted('spotifast', true);
});

NodeRuntime.runMain(program.pipe(Effect.provide(layer), Effect.provide(NodeServices.layer)));
```

The scope created by providing the Layer owns the service. Closing it stops its
background tasks and in-flight operations; canceled callers also cancel their
operations. Keep the Layer at the application root for long-lived consumers.
Do not return a service from a finished scope and then use it elsewhere.

## Current API

| Service / module                  | Operations                                                                                                                                     | State                                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `Audio` / `audio/audio.ts`        | `setVolume(key, percent)`, `setMuted(key, boolean)`, `setMasterVolume(percent)`, `setMasterMuted(boolean)`, relative `change` / `changeMaster` | `state`, `snapshot`, `observe`, `refresh`; fresh compatibility reads `list`, `master`         |
| `MprisPlayer` / `mpris.ts`        | `command`, `seek`, `toggleShuffle`, `cycleLoop`; Layer takes a D-Bus name                                                                      | `state`, `snapshot`, `observe`, fresh `current`                                               |
| `Spotify` / `media/spotify.ts`    | Same playback operations; discovers Spotify / Spotifast, `forApplication(key)`, `applications`                                                 | `state`, `snapshot`, `observe`, fresh `current`                                               |
| `MediaPlayers` / `media/media.ts` | `command` selects the active controllable MPRIS player                                                                                         | `state`, `snapshot`, `observe`, fresh `current`                                               |
| `Discord` / `discord/discord.ts`  | `set('mute' \| 'deaf', boolean)`, `toggle`, `reconnect`                                                                                        | `state` / `voice`, `snapshot`, `observe`, fresh `current`                                     |
| `Desktop` / `desktop/desktop.ts`  | `open(target)` launches an installed desktop ID or focuses its existing window; `status(target)`, `refresh`                                    | `snapshot`, `observe`, `focused`, `focusChanges`, installed `applications`; niri window state |
| `Obs` / `obs/obs.ts`              | `request(requestType, requestData)` via obs-websocket 5                                                                                        | `state`, `snapshot`, `observe`; connected or typed unavailability                             |

`state` fails with a typed `AudioError` or `IntegrationError` when unavailable.
`snapshot` returns an Effect `Result`, and `observe` emits the current Result
followed by changes, including unavailability and recovery. Streams broadcast
to independent subscribers with a sliding buffer of 64 replaceable snapshots.
Reads of cached state do not change the system. Explicit commands are serialized
per service. App volume is bounded to 200%, Master to 150%; channel balance and
stream identities are preserved. Absolute mute applies to every current stream
of an application, including mixed mute states.

`Audio` reads PipeWire-Pulse every 500 ms and broadcasts externally changed app
volumes and mute states through `observe`, including changes made from the Linux
tray. Consumers share this snapshot rather than starting their own system polls.
Manual and periodic refreshes serialize so a delayed read cannot replace a newer
snapshot. Observing does not write volumes back to the system.

The primary APIs are the service classes and their Layers. The lower-level
protocol factories remain available for transport tests and advanced composition;
they are not the managed service API.

## System plugins

One folder per domain. `<domain>/<domain>.ts` holds the Effect service, its
Schemas and errors; `<domain>/plugin.ts` exports the `@systemcontrol/core`
`plugin` definition and its `layer` (requires the domain service and `Registry`).
Each service has `layer` (live) and, when it has collaborators,
`layerWithoutDependencies` for tests. Live layers need `NodeServices.layer`.
Research and candidates: [system integrations catalog](../../docs/system-integrations-catalog.md).

| Plugin          | Mechanism                                                               | Actions (⚠ = `danger: 'confirm'`)                                                                                 | Sources                                                    |
| --------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `power`         | logind, power-profiles-daemon (D-Bus), Noctalia lock                    | `lock`, `suspend`⚠, `hibernate`⚠, `reboot`⚠, `poweroff`⚠, `set-profile`, `cycle-profile`                          | `profiles`, `session`, `capabilities`, `inhibitors`        |
| `systemd`       | systemd1 on the system and user buses, journalctl                       | `start`, `stop`⚠, `restart`⚠, `reload`, `toggle`⚠ (`{ scope, unit }`)                                             | `unit`, `units`, `logs`                                    |
| `notifications` | freedesktop Notifications + Noctalia `GetNotifications`, `noctalia msg` | `notify`, `dismiss`, `invoke`, `dismiss-all`, `clear-history`⚠, `set-dnd`, `toggle-dnd`                           | `active`, `dnd`                                            |
| `tailscale`     | `tailscale` CLI                                                         | `up`, `down`⚠, `toggle`⚠, `set-exit-node`                                                                         | `status`, `peer`                                           |
| `noctalia`      | `noctalia msg`                                                          | caffeine, night light, `change-wallpaper`, `toggle-panel`, `toggle-bar`, `screenshot`, `screens`, keyboard layout | `nightlight`, `status`, `wallpaper`                        |
| `niri`          | `niri msg --json event-stream`, `niri msg action`                       | focus workspace/window, `close-window`⚠, fullscreen, floating, overview, `screenshot`, monitors off, `action`     | `workspaces`, `workspace`, `windows`, `focused-window`     |
| `launcher`      | `xdg-open`                                                              | `open-url` (any scheme: web UIs, `steam://`…)                                                                     |                                                            |
| `steam`         | Steam manifests (VDF), `steam://` links, niri `steam_app_<id>` windows  | `launch`, `open`                                                                                                  | `library`, `running`, `game`                               |
| `network`       | NetworkManager D-Bus signals, `nmcli`                                   | `up`, `down`⚠, `toggle`⚠, `set-wifi`                                                                              | `status`, `connections`, `connection`                      |
| `docker`        | `docker ps`, `docker events`                                            | `start`, `stop`⚠, `restart`⚠, `toggle`⚠                                                                           | `containers` (per compose project), `container`            |
| `monitor`       | `/proc`, `/sys/class/hwmon`, amdgpu sysfs                               |                                                                                                                   | `usage`, `cpu`, `memory`, `gpu`, `temperature`, `network`  |
| `pipewire`      | `pactl` (PipeWire's PulseAudio server), `pactl subscribe`               | `set-default`, `cycle-default`, `set-muted`, `toggle-muted` (`{ kind: 'sink' \| 'source' }`)                      | `devices`, `default`                                       |
| `clipboard`     | `wl-paste --watch`, Noctalia clipboard IPC                              | `copy`, `clear-history`⚠                                                                                          | `text`                                                     |
| `http`          | Effect `HttpClient`                                                     | `get`, `request`⚠ (POST/PUT/PATCH/DELETE, text or JSON body)                                                      | `json` (`{ url, path?, title?, headers?, everySeconds? }`) |
| `script`        | `Command.exec`, literal argv, no shell                                  | `run`⚠ → `{ exitCode, stdout, stderr }`                                                                           |                                                            |
| `audio`         | `pactl` (PipeWire-Pulse), polled every 500 ms                           | `set-volume`, `adjust-volume`, `set-mute`, `toggle-mute` (`{ target }`: `master` or an app key)                   | `streams` (per-app mixer), `output`, `volume`              |
| `media`         | MPRIS over `busctl`; `{ player }`: `active`, `spotify` or a bus name    | `play-pause`, `play`, `pause`, `stop`, `next`, `previous`, `seek`, `toggle-shuffle`, `cycle-loop`                 | `now-playing` (album art), `players`, `shuffle`, `loop`    |
| `discord`       | Discord local RPC (IPC socket, OAuth)                                   | `toggle-mute`, `toggle-deafen`, `set-mute`, `set-deafen`, `reconnect`, `share-screen`, `configure`, `authorize`   | `voice`, `mute`, `deafen`, `connection`                    |
| `obs`           | obs-websocket 5                                                         | record/stream/virtual camera/replay start, stop, toggle (`stop-stream`⚠, `toggle-stream`⚠), `set-scene`, …        | `status`, `recording`, `streaming`, `scene`, `scenes`, …   |
| `desktop`       | XDG desktop entries and icons, `niri msg`, `gio launch`                 | `open-app` (focus or launch)                                                                                      | `app`, `apps`, `windows`, `active-window`                  |
| `appearance`    | `noctalia msg theme-mode-set`, `gsettings` color-scheme                 | `toggle-theme`, `set-theme`                                                                                       | `theme`                                                    |
| `notes`         | core `Store` documents, Handy dictation                                 | `read`, `create`, `save`, `append`, `start-dictation`, `stop-dictation`                                           | `note`, `dictation`                                        |
| `counter`       | core `Store` document                                                   | `increment`                                                                                                       | `value`                                                    |
| `openai`        | Codex CLI, dot call and talk bridges                                    | `run-prompt`, `transform-text`, `transform-selection` (+ translate/correct/rewrite), dot call/hang up/talk        | `codex-busy`, `dot-call-status`                            |

`plugins.ts` composes every plugin of this package (including the application
plugins from `runtime.ts`) as `layer({ discordConnectionFile })`, and lists their
definitions as `plugins`. It needs the platform services (`NodeServices.layer`,
`SecureRandom`, `Digest`), the core `Registry` and `Store`, the only persistence:
notes and counters are `Store.document`s. Missing tools do not fail the build: `test/plugins.test.ts` builds it on fake
platform services where every spawn fails, and sources report `Unavailable`.

Shared building blocks:

- `process/command.ts`: `Command`, the only process boundary (`run` with timeout, `lines`
  for long-running processes killed when the stream stops). Tests replace it with
  `test/command-fixture.ts`.
- `dbus/dbus.ts`: `Dbus` over `busctl --json`: `call`, `get`, `getAll`, `set` (with
  polkit `interactive`), `signals` and `properties`. Signals use
  `busctl wait --limit-messages=infinity`, which registers a plain match and works
  unprivileged on the system bus, unlike `busctl monitor`; one process per match is
  shared by every subscriber. `properties` reads `GetAll` and folds `PropertiesChanged`,
  re-reading invalidated properties. `monitor` observes session-bus method calls
  such as `Notify`, which have no signal.

Sources emit their current value, then changes; the core `Registry` shares, dedupes
and retries them. Where a backend has no change feed the source polls while observed:
Noctalia state and Do Not Disturb every 2 s, Tailscale every 5 s (one poll shared by
`status` and `peer`), the system monitor every 2 s, systemd units every 15 s as a
backstop because systemd only broadcasts unit changes while some client subscribed.
Host-specific values (units, URLs, peers, containers, games) are inputs, never code.
Tailscale mutations require the user to be the tailscaled operator
(`tailscale set --operator=$USER`, or `services.tailscale.extraSetFlags` on NixOS).

## Compose once

`runtime.ts` exports the live services behind each plugin of the table above that
has collaborators: `audio`, `media`, `discord(connectionFile)`, `obs`, `desktop`,
`appearance`, `notes`, `counters`, `openai`, e.g.
`AudioPlugin.layer.pipe(Layer.provide(Runtime.audio))`. Together they need the Node
platform services, `Command` and the core `Store`. The live implementation
needs `pactl`, `busctl`, the desktop session bus and the usual Node platform services.
Desktop additionally uses `niri` and `gio`; `DesktopBackend` is replaceable on another
desktop or in tests. `Desktop.serviceLayer` consumes that boundary. Desktop state
represents windows, including exact app IDs and `StartupWMClass`, rather than guessed
process names. Discovery follows XDG precedence and never evaluates desktop `Exec`
as a shell command. Its polling fiber ends with the service scope; launched GUI apps
remain independent of that scope.

OBS is opt-in via `Obs.layer` instead of starting in the shared default runtime.
It uses `STREAMDECK_OBS_URL` (default `ws://127.0.0.1:4455`) and a redacted
`STREAMDECK_OBS_PASSWORD`. It acquires a stable API immediately, even when OBS is
offline, reconnects after a failed session with a one-second delay, and revokes
operations on scope close. Offline requests fail with `IntegrationError`; rejected
requests do not disable the service. Initialization/reconnection sends only protocol
identification, never recording, streaming or camera commands. Tests can use
`Obs.serviceLayer(options)` with a fake `JsonSocket`.
Providing the same Layer object once at a root scope shares its instances;
Effect memoization does not create a singleton between separate processes.

The Studio builds this runtime once and its presentation plugins reuse it. A
presentation plugin can be disabled without closing the shared system service.
Outside that runtime, plugins can still acquire their own scoped service.

## Discord credentials

`Discord.serviceLayer(optionsEffect)` accepts an application client ID and a
`Redacted` access token, with an injectable `DiscordTransport`. `Discord.layer`
uses an optional `DiscordConnection` service or the existing
`STREAMDECK_DISCORD_CLIENT_ID` / `STREAMDECK_DISCORD_ACCESS_TOKEN` environment
variables. Existing environment names and saved mode-0600 OAuth files remain
compatible. The `make(path)` factory in `discord-connection.ts` takes the path from its caller; the
library does not assume a Studio profile location. Authorization remains an
explicit action. Starting the service never mutes, deafens or starts sharing.

The stable service survives disconnects. IPC events update voice state; a
read-only poll recovers missed events. Failed sessions release their socket and
retry after one second. Currently configuration and protocol failures share the
typed `IntegrationError`; finer failure categories belong to the next phase.

## Tests and next phases

`pnpm check` includes this package's Oxlint/Oxfmt, TypeScript and Vitest checks.
Tests inject `Pactl`, `MprisTransport` and `DiscordTransport`; no real playback or
account is needed. They cover external state changes, exact setters, concurrent
writes, reconnects, shared Layers, cancellation and scope cleanup, plus existing
OAuth/IPC tests.

Plugin tests go through the core `Registry` (`invoke`, `watch`, `face`) and use
`Store.layerMemory` for persistence. This package has no executable: the
`systemcontrol` command (`systemcontrol audio streams`, …) is the core CLI adapter
over these plugins.

## Text transformation and selection

`TextTransform.layer` offers `transform({ text, prompt })`; inject `TextModel` into
`TextTransform.serviceLayer` to use another backend. The default Codex adapter uses
existing CLI authentication, `gpt-6-luna`, ephemeral structured output and scoped
process/temp-file cleanup. `STREAMDECK_CODEX_MODEL` and `STREAMDECK_CODEX_COMMAND`
are optional overrides. It disables discovered MCP servers and shell/apps/plugins
for each call and never changes global Codex settings. Selected text travels through
stdin, not command arguments, profiles or logs.

`TextSelection.layer` offers `transform(prompt, output?)` for the current editable
Wayland selection. Its `serviceLayer` accepts `SelectionBackend` and `TextTransform`.
The default boundary needs `niri`, `wl-paste`, `wl-copy`, `wtype` and `codex` on PATH.
It reads PRIMARY, checks window/selection identity before replacement, then pastes
through Ctrl+V with a scoped clipboard publisher. The result stays on the clipboard.
The caller must keep the editable selection active; read-only selections and
applications without PRIMARY/conventional paste support are unsupported. It cannot
identify caret changes that do not alter PRIMARY within the same window. Calls are
serialized by rejection, never queued against a later selection. Scope closure
cancels pending work and revokes the retained API.

## System appearance

`SystemAppearance.layer` in `appearance/appearance.ts` exposes `set('dark' | 'light')`,
`toggle`, `state`, `snapshot`, `observe` and `refresh`, independently of USB.
Commands serialize against a fresh desktop read. The scoped one-second monitor
follows external preference changes, publishes typed unavailability/recovery and
stops on scope close; retained operations are revoked. Acquiring or observing the
service never changes the theme.

The default backend calls `noctalia msg theme-mode-set dark|light`, allowing
the shell to manage its own palette/templates, then publishes
`org.gnome.desktop.interface color-scheme` through `gsettings`. Desktop portals
expose this as `org.freedesktop.appearance/color-scheme` for applications following
the system preference. Applications with a forced theme keep that override. The
standard `default` preference resolves to light. No per-app settings or global
Nix configuration are rewritten.

`STREAMDECK_APPEARANCE_BACKEND=gsettings` selects preference-only control for a
desktop without Noctalia. Tests or other desktops can inject `AppearanceBackend`
into `SystemAppearance.serviceLayer`. This optional service is acquired by the
appearance plugin only when enabled, unless explicitly shared by its caller.

## Saved Codex prompts

`CodexPrompt.layer` in `openai/codex-prompt.ts` provides `run({ prompt, directory, access })`
and a read-only `busy` Effect, without a Stream Deck or selection dependency.
Inject `CodexBackend` into `CodexPrompt.serviceLayer` for another transport or tests.
Acquisition never executes a prompt. The service rejects overlapping requests;
caller cancellation or scope close interrupts the job, releases its lock and
revokes retained operations. Executed project edits remain on disk.

The CLI backend sends the exact prompt on stdin, uses the selected absolute cwd
and Codex `read-only` or `workspace-write` sandbox, and returns the final response.
An empty cwd creates a temporary directory and only permits read-only execution.
It reuses CLI authentication and the text adapter's command/model environment
overrides. Jobs are ephemeral, bounded to ten minutes, with no detached process;
output/temp files belong to the job scope. MCP/app/plugin integrations are disabled
per invocation using the same configuration boundary as the selection adapter.

## Local notes and speech

`Notes.layer(namespace = 'notes')` from `notes/notes.ts` provides `read(id)`,
`ensure(id, title)`, `save({ id, title, body, expectedRevision })`, `append(id, text)`
and `changes(id)`. Each note is the core `Store` document `notes/<id>`, so the
Store's backend (memory, files, any `KeyValueStore`) decides where it lives. IDs are
validated and mutations serialize per note; a stale save returns `NoteError` with
status 409. Pure schemas live in `notes/contract.ts`.

`Speech.layer` from `notes/speech.ts` provides `capture(target, released)` and `activity`.
The release Effect stops capture and starts transcription. Activity identifies the
target note and phase (`idle`, `recording`, `transcribing`); overlapping jobs fail
instead of queuing microphone access. The owning scope or caller can interrupt
the complete job, including its child processes and temporary WAV directory.
`Speech.serviceLayer` accepts an injected `SpeechBackend` for another transcriber
or tests without a microphone.

The existing local Handy CLI transcribes 16 kHz mono WAV files. Defaults are
`pw-record` and `handy`, with Handy's selected installed model. Optional environment
overrides: `STREAMDECK_RECORDER_COMMAND`, `STREAMDECK_TRANSCRIBE_COMMAND` and
`STREAMDECK_TRANSCRIBE_MODEL`. These are executable paths/model IDs, never shell
fragments. No recording begins when the Layer is constructed. Tests exercise
gesture arbitration, concurrent saves, cancellation and fake recorder/transcriber
processes; the real Handy command was smoke-tested with synthetic silent audio.

## Dot call control

`DotCall.layer` in `openai/dot-call.ts` offers `call`, `hangup`, `toggle`, `state`,
`snapshot`, `observe`, `refresh` and `view` (status plus `elapsedSeconds`). Inject
`DotCallBackend` into `DotCall.serviceLayer` to bind a real client API. Every read
and command response is validated. Acquisition, observation and refreshing never
start calls. Controls serialize and read fresh state; `call` is idempotent,
`hangup` targets the current call ID, and an idle hangup is a no-op. Offline state
is typed and recoverable. A scoped one-second poll follows external changes.
The timer uses the actual connection timestamp, never the button-press time.

The default adapter is **unconfigured**: the installed OpenAI app has no identified
external control/status interface. It reports unavailability without failing
plugin activation. Custom adapters can configure all three JSON argv environment
variables: `STREAMDECK_DOT_CALL`, `STREAMDECK_DOT_HANGUP`, `STREAMDECK_DOT_STATUS`.
Each command must return one of these objects on stdout:

```json
{"phase":"idle","callId":null,"startedAt":null}
{"phase":"connecting","callId":"call-123","startedAt":null}
{"phase":"active","callId":"call-123","startedAt":1792010000000}
{"phase":"ending","callId":"call-123","startedAt":1792010000000}
```

`startedAt` is Unix milliseconds from the actual connection, required when active.
The status command must be read-only. The hangup command receives the expected
call ID appended as one literal argv argument; the adapter must refuse to hang
up a different/replacement call. Commands finish promptly (five-second timeout)
and their processes are scoped. The service never fabricates a connected state
or confirmed hangup after a failed command. These bridges are extension points,
not provided OpenAI executables.

Closing the service stops its monitor and revokes retained operations. Calls are
owned by the external application and survive observer/plugin shutdown; only an
explicit hangup changes that lifecycle. This differs from hold-to-talk's temporary
capture session. No audio processing, microphone permissions, credentials or
private OpenAI app storage are managed by this service.

## Counters

`Counters.layer(key)` keeps every counter in one core `Store` document
(`plugins/counter/state.v1`, shape `{ [id]: { start, count, version? } }`).
`increment(id, start, version?)` persists before publishing the new count, and
`changes` streams it. A counter restarts from `start` when its start or version
changes, so a reconfigured tile never revives an older value.
