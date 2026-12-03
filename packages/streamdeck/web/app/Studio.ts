import { Layer, Schema } from 'effect';
import { Command, Component, Head, Router, UiSchema } from 'effect/ui';
import { Html, HtmlHead } from 'effect/ui/html';
import { ToastProvider } from 'effect/ui/kit';
import { backend } from '../../src/studio/StudioClient.ts';
import { ActivityScreen } from './activity/ActivityScreen.ts';
import { ToastStack } from './components/Toasts.ts';
import { Button } from './components/ui.ts';
import { DeckDraft, DeckDraftLayer } from './deck/DeckDraft.ts';
import { DeckScreen } from './deck/DeckScreen.ts';
import { Header } from './Header.ts';
import { PluginsScreen } from './plugins/PluginsScreen.ts';
import { StudioRoute } from './routes.ts';
import { SettingsScreen } from './settings/SettingsScreen.ts';

const Navigation = Router.navigable(StudioRoute);

export const StudioMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: StudioRoute },
  ClickedBackToDeck: {},
});

/**
 * The Studio: the header, the screen the URL names, and the toasts. The
 * draft profile lives in `DeckDraft`, above every screen, so it survives
 * moving between them; the one Save in the header saves it.
 */
export const StudioNoDeps = Html.component({
  name: 'Studio',
  props: Schema.Struct({ route: StudioRoute }),
  model: Schema.Struct({ route: StudioRoute }),
  message: StudioMessage,
}).make({
  init: ($) => ({ route: $.props.route }),
  update: {
    ChangedRoute: (_, { route }) => ({ route }),
    ClickedBackToDeck: ($) => $.run(Navigation.Deck.push().pipe(Command.asNoop)),
  },
  subscriptions: ({ model }) => [
    Router.subscription(StudioRoute, model.route, (route) => StudioMessage.ChangedRoute({ route })),
  ],
  head: () => [Head.titleTemplate((title) => `${title} · Stream Deck Studio`), HtmlHead.lang('en')],
  view: (h, { route }) =>
    ToastProvider(h, {
      props: { limit: 3, swipeDirections: ['right'] },
      view: (toasts) =>
        DeckDraft(h, {
          view: () =>
            h.div.class('app').children(
              Header(h, { props: { route } }),
              h.main
                .class('app-main')
                .attr('id', 'main')
                .children(
                  StudioRoute.match(route, {
                    Deck: (deck) =>
                      DeckScreen(h, { key: StudioRoute.printPath(deck), props: { route: deck } }),
                    Plugins: (plugins) =>
                      PluginsScreen(h, {
                        key: StudioRoute.printPath(plugins),
                        props: { route: plugins },
                      }),
                    Activity: (activity) =>
                      ActivityScreen(h, {
                        key: StudioRoute.printPath(activity),
                        props: { route: activity },
                      }),
                    Settings: (settings) =>
                      SettingsScreen(h, { key: StudioRoute.printPath(settings) }),
                    NotFound: () =>
                      h.section
                        .class('screen')
                        .children(
                          h.h1.class('screen-title').children('Nothing here'),
                          Button(h, 'primary')
                            .on('click', StudioMessage.ClickedBackToDeck())
                            .children('Back to the deck'),
                        ),
                  }),
                ),
              ToastStack(h, toasts),
            ),
        }),
    }),
});

/** The Studio with its engine link; the entry provides `StudioClient` and the Router. */
export const Studio = StudioNoDeps.pipe(
  Component.provide(DeckDraftLayer.pipe(Layer.provideMerge(backend))),
);
