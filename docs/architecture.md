# Architecture

systemcontrol is one Effect process that owns the Linux integrations, the
Stream Deck and every way to drive them. Everything a user can do is a plugin
operation; every surface (deck, web, CLI, MCP, HTTP) is an adapter over the
same `Registry`.

```
            ┌──────────── adapters ────────────┐
 Stream Deck   Web Studio    CLI     MCP    HTTP
 (DeckHost)   (BrowserHost)  (effect/cli) (McpServer) (HttpRouter)
      │            │ RPC/ws    │        │      │
      └──── Deck engine ───────┴────────┴──────┘
                      │
                 core Registry  ◄── Plugin layers (linux/*, deck, …)
                      │
                 core Store  ◄── memory | files | any KeyValueStore
```

## Packages

| package                     | owns                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@systemcontrol/core`       | `Action`, `Source`, `Plugin`, `Registry`, `Face`, `Store`, adapters `Cli`, `Mcp`, `Http`. No platform code beyond Effect.                                    |
| `@systemcontrol/linux`      | Domain services (one folder per domain: `dbus/`, `systemd/`, `power/`, `audio/`, …) and their plugins (`<domain>/plugin.ts`).                                |
| `@systemcontrol/streamdeck` | Device drivers and hot-plug, the deck engine, `DeckHost` (effect/ui → Takumi), the shared deck views, the Studio web app and the `systemcontrol` executable. |

## Plugins

A plugin is a contract plus a Layer (see `packages/core/src/contract/Plugin.ts`):

- **Action**: an operation with Schemas for input, output and typed error,
  `danger: 'confirm'` when adapters must ask first.
- **Source**: live data as a Stream of Schema values for an input. The Registry
  shares one subscription per (source, input), dedupes, reports
  `Unavailable` on failure and retries.
- **Face**: a source may `present` its value as a `Face` (icon, title, value
  text, tone, progress). Faces are plain data, so a deck key, the web preview
  and a terminal show the same thing. An action may name the source that
  reflects it (`feedback`), so a toggle tile shows its state without setup.

Adapters list the catalogue and call `Registry.invoke` / `Registry.watch` with
JSON; Schemas validate at the edge. Nothing in an adapter knows a plugin.

### Expanding what other plugins show

Plugins don't name each other. A face can say what it is `about` (the mixer's
slot: the app behind it), and a plugin can declare an `Expand`: a source whose
panel shows such a thing, with a handler that recognises it (`about` → the
source's input, or none). The Registry fills a face's `opens` with the first
expander that recognises it, so tapping the slot opens that panel. The audio
plugin says "this slot is Spotifast"; the media plugin recognises Spotify,
Spotifast and any MPRIS player and expands them into `media.now-playing`.
The mixer also asks the Registry which apps expand, so a tap on such an app's
slot expands it across the mixer (see below).

### Presets

A plugin also offers ready-made tiles (`Preset.make` in
`packages/core/src/contract/Preset.ts`): a key or a dial, a `config` Schema of
what the user sets per tile, and a `tile` function from that config to the
tile's bindings, made of the plugin's own actions and sources. The Studio lists
them in the library; dropped on a key or a dial they are saved as
`{ preset: { id, config } }`, possibly incomplete. The engine resolves each one
with Effect's `Config.schema` over `ConfigProvider.fromUnknown(config)`, falling
back to the app's configuration provider (the environment), so a plugin can
take a default from there. A tile whose config doesn't resolve shows “Set up”
and runs nothing; the inspector shows a form generated from the config Schema
and the tile goes live as soon as its config is complete. Bindings set on the
tile itself override the preset's.

A preset can also take the whole touch strip (`surface: 'strip'`): given the
deck's dial count it returns one binding set per dial, and a page that sets it
as its `strip` lets that plugin run the strip like an app; a dial set on the
page overrides it there. A strip app styles its own regions with its plugin's
scoped `styles` (the audio plugin's Mixer draws full-height rounded segments).

### The touch screen

The screen is a row of regions (`Strip.Region` in
`packages/core/src/contract/Strip.ts`), each as wide as some dial segments:
a face, or a source's panel across its width, with its own touch gestures.
The knobs are the dials' own and stay where they are. Who decides the regions:

- **No app**: the deck, as the official deck does: a segment per dial,
  showing that dial; a tap runs `touch`, else opens the panel the face
  offers (`deck.show-panel` over free segments next to it), else presses
  the knob.
- **A strip app** that lays the screen out (its preset's `screen`): a source
  of its plugin streams the regions, and the deck draws exactly those, with
  only the gestures the app gave them. The app may draw anything: one region
  across the whole screen, panels, segments of its own.

Either way, a panel opened with `deck.show-panel` (from a key, say) lies over
whatever it covers until tapped. The deck draws each region as one surface
(`screen:<from>:<span>`) and sends a touch to the region under it; it knows
nothing of what an app does with its screen.

The audio Mixer is such an app (`audio.mixer-screen`). A tap on an app that
another plugin shows in full (`audio.expand`) moves it to the last app slot,
next to Master, so the knob under it turns it, and its panel covers its slot
and every free one. The other apps keep the slots before it; one that starts
playing takes a slot and the panel shrinks, so the panel never hides an app.
A tap on the panel (`audio.collapse`) brings the mixer order back.

## Persistence

`Store.document(key, schema)` gives a typed document with `get`, `set`,
`modify` and `changes`. The backend is one Layer: memory (tests), atomic JSON
files (default, `$XDG_STATE_HOME/systemcontrol`), or any Effect
`KeyValueStore`. The profile, the navigation stack, plugin settings and
counters all live there, so a restart or a replug restores the deck as it was.

A profile can be shared as a file (`ProfileFile` in
`packages/streamdeck/src/profile/ProfileFile.ts`): the profile, the deck it was
made on and the plugins it uses. `deck.export-profile` and
`deck.import-profile` do it from the CLI, MCP or HTTP; an import says what won't
work here (plugins not installed, keys beyond the deck) and saves anyway, since
unknown tiles only show "Unavailable". The Studio's Settings → Storage exports
the saved profile and imports a file into the draft, applied with ✓. Plugin
settings from the environment and secrets are never in it.

## Deck engine and rendering

The deck is an effect/ui application. Components are the state machines:
Schema'd Model, messages and a pure `update`; side effects are Commands
(`RunAction`, `OpenPage`) and Subscriptions (device input, faces).

- `DeckController` (server) owns navigation and gesture recognition
  (press / hold / double press, with timers as Commands). Its view is
  `DeckView`.
- `DeckView` draws the current page: a `DeckKey` per key, a `DeckKnob` per
  dial, and the touch screen's regions as `DeckScreen` (a face) or
  `DeckPanel` (a panel).
- On the server it is mounted on `DeckHost`, an effect/ui `Renderer.Host`
  that keeps a node tree. The renderer's own mutations (`setAttr`,
  `setText`, inserts, removals) mark the surface they land on, so each commit
  publishes just the surfaces that changed, as one batch, with no comparing of
  whole trees. Hardware input is dispatched to the key elements' handlers,
  like a click in a browser.
- `Painter` keeps the latest frame of each surface waiting (one that changes
  again while the deck is busy is drawn once), rasterises a batch in parallel
  with Takumi, and writes only what the device doesn't already show: a key
  whose pixels didn't change is skipped, and the touch strip, which takes any
  rectangle, gets only the columns that differ. Surfaces reach Takumi as
  HTML on purpose: only its HTML reader styles an inline `svg` (the gauge
  ring) from deck.css; a node tree makes each `svg` an isolated image and
  draws no faster.
- In the browser the Studio mounts the same `DeckView` with `BrowserHost`
  from the frame the engine streams over RPC, and sends clicks back as the
  same input events. The preview and the device are two projections of one
  state, so they cannot drift.

Hot-plug: the device connection is a source. Unplugging keeps the engine
running; replugging redraws every key from the host's current tree. The
navigation stack is persisted, so a restart lands on the same page.

## Studio (web)

An effect/ui `Html` app served by Vite, talking to the engine over an
`RpcGroup` on a websocket (`StudioRpcs`): catalogue, frame, profile load/save,
input, invoke, watch. Sections: **Deck** (live preview, page list, key
inspector with a searchable action palette), **Plugins** (every plugin, its
actions and sources, run an action from its generated form), **Activity**
(invocations and failures), **Settings** (device, storage).

## Observability

Traces, metrics and logs go out over OTLP/HTTP when the standard variables ask
for them; otherwise nothing leaves the process. The host sets them, for
example:

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4319
OTEL_TRACES_EXPORTER=otlp OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
```

