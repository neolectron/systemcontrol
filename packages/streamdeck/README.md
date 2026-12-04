# @systemcontrol/streamdeck

The Stream Deck engine, the Studio and the `systemcontrol` executable. See
[the architecture](../../docs/architecture.md) for how it fits with the
plugins.

Each folder holds its code and, beside it, its tests (`*.test.ts`).

| folder               | what                                                                                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/device`         | The USB boundary (`Driver`: HID or the in-memory `Mock`) and `Deck`, which reconnects on its own and publishes the layout and the connection.                                                                                                                              |
| `src/surfaces`       | What the deck shows, as effect/ui components: `DeckView`, `DeckKey`, `DeckDial` and `DeckPanel` (the gesture state machines, rules in `Gesture.ts`), the drawing (`FaceView`, `PanelView`, `Knob`) and `deck.css`, the one stylesheet the device and the Studio draw with. |
| `src/profile`        | `Profile` (pages, keys, dials and their bindings) and `DeckState` (the profile and the current page in the Store, the open panel in memory).                                                                                                                               |
| `src/engine`         | The running deck: `Painter` (the one live deck view, drawn on the device and mirrored by the Studio), `DeckHost` and `Raster` (Takumi), `DeckStyle` (deck.css plus scoped plugin styles) and the `deck` plugin.                                                            |
| `src/studio/rpc`     | The Studio's websocket contract, its server in the engine and its client in the browser.                                                                                                                                                                                   |
| `src/studio/editor`  | Pure helpers of the editor: profile edits, forms from JSON Schema, catalogue search.                                                                                                                                                                                       |
| `src/studio/screens` | The Studio app (effect/ui `Html`): the live deck mirror, the editor, plugins, activity and settings.                                                                                                                                                                       |
| `src/main.ts`        | The `systemcontrol` executable: the service, the CLI and MCP.                                                                                                                                                                                                              |
| `web`                | The browser entry, the Studio's own stylesheet and the Vite config.                                                                                                                                                                                                        |

## Run

```bash
node src/main.ts studio                 # the deck + http://127.0.0.1:3900 (state in ~/.local/state/systemcontrol)
node src/main.ts studio --mock          # an in-memory deck and state
node src/main.ts plugins                # every system plugin operation
node src/main.ts <plugin> <operation>   # run one, e.g. `media play-pause --player spotify`
```

The CLI runs the system plugins in its own process. The `deck` plugin lives in
the service that owns the device; reach it through the service's MCP endpoint
or HTTP API (`curl -X POST 127.0.0.1:3900/api/actions/deck.open-page -d '{"page":"music"}'`).

`pnpm dev` runs the engine with the mock deck on port 3900; `pnpm dev:web` serves
the Studio with hot reload on 3901, proxying `/rpc`, `/api` and `/mcp`.
`pnpm build` builds the Studio into `web-dist`, which `studio --production`
serves.

## Write a deck-aware plugin

Nothing here is specific to a plugin: a key binds any action
(`{ action, input }`) and shows any face. A source becomes a good key by
defining `present`; a toggle by naming the source that reflects it in
`feedback`. Dial `turn` bindings receive the rotation as `delta` merged into
their input, so an action with a `delta` field (such as `audio.adjust-volume`)
works on a dial as is.

## Tests

- `device/Deck.test.ts`: hot-plug (unplug, writes dropped, replug).
- `surfaces/*.story.test.ts`: the gesture state machines.
- `surfaces/parity.test.ts`: every kind of surface drawn by Takumi and by
  Chromium inside the Studio must match, and the Studio's CSS may not touch
  the deck (needs `CHROMIUM`, set by the dev shell and the Nix build).
- `engine/Engine.test.ts`: end to end on the mock deck: presses, faces, every
  knob and touch-screen gesture, panels, plugin styles, the Studio mirror,
  replug and restart.
- `studio/studio.e2e.test.ts`: the whole Studio over a real websocket against
  the real engine.
