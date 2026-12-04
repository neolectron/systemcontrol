import { Layer, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { keyCount } from '../device/Device.ts';
import { DeckDial, RunDialAction } from './DeckDial.ts';
import { DeckKey, RunKeyAction } from './DeckKey.ts';
import { ClosePanel, DeckPanel } from './DeckPanel.ts';
import { bezelStyle, casing, geometry, trayStyle } from './Geometry.ts';
import { page } from './Profile.ts';
import { DeckSnapshot, HardwareKnobs, PanelView, TextWidths, TileFace } from './Queries.ts';

/**
 * The whole deck: the current page's keys and the dial strip. The server
 * mounts it on DeckHost to drive the device; the Studio mounts it in the
 * browser as the live preview. Both read the same snapshot, so they show the
 * same page, and a click in the browser is a press like any other.
 */
export const DeckViewNoDeps = Html.component({
  name: 'DeckView',
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { snapshot: { query: DeckSnapshot, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    AsyncResult.match(h.queries.snapshot, {
      onInitial: () => h.div.class('deck deck-loading').children('Connecting to the deck…'),
      onFailure: () => h.div.class('deck deck-offline').children('The deck engine is unreachable.'),
      onSuccess: ({ value: { profile, navigation, layout, panel } }) => {
        const current = page(profile, navigation);
        const g = geometry(layout);
        const lcd = layout.lcd;
        return h.div
          .class('deck')
          .attrs({ 'data-page': current.id, 'aria-label': `${layout.model}, page ${current.name}` })
          .style({
            ...casing,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            padding: `${g.frame}px`,
            width: `${g.width}px`,
            boxSizing: 'border-box',
          })
          .children(
            h.div
              .class('deck-keys')
              .style({
                display: 'grid',
                gridTemplateColumns: `repeat(${layout.columns}, ${layout.key.width}px)`,
                gap: `${g.keyGap}px`,
              })
              .children(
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
              ),
            lcd !== null &&
              layout.dials > 0 &&
              // The screen in its bezel, then the knob tray; each dial puts its
              // screen segment and its knob in its own column of this grid.
              h.div
                .class('deck-dials')
                .style({
                  display: 'grid',
                  gridTemplateColumns: `${g.bezel}px repeat(${layout.dials}, ${g.segment}px) ${g.bezel}px`,
                  gridTemplateRows: `${g.bezel}px ${lcd.height}px ${g.bezel}px ${g.trayGap}px ${g.tray}px`,
                  marginTop: `${g.screenGap}px`,
                })
                .children(
                  h.div.style({ ...bezelStyle, gridRow: '1 / 4', gridColumn: '1 / -1' }).children(),
                  h.div.style({ ...trayStyle, gridRow: '5', gridColumn: '1 / -1' }).children(),
                  panel !== null &&
                    DeckPanel(h, {
                      key: `panel:${panel.id}`,
                      props: { panel, width: panel.span * g.segment, height: lcd.height },
                    }),
                  Array.from({ length: layout.dials }, (_, index) =>
                    DeckDial(h, {
                      key: `${current.id}:${index}`,
                      props: {
                        index,
                        ...(current.dials[index] ? { dial: current.dials[index] } : {}),
                        width: g.segment,
                        height: lcd.height,
                        knob: g.knob,
                        dials: layout.dials,
                        covered:
                          panel !== null && index >= panel.from && index < panel.from + panel.span,
                      },
                    }),
                  ),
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
      PanelView.layer,
      TextWidths.layer,
      HardwareKnobs.layer,
      RunKeyAction.layer,
      RunDialAction.layer,
      ClosePanel.layer,
    ),
  ),
);
