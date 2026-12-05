import { Effect, Layer, Option, Queue, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, Mount, Router, Subscription, UiSchema, type View } from 'effect/ui';
import { StudioRoute } from '../routes.ts';
import { Html } from 'effect/ui/html';
import { travel } from '../../../surfaces/DeckDial.ts';
import { vars } from '../../../surfaces/FaceView.ts';
import { knobView } from '../../../surfaces/Knob.ts';
import { deckVars, geometry } from '../../../surfaces/Geometry.ts';
import { holdAfter } from '../../../surfaces/Gesture.ts';
import { SurfaceNode, type SurfaceChange } from '../../../surfaces/Surface.ts';
import { Input, Layout } from '../../../device/Device.ts';
import { StudioClient } from '../../rpc/StudioClient.ts';
import { StudioCatalogue, StudioSurfaces } from '../../rpc/Queries.ts';
import { findOperation, findPreset } from '../../editor/Catalogue.ts';
import { operationDrag, startingInput } from '../library/Library.ts';
import { newDrag, presetConfigDrag, presetDrag, readyConfig } from '../library/TileGrid.ts';
import { Selection } from '../../editor/Grid.ts';
import { DeckDraft, DeckDraftMessage } from './DeckDraft.ts';

/** A press on a knob that hasn't moved this long is held down, as the real knob would be. */
const pressAfter = '150 millis';
/** Pixels of drag per knob step, and of wheel scroll per step (one notch). */
const dragStep = 12;
const wheelStep = 100;

export const MirrorMessage = UiSchema.TaggedEnum({
  PressedKey: { index: Schema.Int },
  ReleasedKey: { index: Schema.Int },
  PressedKnob: { y: Schema.Number },
  MovedKnob: { y: Schema.Number },
  ReleasedKnob: {},
  ElapsedKnobPress: {},
  TurnedKnob: { steps: Schema.Int },
  PressedScreen: { x: Schema.Number },
  ReleasedScreen: { x: Schema.Number },
  CancelledScreen: {},
  ElapsedScreenHold: {},
  /** A right-click: open this surface in the inspector instead of pressing it. */
  RightClicked: {},
  InspectedKey: { index: Schema.Int },
  InspectedDial: { index: Schema.Int },
  /** Something from the library dropped on a surface (its drag data): Edit opens with it placed. */
  Dropped: { target: Selection, data: Schema.Record(Schema.String, Schema.String) },
  /** The same, on a knob or a screen, which tell the deck. */
  DroppedHere: { data: Schema.Record(Schema.String, Schema.String) },
  Sent: {},
});

/** What a knob or a screen segment tells the deck: it was right-clicked. */
export const MirrorEvents = UiSchema.TaggedEnum({
  Inspected: {},
  /** A library item dropped on it. */
  Dropped: { data: Schema.Record(Schema.String, Schema.String) },
});

/** Input for the engine, exactly as the device would report it. */
export class SendInput extends Command.Service<SendInput>()('studio/SendInput', {
  args: { inputs: Schema.Array(Input) },
  success: MirrorMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return ({ inputs }) =>
        Effect.forEach(inputs, (input) => client.Input({ input }), { discard: true }).pipe(
          Effect.ignore,
          Effect.as(MirrorMessage.Sent()),
        );
    }),
  );
}
const send = (...inputs: ReadonlyArray<Input>) => SendInput.make({ inputs });

/** A surface the engine drew, rebuilt as DOM. */
const draw = <M>(h: Html.H<M>, node: SurfaceNode): View.Children<M, never>[number] => {
  if (typeof node === 'string') return node;
  const { style, ...attrs } = node.attrs;
  const element = h.el(node.tag).attrs(attrs);
  return (style === undefined ? element : element.attr('style', style)).children(
    ...node.children.map((child) => draw(h, child)),
  );
};

const nodeOf = (
  surfaces: AsyncResult.AsyncResult<Readonly<Record<string, SurfaceChange>>, unknown>,
  name: string,
) => {
  const change = Option.getOrUndefined(AsyncResult.value(surfaces))?.[name];
  return change?._tag === 'Drawn' ? change.node : undefined;
};

const optional = (node: SurfaceNode | undefined) => (node === undefined ? {} : { node });

/** The label the engine gave a surface, for screen readers. */
const labelOf = (node: SurfaceNode | undefined, fallback: string) =>
  typeof node === 'object' ? (node.attrs['aria-label'] ?? fallback) : fallback;

