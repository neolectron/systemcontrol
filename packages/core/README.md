# @systemcontrol/core

Plugins, the `Registry` that runs them, the `Store` that keeps state, and the
adapters (CLI, MCP, HTTP) that expose every plugin without knowing any of them.

## Define a plugin

A plugin is a contract (actions and sources with Schemas) plus a Layer that
implements it.

```ts
import { Effect, Schema, Stream } from 'effect';
import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';

const Restart = Action.make('units.restart', {
  title: 'Restart',
  description: 'Restarts a systemd unit.',
  input: Schema.Struct({ unit: Schema.String }),
  danger: 'confirm',
});
const State = Source.make('units.state', {
  title: 'State',
  description: 'Whether a unit runs.',
  input: Schema.Struct({ unit: Schema.String }),
  value: Schema.Literals(['active', 'inactive']),
});

export const Units = Plugin.make('units', {
  title: 'Units',
  description: 'systemd units.',
  actions: [Restart],
  sources: [State],
});

export const layer = Units.toLayer(
  Effect.gen(function* () {
    const systemd = yield* Systemd;
    return {
      'units.restart': ({ unit }) => systemd.restart(unit),
      'units.state': ({ unit }) => systemd.watchState(unit),
    };
  }),
);
```

Provide plugin layers with `Registry.layer`. Every id starts with the plugin id.
`danger: 'confirm'` makes adapters ask before running the action.

## Adapters

They read the catalogue (`Registry.plugins`) and call `Registry.invoke` /
`Registry.watch` with JSON. Schemas validate at the edge.

| module             | entry point                                                              | shape                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adapters/Cli.ts`  | `Cli.run(argv)`                                                          | `systemcontrol <plugin> <operation> [--json '<input>'] [--<field> value…]`. Flags come from the input's top-level string, number, boolean and enum fields; anything else goes through `--json`. Sources print their first value, or every value as JSON lines with `--follow`. Dangerous actions need `--yes`, or a yes at the prompt in a terminal. `systemcontrol plugins` lists everything; `systemcontrol mcp` serves MCP over stdio. Output is JSON when piped. |
| `adapters/Mcp.ts`  | `Mcp.layer`, `Mcp.layerHttp({ path, allowedOrigins })`, `Mcp.layerStdio` | One tool per action and source, named by its id. A source tool returns the current value. A dangerous action is confirmed through elicitation when the client supports it, otherwise the caller passes `"confirm": true`.                                                                                                                                                                                                                                            |
| `adapters/Http.ts` | `Http.layer({ allowedOrigins })` on an `HttpRouter`                      | `GET /api/plugins`, `POST /api/actions/:id` (JSON body, output JSON; errors as an `InvocationError` with 400/404/422/500), `GET /api/sources/:id?input=<json>` (current value, 503 when unavailable) and `GET /api/sources/:id/events?input=<json>` (server-sent events of `Ready`/`Unavailable`).                                                                                                                                                                   |

HTTP mutations and the MCP endpoint reject browser requests whose `Origin` is
not in `allowedOrigins`. Bind the server to loopback.

## Store

```ts
const store = yield * Store;
const profile = store.document('deck/profile', Profile, { default: emptyProfile });
yield * profile.modify((current) => Effect.succeed(addPage(current)));
profile.changes; // current value, then every change
```

`get`, `set`, `modify` (read-apply-write under the key's lock), `remove` and
`changes`. Without a `default`, reads give an `Option`. Values are stored as
Schema-encoded JSON; failures are a `StoreError` (`InvalidKey`, `Invalid`,
`Backend`).

Backends are layers:

- `Store.layerMemory` for tests.
- `Store.layerFile(directory)`: `deck/profile` is `directory/deck/profile.json`,
  files `0600`, directories `0700`, written to a temporary file then renamed.
  Needs `FileSystem` and `Path`.
- `Store.layerKeyValueStore`: any Effect `KeyValueStore` (SQL, Redis, Web
  Storage…).
- `Store.layer(backend)` for anything else that can get, set and remove text.

Keys are relative paths; empty segments, `.`, `..` and backslashes are
rejected on every backend.
