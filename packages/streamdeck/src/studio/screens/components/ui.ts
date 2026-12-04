import type { Operation } from '@systemcontrol/core/registry/Registry.ts';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { icon } from '../../../surfaces/Icon.ts';

/**
 * The Studio's small stateless pieces. Styles live in `style.css`; these
 * only pick the classes, so every screen draws a button or a badge alike.
 */

export type Tone = 'neutral' | 'accent' | 'positive' | 'warning' | 'danger';

/** A lucide icon at text size, hidden from assistive technology. */
export const Icon = <M>(h: Html.H<M>, name: string, size = 16) => icon(h, name, size);

/** `primary` for the one main action of a region, `ghost` for quiet ones, `danger` for destructive ones. */
export const Button = <M>(
  h: Html.H<M>,
  variant: 'primary' | 'secondary' | 'ghost' | 'danger' = 'secondary',
) => h.button.attr('type', 'button').class('button', `button-${variant}`);

/** An icon-only button; `label` is its accessible name and tooltip. */
export const IconButton = <M>(h: Html.H<M>, name: string, label: string) =>
  h.button
    .attrs({ type: 'button', 'aria-label': label, title: label })
    .class('icon-button')
    .children(Icon(h, name));

export const Badge = <M>(h: Html.H<M>, tone: Tone, text: string) =>
  h.span.class('badge', `badge-${tone}`).children(text);

/** The "Asks first" badge of an action that changes something hard to undo. */
export const DangerBadge = <M>(h: Html.H<M>, operation: Pick<Operation, 'danger'>) =>
  operation.danger === 'confirm' && Badge(h, 'warning', 'Asks first');

/** A titled region of a screen. */
export const Panel = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: { readonly title: string; readonly actions?: View.Children<M>; readonly children: C },
) =>
  h.section
    .class('panel')
    .children(
      h.header
        .class('panel-header')
        .children(h.h2.class('panel-title').children(options.title), options.actions ?? null),
      options.children,
    );

/** What a screen shows when there is nothing to list yet. */
export const EmptyState = <M>(
  h: Html.H<M>,
  options: { readonly icon: string; readonly title: string; readonly text: string },
) =>
  h.div
    .class('empty-state')
    .children(
      Icon(h, options.icon, 28),
      h.p.class('empty-title').children(options.title),
      options.text !== '' && h.p.class('muted').children(options.text),
    );

/** A one-line notice in a region: `role=status`, or `alert` for a problem. */
export const Notice = <M>(h: Html.H<M>, tone: Tone, text: string) =>
  h.p
    .attr('role', tone === 'danger' ? 'alert' : 'status')
    .class('notice', `notice-${tone}`)
    .children(
      Icon(
        h,
        tone === 'danger' ? 'circle-alert' : tone === 'warning' ? 'triangle-alert' : 'info',
        14,
      ),
      text,
    );

/** An operation's icon, or its plugin's, or a neutral dot. */
export const operationIcon = (operation: Pick<Operation, 'icon' | 'kind'>) =>
  operation.icon ?? (operation.kind === 'source' ? 'activity' : 'zap');
