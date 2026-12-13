import * as Json from '@systemcontrol/core/contract/Json.ts';
import { Canvas } from '@neolectron/effect-ui-canvas';
import { Layer, Option } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, type View } from 'effect/ui';
import { keyCount, type Layout } from '../device/Device.ts';
import {
  DeckKeyLogic,
  KeyMessage,
  keyActivity,
  lookOf as keyLook,
  RunKeyAction,
  shown as tileShown,
} from '../surfaces/DeckKey.ts';
import {
  DeckKnobLogic,
  KnobMessage,
  RunKnobAction,
  shown as dialShown,
  turnOf,
} from '../surfaces/DeckKnob.ts';
import { DeckPanelLogic, PanelMessage, TapPanel } from '../surfaces/DeckPanel.ts';
import {
  DeckScreenLogic,
  lookOf as screenLook,
  RunScreenAction,
  ScreenMessage,
  screenActivity,
} from '../surfaces/DeckScreen.ts';
import {
  DeckViewLogic,
  DeckViewMessage,
  knobFailure,
  placements,
  sameShow,
  turningOver,
} from '../surfaces/DeckView.ts';
import { geometry } from '../surfaces/Geometry.ts';
import * as Gesture from '../surfaces/Gesture.ts';
import { measured } from '../surfaces/Measure.ts';
import {
  DeckSnapshot,
  PanelView,
  StripScreen,
  SurfaceVars,
  TextWidths,
  TileFace,
} from '../surfaces/Queries.ts';
import { CanvasFace, CanvasPanel } from './CanvasFace.ts';
import * as L from './Looks.ts';
import { ImageBytes, PluginLooks } from './Queries.ts';

/** Where the device's surfaces sit on the one canvas: the keys' grid, the strip under it. */
export const canvasArea = (layout: Layout) => {
  const keys = {
    width: layout.columns * layout.key.width,
    height: layout.rows * layout.key.height,
  };
  const strip = layout.lcd ?? { width: 0, height: 0 };
  return {
    keys,
    strip: { x: 0, y: keys.height, ...strip },
    width: Math.max(keys.width, strip.width),
    height: keys.height + strip.height,
    key: (index: number) => ({
      x: (index % layout.columns) * layout.key.width,
      y: Math.floor(index / layout.columns) * layout.key.height,
      ...layout.key,
    }),
  };
};

const pluginId = (operation: string | undefined) => {
  const plugin = operation?.split('.')[0];
  return plugin === undefined || plugin === '' ? {} : { plugin };
};

/**
 * effect-ui-canvas elements take `pointerdown`, `pointerup` and `click`
 * only. The deck's state machines also take `pointercancel` (an unplug),
 * `contextmenu` (the strip's long press) and `keydown` (a knob turn), which
 * the painter fires at an element directly. The canvas vocabulary doesn't
 * type them, so they are registered through this cast.
 */
const on = <B>(builder: B, event: string, handler: unknown): B =>
  (builder as unknown as { on: (event: string, handler: unknown) => B }).on(event, handler);

/** Names an element as a surface, for the painter to find it (`key:3`, `screen:0:4`, `knob:1`). */
export const surfaceProp = 'surface';

export const CanvasKey = Canvas.component(DeckKeyLogic).make({
  view: (h, model) => {
    const { tile, index, width, height } = h.props;
    const pressed = Gesture.isDown(model.phase);
    const activity = keyActivity(model.failure, h.isRunning(RunKeyAction), pressed);
    const look = measured(
      keyLook(h.queries.face, h.queries.vars, tile, model.failure, activity),
      { width, height },
      h.queries.widths,
    );
    return on(
      h.box
        .prop(surfaceProp, `key:${index}`)
        .style({ flexGrow: 1, alignSelf: 'stretch', flexDirection: 'row' })
        .on('pointerdown', KeyMessage.PressedKey())
        .on('pointerup', KeyMessage.ReleasedKey()),
      'pointercancel',
      KeyMessage.CancelledPress(),
    ).children(
      tile === undefined
        ? h.box.style(L.emptyKey).children()
        : CanvasFace(h, {
            key: 'face',
            props: {
              look: { ...look, tick: model.tick },
              width,
              height,
              surface: 'key',
              ...pluginId(tileShown(tile)?.operation),
            },
          }),
    );
  },
});

