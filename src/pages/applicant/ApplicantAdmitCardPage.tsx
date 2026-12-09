import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Printer, User as UserIcon } from 'lucide-react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  EmptyState,
  ErrorState,
  InfoRow,
  LoadingState,
  PortalLogo,
  StatusBadge,
} from '../../components';
import { isApiMode } from '../../config/dataSource';
import type { AdmissionCycle, Application, Program } from '../../data/types';
import {
  admitCardService,
  type ApplicantAdmitCardView,
} from '../../services/admitCardService';
import { applicantProfileService } from '../../services/applicantProfileService';
import { applicationService } from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { paymentService } from '../../services/paymentService';
import { programService } from '../../services/programService';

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

function getLockTarget(application: Application | null): {
  to: string;
  label: string;
  description: string;
} {
  if (!application) {
    return {
      to: '/applicant/eligibility',
      label: 'Check Eligibility & Apply',
      description:
        'Complete eligibility check, submit your application, verify documents, and pay the application fee before accessing your Admit Card.',
    };
  }
  switch (application.status) {
    case 'DRAFT':
      return {
        to: '/applicant/application',
        label: 'Complete Application',
        description:
          'Your application is still in Draft status. Submit your application and complete document verification and fee payment first.',
      };
    case 'SUBMITTED':
    case 'DOC_EXCEPTION':
    case 'DOCUMENTS_REJECTED':
      return {
        to: '/applicant/documents',
        label: 'Go to Documents',
        description:
          'Your photo and signature must be verified before fee payment and Admit Card generation.',
      };
    case 'DOCUMENTS_VERIFIED':
    case 'PAYMENT_PENDING':
    case 'PAYMENT_FAILED':
      return {
        to: '/applicant/payment',
        label: 'Complete Fee Payment',
        description:
          'Your application fee payment must be confirmed before an Admit Card can be issued.',
      };
    default:
      return {
        to: '/applicant/dashboard',
        label: 'Back to Dashboard',
        description: 'Complete earlier admission steps first.',
      };
  }
}

