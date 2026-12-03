# The systemcontrol user service

`nix/home-manager.nix` is exported as `homeManagerModules.default`; nixfiles
imports it as `hm.streamdeck`. It installs the `systemcontrol` executable and
the `systemcontrol` user service, which starts with `graphical-session.target`
(after graphical login, not before) and stops with the session. No lingering,
root daemon, firewall opening or new group.

The service runs `systemcontrol studio --production --state %S/systemcontrol`:
the deck, the Studio on `127.0.0.1:3900`, `/api/*`, `/mcp` and the `/rpc`
websocket on one loopback listener. The web app is built during the Nix build;
the TypeScript sources run directly on Node 24. Nix patches the native addons
and supplies the HID libraries and the session tools the plugins call.

The deck reconnects on its own after an unplug (it looks for it every second)
and repaints every key; systemd restarts the process after a failure.

## State

Everything lives in the Store under `$XDG_STATE_HOME/systemcontrol` (normally
`~/.local/state/systemcontrol`), one private JSON file per document, written
atomically: `deck/profile.json`, `deck/navigation.json` (the page the deck shows,
so a restart lands on it), `deck/settings.json`, plugin state such as
`plugins/counter/state.v1.json`, and `discord-connection.json`.

On its first start, the service imports the previous Stream Deck Studio state
from `~/.local/state/streamdeck-studio`: every key stays on its physical
position, zone pages and folders become pages, push-to-talk keeps hold and
release, counters keep their counts, the dials rebuild the app mixer with
Master on the last dial, and the Discord authorization is copied. The old
directory is left untouched; the import never runs again once a profile exists.

## USB access

The service needs read/write access to the deck's hidraw device. Frostbit
declares an active-session `uaccess` rule for the approved `0fd9:00c6` model in
nixfiles (`hosts/frostbit/streamdeck.nix`, packaged as `70-streamdeck.rules` so
it runs before `73-seat-late.rules`). Other hosts declare their own rule. Never
use a root service, world-writable hidraw nodes or blanket input rules.

## Build and check

```bash
pnpm check
nix flake check
nix build .#systemcontrol
```

After `nix flake update systemcontrol` and a Home Manager activation in
nixfiles:

```bash
systemctl --user status systemcontrol
journalctl --user -u systemcontrol --since '5 minutes ago'
curl --fail http://127.0.0.1:3900/api/sources/deck.status
systemcontrol plugins
```

`deck.status` should report `Connected` with the model and serial. Only one
process may own the deck: stop the service before running `pnpm dev` against
real hardware.
