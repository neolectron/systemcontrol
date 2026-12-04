import type { PluginInfo } from '@systemcontrol/core/registry/Registry.ts';
import { Schema } from 'effect';
import type { Snapshot } from '../../surfaces/DeckBackend.ts';
import type { Profile } from '../../profile/Profile.ts';

const document = (schema: Schema.Top) =>
  Schema.toJsonSchemaDocument(schema) as unknown as Schema.Json;

export const profile: Profile = {
  home: 'home',
  pages: [
    {
      id: 'home',
      name: 'Home',
      keys: {
        '0': { tap: { action: 'demo.toggle', input: {} } },
        '1': {
          label: 'Music',
          icon: 'folder',
          tap: { action: 'deck.open-page', input: { page: 'music' } },
        },
      },
      dials: {},
    },
    {
      id: 'music',
      name: 'Music',
      keys: { '0': { tap: { action: 'deck.back', input: {} } } },
      dials: {},
    },
  ],
};

export const snapshot = (
  value: Profile = profile,
  stack: ReadonlyArray<string> = [],
): Snapshot => ({
  profile: value,
  navigation: { stack },
  layout: {
    model: 'Test Deck',
    columns: 4,
    rows: 2,
    key: { width: 96, height: 96 },
    dials: 2,
    lcd: { width: 400, height: 80 },
  },
  status: { _tag: 'Connected', model: 'Test Deck', serial: 'T1' },
  panel: null,
});

const Percent = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

export const catalogue: ReadonlyArray<PluginInfo> = [
  {
    id: 'demo',
    title: 'Demo',
    description: 'A lamp to toggle.',
    icon: 'lamp',
    presets: [
      {
        id: 'demo.lamp-key',
        plugin: 'demo',
        title: 'Lamp switch',
        description: 'Toggles the lamp and shows it.',
        icon: 'lamp',
        surface: 'key',
        config: document(Schema.Struct({})),
      },
      {
        id: 'demo.slot',
        plugin: 'demo',
        title: 'Slot',
        description: 'A dial for one slot.',
        icon: 'sliders',
        surface: 'dial',
        config: document(Schema.Struct({ slot: Schema.Int })),
      },
      {
        id: 'demo.strip',
        plugin: 'demo',
        title: 'Lamp strip',
        description: 'Every dial shows the lamp.',
        icon: 'lamp',
        surface: 'strip',
        config: document(Schema.Struct({})),
      },
    ],
    operations: [
      {
        kind: 'action',
        id: 'demo.toggle',
        plugin: 'demo',
        title: 'Toggle lamp',
        description: 'Turns the lamp on or off.',
        icon: 'lamp',
        danger: 'none',
        panel: false,
        input: document(Schema.Struct({})),
        output: document(Schema.Void),
      },
      {
        kind: 'action',
        id: 'demo.explode',
        plugin: 'demo',
        title: 'Self-destruct',
        description: 'Blows the lamp up.',
        danger: 'confirm',
        panel: false,
        input: document(Schema.Struct({})),
        output: document(Schema.Void),
      },
      {
        kind: 'source',
        id: 'demo.lamp',
        plugin: 'demo',
        title: 'Lamp',
        description: 'Whether the lamp is on.',
        icon: 'lamp',
        danger: 'none',
        panel: false,
        input: document(Schema.Struct({})),
        output: document(Schema.Boolean),
      },
    ],
  },
  {
    id: 'deck',
    title: 'Stream Deck',
    description: 'Pages, folders and backlight.',
    icon: 'layout-grid',
    presets: [],
    operations: [
      {
        kind: 'action',
        id: 'deck.open-page',
        plugin: 'deck',
        title: 'Open page',
        description: 'Shows a page.',
        icon: 'folder-open',
        danger: 'none',
        panel: false,
        input: document(Schema.Struct({ page: Schema.String })),
        output: document(Schema.Void),
      },
      {
        kind: 'action',
        id: 'deck.set-brightness',
        plugin: 'deck',
        title: 'Set brightness',
        description: 'Sets the backlight, in percent.',
        icon: 'sun',
        danger: 'none',
        panel: false,
        input: document(Schema.Struct({ percent: Percent })),
        output: document(Schema.Void),
      },
      {
        kind: 'action',
        id: 'deck.adjust-brightness',
        plugin: 'deck',
        title: 'Adjust brightness',
        description: 'Changes the backlight by a number of percent.',
        icon: 'sun',
        danger: 'none',
        panel: false,
        input: document(Schema.Struct({ delta: Schema.Int })),
        output: document(Schema.Void),
      },
    ],
  },
];
