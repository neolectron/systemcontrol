import { Schema } from 'effect';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Layout } from '../../../device/Device.ts';
import type { Tile } from '../../../profile/Profile.ts';
import { get } from '../../editor/Forms.ts';
import { surfaceName } from '../../editor/Grid.ts';
import { findPage, openPage } from '../../editor/ProfileOps.ts';
import { IconPicker } from '../components/IconPicker.ts';
import { IconButton } from '../components/ui.ts';
import { DeckDraft, DeckDraftMessage, SurfaceEdit } from './DeckDraft.ts';
import { SurfacePreview } from './SurfacePreview.ts';

export const SurfaceEditorMessage = UiSchema.TaggedEnum({
  UpdatedLabel: { label: Schema.String },
  PickedIcon: { icon: Schema.NullOr(Schema.String) },
  ClickedClear: {},
  ClickedOpenFolder: { page: Schema.String },
  ClickedClose: {},
});

/** The page a folder key opens, if it is one. */
const folderOf = (tile: Tile | undefined) => {
  const page = tile?.tap?.action === openPage ? get(tile.tap.input, ['page']) : undefined;
  return typeof page === 'string' ? page : undefined;
};

/**
 * The selected key or dial, atop the right column: its preview, name, label
 * and icon, and buttons to clear it, open the folder it opens, or deselect.
 * What it does is edited in the library below, in the plugins it uses.
 */
export const SurfaceEditor = Html.component({
  name: 'SurfaceEditor',
  props: Schema.Struct({ layout: Layout }),
  model: Schema.Null,
  message: SurfaceEditorMessage,
  reads: { draft: DeckDraft },
}).make({
  init: () => null,
  update: ($, message) => {
    const change = (to: SurfaceEdit) =>
      $.send(DeckDraft, DeckDraftMessage.EditedSurface({ edit: to }));
    switch (message._tag) {
      case 'UpdatedLabel':
        return change(SurfaceEdit.Label({ label: message.label }));
      case 'PickedIcon':
        return change(SurfaceEdit.Icon({ icon: message.icon }));
      case 'ClickedClear':
        return change(SurfaceEdit.Cleared());
      case 'ClickedOpenFolder':
        return $.send(DeckDraft, DeckDraftMessage.OpenedPage({ page: message.page }));
      case 'ClickedClose':
        return $.send(DeckDraft, DeckDraftMessage.SelectedSurface({ selection: null }));
    }
  },
  view: (h) => {
    const { layout } = h.props;
    const { draft, page: pageId, selection } = h.reads.draft;
    const page = draft === null ? undefined : findPage(draft, pageId);
    if (draft === null || page === undefined || selection === null) return h.div.children();
    const isKey = selection._tag === 'Key';
    const surface = isKey
      ? page.keys[String(selection.index)]
      : page.dials[String(selection.index)];
    const folder = isKey ? folderOf(surface) : undefined;
    const name = surfaceName(selection);
    const base = `${pageId}:${selection._tag}:${selection.index}`;
    const size = isKey
      ? layout.key
      : {
          width: layout.lcd === null ? 0 : Math.floor(layout.lcd.width / Math.max(1, layout.dials)),
          height: layout.lcd?.height ?? 0,
        };
    return h.section
      .class('surface-editor')
      .attr('aria-label', name)
      .children(
        h.div.class('surface-editor-preview', isKey ? 'is-key' : 'is-dial').children(
          SurfacePreview(h, {
            key: base,
            props: {
              kind: isKey ? 'key' : 'dial',
              ...(surface === undefined ? {} : { surface }),
              ...(surface === undefined && !isKey && page.strip !== undefined
                ? { strip: { preset: page.strip, index: selection.index, dials: layout.dials } }
                : {}),
              width: size.width,
              height: size.height,
            },
          }),
        ),
        h.div.class('surface-editor-fields').children(
          h.div
            .class('surface-editor-title')
            .children(
              h.h2.children(name),
              folder !== undefined &&
                findPage(draft, folder) !== undefined &&
                IconButton(h, 'folder-open', `Edit the ${findPage(draft, folder)?.name} page`).on(
                  'click',
                  SurfaceEditorMessage.ClickedOpenFolder({ page: folder }),
                ),
              surface !== undefined &&
                IconButton(h, 'eraser', `Clear ${name}`).on(
                  'click',
                  SurfaceEditorMessage.ClickedClear(),
                ),
              IconButton(h, 'x', 'Close').on('click', SurfaceEditorMessage.ClickedClose()),
            ),
          h.div.class('surface-editor-row').children(
            h.input
              .class('input', 'input-small')
              .attrs({ type: 'text', placeholder: 'Label', 'aria-label': 'Label', maxlength: '24' })
              .value(surface?.label ?? '')
              .on('input', ({ value }) => SurfaceEditorMessage.UpdatedLabel({ label: value })),
            IconPicker(h, {
              key: base,
              props: { value: surface?.icon ?? null, label: `${name} icon` },
              onEmit: { Picked: ({ icon }) => SurfaceEditorMessage.PickedIcon({ icon }) },
            }),
          ),
        ),
      );
  },
});
