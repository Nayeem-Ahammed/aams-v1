import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Award,
  Bell,
  ChevronDown,
  ClipboardCheck,
  CreditCard,
  FileCheck2,
  FileText,
  IdCard,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MapPin,
  Menu,
  UserCircle,
  X,
} from 'lucide-react';
import type { Notification, User } from '../data/types';
import { applicantProfileService } from '../services/applicantProfileService';
import { applicationService } from '../services/applicationService';
import { authService } from '../services/authService';
import { cycleService } from '../services/cycleService';
import { documentService } from '../services/documentService';
import { notificationService } from '../services/notificationService';
import { HeaderBrand } from '../components/HeaderBrand';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { getBrandDestination } from './PublicLayout';

const APPLICANT_LINKS = [
  { to: '/applicant/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/applicant/eligibility', label: 'Eligibility', icon: ClipboardCheck },
  { to: '/applicant/application', label: 'Application', icon: FileText },
  { to: '/applicant/documents', label: 'Documents', icon: FileCheck2 },
  { to: '/applicant/payment', label: 'Payment', icon: CreditCard },
  { to: '/applicant/status', label: 'Application Status', icon: ListChecks },
  { to: '/applicant/admit-card', label: 'Admit Card', icon: IdCard },
  { to: '/applicant/seat-plan', label: 'Seat Plan', icon: MapPin },
  { to: '/applicant/result', label: 'Result', icon: Award },
  { to: '/applicant/notifications', label: 'Notifications', icon: Bell },
];

