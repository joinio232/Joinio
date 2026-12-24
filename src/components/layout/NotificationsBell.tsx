import { useMutation } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge } from '../ui/Badge';
import { api, errorMessage, type NotificationView } from '../../lib/backend';
import { cx } from '../../lib/cx';
import { relativeTime } from '../../lib/format';
import { NOTIFICATION_CATEGORY_LABELS } from '../../lib/labels';
import { useMyNotifications, useRefreshAll } from '../../lib/queries';
import { useToast } from '../ui/Toast';

export function NotificationsBell() {
  const navigate = useNavigate();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const notificationsQuery = useMyNotifications();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const items = notificationsQuery.data ?? [];
  const unreadCount = items.filter((n) => !n.readAt).length;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const markRead = useMutation({
    mutationFn: (notificationId: string) => api.markNotificationRead(notificationId),
    onSuccess: () => refreshAll(),
    onError: (err) => toast.error(errorMessage(err)),
  });

  const markAllRead = useMutation({
    mutationFn: () => api.markAllNotificationsRead(),
    onSuccess: () => refreshAll(),
    onError: (err) => toast.error(errorMessage(err)),
  });

  const handleOpenItem = (item: NotificationView) => {
    if (!item.readAt) markRead.mutate(item.id);
    setOpen(false);
    if (item.actionPath) navigate(item.actionPath);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="press relative flex size-10 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-ink/[0.06] hover:text-ink"
      >
        <Bell className="size-[18px]" aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            data-testid="unread-notifications-badge"
            className="absolute top-1 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-ember px-1 text-[10px] font-bold text-white"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="In-app notifications"
          className="absolute right-0 z-50 mt-2 w-[min(calc(100vw-2rem),23rem)] overflow-hidden rounded-2xl border border-line bg-surface shadow-pop"
        >
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-ink">Notifications</p>
              <p className="text-xs text-ink-3">
                {unreadCount > 0 ? `${unreadCount} unread update${unreadCount === 1 ? '' : 's'}` : 'All caught up'}
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => markAllRead.mutate()}
                disabled={markAllRead.isPending}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-ink-2 transition-colors hover:bg-paper hover:text-ink"
              >
                <CheckCheck className="size-3.5" aria-hidden="true" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-line">
            {items.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-sm text-ink-2">No notifications yet.</p>
                <p className="mt-1 text-xs text-ink-3">
                  Booking confirmations, manual payment updates, schedule changes and pass adjustments appear here.
                </p>
              </div>
            ) : (
              items.slice(0, 20).map((item) => (
                <div
                  key={item.id}
                  className={cx(
                    'flex flex-col gap-1.5 px-4 py-3 transition-colors',
                    !item.readAt ? 'bg-paper/75' : 'bg-surface',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={!item.readAt ? 'info' : 'neutral'}>
                      {NOTIFICATION_CATEGORY_LABELS[item.category]}
                    </Badge>
                    <span className="text-[11px] text-ink-3">{relativeTime(item.createdAt)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenItem(item)}
                    className="text-left focus:outline-none"
                  >
                    <p className={cx('text-sm hover:underline', !item.readAt ? 'font-semibold text-ink' : 'font-medium text-ink-2')}>
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-3">{item.body}</p>
                  </button>
                  {!item.readAt && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => markRead.mutate(item.id)}
                        className="text-[11px] font-medium text-ink-3 hover:text-ink"
                      >
                        Mark read
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
