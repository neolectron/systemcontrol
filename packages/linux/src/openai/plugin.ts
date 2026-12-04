import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Clock, Effect, Schema, Stream } from 'effect';
import * as Bridge from '../bridge.ts';
import { IntegrationError } from '../errors.ts';
import { Command, CommandError } from '../process/command.ts';
import * as State from '../state.ts';
import { CodexPrompt, Request as PromptRequest } from './codex-prompt.ts';
import { DotCall, Status as CallStatus, type Status } from './dot-call.ts';
import { TextSelection } from './text-selection.ts';
import { TextTransform, Request as TransformRequest } from './text-transform.ts';

const Instruction = Schema.NonEmptyString.check(Schema.isMaxLength(8000)).annotate({
  description:
    'What to do with the selected text; the result replaces the selection without sending it.',
});
const CallPhase = Schema.Literals(['idle', 'connecting', 'active', 'ending']);
const Call = Schema.Struct({ phase: CallPhase, elapsedSeconds: Schema.Int });
const BridgeError = Schema.Union([IntegrationError, CommandError]);

const duration = (seconds: number) => {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes >= 60 ? `${Math.floor(minutes / 60)}:` : ''}${String(minutes % 60).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

const CodexBusy = Source.make('openai.codex-busy', {
  title: 'Codex prompt',
  description: 'Whether a Codex prompt is running.',
  value: Schema.Boolean,
  icon: 'bot',
  present: (busy) => ({
    icon: busy ? 'loader' : 'bot',
    title: 'Codex',
    value: busy ? 'Running' : 'Ready',
    tone: busy ? 'active' : 'neutral',
  }),
});
const DotCallSource = Source.make('openai.dot-call-status', {
  title: 'Dot call',
  description: 'Phase and duration of the call with the dot.',
  value: Call,
  icon: 'phone',
  present: ({ phase, elapsedSeconds }) => ({
    icon: phase === 'idle' ? 'phone' : 'phone-off',
    title: 'Dot',
    value:
      phase === 'active'
        ? duration(elapsedSeconds)
        : phase === 'connecting'
          ? 'Connecting'
          : phase === 'ending'
            ? 'Hanging up'
            : 'Call',
    tone: phase === 'active' || phase === 'connecting' ? 'danger' : 'neutral',
  }),
});

const RunPrompt = Action.make('openai.run-prompt', {
  title: 'Run Codex prompt',
  description:
    'Runs a prompt with Codex in a directory, read-only or allowed to edit it, and returns the answer.',
  input: PromptRequest,
  output: Schema.String,
  error: IntegrationError,
  icon: 'bot',
  feedback: () => Source.ref(CodexBusy, {}),
});
const TransformText = Action.make('openai.transform-text', {
  title: 'Transform text',
  description: 'Rewrites a text according to an instruction with Codex and returns the result.',
  input: TransformRequest,
  output: Schema.String,
  error: IntegrationError,
  icon: 'wand-sparkles',
});
const TransformSelection = Action.make('openai.transform-selection', {
  title: 'Transform selection',
  description:
    'Rewrites the selected text of the focused window with Codex and pastes the result over it.',
  input: Schema.Struct({ prompt: Instruction }),
  error: IntegrationError,
  icon: 'wand-sparkles',
});
const presets = {
  'openai.translate-selection':
    'Translate this text into natural English. Preserve the meaning, tone, formatting and line breaks. Return only the translation.',
  'openai.correct-selection':
    'Correct spelling, grammar and punctuation in this text. Keep its original language, meaning, tone, formatting and line breaks. Return only the corrected text.',
  'openai.rewrite-selection':
    'Rewrite this text to make it clearer and more concise. Keep its original language and meaning. Return only the rewritten text.',
} as const;
const preset = <const Id extends keyof typeof presets>(
  id: Id,
  title: string,
  description: string,
  icon: string,
) => Action.make(id, { title, description, error: IntegrationError, icon });

const callAction = <const Id extends string>(
  id: Id,
  title: string,
  description: string,
  icon: string,
) =>
  Action.make(`openai.${id}`, {
    title,
    description,
    output: CallStatus,
    error: IntegrationError,
    icon,
    feedback: () => Source.ref(DotCallSource, {}),
  });
const talk = <const Id extends string>(id: Id, title: string, description: string, icon: string) =>
  Action.make(`openai.${id}`, { title, description, error: BridgeError, icon });

export const plugin = Plugin.make('openai', {
  title: 'OpenAI',
  description: 'Codex prompts, text and selection rewriting, and calls with the dot.',
  icon: 'bot',
  actions: [
    RunPrompt,
    TransformText,
    TransformSelection,
    preset(
      'openai.translate-selection',
      'Translate selection',
      'Translates the selected text into English in place.',
      'languages',
    ),
    preset(
      'openai.correct-selection',
      'Correct selection',
      'Fixes spelling and grammar of the selected text in place.',
      'spell-check',
    ),
    preset(
      'openai.rewrite-selection',
      'Rewrite selection',
      'Makes the selected text clearer and more concise in place.',
      'wand-sparkles',
    ),
    callAction(
      'dot-call',
      'Call the dot',
      'Starts a call with the dot unless one is running.',
      'phone',
    ),
    callAction('dot-hangup', 'Hang up the dot', 'Ends the current call with the dot.', 'phone-off'),
    callAction(
      'dot-toggle-call',
      'Call / hang up the dot',
      'Starts a call with the dot, or ends the current one.',
      'phone',
    ),
    talk(
      'dot-talk-start',
      'Start talking to the dot',
      'Runs the STREAMDECK_DOT_START command (JSON argv) to open the microphone.',
      'mic',
    ),
    talk(
      'dot-talk-stop',
      'Stop talking to the dot',
      'Runs the STREAMDECK_DOT_STOP command (JSON argv) to close the microphone.',
      'mic-off',
    ),
  ],
  sources: [CodexBusy, DotCallSource],
});

const elapsed = (status: Status): Stream.Stream<typeof Call.Type> =>
  status.phase === 'active'
    ? Stream.tick('1 second').pipe(
        Stream.mapEffect(() =>
          Effect.map(Clock.currentTimeMillis, (now) => ({
            phase: status.phase,
            elapsedSeconds: Math.max(0, Math.floor((now - status.startedAt) / 1000)),
          })),
        ),
      )
    : Stream.make({ phase: status.phase, elapsedSeconds: 0 });

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const prompts = yield* CodexPrompt;
    const text = yield* TextTransform;
    const selection = yield* TextSelection;
    const dot = yield* DotCall;
    const command = yield* Command;
    const transform = (prompt: string) => Effect.asVoid(selection.transform(prompt));
    const bridge = (name: string) => () =>
      Bridge.run(name).pipe(Effect.provideService(Command, command));
    return {
      'openai.run-prompt': (request) => prompts.run(request),
      'openai.transform-text': (request) => text.transform(request),
      'openai.transform-selection': ({ prompt }) => transform(prompt),
      'openai.translate-selection': () => transform(presets['openai.translate-selection']),
      'openai.correct-selection': () => transform(presets['openai.correct-selection']),
      'openai.rewrite-selection': () => transform(presets['openai.rewrite-selection']),
      'openai.dot-call': () => dot.call,
      'openai.dot-hangup': () => dot.hangup,
      'openai.dot-toggle-call': () => dot.toggle,
      'openai.dot-talk-start': bridge('STREAMDECK_DOT_START'),
      'openai.dot-talk-stop': bridge('STREAMDECK_DOT_STOP'),
      'openai.codex-busy': () => State.values(prompts.observe),
      'openai.dot-call-status': () => State.values(dot.observe).pipe(Stream.switchMap(elapsed)),
    };
  }),
);
