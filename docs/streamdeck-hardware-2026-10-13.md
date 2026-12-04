# First USB trial — October 13, 2026

**Final result: first USB trials succeeded.** Manuel confirmed HELLO → green
OK → HELLO on the first key, and HELLO/moving gauge on the LCD strip. The log
confirms buttons, signed rotations, dial clicks, short taps and touch swipes.
Long presses are not validated in this evidence.

## Preserved resume point

- Clean source preparation: `/home/neolectron/Documents/Codex/2026-10-12/task-7/nixfiles-streamdeck`, branch `feat/streamdeck-usb-hello`, HEAD `3ba42d0110902d10dfc375719c354d3a183b322b`.
- Independent clone with `git clone --no-hardlinks --single-branch` in `/home/neolectron/Documents/Codex/2026-10-13/task-11/nixfiles-streamdeck`, same branch and same base.
- The clone's origin is the local preparation; nothing was published, merged or changed in the main repository `/home/neolectron/dev/nixfiles`.
- No confirmed attachment to the desktop project. The conversation can be filed manually; no private registry was changed.

## Real detection

`lsusb -d 0fd9:` in the existing Nix shell:

```text
Bus 001 Device 012: ID 0fd9:00c6 Elgato Systems GmbH Stream Deck + XL
```

Sysfs confirms `idVendor=0fd9`, `idProduct=00c6`, `product=Stream Deck + XL` and `authorized=1`.
`pnpm streamdeck list` recognizes `/dev/hidraw8` as `Stream Deck + XL`.
The detailed capabilities are the real result of enumeration by
`@elgato-stream-deck/node` 7.8.0, without opening HID:

| Control         | Capabilities reported by the driver                                   |
| --------------- | --------------------------------------------------------------------- |
| LCD keys        | 36, indices 0–35, four rows of nine, 112×112 images                   |
| Dials           | Six, indices 0–5, rotation and click available in the driver contract |
| Touch LCD strip | One segment, index 0, 1200×100, drawable regions                      |

This data identifies the hardware and the recognized capabilities. The trials
below then validate the display and several physical inputs, without claiming
to cover each of the 36 keys and six dials individually. The serial number is
not kept in this evidence.

## Initial blocker, lifted

Command actually attempted, five-second maximum duration:

```sh
nix develop --command pnpm streamdeck hello --path /dev/hidraw8 --duration 5
```

Exit 1:

```text
Stream Deck : cannot open device with path /dev/hidraw8: Failed to open a device with path '/dev/hidraw8': Permission denied
```

`getfacl /dev/hidraw8` confirmed `root:root`, `user::rw-`, `group::---`,
`other::---`, with no ACL for `neolectron`. `udevadm info` gives `TAGS=:seat:` and
`CURRENT_TAGS=:seat:`; no `uaccess` tag. The sandbox hides hidraw nodes and
blocks access to the Nix daemon; the check run outside the sandbox shows that
opening is still refused by the machine's own permissions.
No LCD write or real event during this first refused attempt.

## Temporary ACL and real trials

After checking the VID:PID again, Manuel ran this himself:

```sh
sudo setfacl -m u:neolectron:rw /dev/hidraw8
```

He confirmed "it's good". The next check shows `user:neolectron:rw-`, and the
driver actually opens the device. This access is lost on unplug; no global
configuration was enabled. After reconnecting, redo detection before any ACL.

The [inactive Nix example](../packages/streamdeck/permissions/nixos-udev-package.nix.example)
is now limited to the confirmed model `0fd9:00c6`. It adds `uaccess` before
`73-seat-late.rules`, with no universal permission and no input group. It is not
imported and no system activation was done. A persistent integration belongs to
the host and follows the repository workflow, coordinated by the parent.

Commands actually run next:

```sh
nix develop
pnpm streamdeck hello --path /dev/hidraw8 --duration 300
pnpm streamdeck hello --lcd --path /dev/hidraw8 --duration 300
```

Both processes were closed cleanly with SIGTERM, exit code 0, before releasing
their HID handle. The last images stay on screen.

- First demo: Manuel confirms HELLO/OK. The event excerpts prove buttons 0/1, positive/negative rotations on dials 0/3/4/5 and clicks on dials 3/4. The first trial's output stream was truncated; these excerpts are not an exhaustive log.
- Second demo: full log and summary. 324 writes completed (162 key, 162 strip), 121 rotations, 20 down and 20 up events, seven touch gestures (short taps and swipes). Manuel confirms HELLO readable on the strip and the gauge moving when turning the dial. No error events.

The new explicit `hello --lcd` mode draws only the first key and the first LCD
strip at the detected dimensions. The strip is left untouched by default.
Key/strip writes are serialized and logged after completion. The gauge is
simulated; no system volume is changed. No raw HID diagnostics were needed in
the end: touch events arrived near the end of the second trial.

## Checks and follow-up

Initial resume: `pnpm test` passes with **31 tests** (9 Stream Deck and 22 keep-awake),
`pnpm typecheck` and `pnpm build` pass. `nix flake check --no-write-lock-file`
exits with code 0: configurations evaluated, zero build checks run, existing
non-standard output warnings. The Nix example parses with
`nix-instantiate --parse` and `git diff --check` is clean.
No dependency, keep-awake package, MCP configuration, GC root or existing
installation was changed.
After adding `--lcd`, the **13 Stream Deck tests** pass, as do its typecheck
and build. The four new tests cover the + XL dimensions, write order and
captured state, the strip inactive by default, models without a strip, write
failure and the rejection of `events --lcd`. The 22 keep-awake tests from the
resume still apply to its unchanged sources: **35 tests validated in total**.
The LCD mode tests were rerun after the last fix to capturing queued frames.
No microphone, OBS recording, Discord command or audio/focus change was enabled.
No change to Formula production.

Milestone for the parent to report in the [Notion ticket](https://app.notion.com/p/3f70d92ce4cc8112a450fe5058bf4cee):
**+ XL hardware identified; temporary ACL granted by Manuel; HELLO/OK, buttons,
dial rotations/clicks, LCD strip and touch gestures validated. 35 tests
validated; persistent Nix permissions still inactive.** The ticket has not been
changed since this conversation.