/** Mouse wheel and trackpad scrolling, in knob steps (up is positive). */
const KnobWheel = Mount.makeStream('studio/KnobWheel', {}, (node: HTMLElement) =>
  Stream.callback<number>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let rest = 0;
        const listener = (event: WheelEvent) => {
          event.preventDefault();
          rest -= event.deltaMode === 0 ? event.deltaY : event.deltaY * wheelStep;
          const steps = Math.trunc(rest / wheelStep);
          if (steps === 0) return;
          rest -= steps * wheelStep;
          Queue.offerUnsafe(queue, steps);
        };
        node.addEventListener('wheel', listener, { passive: false });
        return listener;
      }),
      (listener) => Effect.sync(() => node.removeEventListener('wheel', listener)),
    ),
  ),
);

/**
 * A knob, driven with the mouse like the real one is with a hand. A drag
 * turns it; a press held still for a moment is a press, and turning then is a
 * push-turn; a short click is a press and release; the wheel and the arrow
 * keys turn it.
 */
const KnobPhase = Schema.Union([
  Schema.TaggedStruct('Idle', {}),
  Schema.TaggedStruct('Waiting', { y: Schema.Number }),
  Schema.TaggedStruct('Turning', { y: Schema.Number, pressed: Schema.Boolean }),
]);

export const MirrorKnob = Html.component({
  name: 'MirrorKnob',
  props: Schema.Struct({
    dial: Schema.Int,
    zoom: Schema.Number,
    /** The knob's size, to draw a plain one until the engine sends its own. */
    size: Schema.Number,
    node: Schema.optional(SurfaceNode),
  }),
  model: Schema.Struct({ phase: KnobPhase, presses: Schema.Int }),
  message: MirrorMessage,
  events: MirrorEvents,
}).make({
  init: () => ({ phase: { _tag: 'Idle' }, presses: 0 }),
  update: ($, message) => {
    const { dial, zoom } = $.props;
    const { phase } = $.model;
    const turn = (delta: number): Input => ({ _tag: 'DialRotate', dial, delta });
    switch (message._tag) {
      case 'PressedKnob':
        return $.evolve({ phase: { _tag: 'Waiting', y: message.y }, presses: (n) => n + 1 });
      case 'ElapsedKnobPress':
        return phase._tag === 'Waiting'
          ? $.evolve({ phase: { _tag: 'Turning', y: phase.y, pressed: true } }).run(
              send({ _tag: 'DialDown', dial }),
            )
          : $.model;
      case 'MovedKnob': {
        if (phase._tag === 'Idle') return $.model;
        const distance = (phase.y - message.y) / zoom;
        if (phase._tag === 'Waiting' && Math.abs(distance) < travel) return $.model;
        const steps = Math.trunc(distance / dragStep);
        const pressed = phase._tag === 'Turning' && phase.pressed;
        if (steps === 0) return $.evolve({ phase: { _tag: 'Turning', y: phase.y, pressed } });
        return $.evolve({
          phase: { _tag: 'Turning', y: phase.y - steps * dragStep * zoom, pressed },
        }).run(send(turn(steps)));
      }
      case 'ReleasedKnob':
        return $.evolve({ phase: { _tag: 'Idle' } }).run(
          ...(phase._tag === 'Waiting'
            ? [send({ _tag: 'DialDown', dial }, { _tag: 'DialUp', dial })]
            : phase._tag === 'Turning' && phase.pressed
              ? [send({ _tag: 'DialUp', dial })]
              : []),
        );
      case 'DroppedHere':
        return $.emit(MirrorEvents.Dropped({ data: message.data }));
      case 'RightClicked':
        return $.emit(MirrorEvents.Inspected());
      case 'TurnedKnob':
        return $.model.phase._tag === 'Waiting' ? $.model : $.run(send(turn(message.steps)));
      default:
        return $.model;
    }
  },
  subscriptions: ({ model }) => [
    model.phase._tag === 'Waiting' &&
      Subscription.make('press', model.presses, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(pressAfter), MirrorMessage.ElapsedKnobPress())),
      ),
  ],
  view: (h) => {
    const { dial, node: surface } = h.props;
    const label = labelOf(surface, `Dial ${dial + 1}`);
    return h.div
      .class('mirror-knob', 'deck-knob')
      .attrs({
        role: 'slider',
        tabindex: '0',
        'aria-label': `${label} knob: turn, press, hold, double press, turn while pressed`,
      })
      .attr('style', `grid-column:${dial + 2}`)
      .onMount(KnobWheel({}).pipe(Mount.map((steps) => MirrorMessage.TurnedKnob({ steps }))))
      .on(
        'pointerdown',
        ({ button, y }) => (button === 0 ? MirrorMessage.PressedKnob({ y }) : undefined),
        {
          capturePointer: true,
        },
      )
      .on('pointermove', ({ y }) => MirrorMessage.MovedKnob({ y }))
      .on('contextmenu', MirrorMessage.RightClicked(), { preventDefault: true })
      .dropTarget({ accepts: [operationDrag, presetDrag, newDrag], dropEffect: 'copy' })
      .on('drop', ({ data }) => MirrorMessage.DroppedHere({ data }))
      .on('pointerup', MirrorMessage.ReleasedKnob())
      .on('pointercancel', MirrorMessage.ReleasedKnob())
      .on(
        'keydown',
        ({ key, repeat }) =>
          key === 'ArrowUp' || key === 'ArrowRight'
            ? MirrorMessage.TurnedKnob({ steps: 1 })
            : key === 'ArrowDown' || key === 'ArrowLeft'
              ? MirrorMessage.TurnedKnob({ steps: -1 })
              : (key === 'Enter' || key === ' ') && !repeat
                ? MirrorMessage.PressedKnob({ y: 0 })
                : undefined,
        { preventDefault: true },
      )
      .on('keyup', ({ key }) =>
        key === 'Enter' || key === ' ' ? MirrorMessage.ReleasedKnob() : undefined,
      )
      .children(
        surface === undefined
          ? knobView(h, { size: h.props.size, rotation: 0, down: false, id: h.id('knob') })
          : draw(h, surface),
      );
  },
});

