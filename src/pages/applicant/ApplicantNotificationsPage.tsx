import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Bell, CheckCheck } from 'lucide-react';
import type { Notification } from '../../data/types';
import {
  Breadcrumb,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../components';
import { authService } from '../../services/authService';
import { notificationService } from '../../services/notificationService';

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function resolveNotificationTarget(notification: Notification): string | null {
  if (notification.link) return notification.link;
  if (
    notification.type === 'seat_plan_published' ||
    notification.type === 'admit_card_issued' ||
    notification.title === 'Your exam seat is published' ||
    notification.title === 'Admit card is ready'
  ) {
    return notification.applicationId
      ? `/applicant/admit-card?applicationId=${encodeURIComponent(notification.applicationId)}`
      : '/applicant/admit-card';
  }
  return null;
}

export function ApplicantNotificationsPage() {
  const mountedRef = useRef(true);
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [markingAll, setMarkingAll] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const currentUser = await authService.getCurrentUser();
      if (!mountedRef.current) return;
      if (!currentUser) {
        setError('Unable to load your user session.');
        setLoading(false);
        return;
      }

      setUserId(currentUser.id);
      const list = await notificationService.getNotificationsByUser(currentUser.id);
      if (!mountedRef.current) return;
      setNotifications(list);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load notifications.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
    const handleUpdated = () => {
      void loadNotifications();
    };
    window.addEventListener('aams-notifications-updated', handleUpdated);
    return () => {
      window.removeEventListener('aams-notifications-updated', handleUpdated);
    };
  }, [loadNotifications]);

  const handleOpenNotification = async (notification: Notification) => {
    if (!notification.isRead) {
      await notificationService.markAsRead(notification.id);
      if (mountedRef.current) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === notification.id ? { ...n, isRead: true } : n))
        );
      }
    }

    const target = resolveNotificationTarget(notification);
    if (target) {
      navigate(target);
    }
  };

  const handleMarkAllRead = async () => {
    if (!userId) return;
    setMarkingAll(true);
    try {
      await notificationService.markAllAsRead(userId);
      if (mountedRef.current) {
        setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      }
    } finally {
      if (mountedRef.current) setMarkingAll(false);
    }
  };

  if (loading) {
    return <LoadingState rows={5} label="Loading notifications..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadNotifications()} />;
  }

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="mx-auto max-w-[1040px] space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'Notifications' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Notifications
          </h1>
          <p className="text-sm text-cou-text-muted tabular-nums">
            {unreadCount > 0
              ? `${unreadCount} unread notification(s). Click a notification to view details or open your Admit Card.`
              : 'All notifications read. Updates on seat plan publication, admit cards, and payments appear here.'}
          </p>
        </div>

        {unreadCount > 0 && (
          <Button
            type="button"
            variant="secondary"
            loading={markingAll}
            onClick={() => void handleMarkAllRead()}
          >
            <CheckCheck className="h-4 w-4" aria-hidden="true" />
            <span>Mark All as Read</span>
          </Button>
        )}
      </header>

      <Card banner="Account Notification Feed">
        {notifications.length === 0 ? (
          <EmptyState
            title="No notifications yet"
            description="Notifications for seat plan publication, admit cards, document checks, and fee payments will appear here."
          />
        ) : (
          <ul className="divide-y divide-cou-border">
            {notifications.map((item) => {
              const target = resolveNotificationTarget(item);
              return (
                <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => void handleOpenNotification(item)}
                    className={`flex w-full items-start justify-between gap-4 rounded-[4px] border p-3.5 text-left transition-colors cursor-pointer ${
                      item.isRead
                        ? 'border-cou-border bg-white hover:bg-cou-bg-page'
                        : 'border-cou-blue/30 bg-cou-blue-light/45 hover:bg-cou-blue-light/65'
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                          item.isRead
                            ? 'bg-cou-bg-page text-cou-text-muted'
                            : 'bg-cou-blue text-white'
                        }`}
                      >
                        <Bell className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-cou-text-main">
                            {item.title}
                          </p>
                          {!item.isRead && (
                            <span className="inline-flex items-center rounded-[4px] bg-cou-blue px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                              Unread
                            </span>
                          )}
                        </div>
                        <p className="text-xs leading-relaxed text-cou-text-muted">
                          {item.message}
                        </p>
                        <p className="text-[11px] text-cou-text-muted tabular-nums">
                          {formatDateTime(item.createdAt)}
                        </p>
                      </div>
                    </div>

                    {target && (
                      <span className="inline-flex shrink-0 items-center gap-1 self-center rounded-[4px] border border-cou-blue/40 bg-white px-2.5 py-1.5 text-xs font-semibold text-cou-blue whitespace-nowrap">
                        <span>Open Admit Card</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
