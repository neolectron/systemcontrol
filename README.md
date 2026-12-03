# systemcontrol

Control a Linux desktop (systemd services, PipeWire, media players, Discord,
OBS, Steam, Tailscale, notifications, power, niri, Noctalia…) from a Stream
Deck, a web Studio, a CLI or any MCP client. Every capability is a plugin
operation with Effect Schemas, so each surface gets it for free.

```
systemcontrol plugins                                  # everything it can do
systemcontrol systemd restart --scope system --unit jellyfin.service --yes
systemcontrol pipewire toggle-muted --kind source
systemcontrol media now-playing --player spotify --follow
systemcontrol mcp                                      # the same, as MCP tools
systemcontrol studio                                   # the deck + http://127.0.0.1:3900
```

- [`@systemcontrol/core`](packages/core/README.md): the plugin contract, the
  Registry, the Store and the CLI, MCP and HTTP adapters.
- [`@systemcontrol/linux`](packages/linux/README.md): the system plugins.
- `@systemcontrol/streamdeck`: the Stream Deck engine, the Studio and the
  `systemcontrol` executable.
- [`docs/`](docs): [architecture](docs/architecture.md),
  [integrations catalog](docs/system-integrations-catalog.md),
  [the user service](docs/streamdeck-service.md).

## Development

```bash
nix develop
pnpm install
pnpm dev        # engine with an in-memory deck, on 127.0.0.1:3900
pnpm dev:web    # Studio with hot reload on 127.0.0.1:3901
pnpm check      # lint, format, typecheck (with the Effect language service), test
```

Stop the `systemcontrol` user service before running against the real deck:
only one process may own it.

## Nix

```bash
nix build      # .#systemcontrol
nix flake check
```

The flake exports `homeManagerModules.default`, which installs the package and
the `systemcontrol` graphical-session user service. It builds with the
importing configuration's `pkgs`; set `inputs.nixpkgs.follows` so native
libraries match the host. USB access (a `uaccess` udev rule for the approved
device) stays host configuration.

When `pnpm-lock.yaml` changes, update the `pnpmDeps` hash in
[`packages/streamdeck/default.nix`](packages/streamdeck/default.nix).
