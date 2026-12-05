import { Schema } from 'effect';
import { Command, Component, Router, UiSchema } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import { Icon } from '../components/ui.ts';
import { StudioRoute } from '../routes.ts';
import { DeckDraft, DeckDraftMessage } from './DeckDraft.ts';

const DeckRoute = StudioRoute.subset(['Deck']);

export const EditControlsMessage = UiSchema.TaggedEnum({
  ClickedDone: {},
  ClickedCancel: {},
  ChangedDraft: {},
  PressedSaveShortcut: {},
  ClickedKeepDraft: {},
  ClickedReload: {},
});

/**
 * Editing, beside the page dots: a pencil starts it; while editing, ✓ saves
 * and finishes, ✕ drops the changes and finishes. Ctrl+S saves and keeps
 * editing. When the profile changed elsewhere meanwhile, it asks whose wins.
 */
export const EditControlsNoDeps = Html.component({
  name: 'EditControls',
  props: Schema.Struct({ route: DeckRoute }),
  /** ✓ was pressed with changes: finish once the save lands. */
  model: Schema.Struct({ finishing: Schema.Boolean }),
  message: EditControlsMessage,
  reads: { draft: { owner: DeckDraft, onChange: () => EditControlsMessage.ChangedDraft() } },
}).make({
  init: () => ({ finishing: false }),
  update: ($, message) => {
    // Leaving Edit leaves the selection too: Use has no editor.
    const leave = () =>
      Router.patchSearch(StudioRoute, $.props.route, { mode: 'use' }).pipe(Command.asNoop);
    const deselect = DeckDraftMessage.SelectedSurface({ selection: null });
    const { dirty, saving } = $.reads.draft;
    switch (message._tag) {
      case 'ClickedDone':
        return dirty
          ? $.evolve({ finishing: true }).send(DeckDraft, DeckDraftMessage.RequestedSave())
          : $.send(DeckDraft, deselect).run(leave());
      case 'ChangedDraft':
        // Saved: finish. Failed (still dirty, no longer saving): stay, with the toast.
        if (!$.model.finishing || saving) return $.model;
        return dirty
          ? $.evolve({ finishing: false })
          : $.evolve({ finishing: false }).send(DeckDraft, deselect).run(leave());
      case 'ClickedCancel':
        return $.send(DeckDraft, DeckDraftMessage.RequestedDiscard())
          .send(DeckDraft, deselect)
          .run(leave());
      case 'PressedSaveShortcut':
        return dirty ? $.send(DeckDraft, DeckDraftMessage.RequestedSave()) : $.model;
      case 'ClickedKeepDraft':
        return $.send(DeckDraft, DeckDraftMessage.KeptDraft());
      case 'ClickedReload':
        return $.send(DeckDraft, DeckDraftMessage.RequestedReload());
    }
  },
  subscriptions: ({ props }) => [
    props.route.search.mode === 'edit' &&
      HtmlSubscription.shortcuts([
        {
          key: 's',
          mod: true,
          whileTyping: true,
          message: EditControlsMessage.PressedSaveShortcut(),
        },
      ]),
  ],
  view: (h, model) => {
    const { route } = h.props;
    const { dirty, saving, conflict } = h.reads.draft;
    if (route.search.mode === 'use')
      return h.span.class('edit-controls').children(
        h.a
          .class('icon-button', 'edit-toggle')
          .attrs({
            href: StudioRoute.Deck.href({ search: { ...route.search, mode: 'edit' } }),
            'aria-label': 'Edit the deck',
            title: 'Edit the deck',
          })
          .children(Icon(h, 'pencil', 16)),
      );
    const busy = saving || model.finishing;
    return h.span
      .class('edit-controls', 'is-editing')
      .attr('role', 'group')
      .attr('aria-label', dirty ? 'Editing, unsaved changes' : 'Editing')
      .children(
        h.button
          .class('icon-button', 'edit-done', dirty && 'is-dirty')
          .attrs({
            type: 'button',
            'aria-label': 'Save',
            title: 'Save (Ctrl+S keeps editing)',
            'aria-keyshortcuts': 'Control+S',
          })
          .disabled(busy)
          .on('click', EditControlsMessage.ClickedDone())
          .children(Icon(h, busy ? 'loader' : 'check', 20)),
        h.button
          .class('icon-button', 'edit-cancel')
          .attrs({
            type: 'button',
            'aria-label': 'Cancel',
            title: 'Cancel',
          })
          .disabled(busy)
          .on('click', EditControlsMessage.ClickedCancel())
          .children(Icon(h, 'x', 20)),
        dirty &&
          h.span.class('dirty-dot').attrs({ 'aria-hidden': 'true', title: 'Unsaved changes' }),
        conflict &&
          h.span
            .class('edit-conflict')
            .attr('role', 'status')
            .children(
              Icon(h, 'triangle-alert', 14),
              'Changed elsewhere',
              h.button
                .class('link-button')
                .attr('type', 'button')
                .on('click', EditControlsMessage.ClickedKeepDraft())
                .children('Keep mine'),
              h.button
                .class('link-button')
                .attr('type', 'button')
                .on('click', EditControlsMessage.ClickedReload())
                .children('Reload'),
            ),
      );
  },
});

export const EditControls = EditControlsNoDeps.pipe(Component.provide(Router.PatchSearch.layer));
