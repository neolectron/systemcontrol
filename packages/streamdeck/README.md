# @systemcontrol/streamdeck

The Stream Deck engine, the Studio and the `systemcontrol` executable. See
[the architecture](../../docs/architecture.md) for how it fits with the
plugins.

| folder       | what                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/device` | The USB boundary (`Driver`: HID or the in-memory `Mock`) and `Deck`, which reconnects on its own and publishes the layout and the connection.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/deck`   | The deck as effect/ui components: `DeckView` (a page of keys and dials), `DeckKey` and `DeckDial`, the gesture state machines (rules shared in `Gesture.ts`): keys tap, hold, double press and release; knobs turn, push-turn, press, hold, double press and release; the screen above each knob taps, double taps, long presses and swipes. The device and the browser feed them the same pointer and key events. `Profile`, `DeckState` (profile and navigation in the Store), `DeckBackend` (what the views need, local or over RPC) and `Legacy` (the one-time import of the old Studio profile). |
| `src/render` | `DeckHost`, an effect/ui host that keeps the view tree in memory and publishes the HTML of each key that changed, and `Raster` (Takumi).                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/engine` | `Painter` (mounts `DeckView` on `DeckHost`, draws changed keys, repaints after a replug, routes hardware input) and the `deck` plugin (pages, brightness, connection).                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/studio` | The RPC contract and server, the browser client, and the editor's pure helpers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/ui`     | Shared drawing: `faceView` and lucide icons, identical on the device and in the browser.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `web`        | The Studio app (effect/ui `Html`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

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

- `deck.test.ts`: hot-plug (unplug, writes dropped, replug).
- `deck-key.story.test.ts`, `deck-dial.story.test.ts`: the gesture state machines.
- `engine.test.ts`: end to end on the mock deck: presses, faces, dials,
  every knob and touch-screen gesture, navigation, replug repaint and restart
  restore.
- `legacy.test.ts`: the old profile import.
- `studio-*.test.ts`: the Studio, down to `studio-e2e.test.ts`, which drives
  the whole app over a real websocket against the real engine.
