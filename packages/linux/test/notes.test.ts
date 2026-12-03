import { assert, it } from '@effect/vitest';
import { Store } from '@systemcontrol/core/Store.ts';
import { Context, Effect, Fiber, Layer, Option, Result, Stream } from 'effect';
import { Note } from '../src/notes/contract.ts';
import { Dictation } from '../src/notes/dictation.ts';
import { Notes } from '../src/notes/notes.ts';
import * as NotesPlugin from '../src/notes/plugin.ts';
import { Speech, SpeechBackend } from '../src/notes/speech.ts';
import { ready, registryOf } from './registry-fixture.ts';

it.effect(
  'notes persist as Store documents, serialize appends and reject stale saves or bad ids',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const context = yield* Layer.build(
          Notes.layer().pipe(Layer.provideMerge(Store.layerMemory)),
        );
        const notes = Context.get(context, Notes);
        assert.strictEqual((yield* notes.read('ideas')).revision, 0);
        const created = yield* notes.ensure('ideas', 'My ideas');
        yield* notes.save({ ...created, body: 'Typed', expectedRevision: created.revision });
        yield* Effect.all([notes.append('ideas', 'Spoken A'), notes.append('ideas', 'Spoken B')], {
          concurrency: 'unbounded',
        });
        const current = yield* notes.read('ideas');
        assert.strictEqual(current.body, 'Typed\nSpoken A\nSpoken B');
        assert.strictEqual(current.revision, 4);
        const stale = yield* Effect.flip(
          notes.save({ ...created, body: 'Old', expectedRevision: 1 }),
        );
        assert.strictEqual(stale.status, 409);
        assert.deepStrictEqual(yield* notes.ensure('ideas', 'Different'), current);
        assert.deepStrictEqual(yield* notes.append('ideas', '  '), current);
        const stored = yield* Context.get(context, Store).document('notes/ideas', Note).get;
        assert.deepStrictEqual(stored, Option.some(current));
        for (const id of ['../escape', '/absolute', 'a/b', 'Upper', '']) {
          const result = yield* Effect.result(notes.ensure(id, 'Bad'));
          assert.ok(Result.isFailure(result) && result.failure.status === 400);
        }
        assert.ok(Result.isFailure(yield* Effect.result(notes.append('ideas', 'x'.repeat(64001)))));
      }),
    ),
);

it.live('notes plugin saves notes, dictates into them and shows both through the Registry', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const speech = Layer.succeed(SpeechBackend, {
        capture: (released, transcribing) =>
          released.pipe(Effect.andThen(transcribing), Effect.as('Acheter du pain.')),
      });
      const services = Dictation.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(Notes.layer(), Speech.serviceLayer)),
        Layer.provide(Layer.mergeAll(speech, Store.layerMemory)),
      );
      const registry = yield* registryOf(NotesPlugin.layer.pipe(Layer.provide(services)));
      const created = yield* registry.invoke('notes.create', { id: 'courses', title: 'Courses' });
      assert.deepStrictEqual(created, { id: 'courses', title: 'Courses', body: '', revision: 1 });
      const faces = yield* registry
        .face('notes.append', { id: 'courses', text: '' })
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* Effect.sleep('20 millis');
      yield* registry.invoke('notes.save', {
        id: 'courses',
        title: 'Courses',
        body: 'Lait',
        expectedRevision: 1,
      });
      assert.deepStrictEqual(
        [...(yield* Fiber.join(faces))].map((face) => face._tag === 'Ready' && face.value.value),
        ['Empty', 'Lait'],
      );
      yield* registry.invoke('notes.start-dictation', { id: 'courses', title: 'Courses' });
      const listening = yield* registry
        .face('notes.start-dictation', { id: 'courses', title: 'Courses' })
        .pipe(
          Stream.filter((face) => face._tag === 'Ready' && face.value.tone === 'danger'),
          Stream.runHead,
          Effect.timeout('2 seconds'),
        );
      assert.deepStrictEqual(
        listening._tag === 'Some' && listening.value,
        ready({ icon: 'mic', title: 'courses', value: 'Listening', tone: 'danger' as const }),
      );
      assert.strictEqual(yield* registry.invoke('notes.stop-dictation', {}), 'Acheter du pain.');
      assert.strictEqual(
        ((yield* registry.invoke('notes.read', { id: 'courses' })) as { body: string }).body,
        'Lait\nAcheter du pain.',
      );
      const stale = yield* Effect.flip(
        registry.invoke('notes.save', {
          id: 'courses',
          title: 'Courses',
          body: 'Old',
          expectedRevision: 1,
        }),
      );
      assert.deepStrictEqual(stale.error, {
        _tag: 'NoteError',
        message: 'The note changed elsewhere; your draft is kept.',
        status: 409,
      });
      const idle = yield* Effect.flip(registry.invoke('notes.stop-dictation', {}));
      assert.strictEqual((idle.error as { _tag: string })._tag, 'IntegrationError');
    }),
  ),
);
