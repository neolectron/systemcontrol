import { Context, Effect, Layer, PubSub, Stream } from 'effect';
import { Renderer } from 'effect/ui';
import { Html } from 'effect/ui/html';

interface Element {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: Array<Node>;
  parent: Element | undefined;
  events:
    | { readonly handlers: Record<string, unknown>; readonly dispatch: Renderer.Dispatch }
    | undefined;
}
interface Text {
  text: string;
  parent: Element | undefined;
}
type Node = Element | Text;

const isElement = (node: Node): node is Element => 'tag' in node;

/** The attribute that marks an element as a drawable surface: `key:<index>` or `lcd:<x>:<width>`. */
export const surface = 'data-surface';

export interface Frame {
  readonly surface: string;
  readonly html: string;
}

const escape = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const serialize = (node: Node): string =>
  isElement(node)
    ? `<${node.tag}${Object.entries(node.attrs)
        .map(([name, value]) => ` ${name}="${escape(value)}"`)
        .join('')}>${node.children.map(serialize).join('')}</${node.tag}>`
    : escape(node.text);

const detach = (node: Node) => {
  const parent = node.parent;
  if (!parent) return;
  parent.children.splice(parent.children.indexOf(node), 1);
  node.parent = undefined;
};

/**
 * An effect/ui host without a screen of its own. It keeps the tree in memory
 * and, after every flush, publishes the HTML of each surface that changed, so
 * a painter can rasterise just those keys. Hardware input is fired at a
 * surface element like a click in a browser: the innermost handler wins.
 */
export class DeckHost extends Context.Service<
  DeckHost,
  {
    readonly root: unknown;
    /** Surfaces whose HTML changed, after each flush. */
    readonly frames: Stream.Stream<Frame>;
    /** Every surface's current HTML, for a full redraw after a replug. */
    readonly current: Effect.Effect<ReadonlyArray<Frame>>;
    /** The surfaces drawn now, such as `key:3`, `dial:1` or `panel:0:4`. */
    readonly names: () => ReadonlyArray<string>;
    /** Fires `event` at a surface; false when nothing handles it. */
    readonly fire: (surface: string, event: string, payload?: unknown) => boolean;
  }
>()('@systemcontrol/streamdeck/DeckHost') {
  static readonly layer = Layer.unwrap(
    Effect.gen(function* () {
      const changes = yield* PubSub.unbounded<Frame>();
      const root: Element = {
        tag: 'deck',
        attrs: {},
        children: [],
        parent: undefined,
        events: undefined,
      };
      const drawn = new Map<string, string>();
      const surfaces = (node: Node, found: Array<Element> = []): Array<Element> => {
        if (isElement(node)) {
          if (node.attrs[surface] !== undefined) found.push(node);
          else for (const child of node.children) surfaces(child, found);
        }
        return found;
      };
      const commit = () => {
        const present = new Set<string>();
        for (const element of surfaces(root)) {
          const name = element.attrs[surface] as string;
          const html = serialize(element);
          present.add(name);
          if (drawn.get(name) === html) continue;
          drawn.set(name, html);
          PubSub.publishUnsafe(changes, { surface: name, html });
        }
        for (const name of drawn.keys()) if (!present.has(name)) drawn.delete(name);
      };
      const host: Renderer.Host<Node> = {
        createElement: (tag) => ({
          tag,
          attrs: {},
          children: [],
          parent: undefined,
          events: undefined,
        }),
        createText: (text) => ({ text, parent: undefined }),
        setText: (node, text) => {
          (node as Text).text = text;
        },
        setAttr: (node, name, value) => {
          const element = node as Element;
          if (value === undefined) delete element.attrs[name];
          else element.attrs[name] = value;
        },
        setProp: () => {},
        insertBefore: (parent, node, ref) => {
          const into = parent as Element;
          detach(node);
          const index = ref === undefined ? -1 : into.children.indexOf(ref);
          into.children.splice(index < 0 ? into.children.length : index, 0, node);
          node.parent = into;
        },
        remove: detach,
        parentOf: (node) => node.parent,
        nextOf: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1],
        setEvents: (node, handlers, dispatch) => {
          (node as Element).events = { handlers, dispatch };
        },
        elements: 'any',
        controlled: new Set(),
        runsMounts: false,
        commit,
      };
      const find = (name: string) =>
        surfaces(root).find((element) => element.attrs[surface] === name);
      const service: DeckHost['Service'] = {
        root,
        frames: Stream.fromPubSub(changes),
        current: Effect.sync(() => [...drawn].map(([name, html]) => ({ surface: name, html }))),
        names: () => [...drawn.keys()],
        fire: (name, event, payload = {}) => {
          for (let at: Element | undefined = find(name); at; at = at.parent) {
            const handler = at.events?.handlers[event];
            if (at.events && handler !== undefined)
              return at.events.dispatch(event, handler as never, payload);
          }
          return false;
        },
      };
      return Layer.mergeAll(
        Layer.succeed(DeckHost, service),
        Renderer.layer(host),
        // Server-side stand-ins for the browser operations `Html` components may request.
        Layer.succeed(Html.Host, {
          focus: () => {},
          blur: () => {},
          scrollIntoView: () => {},
          measure: () => ({
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
          }),
          select: () => {},
          requestSubmit: () => false,
          showPicker: () => false,
        }),
      );
    }),
  );
}
