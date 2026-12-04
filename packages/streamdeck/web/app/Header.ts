import { Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component, UiSchema } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import type { Snapshot } from '../../src/deck/DeckBackend.ts';
import { StudioSnapshot } from '../../src/studio/Queries.ts';
import { pageName } from '../../src/studio/ProfileOps.ts';
import { Button, Icon } from './components/ui.ts';
import { DeckDraft, DeckDraftMessage } from './deck/DeckDraft.ts';
import { StudioRoute } from './routes.ts';

export const HeaderMessage = UiSchema.TaggedEnum({
  ClickedSave: {},
  ClickedDiscard: {},
  ClickedReload: {},
  ClickedKeepDraft: {},
  PressedSaveShortcut: {},
});

const sections = [
  { tag: 'Deck', label: 'Deck', icon: 'layout-grid', href: () => StudioRoute.Deck.href() },
  { tag: 'Plugins', label: 'Plugins', icon: 'blocks', href: () => StudioRoute.Plugins.href() },
  {
    tag: 'Activity',
    label: 'Activity',
    icon: 'list-checks',
    href: () => StudioRoute.Activity.href(),
  },
  { tag: 'Settings', label: 'Settings', icon: 'settings', href: () => StudioRoute.Settings.href() },
] as const;

const deviceView = <M>(h: Html.H<M>, snapshot: Snapshot) => {
  const connected = snapshot.status._tag === 'Connected';
  const stack = [snapshot.profile.home, ...snapshot.navigation.stack];
  return h.div.class('device').children(
    h.span
      .class('status-pill', connected ? 'is-connected' : 'is-unplugged')
      .attrs({
        role: 'status',
        title: snapshot.status._tag === 'Disconnected' ? snapshot.status.reason : undefined,
      })
      .children(
        h.span.class('status-dot').attr('aria-hidden', 'true'),
        connected ? 'Connected' : 'Unplugged',
      ),
    h.span.class('device-model').children(snapshot.layout.model),
    h.nav
      .class('breadcrumb')
      .attr('aria-label', 'Page on the deck')
      .children(
        h.ol.children(
          stack.map((id, index) =>
            h.li
              .key(`${index}:${id}`)
              .attr('aria-current', index === stack.length - 1 ? 'location' : undefined)
              .children(pageName(snapshot.profile, id)),
          ),
        ),
      ),
  );
};

/**
 * The app bar: sections, the device and the page it shows, and the one
 * Save/Discard bar of the draft, shown only while it has changes.
 */
export const HeaderNoDeps = Html.component({
  name: 'Header',
  props: Schema.Struct({ route: StudioRoute }),
  model: Schema.Null,
  message: HeaderMessage,
  reads: { draft: DeckDraft },
  queries: { snapshot: { query: StudioSnapshot, args: () => ({}) } },
}).make({
  init: () => null,
  update: {
    ClickedSave: ($) => $.send(DeckDraft, DeckDraftMessage.RequestedSave()),
    PressedSaveShortcut: ($) =>
      $.reads.draft.dirty ? $.send(DeckDraft, DeckDraftMessage.RequestedSave()) : $.model,
    ClickedDiscard: ($) => $.send(DeckDraft, DeckDraftMessage.RequestedDiscard()),
    ClickedReload: ($) => $.send(DeckDraft, DeckDraftMessage.RequestedReload()),
    ClickedKeepDraft: ($) => $.send(DeckDraft, DeckDraftMessage.KeptDraft()),
  },
  subscriptions: () => [
    HtmlSubscription.shortcuts([
      { key: 's', mod: true, whileTyping: true, message: HeaderMessage.PressedSaveShortcut() },
    ]),
  ],
  view: (h) => {
    const { dirty, conflict, saving } = h.reads.draft;
    const current = h.props.route._tag;
    return h.header.class('app-header').children(
      h.a
        .class('brand')
        .attr('href', StudioRoute.Deck.href())
        .children(Icon(h, 'layout-grid', 18), h.span.children('Stream Deck Studio')),
      h.nav
        .class('app-nav')
        .attr('aria-label', 'Sections')
        .children(
          sections.map((section) =>
            h.a
              .key(section.tag)
              .class('nav-link')
              .attrs({
                href: section.href(),
                'aria-current': current === section.tag ? 'page' : undefined,
              })
              .children(Icon(h, section.icon, 16), section.label),
          ),
        ),
      AsyncResult.match(h.queries.snapshot, {
        onInitial: () =>
          h.div.class('device').children(h.span.class('status-pill').children('Connecting…')),
        onFailure: () =>
          h.div
            .class('device')
            .children(
              h.span
                .class('status-pill', 'is-unplugged')
                .attr('role', 'status')
                .children('Engine offline'),
            ),
        onSuccess: ({ value }) => deviceView(h, value),
      }),
      h.div.class('savebar-slot').children(
        conflict
          ? h.div
              .class('savebar', 'is-conflict')
              .attr('role', 'region')
              .attr('aria-label', 'Draft')
              .children(
                h.span
                  .class('savebar-text')
                  .children(Icon(h, 'triangle-alert', 14), 'Changed elsewhere'),
                Button(h, 'ghost')
                  .on('click', HeaderMessage.ClickedKeepDraft())
                  .children('Keep mine'),
                Button(h, 'secondary')
                  .on('click', HeaderMessage.ClickedReload())
                  .children('Reload'),
              )
          : dirty &&
              h.div
                .class('savebar')
                .attr('role', 'region')
                .attr('aria-label', 'Draft')
                .children(
                  h.span
                    .class('savebar-text')
                    .children(
                      h.span.class('dirty-dot').attr('aria-hidden', 'true'),
                      'Unsaved changes',
                    ),
                  Button(h, 'ghost')
                    .disabled(saving)
                    .on('click', HeaderMessage.ClickedDiscard())
                    .children('Discard'),
                  Button(h, 'primary')
                    .attr('aria-keyshortcuts', 'Control+S')
                    .disabled(saving)
                    .on('click', HeaderMessage.ClickedSave())
                    .children(saving ? 'Saving…' : 'Save'),
                ),
      ),
    );
  },
});

export const Header = HeaderNoDeps.pipe(Component.provide(StudioSnapshot.layer));
