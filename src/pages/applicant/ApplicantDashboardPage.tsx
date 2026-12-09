import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  Calendar,
  Download,
  ExternalLink,
  Eye,
  GraduationCap,
  IdCard,
  Megaphone,
} from 'lucide-react';
import { isApiMode } from '../../config/dataSource';
import type {
  AcademicRecord,
  AdmissionCycle,
  Applicant,
  ApplicantVerificationRecord,
  Application,
  Notice,
  Notification,
  Payment,
  Program,
  User,
} from '../../data/types';
import {
  Breadcrumb,
  Button,
  Card,
  EmptyState,
  ErrorState,
  InfoRow,
  LoadingState,
  Modal,
  StatusBadge,
  Stepper,
  type StepperStep,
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
import { noticeService } from '../../services/noticeService';
import { notificationService } from '../../services/notificationService';
import { paymentService } from '../../services/paymentService';
import { programService } from '../../services/programService';
import { resultService, type ApplicantResultView } from '../../services/resultService';
import { seatPlanService, type ApplicantSeatView } from '../../services/seatPlanService';
import { createNoticePdfBlobUrl, getNoticePdfFileName } from '../../utils/noticePdf';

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

export interface AcademicOverviewData {
  hasRecord: boolean;
  sscRoll: string;
  sscBoard: string;
  sscGpa: string;
  hscRoll: string;
  hscBoard: string;
  hscGpa: string;
}

export function extractAcademicOverview(
  academicRecord: AcademicRecord | null,
  verification: ApplicantVerificationRecord | null
): AcademicOverviewData {
  const hasRecord = Boolean(academicRecord || verification);
  const sscGpaVal = academicRecord?.sscGpa ?? verification?.ssc.gpa;
  const hscGpaVal = academicRecord?.hscGpa ?? verification?.hsc.gpa;

  return {
    hasRecord,
    sscRoll: academicRecord?.sscRoll ?? verification?.ssc.roll ?? '—',
    sscBoard: academicRecord?.sscBoard ?? verification?.ssc.board_name ?? '—',
    sscGpa: sscGpaVal !== undefined ? sscGpaVal.toFixed(2) : '—',
    hscRoll: academicRecord?.hscRoll ?? verification?.hsc.roll ?? '—',
    hscBoard: academicRecord?.hscBoard ?? verification?.hsc.board_name ?? '—',
    hscGpa: hscGpaVal !== undefined ? hscGpaVal.toFixed(2) : '—',
  };
}

export function ApplicantDashboardPage() {
  const mountedRef = useRef(true);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAppId = searchParams.get('applicationId') ?? undefined;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [applicant, setApplicant] = useState<Applicant | null>(null);
  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [academicRecord, setAcademicRecord] = useState<AcademicRecord | null>(null);
  const [verification, setVerification] = useState<ApplicantVerificationRecord | null>(null);
  const [applications, setApplications] = useState<Application[]>([]);
  const [programsById, setProgramsById] = useState<Record<string, Program>>({});
  const [seatViewsByAppId, setSeatViewsByAppId] = useState<Record<string, ApplicantSeatView>>({});
  const [admitCardsByAppId, setAdmitCardsByAppId] = useState<Record<string, ApplicantAdmitCardView>>({});
  const [resultsByAppId, setResultsByAppId] = useState<Record<string, ApplicantResultView>>({});
  const [application, setApplication] = useState<Application | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [checklist, setChecklist] = useState<DocumentChecklistItem[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [admitCardView, setAdmitCardView] = useState<ApplicantAdmitCardView | null>(null);
  const [seatView, setSeatView] = useState<ApplicantSeatView | null>(null);
  const [resultView, setResultView] = useState<ApplicantResultView | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [activeNotice, setActiveNotice] = useState<Notice | null>(null);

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

      const [applicantProfile, notifList, publicNotices] = await Promise.all([
        applicantProfileService.getApplicantByUserId(currentUser.id),
        notificationService.getNotificationsByUser(currentUser.id),
        noticeService.getPublicNotices(activeCycle?.id).catch(() => []),
      ]);
      if (!mountedRef.current) return;

      setUser(currentUser);
      setApplicant(applicantProfile);
      setCycle(activeCycle);
      setNotifications(notifList);
      setNotices(publicNotices);

      if (applicantProfile) {
        const [
          record,
          serverVerification,
          apps,
          paymentList,
          admitCardsList,
          seatViews,
          resultViews,
        ] = await Promise.all([
          academicRecordService.getMyAcademicRecord(applicantProfile.id),
          isApiMode()
            ? academicDatasetClientService.getMyVerification().catch(() => null)
            : Promise.resolve(null),
          applicationService.getApplicationsByApplicant(
            applicantProfile.id,
            activeCycle?.id
          ),
          paymentService.getMyPayments(applicantProfile.id).catch(() => []),
          admitCardService.getMyAdmitCards(applicantProfile.id).catch(() => []),
          seatPlanService.getMySeats(applicantProfile.id).catch(() => []),
          resultService.getMyResults(applicantProfile.id).catch(() => []),
        ]);
        const app =
          (requestedAppId ? apps.find((a) => a.id === requestedAppId) : undefined) ??
          apps.find((a) => a.status !== 'DRAFT') ??
          apps[0] ??
          null;

        const admitCardMap: Record<string, ApplicantAdmitCardView> = {};
        for (const cv of admitCardsList) {
          admitCardMap[cv.application.id] = cv;
        }

        const seatMap: Record<string, ApplicantSeatView> = {};
        for (const sv of seatViews) {
          if (sv.application) {
            seatMap[sv.application.id] = sv;
          }
        }

        const resultMap: Record<string, ApplicantResultView> = {};
        for (const rv of resultViews) {
          if (rv.application) {
            resultMap[rv.application.id] = rv;
          }
        }

        const [admitCard, seat, result] = app
          ? await Promise.all([
              admitCardMap[app.id]
                ? Promise.resolve(admitCardMap[app.id])
                : admitCardService.getMyAdmitCard(applicantProfile.id, app.id).catch(() => null),
              seatMap[app.id]
                ? Promise.resolve(seatMap[app.id])
                : seatPlanService.getMySeat(applicantProfile.id, app.id).catch(() => null),
              resultMap[app.id]
                ? Promise.resolve(resultMap[app.id])
                : resultService.getMyResult(applicantProfile.id, app.id).catch(() => null),
            ])
          : [null, null, null];

        if (!mountedRef.current) return;
        setAcademicRecord(record);
        setVerification(serverVerification);
        setApplications(apps);
        setApplication(app);
        setPayments(paymentList);
        setAdmitCardView(admitCard);
        setSeatView(seat);
        setResultView(result);
        setAdmitCardsByAppId(admitCardMap);
        setSeatViewsByAppId(seatMap);
        setResultsByAppId(resultMap);

        const progEntries = await Promise.all(
          Array.from(new Set(apps.map((a) => a.programId))).map(async (pid) => {
            const p = await programService.getProgramById(pid).catch(() => null);
            return p ? ([pid, p] as const) : null;
          })
        );
        if (!mountedRef.current) return;
        const progMap: Record<string, Program> = {};
        for (const entry of progEntries) {
          if (entry) progMap[entry[0]] = entry[1];
        }
        setProgramsById(progMap);

        if (app) {
          const docs =
            app.status !== 'DRAFT'
              ? await documentService.getDocumentChecklist(app.id).catch(() => [])
              : [];
          if (mountedRef.current) {
            setProgram(progMap[app.programId] ?? null);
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
  }, [requestedAppId]);

  useEffect(() => {
    void loadDashboard();
    const handleNotifUpdated = () => {
      if (user) {
        void notificationService
          .getNotificationsByUser(user.id)
          .then((list) => {
            if (mountedRef.current) setNotifications(list);
          })
          .catch(() => {});
      }
    };
    window.addEventListener('aams-notifications-updated', handleNotifUpdated);
    return () => {
      window.removeEventListener('aams-notifications-updated', handleNotifUpdated);
    };
  }, [loadDashboard, user?.id]);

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

  const overviewSteps = useMemo<StepperStep[]>(
    () =>
      milestones.map((m) => ({
        id: m.id,
        label: m.label,
        status: m.status,
      })),
    [milestones]
  );

  const noticePdfUrls = useMemo(() => {
    const urls: Record<string, string> = {};
    if (typeof window === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return urls;
    }
    for (const notice of notices) {
      urls[notice.id] = createNoticePdfBlobUrl(notice);
    }
    return urls;
  }, [notices]);

  useEffect(() => {
    return () => {
      Object.values(noticePdfUrls).forEach((url) => {
        if (url) URL.revokeObjectURL(url);
      });
    };
  }, [noticePdfUrls]);

  const handleOpenNotification = async (item: Notification) => {
    if (!item.isRead) {
      await notificationService.markAsRead(item.id);
      setNotifications((prev) => prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
    }
    const target =
      item.link ??
      (item.type === 'seat_plan_published' ||
      item.type === 'admit_card_issued' ||
      item.title === 'Your exam seat is published' ||
      item.title === 'Admit card is ready'
        ? item.applicationId
          ? `/applicant/admit-card?applicationId=${encodeURIComponent(item.applicationId)}`
          : '/applicant/admit-card'
        : null);
    if (target) {
      navigate(target);
    }
  };

  if (loading) {
    return <LoadingState rows={5} label="Loading applicant dashboard..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadDashboard()} />;
  }

  const academicOverview = extractAcademicOverview(academicRecord, verification);
  const nextAction = getNextAction(application, academicOverview.hasRecord);

  const completedCount = milestones.filter((m) => m.status === 'completed').length;
  const totalCount = milestones.length;
  const progressPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const activeMilestone =
    milestones.find((m) => m.status === 'error') ??
    milestones.find((m) => m.status === 'current') ??
    milestones[milestones.length - 1];

  const applicantIdDisplay =
    application?.applicationNo ?? verification?.student_id ?? applicant?.id ?? user?.id ?? '—';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Breadcrumb items={[{ label: 'Applicant' }, { label: 'Dashboard' }]} />
        <p className="text-xs font-medium text-cou-text-muted tabular-nums">
          {cycle ? `Admission Cycle ${cycle.name}` : 'No active admission cycle'}
        </p>
      </div>

      {/* 1. Welcome Section */}
      <section
        aria-label="Applicant welcome overview"
        className="overflow-hidden rounded-[4px] border border-cou-border bg-white"
      >
        <div className="cou-section-banner flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-white">
            Comilla University Undergraduate Admission Portal
          </span>
          {application ? (
            <StatusBadge status={application.status} />
          ) : (
            <span className="inline-flex items-center rounded-[4px] bg-white/20 px-2.5 py-0.5 text-xs font-semibold text-white">
              Not Started
            </span>
          )}
        </div>

        <div className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
              Welcome, {user?.fullName ?? 'Applicant'}
            </h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-cou-text-muted tabular-nums sm:text-sm">
              <span>
                Applicant ID:{' '}
                <strong className="font-semibold text-cou-text-main">{applicantIdDisplay}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Session:{' '}
                <strong className="font-semibold text-cou-text-main">
                  {cycle?.academicYear ?? '2026-2027'}
                </strong>
              </span>
              {cycle && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Window: {cycle.applicationStart} to {cycle.applicationEnd}
                  </span>
                </>
              )}
            </div>
            <p className="text-xs text-cou-text-muted">{nextAction.description}</p>
          </div>

          <div className="shrink-0">
            <Link
              to={nextAction.to}
              className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-cou-blue-dark whitespace-nowrap"
            >
              <span>{nextAction.label}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      {/* 2. Admission Progress Overview (Not full, overview only) */}
      <section
        aria-label="Admission Progress Overview"
        className="overflow-hidden rounded-[4px] border border-cou-border bg-white"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cou-border px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-cou-text-main">
              Admission Progress Overview
            </h2>
            <p className="text-xs text-cou-text-muted tabular-nums">
              {completedCount} of {totalCount} steps completed ({progressPercent}%)
              {activeMilestone ? ` · Current Stage: ${activeMilestone.label}` : ''}
            </p>
          </div>

          <Link
            to={
              application
                ? `/applicant/status?applicationId=${encodeURIComponent(application.id)}`
                : '/applicant/status'
            }
            className="inline-flex items-center gap-1 text-xs font-semibold text-cou-blue hover:underline whitespace-nowrap shrink-0"
          >
            <span>Open Full Application Status</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="space-y-4 p-5">
          {applications.length > 1 && (
            <div
              role="group"
              aria-label="Select application unit overview"
              className="flex flex-wrap items-center gap-2"
            >
              <span className="text-xs font-semibold text-cou-text-muted">Viewing Unit:</span>
              {applications.map((a) => {
                const p = programsById[a.programId];
                const active = application?.id === a.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setSearchParams({ applicationId: a.id })}
                    className={`min-h-[32px] rounded-[4px] border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'border-cou-blue bg-cou-blue text-white'
                        : 'border-cou-border bg-white text-cou-text-main hover:border-cou-blue hover:text-cou-blue'
                    }`}
                  >
                    {p ? `Unit ${p.unitCode}` : a.applicationNo}
                  </button>
                );
              })}
            </div>
          )}
          {/* Thin Progress Bar */}
          <div className="h-2 w-full overflow-hidden rounded-full bg-cou-bg-page border border-cou-border/70">
            <div
              className={`h-full transition-all duration-300 ${
                completedCount === totalCount ? 'bg-cou-green' : 'bg-cou-blue'
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {/* Compact Stepper Overview */}
          <Stepper steps={overviewSteps} />

          {/* Current Stage Note & Key Application Overview */}
          <div className="flex flex-col gap-3 rounded-[4px] border border-cou-border bg-cou-bg-page/70 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-0.5">
              {activeMilestone && (
                <p className="text-xs text-cou-text-main">
                  <span className="font-semibold">{activeMilestone.label}:</span>{' '}
                  <span className="text-cou-text-muted">{activeMilestone.note}</span>
                </p>
              )}
              {application && (
                <p className="text-xs text-cou-text-muted tabular-nums">
                  Application No:{' '}
                  <span className="font-semibold text-cou-text-main">
                    {application.applicationNo}
                  </span>
                  {program ? ` · ${program.name} (Unit ${program.unitCode})` : ''}
                  {program ? ` · Fee BDT ${program.applicationFee.toLocaleString()}` : ''}
                </p>
              )}
            </div>

            {activeMilestone?.actionTo && activeMilestone.actionLabel && (
              <Link
                to={activeMilestone.actionTo}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[4px] border border-cou-blue bg-white px-3 py-1.5 text-xs font-semibold text-cou-blue hover:bg-cou-blue-light/40 whitespace-nowrap"
              >
                <span>{activeMilestone.actionLabel}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Per-unit Applications & Admit Card availability */}
      {applications.length > 0 && (
        <Card title="My Unit Applications & Admit Cards">
          <ul className="divide-y divide-cou-border">
            {applications.map((app) => {
              const appProgram = programsById[app.programId];
              const appSeatView = seatViewsByAppId[app.id];
              const appAdmitCard = admitCardsByAppId[app.id];
              const appResultView = resultsByAppId[app.id];
              const appNextAction = getNextAction(app, academicOverview.hasRecord);
              const isPaid =
                payments.some((p) => p.applicationId === app.id && p.status === 'PAID') ||
                ['CONFIRMED', 'ADMIT_CARD_ISSUED', 'SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(
                  app.status
                );
              const canOpenAdmitCard =
                isPaid &&
                (Boolean(appAdmitCard) ||
                  (appSeatView?.state === 'PUBLISHED' && Boolean(appSeatView.seat)));
              const hasPublishedResult =
                appResultView?.state === 'PUBLISHED' && Boolean(appResultView.result);

              return (
                <li
                  key={app.id}
                  className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-cou-text-main">
                        {appProgram
                          ? `${appProgram.name} (Unit ${appProgram.unitCode})`
                          : app.programId}
                      </span>
                      <StatusBadge status={app.status} />
                    </div>
                    <p className="text-xs text-cou-text-muted tabular-nums">
                      Application No: {app.applicationNo}
                      {' · '}
                      Payment: {isPaid ? 'Paid' : 'Unpaid'}
                      {' · '}
                      Seat Plan:{' '}
                      {appSeatView?.state === 'PUBLISHED'
                        ? `Published (Room ${appSeatView.seat?.roomNumber}, Seat ${appSeatView.seat?.seatNumber})`
                        : 'Pending publication'}
                      {hasPublishedResult && appResultView.result
                        ? ` · Result: ${appResultView.result.passStatus} (${appResultView.result.totalMarks}/${appResultView.result.maxTotalMarks})`
                        : ''}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Link
                      to={appNextAction.to}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[4px] border border-cou-blue bg-white px-3 py-1.5 text-xs font-semibold text-cou-blue hover:bg-cou-blue-light/40 whitespace-nowrap"
                    >
                      <span>{appNextAction.label}</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>

                    {canOpenAdmitCard && (
                      <Link
                        to={`/applicant/admit-card?applicationId=${encodeURIComponent(app.id)}`}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[4px] bg-cou-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-cou-blue-dark whitespace-nowrap"
                      >
                        <IdCard className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Admit Card</span>
                      </Link>
                    )}

                    <Link
                      to={`/applicant/status?applicationId=${encodeURIComponent(app.id)}`}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[4px] border border-cou-border bg-white px-3 py-1.5 text-xs font-semibold text-cou-text-main hover:bg-cou-bg-page whitespace-nowrap"
                    >
                      <span>View Status</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-cou-border pt-3 text-xs">
            <span className="text-cou-text-muted">
              Want to apply for another eligible unit? Your saved profile and documents carry forward automatically.
            </span>
            <Link
              to="/applicant/eligibility"
              className="inline-flex items-center gap-1 font-semibold text-cou-blue hover:underline whitespace-nowrap"
            >
              <span>Apply to Another Unit</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </Card>
      )}

      {/* 3. Academic Info & 4. Short Notices */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* Academic Information (SSC & HSC Roll, Board, GPA) */}
        <Card title="Academic Information" className="lg:col-span-7">
          {academicOverview.hasRecord ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-[4px] border border-cou-border bg-cou-bg-page/60 p-4">
                  <div className="mb-2 flex items-center gap-2 border-b border-cou-border pb-2">
                    <GraduationCap className="h-4 w-4 text-cou-blue" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-cou-text-main">SSC Details</h3>
                  </div>
                  <dl>
                    <InfoRow label="Roll" value={academicOverview.sscRoll} />
                    <InfoRow label="Board" value={academicOverview.sscBoard} tabular={false} />
                    <InfoRow label="GPA" value={academicOverview.sscGpa} />
                  </dl>
                </div>

                <div className="rounded-[4px] border border-cou-border bg-cou-bg-page/60 p-4">
                  <div className="mb-2 flex items-center gap-2 border-b border-cou-border pb-2">
                    <GraduationCap className="h-4 w-4 text-cou-blue" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-cou-text-main">HSC Details</h3>
                  </div>
                  <dl>
                    <InfoRow label="Roll" value={academicOverview.hscRoll} />
                    <InfoRow label="Board" value={academicOverview.hscBoard} tabular={false} />
                    <InfoRow label="GPA" value={academicOverview.hscGpa} />
                  </dl>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-cou-border pt-3">
                <p className="text-xs text-cou-text-muted">
                  Verified academic records determine your eligible admission units.
                </p>
                <Link
                  to="/applicant/eligibility"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-cou-blue hover:underline whitespace-nowrap"
                >
                  <span>View Eligibility &amp; Academic Details</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          ) : (
            <EmptyState
              title="Academic information not verified yet"
              description="Provide your SSC and HSC roll number, board, and GPA to verify eligibility and unlock unit selection."
              action={
                <Link
                  to="/applicant/eligibility"
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark"
                >
                  <span>Verify Academic Info</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              }
            />
          )}
        </Card>

        {/* Short Notices */}
        <Card title="Short Notices" className="lg:col-span-5">
          {notices.length === 0 ? (
            <EmptyState
              title="No notices published yet"
              description="Short admission notices and announcements from the university will appear here."
            />
          ) : (
            <div className="space-y-3">
              <ul className="divide-y divide-cou-border">
                {notices.slice(0, 4).map((notice) => (
                  <li key={notice.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-cou-text-muted tabular-nums">
                          <span className="inline-flex items-center gap-1 font-medium text-cou-text-main">
                            <Calendar className="h-3 w-3 text-cou-blue" aria-hidden="true" />
                            {notice.publishedDate}
                          </span>
                          {notice.category && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{notice.category}</span>
                            </>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-cou-text-main leading-snug">
                          {notice.title}
                        </p>
                        {notice.summary && (
                          <p className="line-clamp-2 text-xs text-cou-text-muted">
                            {notice.summary}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setActiveNotice(notice)}
                        className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-[4px] border border-cou-border bg-white px-2.5 py-1 text-[11px] font-semibold text-cou-text-main hover:bg-cou-bg-page cursor-pointer"
                      >
                        <Eye className="h-3 w-3 text-cou-blue" aria-hidden="true" />
                        <span>View</span>
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="border-t border-cou-border pt-3 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1 text-cou-text-muted">
                  <Megaphone className="h-3.5 w-3.5 text-cou-blue" aria-hidden="true" />
                  <span>Showing latest {Math.min(notices.length, 4)} notices</span>
                </span>
                <Link
                  to="/#notices"
                  className="font-semibold text-cou-blue hover:underline whitespace-nowrap"
                >
                  All Public Notices →
                </Link>
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Account Notifications (existing interactive notifications) */}
      <Card title="Recent Account Notifications">
        {notifications.length === 0 ? (
          <EmptyState
            title="No notifications"
            description="Updates on your application submission, document checks, and results will appear here."
          />
        ) : (
          <div className="space-y-3">
            <ul className="divide-y divide-cou-border">
              {notifications.slice(0, 5).map((item) => (
                <li key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => void handleOpenNotification(item)}
                    className={`flex w-full items-start justify-between gap-3 rounded-[4px] p-2.5 text-left transition-colors cursor-pointer ${
                      item.isRead
                        ? 'bg-white hover:bg-cou-bg-page'
                        : 'bg-cou-blue-light/40 hover:bg-cou-blue-light/65'
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Bell
                        className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                          item.isRead ? 'text-cou-text-muted' : 'text-cou-blue'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-cou-text-main">{item.title}</p>
                        <p className="mt-0.5 text-xs text-cou-text-muted">{item.message}</p>
                      </div>
                    </div>
                    <time
                      dateTime={item.createdAt}
                      className="shrink-0 text-[11px] text-cou-text-muted tabular-nums"
                    >
                      {formatShortDate(item.createdAt)}
                    </time>
                  </button>
                </li>
              ))}
            </ul>

            <div className="border-t border-cou-border pt-3 flex items-center justify-end text-xs">
              <Link
                to="/applicant/notifications"
                className="font-semibold text-cou-blue hover:underline whitespace-nowrap"
              >
                All Account Notifications →
              </Link>
            </div>
          </div>
        )}
      </Card>

      {/* Notice Details Modal */}
      <Modal
        open={Boolean(activeNotice)}
        onClose={() => setActiveNotice(null)}
        title={activeNotice?.title ?? 'Notice Details'}
        size="md"
        footer={
          activeNotice ? (
            <div className="flex w-full flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setActiveNotice(null)}
              >
                Close
              </Button>
              <a
                href={noticePdfUrls[activeNotice.id] ?? '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[4px] border border-cou-border bg-white px-4 py-2 text-xs font-semibold text-cou-text-main hover:bg-cou-bg-page"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open PDF</span>
              </a>
              <a
                href={noticePdfUrls[activeNotice.id] ?? '#'}
                download={getNoticePdfFileName(activeNotice)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[4px] bg-cou-blue px-4 py-2 text-xs font-semibold text-white hover:bg-cou-blue-dark"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download Circular</span>
              </a>
            </div>
          ) : null
        }
      >
        {activeNotice && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-cou-text-muted tabular-nums">
              <span>Published: {activeNotice.publishedDate}</span>
              {activeNotice.category && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Category: {activeNotice.category}</span>
                </>
              )}
              {activeNotice.pdfLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Format: {activeNotice.pdfLabel}</span>
                </>
              )}
            </div>
            <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4 text-sm leading-relaxed text-cou-text-main">
              {activeNotice.summary ||
                'Official admission circular published by the Comilla University Admission Office.'}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
