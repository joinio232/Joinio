import { AlertCircle, Check, Info } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { cx } from '../../lib/cx';

type Tone = 'success' | 'error' | 'info';
interface ToastItem { id: number; tone: Tone; message: string; leaving: boolean }
interface ToastApi { success: (m: string) => void; error: (m: string) => void; info: (m: string) => void }

const ToastContext = createContext<ToastApi | null>(null);
let counter = 0;
const TOAST_MS = 4800;

const icons: Record<Tone, ReactNode> = {
  success: <Check className="size-4 text-[#7ee2a8]" strokeWidth={2.5} />,
  error: <AlertCircle className="size-4 text-[#ff9d87]" />,
  info: <Info className="size-4 text-paper/70" />,
};

const timerColour: Record<Tone, string> = { success: 'bg-[#7ee2a8]', error: 'bg-[#ff9d87]', info: 'bg-paper/60' };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const push = useCallback((tone: Tone, message: string) => {
    const id = ++counter;
    setToasts((current) => [...current.slice(-2), { id, tone, message, leaving: false }]);
  }, []);

  const leave = useCallback((id: number) => setToasts((current) => current.map((t) => (t.id === id ? { ...t, leaving: true } : t))), []);
  const remove = useCallback((id: number) => setToasts((current) => current.filter((t) => t.id !== id)), []);

  const api = useMemo<ToastApi>(
    () => ({ success: (m) => push('success', m), error: (m) => push('error', m), info: (m) => push('info', m) }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex flex-col items-center gap-2 px-4">
        {toasts.map((t) => (
          // The timer bar is the clock: the toast leaves when its animation ends, so pausing the bar
          // (hover, or press-and-hold on touch) keeps the message up for as long as someone needs to read it.
          <div
            key={t.id}
            onAnimationEnd={(e) => {
              if (e.animationName === 'toast-timer') leave(t.id);
              if (e.animationName === 'toast-out') remove(t.id);
            }}
            className={cx(
              'group pointer-events-auto relative flex max-w-md items-center gap-2.5 overflow-hidden rounded-full bg-ink py-2.5 pr-5 pl-4 text-sm text-paper shadow-pop',
              t.leaving ? 'animate-[toast-out_0.22s_ease-in_both]' : 'animate-[toast-in_0.42s_var(--ease-spring)_both]',
            )}
          >
            <span aria-hidden="true">{icons[t.tone]}</span>
            {t.message}
            <span
              aria-hidden="true"
              style={{ '--toast-ms': `${TOAST_MS}ms`, animationDuration: `${TOAST_MS}ms` } as CSSProperties}
              className={cx(
                'toast-timer absolute inset-x-5 bottom-0 h-[2px] origin-left rounded-full opacity-70',
                'animate-[toast-timer_linear_both] group-hover:[animation-play-state:paused] group-active:[animation-play-state:paused]',
                timerColour[t.tone],
              )}
            />
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
