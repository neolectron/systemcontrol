import { Context, Deferred, Effect, Fiber, Layer } from 'effect';
import { IntegrationError } from '../errors.ts';
import { NoteError, Notes } from './notes.ts';
import { Speech } from './speech.ts';

interface Job {
  readonly release: Deferred.Deferred<void>;
  fiber?: Fiber.Fiber<string, IntegrationError | NoteError>;
}

/** Hold-to-dictate into a note: `start` opens the microphone, `stop` transcribes and appends the text. */
export const make = Effect.gen(function* () {
  const notes = yield* Notes;
  const speech = yield* Speech;
  const scope = yield* Effect.scope;
  let current: Job | undefined;
  const start = (id: string, title: string) =>
    Effect.gen(function* () {
      if (current)
        return yield* new IntegrationError({ message: 'A dictation is already running.' });
      const job: Job = { release: yield* Deferred.make<void>() };
      current = job;
      job.fiber = yield* notes.ensure(id, title).pipe(
        Effect.andThen(speech.capture(id, Deferred.await(job.release))),
        Effect.tap((text) => notes.append(id, text)),
        Effect.onError(() =>
          Effect.sync(() => {
            if (current === job) current = undefined;
          }),
        ),
        Effect.forkIn(scope),
      );
    });
  const stop = Effect.suspend(() => {
    const job = current;
    if (!job?.fiber)
      return Effect.fail(new IntegrationError({ message: 'No dictation is running.' }));
    current = undefined;
    return Deferred.succeed(job.release, undefined).pipe(Effect.andThen(Fiber.join(job.fiber)));
  });
  return { start, stop };
});
export class Dictation extends Context.Service<Dictation, Effect.Success<typeof make>>()(
  '@systemcontrol/linux/Dictation',
) {
  static readonly layer = Layer.effect(Dictation, make);
}
