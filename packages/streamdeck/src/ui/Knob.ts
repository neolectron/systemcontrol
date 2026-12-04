import type { Html } from 'effect/ui/html';

/**
 * A dial's knob seen from the front: a knurled rim with 24 dents, a cap and
 * a mark that turns 15° per step. Shared by the live deck and the editor.
 */
export const knobView = <M>(
  h: Html.H<M>,
  options: {
    readonly size: number;
    readonly rotation: number;
    readonly down: boolean;
    readonly id: string;
  },
) => {
  const { size, rotation, down, id } = options;
  const stop = (offset: string, color: string) =>
    h.el('stop').attrs({ offset, 'stop-color': color });
  return h.svg
    .attrs({
      width: String(size),
      height: String(size),
      viewBox: '0 0 64 64',
      'aria-hidden': 'true',
    })
    .style({
      display: 'block',
      filter: 'drop-shadow(0 4px 3px rgba(0,0,0,0.75))',
      transform: `scale(${down ? 0.95 : 1})`,
      transition: 'transform 80ms ease-out',
    })
    .children(
      h.el('defs').children(
        h
          .el('radialGradient')
          .attrs({ id: `${id}-cap`, cx: '35%', cy: '25%', r: '80%' })
          .children(
            stop('0', down ? '#2c2e30' : '#393b3c'),
            stop('0.65', '#242628'),
            stop('1', '#151719'),
          ),
        h
          .el('linearGradient')
          .attrs({ id: `${id}-rim`, x1: '0', y1: '0', x2: '0.8', y2: '1' })
          .children(stop('0', '#55585a'), stop('0.3', '#242628'), stop('1', '#0d0f11')),
      ),
      h
        .el('g')
        .attrs({ transform: `rotate(${rotation * 15} 32 32)` })
        .children(
          h.el('circle').attrs({
            cx: '32',
            cy: '32',
            r: '27',
            fill: `url(#${id}-rim)`,
            stroke: '#45484a',
            'stroke-width': '1',
          }),
          ...Array.from({ length: 24 }, (_, i) =>
            h.el('path').attrs({
              d: 'M32 5v4',
              stroke: '#777b7d',
              'stroke-width': '1',
              transform: `rotate(${i * 15} 32 32)`,
            }),
          ),
          h.el('circle').attrs({
            cx: '32',
            cy: '32',
            r: '21',
            fill: `url(#${id}-cap)`,
            stroke: '#0a0b0c',
          }),
          h.el('path').attrs({
            d: 'M32 14v8',
            stroke: '#d8d9df',
            'stroke-width': '2',
            'stroke-linecap': 'round',
          }),
        ),
    );
};
