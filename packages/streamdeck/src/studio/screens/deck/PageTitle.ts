import { Schema } from 'effect';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Profile } from '../../../profile/Profile.ts';
import { findPage, isOpened, trail } from '../../editor/ProfileOps.ts';
import { DeckMode } from '../routes.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.ts';
import { Icon, IconButton } from '../components/ui.ts';
import { DeckDraft, DeckDraftMessage } from './DeckDraft.ts';

/** What the name field is for. */
export const Naming = UiSchema.TaggedEnum({ NewFolder: {}, Rename: {} });
export type Naming = typeof Naming.Type;

export const PageTitleMessage = UiSchema.TaggedEnum({
  ClickedCrumb: { page: Schema.String },
  ClickedNewFolder: {},
  ClickedRename: {},
  UpdatedName: { text: Schema.String },
  SubmittedName: {},
  PressedNameKey: { key: Schema.String },
  ClickedDelete: {},
  ConfirmedDelete: {},
  ClosedConfirm: {},
});

export const PageTitleModel = Schema.Struct({
  naming: Schema.NullOr(Naming),
  text: Schema.String,
  /** Set when an empty name was submitted. */
  error: Schema.NullOr(Schema.String),
  deleting: Schema.Boolean,
});

/**
 * The deck's page, in the casing's bar beside the logo, as a path: Home ›
 * Lights. In Use it is the page the deck shows. In Edit it is the page being
 * edited: a page above it opens it, its name renames it, and beside it a
 * folder (a new page, opened by a key here) is added or the page deleted.
 * The home page stays.
 */
export const PageTitle = Html.component({
  name: 'PageTitle',
  props: Schema.Struct({ mode: DeckMode, saved: Profile, onDeck: Schema.String }),
  model: PageTitleModel,
  message: PageTitleMessage,
  reads: { draft: DeckDraft },
}).make({
  init: () => ({ naming: null, text: '', error: null, deleting: false }),
  update: ($, message) => {
    const { draft, page } = $.reads.draft;
    switch (message._tag) {
      case 'ClickedCrumb':
        return $.send(DeckDraft, DeckDraftMessage.OpenedPage({ page: message.page }));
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
    const { mode, saved, onDeck } = h.props;
    const { draft, page: editing } = h.reads.draft;
    const editingNow = mode === 'edit' && draft !== null;
    const profile = editingNow ? draft : saved;
    const path = trail(profile, editingNow ? editing : onDeck);
    const page = path.at(-1);
    if (page === undefined)
      return h.nav.class('page-title').attr('aria-label', 'Current page').children();
    const home = page.id === profile.home;
    const icon = home ? 'house' : isOpened(profile, page.id) ? 'folder' : 'file';
    const nameId = h.id('name');
    const above = path.slice(0, -1).flatMap((parent) => [
      editingNow
        ? h.button
            .key(parent.id)
            .class('page-crumb')
            .attr('type', 'button')
            .on('click', PageTitleMessage.ClickedCrumb({ page: parent.id }))
            .children(parent.name)
        : h.span.key(parent.id).class('page-crumb').children(parent.name),
      h.span
        .key(`${parent.id}:sep`)
        .class('page-crumb-sep')
        .attr('aria-hidden', 'true')
        .children('›'),
    ]);
    return h.nav
      .class('page-title')
      .attr('aria-label', 'Current page')
      .children(
        above,
        !editingNow || model.naming === null
          ? [
              editingNow
                ? h.button
                    .class('page-name')
                    .attrs({ type: 'button', title: `Rename ${page.name}`, 'aria-current': 'page' })
                    .on('click', PageTitleMessage.ClickedRename())
                    .children(Icon(h, icon, 14), page.name)
                : h.span
                    .class('page-name')
                    .attr('aria-current', 'page')
                    .children(Icon(h, icon, 14), page.name),
              editingNow &&
                IconButton(h, 'folder-plus', 'New folder').on(
                  'click',
                  PageTitleMessage.ClickedNewFolder(),
                ),
              editingNow &&
                !home &&
                IconButton(h, 'trash-2', `Delete ${page.name}`).on(
                  'click',
                  PageTitleMessage.ClickedDelete(),
                ),
            ]
          : h.form
              .class('page-name-form')
              .on('submit', PageTitleMessage.SubmittedName())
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
                  .on('input', ({ value }) => PageTitleMessage.UpdatedName({ text: value }))
                  .on('keydown', ({ key }) =>
                    key === 'Escape' ? PageTitleMessage.PressedNameKey({ key }) : undefined,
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
          description: 'Its keys go with it, and keys that open it are cleared.',
          confirm: 'Delete page',
          onConfirm: PageTitleMessage.ConfirmedDelete(),
          onClose: PageTitleMessage.ClosedConfirm(),
        }),
      );
  },
});
