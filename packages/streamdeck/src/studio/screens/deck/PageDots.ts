import { Effect, Layer, Schema } from 'effect';
import { Command, Component, Router, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Profile } from '../../../profile/Profile.ts';
import { isOpened, openPage, trail } from '../../editor/ProfileOps.ts';
import { StudioClient } from '../../rpc/StudioClient.ts';
import { IconButton } from '../components/ui.ts';
import { DeckMode, StudioRoute } from '../routes.ts';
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
 * The top pages under the deck, by name, always shown, with + to add one. In
 * Use a page shows it on the deck, and + adds a page and opens Edit on it; in
 * Edit a page opens it in the editor. Folders aren't listed: their keys open
 * them, and the casing's bar names them.
 */
export const PageDotsNoDeps = Html.component({
  name: 'PageDots',
  props: Schema.Struct({
    mode: DeckMode,
    /** The saved profile and the page the deck shows, for Use. */
    saved: Profile,
    onDeck: Schema.String,
    /** The page's route, to switch to Edit when a page is added from Use. */
    route: StudioRoute.subset(['Deck']),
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
      case 'ClickedAdd': {
        const added = $.send(
          DeckDraft,
          DeckDraftMessage.AddedPage({
            name: `Page ${topPages($.reads.draft.draft ?? $.props.saved).length + 1}`,
          }),
        );
        // A new page is edited: from Use, Edit opens on it.
        return $.props.mode === 'use'
          ? added.run(
              Router.patchSearch(StudioRoute, $.props.route, { mode: 'edit' }).pipe(Command.asNoop),
            )
          : added;
      }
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
    // The page the deck shows, or the top page its folder sits under.
    const top = trail(profile, current)[0]?.id ?? current;
    return h.nav
      .class('page-dots')
      .attr('aria-label', 'Pages')
      .children(
        pages.map((page) =>
          h.button
            .key(page.id)
            .class('page-dot')
            .attrs({
              type: 'button',
              title: page.name,
              'aria-current': page.id === top ? 'page' : undefined,
            })
            .on('click', PageDotsMessage.ClickedPage({ page: page.id }))
            .children(page.name),
        ),
        IconButton(h, 'plus', 'Add a page').on('click', PageDotsMessage.ClickedAdd()),
      );
  },
});

export const PageDots = PageDotsNoDeps.pipe(
  Component.provide(Layer.mergeAll(OpenOnDeck.layer, Router.PatchSearch.layer)),
);
