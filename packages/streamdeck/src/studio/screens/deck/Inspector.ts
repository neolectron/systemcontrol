import { Schema } from 'effect';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Binding, type Dial, type Profile, type Tile } from '../../../profile/Profile.ts';
import { Layout } from '../../../device/Device.ts';
import { get } from '../../editor/Forms.ts';
import { surfaceName } from '../../editor/Grid.ts';
import { assign, meaningful, findPage, openPage } from '../../editor/ProfileOps.ts';
import { IconPicker } from '../components/IconPicker.ts';
import { Button, Icon } from '../components/ui.ts';
import { BindingSection } from './BindingSection.ts';
import { DeckDraft, DeckDraftMessage } from './DeckDraft.ts';
import { PresetSetup } from './PresetSetup.ts';
import { SurfacePreview } from './SurfacePreview.ts';

const Slot = Schema.Literals([
  'tap',
  'hold',
  'double',
  'release',
  'turn',
  'pushTurn',
  'press',
  'touch',
  'touchHold',
  'touchDouble',
  'swipeLeft',
  'swipeRight',
  'show',
]);
type Slot = typeof Slot.Type;

export const InspectorMessage = UiSchema.TaggedEnum({
  UpdatedLabel: { label: Schema.String },
  PickedIcon: { icon: Schema.NullOr(Schema.String) },
  ChangedBinding: { slot: Slot, binding: Schema.NullOr(Binding) },
  ClickedClear: {},
  ClickedOpenFolder: { page: Schema.String },
  ToggledAdvanced: { open: Schema.Boolean },
  ChangedPresetConfig: { config: Schema.Json },
  ChangedStripConfig: { config: Schema.Json },
  ClickedRemoveStrip: {},
});

type Surface = Tile & Dial;

/** The page a folder key opens, if it is one. */
const folderTarget = (tile: Tile | undefined) => {
  const page = tile?.tap?.action === openPage ? get(tile.tap.input, ['page']) : undefined;
  return typeof page === 'string' ? page : undefined;
};

const pageChoices = (profile: Profile) => ({
  page: profile.pages.map((page) => ({ value: page.id, label: page.name })),
});

/**
 * Edits the selected key or dial of the draft: its label and icon, an
 * action for each gesture with its generated form, and what it shows.
 */