export const CanvasScreen = Canvas.component(DeckScreenLogic).make({
  view: (h, model) => {
    const { dial, from, span, width, height } = h.props;
    const failure = model.failure ?? h.props.knobFailure ?? null;
    const down = Gesture.isDown(model.phase);
    const activity = screenActivity(failure, h.isRunning(RunScreenAction), down);
    const look = measured(
      screenLook(h.queries.face, h.queries.vars, dial, failure, activity),
      { width, height },
      h.queries.widths,
    );
    const box = h.box
      .prop(surfaceProp, `screen:${from}:${span}`)
      .style({ flexGrow: 1, alignSelf: 'stretch', flexDirection: 'row' })
      .on('pointerdown', ({ x }) => ScreenMessage.PressedScreen({ x }))
      .on('pointerup', ({ x }) => ScreenMessage.ReleasedScreen({ x }));
    return on(
      on(box, 'pointercancel', ScreenMessage.CancelledScreen()),
      'contextmenu',
      ScreenMessage.LongPressedScreen(),
    ).children(
      CanvasFace(h, {
        key: 'face',
        props: {
          look: { ...look, tick: model.tick, reveal: h.props.reveal ?? false },
          width,
          height,
          surface: 'screen',
          ...pluginId(dialShown(dial)?.operation),
        },
      }),
    );
  },
});

export const CanvasPanelSurface = Canvas.component(DeckPanelLogic).make({
  view: (h) => {
    const { from, span, show, width, height } = h.props;
    const live = Option.getOrUndefined(AsyncResult.value(h.queries.turning));
    const turning =
      h.props.turning !== undefined && live?._tag === 'Ready' ? live.value : undefined;
    const panel = (props: Omit<Parameters<typeof CanvasPanel>[1]['props'], 'width' | 'height'>) =>
      CanvasPanel(h, {
        key: 'panel',
        props: { ...props, width, height, ...pluginId(show.operation) },
      });
    return h.box
      .prop(surfaceProp, `screen:${from}:${span}`)
      .style({ flexGrow: 1, alignSelf: 'stretch', flexDirection: 'row' })
      .on('pointerup', PanelMessage.TappedPanel())
      .children(
        AsyncResult.match(h.queries.view, {
          onInitial: () => panel({ panel: { title: '…' } }),
          onFailure: () => panel({ panel: { title: 'Offline', icon: 'unplug' } }),
          onSuccess: ({ value }) =>
            value._tag === 'Ready'
              ? panel({ panel: value.value, ...(turning === undefined ? {} : { turning }) })
              : panel({
                  panel: { title: 'Unavailable', icon: 'circle-alert' },
                  note: value.message,
                }),
        }),
      );
  },
});

/** A knob has no screen: it is in the tree only for its state machine and its handlers. */
export const CanvasKnob = Canvas.component(DeckKnobLogic).make({
  view: (h) =>
    on(
      on(
        h.box
          .prop(surfaceProp, `knob:${h.props.index}`)
          .style(L.hidden)
          .on('pointerdown', KnobMessage.PressedKnob())
          .on('pointerup', KnobMessage.ReleasedKnob()),
        'pointercancel',
        KnobMessage.CancelledKnob(),
      ),
      'keydown',
      ({ key }: { readonly key: string }) => turnOf(key),
    ).children(),
});

/** One absolutely placed slot on the canvas, where the device shows a surface. */
const slot = <M, R>(
  h: Canvas.H<M>,
  at: { x: number; y: number; width: number; height: number },
  screen: boolean,
  child: View.Child<M, R>,
) => h.box.style(L.surfaceBox(at, screen)).children(child);

