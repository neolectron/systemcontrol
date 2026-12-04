import { Effect, Random } from 'effect';
import type { Command } from './command.ts';

/** A unit name part: what systemd accepts unescaped. */
const unitPart = (name: string) =>
  name
    .replace(/\.desktop$/, '')
    .replace(/[^A-Za-z0-9:_.-]+/g, '_')
    .slice(0, 64) || 'app';

/**
 * The `systemd-run` arguments that start `argv` in a scope of its own,
 * `app-systemcontrol-<name>-<random>.scope` in `app.slice`, as desktop
 * launchers do. systemd tracks processes by cgroup: an app left in the
 * service's own cgroup dies whenever the service stops or restarts. In its
 * own scope it belongs to the user's session and outlives the service.
 */
export const inOwnScope = (name: string, argv: readonly [string, ...ReadonlyArray<string>]) =>
  Effect.map(Random.nextIntBetween(0, 0x7fffffff), (suffix): ReadonlyArray<string> => [
    '--user',
    '--scope',
    '--collect',
    '--quiet',
    '--slice=app.slice',
    `--unit=app-systemcontrol-${unitPart(name)}-${suffix.toString(16)}`,
    '--',
    ...argv,
  ]);

/** Opens a URL with the user's default app (`xdg-open`), which runs in a scope of its own. */
export const openInOwnScope = (command: Command['Service'], name: string, url: string) =>
  Effect.flatMap(inOwnScope(name, ['xdg-open', url]), (args) =>
    command.run('systemd-run', args),
  ).pipe(Effect.asVoid);