export const Inspector = Html.component({
  name: 'Inspector',
  props: Schema.Struct({ layout: Layout }),
  model: Schema.Struct({ advanced: Schema.Boolean }),
  message: InspectorMessage,
  reads: { draft: DeckDraft },
}).make({
  init: () => ({ advanced: false }),
  update: ($, message) => {
    const { draft, page, selection } = $.reads.draft;
    if (message._tag === 'ToggledAdvanced') return $.evolve({ advanced: message.open });
    if (message._tag === 'ChangedStripConfig' || message._tag === 'ClickedRemoveStrip') {
      const strip = draft === null ? undefined : findPage(draft, page)?.strip;
      if (strip === undefined) return $.model;
      return $.send(
        DeckDraft,
        DeckDraftMessage.ChangedStrip({
          page,
          strip:
            message._tag === 'ClickedRemoveStrip' ? null : { id: strip.id, config: message.config },
        }),
      );
    }
    if (message._tag === 'ClickedOpenFolder')
      return $.send(DeckDraft, DeckDraftMessage.OpenedPage({ page: message.page }));
    const current = draft === null ? undefined : findPage(draft, page);
    if (current === undefined || selection === null) return $.model;
    const surface: Surface | undefined =
      selection._tag === 'Key'
        ? current.keys[String(selection.index)]
        : current.dials[String(selection.index)];
    const next = meaningful(
      ((): Surface | undefined => {
        switch (message._tag) {
          case 'UpdatedLabel':
            return assign(surface, 'label', message.label);
          case 'PickedIcon':
            return assign(surface, 'icon', message.icon ?? undefined);
          case 'ClickedClear':
            return undefined;
          case 'ChangedPresetConfig':
            return surface?.preset === undefined
              ? surface
              : assign(surface, 'preset', { id: surface.preset.id, config: message.config });
          case 'ChangedBinding':
            return message.slot === 'show'
              ? assign(
                  surface,
                  'show',
                  message.binding === null
                    ? undefined
                    : { operation: message.binding.action, input: message.binding.input },
                )
              : assign(surface, message.slot, message.binding ?? undefined);
        }
      })(),
    );
    return selection._tag === 'Key'
      ? $.send(
          DeckDraft,
          DeckDraftMessage.ReplacedKey({ page, index: selection.index, tile: next ?? null }),
        )
      : $.send(
          DeckDraft,
          DeckDraftMessage.ReplacedDial({ page, index: selection.index, dial: next ?? null }),
        );
  },
  view: (h, model) => {
    const { layout } = h.props;
    const { draft, page: pageId, selection } = h.reads.draft;
    const page = draft === null ? undefined : findPage(draft, pageId);
    if (draft === null || page === undefined || selection === null)
      // Nothing selected: one quiet line, no card.
      return h.p
        .class('inspector-hint')
        .children('Select a key or dial to configure it. In Use, right-click it.');
    const isKey = selection._tag === 'Key';
    const surface: Surface | undefined = isKey
      ? page.keys[String(selection.index)]
      : page.dials[String(selection.index)];
    const base = `${pageId}:${selection._tag}:${selection.index}`;
    const choices = pageChoices(draft);
    const section = (
      slot: Slot,
      title: string,
      hint: string,
      options: {
        omit?: ReadonlyArray<string>;
        run?: { label: string; extra: Record<string, number> } | null;
      } = {},
    ) => {
      const binding =
        slot === 'show'
          ? surface?.show && { action: surface.show.operation, input: surface.show.input }
          : surface?.[slot];
      return BindingSection(h, {
        key: `${base}:${slot}`,
        props: {
          title,
          hint,
          binding: binding ?? null,
          kind: slot === 'show' ? 'face' : 'action',
          omit: options.omit ?? [],
          choices,
          run: options.run === undefined ? { label: 'Run now', extra: {} } : options.run,
        },
        onEmit: {
          Changed: ({ binding: next }) => InspectorMessage.ChangedBinding({ slot, binding: next }),
        },
      });
    };
    const folder = isKey ? folderTarget(surface) : undefined;
    const size = isKey
      ? layout.key
      : {
          width: layout.lcd !== null ? Math.floor(layout.lcd.width / Math.max(1, layout.dials)) : 0,
          height: layout.lcd?.height ?? 0,
        };
    const labelId = h.id('label');
    return h.aside
      .class('inspector')
      .attr('aria-label', `Inspector, ${surfaceName(selection)}`)
      .children(
        h.header.class('inspector-header').children(
          h.div.class('inspector-preview').children(
            SurfacePreview(h, {
              key: base,
              props: {
                kind: isKey ? 'key' : 'dial',
                ...(surface === undefined ? {} : { surface }),
                width: size.width,
                height: size.height,
              },
            }),
          ),
          h.div.class('inspector-heading').children(
            h.h2.class('inspector-title').children(surfaceName(selection)),
            h.p.class('muted').children(`On ${page.name}`),
            surface !== undefined &&
              Button(h, 'ghost')
                .class('button-small')
                .on('click', InspectorMessage.ClickedClear())
                .children(Icon(h, 'eraser', 14), isKey ? 'Clear key' : 'Clear dial'),
          ),
        ),
        folder !== undefined &&
          findPage(draft, folder) !== undefined &&
          Button(h, 'secondary')
            .class('button-small', 'inspector-folder')
            .on('click', InspectorMessage.ClickedOpenFolder({ page: folder }))
            .children(
              Icon(h, 'folder-open', 14),
              `Edit the “${findPage(draft, folder)?.name}” page`,
            ),
        // A dial the page's strip app fills: the app's setup, and how to leave it.
        !isKey &&
          surface === undefined &&
          page.strip !== undefined && [
            PresetSetup(h, {
              key: `${pageId}:strip`,
              props: { preset: page.strip, dials: layout.dials },
              onEmit: { Changed: ({ config }) => InspectorMessage.ChangedStripConfig({ config }) },
            }),
            h.p
              .class('muted')
              .children(
                'This dial belongs to the strip app of this page. Set anything below to override it here.',
              ),
            Button(h, 'ghost')
              .class('button-small')
              .on('click', InspectorMessage.ClickedRemoveStrip())
              .children(Icon(h, 'x', 14), 'Remove the strip app'),
          ],
        surface?.preset !== undefined &&
          PresetSetup(h, {
            key: `${base}:preset`,
            props: { preset: surface.preset },
            onEmit: { Changed: ({ config }) => InspectorMessage.ChangedPresetConfig({ config }) },
          }),
        h.div.class('field').children(
          h.label
            .class('field-label')
            .attr('for', labelId)
            .children('Label', h.span.class('field-optional').children('optional')),
          h.input
            .class('input')
            .attrs({
              id: labelId,
              type: 'text',
              placeholder: 'Shown under the icon',
              maxlength: '24',
            })
            .value(surface?.label ?? '')
            .on('input', ({ value }) => InspectorMessage.UpdatedLabel({ label: value })),
        ),
        h.div.class('field').children(
          h.span.class('field-label').children('Icon'),
          IconPicker(h, {
            key: base,
            props: { value: surface?.icon ?? null, label: `${surfaceName(selection)} icon` },
            onEmit: { Picked: ({ icon }) => InspectorMessage.PickedIcon({ icon }) },
          }),
        ),
        isKey
          ? [
              section('tap', 'Tap', 'Runs when you press the key.'),
              section('hold', 'Hold', 'Runs after holding the key for half a second.'),
              section('double', 'Double press', 'Runs on two quick presses.'),
              section(
                'release',
                'Release',
                'Runs when the key comes back up, after any press. With Hold, a push-to-talk.',
              ),
            ]
          : [
              h.h3.class('inspector-group').children(Icon(h, 'circle-dot', 14), 'Knob'),
              section(
                'turn',
                'Turn',
                'Runs as you turn the knob; the engine adds how far as “delta”.',
                {
                  omit: ['delta'],
                  run: { label: 'Turn +1', extra: { delta: 1 } },
                },
              ),
              section(
                'pushTurn',
                'Turn while pressed',
                'Runs when you turn the knob held down, instead of Turn.',
                {
                  omit: ['delta'],
                  run: { label: 'Turn +1', extra: { delta: 1 } },
                },
              ),
              section(
                'press',
                'Press',
                'Runs when you press the knob, and when you tap its screen unless Screen › Tap is set.',
              ),
              section('hold', 'Hold', 'Runs after holding the knob down for half a second.'),
              section('double', 'Double press', 'Runs on two quick presses of the knob.'),
              section('release', 'Release', 'Runs when the knob comes back up, after any press.'),
              h.h3.class('inspector-group').children(Icon(h, 'pointer', 14), 'Screen'),
              section('touch', 'Tap', 'Runs when you tap the screen above the knob.'),
              section(
                'touchHold',
                'Long press',
                'Runs on a long press, or a right-click in the Studio.',
              ),
              section('touchDouble', 'Double tap', 'Runs on two quick taps.'),
              section('swipeLeft', 'Swipe left', 'Runs when you swipe left across the screen.'),
              section('swipeRight', 'Swipe right', 'Runs when you swipe right across the screen.'),
            ],
        h.details
          .class('advanced')
          .open(model.advanced)
          .on('toggle', ({ open }) => InspectorMessage.ToggledAdvanced({ open }))
          .children(
            h.summary.children('Display'),
            section(
              'show',
              'Shows',
              isKey
                ? 'What the key displays. Defaults to the tap action.'
                : 'What the screen displays. Defaults to the turn action.',
              { run: null },
            ),
          ),
      );
  },
});
