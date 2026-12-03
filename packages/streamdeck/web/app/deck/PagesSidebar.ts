import { Schema } from 'effect';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { findPage, isOpened } from '../../../src/studio/ProfileOps.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.ts';
import { Button, Icon, IconButton } from '../components/ui.ts';
import { DeckDraft, DeckDraftMessage } from './DeckDraft.ts';

/** What the name field is for. */
export const Naming = UiSchema.TaggedEnum({
  NewPage: {},
  NewFolder: {},
  Rename: { page: Schema.String },
});
export type Naming = typeof Naming.Type;

export const PagesSidebarMessage = UiSchema.TaggedEnum({
  ClickedPage: { page: Schema.String },
  ClickedNewPage: {},
  ClickedNewFolder: {},
  ClickedRename: { page: Schema.String },
  UpdatedName: { text: Schema.String },
  SubmittedName: {},
  PressedNameKey: { key: Schema.String },
  ClickedDelete: { page: Schema.String },
  ConfirmedDelete: {},
  ClosedConfirm: {},
});

export const PagesSidebarModel = Schema.Struct({
  naming: Schema.NullOr(Naming),
  text: Schema.String,
  /** Set when an empty name was submitted. */
  error: Schema.NullOr(Schema.String),
  deleting: Schema.NullOr(Schema.String),
});

/**
 * The draft's pages: open one to edit it, add a page or a folder (a page
 * plus a key that opens it), rename, delete. The home page stays.
 */
export const PagesSidebar = Html.component({
  name: 'PagesSidebar',
  model: PagesSidebarModel,
  message: PagesSidebarMessage,
  reads: { draft: DeckDraft },
}).make({
  init: () => ({ naming: null, text: '', error: null, deleting: null }),
  update: ($, message) => {
    const { draft } = $.reads.draft;
    const count = draft?.pages.length ?? 0;
    switch (message._tag) {
      case 'ClickedPage':
        return $.send(DeckDraft, DeckDraftMessage.OpenedPage({ page: message.page }));
      case 'ClickedNewPage':
        return $.evolve({ naming: Naming.NewPage(), text: `Page ${count + 1}`, error: null });
      case 'ClickedNewFolder':
        return $.evolve({ naming: Naming.NewFolder(), text: 'New folder', error: null });
      case 'ClickedRename':
        return $.evolve({
          naming: Naming.Rename({ page: message.page }),
          text: draft === null ? '' : (findPage(draft, message.page)?.name ?? ''),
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
          NewPage: () => done.send(DeckDraft, DeckDraftMessage.AddedPage({ name })),
          NewFolder: () => done.send(DeckDraft, DeckDraftMessage.AddedFolder({ name })),
          Rename: ({ page }) => done.send(DeckDraft, DeckDraftMessage.RenamedPage({ page, name })),
        });
      }
      case 'ClickedDelete':
        return $.evolve({ deleting: message.page });
      case 'ConfirmedDelete':
        return $.model.deleting === null
          ? $.model
          : $.evolve({ deleting: null }).send(
              DeckDraft,
              DeckDraftMessage.RemovedPage({ page: $.model.deleting }),
            );
      case 'ClosedConfirm':
        return $.evolve({ deleting: null });
    }
  },
  view: (h, model) => {
    const { draft, page: current } = h.reads.draft;
    if (draft === null) return h.nav.class('pages').attr('aria-label', 'Pages').children();
    const nameId = h.id('name');
    const nameForm = (label: string, submit: string) =>
      h.form
        .class('page-name-form')
        .on('submit', PagesSidebarMessage.SubmittedName())
        .children(
          h.label.class('sr-only').attr('for', nameId).children(label),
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
            .on('input', ({ value }) => PagesSidebarMessage.UpdatedName({ text: value }))
            .on('keydown', ({ key }) =>
              key === 'Escape' ? PagesSidebarMessage.PressedNameKey({ key }) : undefined,
            ),
          h.button
            .attr('type', 'submit')
            .class('button', 'button-primary', 'button-small')
            .children(submit),
          model.error !== null &&
            h.p.class('field-error').attr('id', `${nameId}-error`).children(model.error),
        );
    const deleting = model.deleting === null ? undefined : findPage(draft, model.deleting);
    return h.nav
      .class('pages')
      .attr('aria-label', 'Pages')
      .children(
        h.h2.class('pages-title').children('Pages'),
        h.ul.class('page-list').children(
          draft.pages.map((page) => {
            const home = page.id === draft.home;
            const renaming = model.naming?._tag === 'Rename' && model.naming.page === page.id;
            return h.li
              .key(page.id)
              .class('page-item', page.id === current && 'is-current')
              .children(
                renaming
                  ? nameForm(`Rename ${page.name}`, 'Rename')
                  : [
                      h.button
                        .attrs({
                          type: 'button',
                          'aria-current': page.id === current ? 'page' : undefined,
                        })
                        .class('page-button')
                        .on('click', PagesSidebarMessage.ClickedPage({ page: page.id }))
                        .children(
                          Icon(
                            h,
                            home ? 'house' : isOpened(draft, page.id) ? 'folder' : 'file',
                            14,
                          ),
                          h.span.class('page-name').children(page.name),
                          home && h.span.class('sr-only').children('(home)'),
                        ),
                      h.span
                        .class('page-tools')
                        .children(
                          IconButton(h, 'pencil', `Rename ${page.name}`).on(
                            'click',
                            PagesSidebarMessage.ClickedRename({ page: page.id }),
                          ),
                          !home &&
                            IconButton(h, 'trash-2', `Delete ${page.name}`).on(
                              'click',
                              PagesSidebarMessage.ClickedDelete({ page: page.id }),
                            ),
                        ),
                    ],
              );
          }),
        ),
        model.naming !== null && model.naming._tag !== 'Rename'
          ? nameForm(model.naming._tag === 'NewPage' ? 'New page name' : 'New folder name', 'Add')
          : h.div.class('page-add').children(
              Button(h, 'ghost')
                .class('button-small')
                .on('click', PagesSidebarMessage.ClickedNewPage())
                .children(Icon(h, 'plus', 14), 'Page'),
              Button(h, 'ghost')
                .class('button-small')
                .attr('title', 'A new page, opened by a key on this page')
                .on('click', PagesSidebarMessage.ClickedNewFolder())
                .children(Icon(h, 'folder-plus', 14), 'Folder'),
            ),
        ConfirmDialog(h, {
          open: deleting !== undefined,
          title: `Delete “${deleting?.name ?? ''}”?`,
          description:
            'Its keys go with it, and keys that open it are cleared. Nothing changes on the deck until you save.',
          confirm: 'Delete page',
          onConfirm: PagesSidebarMessage.ConfirmedDelete(),
          onClose: PagesSidebarMessage.ClosedConfirm(),
        }),
      );
  },
});
