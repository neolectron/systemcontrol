import * as Action from '@systemcontrol/core/contract/Action.ts';
import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Source from '@systemcontrol/core/contract/Source.ts';
import type { Face } from '@systemcontrol/core/contract/Face.ts';
import { Effect, Schema, Stream } from 'effect';
import { Base64 } from 'effect/encoding';
import { DbusError } from '../dbus/dbus.ts';
import { DesktopIcons } from '../desktop/icons.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import * as Suggest from '@systemcontrol/core/contract/Suggest.ts';
import {
  LogEntry,
  Systemd,
  Unit,
  UnitName,
  UnitScope,
  type UnitFile,
  type Verb,
} from './systemd.ts';

const label = (unit: string) => unit.replace(/\.service$/, '');
/** A unit's state, with its app's logo when one is known (Jellyfin, Sonarr…). */
const UnitState = Schema.Struct({ ...Unit.fields, image: Schema.optional(Schema.String) });
type UnitState = typeof UnitState.Type;

const unitFace = (unit: UnitState): Face => ({
  ...(unit.image === undefined ? {} : { image: unit.image }),
  icon: 'server',
  title: label(unit.unit),
  value:
    unit.active === 'active'
      ? 'Running'
      : unit.active === 'failed'
        ? 'Failed'
        : unit.active === 'inactive'
          ? 'Stopped'
          : unit.sub,
  tone:
    unit.active === 'active'
      ? 'positive'
      : unit.active === 'failed'
        ? 'danger'
        : unit.active === 'inactive'
          ? 'neutral'
          : 'warning',
});

/** The services to pick from: installed in either scope, running or not. */
const Services = Source.make('systemd.services', {
  title: 'Services',
  description:
    'Every installed service of the system and of the user, running or not, as suggestions for a unit field.',
  value: Suggest.Suggestions,
  icon: 'list',
});

/** A unit, its name suggested from the installed services. */
const UnitRef = Schema.Struct({
  scope: UnitScope,
  unit: UnitName.annotate(Suggest.from(Services)),
});
type UnitRef = typeof UnitRef.Type;

/**
 * Installed services as suggestions: templates, masked, static and alias
 * units aside (nothing to toggle), each with its scope and whether it runs.
 */
export const serviceSuggestions = (
  installed: ReadonlyArray<UnitFile>,
  loaded: ReadonlyArray<Unit>,
): ReadonlyArray<Suggest.Suggestion> => {
  const state = (unit: string, scope: UnitScope) =>
    loaded.find((each) => each.unit === unit && each.scope === scope)?.active;
  const offered = [
    ...installed.filter(
      ({ unit, state: enablement }) =>
        !unit.includes('@.') &&
        !['masked', 'static', 'alias', 'generated', 'transient'].includes(enablement),
    ),
    ...loaded.map(({ scope, unit }) => ({ scope, unit, state: 'loaded' })),
  ];
  const seen = new Set<string>();
  return offered
    .filter(({ unit }) => unit.endsWith('.service') && !seen.has(unit) && Boolean(seen.add(unit)))
    .map(({ scope, unit }) => {
      const active = state(unit, scope);
      return {
        value: unit,
        label: label(unit),
        detail: `${scope} · ${active === 'active' ? 'running' : active === 'failed' ? 'failed' : 'stopped'}`,
        fill: { scope },
      };
    })
    .toSorted((a, b) => a.value.localeCompare(b.value));
};

