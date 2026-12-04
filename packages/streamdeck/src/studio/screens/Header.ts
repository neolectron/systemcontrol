import { Schema } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import type { Snapshot } from '../../surfaces/DeckBackend.ts';
import { StudioSnapshot } from '../rpc/Queries.ts';
import { pageName } from '../editor/ProfileOps.ts';
import { Icon } from './components/ui.ts';
import { StudioRoute } from './routes.ts';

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
 * The app bar: the device and the page it shows. Saving lives with the deck,
 * beside its page dots.
 */
export const HeaderNoDeps = Html.component({
  name: 'Header',
  props: Schema.Struct({ route: StudioRoute }),
  model: Schema.Null,
  message: Schema.Never,
  queries: { snapshot: { query: StudioSnapshot, args: () => ({}) } },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    return h.header.class('app-header').children(
      h.a
        .class('brand')
        .attr('href', StudioRoute.Deck.href())
        .children(Icon(h, 'layout-grid', 18), h.span.children('Stream Deck Studio')),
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
    );
  },
});

export const Header = HeaderNoDeps.pipe(Component.provide(StudioSnapshot.layer));
