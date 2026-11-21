# systemcontrol

Linux system controls (`@systemcontrol/linux`, `packages/linux`) and the
Stream Deck Studio front end built on them (`@systemcontrol/streamdeck`,
`packages/streamdeck`). The NixOS host configuration lives in `~/dev/nixfiles`
and consumes this flake as the `systemcontrol` input.

## Git workflow

Work directly on `main`. Commit subjects use Conventional Commits:
`<type>[optional scope][!]: <imperative description>`.

## TypeScript standards

Use the shared Oxlint/Oxfmt configuration. Run `pnpm lint`, `pnpm format`,
`pnpm typecheck` and `pnpm test` before committing; `pnpm check` runs all four.
Use `pnpm format:fix` to apply formatting. Vitest and `@effect/vitest` cover the
library; retain meaningful regression tests.

Write React views with JSX in `.tsx` files. Execute scripts with
`node --import tsx`; development uses Node's `--watch`. Keep `noEmit`, explicit
`.ts`/`.tsx` import extensions and direct module imports, without a build script
or barrel files. Platform I/O uses Effect platform services, not Node built-ins.
Keep plugin metadata, effects and presentation inside their existing boundaries.

## Nix

Enter the toolchain with `nix develop`. After changing `pnpm-lock.yaml`, update
the `pnpmDeps` hash in `packages/streamdeck/default.nix` and run `nix build`.
Never put host hardware values (udev rules, device paths) in this repository.

To ship a change to the host: push `main`, then in nixfiles run
`nix flake update systemcontrol` and follow its rebuild workflow.
