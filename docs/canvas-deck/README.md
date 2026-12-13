# Prototype: the deck drawn with effect-ui-canvas and yumcss

An evaluation branch (`feat/canvas-deck`), not a decision. The deck's surfaces
are drawn by [effect-ui-canvas](https://github.com/neolectron/effect-ui-canvas)
(Yoga, Skia, damage rectangles) and styled only with `yumcss/canvas`
`createCss` styles, instead of HTML + deck.css + Takumi. The current engine is
untouched; the canvas one sits beside it in `packages/streamdeck/src/canvas/`
so both can be measured on the same machine.

## What changed

- **One state machine, two views.** `DeckKey`, `DeckScreen`, `DeckPanel`,
  `DeckKnob` and `DeckView` are now effect/ui `logic` (Model, messages,
  `update`, subscriptions, queries) plus an `Html.component(logic)` view. The
  canvas views are `Canvas.component(logic)` over the same logic, so gestures,
  holds, double presses, push-turns, failures and the strip layout are shared,
  not ported.
- **Looks** (`canvas/Looks.ts`): deck.css translated to yumcss style objects
  (tones, activity states, face, icon, value/title lines and their scroll,
  progress bar, load fill, artwork with band and badge, gauge ring, screen
  segments, panels with art, progress and detail, the knob gauge over a panel).
  Each merge of styles is lowered once and kept (`style(...)`).
- **Faces and panels** (`canvas/CanvasFace.ts`) are small components of their
  own, because they read what the shared logic doesn't query: the plugin's
  looks and picture bytes (`canvas/Queries.ts`: `ImageBytes` decodes `data:`
  URLs or downloads remote art; `PluginLooks` follows the Registry). Icons are
  lucide shapes joined into one `path` (`canvas/IconPath.ts`).
- **One canvas, surfaces as regions** (`canvas/CanvasDeck.ts`,
  `canvas/CanvasPainter.ts`): the 9 × 4 key grid (1008 × 448) and the
  1200 × 100 strip under it. Each frame's damage rectangles say which keys to
  send whole and which strip columns to write (then trimmed to the columns that
  really differ, as today). A replug sends what the canvas holds: nothing is
  drawn again.
- **Input**: key presses and strip taps go through the canvas's own
  hit-testing (`host.pointer`); cancels, long presses, swipes and knob turns are
  fired at the surface's element directly (see gaps).
- **Plugin styles**: a plugin can now ship `looks` next to `styles`
  (`core/contract/Looks.ts`): rules of CSS property objects for its face box,
  matched on `look`, `gauge`, `activity` and `surface`, lowered by yumcss.
  The audio mixer's rounded segments and the demo plugin's lamp colours are
  ported this way. Panels take only rules naming their `look`.
- **Text widths** (scrolling) are measured by Skia with the canvas's fonts
  (`canvas/Measure.ts` stands in for `Raster.measure`).

## Tests

- `canvas/CanvasEngine.test.ts`, on the mock deck: presses, a face change
  writes key 0 and only the strip columns of the segment showing the same
  source, the dial dims the backlight, navigation, replug sends all 36 keys and
  the whole strip, restart lands on the saved page; **the fresh-draw oracle**
  (panels opening and closing over the strip, partial strip writes, then a fresh
  engine on the same state: every key and the whole strip equal byte for byte);
  every knob and touch gesture, a face opening its panel and a tap closing it;
  a plugin's `looks` colour only its own key.
- `canvas/visual.test.ts`: ten surfaces drawn by Takumi and by the canvas.
  `WRITE_DOCS=1` writes the side-by-side images here.
- `canvas/bench.test.ts` (`BENCH=1`): the numbers below.

## Visual difference vs Takumi

Left Takumi, middle canvas, right the difference (red where a channel differs
by more than 32/255), ×2.

| surface              | size    | pixels differing at all | differing by > 32/255 |
| -------------------- | ------- | ----------------------: | --------------------: |
| key-lamp-on          | 112×112 |                   5.7 % |                 2.7 % |
| key-pressed          | 112×112 |                   8.6 % |                 4.8 % |
| key-art              | 112×112 |                  54.0 % |                 4.1 % |
| key-progress-failed  | 112×112 |                  10.6 % |                 3.8 % |
| key-fill             | 112×112 |                  62.6 % |                 3.1 % |
| segment-gauge        | 200×100 |                   5.1 % |                 1.6 % |
| segment-gauge-reveal | 200×100 |                   5.0 % |                 2.4 % |
| segment-mixer-slot   | 200×100 |                   5.6 % |                 1.0 % |
| segment-unavailable  | 200×100 |                   3.9 % |                 2.9 % |
| panel-now-playing    | 800×100 |                   6.0 % |                 2.8 % |

The visible differences are almost all text sitting 1–2 px higher on the
canvas (it places text from the top of its line box) and anti-aliasing. The
high "at all" numbers for art and fill are gradients and the translucent fill
blending one level apart everywhere.

![key-lamp-on](key-lamp-on.png) ![key-art](key-art.png)
![key-fill](key-fill.png) ![key-progress-failed](key-progress-failed.png)
![segment-mixer-slot](segment-mixer-slot.png)
![panel-now-playing](panel-now-playing.png)

## Performance

Same machine (Ryzen 5 3600, 12 threads), same method, mock deck, a full page
(36 keys with icons, values, fills and progress bars; 6 gauges on the strip).
Times run from the cause (deck connected, source changed) to the last write.
Medians of 15 rounds, two runs:

| engine        | first draw | replug (36 keys + strip) | one key face changes | one strip level changes     |
| ------------- | ---------: | ------------------------ | -------------------- | --------------------------- |
| Takumi, run 1 |    53.9 ms | 14.9 ms (12.5–19.8)      | 2.7 ms, 1 key write  | 4.3 ms, 34 columns × 100 px |
| Takumi, run 2 |    53.1 ms | 21.0 ms (17.2–27.3)      | 3.3 ms, 1 key write  | 3.9 ms, 34 columns × 100 px |
| canvas, run 1 |   130.7 ms | **3.6 ms** (2.8–5.3)     | 4.3 ms, 1 key write  | 7.3 ms, 34 columns × 100 px |
| canvas, run 2 |   121.6 ms | **3.7 ms** (2.6–5.4)     | 3.3 ms, 1 key write  | 6.6 ms, 34 columns × 100 px |

- Replug is 4–6× faster: the canvas keeps its pixels, so it only reads and
  sends them. Takumi rasterises every surface again.
- Pixels written are the same: one key, and the same 34 strip columns for a
  level change (the canvas's damage columns pass through the same pixel compare
  as today before they are written).
- First draw is ~2.3× slower (yumcss lowering of every distinct style, Yoga
  over the whole deck, each path and rounded box drawn once into its own
  bitmap; a gauge is up to 37 `path` elements, see gaps; not profiled). Single updates are ~1–3 ms
  slower: an effect/ui render of the face and its ring, the canvas's frame
  hop, then the read-back. Both are far below a USB write.

## Gaps found

effect-ui-canvas:

1. **`fill: "none"` paints black.** It is set as a `fillStyle` Skia ignores,
   so the default black fills every icon. Workaround: never set `fill`.
2. **`overflow: "hidden"` clips to the rectangle, not the rounded corners.**
   The art band, the load fill, the progress fill and the artwork round their
   own corners instead.
3. **Events and lookup.** Elements take `pointerdown`, `pointerup`, `click`
   only; there is no way to fire another event (`pointercancel` on unplug,
   `contextmenu` for the strip's long press, `keydown` for knob turns) at an
   element, and `setAttr` is a no-op, so nothing names a surface. The
   prototype marks surfaces with a custom prop and walks `host.root`'s
   internals (`declared`, `events.dispatch`), with an untyped `.on`. Wanted: a
   typed custom-event vocabulary, and `host.dispatch(ref, event, payload)`.
4. **Font weights.** `NodeGraphics.layer({ fonts })` registers each file under
   an alias; with @napi-rs/canvas 1.2.1 every weight of a family then draws with
   the file registered last (titles came out bold). Workaround: one family per
   weight (`canvas/Fonts.ts`).
5. **A stroke takes one colour.** The gauge's green→red ring is up to 32 arc
   paths, each cached as a bitmap. A gradient stroke (conic) would be one.
6. **Text baseline**: text starts at the top of its line box, not centred in
   it as CSS's half-leading does: 1–2 px higher than Takumi and the Studio.

yumcss (`yumcss/canvas`):

1. **No `var()` or `calc()`.** Plugin looks can't reference the deck's palette
   (the audio looks repeat `#24262e`), and `width: calc(var(--w) - 4px)`
   became flex sizing plus margins. Design tokens (`createDesignCss`) were not
   tried.
2. **`border-radius: 50%` is refused** (the box is unknown when lowering); the
   badge computes its radius. A percentage the adapter resolves would do.
3. **`fill: none` lowers to the colour `"none"`.** The format could say "no
   fill" explicitly (or effect-ui-canvas could read it, gap 1).
4. **Lowering cost**: each `css(...)` parses CSS again; the prototype keeps a
   cache keyed by the merged objects.

systemcontrol (not done in the prototype):

- **No Studio mirror** for the canvas engine (below), and no knob drawing
  (knobs exist only for their state machines).
- CJK and emoji fallback fonts (`STREAMDECK_CJK_FONT`, `STREAMDECK_EMOJI_FONT`)
  are not registered on the canvas path.
- One canvas sized for the deck present at start; a different model needs a
  new canvas.
- `deck.raster.duration` isn't recorded (painting happens inside the canvas
  host).
- Plugins ship `styles` **and** `looks` here; adopting the canvas means
  dropping `styles` and deck.css.

## Studio impact

Today the Studio mounts the same `DeckView` as DOM from the `SurfaceNode` trees
`DeckHost` streams, with deck.css: real elements, aria labels, the input
outlines (`data-input`), and knobs drawn as SVG. The canvas host keeps no such
tree, and a canvas element tree isn't serialisable as is. Options:

1. **Stream pixels**: the engine sends each frame's patches (or each surface's
   PNG) over RPC; the Studio blits them into a `<canvas>` per surface and keeps
   sending clicks as hardware `Input`, which already works. Simple and exact,
   but the Studio loses DOM text, aria labels and its CSS-only outlines (they
   would be drawn on the canvas, or in a DOM overlay), and the knobs need a
   view of their own.