const UnitSource = Source.make('systemd.unit', {
  title: 'Unit state',
  description: 'Active and sub state of a systemd unit.',
  input: UnitRef,
  value: UnitState,
  icon: 'server',
  present: unitFace,
});
const UnitsSource = Source.make('systemd.units', {
  title: 'Units',
  description: 'Loaded units matching glob patterns, e.g. ["*.service"].',
  input: Schema.Struct({ scope: UnitScope, patterns: Schema.Array(Schema.String) }),
  value: Schema.Array(Unit),
  icon: 'list',
  present: (units) => {
    const failed = units.filter((unit) => unit.active === 'failed').length;
    return {
      icon: 'list',
      title: 'Units',
      value: `${units.filter((unit) => unit.active === 'active').length}/${units.length}`,
      tone: failed > 0 ? 'danger' : 'neutral',
    };
  },
});
const LogsSource = Source.make('systemd.logs', {
  title: 'Unit logs',
  description: 'The latest journal entries of a unit, following new ones.',
  input: Schema.Struct({
    ...UnitRef.fields,
    lines: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  }),
  value: Schema.Array(LogEntry),
  icon: 'scroll-text',
  present: (entries, { unit }) => {
    const last = entries.at(-1);
    return {
      icon: 'scroll-text',
      title: label(unit),
      value: last?.message ?? '',
      tone:
        last === undefined
          ? 'neutral'
          : last.priority <= 3
            ? 'danger'
            : last.priority === 4
              ? 'warning'
              : 'neutral',
    };
  },
});

const control = <const V extends Verb | 'toggle'>(
  verb: V,
  title: string,
  description: string,
  icon: string,
  danger: Action.Danger,
) =>
  Action.make(`systemd.${verb}`, {
    title,
    description,
    input: UnitRef,
    error: DbusError,
    danger,
    icon,
    feedback: (ref) => Source.ref(UnitSource, ref),
  });

const Start = control('start', 'Start unit', 'Starts a systemd unit.', 'play', 'none');
const Stop = control('stop', 'Stop unit', 'Stops a systemd unit.', 'square', 'confirm');
const Restart = control(
  'restart',
  'Restart unit',
  'Restarts a systemd unit.',
  'refresh-cw',
  'confirm',
);
const Reload = control(
  'reload',
  'Reload unit',
  'Reloads the configuration of a running unit.',
  'rotate-cw',
  'none',
);
const Toggle = control(
  'toggle',
  'Start or stop unit',
  'Stops the unit when active, starts it otherwise.',
  'power',
  'confirm',
);

/** The services worth a switch: installed and running now, the system's plumbing aside. */
const Running = Source.make('systemd.running', {
  title: 'Running services',
  description:
    'A ready service switch for each service running now, apart from the system plumbing.',
  value: Preset.Offers,
  icon: 'power',
});

/** Services that keep the desktop itself running: nothing to switch off from a key. */
const plumbing = [
  /^systemd-/,
  /^dbus/,
  /polkit/,
  /^(avahi-daemon|nscd|NetworkManager.*|wpa_supplicant|rtkit-daemon|udisks2|upower)\.service$/,
  /^(greetd|nix-daemon|power-profiles-daemon|dnsmasq|ydotoold|gcr-ssh-agent)\.service$/,
  /^(wireplumber|pipewire.*|systemcontrol|user@.*|getty@.*|app-.*)\.service$/,
];

/**
 * A switch per installed service that runs now, in either scope, plumbing
 * aside: Jellyfin, Sonarr, your own user services.
 */
export const runningOffers = (
  installed: ReadonlyArray<UnitFile>,
  loaded: ReadonlyArray<Unit>,
): ReadonlyArray<Preset.Offer> =>
  loaded
    .filter(
      // Running, not a one-shot that already ran (active, exited).
      ({ unit, scope, active, sub }) =>
        active === 'active' &&
        sub === 'running' &&
        unit.endsWith('.service') &&
        !plumbing.some((pattern) => pattern.test(unit)) &&
        installed.some(
          (file) =>
            file.unit === unit &&
            file.scope === scope &&
            ['enabled', 'disabled', 'linked'].includes(file.state),
        ),
    )
    .map(({ unit, scope }) => ({ title: label(unit), config: { scope, unit } }))
    .toSorted((a, b) => a.title.localeCompare(b.title));

