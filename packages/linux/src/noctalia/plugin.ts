import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema } from 'effect';
import { CommandError } from '../process/command.ts';
import {
  NightLight,
  Noctalia,
  poll,
  ScreenshotKind,
  ShellStatus,
  WallpaperStep,
} from './noctalia.ts';

const Enabled = Schema.Struct({ enabled: Schema.Boolean });
const onOff = (enabled: boolean) => (enabled ? 'enable' : 'disable');

const NightLightSource = Source.make('noctalia.nightlight', {
  title: 'Night light',
  description: 'Whether the night light schedule is enabled or forced on.',
  value: NightLight,
  icon: 'moon',
  present: ({ enabled, forced }) => ({
    icon: forced || enabled ? 'moon' : 'sun',
    title: 'Night light',
    value: forced ? 'Forced' : enabled ? 'Scheduled' : 'Off',
    tone: forced ? 'active' : enabled ? 'positive' : 'neutral',
  }),
});
const StatusSource = Source.make('noctalia.status', {
  title: 'Shell',
  description: 'Bar visibility, open panel and lock state of the shell.',
  value: ShellStatus,
  icon: 'panel-top',
  present: ({ activePanelId, barVisible, locked }) => ({
    icon: locked ? 'lock' : 'panel-top',
    title: 'Shell',
    value: locked ? 'Locked' : (activePanelId ?? (barVisible ? 'Bar shown' : 'Bar hidden')),
  }),
});
const WallpaperSource = Source.make('noctalia.wallpaper', {
  title: 'Wallpaper',
  description: 'Path of the current wallpaper.',
  value: Schema.String,
  icon: 'image',
  present: (path) => ({ icon: 'image', title: 'Wallpaper', value: path.split('/').at(-1) ?? path }),
});

const nightLight = () => Source.ref(NightLightSource, {});
const SetCaffeine = Action.make('noctalia.set-caffeine', {
  title: 'Caffeine',
  description: 'Keeps the screen awake (idle inhibitor) or lets it sleep again.',
  input: Enabled,
  error: CommandError,
  icon: 'coffee',
});
const ToggleCaffeine = Action.make('noctalia.toggle-caffeine', {
  title: 'Toggle caffeine',
  description: 'Toggles the idle inhibitor that keeps the screen awake.',
  error: CommandError,
  icon: 'coffee',
});
const SetNightLight = Action.make('noctalia.set-nightlight', {
  title: 'Night light',
  description: 'Enables or disables the night light schedule.',
  input: Enabled,
  error: CommandError,
  icon: 'moon',
  feedback: nightLight,
});
const ToggleNightLight = Action.make('noctalia.toggle-nightlight', {
  title: 'Toggle night light',
  description: 'Toggles the night light schedule.',
  error: CommandError,
  icon: 'moon',
  feedback: nightLight,
});
const ForceNightLight = Action.make('noctalia.force-nightlight', {
  title: 'Force night light',
  description: 'Toggles night light on now, regardless of the schedule.',
  error: CommandError,
  icon: 'moon-star',
  feedback: nightLight,
});
const Wallpaper = Action.make('noctalia.change-wallpaper', {
  title: 'Change wallpaper',
  description: 'Switches to the next, previous or a random wallpaper.',
  input: Schema.Struct({ step: WallpaperStep }),
  error: CommandError,
  icon: 'image',
  feedback: () => Source.ref(WallpaperSource, {}),
});
const TogglePanel = Action.make('noctalia.toggle-panel', {
  title: 'Toggle panel',
  description: 'Opens or closes a shell panel, e.g. launcher, control-center, settings.',
  input: Schema.Struct({ id: Schema.String, context: Schema.optionalKey(Schema.String) }),
  error: CommandError,
  icon: 'panel-top',
});
const ToggleBar = Action.make('noctalia.toggle-bar', {
  title: 'Toggle bar',
  description: 'Shows or hides the shell bar.',
  error: CommandError,
  icon: 'panel-top',
  feedback: () => Source.ref(StatusSource, {}),
});
const Screenshot = Action.make('noctalia.screenshot', {
  title: 'Screenshot',
  description:
    'Captures a region, the focused window or the focused screen with the shell settings.',
  input: Schema.Struct({ kind: ScreenshotKind }),
  error: CommandError,
  icon: 'camera',
});
const Screens = Action.make('noctalia.screens', {
  title: 'Screens power',
  description: 'Turns the monitors off or back on.',
  input: Schema.Struct({ on: Schema.Boolean }),
  error: CommandError,
  icon: 'monitor-off',
});
const KeyboardLayout = Action.make('noctalia.next-keyboard-layout', {
  title: 'Next keyboard layout',
  description: 'Switches to the next configured keyboard layout.',
  error: CommandError,
  icon: 'keyboard',
});

export const plugin = Plugin.make('noctalia', {
  title: 'Shell',
  description: 'Noctalia shell: night light, caffeine, wallpaper, panels, screenshots and screens.',
  icon: 'panel-top',
  actions: [
    SetCaffeine,
    ToggleCaffeine,
    SetNightLight,
    ToggleNightLight,
    ForceNightLight,
    Wallpaper,
    TogglePanel,
    ToggleBar,
    Screenshot,
    Screens,
    KeyboardLayout,
  ],
  sources: [NightLightSource, StatusSource, WallpaperSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const noctalia = yield* Noctalia;
    const run = (...args: ReadonlyArray<string>) => noctalia.msg(...args).pipe(Effect.asVoid);
    return {
      'noctalia.set-caffeine': ({ enabled }) => run(`caffeine-${onOff(enabled)}`),
      'noctalia.toggle-caffeine': () => run('caffeine-toggle'),
      'noctalia.set-nightlight': ({ enabled }) => run(`nightlight-${onOff(enabled)}`),
      'noctalia.toggle-nightlight': () => run('nightlight-toggle'),
      'noctalia.force-nightlight': () => run('nightlight-force-toggle'),
      'noctalia.change-wallpaper': ({ step }) => run(`wallpaper-${step}`),
      'noctalia.toggle-panel': ({ id, context }) =>
        run('panel-toggle', id, ...(context === undefined ? [] : [context])),
      'noctalia.toggle-bar': () => run('bar-toggle'),
      'noctalia.screenshot': ({ kind }) => run(`screenshot-${kind}`),
      'noctalia.screens': ({ on }) => run(on ? 'dpms-on' : 'dpms-off'),
      'noctalia.next-keyboard-layout': () => run('keyboard-layout-cycle'),
      'noctalia.nightlight': () => poll(noctalia.nightLight),
      'noctalia.status': () => poll(noctalia.status),
      'noctalia.wallpaper': () => poll(noctalia.wallpaper),
    };
  }),
);
