import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Eye, IdCard, RotateCcw } from 'lucide-react';
import { isApiMode } from '../../config/dataSource';
import type {
  AcademicRecord,
  AdmissionCycle,
  ApplicantVerificationRecord,
  Application,
  Payment,
  Program,
} from '../../data/types';
import {
  Breadcrumb,
  Card,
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
import {
  buildLiveApplicationMilestones,
  buildPreviewMilestones,
  JOURNEY_PREVIEW_OPTIONS,
  type JourneyPreviewStage,
} from '../../services/applicationJourney';
import { applicationService, getNextAction } from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { documentService, type DocumentChecklistItem } from '../../services/documentService';
import { paymentService } from '../../services/paymentService';
import { programService } from '../../services/programService';
import { resultService, type ApplicantResultView } from '../../services/resultService';
import { seatPlanService, type ApplicantSeatView } from '../../services/seatPlanService';

export function ApplicantStatusPage() {
  const mountedRef = useRef(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAppId = searchParams.get('applicationId') ?? undefined;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [academicRecord, setAcademicRecord] = useState<AcademicRecord | null>(null);
  const [verification, setVerification] = useState<ApplicantVerificationRecord | null>(null);
  const [applications, setApplications] = useState<Application[]>([]);
  const [programsById, setProgramsById] = useState<Record<string, Program>>({});
  const [application, setApplication] = useState<Application | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [checklist, setChecklist] = useState<DocumentChecklistItem[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [admitCardView, setAdmitCardView] = useState<ApplicantAdmitCardView | null>(null);
  const [seatView, setSeatView] = useState<ApplicantSeatView | null>(null);
  const [resultView, setResultView] = useState<ApplicantResultView | null>(null);

  const [previewStage, setPreviewStage] = useState<JourneyPreviewStage>('LIVE');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [currentUser, activeCycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      if (!mountedRef.current) return;
      if (!currentUser) {
        setError('Unable to load your account session.');
        setLoading(false);
        return;
      }

      setCycle(activeCycle);
      const applicant = await applicantProfileService.getApplicantByUserId(currentUser.id);
      if (!mountedRef.current) return;

      if (!applicant) {
        setLoading(false);
        return;
      }

      const [record, serverVerification, apps, paymentList] = await Promise.all([
        academicRecordService.getMyAcademicRecord(applicant.id),
        isApiMode()
          ? academicDatasetClientService.getMyVerification().catch(() => null)
          : Promise.resolve(null),
        activeCycle
          ? applicationService.getApplicationsByApplicant(applicant.id, activeCycle.id)
          : applicationService.getApplicationsByApplicant(applicant.id),
        paymentService.getMyPayments(applicant.id).catch(() => []),
      ]);
      const app =
        (requestedAppId ? apps.find((a) => a.id === requestedAppId) : undefined) ??
        apps.find((a) => a.status !== 'DRAFT') ??
        apps[0] ??
        null;

      const [admitCard, seat, result] = await Promise.all([
        admitCardService.getMyAdmitCard(applicant.id, app?.id).catch(() => null),
        seatPlanService.getMySeat(applicant.id, app?.id).catch(() => null),
        resultService.getMyResult(applicant.id, app?.id).catch(() => null),
      ]);

      if (!mountedRef.current) return;

      setAcademicRecord(record);
      setVerification(serverVerification);
      setApplications(apps);
      setApplication(app);
      setPayments(paymentList);
      setAdmitCardView(admitCard);
      setSeatView(seat);
      setResultView(result);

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
        if (!mountedRef.current) return;
        setProgram(progMap[app.programId] ?? null);
        setChecklist(docs);
      } else {
        setProgram(null);
        setChecklist([]);
      }

      setLoading(false);
    } catch {
      if (mountedRef.current) {
        setError('Failed to load application status roadmap.');
        setLoading(false);
      }
    }
  }, [requestedAppId]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const liveMilestones = useMemo(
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

  const displayedMilestones = useMemo(
    () =>
      previewStage === 'LIVE'
        ? liveMilestones
        : buildPreviewMilestones(previewStage),
    [previewStage, liveMilestones]
  );

  const preferredPreviewNodeId = useMemo(() => {
    switch (previewStage) {
      case 'ELIGIBILITY':
        return 'eligibility';
      case 'APPLICATION':
        return 'application';
      case 'DOCUMENTS':
      case 'DOC_ERROR':
        return 'documents';
      case 'PAYMENT':
        return 'payment';
      case 'CONFIRMED':
        return 'confirmed';
      case 'ADMIT_CARD':
        return 'admit-card';
      case 'SEAT_PLAN':
        return 'seat-plan';
      case 'RESULT':
        return 'result';
      case 'LIVE':
      default:
        return undefined;
    }
  }, [previewStage]);

  if (loading) {
    return <LoadingState rows={5} label="Loading application status roadmap..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadStatus()} />;
  }

  const hasAcademicRecord = Boolean(academicRecord || verification);
  const nextAction = getNextAction(application, hasAcademicRecord);
  const completedCount = displayedMilestones.filter((m) => m.status === 'completed').length;
  const progressPct = Math.round((completedCount / displayedMilestones.length) * 100);

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'Application Status' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Application Status
          </h1>
          <p className="text-sm text-cou-text-muted tabular-nums">
            {cycle
              ? `Cycle ${cycle.name} · Track all 8 milestones from eligibility through final result`
              : 'Track all 8 admission milestones from eligibility through final result'}
          </p>
        </div>

        <Link
          to={nextAction.to}
          className="inline-flex min-h-[44px] md:min-h-[40px] items-center justify-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark whitespace-nowrap shrink-0"
        >
          <span>{nextAction.label}</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </header>

      {applications.length > 1 && (
        <div
          role="group"
          aria-label="Select application unit"
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-xs font-semibold text-cou-text-muted">Unit Application:</span>
          {applications.map((a) => {
            const p = programsById[a.programId];
            const active = application?.id === a.id;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => setSearchParams({ applicationId: a.id })}
                className={`min-h-[34px] rounded-[4px] border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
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

      {/* Stage Preview Switcher + Overall Progress Strip */}
      <section
        aria-label="Status mode and stage switcher"
        className="rounded-[4px] border border-cou-border bg-white p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-cou-text-main">
            <Eye className="h-4 w-4 text-cou-blue" aria-hidden="true" />
            <span>Interactive Stage Preview</span>
            <span className="font-normal text-cou-text-muted">
              — bound to your live record, or preview any stage below
            </span>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-cou-text-main tabular-nums">
              {progressPct}% Complete ({completedCount}/{displayedMilestones.length})
            </span>
            {previewStage !== 'LIVE' && (
              <button
                type="button"
                onClick={() => setPreviewStage('LIVE')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-cou-blue-dark hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset to Live Status
              </button>
            )}
          </div>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full bg-cou-green transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div
          role="group"
          aria-label="Preview admission stage"
          className="flex flex-wrap gap-1.5"
        >
          {JOURNEY_PREVIEW_OPTIONS.map((opt) => {
            const active = previewStage === opt.id;
            const isDocErr = opt.id === 'DOC_ERROR';
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPreviewStage(opt.id)}
                aria-pressed={active}
                className={`min-h-[34px] rounded-[4px] border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? isDocErr
                      ? 'border-cou-red bg-cou-red text-white'
                      : 'border-cou-blue bg-cou-blue text-white'
                    : 'border-cou-border bg-cou-bg-page text-cou-text-muted hover:border-slate-300 hover:text-cou-text-main'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Winding S-Curve SVG Progress Tracker */}
      <WindingStatusTracker
        milestones={displayedMilestones}
        defaultSelectedId={preferredPreviewNodeId}
      />

      {/* Live Application Summary & Milestone Checklist Table */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        <Card title="Live Application Summary" className="lg:col-span-5">
          {application ? (
            <div className="space-y-4">
              <dl>
                <InfoRow label="Application Number" value={application.applicationNo} />
                <InfoRow
                  label="Admission Unit"
                  value={
                    program
                      ? `${program.name} (Unit ${program.unitCode})`
                      : application.programId
                  }
                  tabular={false}
                />
                <InfoRow
                  label="Official Status"
                  value={<StatusBadge status={application.status} />}
                  tabular={false}
                />
                {admitCardView && (
                  <InfoRow label="Roll Number" value={admitCardView.admitCard.rollNumber} />
                )}
                {seatView?.state === 'PUBLISHED' && seatView.seat && (
                  <InfoRow
                    label="Exam Seat"
                    value={`${seatView.seat.buildingName}, Room ${seatView.seat.roomNumber} · Seat #${seatView.seat.seatNumber}`}
                    tabular={false}
                  />
                )}
                {resultView?.result && (
                  <InfoRow
                    label="Published Score"
                    value={`${resultView.result.totalMarks}/${resultView.result.maxTotalMarks} (${resultView.result.passStatus})`}
                  />
                )}
              </dl>

              {(Boolean(admitCardView) ||
                (seatView?.state === 'PUBLISHED' && Boolean(seatView.seat))) &&
                (payments.some((p) => p.applicationId === application.id && p.status === 'PAID') ||
                  [
                    'CONFIRMED',
                    'ADMIT_CARD_ISSUED',
                    'SEAT_ASSIGNED',
                    'RESULT_PUBLISHED',
                  ].includes(application.status)) && (
                  <div className="border-t border-cou-border pt-3">
                    <Link
                      to={`/applicant/admit-card?applicationId=${encodeURIComponent(application.id)}`}
                      className="inline-flex min-h-[38px] items-center gap-2 rounded-[4px] bg-cou-blue px-3.5 py-2 text-xs font-semibold text-white hover:bg-cou-blue-dark"
                    >
                      <IdCard className="h-4 w-4" aria-hidden="true" />
                      <span>Admit Card</span>
                    </Link>
                  </div>
                )}
            </div>
          ) : (
            <div className="space-y-2 py-2">
              <p className="text-sm font-medium text-cou-text-main">
                No application submitted yet
              </p>
              <p className="text-xs text-cou-text-muted">
                {nextAction.description}
              </p>
            </div>
          )}
        </Card>

        <Card title="Milestone Breakdown" className="lg:col-span-7">
          <ol className="divide-y divide-cou-border">
            {displayedMilestones.map((m) => (
              <li
                key={`breakdown-${m.id}`}
                className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold tabular-nums ${
                      m.status === 'completed'
                        ? 'bg-cou-green-light text-cou-green'
                        : m.status === 'current'
                          ? 'bg-cou-blue-light text-cou-blue-dark'
                          : m.status === 'error'
                            ? 'bg-cou-red-light text-cou-red'
                            : 'bg-slate-100 text-slate-400'
                    }`}
                  >
                    {m.status === 'completed' ? (
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      m.stepNumber
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-cou-text-main">
                      {m.label}
                    </p>
                    <p className="text-xs text-cou-text-muted">{m.note}</p>
                  </div>
                </div>
                <span
                  className={`shrink-0 text-[11px] font-semibold whitespace-nowrap tabular-nums ${
                    m.status === 'completed'
                      ? 'text-cou-green'
                      : m.status === 'current'
                        ? 'text-cou-blue-dark'
                        : m.status === 'error'
                          ? 'text-cou-red'
                          : 'text-slate-400'
                  }`}
                >
                  {m.statusLabel}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </div>
  );
}
