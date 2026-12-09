import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import {
  getBrandDestination,
  HEADER_NAV_ITEMS,
  PublicLayout,
} from '../src/layouts/PublicLayout';
import { ApplicantLayout } from '../src/layouts/ApplicantLayout';
import { AdminLayout } from '../src/layouts/AdminLayout';
import { ToastProvider } from '../src/components/Toast';
import { ApplicationGuidelinePage } from '../src/pages/public/ApplicationGuidelinePage';
import { HelplinePage } from '../src/pages/public/HelplinePage';
import { FaqPage } from '../src/pages/public/FaqPage';
import { ComplaintPage } from '../src/pages/public/ComplaintPage';
import type { User } from '../src/data/types';

function renderPublicPage(initialEntry: string, element: React.ReactNode): string {
  return renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      { initialEntries: [initialEntry] },
      React.createElement(PublicLayout, null, element)
    )
  );
}

describe('Public Header Update', () => {
  it('removes the top blue utility bar, fixes the header at top, and offsets main content', () => {
    const html = renderPublicPage('/', React.createElement('div', null, 'Home Body'));

    expect(html).not.toContain('cou-utility-bar');
    expect(html).not.toContain('Admission Cycle:');
    expect(html).toContain('<header class="fixed inset-x-0 top-0 z-40 h-[72px]');
    expect(html).toContain('<main class="flex-1 bg-white pt-[72px]">');
  });

  it('displays logo, Comilla University title, Undergraduate Admission 2026-2027 subtitle, and replaces old nav items with the 5 required links', () => {
    const html = renderPublicPage('/', React.createElement('div', null, 'Home Body'));
    const headerSlice = html.slice(html.indexOf('<header'), html.indexOf('</header>'));

    expect(headerSlice).toContain('<svg');
    expect(headerSlice).toContain('/assets/aistudio/cou-logo_1054cf99.png');
    expect(headerSlice).toContain('Comilla University');
    expect(headerSlice).toContain('Undergraduate Admission 2026-2027');
    expect(headerSlice).toContain('href="/"');

    // Old header items removed
    expect(headerSlice).not.toContain('Circular');
    expect(headerSlice).not.toContain('>Units<');
    expect(headerSlice).not.toContain('Applicant Login');
    expect(headerSlice).not.toContain('Apply Online');

    // New 5 header navigation items and destinations present
    expect(HEADER_NAV_ITEMS).toEqual([
      { label: 'Admission Notices', to: '/#notices' },
      { label: 'Application Guideline', to: '/guideline' },
      { label: 'Helpline', to: '/helpline' },
      { label: 'FAQ', to: '/faq' },
      { label: 'Complaint', to: '/complaint' },
    ]);

    for (const item of HEADER_NAV_ITEMS) {
      expect(headerSlice).toContain(item.label);
      expect(headerSlice).toContain(`href="${item.to}"`);
    }

    // Responsive desktop/tablet nav and mobile collapse button
    expect(headerSlice).toContain('hidden items-center md:flex');
    expect(headerSlice).toContain('md:hidden');
    expect(headerSlice).toContain('aria-label="Toggle navigation menu"');
  });

  it('routes brand clicks to / when logged out and to the role dashboard when logged in', () => {
    expect(getBrandDestination(null)).toBe('/');

    const applicantUser: User = {
      id: 'u_app',
      role: 'APPLICANT',
      fullName: 'Applicant User',
      email: 'app@example.com',
      phone: '01700000000',
      passwordHash: '',
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    const adminUser: User = {
      ...applicantUser,
      id: 'u_admin',
      role: 'ADMIN',
      fullName: 'Admin User',
      email: 'admin@example.com',
    };

    expect(getBrandDestination(applicantUser)).toBe('/applicant/dashboard');
    expect(getBrandDestination(adminUser)).toBe('/admin/dashboard');
  });

  it('renders the Comilla University brand header linking to /applicant/dashboard when logged in as Applicant', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/applicant/documents'] },
        React.createElement(
          ToastProvider,
          null,
          React.createElement(ApplicantLayout, null, React.createElement('div', null, 'Applicant Body'))
        )
      )
    );
    const headerSlice = html.slice(html.indexOf('<header'), html.indexOf('</header>'));

    expect(headerSlice).toContain('/assets/aistudio/cou-logo_1054cf99.png');
    expect(headerSlice).toContain('Comilla University');
    expect(headerSlice).toContain('Undergraduate Admission 2026-2027');
    expect(headerSlice).toContain('href="/applicant/dashboard"');
    expect(html).not.toContain('Admission Portal');

    const sidebarStart = html.indexOf('<nav aria-label="Applicant sidebar navigation"');
    const sidebarEnd = html.indexOf('</nav>', sidebarStart);
    const sidebarSlice = html.slice(sidebarStart, sidebarEnd);

    expect(sidebarSlice).toContain('Dashboard');
    expect(sidebarSlice).not.toContain('My Profile');
    expect(sidebarSlice).toContain('Eligibility');
    expect(sidebarSlice).toContain('Application');
    expect(sidebarSlice).toContain('Documents');
    expect(sidebarSlice).toContain('Payment');
    expect(sidebarSlice).toContain('Application Status');
    expect(sidebarSlice).toContain('Admit Card');
    expect(sidebarSlice).toContain('Seat Plan');
    expect(sidebarSlice).toContain('Result');
  });

  it('renders the Comilla University brand header linking to /admin/dashboard when logged in as Admin', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/admin/applicants'] },
        React.createElement(
          ToastProvider,
          null,
          React.createElement(AdminLayout, null, React.createElement('div', null, 'Admin Body'))
        )
      )
    );
    const headerSlice = html.slice(html.indexOf('<header'), html.indexOf('</header>'));

    expect(headerSlice).toContain('/assets/aistudio/cou-logo_1054cf99.png');
    expect(headerSlice).toContain('Comilla University');
    expect(headerSlice).toContain('Undergraduate Admission 2026-2027');
    expect(headerSlice).toContain('href="/admin/dashboard"');
    expect(html).not.toContain('Admission Portal');
  });

  it('renders all newly linked public pages cleanly inside PublicLayout', () => {
    const guidelineHtml = renderPublicPage(
      '/guideline',
      React.createElement(ApplicationGuidelinePage)
    );
    expect(guidelineHtml).toContain('Application Guideline');
    expect(guidelineHtml).toContain('Step 1: Check Eligibility');

    const helplineHtml = renderPublicPage('/helpline', React.createElement(HelplinePage));
    expect(helplineHtml).toContain('Admission Helpline');
    expect(helplineHtml).toContain('+880-1700-000000');

    const faqHtml = renderPublicPage('/faq', React.createElement(FaqPage));
    expect(faqHtml).toContain('Frequently Asked Questions (FAQ)');

    const complaintHtml = renderPublicPage('/complaint', React.createElement(ComplaintPage));
    expect(complaintHtml).toContain('Admission Complaint &amp; Support Desk');
  });
});
