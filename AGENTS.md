# systemcontrol

Control a Linux desktop from a Stream Deck, a web Studio, a CLI and MCP. Read
[docs/architecture.md](docs/architecture.md) first.

- `@systemcontrol/core` (`packages/core`): `contract/` (`Action`, `Source`,
  `Face`, `Plugin`), `registry/`, `store/` and `adapters/` (CLI, MCP, HTTP).
  Knows no plugin.
- `@systemcontrol/linux` (`packages/linux`): one folder per domain, each with
  its Effect service and its `plugin.ts`; `src/plugins.ts` composes them all.
- `@systemcontrol/streamdeck` (`packages/streamdeck`): `device/`,
  `surfaces/` (deck views and deck.css), `profile/`, `engine/`, `studio/`
  (`rpc/`, `editor/`, `screens/`) and the `systemcontrol` executable
  (`src/main.ts`).

The NixOS host configuration lives in `~/dev/nixfiles` and consumes this flake
as the `systemcontrol` input.

## Git workflow

Work directly on `main`. Commit subjects use Conventional Commits:
`<type>[optional scope][!]: <imperative description>`.

## TypeScript standards

Run `pnpm check` (lint, format, typecheck, test) before committing;
`pnpm format:fix` applies formatting. `typecheck` runs the Effect language
service (`effect-tsgo tsc`, configured in `tsconfig.base.json`); its
diagnostics are errors. Editors get the same diagnostics with
`effect-tsgo tsc --lsp --stdio` as the TypeScript server.

- Node 24 runs the `.ts` sources directly: no build step for code, `noEmit`,
  erasable syntax only, explicit `.ts` import extensions, no barrel files.
- Platform I/O goes through Effect services. `oxlint-plugin-effect` bans
  `node:` imports and globals Effect replaces (`JSON`, `process.env`, timers,
  `fetch`, `console`); use `@systemcontrol/core/contract/Json.ts`, `Config`, `Clock`,
  `HttpClient`, `Console`. Only `src/main.ts` touches Node directly.
- Data is declared once, as a Schema, with its type derived
  (`type X = typeof X.Type`); service shapes are inferred from their
  implementation (`Effect.Success<typeof make>`). The `systemcontrol/schema-data`
  lint rule (`tools/oxlint-plugin-systemcontrol.mjs`) reports hand-written data
  shapes; a shape no Schema can express says why in its disable comment.
- Plugins ship ready-made tiles as `Preset`s: a config Schema resolved with
  Effect's `Config` module, and a function to the tile's bindings. A tile may
  be placed before it is configured.
- Everything a user can do is a plugin operation with Schemas; adapters derive
  forms, flags and tools from them. Sources that a key shows define `present`;
  toggles link `feedback` to the source that shows their state.
- UI is effect/ui: components are the state machines (Schema'd Model and
  messages, pure `update`, Commands and Subscriptions for effects). Deck views
  emit classes and data attributes; every look lives in
  `packages/streamdeck/src/surfaces/deck.css`, which the engine hands to the
  device (Takumi) and streams to the Studio. Views set only computed numbers
  as custom properties. Plugins style their own looks with `styles`.
- Code is organised by feature; each test sits beside its code as
  `*.test.ts` (shared fakes in a `testing/` folder).
- Test with `@effect/vitest`: fake transports for services, `Story`/`Scene`
  for components, and the mock deck for end-to-end flows.

## Nix

Enter the toolchain with `nix develop`. After changing `pnpm-lock.yaml`, update
the `pnpmDeps` hash in `packages/streamdeck/default.nix` and run `nix build`.
Never put host values (udev rules, device paths, units, URLs) in this
repository: they are plugin inputs or host configuration.

To ship a change to the host: push `main`, then in nixfiles run
`nix flake update systemcontrol` and follow its rebuild workflow.
