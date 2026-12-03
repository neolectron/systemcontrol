import type { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import type { ToastData, ToastProvider } from 'effect/ui/kit';

export type ToastParts = Component.Headless.Parts<typeof ToastProvider>;

export type ToastType = 'success' | 'error' | 'info';

/** A `RequestedAdd` for the `ToastProvider`; the same `id` replaces an earlier toast. */
export const toast = (
  id: string,
  title: string,
  type: ToastType,
  description?: string,
): { readonly _tag: 'RequestedAdd'; readonly toast: ToastData } => ({
  _tag: 'RequestedAdd',
  toast: {
    id,
    title,
    type,
    ...(description === undefined ? {} : { description }),
    ...(type === 'error' ? { priority: 'high' as const, timeout: 8000 } : {}),
  },
});

/** The stack of toasts in the bottom right corner. */
export const ToastStack = <M>(h: Html.H<M>, toasts: ToastParts) =>
  toasts.viewport(h.div.class('toasts')).children(
    toasts.toasts.map((item) =>
      toasts.root({ element: h.div.class('toast'), toast: item }).children(
        toasts
          .content({ element: h.div.class('toast-content'), toast: item })
          .children(
            toasts
              .title({ element: h.strong.class('toast-title'), toast: item })
              .children(item.title),
            item.description !== undefined &&
              toasts
                .description({ element: h.p.class('toast-description'), toast: item })
                .children(item.description),
          ),
        toasts
          .close({
            element: h.button.class('icon-button').attr('aria-label', 'Dismiss'),
            toast: item,
          })
          .children('×'),
      ),
    ),
  );
