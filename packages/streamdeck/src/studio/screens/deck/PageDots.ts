import { Effect, Schema } from 'effect';
import { Command, Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Profile } from '../../../profile/Profile.ts';
import { findPage, isOpened, openPage } from '../../editor/ProfileOps.ts';
import { StudioClient } from '../../rpc/StudioClient.ts';
import { Icon, IconButton } from '../components/ui.ts';
import { DeckMode } from '../routes.ts';
import { DeckDraft, DeckDraftMessage } from './DeckDraft.ts';

export const PageDotsMessage = UiSchema.TaggedEnum({
  ClickedPage: { page: Schema.String },
  ClickedAdd: {},
  OpenedOnDeck: {},
});

/** Shows a page on the deck, as its key would. */
export class OpenOnDeck extends Command.Service<OpenOnDeck>()('studio/OpenOnDeck', {
  args: { page: Schema.String },
  success: PageDotsMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* StudioClient;
      return ({ page }) =>
        client
          .Invoke({ action: openPage, input: { page } })
          .pipe(Effect.ignore, Effect.as(PageDotsMessage.OpenedOnDeck()));
    }),
  );
}

/** The pages to switch between: every page but folders, which their keys open. */
export const topPages = (profile: Profile) =>
  profile.pages.filter((page) => page.id === profile.home || !isOpened(profile, page.id));

/**
 * The pages under the deck, as dots numbered like the official app's. In Use
 * a dot shows that page on the deck; in Edit it opens it in the editor, and
 * + adds one. A folder being shown appears beside them.
 */
export const PageDotsNoDeps = Html.component({
  name: 'PageDots',
  props: Schema.Struct({
    mode: DeckMode,
    /** The saved profile and the page the deck shows, for Use. */
    saved: Profile,
    onDeck: Schema.String,
  }),
  model: Schema.Null,
  message: PageDotsMessage,
  reads: { draft: DeckDraft },
}).make({
  init: () => null,
  update: ($, message) => {
    switch (message._tag) {
      case 'ClickedPage':
        return $.props.mode === 'use'
          ? $.run(OpenOnDeck.make({ page: message.page }))
          : $.send(DeckDraft, DeckDraftMessage.OpenedPage({ page: message.page }));
      case 'ClickedAdd':
        return $.send(
          DeckDraft,
          DeckDraftMessage.AddedPage({
            name: `Page ${topPages($.reads.draft.draft ?? $.props.saved).length + 1}`,
          }),
        );
      case 'OpenedOnDeck':
        return $.model;
    }
  },
  view: (h) => {
    const { mode, saved, onDeck } = h.props;
    const { draft, page: editing } = h.reads.draft;
    const profile = mode === 'use' ? saved : (draft ?? saved);
    const current = mode === 'use' ? onDeck : editing;
    const pages = topPages(profile);
    const folder = pages.some((page) => page.id === current)
      ? undefined
      : findPage(profile, current);
    return h.nav
      .class('page-dots')
      .attr('aria-label', 'Pages')
      .children(
        pages.map((page, index) =>
          h.button
            .key(page.id)
            .class('page-dot')
            .attrs({
              type: 'button',
              title: page.name,
              'aria-label': page.name,
              'aria-current': page.id === current ? 'page' : undefined,
            })
            .on('click', PageDotsMessage.ClickedPage({ page: page.id }))
            .children(String(index + 1)),
        ),
        mode === 'edit' &&
          IconButton(h, 'plus', 'Add a page').on('click', PageDotsMessage.ClickedAdd()),
        folder !== undefined &&
          h.span
            .class('page-folder')
            .attr('aria-current', 'page')
            .children(Icon(h, 'folder', 14), folder.name),
      );
  },
});

export const PageDots = PageDotsNoDeps.pipe(Component.provide(OpenOnDeck.layer));
