import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type {
  AcademicRecord,
  AdmissionCycle,
  Application,
  Notification,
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
  Stepper,
  type StepperStep,
} from '../../components';
import { academicRecordService } from '../../services/academicRecordService';
import { applicantProfileService } from '../../services/applicantProfileService';
import { applicationService, getNextAction } from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { notificationService } from '../../services/notificationService';
import { programService } from '../../services/programService';

function buildJourneySteps(
  application: Application | null,
  hasAcademicRecord: boolean
): StepperStep[] {
  const status = application?.status;
  const submittedOrLater = Boolean(status && status !== 'DRAFT');
  const docsVerifiedOrLater = Boolean(
    status &&
      [
        'DOCUMENTS_VERIFIED',
        'PAYMENT_PENDING',
        'PAYMENT_FAILED',
        'CONFIRMED',
        'ADMIT_CARD_ISSUED',
        'SEAT_ASSIGNED',
        'RESULT_PUBLISHED',
      ].includes(status)
  );
  const confirmedOrLater = Boolean(
    status &&
      ['CONFIRMED', 'ADMIT_CARD_ISSUED', 'SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(status)
  );
  const admitIssuedOrLater = Boolean(
    status && ['ADMIT_CARD_ISSUED', 'SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(status)
  );
  const seatAssignedOrLater = Boolean(
    status && ['SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(status)
  );

  return [
    {
      id: 'eligibility',
      label: 'Eligibility',
      status: hasAcademicRecord ? 'completed' : 'current',
    },
    {
      id: 'application',
      label: 'Application',
      status: submittedOrLater
        ? 'completed'
        : hasAcademicRecord
          ? 'current'
          : 'upcoming',
    },
    {
      id: 'documents',
      label: 'Documents',
      status:
        status === 'DOC_EXCEPTION' || status === 'DOCUMENTS_REJECTED'
          ? 'error'
          : docsVerifiedOrLater
            ? 'completed'
            : status === 'SUBMITTED'
              ? 'current'
              : 'upcoming',
    },
    {
      id: 'payment',
      label: 'Payment',
      status:
        status === 'PAYMENT_FAILED'
          ? 'error'
          : confirmedOrLater
            ? 'completed'
            : status === 'DOCUMENTS_VERIFIED' || status === 'PAYMENT_PENDING'
              ? 'current'
              : 'upcoming',
    },
    {
      id: 'confirmed',
      label: 'Confirmed',
      status: admitIssuedOrLater
        ? 'completed'
        : status === 'CONFIRMED'
          ? 'current'
          : 'upcoming',
    },
    {
      id: 'admit-card',
      label: 'Admit Card',
      status: admitIssuedOrLater
        ? 'completed'
        : 'upcoming',
    },
    {
      id: 'seat-plan',
      label: 'Seat Plan',
      status: seatAssignedOrLater
        ? 'completed'
        : status === 'ADMIT_CARD_ISSUED'
          ? 'current'
          : 'upcoming',
    },
    {
      id: 'result',
      label: 'Result',
      status:
        status === 'RESULT_PUBLISHED'
          ? 'completed'
          : status === 'SEAT_ASSIGNED'
            ? 'current'
            : 'upcoming',
    },
  ];
}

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
  const [application, setApplication] = useState<Application | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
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
        // Note: academicRecordService and applicationService stay local until migrated;
        // notifications, user, cycle, and program already read from the server in api mode.
        const [record, app] = await Promise.all([
          academicRecordService.getMyAcademicRecord(applicant.id),
          activeCycle
            ? applicationService.getMyApplication(applicant.id, activeCycle.id)
            : Promise.resolve(null),
        ]);
        if (!mountedRef.current) return;
        setAcademicRecord(record);
        setApplication(app);

        if (app) {
          const prog = await programService.getProgramById(app.programId);
          if (mountedRef.current) setProgram(prog);
        } else {
          setProgram(null);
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

  const nextAction = getNextAction(application, Boolean(academicRecord));
  const steps = buildJourneySteps(application, Boolean(academicRecord));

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

      <Card banner="Admission Journey">
        <Stepper steps={steps} />
      </Card>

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