2. **Run the canvas in the browser** with `BrowserGraphics` and the same
   components: the state still lives in the engine, so the Studio would need
   the Models streamed, not a tree: a larger change to the mirror.
3. Keep the HTML views for the Studio only: two renderers of one look, which
   the parity test exists to avoid.

## Recommendation

Don't adopt now. The port is close (1–5 % of pixels visibly differ, mostly a
text baseline) and the shared logic split is worth keeping either way, but
the canvas wins only on replug (15–21 ms → 4 ms, a rare event), loses on the
first draw and slightly on updates, and costs the Studio's DOM mirror. Revisit
when effect-ui-canvas has a typed custom-event/dispatch API, rounded clipping,
`fill: none` and working font weights, and when a Studio that shows pixels is
acceptable.

## Dependencies

effect-ui-canvas and yumcss are vendored as tarballs in
`packages/streamdeck/vendor/` (`pnpm pack` of effect-ui-canvas
`feat/yumcss-format` e27f606 and yumcss `feat/canvas-backend` 0e101b79, built).
`link:` would resolve each package's own `node_modules`, and a second copy of
`effect` breaks effect/ui; tarballs share the workspace's one copy. To repin to
the published packages, in `packages/streamdeck/package.json`:

```diff
-    "@neolectron/effect-ui-canvas": "file:vendor/neolectron-effect-ui-canvas-0.1.0.tgz",
+    "@neolectron/effect-ui-canvas": "<published version>",
-    "yumcss": "file:vendor/yumcss-0.1.4.tgz",
+    "yumcss": "<published version with yumcss/canvas>",
```

then delete `packages/streamdeck/vendor/`, `pnpm install`, update `pnpmDeps`
in `packages/streamdeck/default.nix` and `nix build` (not done on this branch:
the hash is stale). `@napi-rs/canvas` 1.2.1 stays (effect-ui-canvas's Node
backend).
