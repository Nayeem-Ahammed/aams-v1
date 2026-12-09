import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { PublicLayout } from './layouts/PublicLayout';
import { ApplicantLayout } from './layouts/ApplicantLayout';
import { AdminLayout } from './layouts/AdminLayout';
import { GuestOnly, RoleGuard } from './components/RoleGuard';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider } from './components/Toast';
import { FirebaseProvider } from './contexts/FirebaseContext';

import { LandingPage } from './pages/public/LandingPage';
import { PublicEligibilityPage } from './pages/public/PublicEligibilityPage';
import { ApplicationGuidelinePage } from './pages/public/ApplicationGuidelinePage';
import { HelplinePage } from './pages/public/HelplinePage';
import { FaqPage } from './pages/public/FaqPage';
import { ComplaintPage } from './pages/public/ComplaintPage';
import { LoginPage } from './pages/public/LoginPage';
import { RegisterPage } from './pages/public/RegisterPage';
import { AdminLoginPage } from './pages/public/AdminLoginPage';
import { DevComponentGalleryPage } from './pages/public/DevComponentGalleryPage';
import { DevTestsPage } from './pages/public/DevTestsPage';
import { DevDemoDataPage } from './pages/public/DevDemoDataPage';
import { DevServerCheckPage } from './pages/public/DevServerCheckPage';
import { NotFoundPage } from './pages/public/NotFoundPage';

import { ApplicantDashboardPage } from './pages/applicant/ApplicantDashboardPage';
import { ApplicantProfilePage } from './pages/applicant/ApplicantProfilePage';
import { ApplicantEligibilityPage } from './pages/applicant/ApplicantEligibilityPage';
import { ApplicantApplicationPage } from './pages/applicant/ApplicantApplicationPage';
import { ApplicantDocumentsPage } from './pages/applicant/ApplicantDocumentsPage';
import { ApplicantPaymentPage } from './pages/applicant/ApplicantPaymentPage';
import { ApplicantAdmitCardPage } from './pages/applicant/ApplicantAdmitCardPage';
import { ApplicantSeatPlanPage } from './pages/applicant/ApplicantSeatPlanPage';
import { ApplicantResultPage } from './pages/applicant/ApplicantResultPage';
import { ApplicantStatusPage } from './pages/applicant/ApplicantStatusPage';
import { ApplicantNoticesPage } from './pages/applicant/ApplicantNoticesPage';
import { ApplicantNotificationsPage } from './pages/applicant/ApplicantNotificationsPage';
import { ApplicantSupportPage } from './pages/applicant/ApplicantSupportPage';

import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminCyclesProgramsPage } from './pages/admin/AdminCyclesProgramsPage';
import { AdminEligibilityFeesPage } from './pages/admin/AdminEligibilityFeesPage';
import { AdminResultSettingsPage } from './pages/admin/AdminResultSettingsPage';
import { AdminApplicantsPage } from './pages/admin/AdminApplicantsPage';
import { AdminDocumentExceptionsPage } from './pages/admin/AdminDocumentExceptionsPage';
import { AdminApplicationsPaymentsPage } from './pages/admin/AdminApplicationsPaymentsPage';
import { AdminSeatPlanPage } from './pages/admin/AdminSeatPlanPage';
import { AdminMarksEntryPage } from './pages/admin/AdminMarksEntryPage';
import { AdminResultsPage } from './pages/admin/AdminResultsPage';
import { AdminReportsPage } from './pages/admin/AdminReportsPage';
import { AdminNoticesPage } from './pages/admin/AdminNoticesPage';

function PublicShell() {
  return (
    <PublicLayout>
      <Outlet />
    </PublicLayout>
  );
}

function ApplicantShell() {
  return (
    <RoleGuard role="APPLICANT">
      <ApplicantLayout>
        <Outlet />
      </ApplicantLayout>
    </RoleGuard>
  );
}