/**
 * The touch screen over `span` segments from `from` (a segment, or a panel).
 * A click is a tap, a press held half a second or a right-click a long press,
 * a drag sideways a swipe: what the device reports for a finger.
 */
export const MirrorScreen = Html.component({
  name: 'MirrorScreen',
  props: Schema.Struct({
    surface: Schema.String,
    from: Schema.Int,
    span: Schema.Int,
    segment: Schema.Number,
    height: Schema.Number,
    zoom: Schema.Number,
    node: Schema.optional(SurfaceNode),
  }),
  model: Schema.Struct({ start: Schema.NullOr(Schema.Number), presses: Schema.Int }),
  message: MirrorMessage,
  events: MirrorEvents,
}).make({
  init: () => ({ start: null, presses: 0 }),
  update: ($, message) => {
    const { from, span, segment, height, zoom } = $.props;
    const centre = { x: Math.round((from + span / 2) * segment), y: Math.round(height / 2) };
    const tap = (hold: boolean): Input => ({ _tag: 'TouchTap', position: centre, hold });
    switch (message._tag) {
      case 'PressedScreen':
        return $.evolve({ start: message.x, presses: (n) => n + 1 });
      case 'ReleasedScreen': {
        if ($.model.start === null) return $.model;
        const distance = Math.round((message.x - $.model.start) / zoom);
        return $.evolve({ start: null }).run(
          send(
            Math.abs(distance) >= travel
              ? {
                  _tag: 'TouchSwipe',
                  from: centre,
                  to: { x: centre.x + distance, y: centre.y },
                }
              : tap(false),
          ),
        );
      }
      case 'ElapsedScreenHold':
        return $.model.start === null ? $.model : $.evolve({ start: null }).run(send(tap(true)));
      // A panel edits the dial it starts on: it covers that dial's screen.
      case 'RightClicked':
        return $.evolve({ start: null }).emit(MirrorEvents.Inspected());
      case 'DroppedHere':
        return $.emit(MirrorEvents.Dropped({ data: message.data }));
      case 'CancelledScreen':
        return $.evolve({ start: null });
      default:
        return $.model;
    }
  },
  subscriptions: ({ model }) => [
    model.start !== null &&
      Subscription.make('hold', model.presses, () =>
        Stream.fromEffect(Effect.as(Effect.sleep(holdAfter), MirrorMessage.ElapsedScreenHold())),
      ),
  ],
  view: (h) => {
    const { from, span, node: drawn, surface } = h.props;
    return h.div
      .class('mirror-screen', 'deck-screen')
      .attrs({
        'data-mirror': surface,
        role: 'button',
        tabindex: '0',
        'aria-label': `${labelOf(drawn, 'Screen')}: tap, double tap, long press or right-click, swipe`,
      })
      .attr('style', `grid-column:${from + 2} / span ${span}`)
      .on(
        'pointerdown',
        ({ button, x }) => (button === 0 ? MirrorMessage.PressedScreen({ x }) : undefined),
        {
          capturePointer: true,
        },
      )
      .on('pointerup', ({ x }) => MirrorMessage.ReleasedScreen({ x }))
      .on('pointercancel', MirrorMessage.CancelledScreen())
      .on('contextmenu', MirrorMessage.RightClicked(), { preventDefault: true })
      .on('keydown', ({ key, repeat }) =>
        (key === 'Enter' || key === ' ') && !repeat
          ? MirrorMessage.PressedScreen({ x: 0 })
          : undefined,
      )
      .on('keyup', ({ key }) =>
        key === 'Enter' || key === ' ' ? MirrorMessage.ReleasedScreen({ x: 0 }) : undefined,
      )
      .children(drawn === undefined ? h.div.children() : draw(h, drawn));
  },
});

