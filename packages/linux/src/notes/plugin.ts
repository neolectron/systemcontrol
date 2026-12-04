import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import { Effect, Schema } from 'effect';
import { IntegrationError } from '../errors.ts';
import * as State from '../state.ts';
import { Id, Note, Update } from './contract.ts';
import { Dictation } from './dictation.ts';
import { NoteError, Notes } from './notes.ts';
import { Speech } from './speech.ts';
import { Activity } from './speech-contract.ts';

const NoteId = Schema.Struct({ id: Id });
const NewNote = Schema.Struct({ id: Id, title: Note.fields.title });
const Failure = Schema.Union([IntegrationError, NoteError]);

const NoteSource = Source.make('notes.note', {
  title: 'Note',
  description: 'A note with its title, body and revision, updated on every save.',
  input: NoteId,
  value: Note,
  icon: 'notebook-pen',
  present: (note) => ({
    icon: 'notebook-pen',
    title: note.title,
    value: note.body.trim().split('\n').at(-1) || 'Empty',
  }),
});
const DictationSource = Source.make('notes.dictation', {
  title: 'Dictation',
  description: 'Whether a dictation is recording or transcribing, and into which note.',
  value: Activity,
  icon: 'mic',
  present: ({ phase, target }) => ({
    icon: phase === 'transcribing' ? 'loader' : 'mic',
    title: target ?? 'Dictation',
    value:
      phase === 'idle' ? 'Hold to dictate' : phase === 'recording' ? 'Listening' : 'Transcribing',
    tone: phase === 'recording' ? 'danger' : phase === 'transcribing' ? 'active' : 'neutral',
  }),
});

const Read = Action.make('notes.read', {
  title: 'Read note',
  description: 'Returns a note; a note never saved is empty with revision 0.',
  input: NoteId,
  output: Note,
  error: NoteError,
  icon: 'notebook-pen',
});
const Create = Action.make('notes.create', {
  title: 'Create note',
  description: 'Creates a note with this title unless it already exists, and returns it.',
  input: NewNote,
  output: Note,
  error: NoteError,
  icon: 'notebook-pen',
  feedback: ({ id }) => Source.ref(NoteSource, { id }),
});
const Save = Action.make('notes.save', {
  title: 'Save note',
  description:
    'Replaces the title and body of a note; fails with status 409 if it changed since expectedRevision.',
  input: Update,
  output: Note,
  error: NoteError,
  icon: 'save',
  feedback: ({ id }) => Source.ref(NoteSource, { id }),
});
const Append = Action.make('notes.append', {
  title: 'Append to note',
  description: 'Adds a line of text at the end of a note.',
  input: Schema.Struct({ id: Id, text: Schema.String }),
  output: Note,
  error: NoteError,
  icon: 'list-plus',
  feedback: ({ id }) => Source.ref(NoteSource, { id }),
});
const StartDictation = Action.make('notes.start-dictation', {
  title: 'Start dictation',
  description: 'Starts recording the microphone for a note, created with this title if needed.',
  input: NewNote,
  error: Failure,
  icon: 'mic',
  feedback: () => Source.ref(DictationSource, {}),
});
const StopDictation = Action.make('notes.stop-dictation', {
  title: 'Stop dictation',
  description:
    'Stops recording, transcribes locally with Handy, appends the text to the note and returns it.',
  output: Schema.String,
  error: Failure,
  icon: 'mic-off',
  feedback: () => Source.ref(DictationSource, {}),
});

export const plugin = Plugin.make('notes', {
  title: 'Notes',
  description: 'Local notes and local dictation with Handy.',
  icon: 'notebook-pen',
  actions: [Read, Create, Save, Append, StartDictation, StopDictation],
  sources: [NoteSource, DictationSource],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const notes = yield* Notes;
    const speech = yield* Speech;
    const dictation = yield* Dictation;
    return {
      'notes.read': ({ id }) => notes.read(id),
      'notes.create': ({ id, title }) => notes.ensure(id, title),
      'notes.save': (update) => notes.save(update),
      'notes.append': ({ id, text }) => notes.append(id, text),
      'notes.start-dictation': ({ id, title }) => dictation.start(id, title),
      'notes.stop-dictation': () => dictation.stop,
      'notes.note': ({ id }) => notes.changes(id),
      'notes.dictation': () => State.values(speech.observe),
    };
  }),
);
