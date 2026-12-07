import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Award,
  BarChart3,
  CalendarRange,
  CreditCard,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  MapPin,
  Megaphone,
  Menu,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import type { User } from '../data/types';
import { authService } from '../services/authService';
import { cycleService } from '../services/cycleService';
import { Breadcrumb } from '../components/Breadcrumb';
import { PortalLogo } from '../components/PortalLogo';
import { useToast } from '../components/Toast';

const ADMIN_NAV_GROUPS = [
  {
    heading: 'Operations',
    items: [
      { to: '/admin/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/admin/cycles-programs', label: 'Cycles and Programs', icon: CalendarRange },
      { to: '/admin/eligibility-fees', label: 'Eligibility and Fees', icon: SlidersHorizontal },
      { to: '/admin/result-settings', label: 'Result Settings', icon: Settings2 },
    ],
  },
  {
    heading: 'Monitoring',
    items: [
      { to: '/admin/applicants', label: 'Applicants', icon: Users },
      {
        to: '/admin/applications-payments',
        label: 'Applications and Payments',
        icon: CreditCard,
      },
      { to: '/admin/document-exceptions', label: 'Document Exceptions', icon: ShieldAlert },
    ],
  },
  {
    heading: 'Examination',
    items: [
      { to: '/admin/seat-plan', label: 'Seat Plan', icon: MapPin },
      { to: '/admin/marks-entry', label: 'Marks Entry', icon: FileSpreadsheet },
      { to: '/admin/results', label: 'Result Review and Publish', icon: Award },
      { to: '/admin/reports', label: 'Reports', icon: BarChart3 },
      { to: '/admin/notices', label: 'Notices', icon: Megaphone },
    ],
  },
];

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [cycleName, setCycleName] = useState('2026-2027');
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    Promise.all([cycleService.getActiveCycle(), authService.getCurrentUser()]).then(
      ([cycle, user]) => {
        if (!active) return;
        if (cycle) setCycleName(cycle.name);
        setCurrentUser(user);
      }
    );
    return () => {
      active = false;
    };
  }, [location.pathname]);

  const currentLabel =
    ADMIN_NAV_GROUPS.flatMap((g) => g.items).find((item) => item.to === location.pathname)?.label ??
    'Dashboard';

  const handleSignOut = async () => {
    await authService.logout();
    toast.success('Signed out');
    navigate('/admin/login');
  };

  const sidebarNav = (
    <div className="flex h-full flex-col bg-white">
      <div className="flex items-center justify-between border-b border-cou-border px-4 py-3.5">
        <Link to="/" className="flex min-w-0 items-center gap-2.5">
          <PortalLogo className="h-8 w-8 shrink-0" />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-cou-text-main">Admission Portal</p>
            <p className="text-[11px] font-medium text-cou-text-muted">Admin Console</p>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded text-cou-text-muted lg:hidden"
          aria-label="Close sidebar"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Admin sidebar navigation" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {ADMIN_NAV_GROUPS.map((group) => (
          <div key={group.heading}>
            <p className="mb-1.5 px-3 text-[11px] font-bold tracking-wide text-cou-text-muted">
              {group.heading}
            </p>
            <ul className="space-y-1">
              {group.items.map((item) => {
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
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <div className="flex min-h-screen overflow-x-clip bg-cou-bg-page text-cou-text-main">
      {/* Desktop Sidebar 264px */}
      <aside className="hidden w-[264px] shrink-0 border-r border-cou-border bg-white lg:block">
        <div className="sticky top-0 h-screen">{sidebarNav}</div>
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-[264px] border-r border-cou-border bg-white">
            {sidebarNav}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex min-h-[60px] items-center justify-between gap-3 border-b border-cou-border bg-white px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[4px] border border-cou-border text-cou-text-main hover:bg-cou-bg-page lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            <Breadcrumb
              items={[
                { label: 'Admin', to: '/admin/dashboard' },
                { label: currentLabel },
              ]}
            />
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden text-xs font-medium text-cou-text-muted tabular-nums md:inline">
              Active Cycle: {cycleName}
            </span>
            {currentUser?.fullName && (
              <span className="hidden max-w-[180px] truncate text-xs font-semibold text-cou-text-main sm:inline">
                {currentUser.fullName}
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex min-h-[44px] lg:min-h-[38px] items-center gap-2 rounded-[4px] border border-cou-border bg-white px-3 py-1.5 text-xs font-semibold text-cou-red hover:bg-cou-red-light whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
