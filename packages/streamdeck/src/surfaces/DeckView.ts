import type { Region } from '@systemcontrol/core/contract/Strip.ts';
import * as Json from '@systemcontrol/core/contract/Json.ts';
import { Layer, Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { keyCount } from '../device/Device.ts';
import type { LiveScreen, Snapshot } from './DeckBackend.ts';
import { DeckKnob, RunKnobAction, shown } from './DeckKnob.ts';
import { DeckKey, RunKeyAction } from './DeckKey.ts';
import { closePanel, DeckPanel, TapPanel } from './DeckPanel.ts';
import { DeckScreen, RunScreenAction } from './DeckScreen.ts';
import { geometry } from './Geometry.ts';
import { Binding, Dial, page, Show, type Page } from '../profile/Profile.ts';
import type { OpenPanel } from '../profile/DeckState.ts';
import {
  DeckSnapshot,
  PanelView,
  StripScreen,
  SurfaceVars,
  TextWidths,
  TileFace,
} from './Queries.ts';

/**
 * The deck's one live view: the current page's keys, knobs and touch screen.
 * The engine mounts it once, on DeckHost; the device shows its surfaces and
 * the Studio mirrors them, so both show the same state.
 *
 * The screen is a row of regions. A strip app that lays the screen out
 * (`page.screen`) decides them all; otherwise each dial has its segment, and
 * a panel the deck opened lies over the segments it covers. The deck only
 * places what it is given: it knows no app.
 */
export const DeckViewMessage = UiSchema.TaggedEnum({
  RevealedDial: { index: Schema.Int, on: Schema.Boolean },
  FailedDial: { index: Schema.Int, reason: Schema.NullOr(Schema.String) },
});

/** A region placed on the screen, from segment `from`. */
export const Placed = Schema.Union([
  Schema.TaggedStruct('Face', {
    from: Schema.Int,
    span: Schema.Int,
    dial: Schema.optional(Dial),
    /** The deck's own segment, with its fallbacks (see DeckScreen). */
    segment: Schema.Boolean,
  }),
  Schema.TaggedStruct('Panel', {
    from: Schema.Int,
    span: Schema.Int,
    show: Show,
    tap: Schema.optional(Binding),
  }),
]);
export type Placed = typeof Placed.Type;

/** A region's face and gestures, in a dial's terms. */
const regionDial = ({ span: _, panel: __, ...rest }: Region): Dial => rest;

/**
 * A strip app's regions, left to right, cut at the screen's width; the
 * segments it leaves are drawn empty, so nothing stays of what was there.
 */
export const layOut = (regions: ReadonlyArray<Region>, dials: number): ReadonlyArray<Placed> => {
  const placed: Array<Placed> = [];
  let from = 0;
  for (const region of regions) {
    if (from >= dials) break;
    const span = Math.min(region.span, dials - from);
    placed.push(
      region.panel === undefined
        ? { _tag: 'Face', from, span, dial: regionDial(region), segment: false }
        : {
            _tag: 'Panel',
            from,
            span,
            show: region.panel,
            ...(region.touch === undefined ? {} : { tap: region.touch }),
          },
    );
    from += span;
  }
  for (; from < dials; from++) placed.push({ _tag: 'Face', from, span: 1, segment: false });
  return placed;
};

/** The deck's own screen: a segment per dial. */
export const segments = (current: Page, dials: number): ReadonlyArray<Placed> =>
  Array.from({ length: dials }, (_, index) => ({
    _tag: 'Face' as const,
    from: index,
    span: 1,
    ...(current.dials[String(index)] === undefined ? {} : { dial: current.dials[String(index)] }),
    segment: true,
  }));

/**
 * A panel the deck opened (`deck.show-panel`, from a key say) lies over the
 * regions it covers, whoever laid them out; a tap closes it. A region it
 * covers in part is not drawn, and the segments that leaves are drawn empty.
 */
export const underPanel = (
  placed: ReadonlyArray<Placed>,
  panel: OpenPanel | null,
  dials: number,
): ReadonlyArray<Placed> => {
  if (panel === null) return placed;
  const kept: ReadonlyArray<Placed> = [
    {
      _tag: 'Panel',
      from: panel.from,
      span: panel.span,
      show: { operation: panel.operation, input: panel.input },
      tap: closePanel,
    },
    ...placed.filter(
      (each) => each.from + each.span <= panel.from || each.from >= panel.from + panel.span,
    ),
  ];
  const empty = Array.from({ length: dials }, (_, index) => index)
    .filter((index) => !kept.some((each) => within(each, index)))
    .map((from): Placed => ({ _tag: 'Face', from, span: 1, segment: false }));
  return [...kept, ...empty];
};

const within = (placed: { readonly from: number; readonly span: number }, dial: number | null) =>
  dial !== null && dial >= placed.from && dial < placed.from + placed.span;

/** What a turning knob under a region shows there, such as the volume it changes. */
export const turningOver = (
  placed: { readonly from: number; readonly span: number },
  revealed: number | null,
  dials: Readonly<Record<string, Dial>>,
) => (within(placed, revealed) ? shown(dials[String(revealed)]) : undefined);

/** The failure of a knob under a region, shown there. */
export const knobFailure = (placed: Placed, failures: Readonly<Record<string, string>>) =>
  Object.entries(failures).find(([dial]) => within(placed, Number(dial)))?.[1] ?? null;

export const sameShow = (a: Show | undefined, b: Show | undefined) =>
  a !== undefined && b !== undefined && Json.stringify(a) === Json.stringify(b);

/** The current page, and what lies on its touch screen, left to right. */
export const placements = (
  snapshot: Pick<Snapshot, 'profile' | 'navigation' | 'layout' | 'panel'>,
  app: AsyncResult.AsyncResult<typeof LiveScreen.Type, unknown>,
) => {
  const { profile, navigation, layout, panel } = snapshot;
  const current = page(profile, navigation);
  const laidOut = Option.getOrUndefined(AsyncResult.value(app));
  // Until a strip app's layout arrives (or while it can't), its dials show on their own.
  const screen = underPanel(
    current.screen !== undefined && laidOut?._tag === 'Ready'
      ? layOut(laidOut.value, layout.dials)
      : segments(current, layout.dials),
    panel,
    layout.dials,
  );
  return { current, screen };
};

export const DeckViewLogic = Component.define({
  name: 'DeckView',
  /** The dial whose knob is turning, and the knobs whose last action failed. */
  model: Schema.Struct({
    revealed: Schema.NullOr(Schema.Int),
    failures: Schema.Record(Schema.String, Schema.String),
  }),
  message: DeckViewMessage,
  queries: {
    snapshot: { query: DeckSnapshot, args: () => ({}) },
    screen: {
      query: StripScreen,
      args: ({ queries }) => {
        const snapshot = Option.getOrUndefined(AsyncResult.value(queries.snapshot));
        return snapshot === undefined
          ? undefined
          : page(snapshot.profile, snapshot.navigation).screen;
      },
    },
  },
}).logic({
  init: () => ({ revealed: null, failures: {} }),
  update: {
    RevealedDial: ($, { index, on }) =>
      $.evolve({ revealed: (revealed) => (on ? index : revealed === index ? null : revealed) }),
    FailedDial: ($, { index, reason }) =>
      $.evolve({
        failures: (failures) => {
          const { [String(index)]: _, ...rest } = failures;
          return reason === null ? rest : { ...rest, [String(index)]: reason };
        },
      }),
  },
});

export const DeckViewNoDeps = Html.component(DeckViewLogic).make({
  view: (h, model) =>
    AsyncResult.match(h.queries.snapshot, {
      onInitial: () => h.div.children(),
      onFailure: () => h.div.children(),
      onSuccess: ({ value }) => {
        const { layout } = value;
        const { current, screen } = placements(value, h.queries.screen);
        const g = geometry(layout);
        const lcd = layout.lcd;
        // Only the surfaces: the device has its own casing, and the Studio
        // draws one around the surfaces it mirrors.
        return h.div.attr('data-page', current.id).children(
          Array.from({ length: keyCount(layout) }, (_, index) =>
            DeckKey(h, {
              key: `${current.id}:${index}`,
              props: {
                index,
                ...(current.keys[index] ? { tile: current.keys[index] } : {}),
                width: layout.key.width,
                height: layout.key.height,
              },
            }),
          ),
          lcd !== null &&
            screen.map((placed) => {
              const key = `${current.id}:screen:${placed.from}:${placed.span}`;
              const width = placed.span * g.segment;
              const knob = turningOver(placed, model.revealed, current.dials);
              if (placed._tag === 'Panel')
                return DeckPanel(h, {
                  // Kept as it grows or shrinks, so a knob's value over it stays.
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
                });
              return DeckScreen(h, {
                key,
                props: {
                  from: placed.from,
                  span: placed.span,
                  ...(placed.dial === undefined ? {} : { dial: placed.dial }),
                  width,
                  height: lcd.height,
                  segment: placed.segment,
                  dials: layout.dials,
                  reveal: sameShow(knob, shown(placed.dial)),
                  knobFailure: knobFailure(placed, model.failures),
                },
              });
            }),
          lcd !== null &&
            Array.from({ length: layout.dials }, (_, index) =>
              DeckKnob(h, {
                key: `${current.id}:knob:${index}`,
                onEmit: {
                  Revealed: ({ on }) => DeckViewMessage.RevealedDial({ index, on }),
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

/** The deck view with its queries and commands; the host provides `DeckBackend`. */
export const DeckView = DeckViewNoDeps.pipe(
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
    ),
  ),
);
