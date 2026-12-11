import { KeyValueStore } from 'effect/persistence';
import { NodeHttpServer, NodeServices, NodeSocket } from '@effect/platform-node';
import { assert, it } from '@effect/vitest';
import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Json from '@systemcontrol/core/contract/Json.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import { Registry } from '@systemcontrol/core/registry/Registry.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Store } from '@systemcontrol/core/store/Store.ts';
import { Context, Effect, Exit, Layer, Ref, Schema, SubscriptionRef } from 'effect';
import { HttpRouter, HttpServer, FetchHttpClient } from 'effect/http';
import { RpcClient, RpcSerialization } from 'effect/rpc';
import { Router } from 'effect/ui';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { createServer } from 'node:http';
import { DeckState } from '../profile/DeckState.ts';
import type { Profile } from '../profile/Profile.ts';
import * as Mock from '../device/Mock.ts';
import * as Engine from '../engine/Engine.ts';
import * as Server from './rpc/Server.ts';
import { StudioClient } from './rpc/StudioClient.ts';
import { StudioRpcs } from './rpc/StudioRpcs.ts';
import { StudioRoute, type Pane } from './screens/routes.ts';
import { Studio } from './screens/Studio.ts';

/**
 * The whole Studio, as a user drives it: the real engine on the mock deck,
 * the real RPC server on a socket, and the Studio app mounted on the test
 * host with `StudioClient` over a real websocket.
 */

const Lamp = Source.make('demo.lamp', {
  title: 'Lamp',
  description: 'A lamp.',
  value: Schema.Boolean,
  present: (on) => ({
    icon: 'lamp',
    title: 'Lamp',
    value: on ? 'On' : 'Off',
    tone: on ? 'active' : 'neutral',
  }),
});
const Demo = Plugin.make('demo', {
  title: 'Demo',
  description: 'A lamp to toggle.',
  icon: 'lamp',
  actions: [
    Action.make('demo.toggle', {
      title: 'Toggle lamp',
      description: 'Turns the lamp on or off.',
      icon: 'lamp',
      feedback: () => Source.ref(Lamp, {}),
    }),
  ],
  sources: [Lamp],
  presets: [
    // The strip as the lamp's app: every dial shows it and toggles it.
    Preset.make('demo.lamp-strip', {
      title: 'Lamp strip',
      description: 'Every dial shows the lamp and toggles it.',
      icon: 'lamp',
      surface: 'strip',
      tile: (_, { dials }) =>
        Array.from({ length: dials }, () => ({
          press: { action: 'demo.toggle', input: {} },
          show: { operation: 'demo.lamp', input: {} },
        })),
    }),
    // Needs a value before it does anything: placed first, set up after.
    Preset.make('demo.dim-key', {
      title: 'Dim',
      description: 'Sets the deck backlight to a level.',
      icon: 'sun-dim',
      surface: 'key',
      config: Schema.Struct({
        percent: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
      }),
      tile: ({ percent }) => ({ tap: { action: 'deck.set-brightness', input: { percent } } }),
    }),
  ],
});

const profile: Profile = {
  home: 'home',
  pages: [
    {
      id: 'home',
      name: 'Home',
      keys: { '0': { tap: { action: 'demo.toggle', input: {} } } },
      // A turn-only dial shows its action's feedback face, asked with no rotation.
      dials: { '0': { turn: { action: 'deck.adjust-brightness', input: {} } } },
    },
  ],
};

const keyWrites = (mock: ReturnType<typeof Mock.make>, key: number) =>
  mock.writes.filter((write) => write.kind === 'key' && write.index === key).length;

/** Retries a check until it passes: the engine answers over a real socket, outside the test host's settle. */
const eventually = <A, E>(what: string, check: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    let last: Exit.Exit<A, E> | undefined;
    for (let attempt = 0; attempt < 250; attempt++) {
      last = yield* Effect.exit(check);
      if (Exit.isSuccess(last)) return last.value;
      yield* Effect.sleep('20 millis');
    }
    return yield* Effect.die(new Error(`Timed out waiting until ${what}: ${String(last)}`));
  });
