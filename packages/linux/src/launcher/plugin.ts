import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import { Effect, Schema } from 'effect';
import { openInOwnScope } from '../process/app-scope.ts';
import { Command, CommandError } from '../process/command.ts';

/** Any URI with a scheme: web UIs, `steam://`, `spotify:`, `discord://`… handled by the user's default apps. */
export const Uri = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9+.-]*:\S+$/i));

const OpenUrl = Action.make('launcher.open-url', {
  title: 'Open link',
  description:
    'Opens a URL with the default application, e.g. a service web UI or a steam:// link.',
  input: Schema.Struct({ url: Uri }),
  error: CommandError,
  icon: 'external-link',
});

export const plugin = Plugin.make('launcher', {
  title: 'Launcher',
  description: 'Opens links with the default applications.',
  icon: 'external-link',
  actions: [OpenUrl],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const command = yield* Command;
    return {
      // The app that opens it gets a scope of its own, named after the link's scheme.
      'launcher.open-url': ({ url }) => openInOwnScope(command, url.split(':')[0] ?? 'url', url),
    };
  }),
);