export function ApplicantAdmitCardPage() {
  const mountedRef = useRef(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [application, setApplication] = useState<Application | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [cardView, setCardView] = useState<ApplicantAdmitCardView | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      document.body.classList.remove('aams-printing-admit-card');
    };
  }, []);

  const loadAdmitCard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [currentUser, activeCycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      if (!mountedRef.current) return;
      if (!currentUser) {
        setError('Unable to load your user session.');
        setLoading(false);
        return;
      }

      setCycle(activeCycle);
      const applicant = await applicantProfileService.getApplicantByUserId(currentUser.id);
      if (!mountedRef.current) return;
      if (!applicant) {
        setApplication(null);
        setProgram(null);
        setCardView(null);
        setLoading(false);
        return;
      }

      // Note: applicationService remains local until B4; in api mode, prefer server-returned
      // cardView metadata (or paymentSummary when CONFIRMED and awaiting admit card issuance).
      const [localApp, myCard] = await Promise.all([
        activeCycle
          ? applicationService.getMyApplication(applicant.id, activeCycle.id)
          : applicationService.getMyApplication(applicant.id),
        admitCardService.getMyAdmitCard(applicant.id),
      ]);
      if (!mountedRef.current) return;

      if (myCard) {
        setCardView(myCard);
        setApplication(myCard.application);
        setProgram(myCard.program as Program);
        setCycle(myCard.cycle);
        setLoading(false);
        return;
      }

      setCardView(null);
      let resolvedApp = localApp;
      let resolvedProgram: Program | null = null;

      if (isApiMode() && !resolvedApp) {
        try {
          const payments = await paymentService.getMyPayments(applicant.id);
          const latestPayment = payments[0];
          if (latestPayment) {
            const summary = await paymentService.getPaymentSummary(latestPayment.applicationId);
            if (!mountedRef.current) return;
            resolvedApp = summary.application;
            resolvedProgram = summary.program as Program;
            setCycle(summary.cycle);
          }
        } catch {
          // Keep null if no server application/payment exists yet
        }
      }

      setApplication(resolvedApp);
      if (resolvedProgram) {
        setProgram(resolvedProgram);
      } else if (resolvedApp) {
        const prog = await programService.getProgramById(resolvedApp.programId);
        if (mountedRef.current) setProgram(prog);
      } else {
        setProgram(null);
      }
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load admit card.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAdmitCard();
  }, [loadAdmitCard]);

  const handlePrint = () => {
    document.body.classList.add('aams-printing-admit-card');
    const cleanup = () => {
      document.body.classList.remove('aams-printing-admit-card');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 800);
  };

  if (loading) {
    return <LoadingState rows={5} label="Loading admit card..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadAdmitCard()} />;
  }

  const confirmedOrLater = Boolean(
    application &&
      ['CONFIRMED', 'ADMIT_CARD_ISSUED', 'SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(
        application.status
      )
  );

  if (!application || !confirmedOrLater) {
    const lock = getLockTarget(application);
    return (
      <div className="mx-auto max-w-[1040px] space-y-6">
        <header className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'Admit Card' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Admit Card
          </h1>
        </header>

        <Card banner="Admit Card Locked">
          <EmptyState
            title="Admit card is not available yet"
            description={lock.description}
            action={
              <Link
                to={lock.to}
                className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark"
              >
                <span>{lock.label}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  if (!cardView) {
    return (
      <div className="mx-auto max-w-[1040px] space-y-6">
        <header className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'Admit Card' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Admit Card
          </h1>
          <p className="text-sm text-cou-text-muted">
            Application {application.applicationNo}
            {program ? ` · ${program.name}` : ''}
          </p>
        </header>

        <Alert
          variant="info"
          title="Admit Card Pending Issuance"
          message="Admit card will be available after the admission office issues it"
        />

        <Card banner="Confirmed Application Summary">
          <dl>
            <InfoRow label="Application Number" value={application.applicationNo} />
            <InfoRow
              label="Admission Unit"
              value={program ? `${program.name} (Unit ${program.unitCode})` : application.programId}
              tabular={false}
            />
            <InfoRow
              label="Admission Cycle"
              value={cycle?.name ?? application.cycleId}
            />
            <InfoRow
              label="Application Status"
              value={<StatusBadge status={application.status} />}
              tabular={false}
            />
            {program && (
              <InfoRow
                label="Tentative Exam Schedule"
                value={`${program.examDate} · ${program.examTime}`}
              />
            )}
          </dl>
        </Card>
      </div>
    );
  }

  const printSheetParams = new URLSearchParams({
    cycle: cardView.cycle.name,
    unit: cardView.program.unitCode,
    roll: cardView.admitCard.rollNumber,
    name: cardView.applicantName,
    father: cardView.fatherName,
    dateTime: `${cardView.admitCard.examDate}, ${cardView.admitCard.examTime}`,
    examHall: cardView.seat
      ? `Room ${cardView.seat.roomNumber}, ${cardView.seat.buildingName}`
      : 'To be announced',
  });
  if (cardView.photoUrl) {
    printSheetParams.set('photoUrl', cardView.photoUrl);
  }
  const printSheetHref = `/admit-card.html?${printSheetParams.toString()}`;

  return (
    <div className="mx-auto max-w-[920px] space-y-6 pb-20 md:pb-0">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between aams-no-print">
        <div className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'Admit Card' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Admit Card
          </h1>
          <p className="text-sm text-cou-text-muted">
            Print or save your Admit Card as a PDF and bring it to the examination hall.
          </p>
        </div>

        <div className="hidden md:flex items-center gap-3">
          <a
            href={printSheetHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] items-center gap-2 rounded-[4px] border border-cou-border bg-white px-4 py-2 text-sm font-semibold text-cou-text-main hover:bg-cou-bg-muted"
          >
            <Printer className="h-4 w-4 text-cou-blue" aria-hidden="true" />
            <span>A4 Print Sheet</span>
          </a>
          <Button type="button" variant="primary-blue" onClick={handlePrint}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Print / Download PDF</span>
          </Button>
        </div>
      </header>

      {/* Printable Admit Card Preview */}
      <article
        aria-label="Admission Test Admit Card"
        className="aams-print-admit-card-root rounded-[4px] border border-cou-border bg-white p-4 sm:p-6 space-y-5"
      >
        {/* Header */}
        <div className="flex flex-col gap-4 border-b-2 border-cou-blue pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <PortalLogo className="h-11 w-11 shrink-0" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-cou-blue">
                {cardView.portalTitle}
              </p>
              <h2 className="text-lg font-bold tracking-tight text-cou-text-main">
                ADMISSION TEST ADMIT CARD
              </h2>
              <p className="text-xs text-cou-text-muted tabular-nums">
                {cardView.labels.cycle}: {cardView.cycle.name}
              </p>
            </div>
          </div>

          <div className="rounded-[4px] border border-cou-blue bg-cou-blue-light/50 px-4 py-2.5 text-left sm:text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-cou-blue-dark">
              {cardView.labels.rollNumber}
            </p>
            <p className="text-2xl font-extrabold tracking-wider text-cou-text-main tabular-nums">
              {cardView.admitCard.rollNumber}
            </p>
          </div>
        </div>

        {/* Applicant details + Photo */}
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-12 sm:items-start">
          <div className="sm:col-span-8">
            <dl className="divide-y divide-cou-border rounded-[4px] border border-cou-border px-3.5">
              <InfoRow
                label={cardView.labels.applicantName}
                value={cardView.applicantName}
                tabular={false}
              />
              <InfoRow
                label={cardView.labels.fatherName}
                value={cardView.fatherName}
                tabular={false}
              />
              <InfoRow
                label={cardView.labels.applicationNo}
                value={cardView.application.applicationNo}
              />
              <InfoRow
                label={cardView.labels.unit}
                value={`${cardView.program.name} (Unit ${cardView.program.unitCode})`}
                tabular={false}
              />
              <InfoRow
                label={cardView.labels.examDate}
                value={cardView.admitCard.examDate}
              />
              <InfoRow
                label={cardView.labels.examTime}
                value={cardView.admitCard.examTime}
              />
              <InfoRow
                label={cardView.labels.issuedAt}
                value={formatDateTime(cardView.admitCard.issuedAt)}
              />
            </dl>
          </div>

          <div className="sm:col-span-4 flex flex-col items-center justify-center rounded-[4px] border border-cou-border bg-cou-bg-page p-3">
            {cardView.photoDataUrl ? (
              <img
                src={cardView.photoDataUrl}
                alt={`${cardView.applicantName} passport photograph`}
                className="h-40 w-32 rounded-[4px] border border-cou-border bg-white object-cover"
              />
            ) : (
              <div className="flex h-40 w-32 flex-col items-center justify-center gap-1.5 rounded-[4px] border border-dashed border-cou-border bg-white text-center text-xs text-cou-text-muted">
                <UserIcon className="h-8 w-8 opacity-50" aria-hidden="true" />
                <span>Verified Photo</span>
              </div>
            )}
            <p className="mt-2 text-[11px] font-medium text-cou-text-muted">
              Applicant Photograph
            </p>
          </div>
        </div>

        {/* Exam Center & Seat Section (strictly only when published) */}
        <div className="rounded-[4px] border border-cou-border bg-cou-bg-page/60 p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-cou-text-main">
              {cardView.labels.examCenter} &amp; Seat Assignment
            </h3>
            <StatusBadge status={cardView.seat ? 'PUBLISHED' : 'NOT_ALLOCATED'} />
          </div>

          {cardView.seat ? (
            <dl className="divide-y divide-cou-border rounded-[4px] border border-cou-border bg-white px-3.5">
              <InfoRow
                label={cardView.labels.examCenter}
                value={`${cardView.seat.centerName} (${cardView.seat.centerCode})`}
                tabular={false}
              />
              <InfoRow
                label="Center Address"
                value={cardView.seat.centerAddress}
                tabular={false}
              />
              <InfoRow
                label={cardView.labels.seatDetails}
                value={`${cardView.seat.buildingName} · Room ${cardView.seat.roomNumber} (${cardView.seat.floor}) · Seat ${cardView.seat.seatNumber}`}
              />
            </dl>
          ) : (
            <p className="text-xs text-cou-text-muted">
              Seat will be published later
            </p>
          )}
        </div>

        {/* Exam Instructions */}
        <div className="space-y-2 border-t border-cou-border pt-4">
          <h3 className="text-sm font-bold text-cou-text-main">
            {cardView.labels.instructionsTitle}
          </h3>
          <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-cou-text-muted">
            {cardView.instructions.map((instruction, index) => (
              <li key={index}>{instruction}</li>
            ))}
          </ol>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-cou-border pt-3 text-[11px] text-cou-text-muted">
          <span>{cardView.prototypeNote}</span>
          <span className="tabular-nums">
            Roll: {cardView.admitCard.rollNumber} · App: {cardView.application.applicationNo}
          </span>
        </footer>
      </article>

      {/* Sticky mobile bottom action bar (<768px) */}
      <div className="aams-no-print fixed inset-x-0 bottom-0 z-30 border-t border-cou-border bg-white px-4 py-3 shadow-lg md:hidden">
        <Button
          type="button"
          variant="primary-blue"
          onClick={handlePrint}
          className="min-h-[44px] w-full"
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          <span>Print / Download PDF</span>
        </Button>
      </div>
    </div>
  );
}
