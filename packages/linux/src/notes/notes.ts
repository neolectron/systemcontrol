import { Store } from '@systemcontrol/core/store/Store.ts';
import { Context, Effect, Layer, Option, Schema, Stream } from 'effect';
import { Id, Note, Update, appendText } from './contract.ts';

export class NoteError extends Schema.TaggedError<NoteError>()('NoteError', {
  message: Schema.String,
  status: Schema.Int,
}) {}
const current = (id: string, value: Option.Option<Note>): Note =>
  Option.getOrElse(value, () => ({ id, title: 'Note', body: '', revision: 0 }));
const validate = (id: string, value: Note) =>
  value.id !== id
    ? Effect.fail(new NoteError({ message: 'Note id mismatch.', status: 400 }))
    : Schema.decodeUnknownEffect(Note)(value).pipe(
        Effect.mapError(
          () => new NoteError({ message: 'Invalid note title or body.', status: 400 }),
        ),
      );
const storage = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  effect.pipe(
    Effect.mapError((error) =>
      error instanceof NoteError
        ? error
        : new NoteError({ message: 'Could not read or save the note.', status: 500 }),
    ),
  );

/** Notes as Store documents `<namespace>/<id>`. */
export const make = (namespace = 'notes') =>
  Effect.gen(function* () {
    const store = yield* Store;
    const document = (id: string) =>
      Schema.decodeUnknownEffect(Id)(id).pipe(
        Effect.mapError(() => new NoteError({ message: 'Invalid note id.', status: 400 })),
        Effect.map((key) => store.document(`${namespace}/${key}`, Note)),
      );
    const read = (id: string) =>
      storage(
        Effect.gen(function* () {
          const doc = yield* document(id);
          return yield* validate(id, current(id, yield* doc.get));
        }),
      );
    const modify = (id: string, f: (note: Note) => Effect.Effect<Note, NoteError>) =>
      storage(
        Effect.flatMap(document(id), (doc) =>
          doc.modify((value) =>
            validate(id, current(id, value)).pipe(
              Effect.flatMap(f),
              Effect.flatMap((next) => validate(id, next)),
            ),
          ),
        ),
      );
    return {
      read,
      /** The note, then every saved change to it. */
      changes: (id: string) =>
        Stream.unwrap(
          Effect.map(document(id), (doc) =>
            doc.changes.pipe(
              Stream.mapError(
                () => new NoteError({ message: 'Could not read or save the note.', status: 500 }),
              ),
              Stream.mapEffect((value) => validate(id, current(id, value))),
            ),
          ),
        ),
      ensure: (id: string, title: string) =>
        Effect.flatMap(read(id), (before) =>
          before.revision
            ? Effect.succeed(before)
            : modify(id, (note) =>
                Effect.succeed(note.revision ? note : { ...note, title, revision: 1 }),
              ),
        ),
      save: (input: typeof Update.Type) =>
        modify(input.id, (note) =>
          note.revision !== input.expectedRevision
            ? Effect.fail(
                new NoteError({
                  message: 'The note changed elsewhere; your draft is kept.',
                  status: 409,
                }),
              )
            : Effect.succeed({
                id: input.id,
                title: input.title,
                body: input.body,
                revision: note.revision + 1,
              }),
        ),
      append: (id: string, text: string) =>
        text.trim()
          ? modify(id, (note) =>
              Effect.succeed({
                ...note,
                body: appendText(note.body, text),
                revision: note.revision + 1,
              }),
            )
          : read(id),
    };
  });
export type Controller = Effect.Success<ReturnType<typeof make>>;
export class Notes extends Context.Service<Notes, Controller>()('@systemcontrol/linux/Notes') {
  static readonly layer = (namespace?: string) => Layer.effect(Notes, make(namespace));
}