function AdminShell() {
  return (
    <RoleGuard role="ADMIN">
      <AdminLayout>
        <Outlet />
      </AdminLayout>
    </RoleGuard>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FirebaseProvider>
        <ToastProvider>
          <BrowserRouter>
            <Routes>
          {/* Public Routes */}
          <Route element={<PublicShell />}>
            <Route path="/" element={<LandingPage />} />
            <Route path="/eligibility" element={<PublicEligibilityPage />} />
            <Route path="/guideline" element={<ApplicationGuidelinePage />} />
            <Route path="/helpline" element={<HelplinePage />} />
            <Route path="/faq" element={<FaqPage />} />
            <Route path="/complaint" element={<ComplaintPage />} />
            {/* DEV-ONLY: Component Gallery (removed in Phase 2) */}
            <Route path="/dev/components" element={<DevComponentGalleryPage />} />
            {/* DEV-ONLY: M1 Test Runner (removed in Phase 2) */}
            <Route path="/dev/tests" element={<DevTestsPage />} />
            {/* DEV-ONLY: Demo Data Generator (removed in Phase 2) */}
            <Route path="/dev/demo-data" element={<DevDemoDataPage />} />
            {/* DEV-ONLY: removed after B1 is confirmed */}
            <Route path="/dev/server-check" element={<DevServerCheckPage />} />
            <Route
              path="/login"
              element={
                <GuestOnly>
                  <LoginPage />
                </GuestOnly>
              }
            />
            <Route
              path="/register"
              element={
                <GuestOnly>
                  <RegisterPage />
                </GuestOnly>
              }
            />
            <Route
              path="/admin/login"
              element={
                <GuestOnly>
                  <AdminLoginPage />
                </GuestOnly>
              }
            />
          </Route>

        {/* Applicant Protected Routes */}
        <Route path="/applicant" element={<ApplicantShell />}>
          <Route index element={<Navigate to="/applicant/dashboard" replace />} />
          <Route path="dashboard" element={<ApplicantDashboardPage />} />
          <Route path="profile" element={<ApplicantProfilePage />} />
          <Route path="academic" element={<ApplicantEligibilityPage />} />
          <Route path="eligibility" element={<ApplicantEligibilityPage />} />
          <Route path="application" element={<ApplicantApplicationPage />} />
          <Route path="documents" element={<ApplicantDocumentsPage />} />
          <Route path="payment" element={<ApplicantPaymentPage />} />
          <Route path="status" element={<ApplicantStatusPage />} />
          <Route path="admit-card" element={<ApplicantAdmitCardPage />} />
          <Route path="seat-plan" element={<ApplicantSeatPlanPage />} />
          <Route path="result" element={<ApplicantResultPage />} />
          <Route path="notices" element={<ApplicantNoticesPage />} />
          <Route path="notifications" element={<ApplicantNotificationsPage />} />
          <Route path="support" element={<ApplicantSupportPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        {/* Admin Protected Routes */}
        <Route path="/admin" element={<AdminShell />}>
          <Route index element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="dashboard" element={<AdminDashboardPage />} />
          <Route path="cycles-programs" element={<AdminCyclesProgramsPage />} />
          <Route path="eligibility-fees" element={<AdminEligibilityFeesPage />} />
          <Route path="result-settings" element={<AdminResultSettingsPage />} />
          <Route path="applicants" element={<AdminApplicantsPage />} />
          <Route
            path="applications-payments"
            element={<AdminApplicationsPaymentsPage />}
          />
          <Route path="document-exceptions" element={<AdminDocumentExceptionsPage />} />
          <Route path="seat-plan" element={<AdminSeatPlanPage />} />
          <Route path="marks-entry" element={<AdminMarksEntryPage />} />
          <Route path="results" element={<AdminResultsPage />} />
          <Route path="reports" element={<AdminReportsPage />} />
          <Route path="notices" element={<AdminNoticesPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

          {/* Unknown Routes */}
          <Route
            path="*"
            element={
              <PublicLayout>
                <NotFoundPage />
              </PublicLayout>
            }
          />
            </Routes>
          </BrowserRouter>
        </ToastProvider>
      </FirebaseProvider>
    </ErrorBoundary>
  );
}