const until = (what: string, predicate: () => boolean) =>
  eventually(
    what,
    Effect.suspend(() => (predicate() ? Effect.void : Effect.fail('pending' as const))),
  );

const surface = (name: string) => Locator.attr('data-surface', name);

it.live(
  'a user presses keys, edits the profile, saves it and follows the deck from the browser',
  () =>
    Effect.gen(function* () {
      // The engine and its RPC server.
      const mock = Mock.make();
      const lamp = yield* SubscriptionRef.make(false);
      const toggles = yield* Ref.make(0);
      const demo = Demo.toLayer(
        Effect.succeed({
          'demo.toggle': () =>
            Effect.andThen(
              Ref.update(toggles, (n) => n + 1),
              SubscriptionRef.update(lamp, (on) => !on),
            ),
          'demo.lamp': () => SubscriptionRef.changes(lamp),
        }),
      );
      const engine = Engine.layer({ scan: '10 millis' }).pipe(
        Layer.provideMerge(demo),
        Layer.provideMerge(Registry.layer),
        Layer.provide([mock.layer, Store.layerMemory, NodeServices.layer, FetchHttpClient.layer]),
      );
      const server = yield* Layer.build(
        HttpRouter.serve(Server.routes({ port: 0 })).pipe(
          Layer.provide(FetchHttpClient.layer),
          Layer.provideMerge(engine),
          Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, host: '127.0.0.1' })),
        ),
      );
      const state = Context.get(server, DeckState);
      const registry = Context.get(server, Registry);
      const { address } = Context.get(server, HttpServer.HttpServer);
      yield* state.save(profile);
      const port = 'port' in address ? address.port : 0;

      // The browser side: what web/main.ts provides, with a memory Router and Node's WebSocket.
      const client = Layer.effect(StudioClient, RpcClient.make(StudioRpcs)).pipe(
        Layer.provide(RpcClient.layerProtocolSocket({ retryTransientErrors: true })),
        Layer.provide([
          NodeSocket.layerWebSocket(`ws://127.0.0.1:${port}/rpc`),
          RpcSerialization.layerJson,
        ]),
      );
      const browser = yield* Layer.build(
        Layer.mergeAll(
          Router.memory({ routes: StudioRoute, url: '/' }),
          client,
          KeyValueStore.layerMemory,
        ).pipe(Layer.provideMerge(TestHost.layer())),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Studio, Router.props(StudioRoute));
        const see = (what: string, locator: Locator.Locator) =>
          eventually(what, play.expect(locator).toExist());
        // The browser Router follows a link to a URL its routes parse; the test host has no such listener.
        const router = yield* Router.Router;
        const follow = (name: string, href: string) =>
          Effect.andThen(
            play.expect(HtmlLocator.role('link', { name })).toHaveAttribute('href', href),
            router.navigate(href),
          );

        // ── Use: the live deck view shows faces from the engine.
        yield* see(
          'the deck connects',
          Locator.and(Locator.className('casing-logo'), Locator.attr('data-status', 'connected')),
        );
        yield* see(
          'key 0 shows the lamp face',
          Locator.inside(surface('key:0'), Locator.text('Off')),
        );
        yield* see(
          'dial 0 shows the brightness face',
          Locator.inside(surface('screen:0:1'), Locator.text('70 %')),
        );

        // A click is a press: the action runs, the device and the browser both redraw.
        const before = keyWrites(mock, 0);
        yield* play.click(surface('key:0'));
        yield* until('the lamp toggled', () => Effect.runSync(Ref.get(toggles)) === 1);
        yield* until('the device redrew key 0', () => keyWrites(mock, 0) > before);
        yield* see(
          'the browser shows the new face',
          Locator.inside(surface('key:0'), Locator.text('On')),
        );

        // Turning and pressing a physical knob turns and presses the browser's, over the socket.
        const rotor = (angle: number) =>
          Locator.inside(
            surface('knob:1'),
            Locator.and(Locator.tag('g'), Locator.attr('transform', `rotate(${angle} 32 32)`)),
          );
        yield* see('knob 1 rests', rotor(0));
        yield* mock.input({ _tag: 'DialRotate', dial: 1, delta: 3 });
        yield* see('knob 1 turned 45° with the physical one', rotor(45));
        yield* mock.input({ _tag: 'DialDown', dial: 1 });
        yield* see(
          'knob 1 is drawn held down with the physical one',
          Locator.inside(
            surface('knob:1'),
            Locator.and(Locator.tag('svg'), Locator.attr('data-down')),
          ),
        );
        yield* mock.input({ _tag: 'DialUp', dial: 1 });

        // ── Edit: put an action on an empty key from the library.
        // ── Edit: the pencil beside the page dots.
        const edit = follow(
          'Edit the deck',
          StudioRoute.Deck.href({ search: { mode: 'edit', pane: 'library' } }),
        );
        // ✓ saves and finishes; the pencil edits again.
        const save = Effect.andThen(
          play.click(HtmlLocator.role('button', { name: 'Save' })),
          Effect.andThen(
            see('editing finished', HtmlLocator.role('link', { name: 'Edit the deck' })),
            edit,
          ),
        );
        yield* edit;
        yield* see(
          'the editor opens',
          HtmlLocator.role('grid', { name: 'Keys and dials of Home' }),
        );
        // Edit previews draw live faces too.
        yield* see(
          'the preview shows the lamp face',
          Locator.inside(HtmlLocator.role('gridcell', { name: /^Key 1,/ }), Locator.text('On')),
        );
        yield* see(
          'the dial preview shows its face',
          Locator.inside(HtmlLocator.role('gridcell', { name: /^Dial 1/ }), Locator.text('70 %')),
        );
        yield* play.click(HtmlLocator.role('gridcell', { name: 'Key 3, empty' }));
        yield* see('the side column edits it', HtmlLocator.role('region', { name: /Key 3$/ }));
        // Put an action on it from its plugin in the library; its editor shows its settings.
        yield* play.click(HtmlLocator.role('button', { name: 'Stream Deck' }));
        // In the grid, its key opens it below, with + to put it on the deck.
        yield* play.click(Locator.attr('data-operation', 'deck.set-brightness'));
        yield* play.click(HtmlLocator.role('button', { name: 'Put Set brightness on the deck' }));
        yield* see(
          'its editor shows it on Press, with its settings',
          Locator.inside(Locator.className('slot-row'), Locator.text('Set brightness')),
        );
        yield* play.type(
          Locator.inside(
            Locator.className('surface-editor'),
            HtmlLocator.role('textbox', { name: /Percent/ }),
          ),
          '40',
        );
        yield* play.type(HtmlLocator.role('textbox', { name: 'Title' }), 'Dim');

        const writes = keyWrites(mock, 2);
        yield* save;
        yield* until('the device drew the new key', () => keyWrites(mock, 2) > writes);
        const saved = yield* state.profile.get;
        assert.deepStrictEqual(saved.pages[0]?.keys['2'], {
          tap: { action: 'deck.set-brightness', input: { percent: 40 } },
          label: 'Dim',
        });
        yield* see('the save bar goes away', Locator.text('Saved'));
        yield* play.expect(Locator.text('Unsaved changes')).toBeAbsent();

        // ── An action dragged from the library onto a key, as in the official app.
        yield* play.click(HtmlLocator.role('button', { name: 'Demo' }));
        yield* play.drop(HtmlLocator.role('gridcell', { name: 'Key 6, empty' }), {
          data: { 'application/x-deck-operation': 'demo.toggle' },
        });
        yield* see(
          'the side column edits the dropped key',
          HtmlLocator.role('region', { name: /Key 6$/ }),
        );
        yield* save;
        yield* until(
          'the dropped action is saved',
          () =>
            Effect.runSync(state.profile.get.pipe(Effect.orDie)).pages[0]?.keys['5']?.tap
              ?.action === 'demo.toggle',
        );

        // ── A plugin's preset dropped on a key: placed unconfigured, set up, then live.
        yield* play.drop(HtmlLocator.role('gridcell', { name: 'Key 8, empty' }), {
          data: { 'application/x-deck-preset': 'demo.dim-key' },
        });
        yield* see(
          'the tile asks to be set up',
          Locator.inside(
            HtmlLocator.role('gridcell', { name: /^Key 8, Dim/ }),
            Locator.text('Set up'),
          ),
        );
        yield* see(
          'the inspector shows its setup',
          HtmlLocator.role('region', { name: 'Tile setup' }),
        );
        yield* see('and what it still needs', Locator.text('Needs setting up'));
        yield* save;
        yield* until(
          'the unconfigured tile is saved',
          () =>
            Effect.runSync(state.profile.get.pipe(Effect.orDie)).pages[0]?.keys['7']?.preset?.id ===
            'demo.dim-key',
        );
        // Pressed on the device while unconfigured, it runs nothing.
        const brightness = () => mock.writes.filter((write) => write.kind === 'brightness').length;
        const dimmedBefore = brightness();
        yield* mock.input({ _tag: 'KeyDown', key: 7 });
        yield* mock.input({ _tag: 'KeyUp', key: 7 });
        yield* Effect.sleep('200 millis');
        assert.strictEqual(brightness(), dimmedBefore);
        // Saving left the selection: select it again to set it up.
        yield* play.click(HtmlLocator.role('gridcell', { name: /^Key 8, Dim/ }));
        yield* play.type(
          Locator.inside(
            HtmlLocator.role('region', { name: 'Tile setup' }),
            HtmlLocator.role('textbox', { name: /Percent/ }),
          ),
          '25',
        );
        yield* see('it is ready', Locator.text('Ready'));
        yield* save;
        yield* until('its config is saved', () => {
          const key = Effect.runSync(state.profile.get.pipe(Effect.orDie)).pages[0]?.keys['7'];
          return JSON.stringify(key?.preset?.config) === '{"percent":25}';
        });
        yield* mock.input({ _tag: 'KeyDown', key: 7 });
        yield* mock.input({ _tag: 'KeyUp', key: 7 });
        yield* until('the configured preset runs on the device', () =>
          mock.writes.some((write) => write.kind === 'brightness' && write.percent === 25),
        );

        // ── A plugin's strip app dropped on the strip: it fills the dials the page doesn't set.
        yield* play.drop(HtmlLocator.role('gridcell', { name: /^Dial 3/ }), {
          data: { 'application/x-deck-preset': 'demo.lamp-strip' },
        });
        yield* see(
          'dial 3 is the strip app’s',
          HtmlLocator.role('gridcell', { name: 'Dial 3, Lamp strip' }),
        );
        yield* save;
        yield* until(
          'the strip app is saved',
          () =>
            Effect.runSync(state.profile.get.pipe(Effect.orDie)).pages[0]?.strip?.id ===
            'demo.lamp-strip',
        );
        const togglesBefore = Effect.runSync(Ref.get(toggles));
        yield* mock.input({ _tag: 'DialDown', dial: 4 });
        yield* mock.input({ _tag: 'DialUp', dial: 4 });
        yield* until(
          'a strip dial toggles the lamp on the device',
          () => Effect.runSync(Ref.get(toggles)) > togglesBefore,
        );
        // Removed from the side column of one of its dials.
        yield* play.click(HtmlLocator.role('gridcell', { name: 'Dial 4, Lamp strip' }));
        yield* play.click(HtmlLocator.role('button', { name: 'Remove the strip app' }));
        yield* save;
        yield* until(
          'the strip app is removed',
          () => Effect.runSync(state.profile.get.pipe(Effect.orDie)).pages[0]?.strip === undefined,
        );

        // ── A folder, from Organization's tile, opened from the device; the browser follows.
        yield* play.drop(HtmlLocator.role('gridcell', { name: 'Key 4, empty' }), {
          data: { 'application/x-deck-preset': 'organization.folder' },
        });
        yield* save;
        const folderPage = () =>
          Effect.runSync(state.profile.get.pipe(Effect.orDie)).pages.find((page) =>
            page.name.startsWith('Folder'),
          );
        yield* until('the folder is saved', () => folderPage() !== undefined);
        const folder = folderPage() ?? { id: '', name: '' };

        yield* play.click(HtmlLocator.role('button', { name: 'Save' }));
        yield* see(
          'back in Use, with the pencil',
          HtmlLocator.role('link', { name: 'Edit the deck' }),
        );
        // In Use, a right-click edits instead of pressing: Edit opens on that key.
        const toggledBefore = Effect.runSync(Ref.get(toggles));
        yield* play.fire(Locator.attr('data-mirror', 'key:0'), 'contextmenu', {});
        yield* see(
          'a right-click opens the key in the side column',
          HtmlLocator.role('region', { name: /Key 1$/ }),
        );
        assert.strictEqual(Effect.runSync(Ref.get(toggles)), toggledBefore);
        yield* see('in Edit', HtmlLocator.role('grid', { name: 'Keys and dials of Home' }));
        // ✕ leaves Edit without saving anything.
        yield* play.click(HtmlLocator.role('button', { name: 'Cancel' }));
        yield* see('back in Use', HtmlLocator.role('link', { name: 'Edit the deck' }));
        // Dropped on the live deck, a library item opens Edit with it placed and selected.
        yield* play.drop(Locator.attr('data-mirror', 'key:6'), {
          data: { 'application/x-deck-operation': 'demo.toggle' },
        });
        yield* see('Edit opens on the dropped key', HtmlLocator.role('region', { name: /Key 7$/ }));
        yield* see('in Edit', HtmlLocator.role('grid', { name: 'Keys and dials of Home' }));
        // In Edit, a right-click selects, without the browser's menu.
        yield* play.fire(HtmlLocator.role('gridcell', { name: /^Dial 2/ }), 'contextmenu', {});
        yield* see('the dial is selected', HtmlLocator.role('region', { name: /Dial 2$/ }));
        yield* play.click(HtmlLocator.role('button', { name: 'Cancel' }));
        yield* see('back in Use again', HtmlLocator.role('link', { name: 'Edit the deck' }));
        yield* mock.input({ _tag: 'KeyDown', key: 3 });
        yield* mock.input({ _tag: 'KeyUp', key: 3 });
        yield* until(
          'the deck opened the folder',
          () => Effect.runSync(state.navigation.get.pipe(Effect.orDie)).stack.at(-1) === folder.id,
        );
        yield* see('the browser deck shows the folder', Locator.attr('data-page', folder.id));
        yield* see(
          'the casing bar names the folder',
          Locator.inside(
            HtmlLocator.role('navigation', { name: 'Current page' }),
            Locator.text(folder.name),
          ),
        );

        // ── A profile from a file, in Settings → Storage: loaded into Edit, applied with ✓.
        const exported = (yield* registry.invoke('deck.export-profile', {})) as {
          readonly profile: Profile;
        };
        const renamed = {
          ...exported,
          profile: {
            ...exported.profile,
            pages: exported.profile.pages.map((each) =>
              each.id === 'home' ? { ...each, name: 'Imported home' } : each,
            ),
          },
        };
        yield* router.navigate(
          StudioRoute.Deck.href({ search: { mode: 'use', pane: 'settings' } }),
        );
        yield* see('the storage panel', HtmlLocator.role('heading', { name: 'Storage' }));
        yield* play.fire(HtmlLocator.label('Import profile…'), 'change', {
          value: '',
          checked: false,
          files: [new File([Json.stringify(renamed)], 'renamed.json')],
        });
        yield* see('the import opens Edit', HtmlLocator.role('button', { name: 'Save' }));
        yield* see('and says it fits', Locator.text('renamed.json fits this deck.'));
        // Nothing changes on the deck until ✓.
        assert.strictEqual(
          Effect.runSync(state.profile.get.pipe(Effect.orDie)).pages[0]?.name,
          'Home',
        );
        yield* play.click(HtmlLocator.role('button', { name: 'Save' }));
        yield* until(
          'the imported profile is saved',
          () =>
            Effect.runSync(state.profile.get.pipe(Effect.orDie)).pages[0]?.name === 'Imported home',
        );
      }).pipe(Effect.provide(browser));
    }).pipe(Effect.scoped),
  30_000,
);

