import { Option, Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Layout } from '../../../device/Device.ts';
import { empty } from '../../../profile/Profile.ts';
import { direction, neighbour, Selection, step, surfaceName } from '../../editor/Grid.ts';
import { findPage } from '../../editor/ProfileOps.ts';
import { StudioCatalogue } from '../../rpc/Queries.ts';
import { findOperation, findPreset, titleOf } from '../../editor/Catalogue.ts';
import { operationDrag, startingInput } from '../library/Library.ts';
import { newDrag, presetConfigDrag, presetDrag, readyConfig } from '../library/TileGrid.ts';
import { knobView } from '../../../surfaces/Knob.ts';
import { deckVars, geometry } from '../../../surfaces/Geometry.ts';
import { DeckDraft, DeckDraftMessage } from './DeckDraft.ts';
import { SurfacePreview } from './SurfacePreview.ts';

const dragType = 'application/x-deck-key';

export const EditorGridMessage = UiSchema.TaggedEnum({
  ClickedSurface: { selection: Selection },
  PressedGridKey: { key: Schema.String, alt: Schema.Boolean },
  DroppedKey: { from: Schema.Int, to: Schema.Int },
  DroppedOperation: { id: Schema.String, target: Selection },
  DroppedPreset: { id: Schema.String, target: Selection, config: Schema.optional(Schema.Json) },
  DroppedNew: { target: Selection, icon: Schema.String },
});

/** A drop on a cell: a key moved from another cell, or an operation from the library. */
const dropped = (data: Readonly<Record<string, string>>, target: Selection) =>
  data[newDrag] !== undefined
    ? EditorGridMessage.DroppedNew({ target, icon: data[newDrag] })
    : data[presetDrag] !== undefined
      ? EditorGridMessage.DroppedPreset({
          id: data[presetDrag],
          target,
          ...readyConfig(data[presetConfigDrag]),
        })
      : data[operationDrag] !== undefined
        ? EditorGridMessage.DroppedOperation({ id: data[operationDrag], target })
        : data[dragType] !== undefined && target._tag === 'Key'
          ? EditorGridMessage.DroppedKey({ from: Number(data[dragType]), to: target.index })
          : undefined;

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
    DroppedPreset: ($, { id, target, config }) => {
      const catalogue = Option.getOrElse(AsyncResult.value($.queries.catalogue), () => []);
      const preset = findPreset(catalogue, id);
      return preset === undefined
        ? $.model
        : $.send(
            DeckDraft,
            DeckDraftMessage.PlacedPreset({
              preset,
              target,
              ...(config === undefined ? {} : { config }),
            }),
          );
    },
    DroppedNew: ($, { target, icon }) =>
      $.send(DeckDraft, DeckDraftMessage.AddedBlank({ target, ...(icon === '' ? {} : { icon }) })),
    DroppedOperation: ($, { id, target }) => {
      const catalogue = Option.getOrElse(AsyncResult.value($.queries.catalogue), () => []);
      const operation = findOperation(catalogue, id);
      return operation === undefined
        ? $.model
        : $.send(
            DeckDraft,
            DeckDraftMessage.Placed({ operation, input: startingInput(operation), target }),
          );
    },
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
    // Until the engine answers (or while it's down), an empty deck: nothing to lose, all to see.
    const profile = draft ?? empty;
    const page = findPage(profile, pageId) ?? findPage(profile, profile.home);
    if (page === undefined) return h.div.children();
    const cellId = (target: Selection) => h.id(`${target._tag}-${target.index}`);
    const isSelected = (target: Selection) =>
      selection?._tag === target._tag && selection.index === target.index;
    const g = geometry(layout);
    const segment = g.segment;

    const keyCell = (index: number) => {
      const tile = page.keys[String(index)];
      const target = Selection.Key({ index });
      const name =
        tile?.label ??
        (tile?.preset !== undefined
          ? (findPreset(catalogue, tile.preset.id)?.title ?? tile.preset.id)
          : tile?.tap === undefined
            ? undefined
            : titleOf(catalogue, tile.tap.action));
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
        .on('contextmenu', EditorGridMessage.ClickedSurface({ selection: target }), {
          preventDefault: true,
        })
        .dropTarget({ accepts: [dragType, operationDrag, presetDrag, newDrag] })
        .on('drop', ({ data }) => dropped(data, target))
        .children(
          SurfacePreview(h, {
            key: `${pageId}:key:${index}`,
            props: {
              kind: 'key',
              ...(tile === undefined ? {} : { surface: tile }),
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
          'aria-label': `${surfaceName(target)}${
            dial !== undefined
              ? dial.label === undefined
                ? ''
                : `, ${dial.label}`
              : page.strip !== undefined
                ? `, ${findPreset(catalogue, page.strip.id)?.title ?? page.strip.id}`
                : ', empty'
          }`,
          'data-surface': `screen:${index}:1`,
        })
        .attr('style', `grid-column:${index + 2}`)
        .class(
          'editor-cell',
          'editor-dial',
          'deck-screen',
          isSelected(target) && 'is-selected',
          dial === undefined && 'is-empty',
        )
        .on('click', EditorGridMessage.ClickedSurface({ selection: target }))
        .on('contextmenu', EditorGridMessage.ClickedSurface({ selection: target }), {
          preventDefault: true,
        })
        .dropTarget({ accepts: [operationDrag, presetDrag, newDrag], dropEffect: 'copy' })
        .on('drop', ({ data }) => dropped(data, target))
        .children(
          SurfacePreview(h, {
            key: `${pageId}:dial:${index}`,
            props: {
              kind: 'dial',
              ...(dial === undefined ? {} : { surface: dial }),
              ...(dial === undefined && page.strip !== undefined
                ? { strip: { preset: page.strip, index, dials: layout.dials } }
                : {}),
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
        .class('editor-knob', 'deck-knob', isSelected(target) && 'is-selected')
        .attr('style', `grid-column:${index + 2}`)
        .on('click', EditorGridMessage.ClickedSurface({ selection: target }))
        .on('contextmenu', EditorGridMessage.ClickedSurface({ selection: target }), {
          preventDefault: true,
        })
        .children(
          knobView(h, { size: g.knob, rotation: 0, down: false, id: h.id(`knob-${index}`) }),
        );
    };

    return h.div
      .class('deck', 'deck-frame')
      .attr('style', deckVars(layout))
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
          .children(
            Array.from({ length: layout.rows }, (_, row) =>
              h.div
                .key(`row-${row}`)
                .attr('role', 'row')
                .class('editor-row')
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
                .class('deck-dials', 'editor-dials')
                .children(
                  h.div.class('deck-bezel').attr('role', 'presentation').children(),
                  h.div.class('deck-tray').attr('role', 'presentation').children(),
                  Array.from({ length: layout.dials }, (_, index) => dialCell(index)),
                  Array.from({ length: layout.dials }, (_, index) => knob(index)),
                ),
          ),
      );
  },
});

export const EditorGrid = EditorGridNoDeps.pipe(Component.provide(StudioCatalogue.layer));
