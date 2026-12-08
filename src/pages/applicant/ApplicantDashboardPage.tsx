import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { isApiMode } from '../../config/dataSource';
import type {
  AcademicRecord,
  AdmissionCycle,
  ApplicantVerificationRecord,
  Application,
  Notification,
  Payment,
  Program,
  User,
} from '../../data/types';
import {
  Breadcrumb,
  Card,
  EmptyState,
  ErrorState,
  InfoRow,
  LoadingState,
  StatusBadge,
  WindingStatusTracker,
} from '../../components';
import { academicDatasetClientService } from '../../services/academicDatasetClientService';
import { academicRecordService } from '../../services/academicRecordService';
import { admitCardService, type ApplicantAdmitCardView } from '../../services/admitCardService';
import { applicantProfileService } from '../../services/applicantProfileService';
import { buildLiveApplicationMilestones } from '../../services/applicationJourney';
import { applicationService, getNextAction } from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { documentService, type DocumentChecklistItem } from '../../services/documentService';
import { notificationService } from '../../services/notificationService';
import { paymentService } from '../../services/paymentService';
import { programService } from '../../services/programService';
import { resultService, type ApplicantResultView } from '../../services/resultService';
import { seatPlanService, type ApplicantSeatView } from '../../services/seatPlanService';

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ApplicantDashboardPage() {
  const mountedRef = useRef(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [academicRecord, setAcademicRecord] = useState<AcademicRecord | null>(null);
  const [verification, setVerification] = useState<ApplicantVerificationRecord | null>(null);
  const [application, setApplication] = useState<Application | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [checklist, setChecklist] = useState<DocumentChecklistItem[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [admitCardView, setAdmitCardView] = useState<ApplicantAdmitCardView | null>(null);
  const [seatView, setSeatView] = useState<ApplicantSeatView | null>(null);
  const [resultView, setResultView] = useState<ApplicantResultView | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [currentUser, activeCycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      if (!mountedRef.current) return;
      if (!currentUser) {
        setError('Unable to load user session.');
        setLoading(false);
        return;
      }

      const [applicant, notifList] = await Promise.all([
        applicantProfileService.getApplicantByUserId(currentUser.id),
        notificationService.getNotificationsByUser(currentUser.id),
      ]);
      if (!mountedRef.current) return;

      setUser(currentUser);
      setCycle(activeCycle);
      setNotifications(notifList);

      if (applicant) {
        const [record, serverVerification, app, paymentList, admitCard, seat, result] =
          await Promise.all([
            academicRecordService.getMyAcademicRecord(applicant.id),
            isApiMode()
              ? academicDatasetClientService.getMyVerification().catch(() => null)
              : Promise.resolve(null),
            activeCycle
              ? applicationService.getMyApplication(applicant.id, activeCycle.id)
              : Promise.resolve(null),
            paymentService.getMyPayments(applicant.id).catch(() => []),
            admitCardService.getMyAdmitCard(applicant.id).catch(() => null),
            seatPlanService.getMySeat(applicant.id).catch(() => null),
            resultService.getMyResult(applicant.id).catch(() => null),
          ]);
        if (!mountedRef.current) return;
        setAcademicRecord(record);
        setVerification(serverVerification);
        setApplication(app);
        setPayments(paymentList);
        setAdmitCardView(admitCard);
        setSeatView(seat);
        setResultView(result);

        if (app) {
          const [prog, docs] = await Promise.all([
            programService.getProgramById(app.programId),
            app.status !== 'DRAFT'
              ? documentService.getDocumentChecklist(app.id).catch(() => [])
              : Promise.resolve([]),
          ]);
          if (mountedRef.current) {
            setProgram(prog);
            setChecklist(docs);
          }
        } else {
          setProgram(null);
          setChecklist([]);
        }
      }

      setLoading(false);
    } catch {
      if (mountedRef.current) {
        setError('Failed to load applicant dashboard.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const milestones = useMemo(
    () =>
      buildLiveApplicationMilestones({
        academicRecord,
        verification,
        application,
        program,
        cycle,
        checklist,
        payments,
        admitCardView,
        seatView,
        resultView,
      }),
    [
      academicRecord,
      verification,
      application,
      program,
      cycle,
      checklist,
      payments,
      admitCardView,
      seatView,
      resultView,
    ]
  );

  const handleMarkNotificationRead = async (id: string) => {
    await notificationService.markAsRead(id);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
  };

  if (loading) {
    return <LoadingState rows={5} label="Loading applicant dashboard..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadDashboard()} />;
  }

  const hasAcademicRecord = Boolean(academicRecord || verification);
  const nextAction = getNextAction(application, hasAcademicRecord);

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Breadcrumb items={[{ label: 'Applicant' }, { label: 'Dashboard' }]} />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Welcome, {user?.fullName ?? 'Applicant'}
        </h1>
        <p className="text-sm text-cou-text-muted tabular-nums">
          {cycle
            ? `Admission Cycle ${cycle.name} · Application Window ${cycle.applicationStart} to ${cycle.applicationEnd}`
            : 'No active admission cycle'}
        </p>
      </header>

      <section
        aria-label="Admission Journey"
        className="overflow-hidden rounded-[4px] border border-cou-border bg-white"
      >
        <div className="cou-section-banner flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Admission Journey</h2>
          <Link
            to="/applicant/status"
            className="inline-flex items-center gap-1 text-xs font-semibold text-white/95 hover:text-white hover:underline whitespace-nowrap shrink-0"
          >
            <span>Open Application Status &amp; Stage Preview</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
        <WindingStatusTracker embedded compact milestones={milestones} />
      </section>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-12 lg:items-start">
        <Card title="Current Application & Next Step" className="lg:col-span-8">
          {application ? (
            <div className="space-y-4">
              <dl>
                <InfoRow label="Application Number" value={application.applicationNo} />
                <InfoRow
                  label="Selected Unit"
                  value={program ? `${program.name} (Unit ${program.unitCode})` : application.programId}
                  tabular={false}
                />
                <InfoRow
                  label="Application Fee"
                  value={program ? `BDT ${program.applicationFee.toLocaleString()}` : '—'}
                />
                <InfoRow
                  label="Current Status"
                  value={<StatusBadge status={application.status} />}
                  tabular={false}
                />
                <InfoRow
                  label={application.submittedAt ? 'Submitted At' : 'Last Updated'}
                  value={formatShortDate(application.submittedAt ?? application.updatedAt)}
                />
              </dl>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
                <p className="text-xs text-cou-text-muted">{nextAction.description}</p>
                <Link
                  to={nextAction.to}
                  className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark whitespace-nowrap shrink-0"
                >
                  <span>{nextAction.label}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
          ) : (
            <EmptyState
              title="No application started yet"
              description={nextAction.description}
              action={
                <Link
                  to={nextAction.to}
                  className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark whitespace-nowrap"
                >
                  <span>{nextAction.label}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              }
            />
          )}
        </Card>

        <Card title="Notifications" className="lg:col-span-4">
          {notifications.length === 0 ? (
            <EmptyState
              title="No notifications"
              description="Updates on your application submission, document checks, and results will appear here."
            />
          ) : (
            <ul className="divide-y divide-cou-border">
              {notifications.slice(0, 6).map((item) => (
                <li key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => void handleMarkNotificationRead(item.id)}
                    className={`block w-full rounded-[4px] p-2 text-left transition-colors ${
                      item.isRead ? 'bg-white' : 'bg-cou-blue-light/40'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-xs font-semibold text-cou-text-main">{item.title}</p>
                      <time
                        dateTime={item.createdAt}
                        className="shrink-0 text-[11px] text-cou-text-muted tabular-nums"
                      >
                        {formatShortDate(item.createdAt)}
                      </time>
                    </div>
                    <p className="mt-1 text-xs text-cou-text-muted">{item.message}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
