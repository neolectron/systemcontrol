import type { Layout } from '../device/Device.ts';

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

/** The casing of the device: dark, slightly lit from above. */
export const casing = {
  background: 'linear-gradient(175deg, #1b1c20 0%, #0e0f11 30%, #17181b 65%, #222428 100%)',
  boxShadow:
    'inset 0 2px 2px rgba(255,255,255,0.13), inset -2px 0 2px #000, 0 20px 50px rgba(0,0,0,0.55)',
  borderRadius: '28px',
};
export const bezelStyle = {
  background: '#050607',
  borderRadius: '6px',
  boxShadow: 'inset 0 1px 3px #000, 0 1px 1px rgba(255,255,255,0.09)',
};
export const trayStyle = {
  background: 'linear-gradient(#070809, #0c0d0e 70%, #202224)',
  borderRadius: '36px',
  boxShadow: 'inset 0 3px 8px #000, 0 1px 1px rgba(255,255,255,0.07)',
};
