import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema, Stream } from 'effect';
import { IntegrationError } from '../errors.ts';
import * as State from '../state.ts';
import { Mode, SystemAppearance } from './appearance.ts';

const Theme = Source.make('appearance.theme', {
  title: 'Theme',
  description: 'Whether the desktop uses the dark or the light theme.',
  value: Mode,
  icon: 'sun-moon',
  present: (mode) => ({
    icon: mode === 'dark' ? 'moon' : 'sun',
    title: 'Theme',
    value: mode === 'dark' ? 'Dark' : 'Light',
  }),
});
const ToggleTheme = Action.make('appearance.toggle-theme', {
  title: 'Toggle theme',
  description: 'Switches the desktop between the dark and the light theme.',
  output: Mode,
  error: IntegrationError,
  icon: 'sun-moon',
  feedback: () => Source.ref(Theme, {}),
});
const SetTheme = Action.make('appearance.set-theme', {
  title: 'Set theme',
  description: 'Switches the desktop to the dark or the light theme.',
  input: Schema.Struct({ mode: Mode }),
  error: IntegrationError,
  icon: 'sun-moon',
  feedback: () => Source.ref(Theme, {}),
});

export const plugin = Plugin.make('appearance', {
  title: 'Appearance',
  description:
    'Dark and light theme of Noctalia and of applications following the system preference.',
  icon: 'sun-moon',
  actions: [ToggleTheme, SetTheme],
  sources: [Theme],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const appearance = yield* SystemAppearance;
    return {
      'appearance.toggle-theme': () => Effect.map(appearance.toggle, ({ mode }) => mode),
      'appearance.set-theme': ({ mode }) => Effect.asVoid(appearance.set(mode)),
      'appearance.theme': () =>
        State.values(appearance.observe).pipe(Stream.map(({ mode }) => mode)),
    };
  }),
);
