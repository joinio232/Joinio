import { Expand, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../../lib/cx';

/**
 * Full-width 16:10 hero cover container for public Event, Class and External pages.
 * Keeps landscape photography unclipped inline and lets users click to inspect the full uncropped photo.
 */
export function CoverMedia({
  src,
  fallback,
  badges,
  alt = '',
  bgClass = 'bg-paper-2',
}: {
  src: string | null;
  fallback: ReactNode;
  badges?: ReactNode;
  alt?: string;
  bgClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const dlgRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg || !open) return;
    if (!dlg.open) dlg.showModal();
    return () => {
      if (dlg.open) dlg.close();
    };
  }, [open]);

  return (
    <>
      <div className={cx('group relative aspect-[16/10] w-full overflow-hidden', bgClass)}>
        {src ? (
          <>
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="View full size photo"
              className="block size-full cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ember"
            >
              <img
                src={src}
                alt={alt}
                className="size-full object-cover object-center transition-transform duration-700 ease-out group-hover:scale-[1.02]"
              />
            </button>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-ink/35 via-ink/10 to-transparent"
            />
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="Expand photo"
              className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-full bg-ink/70 px-3 py-1.5 text-xs font-medium text-paper backdrop-blur-xs transition-colors hover:bg-ink"
            >
              <Expand className="size-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Full photo</span>
            </button>
          </>
        ) : (
          fallback
        )}
        {badges && <div className="pointer-events-none absolute top-4 left-4 flex flex-wrap gap-2">{badges}</div>}
      </div>

      {src && (
        <dialog
          ref={dlgRef}
          onCancel={(e) => {
            e.preventDefault();
            setOpen(false);
          }}
          onClick={(e) => {
            if (e.target === dlgRef.current) setOpen(false);
          }}
          className="m-auto max-h-[92dvh] max-w-[min(94vw,72rem)] overflow-visible bg-transparent p-0 backdrop:bg-ink/80 backdrop:backdrop-blur-xs"
        >
          {open && (
            <div className="relative animate-dialog-in">
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close full photo"
                className="absolute -top-3 -right-3 z-10 grid size-9 place-items-center rounded-full border border-line bg-surface text-ink shadow-pop transition-colors hover:bg-paper"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
              <img
                src={src}
                alt={alt}
                className="max-h-[88dvh] w-auto max-w-[min(92vw,70rem)] rounded-2xl bg-surface object-contain shadow-pop"
              />
            </div>
          )}
        </dialog>
      )}
    </>
  );
}
