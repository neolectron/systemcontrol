import { Schema } from 'effect';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { findPage, isOpened } from '../../editor/ProfileOps.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.ts';
import { Button, Icon, IconButton } from '../components/ui.ts';
import { DeckDraft, DeckDraftMessage } from './DeckDraft.ts';

/** What the name field is for. */
export const Naming = UiSchema.TaggedEnum({ NewFolder: {}, Rename: {} });
export type Naming = typeof Naming.Type;

export const PageBarMessage = UiSchema.TaggedEnum({
  ClickedNewFolder: {},
  ClickedRename: {},
  UpdatedName: { text: Schema.String },
  SubmittedName: {},
  PressedNameKey: { key: Schema.String },
  ClickedDelete: {},
  ConfirmedDelete: {},
  ClosedConfirm: {},
});

export const PageBarModel = Schema.Struct({
  naming: Schema.NullOr(Naming),
  text: Schema.String,
  /** Set when an empty name was submitted. */
  error: Schema.NullOr(Schema.String),
  deleting: Schema.Boolean,
});

/**
 * The page being edited, above the inspector: rename it, add a folder (a
 * page plus a key here that opens it), delete it. The home page stays.
 */
export const PageBar = Html.component({
  name: 'PageBar',
  model: PageBarModel,
  message: PageBarMessage,
  reads: { draft: DeckDraft },
}).make({
  init: () => ({ naming: null, text: '', error: null, deleting: false }),
  update: ($, message) => {
    const { draft, page } = $.reads.draft;
    switch (message._tag) {
      case 'ClickedNewFolder':
        return $.evolve({ naming: Naming.NewFolder(), text: 'New folder', error: null });
      case 'ClickedRename':
        return $.evolve({
          naming: Naming.Rename(),
          text: draft === null ? '' : (findPage(draft, page)?.name ?? ''),
          error: null,
        });
      case 'UpdatedName':
        return $.evolve({ text: message.text, error: null });
      case 'PressedNameKey':
        return message.key === 'Escape' ? $.evolve({ naming: null, error: null }) : $.model;
      case 'SubmittedName': {
        const name = $.model.text.trim();
        const { naming } = $.model;
        if (naming === null) return $.model;
        if (name === '') return $.evolve({ error: 'Give it a name' });
        const done = $.evolve({ naming: null, text: '', error: null });
        return Naming.match(naming, {
          NewFolder: () => done.send(DeckDraft, DeckDraftMessage.AddedFolder({ name })),
          Rename: () => done.send(DeckDraft, DeckDraftMessage.RenamedPage({ page, name })),
        });
      }
      case 'ClickedDelete':
        return $.evolve({ deleting: true });
      case 'ConfirmedDelete':
        return $.evolve({ deleting: false }).send(
          DeckDraft,
          DeckDraftMessage.RemovedPage({ page }),
        );
      case 'ClosedConfirm':
        return $.evolve({ deleting: false });
    }
  },
  view: (h, model) => {
    const { draft, page: pageId } = h.reads.draft;
    const page = draft === null ? undefined : findPage(draft, pageId);
    if (draft === null || page === undefined) return h.div.class('page-bar').children();
    const home = page.id === draft.home;
    const nameId = h.id('name');
    return h.div
      .class('page-bar')
      .attr('aria-label', `Page ${page.name}`)
      .children(
        model.naming === null
          ? [
              h.span
                .class('page-bar-name')
                .children(
                  Icon(h, home ? 'house' : isOpened(draft, page.id) ? 'folder' : 'file', 14),
                  page.name,
                ),
              h.span.class('page-bar-tools').children(
                IconButton(h, 'pencil', `Rename ${page.name}`).on(
                  'click',
                  PageBarMessage.ClickedRename(),
                ),
                Button(h, 'ghost')
                  .class('button-small')
                  .attr('title', 'A new page, opened by a key on this page')
                  .on('click', PageBarMessage.ClickedNewFolder())
                  .children(Icon(h, 'folder-plus', 14), 'New folder'),
                !home &&
                  IconButton(h, 'trash-2', `Delete ${page.name}`).on(
                    'click',
                    PageBarMessage.ClickedDelete(),
                  ),
              ),
            ]
          : h.form
              .class('page-name-form')
              .on('submit', PageBarMessage.SubmittedName())
              .children(
                h.label
                  .class('sr-only')
                  .attr('for', nameId)
                  .children(
                    model.naming._tag === 'NewFolder' ? 'New folder name' : `Rename ${page.name}`,
                  ),
                h.input
                  .class('input', 'input-small')
                  .attrs({
                    id: nameId,
                    type: 'text',
                    autofocus: '',
                    'aria-invalid': model.error === null ? undefined : 'true',
                    'aria-describedby': model.error === null ? undefined : `${nameId}-error`,
                  })
                  .value(model.text)
                  .on('input', ({ value }) => PageBarMessage.UpdatedName({ text: value }))
                  .on('keydown', ({ key }) =>
                    key === 'Escape' ? PageBarMessage.PressedNameKey({ key }) : undefined,
                  ),
                h.button
                  .attr('type', 'submit')
                  .class('button', 'button-primary', 'button-small')
                  .children(model.naming._tag === 'NewFolder' ? 'Add' : 'Rename'),
                model.error !== null &&
                  h.p.class('field-error').attr('id', `${nameId}-error`).children(model.error),
              ),
        ConfirmDialog(h, {
          open: model.deleting,
          title: `Delete “${page.name}”?`,
          description:
            'Its keys go with it, and keys that open it are cleared. Nothing changes on the deck until you save.',
          confirm: 'Delete page',
          onConfirm: PageBarMessage.ConfirmedDelete(),
          onClose: PageBarMessage.ClosedConfirm(),
        }),
      );
  },
});