export function ApplicantLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const [cycleName, setCycleName] = useState('2026-2027');
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);

  useEffect(() => {
    setDrawerOpen(false);
    setNotifOpen(false);
    setUserMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let active = true;

    const loadHeaderUser = async () => {
      const [cycle, user] = await Promise.all([
        cycleService.getActiveCycle(),
        authService.getCurrentUser(),
      ]);
      if (!active) return;
      if (cycle) setCycleName(cycle.name);
      if (user) {
        setCurrentUser(user);
        const [list, applicant] = await Promise.all([
          notificationService.getNotificationsByUser(user.id),
          applicantProfileService.getApplicantByUserId(user.id).catch(() => null),
        ]);
        if (!active) return;
        setNotifications(list);

        if (applicant?.profilePhotoDataUrl) {
          setAvatarUrl(applicant.profilePhotoDataUrl);
          return;
        }

        if (applicant && cycle) {
          try {
            const apps = await applicationService.getApplicationsByApplicant(applicant.id, cycle.id);
            const app = apps.find((a) => a.status !== 'DRAFT') ?? apps[0] ?? null;
            if (app && app.status !== 'DRAFT') {
              const checklist = await documentService.getDocumentChecklist(app.id);
              const photoItem = checklist.find((item) => item.docType === 'PHOTO');
              if (active) {
                setAvatarUrl(photoItem?.document?.previewDataUrl ?? null);
              }
              return;
            }
          } catch {
            // Keep initials fallback if document photo preview is unavailable
          }
        }
        if (active) {
          setAvatarUrl(null);
        }
      }
    };

    void loadHeaderUser();

    const handleProfileUpdated = () => {
      void loadHeaderUser();
    };
    window.addEventListener('aams-profile-updated', handleProfileUpdated);
    window.addEventListener('aams-notifications-updated', handleProfileUpdated);

    return () => {
      active = false;
      window.removeEventListener('aams-profile-updated', handleProfileUpdated);
      window.removeEventListener('aams-notifications-updated', handleProfileUpdated);
    };
  }, [location.pathname]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const brandTo = getBrandDestination(currentUser ?? ({ role: 'APPLICANT' } as User));

  const handleOpenNotification = async (notification: Notification) => {
    if (!notification.isRead) {
      await notificationService.markAsRead(notification.id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === notification.id ? { ...n, isRead: true } : n))
      );
    }
    const target =
      notification.link ??
      (notification.type === 'seat_plan_published' ||
      notification.title === 'Your exam seat is published'
        ? notification.applicationId
          ? `/applicant/admit-card?applicationId=${encodeURIComponent(notification.applicationId)}`
          : '/applicant/admit-card'
        : null);
    if (target) {
      setNotifOpen(false);
      navigate(target);
    }
  };

  const handleSignOut = async () => {
    await authService.logout();
    toast.success('Signed out');
    navigate('/login');
  };

  const sidebarNav = (showMobileHeader: boolean) => (
    <div className="flex h-full flex-col bg-white">
      {showMobileHeader && (
        <div className="flex items-center justify-between gap-2 border-b border-cou-border px-4 py-3.5 lg:hidden">
          <HeaderBrand to={brandTo} onClick={() => setDrawerOpen(false)} />
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded text-cou-text-muted"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}

      <nav aria-label="Applicant sidebar navigation" className="flex-1 overflow-y-auto px-3 py-4">
        <p className="mb-2 px-3 text-[11px] font-bold tracking-wide text-cou-text-muted">
          Applicant Workspace
        </p>
        <ul className="space-y-1">
          {APPLICANT_LINKS.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  className={({ isActive }) =>
                    `flex min-h-[44px] lg:min-h-[40px] items-center gap-2.5 rounded-[4px] px-3 py-2 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-cou-blue-light font-semibold text-cou-blue'
                        : 'text-cou-text-muted hover:bg-cou-bg-page hover:text-cou-text-main'
                    }`
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-cou-bg-page text-cou-text-main">
      {/* Top Brand Header */}
      <header className="sticky top-0 z-40 h-[72px] border-b border-cou-border bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05)] aams-no-print">
        <div className="flex h-full items-center justify-between gap-3 px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[4px] border border-cou-border text-cou-text-main hover:bg-cou-bg-page lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            <HeaderBrand to={brandTo} onClick={() => setDrawerOpen(false)} />
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            <span className="hidden text-xs font-medium text-cou-text-muted tabular-nums sm:inline">
              Cycle: {cycleName}
            </span>

            {/* Notification Bell Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((prev) => !prev);
                  setUserMenuOpen(false);
                }}
                className="relative inline-flex min-h-[44px] min-w-[44px] lg:min-h-[38px] lg:min-w-[38px] items-center justify-center rounded-[4px] border border-cou-border bg-white text-cou-text-muted hover:bg-cou-bg-page hover:text-cou-text-main"
                aria-label="Notifications"
                aria-expanded={notifOpen}
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-cou-red px-1 text-[10px] font-bold text-white tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-[calc(100vw-2rem)] max-w-80 sm:w-80 rounded-[4px] border border-cou-border bg-white shadow-lg">
                  <div className="flex items-center justify-between gap-2 border-b border-cou-border px-3.5 py-2.5">
                    <p className="text-xs font-semibold text-cou-text-main">Notifications</p>
                    <Link
                      to="/applicant/notifications"
                      onClick={() => setNotifOpen(false)}
                      className="text-xs font-semibold text-cou-blue hover:underline"
                    >
                      View all
                    </Link>
                  </div>
                  <div className="max-h-72 overflow-y-auto p-3">
                    {notifications.length === 0 ? (
                      <EmptyState
                        title="No notifications"
                        description="Updates about your application, documents, and results will appear here."
                      />
                    ) : (
                      <ul className="divide-y divide-cou-border">
                        {notifications.map((n) => (
                          <li key={n.id} className="py-2 first:pt-0 last:pb-0">
                            <button
                              type="button"
                              onClick={() => void handleOpenNotification(n)}
                              className={`block w-full rounded p-2 text-left text-xs transition-colors cursor-pointer ${
                                n.isRead
                                  ? 'bg-white hover:bg-cou-bg-page'
                                  : 'bg-cou-blue-light/45 hover:bg-cou-blue-light/70'
                              }`}
                            >
                              <p className="font-semibold text-cou-text-main">{n.title}</p>
                              <p className="mt-0.5 text-cou-text-muted">{n.message}</p>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Menu with My Profile & Sign Out */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setUserMenuOpen((prev) => !prev);
                  setNotifOpen(false);
                }}
                className="inline-flex min-h-[44px] lg:min-h-[38px] items-center gap-1.5 sm:gap-2 rounded-[4px] border border-cou-border bg-white px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-cou-text-main hover:bg-cou-bg-page"
                aria-expanded={userMenuOpen}
              >
                {avatarUrl && (
                  <img
                    src={avatarUrl}
                    alt={`${currentUser?.fullName ?? 'Applicant'} avatar`}
                    className="h-5 w-5 shrink-0 rounded-full border border-cou-border object-cover"
                  />
                )}
                <span className="max-w-[84px] sm:max-w-[120px] truncate">
                  {currentUser?.fullName ?? 'Applicant'}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-cou-text-muted" aria-hidden="true" />
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-[4px] border border-cou-border bg-white p-2 shadow-lg">
                  <div className="border-b border-cou-border px-2.5 py-2 text-xs">
                    <p className="truncate font-semibold text-cou-text-main">
                      {currentUser?.fullName}
                    </p>
                    <p className="truncate text-cou-text-muted">{currentUser?.email}</p>
                  </div>
                  <div className="mt-1 border-b border-cou-border pb-1">
                    <Link
                      to="/applicant/profile"
                      className="flex min-h-[40px] w-full items-start gap-2 rounded-[4px] px-2.5 py-1.5 text-xs text-cou-text-main hover:bg-cou-blue-light/50 hover:text-cou-blue"
                    >
                      <UserCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cou-blue" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block font-semibold">My Profile</span>
                        <span className="block text-[11px] text-cou-text-muted">
                          Name, photo &amp; academic record
                        </span>
                      </span>
                    </Link>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="mt-1 flex min-h-[44px] lg:min-h-[36px] w-full items-center gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-xs font-semibold text-cou-red hover:bg-cou-red-light"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        {/* Desktop Sidebar 256px */}
        <aside className="hidden w-[256px] shrink-0 border-r border-cou-border bg-white lg:block aams-no-print">
          <div className="sticky top-[72px] h-[calc(100vh-72px)] overflow-y-auto">
            {sidebarNav(false)}
          </div>
        </aside>

        {/* Mobile Drawer */}
        {drawerOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-slate-900/40"
              onClick={() => setDrawerOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-50 w-[264px] max-w-[85vw] border-r border-cou-border bg-white">
              {sidebarNav(true)}
            </aside>
          </div>
        )}

        <main className="mx-auto w-full max-w-7xl min-w-0 flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
