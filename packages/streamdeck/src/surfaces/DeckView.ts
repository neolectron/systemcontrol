import { Layer, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { keyCount } from '../device/Device.ts';
import { DeckDial, RunDialAction, shown } from './DeckDial.ts';
import { DeckKey, RunKeyAction } from './DeckKey.ts';
import { ClosePanel, DeckPanel } from './DeckPanel.ts';
import { geometry } from './Geometry.ts';
import { page, type Dial } from '../profile/Profile.ts';
import { DeckSnapshot, PanelView, TextWidths, SurfaceVars, TileFace } from './Queries.ts';

/**
 * The deck's one live view: the current page's keys, screen segments, knobs
 * and open panel. The engine mounts it once, on DeckHost; the device shows its
 * surfaces and the Studio mirrors them, so both show the same state.
 */
const DeckViewMessage = UiSchema.TaggedEnum({
  RevealedDial: { index: Schema.Int, on: Schema.Boolean },
});

/** What the turning dial shows, when the panel covers it: the panel draws its gauge. */
export const turningUnder = (
  panel: { readonly from: number; readonly span: number },
  revealed: number | null,
  dials: Readonly<Record<string, Dial>>,
) => {
  if (revealed === null || revealed < panel.from || revealed >= panel.from + panel.span) return {};
  const turning = shown(dials[String(revealed)]);
  return turning === undefined ? {} : { turning };
};

export const DeckViewNoDeps = Html.component({
  name: 'DeckView',
  /** The dial whose knob is turning, so a panel over it can show its value. */
  model: Schema.Struct({ revealed: Schema.NullOr(Schema.Int) }),
  message: DeckViewMessage,
  queries: { snapshot: { query: DeckSnapshot, args: () => ({}) } },
}).make({
  init: () => ({ revealed: null }),
  update: {
    RevealedDial: ($, { index, on }) =>
      $.evolve({ revealed: (revealed) => (on ? index : revealed === index ? null : revealed) }),
  },
  view: (h, model) =>
    AsyncResult.match(h.queries.snapshot, {
      onInitial: () => h.div.children(),
      onFailure: () => h.div.children(),
      onSuccess: ({ value: { profile, navigation, layout, panel } }) => {
        const current = page(profile, navigation);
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
            panel !== null &&
            DeckPanel(h, {
              key: `panel:${panel.id}`,
              props: {
                panel,
                width: panel.span * g.segment,
                height: lcd.height,
                ...turningUnder(panel, model.revealed, current.dials),
              },
            }),
          lcd !== null &&
            Array.from({ length: layout.dials }, (_, index) =>
              DeckDial(h, {
                key: `${current.id}:${index}`,
                onEmit: { Revealed: ({ on }) => DeckViewMessage.RevealedDial({ index, on }) },
                props: {
                  index,
                  ...(current.dials[index] ? { dial: current.dials[index] } : {}),
                  width: g.segment,
                  height: lcd.height,
                  knob: g.knob,
                  dials: layout.dials,
                  covered: panel !== null && index >= panel.from && index < panel.from + panel.span,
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
      TileFace.layer,
      SurfaceVars.layer,
      PanelView.layer,
      TextWidths.layer,
      RunKeyAction.layer,
      RunDialAction.layer,
      ClosePanel.layer,
    ),
  ),
);