/**
 * The live deck in the Studio: the engine's own surfaces, as it draws them
 * for the device, in a casing laid out like the hardware. Every press here is
 * sent to the engine as device input, so the deck, this page and any other
 * open Studio show the same state at once.
 */
export const DeckMirrorNoDeps = Html.component({
  name: 'DeckMirror',
  props: Schema.Struct({
    layout: Layout,
    page: Schema.String,
    zoom: Schema.Number,
    /** The page's route, to switch to Edit on a right-click. */
    route: StudioRoute.subset(['Deck']),
  }),
  model: Schema.Null,
  message: MirrorMessage,
  queries: {
    surfaces: { query: StudioSurfaces, args: () => ({}) },
    catalogue: { query: StudioCatalogue, args: () => ({}) },
  },
}).make({
  init: () => null,
  update: ($, message) => {
    // Right-click edits: Edit opens on the page the deck shows, the surface selected.
    const inspect = (selection: Selection) =>
      $.send(DeckDraft, DeckDraftMessage.OpenedPage({ page: $.props.page }))
        .send(DeckDraft, DeckDraftMessage.SelectedSurface({ selection }))
        .run(Router.patchSearch(StudioRoute, $.props.route, { mode: 'edit' }).pipe(Command.asNoop));
    switch (message._tag) {
      case 'PressedKey':
        return $.run(send({ _tag: 'KeyDown', key: message.index }));
      case 'ReleasedKey':
        return $.run(send({ _tag: 'KeyUp', key: message.index }));
      case 'InspectedKey':
        return inspect(Selection.Key({ index: message.index }));
      case 'InspectedDial':
        return inspect(Selection.Dial({ index: message.index }));
      case 'Dropped': {
        // Dropped in Use: Edit opens on this page with it placed and selected.
        const catalogue = Option.getOrElse(AsyncResult.value($.queries.catalogue), () => []);
        const { target, data } = message;
        const preset =
          data[presetDrag] === undefined ? undefined : findPreset(catalogue, data[presetDrag]);
        const operation =
          data[operationDrag] === undefined
            ? undefined
            : findOperation(catalogue, data[operationDrag]);
        const placed =
          data[newDrag] !== undefined
            ? DeckDraftMessage.AddedBlank({
                target,
                ...(data[newDrag] === '' ? {} : { icon: data[newDrag] }),
              })
            : preset !== undefined
              ? DeckDraftMessage.PlacedPreset({
                  preset,
                  target,
                  ...readyConfig(data[presetConfigDrag]),
                })
              : operation !== undefined
                ? DeckDraftMessage.Placed({ operation, input: startingInput(operation), target })
                : undefined;
        return placed === undefined
          ? $.model
          : $.send(DeckDraft, DeckDraftMessage.OpenedPage({ page: $.props.page }))
              .send(DeckDraft, placed)
              .run(
                Router.patchSearch(StudioRoute, $.props.route, { mode: 'edit' }).pipe(
                  Command.asNoop,
                ),
              );
      }
      default:
        return $.model;
    }
  },
  view: (h) => {
    const { layout, page, zoom } = h.props;
    const g = geometry(layout);
    const lcd = layout.lcd;
    const surfaces = h.queries.surfaces;
    const names = Object.keys(Option.getOrElse(AsyncResult.value(surfaces), () => ({})));
    const panel = names.find((name) => name.startsWith('panel:'));
    const [, panelFrom, panelSpan] = (panel ?? '').split(':').map(Number);
    const covered = (dial: number) =>
      panel !== undefined && dial >= (panelFrom ?? 0) && dial < (panelFrom ?? 0) + (panelSpan ?? 0);
    const key = (index: number) => {
      const node = nodeOf(surfaces, `key:${index}`);
      return (
        h.div
          .key(`key-${index}`)
          .class('mirror-key')
          .attrs({
            role: 'button',
            tabindex: '0',
            'data-mirror': `key:${index}`,
            'aria-label': labelOf(node, `Key ${index + 1}`),
          })
          .on(
            'pointerdown',
            ({ button }) => (button === 0 ? MirrorMessage.PressedKey({ index }) : undefined),
            {
              capturePointer: true,
            },
          )
          .on('pointerup', MirrorMessage.ReleasedKey({ index }))
          .on('contextmenu', MirrorMessage.InspectedKey({ index }), { preventDefault: true })
          .dropTarget({ accepts: [operationDrag, presetDrag, newDrag], dropEffect: 'copy' })
          .on('drop', ({ data }) =>
            MirrorMessage.Dropped({ target: Selection.Key({ index }), data }),
          )
          .on('pointercancel', MirrorMessage.ReleasedKey({ index }))
          .on(
            'keydown',
            ({ key: pressed, repeat }) =>
              (pressed === 'Enter' || pressed === ' ') && !repeat
                ? MirrorMessage.PressedKey({ index })
                : undefined,
            { preventDefault: true },
          )
          .on('keyup', ({ key: pressed }) =>
            pressed === 'Enter' || pressed === ' '
              ? MirrorMessage.ReleasedKey({ index })
              : undefined,
          )
          // Not drawn yet (the engine is away, say): an empty key, never a hole.
          .children(
            node === undefined
              ? h.div
                  .class('deck-key-empty')
                  .attr('style', vars({ w: layout.key.width, h: layout.key.height }))
                  .children()
              : draw(h, node),
          )
      );
    };
    return h.div
      .class('deck')
      .attrs({ 'aria-label': layout.model, 'data-page': page, style: deckVars(layout) })
      .children(
        h.div
          .class('deck-keys')
          .children(Array.from({ length: layout.columns * layout.rows }, (_, index) => key(index))),
        lcd !== null &&
          layout.dials > 0 &&
          h.div.class('deck-dials').children(
            h.div.class('deck-bezel').children(),
            h.div.class('deck-tray').children(),
            panel !== undefined &&
              MirrorScreen(h, {
                key: panel,
                onEmit: {
                  Inspected: () => MirrorMessage.InspectedDial({ index: panelFrom ?? 0 }),
                  Dropped: ({ data }) =>
                    MirrorMessage.Dropped({
                      target: Selection.Dial({ index: panelFrom ?? 0 }),
                      data,
                    }),
                },
                props: {
                  surface: panel,
                  from: panelFrom ?? 0,
                  span: panelSpan ?? 1,
                  segment: g.segment,
                  height: lcd.height,
                  zoom,
                  ...optional(nodeOf(surfaces, panel)),
                },
              }),
            Array.from({ length: layout.dials }, (_, dial) =>
              covered(dial)
                ? false
                : MirrorScreen(h, {
                    key: `dial:${dial}`,
                    onEmit: {
                      Inspected: () => MirrorMessage.InspectedDial({ index: dial }),
                      Dropped: ({ data }) =>
                        MirrorMessage.Dropped({ target: Selection.Dial({ index: dial }), data }),
                    },
                    props: {
                      surface: `dial:${dial}`,
                      from: dial,
                      span: 1,
                      segment: g.segment,
                      height: lcd.height,
                      zoom,
                      ...optional(nodeOf(surfaces, `dial:${dial}`)),
                    },
                  }),
            ),
            Array.from({ length: layout.dials }, (_, dial) =>
              MirrorKnob(h, {
                key: `knob:${dial}`,
                onEmit: {
                  Inspected: () => MirrorMessage.InspectedDial({ index: dial }),
                  Dropped: ({ data }) =>
                    MirrorMessage.Dropped({ target: Selection.Dial({ index: dial }), data }),
                },
                props: { dial, zoom, size: g.knob, node: nodeOf(surfaces, `knob:${dial}`) },
              }),
            ),
          ),
      );
  },
});

export const DeckMirror = DeckMirrorNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      StudioSurfaces.layer,
      StudioCatalogue.layer,
      SendInput.layer,
      Router.PatchSearch.layer,
    ),
  ),
);