/** A service on a key: shows whether it runs, a tap starts or stops it. */
const ServiceKey = Preset.make('systemd.service-key', {
  title: 'Service switch',
  description: 'Starts or stops a service, and shows whether it runs.',
  icon: 'power',
  surface: 'key',
  config: UnitRef,
  offers: Running,
  tile: (ref) => ({
    tap: { action: 'systemd.toggle', input: ref },
    show: { operation: 'systemd.unit', input: ref },
  }),
});

export const plugin = Plugin.make('systemd', {
  title: 'Services',
  description: 'System and user systemd units: state, control and logs.',
  icon: 'server',
  actions: [Start, Stop, Restart, Reload, Toggle],
  sources: [UnitSource, UnitsSource, LogsSource, Services, Running],
  presets: [ServiceKey],
});

export const layer = plugin.toLayer(
  Effect.gen(function* () {
    const systemd = yield* Systemd;
    const run = (verb: Verb) => (ref: UnitRef) => systemd.control(ref, verb);
    const icons = yield* DesktopIcons;
    /** A unit's app logo, as a data: URL: `jellyfin.service` looks up jellyfin. */
    const logo = (unit: string) =>
      Effect.map(icons.resolve(label(unit)), (found) =>
        found === undefined
          ? undefined
          : `data:${found.contentType};base64,${Base64.encode(found.bytes)}`,
      );
    /** Installed unit files and loaded services of both scopes, now and on every change. */
    const installedServices = Stream.suspend(() => {
      // One scope failing (no user manager, say) leaves the other's services.
      const of = (scope: UnitScope) =>
        Effect.all([systemd.files(scope, ['*.service']), systemd.list(scope, ['*.service'])]).pipe(
          Effect.orElseSucceed(() => [[], []] as const),
        );
      return Stream.concat(
        Stream.succeed(undefined),
        Stream.merge(systemd.changes('system'), systemd.changes('user')).pipe(
          Stream.catch(() => Stream.never),
          Stream.debounce('1 second'),
        ),
      ).pipe(
        Stream.mapEffect(() =>
          Effect.map(
            Effect.all([of('system'), of('user')]),
            ([system, user]) =>
              [
                [...user[0], ...system[0]],
                [...user[1], ...system[1]],
              ] as const,
          ),
        ),
      );
    });
    return {
      'systemd.start': run('start'),
      'systemd.stop': run('stop'),
      'systemd.restart': run('restart'),
      'systemd.reload': run('reload'),
      'systemd.toggle': (ref) =>
        Effect.flatMap(systemd.status(ref), (unit) =>
          systemd.control(
            ref,
            unit.active === 'active' || unit.active === 'activating' ? 'stop' : 'start',
          ),
        ),
      'systemd.unit': (ref) =>
        Stream.unwrap(
          Effect.map(logo(ref.unit), (image) =>
            systemd
              .watch(ref)
              .pipe(Stream.map((unit) => (image === undefined ? unit : { ...unit, image }))),
          ),
        ),
      'systemd.services': () =>
        installedServices.pipe(Stream.map(([files, units]) => serviceSuggestions(files, units))),
      'systemd.running': () =>
        installedServices.pipe(Stream.map(([files, units]) => runningOffers(files, units))),
      'systemd.units': ({ scope, patterns }) =>
        Stream.concat(
          Stream.succeed(undefined),
          systemd.changes(scope).pipe(Stream.debounce('500 millis')),
        ).pipe(Stream.mapEffect(() => systemd.list(scope, patterns))),
      'systemd.logs': ({ lines, ...ref }) =>
        Stream.unwrap(
          Effect.map(systemd.logs(ref, lines), (initial) =>
            systemd.followLogs(ref).pipe(
              Stream.scan(
                () => initial,
                (entries, entry) => [...entries, entry].slice(-lines),
              ),
            ),
          ),
        ),
    };
  }),
);
