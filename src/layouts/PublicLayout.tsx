import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { PortalLogo } from '../components/PortalLogo';
import type { User } from '../data/types';
import { sessionService } from '../services/sessionService';

// Load a local logo image from src/assets/*logo* if provided; otherwise fall back cleanly.
const logoAssets = import.meta.glob<string>('/src/assets/*logo*.{png,jpg,jpeg,webp,svg}', {
  eager: true,
  import: 'default',
});
const brandLogoSrc = Object.values(logoAssets)[0] ?? null;

interface HeaderNavItem {
  label: string;
  to: string;
}

export const HEADER_NAV_ITEMS: HeaderNavItem[] = [
  { label: 'Admission Notices', to: '/#notices' },
  { label: 'Application Guideline', to: '/guideline' },
  { label: 'Helpline', to: '/helpline' },
  { label: 'FAQ', to: '/faq' },
  { label: 'Complaint', to: '/complaint' },
];

export function getBrandDestination(user: User | null): string {
  if (!user) return '/';
  return user.role === 'ADMIN' ? '/admin/dashboard' : '/applicant/dashboard';
}

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sessionUser, setSessionUser] = useState<User | null>(null);

  useEffect(() => {
    let mounted = true;
    sessionService
      .getSessionUser()
      .then((user) => {
        if (mounted) {
          setSessionUser(user);
        }
      })
      .catch(() => {
        if (mounted) {
          setSessionUser(null);
        }
      });

    return () => {
      mounted = false;
    };
  }, [location.pathname]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname, location.hash]);

  const brandTo = getBrandDestination(sessionUser);

  const isNavItemActive = (to: string): boolean => {
    if (to === '/#notices') {
      return location.pathname === '/' && location.hash === '#notices';
    }
    return location.pathname === to;
  };

  return (
    <div className="flex min-h-screen flex-col bg-white text-cou-text-main">
      {/* Fixed Top Header */}
      <header className="fixed inset-x-0 top-0 z-40 h-[72px] border-b border-cou-border bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05)] aams-no-print">
        <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-4 px-4">
          <Link
            to={brandTo}
            className="flex min-w-0 shrink-0 items-center gap-2.5 sm:gap-3"
            onClick={() => setMobileMenuOpen(false)}
          >
            {brandLogoSrc ? (
              <img
                src={brandLogoSrc}
                alt="Comilla University Logo"
                className="h-9 w-9 shrink-0 object-contain sm:h-10 sm:w-10"
              />
            ) : (
              <PortalLogo className="h-9 w-9 shrink-0 sm:h-10 sm:w-10" />
            )}

            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-sm font-bold tracking-tight text-cou-text-main sm:text-base lg:text-lg">
                Comilla University
              </span>
              <span className="truncate text-[11px] font-medium text-cou-text-muted lg:text-xs">
                Undergraduate Admission 2026-2027
              </span>
            </span>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center md:flex md:gap-4 lg:gap-6 text-[13px] lg:text-sm font-medium text-cou-text-muted"
          >
            {HEADER_NAV_ITEMS.map((item) => {
              const active = isNavItemActive(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={`whitespace-nowrap shrink-0 transition-colors hover:text-cou-blue ${
                    active ? 'font-semibold text-cou-blue' : ''
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[4px] border border-cou-border text-cou-text-main hover:bg-cou-bg-page md:hidden"
            aria-expanded={mobileMenuOpen}
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {/* Mobile Menu */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="border-t border-b border-cou-border bg-white px-4 py-3 shadow-md md:hidden"
          >
            <div className="flex flex-col space-y-1 text-sm font-medium text-cou-text-muted">
              {HEADER_NAV_ITEMS.map((item) => {
                const active = isNavItemActive(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`rounded px-2.5 py-2.5 transition-colors hover:bg-cou-bg-page hover:text-cou-blue ${
                      active ? 'bg-cou-blue-light/50 font-semibold text-cou-blue' : ''
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </nav>
        )}
      </header>

      <main className="flex-1 bg-white pt-[72px]">{children}</main>

      {/* Footer */}
      <footer className="border-t border-cou-border bg-cou-bg-page py-6 text-xs text-cou-text-muted">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4">
          <p>
            Admission Portal (Prototype) — Automated Admission Management System (Phase 1
            Frontend Prototype using browser localStorage).
          </p>
          <div className="flex items-center gap-4">
            <Link to="/login" className="hover:text-cou-blue">
              Applicant Login
            </Link>
            <span aria-hidden="true">·</span>
            <Link to="/register" className="hover:text-cou-blue">
              Apply Online
            </Link>
            <span aria-hidden="true">·</span>
            <Link to="/admin/login" className="text-cou-text-muted hover:text-cou-blue">
              Admin
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
