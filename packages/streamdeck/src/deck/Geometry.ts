import type { Layout } from '../device/Device.ts';
import { vars } from '../ui/FaceView.ts';

/**
 * Where things sit on the device, in its own pixels (a key is 112 on the
 * + XL). Shared by the live deck and the editor so both look like the
 * hardware: the key grid spans the screen's bezel, the screen is inset in
 * it, and each knob sits under the middle of its screen segment.
 */
export interface Geometry {
  /** Between keys, both ways. */
  readonly keyGap: number;
  /** The black glass around the touch screen. */
  readonly bezel: number;
  /** From the key grid to the screen's bezel. */
  readonly screenGap: number;
  readonly segment: number;
  /** From the screen's bezel to the knob tray. */
  readonly trayGap: number;
  readonly tray: number;
  readonly knob: number;
  /** The casing around everything. */
  readonly frame: number;
  readonly width: number;
  readonly height: number;
}

const bezel = 16;
/** Decks without a screen keep the same spacing ratio as the + XL. */
const gapRatio = 0.25;

export const geometry = (layout: Layout): Geometry => {
  const keys = layout.columns * layout.key.width;
  const keyGap =
    layout.lcd !== null && layout.columns > 1
      ? Math.max(8, (layout.lcd.width + 2 * bezel - keys) / (layout.columns - 1))
      : Math.round(layout.key.width * gapRatio);
  const grid = keys + (layout.columns - 1) * keyGap;
  const frame = Math.round(layout.key.width * 0.36);
  const screenGap = Math.round(layout.key.width * 0.4);
  const trayGap = Math.round(layout.key.width * 0.3);
  const tray = Math.round(layout.key.width * 1.3);
  const rows = layout.rows * layout.key.height + (layout.rows - 1) * keyGap;
  const dials =
    layout.lcd !== null && layout.dials > 0
      ? screenGap + layout.lcd.height + 2 * bezel + trayGap + tray
      : 0;
  return {
    keyGap,
    bezel,
    screenGap,
    segment:
      layout.lcd !== null && layout.dials > 0 ? Math.floor(layout.lcd.width / layout.dials) : 0,
    trayGap,
    tray,
    knob: Math.round(layout.key.width * 0.8),
    frame,
    width: Math.max(grid, (layout.lcd?.width ?? 0) + 2 * bezel) + 2 * frame,
    height: rows + dials + 2 * frame,
  };
};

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