it.live(
  'without the engine the deck still shows, in both modes, and the side tabs switch',
  () =>
    Effect.gen(function* () {
      // Nothing listens on port 9: the socket keeps retrying, as it does while the engine is down.
      const client = Layer.effect(StudioClient, RpcClient.make(StudioRpcs)).pipe(
        Layer.provide(RpcClient.layerProtocolSocket({ retryTransientErrors: true })),
        Layer.provide([
          NodeSocket.layerWebSocket('ws://127.0.0.1:9/rpc'),
          RpcSerialization.layerJson,
        ]),
      );
      const browser = yield* Layer.build(
        Layer.mergeAll(
          Router.memory({ routes: StudioRoute, url: '/' }),
          client,
          KeyValueStore.layerMemory,
        ).pipe(Layer.provideMerge(TestHost.layer())),
      );
      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Studio, Router.props(StudioRoute));
        const see = (what: string, locator: Locator.Locator) =>
          eventually(what, play.expect(locator).toExist());
        const router = yield* Router.Router;
        yield* see(
          'its logo says it is still connecting',
          Locator.and(Locator.className('casing-logo'), Locator.attr('data-status', 'connecting')),
        );
        yield* see(
          'and says so beside it',
          Locator.inside(Locator.className('casing-logo'), Locator.text('Connecting…')),
        );
        // Without the engine the deck is still a deck: its keys and knobs, drawn empty.
        yield* see(
          'its keys are there, empty',
          Locator.inside(Locator.attr('data-mirror', 'key:0'), Locator.className('deck-key-empty')),
        );
        yield* see(
          'and its knobs',
          Locator.inside(Locator.className('mirror-knob'), Locator.className('deck-knob-cap')),
        );
        // The + XL's 36 keys and 6 knobs, empty but there.
        yield* see('the last key is drawn', Locator.attr('data-mirror', 'key:35'));
        yield* see('the knobs are drawn', HtmlLocator.role('slider', { name: /^Dial 6 knob/ }));
        // The side column: the library first, then the other tabs by their links.
        yield* see('the library tab', HtmlLocator.role('region', { name: 'Library' }));
        const tab = (name: string, pane: Pane) =>
          Effect.andThen(
            play
              .expect(HtmlLocator.role('link', { name }))
              .toHaveAttribute('href', StudioRoute.Deck.href({ search: { mode: 'use', pane } })),
            router.navigate(StudioRoute.Deck.href({ search: { mode: 'use', pane } })),
          );
        yield* tab('Activity', 'activity');
        yield* see(
          'the activity tab',
          Locator.and(
            HtmlLocator.role('link', { name: 'Activity' }),
            Locator.attr('aria-current', 'page'),
          ),
        );
        yield* see('the deck is still there', Locator.attr('data-mirror', 'key:0'));
        yield* tab('Settings', 'settings');
        yield* see('the settings tab', HtmlLocator.role('heading', { name: 'Brightness' }));
        // Edit draws the deck too, from an empty profile.
        yield* router.navigate(StudioRoute.Deck.href({ search: { mode: 'edit' } }));
        yield* see(
          'the editor grid is drawn',
          HtmlLocator.role('gridcell', { name: 'Key 36, empty' }),
        );
      }).pipe(Effect.provide(browser));
    }).pipe(Effect.scoped),
  30_000,
);
