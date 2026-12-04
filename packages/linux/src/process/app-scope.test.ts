import { assert, it } from '@effect/vitest';
import { Effect } from 'effect';
import { inOwnScope } from './app-scope.ts';

it.effect('starts an app in a scope of its own, named after it, in the session’s app slice', () =>
  Effect.gen(function* () {
    const args = yield* inOwnScope('com.spotify Client.desktop', ['gio', 'launch', '/a b.desktop']);
    const separator = args.indexOf('--');
    assert.deepStrictEqual(args.slice(separator + 1), ['gio', 'launch', '/a b.desktop']);
    const options = args.slice(0, separator);
    for (const flag of ['--user', '--scope', '--collect', '--slice=app.slice'])
      assert.include(options, flag);
    const unit = options.find((option) => option.startsWith('--unit='));
    // Only characters systemd takes unescaped, and a suffix so two launches don't clash.
    assert.match(unit ?? '', /^--unit=app-systemcontrol-com\.spotify_Client-[0-9a-f]+$/);
    const again = yield* inOwnScope('com.spotify Client.desktop', ['gio']);
    assert.notStrictEqual(
      again.find((option) => option.startsWith('--unit=')),
      unit,
    );
  }),
);
