import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { cx } from '../../lib/cx';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  variant?: 'modal' | 'sheet';
  className?: string;
}

/** Native <dialog> gives us focus trapping, Escape handling and top-layer stacking. */
export function Dialog({ open, onClose, title, description, children, footer, variant = 'modal', className }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    // Whatever had focus when the dialog opened gets it back when it closes, including when the dialog
    // is unmounted while still open (the browser doesn't restore focus in that case).
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className={cx(
        'bg-surface p-0 text-ink shadow-pop',
        variant === 'modal'
          ? 'm-auto max-h-[calc(100dvh-2rem)] w-[min(100%-2rem,32rem)] overflow-hidden rounded-3xl open:animate-dialog-in'
          : 'my-0 mr-0 ml-auto h-dvh max-h-none w-[min(100%,28rem)] overflow-hidden rounded-none sm:rounded-l-3xl open:animate-sheet-in',
        className,
      )}
    >
      {open && (
        <div className={cx('flex flex-col bg-surface', variant === 'sheet' ? 'h-full' : 'max-h-[calc(100dvh-2rem)]')}>
          <header className="flex shrink-0 items-start gap-4 px-6 pt-6 pb-4">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-[22px]">
                {title}
              </h2>
              {description && (
                <p id={descId} className="mt-1.5 text-sm text-ink-2">
                  {description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="-mr-2 -mt-1 grid size-9 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-ink/[0.06] hover:text-ink"
              aria-label="Close"
            >
              <X className="size-[18px]" />
            </button>
          </header>
          <div className="flex-1 overflow-y-auto px-6 pb-6">{children}</div>
          {footer && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line bg-paper/90 px-6 py-4">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
