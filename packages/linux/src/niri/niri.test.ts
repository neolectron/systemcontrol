import { assert, it } from '@effect/vitest';
import { Effect, Fiber, Layer, Stream } from 'effect';
import * as LauncherPlugin from '../launcher/plugin.ts';
import { initial, Niri, reduce, type Event } from './niri.ts';
import * as NiriPlugin from './plugin.ts';
import { inScope, makeCommand, registryWith, settle } from '../testing/command.ts';

const workspace = (id: number, idx: number, output: string, active: boolean, focused = false) => ({
  id,
  idx,
  name: null,
  output,
  is_active: active,
  is_focused: focused,
  is_urgent: false,
  active_window_id: null,
});
const window = (id: number, workspace_id: number, is_focused: boolean) => ({
  id,
  title: `w${id}`,
  app_id: id === 3 ? 'steam_app_2060160' : 'ghostty',
  pid: 1,
  workspace_id,
  is_focused,
  is_floating: false,
  is_urgent: false,
});
const snapshot: ReadonlyArray<Event> = [
  {
    WorkspacesChanged: {
      workspaces: [
        workspace(1, 1, 'DP-1', true, true),
        workspace(2, 2, 'DP-1', false),
        workspace(3, 1, 'HDMI-A-1', true),
      ],
    },
  },
  { WindowsChanged: { windows: [window(1, 1, true), window(2, 2, false)] } },
];

it('niri folds activation, focus and window lifecycle events', () => {
  const events: ReadonlyArray<Event> = [
    ...snapshot,
    { WorkspaceActivated: { id: 2, focused: true } },
    { WindowOpenedOrChanged: { window: window(3, 2, true) } },
    { WindowClosed: { id: 1 } },
    { KeyboardLayoutsChanged: { keyboard_layouts: { names: ['us', 'fr'], current_idx: 0 } } },
    { KeyboardLayoutSwitched: { idx: 1 } },
  ];
  const state = events.reduce(reduce, initial);
  assert.deepStrictEqual(
    state.desktop.workspaces.map(({ id, active, focused }) => [id, active, focused]),
    [
      [1, false, false],
      [2, true, true],
      [3, true, false],
    ],
  );
  assert.deepStrictEqual(
    state.desktop.windows.map(({ id, focused }) => [id, focused]),
    [
      [2, false],
      [3, true],
    ],
  );
  assert.strictEqual(state.desktop.keyboardLayout, 'fr');
});

it.effect('niri workspace tiles follow the event stream and actions are guarded', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const command = yield* makeCommand((invocation) =>
        invocation[2] === 'action' ? '' : undefined,
      );
      const registry = yield* registryWith(
        NiriPlugin.layer,
        Niri.layerWithoutDependencies,
        command.layer,
      );
      const faces = yield* registry
        .face('niri.workspace', { output: 'DP-1', index: 2 })
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      for (const event of snapshot) yield* command.emit(JSON.stringify(event), 'event-stream');
      yield* settle;
      yield* command.emit(
        JSON.stringify({ WorkspaceActivated: { id: 2, focused: true } }),
        'event-stream',
      );
      assert.deepStrictEqual(
        (yield* Fiber.join(faces)).map(
          (face) => face._tag === 'Ready' && [face.value.value, face.value.tone],
        ),
        [
          ['1', 'neutral'],
          ['1', 'active'],
        ],
      );
      yield* registry.invoke('niri.close-window', { id: 7 });
      yield* registry.invoke('niri.screenshot', { kind: 'window' });
      const refused = yield* Effect.flip(
        registry.invoke('niri.action', { name: 'quit', args: [] }),
      );
      assert.strictEqual((refused.error as { _tag: string })._tag, 'UnsupportedError');
      assert.deepStrictEqual(
        command.runs.map((run) => run.slice(3)),
        [['close-window', '--id', '7'], ['screenshot-window']],
      );
    }),
  ),
);

it.effect('launcher opens only URIs with a scheme', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const command = yield* makeCommand(() => '');
      const registry = yield* registryWith(LauncherPlugin.layer, Layer.empty, command.layer);
      yield* registry.invoke('launcher.open-url', { url: 'http://localhost:8096' });
      const invalid = yield* Effect.flip(registry.invoke('launcher.open-url', { url: '--help' }));
      assert.strictEqual(invalid.reason, 'InvalidInput');
      // The app that opens it lives in its own scope, outside the service's.
      assert.lengthOf(command.runs, 1);
      const scope = inScope(command.runs[0]);
      assert.deepStrictEqual(scope?.argv, ['xdg-open', 'http://localhost:8096']);
      assert.match(scope?.unit ?? '', /^app-systemcontrol-http-[0-9a-f]+$/);
    }),
  ),
);
