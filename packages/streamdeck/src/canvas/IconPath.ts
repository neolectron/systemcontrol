import { icons, type IconNode } from 'lucide';

const pascal = (name: string) =>
  name.replace(/(^|-)([a-z0-9])/g, (_, __: string, letter: string) => letter.toUpperCase());

const n = (attrs: Readonly<Record<string, unknown>>, name: string) => Number(attrs[name] ?? 0);

/** One lucide shape as SVG path data. */
const shape = ([tag, attrs]: IconNode[number]): string => {
  switch (tag) {
    case 'path':
      return String(attrs['d'] ?? '');
    case 'line':
      return `M${n(attrs, 'x1')} ${n(attrs, 'y1')}L${n(attrs, 'x2')} ${n(attrs, 'y2')}`;
    case 'polyline':
    case 'polygon': {
      const points = String(attrs['points'] ?? '')
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      const pairs = Array.from(
        { length: Math.floor(points.length / 2) },
        (_, i) => `${points[2 * i]} ${points[2 * i + 1]}`,
      );
      return `M${pairs.join('L')}${tag === 'polygon' ? 'Z' : ''}`;
    }
    case 'circle':
    case 'ellipse': {
      const cx = n(attrs, 'cx');
      const cy = n(attrs, 'cy');
      const rx = tag === 'circle' ? n(attrs, 'r') : n(attrs, 'rx');
      const ry = tag === 'circle' ? n(attrs, 'r') : n(attrs, 'ry');
      return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
    }
    case 'rect': {
      const x = n(attrs, 'x');
      const y = n(attrs, 'y');
      const w = n(attrs, 'width');
      const h = n(attrs, 'height');
      const r = Math.min(n(attrs, 'rx') || n(attrs, 'ry'), w / 2, h / 2);
      if (r === 0) return `M${x} ${y}h${w}v${h}h${-w}Z`;
      return (
        `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}` +
        `a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}` +
        `v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}Z`
      );
    }
    default:
      return '';
  }
};

const cache = new Map<string, string>();

/**
 * A lucide icon as one SVG path (its shapes joined), for a canvas `path`
 * element on a 24 × 24 view box. Unknown names draw a neutral dot, as on
 * the HTML deck.
 */
export const iconPath = (name: string): string => {
  const found = cache.get(name);
  if (found !== undefined) return found;
  const set: Readonly<Record<string, IconNode>> = icons;
  const nodes = set[pascal(name)] ?? icons.CircleDot;
  const d = nodes.map(shape).join(' ');
  cache.set(name, d);
  return d;
};

export const iconViewBox = [0, 0, 24, 24] as const;