/**
 * The deck on one canvas: the keys' grid, then the touch strip under it,
 * each surface a region the painter cuts the device's images from. The
 * same state machines as the HTML deck (`DeckView`'s logic); only the view
 * and the host change.
 */
export const CanvasDeckViewNoDeps = Canvas.component(DeckViewLogic).make({
  view: (h, model) =>
    AsyncResult.match(h.queries.snapshot, {
      onInitial: () => h.box.children(),
      onFailure: () => h.box.children(),
      onSuccess: ({ value }) => {
        const { layout } = value;
        const { current, screen } = placements(value, h.queries.screen);
        const g = geometry(layout);
        const lcd = layout.lcd;
        const area = canvasArea(layout);
        return h.box
          .style({ width: area.width, height: area.height, position: 'relative' })
          .children(
            Array.from({ length: keyCount(layout) }, (_, index) =>
              slot(
                h,
                area.key(index),
                false,
                CanvasKey(h, {
                  key: `${current.id}:${index}`,
                  props: {
                    index,
                    ...(current.keys[index] ? { tile: current.keys[index] } : {}),
                    width: layout.key.width,
                    height: layout.key.height,
                  },
                }),
              ),
            ),
            lcd !== null &&
              screen.map((placed) => {
                const width = placed.span * g.segment;
                const at = {
                  x: placed.from * g.segment,
                  y: area.strip.y,
                  width,
                  height: lcd.height,
                };
                const knob = turningOver(placed, model.revealed, current.dials);
                if (placed._tag === 'Panel')
                  return slot(
                    h,
                    at,
                    true,
                    CanvasPanelSurface(h, {
                      key: `${current.id}:panel:${Json.stringify(placed.show)}`,
                      props: {
                        from: placed.from,
                        span: placed.span,
                        show: placed.show,
                        ...(placed.tap === undefined ? {} : { tap: placed.tap }),
                        width,
                        height: lcd.height,
                        ...(knob === undefined ? {} : { turning: knob }),
                      },
                    }),
                  );
                return slot(
                  h,
                  at,
                  true,
                  CanvasScreen(h, {
                    key: `${current.id}:screen:${placed.from}:${placed.span}`,
                    props: {
                      from: placed.from,
                      span: placed.span,
                      ...(placed.dial === undefined ? {} : { dial: placed.dial }),
                      width,
                      height: lcd.height,
                      segment: placed.segment,
                      dials: layout.dials,
                      reveal: sameShow(knob, dialShown(placed.dial)),
                      knobFailure: knobFailure(placed, model.failures),
                    },
                  }),
                );
              }),
            lcd !== null &&
              Array.from({ length: layout.dials }, (_, index) =>
                CanvasKnob(h, {
                  key: `${current.id}:knob:${index}`,
                  onEmit: {
                    Revealed: ({ on: shown }) => DeckViewMessage.RevealedDial({ index, on: shown }),
                    Failed: ({ reason }) => DeckViewMessage.FailedDial({ index, reason }),
                  },
                  props: {
                    index,
                    ...(current.dials[index] ? { dial: current.dials[index] } : {}),
                    size: g.knob,
                  },
                }),
              ),
          );
      },
    }),
});

/** The canvas deck with its queries and commands; the host provides `DeckBackend`, `Registry` and an `HttpClient`. */
export const CanvasDeckView = CanvasDeckViewNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      DeckSnapshot.layer,
      StripScreen.layer,
      TileFace.layer,
      SurfaceVars.layer,
      PanelView.layer,
      TextWidths.layer,
      RunKeyAction.layer,
      RunKnobAction.layer,
      RunScreenAction.layer,
      TapPanel.layer,
      ImageBytes.layer,
      PluginLooks.layer,
    ),
  ),
);
