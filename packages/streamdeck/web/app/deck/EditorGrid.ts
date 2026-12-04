import { Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { shown as dialShows } from '../../../src/deck/DeckDial.ts';
import { shown as keyShows } from '../../../src/deck/DeckKey.ts';
import { Layout } from '../../../src/device/Device.ts';
import { direction, neighbour, Selection, step, surfaceName } from '../../../src/studio/Grid.ts';
import { findPage } from '../../../src/studio/ProfileOps.ts';
import { StudioCatalogue } from '../../../src/studio/Queries.ts';
import { titleOf } from '../../../src/studio/Catalogue.ts';
import { knobView } from '../../../src/ui/Knob.ts';
import { bezelStyle, casing, geometry, trayStyle } from '../../../src/deck/Geometry.ts';
import { DeckDraft, DeckDraftMessage } from './DeckDraft.ts';
import { SurfacePreview } from './SurfacePreview.ts';

const dragType = 'application/x-deck-key';

export const EditorGridMessage = UiSchema.TaggedEnum({
  ClickedSurface: { selection: Selection },
  PressedGridKey: { key: Schema.String, alt: Schema.Boolean },
  DroppedKey: { from: Schema.Int, to: Schema.Int },
});

const handled = (key: string) =>
  direction(key) !== undefined || key === 'Delete' || key === 'Backspace' || key === 'Escape';

/**
 * The draft page as the deck lays it out. Click or arrow keys select a key
 * or dial; dragging a key onto another swaps them (Alt+arrows does the same
 * from the keyboard); Delete clears the selection.
 */
export const EditorGridNoDeps = Html.component({
  name: 'EditorGrid',
  props: Schema.Struct({ layout: Layout }),
  model: Schema.Null,
  message: EditorGridMessage,
  reads: { draft: DeckDraft },
  queries: { catalogue: { query: StudioCatalogue, args: () => ({}) } },
}).make({
  init: () => null,
  update: {
    ClickedSurface: ($, { selection }) =>
      $.send(DeckDraft, DeckDraftMessage.SelectedSurface({ selection })),
    DroppedKey: ($, { from, to }) =>
      from === to
        ? $.model
        : $.send(DeckDraft, DeckDraftMessage.SwappedKeys({ page: $.reads.draft.page, from, to })),
    PressedGridKey: ($, { key, alt }) => {
      const { selection, page } = $.reads.draft;
      const to = direction(key);
      if (to !== undefined && alt) {
        if (selection?._tag !== 'Key') return $.model;
        const target = neighbour(selection.index, to, $.props.layout);
        return target === undefined
          ? $.model
          : $.send(
              DeckDraft,
              DeckDraftMessage.SwappedKeys({ page, from: selection.index, to: target }),
            );
      }
      if (to !== undefined)
        return $.send(
          DeckDraft,
          DeckDraftMessage.SelectedSurface({ selection: step(selection, to, $.props.layout) }),
        );
      if (key === 'Escape')
        return $.send(DeckDraft, DeckDraftMessage.SelectedSurface({ selection: null }));
      if (selection === null) return $.model;
      return selection._tag === 'Key'
        ? $.send(
            DeckDraft,
            DeckDraftMessage.ReplacedKey({ page, index: selection.index, tile: null }),
          )
        : $.send(
            DeckDraft,
            DeckDraftMessage.ReplacedDial({ page, index: selection.index, dial: null }),
          );
    },
  },
  view: (h) => {
    const { layout } = h.props;
    const { draft, page: pageId, selection } = h.reads.draft;
    const catalogue = Option.getOrElse(AsyncResult.value(h.queries.catalogue), () => []);
    const page = draft === null ? undefined : findPage(draft, pageId);
    if (draft === null || page === undefined)
      return h.div.class('editor-loading', 'muted').children('Loading the profile…');
    const cellId = (target: Selection) => h.id(`${target._tag}-${target.index}`);
    const isSelected = (target: Selection) =>
      selection?._tag === target._tag && selection.index === target.index;
    const g = geometry(layout);
    const segment = g.segment;

    const keyCell = (index: number) => {
      const tile = page.keys[String(index)];
      const target = Selection.Key({ index });
      const show = keyShows(tile);
      const name =
        tile?.label ?? (tile?.tap === undefined ? undefined : titleOf(catalogue, tile.tap.action));
      const cell = h.div
        .key(`key-${index}`)
        .attrs({
          id: cellId(target),
          role: 'gridcell',
          'aria-selected': `${isSelected(target)}`,
          'aria-label': `${surfaceName(target)}${tile === undefined ? ', empty' : name === undefined ? '' : `, ${name}`}`,
          'data-surface': `key:${index}`,
        })
        .class('editor-cell', isSelected(target) && 'is-selected', tile === undefined && 'is-empty')
        .on('click', EditorGridMessage.ClickedSurface({ selection: target }))
        .dropTarget({ accepts: [dragType], dropEffect: 'move' })
        .on('drop', ({ data }) =>
          data[dragType] === undefined
            ? undefined
            : EditorGridMessage.DroppedKey({ from: Number(data[dragType]), to: index }),
        )
        .children(
          SurfacePreview(h, {
            key: `${pageId}:key:${index}`,
            props: {
              show: show ?? null,
              ...(tile?.label !== undefined ? { label: tile.label } : {}),
              ...(tile?.icon !== undefined ? { icon: tile.icon } : {}),
              width: layout.key.width,
              height: layout.key.height,
            },
          }),
        );
      return tile === undefined
        ? cell
        : cell.draggable({ [dragType]: String(index) }, { effectAllowed: 'move' });
    };

    const dialCell = (index: number) => {
      const dial = page.dials[String(index)];
      const target = Selection.Dial({ index });
      return h.div
        .key(`dial-${index}`)
        .attrs({
          id: cellId(target),
          role: 'gridcell',
          'aria-selected': `${isSelected(target)}`,
          'aria-label': `${surfaceName(target)}${dial === undefined ? ', empty' : dial.label === undefined ? '' : `, ${dial.label}`}`,
          'data-surface': `dial:${index}`,
        })
        .style({ gridRow: '2', gridColumn: String(index + 2) })
        .class(
          'editor-cell',
          'editor-dial',
          isSelected(target) && 'is-selected',
          dial === undefined && 'is-empty',
        )
        .on('click', EditorGridMessage.ClickedSurface({ selection: target }))
        .children(
          SurfacePreview(h, {
            key: `${pageId}:dial:${index}`,
            props: {
              show: dialShows(dial) ?? null,
              ...(dial?.label !== undefined ? { label: dial.label } : {}),
              ...(dial?.icon !== undefined ? { icon: dial.icon } : {}),
              width: segment,
              height: layout.lcd?.height ?? 0,
            },
          }),
        );
    };

    /** The knob under a screen segment: another way to select its dial. */
    const knob = (index: number) => {
      const target = Selection.Dial({ index });
      return h.div
        .key(`knob-${index}`)
        .attrs({ 'aria-hidden': 'true' })
        .class('editor-knob', isSelected(target) && 'is-selected')
        .style({
          gridRow: '5',
          gridColumn: String(index + 2),
          width: `${g.knob}px`,
          height: `${g.knob}px`,
        })
        .on('click', EditorGridMessage.ClickedSurface({ selection: target }))
        .children(
          knobView(h, { size: g.knob, rotation: 0, down: false, id: h.id(`knob-${index}`) }),
        );
    };

    return h.div
      .class('deck-frame')
      .style({ ...casing, padding: `${g.frame}px`, width: `${g.width}px` })
      .children(
        h.div
          .class('editor-grid')
          .attrs({
            role: 'grid',
            tabindex: '0',
            'aria-label': `Keys and dials of ${page.name}`,
            'aria-activedescendant': selection === null ? undefined : cellId(selection),
          })
          .on(
            'keydown',
            ({ key, alt }) =>
              handled(key) ? EditorGridMessage.PressedGridKey({ key, alt }) : undefined,
            {
              preventDefault: true,
            },
          )
          .style({ gap: `${g.keyGap}px` })
          .children(
            Array.from({ length: layout.rows }, (_, row) =>
              h.div
                .key(`row-${row}`)
                .attr('role', 'row')
                .class('editor-row')
                .style({ gap: `${g.keyGap}px` })
                .children(
                  Array.from({ length: layout.columns }, (__, column) =>
                    keyCell(row * layout.columns + column),
                  ),
                ),
            ),
            layout.lcd !== null &&
              layout.dials > 0 &&
              h.div
                .key('dials')
                .attr('role', 'row')
                .class('editor-dials')
                .style({
                  gridTemplateColumns: `${g.bezel}px repeat(${layout.dials}, ${segment}px) ${g.bezel}px`,
                  gridTemplateRows: `${g.bezel}px ${layout.lcd.height}px ${g.bezel}px ${g.trayGap}px ${g.tray}px`,
                  marginTop: `${g.screenGap - g.keyGap}px`,
                })
                .children(
                  h.div
                    .attr('role', 'presentation')
                    .style({ ...bezelStyle, gridRow: '1 / 4', gridColumn: '1 / -1' })
                    .children(),
                  h.div
                    .attr('role', 'presentation')
                    .style({ ...trayStyle, gridRow: '5', gridColumn: '1 / -1' })
                    .children(),
                  Array.from({ length: layout.dials }, (_, index) => dialCell(index)),
                  Array.from({ length: layout.dials }, (_, index) => knob(index)),
                ),
          ),
      );
  },
});

export const EditorGrid = EditorGridNoDeps.pipe(Component.provide(StudioCatalogue.layer));
