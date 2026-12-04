import type { Html } from 'effect/ui/html';
import { AlertDialog } from 'effect/ui/kit';

/**
 * Asks before something hard to undo. The caller owns `open`; Cancel,
 * Escape and the backdrop send `onClose`, the confirm button `onConfirm`.
 * Focus starts on Cancel, the safe answer.
 */
export const ConfirmDialog = <M>(
  h: Html.H<M>,
  options: {
    readonly open: boolean;
    readonly title: string;
    readonly description: string;
    readonly confirm: string;
    readonly onConfirm: M;
    readonly onClose: M;
  },
) =>
  AlertDialog(h, {
    props: { open: options.open },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => options.onClose,
      Settled: () => undefined,
    },
    view: (dialog) =>
      h.div
        .class('dialog-host')
        .children(
          dialog
            .portal(h.div)
            ?.children(
              dialog.backdrop(h.div.class('dialog-backdrop')),
              dialog
                .viewport(h.div.class('dialog-viewport'))
                .children(
                  dialog
                    .popup(h.div.class('dialog'))
                    .children(
                      dialog.title(h.h2.class('dialog-title')).children(options.title),
                      dialog
                        .description(h.p.class('dialog-description'))
                        .children(options.description),
                      h.div
                        .class('dialog-actions')
                        .children(
                          dialog
                            .initialFocus(
                              dialog.close(h.button.class('button', 'button-secondary')),
                            )
                            .children('Cancel'),
                          h.button
                            .attr('type', 'button')
                            .class('button', 'button-danger')
                            .on('click', options.onConfirm)
                            .children(options.confirm),
                        ),
                    ),
                ),
            ),
        ),
  });
