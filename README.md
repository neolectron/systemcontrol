# Stream Deck Studio

Local Stream Deck + XL controller for Linux: a React/Takumi renderer, an editor
served on `127.0.0.1:3900`, an MCP endpoint, and the shared system controls it
drives (PipeWire audio, MPRIS, Discord, OBS, Spotify, desktop).

- [`packages/streamdeck`](packages/streamdeck/README.md) — the deck runtime, Studio and CLI.
- [`packages/system-control`](packages/system-control/README.md) — the Effect services for system integrations.
- [`docs/`](docs) — design notes, research and verification records.

Extracted from [neolectron/nixfiles](https://github.com/neolectron/nixfiles) with its history.

## Development

```bash
nix develop
pnpm install
pnpm streamdeck:demo   # mock deck, no hardware
pnpm studio:dev        # Studio with Node watch
pnpm check             # lint, format, typecheck, test
```

## Nix

```bash
nix build              # .#streamdeck-studio
nix flake check
```

The flake exports `homeManagerModules.default`, which installs the package and
the `streamdeck-studio` graphical-session user service. It builds with the
importing configuration's `pkgs`; set `inputs.nixpkgs.follows` so native
libraries match the host. USB access (a `uaccess` udev rule for the approved
device) stays host configuration. See [the service notes](docs/streamdeck-service.md).

When `pnpm-lock.yaml` changes, update the `pnpmDeps` hash in
[`packages/streamdeck/default.nix`](packages/streamdeck/default.nix).
