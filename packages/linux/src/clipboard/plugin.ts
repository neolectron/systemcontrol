import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema, Stream } from 'effect';
import { Command, CommandError } from '../process/command.ts';

const limit = 64 * 1024;

const Text = Source.make('clipboard.text', {
  title: 'Clipboard',
  description: 'The current clipboard text, empty when it holds no text.',
  value: Schema.String,
  icon: 'clipboard',
  present: (text) => ({
    icon: 'clipboard',
    title: 'Clipboard',
    value: text.length > 40 ? `${text.slice(0, 39)}…` : text,
  }),
});
const Copy = Action.make('clipboard.copy', {
  title: 'Copy text',
  description: 'Puts text on the clipboard.',
  input: Schema.Struct({ text: Schema.String.check(Schema.isMaxLength(limit)) }),
  error: CommandError,
  icon: 'clipboard-copy',
  feedback: () => Source.ref(Text, {}),
});
const ClearHistory = Action.make('clipboard.clear-history', {
  title: 'Clear clipboard history',
  description: 'Deletes the clipboard history kept by the shell.',
  error: CommandError,
  danger: 'confirm',
  icon: 'clipboard-x',
});

export const plugin = Plugin.make('clipboard', {
  title: 'Clipboard',
  description: 'Copy text and follow the clipboard.',
  icon: 'clipboard',
  actions: [Copy, ClearHistory],
  sources: [Text],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const command = yield* Command;
    const noctalia = (...args: ReadonlyArray<string>) => command.run('noctalia', ['msg', ...args]);
    return {
      'clipboard.copy': ({ text }) => noctalia('clipboard-copy', text).pipe(Effect.asVoid),
      'clipboard.clear-history': () => noctalia('clipboard-clear').pipe(Effect.asVoid),
      // wl-paste runs `echo` once for the current selection, then on every change.
      'clipboard.text': () =>
        command.lines('wl-paste', ['--watch', 'echo']).pipe(
          Stream.mapEffect(() => noctalia('clipboard-text')),
          Stream.map((text) => text.replace(/\n$/, '').slice(0, limit)),
        ),
    };
  }),
);
