import type { Layout } from '../device/Device.ts';
import { vars } from './FaceView.ts';

/**
 * Where things sit on the device, in its own pixels (a key is 112 on the
 * + XL). Shared by the live deck and the editor so both look like the
 * hardware: the key grid spans the screen's bezel, the screen is inset in
 * it, and each knob sits under the middle of its screen segment.
 */
const bezel = 16;
/** Decks without a screen keep the same spacing ratio as the + XL. */
const gapRatio = 0.25;

/**
 * `head` is the casing's top, where the Studio puts the deck's bar; it may be
 * taller than the default so the bar stays readable on a small deck.
 */
export const geometry = (layout: Layout, options: { readonly head?: number } = {}) => {
  const keys = layout.columns * layout.key.width;
  const keyGap =
    layout.lcd !== null && layout.columns > 1
      ? Math.max(8, (layout.lcd.width + 2 * bezel - keys) / (layout.columns - 1))
      : Math.round(layout.key.width * gapRatio);
  const grid = keys + (layout.columns - 1) * keyGap;
  const frame = Math.round(layout.key.width * 0.36);
  /** The casing's top, above the keys, where the logo sits. */
  const head = options.head ?? Math.round(layout.key.width * 0.28);
  const screenGap = Math.round(layout.key.width * 0.4);
  const trayGap = Math.round(layout.key.width * 0.3);
  const tray = Math.round(layout.key.width * 1.3);
  const rows = layout.rows * layout.key.height + (layout.rows - 1) * keyGap;
  const dials =
    layout.lcd !== null && layout.dials > 0
      ? screenGap + layout.lcd.height + 2 * bezel + trayGap + tray
      : 0;
  return {
    /** Between keys, both ways. */
    keyGap,
    /** The black glass around the touch screen. */
    bezel,
    /** From the key grid to the screen's bezel. */
    screenGap,
    segment:
      layout.lcd !== null && layout.dials > 0 ? Math.floor(layout.lcd.width / layout.dials) : 0,
    /** From the screen's bezel to the knob tray. */
    trayGap,
    tray,
    knob: Math.round(layout.key.width * 0.8),
    /** The casing around everything. */
    frame,
    head,
    width: Math.max(grid, (layout.lcd?.width ?? 0) + 2 * bezel) + 2 * frame,
    height: rows + dials + 2 * frame + head,
  };
};
export type Geometry = ReturnType<typeof geometry>;

/** The deck's layout numbers as custom properties, for deck.css's casing rules. */
export const deckVars = (layout: Layout) => {
  const g = geometry(layout);
  return vars({
    width: g.width,
    frame: g.frame,
    columns: String(layout.columns),
    'key-w': layout.key.width,
    'key-h': layout.key.height,
    'key-gap': g.keyGap,
    dials: String(layout.dials),
    segment: g.segment,
    bezel: g.bezel,
    'lcd-h': layout.lcd?.height ?? 0,
    'tray-gap': g.trayGap,
    tray: g.tray,
    'screen-gap': g.screenGap,
  });
};
