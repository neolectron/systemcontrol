import { Layer, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Component, Head, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { StudioLink, StudioSnapshot } from '../../rpc/Queries.ts';
import { geometry } from '../../../surfaces/Geometry.ts';
import { fit, MeasureRoom, Room } from '../components/Fit.ts';
import { StudioRoute } from '../routes.ts';
import { empty, page } from '../../../profile/Profile.ts';
import { plusXl } from '../../../device/Device.ts';
import { DeckMirror } from './DeckMirror.ts';
import { EditorGrid } from './EditorGrid.ts';
import { SidePane } from './SidePane.ts';
import { PageTitle } from './PageTitle.ts';
import { PageDots } from './PageDots.ts';
import { EditControls } from './EditControls.ts';
import { deckLogo, lightOf } from './DeckLogo.ts';
import { Icon } from '../components/ui.ts';
import { SavePrefs, StudioPrefs, type Prefs } from '../components/Prefs.ts';

const DeckRoute = StudioRoute.subset(['Deck']);

/** Room the deck leaves around itself in its column: the padding, and the page row under it. */
const around = { width: 48, height: 88 };

/**
 * How big the deck is drawn, as a share of the device's own pixels. Its
 * keys are 112 px images on a 15 mm key, so about half size is the real
 * thing on a desktop screen; the deck never grows past its column.
 */
export const deckZoom = { min: 0.3, max: 1, initial: 0.5, step: 0.05 } as const;

/** The deck's scale: the chosen size, unless its column is too small for it. */
export const deckScale = (
  chosen: number,
  room: Room | null,
  size: { readonly width: number; readonly height: number },
) =>
  Math.min(
    chosen,
    fit(
      room === null
        ? null
        : { width: room.width - around.width, height: room.height - around.height },
      size,
    ),
  );

/** Saves some of the layout, in the background. */
const save = (next: Prefs) => SavePrefs.make({ prefs: next }).pipe(Command.asNoop);

/** How tall the casing's bar is on screen, at least. */
const barHeight = 44;
/** The casing's top, in device pixels: its default, or enough to fit the bar at `zoom`. */
export const casingHead = (
  plain: { readonly frame: number; readonly head: number },
  zoom: number,
) => Math.max(plain.head, Math.ceil(barHeight / Math.max(zoom, 0.05)) - plain.frame);

/** How wide the side column may be dragged. */
export const paneWidth = { min: 280, max: 760, initial: 360 } as const;
const clampPane = (width: number) =>
  Math.round(Math.min(paneWidth.max, Math.max(paneWidth.min, width)));

export const DeckScreenMessage = UiSchema.TaggedEnum({
  MeasuredRoom: { room: Room },
  PressedResizer: { x: Schema.Number },
  MovedResizer: { x: Schema.Number },
  ReleasedResizer: {},
  PressedResizerKey: { key: Schema.String },
  ChangedZoom: { zoom: Schema.Number },
});

/**
 * The deck, centred in its column with its pages under it, and the side
 * column on the right, whose width the handle between them drags. Use
 * mirrors the device live (a click is a press, a right-click edits); Edit
 * works on the draft (a click selects, library items drop onto keys and
 * dials). The logo in the casing is the deck's state: green, connected.
 */
export const DeckScreenNoDeps = Html.component({
  name: 'DeckScreen',
  props: Schema.Struct({ route: DeckRoute }),
  model: Schema.Struct({
    /** The room the deck's column offers, measured, so the deck shrinks to fit it. */
    room: Schema.NullOr(Room),
    /** The side column's width, once changed here; until then the saved one. */
    pane: Schema.NullOr(Schema.Number),
    /** How big the deck is drawn (see `deckZoom`), once changed here; until then the saved one. */
    zoom: Schema.NullOr(Schema.Number),
    /** A drag of the handle: where it started, and the width then. */
    drag: Schema.NullOr(Schema.Struct({ x: Schema.Number, pane: Schema.Number })),
  }),
  message: DeckScreenMessage,
  queries: {
    snapshot: { query: StudioSnapshot, args: () => ({}) },
    link: { query: StudioLink, args: () => ({}) },
    prefs: { query: StudioPrefs, args: () => ({}) },
  },
}).make({
  init: () => ({ room: null, pane: null, zoom: null, drag: null }),
  update: ($, message) => {
    const prefs = Option.getOrUndefined(AsyncResult.value($.queries.prefs));
    const pane = $.model.pane ?? clampPane(prefs?.pane ?? paneWidth.initial);
    switch (message._tag) {
      case 'MeasuredRoom':
        return $.evolve({ room: message.room });
      case 'PressedResizer':
        return $.evolve({ drag: { x: message.x, pane } });
      // The column is on the right: dragging left widens it.
      case 'MovedResizer':
        return $.model.drag === null
          ? $.model
          : $.evolve({ pane: clampPane($.model.drag.pane - (message.x - $.model.drag.x)) });
      case 'ReleasedResizer':
        return $.model.drag === null ? $.model : $.evolve({ drag: null }).run(save({ pane }));
      case 'ChangedZoom': {
        const zoom = Math.min(deckZoom.max, Math.max(deckZoom.min, message.zoom));
        return $.evolve({ zoom }).run(save({ zoom }));
      }
      case 'PressedResizerKey': {
        const next =
          message.key === 'ArrowLeft'
            ? clampPane(pane + 24)
            : message.key === 'ArrowRight'
              ? clampPane(pane - 24)
              : undefined;
        return next === undefined ? $.model : $.evolve({ pane: next }).run(save({ pane: next }));
      }
    }
  },
  head: ({ props }) => [Head.title(props.route.search.mode === 'edit' ? 'Edit the deck' : 'Deck')],
  view: (h, model) => {
    const { mode } = h.props.route.search;
    const prefs = Option.getOrUndefined(AsyncResult.value(h.queries.prefs));
    const pane = model.pane ?? clampPane(prefs?.pane ?? paneWidth.initial);
    const chosenZoom = model.zoom ?? prefs?.zoom ?? deckZoom.initial;
    const measure = MeasureRoom({}).pipe(
      Mount.map((room) => DeckScreenMessage.MeasuredRoom({ room })),
    );
    // Without the engine the deck still shows, empty; its logo says what's wrong.
    const light = lightOf(h.queries.snapshot, h.queries.link);
    const { layout, profile, navigation } = Option.getOrElse(
      AsyncResult.value(h.queries.snapshot),
      () => ({ layout: plusXl, profile: empty, navigation: { stack: [] } }),
    );
    const onDeck = page(profile, navigation).id;
    // The casing's top holds the bar: tall enough on screen to read, at any size.
    const plain = geometry(layout);
    const head = casingHead(plain, deckScale(chosenZoom, model.room, plain));
    const g = geometry(layout, { head });
    const zoom = deckScale(chosenZoom, model.room, g);
    const zoomId = h.id('zoom');
    return h.section
      .class('studio-deck', `mode-${mode}`, model.drag !== null && 'is-resizing')
      .attr('style', `--library-width:${pane}px`)
      .children(
        // The deck's area: the deck, centred and scrolling, and its size control fixed in the corner.
        h.div.class('stage').children(
          h.div
            .class('workspace-main')
            .onMount(measure)
            .children(
              h.div
                .key('canvas')
                .class('editor-canvas')
                .children(
                  h.div.class('casing').children(
                    h.div
                      .class(mode === 'use' ? 'live-deck' : 'editing-deck')
                      .attr('style', `zoom:${zoom};--head:${head}px`)
                      .children(
                        mode === 'use'
                          ? DeckMirror(h, {
                              props: { layout, page: onDeck, zoom, route: h.props.route },
                            })
                          : EditorGrid(h, { props: { layout } }),
                      ),
                    // Over the casing's top: the deck's state, its page, and editing.
                    h.header
                      .class('casing-bar')
                      .attr(
                        'style',
                        `height:${Math.round((g.frame + head) * zoom)}px;padding:0 ${Math.round(g.frame * zoom)}px`,
                      )
                      .children(
                        deckLogo(h, light),
                        PageTitle(h, { props: { mode, saved: profile, onDeck } }),
                        EditControls(h, { props: { route: h.props.route } }),
                      ),
                  ),
                ),
              h.div
                .class('page-row')
                .children(
                  PageDots(h, { props: { mode, saved: profile, onDeck, route: h.props.route } }),
                ),
            ),
          h.div.class('zoom-control').children(
            h.label.class('sr-only').attr('for', zoomId).children('Deck size'),
            Icon(h, 'zoom-in', 14),
            h.input
              .class('zoom-slider')
              .attrs({
                id: zoomId,
                type: 'range',
                min: String(deckZoom.min),
                max: String(deckZoom.max),
                step: String(deckZoom.step),
                title: `${Math.round(chosenZoom * 100)} %`,
              })
              .value(String(chosenZoom))
              .on('input', ({ value }) => DeckScreenMessage.ChangedZoom({ zoom: Number(value) })),
          ),
        ),
        h.div
          .class('pane-resizer')
          .attrs({
            role: 'separator',
            tabindex: '0',
            'aria-orientation': 'vertical',
            'aria-label': 'Resize the side panel',
            'aria-valuenow': String(pane),
            'aria-valuemin': String(paneWidth.min),
            'aria-valuemax': String(paneWidth.max),
          })
          .on(
            'pointerdown',
            ({ button, x }) => (button === 0 ? DeckScreenMessage.PressedResizer({ x }) : undefined),
            { capturePointer: true },
          )
          .on('pointermove', ({ x }) =>
            model.drag === null ? undefined : DeckScreenMessage.MovedResizer({ x }),
          )
          .on('pointerup', DeckScreenMessage.ReleasedResizer())
          .on('pointercancel', DeckScreenMessage.ReleasedResizer())
          .on('keydown', ({ key }) =>
            key === 'ArrowLeft' || key === 'ArrowRight'
              ? DeckScreenMessage.PressedResizerKey({ key })
              : undefined,
          )
          .children(),
        SidePane(h, { props: { route: h.props.route, layout } }),
      );
  },
});

export const DeckScreen = DeckScreenNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(StudioSnapshot.layer, StudioLink.layer, StudioPrefs.layer, SavePrefs.layer),
  ),
);