- Service `systemcontrol` (every command; `systemcontrol.command` says which)
  and `systemcontrol-studio` (the browser). The Studio posts to `/otlp/v1/*`
  on the engine, which relays to the same collector and drops what it has
  nowhere to send.
- Traces: every action run is a span (`invoke <id>`), under the HTTP, MCP or
  Studio RPC request that asked for it. Child processes (`pactl`, `busctl`…)
  are spans of that run, but only inside one, so polls trace nothing
  (`core/src/telemetry/Telemetry.ts`).
- Metrics: actions run and how long they take (`systemcontrol.invocations`,
  `systemcontrol.invocation.duration`), source updates and failures, sources
  watched, processes started, the deck's render loop (`deck.frames`,
  `deck.raster.duration`, `deck.write.duration`, `deck.inputs`) and the
  process (memory, CPU, event-loop utilization).
- Logs: Effect logs, correlated with their trace. A failing source logs once
  per outage; its retries are counted.

## Testing

- core and linux: `@effect/vitest` with fake transports.
- components: `Story` for update rules (`Story.explore` for orderings),
  `Scene` for views, `Play` on `TestHost` for wired behaviour.
- end to end: the engine with the mock deck and an in-memory Store, driven
  through the RPC client exactly as the browser does, asserting what the
  device received; plus a Playwright-free browser run of the Studio bundle
  against that engine.
