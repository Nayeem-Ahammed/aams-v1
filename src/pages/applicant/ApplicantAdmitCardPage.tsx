import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Download, User as UserIcon } from 'lucide-react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  EmptyState,
  ErrorState,
  InfoRow,
  LoadingState,
  StatusBadge,
  useToast,
} from '../../components';
import { isApiMode } from '../../config/dataSource';
import type { AdmissionCycle, Application, Payment, Program } from '../../data/types';
import {
  admitCardService,
  type ApplicantAdmitCardView,
} from '../../services/admitCardService';
import { applicantProfileService } from '../../services/applicantProfileService';
import { applicationService } from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { documentService } from '../../services/documentService';
import { paymentService } from '../../services/paymentService';
import { programService } from '../../services/programService';
import {
  ADMIT_CARD_BENGALI_INSTRUCTIONS,
  downloadAdmitCardPdf,
} from '../../utils/admitCardPdf';

const COU_LOGO_URL = '/assets/aistudio/cou-logo_1054cf99.png';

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
  const appQuery = `?applicationId=${encodeURIComponent(application.id)}`;
  switch (application.status) {
    case 'DRAFT':
      return {
        to: `/applicant/application${appQuery}`,
        label: 'Complete Application',
        description:
          'Your application is still in Draft status. Submit your application and complete document verification and fee payment first.',
      };
    case 'SUBMITTED':
    case 'DOC_EXCEPTION':
    case 'DOCUMENTS_REJECTED':
      return {
        to: `/applicant/documents${appQuery}`,
        label: 'Go to Documents',
        description:
          'Your photo and signature must be verified before fee payment and Admit Card access.',
      };
    case 'DOCUMENTS_VERIFIED':
    case 'PAYMENT_PENDING':
    case 'PAYMENT_FAILED':
      return {
        to: `/applicant/payment${appQuery}`,
        label: 'Complete Fee Payment',
        description:
          'Your application fee payment must be completed before an Admit Card can be accessed.',
      };
    default:
      return {
        to: `/applicant/dashboard${appQuery}`,
        label: 'Back to Dashboard',
        description: 'Complete earlier admission steps first.',
      };
  }
}

function isApplicationPaid(app: Application | null, payments: Payment[]): boolean {
  if (!app) return false;
  if (payments.some((p) => p.applicationId === app.id && p.status === 'PAID')) {
    return true;
  }
  return ['CONFIRMED', 'ADMIT_CARD_ISSUED', 'SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(
    app.status
  );
}

export function ApplicantAdmitCardPage() {
  const toast = useToast();
  const mountedRef = useRef(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAppId = searchParams.get('applicationId') ?? undefined;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [applications, setApplications] = useState<Application[]>([]);
  const [programsById, setProgramsById] = useState<Record<string, Program>>({});
  const [payments, setPayments] = useState<Payment[]>([]);
  const [application, setApplication] = useState<Application | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [cardView, setCardView] = useState<ApplicantAdmitCardView | null>(null);
  const [extraMeta, setExtraMeta] = useState<{
    motherName?: string;
    quota?: string;
    photoUrl?: string | null;
    signatureUrl?: string | null;
  }>({});
  const [logoLoadError, setLogoLoadError] = useState(false);
  const [pdfGenerating, setPdfGenerating] = useState(false);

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
        setApplications([]);
        setApplication(null);
        setProgram(null);
        setCardView(null);
        setLoading(false);
        return;
      }

      const [localApps, paymentList, allCards] = await Promise.all([
        activeCycle
          ? applicationService.getApplicationsByApplicant(applicant.id, activeCycle.id)
          : applicationService.getApplicationsByApplicant(applicant.id),
        paymentService.getMyPayments(applicant.id).catch(() => []),
        admitCardService.getMyAdmitCards(applicant.id).catch(() => []),
      ]);
      if (!mountedRef.current) return;

      setApplications(localApps);
      setPayments(paymentList);

      const progEntries = await Promise.all(
        Array.from(new Set(localApps.map((a) => a.programId))).map(async (pid) => {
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

      const readyCard = allCards.find((c) => Boolean(c.isSeatPublished && c.seat && c.isPaid));
      const issuedCard = allCards.find((c) => Boolean(c.admitCard && c.isPaid));
      const matchedCard = requestedAppId
        ? allCards.find((c) => c.application.id === requestedAppId) ?? null
        : readyCard ?? issuedCard ?? allCards[0] ?? null;

      let resolvedApp =
        (requestedAppId
          ? localApps.find((a) => a.id === requestedAppId)
          : undefined) ??
        matchedCard?.application ??
        localApps.find(
          (a) =>
            a.status === 'SEAT_ASSIGNED' ||
            a.status === 'ADMIT_CARD_ISSUED' ||
            a.status === 'RESULT_PUBLISHED' ||
            a.status === 'CONFIRMED'
        ) ??
        localApps[0] ??
        null;

      const hydrateCardMeta = async (view: ApplicantAdmitCardView) => {
        let resolvedPhoto =
          view.photoDataUrl || view.photoUrl || applicant.profilePhotoDataUrl || null;
        let resolvedSignature = view.signatureDataUrl || null;

        if (!resolvedPhoto || !resolvedSignature) {
          try {
            const checklist = await documentService.getDocumentChecklist(view.application.id);
            const photoItem = checklist.find((item) => item.docType === 'PHOTO');
            const sigItem = checklist.find((item) => item.docType === 'SIGNATURE');
            if (!resolvedPhoto) {
              resolvedPhoto =
                photoItem?.previewDataUrl ?? photoItem?.document?.previewDataUrl ?? null;
            }
            if (!resolvedSignature) {
              resolvedSignature =
                sigItem?.previewDataUrl ?? sigItem?.document?.previewDataUrl ?? null;
            }
          } catch {
            // Keep available preview URLs
          }
        }

        if (!mountedRef.current) return;
        setExtraMeta({
          motherName:
            view.motherName ||
            view.application.formSnapshot?.motherName ||
            applicant.motherName ||
            '—',
          quota:
            view.quota ||
            view.application.formSnapshot?.quota ||
            applicant.quota ||
            'General',
          photoUrl: resolvedPhoto,
          signatureUrl: resolvedSignature,
        });
      };

      if (matchedCard && (!resolvedApp || matchedCard.application.id === resolvedApp.id)) {
        setCardView(matchedCard);
        setApplication(matchedCard.application);
        setProgram(matchedCard.program as Program);
        setCycle(matchedCard.cycle);
        await hydrateCardMeta(matchedCard);
        if (mountedRef.current) setLoading(false);
        return;
      }

      const singleCard = resolvedApp
        ? await admitCardService.getMyAdmitCard(applicant.id, resolvedApp.id).catch(() => null)
        : await admitCardService.getMyAdmitCard(applicant.id).catch(() => null);
      if (!mountedRef.current) return;

      if (singleCard && (!resolvedApp || singleCard.application.id === resolvedApp.id)) {
        setCardView(singleCard);
        setApplication(singleCard.application);
        setProgram(singleCard.program as Program);
        setCycle(singleCard.cycle);
        await hydrateCardMeta(singleCard);
        if (mountedRef.current) setLoading(false);
        return;
      }

      setCardView(null);
      setExtraMeta({});
      let resolvedProgram: Program | null = null;

      if (isApiMode() && !resolvedApp) {
        try {
          const latestPayment = paymentList[0];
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
        setProgram(
          progMap[resolvedApp.programId] ??
            (await programService.getProgramById(resolvedApp.programId).catch(() => null))
        );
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
  }, [requestedAppId]);

  useEffect(() => {
    void loadAdmitCard();
  }, [loadAdmitCard]);

  const handlePrint = async () => {
    if (!cardView || pdfGenerating) return;

    const inIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

    if (!inIframe) {
      document.body.classList.add('aams-printing-admit-card');
      const cleanup = () => {
        document.body.classList.remove('aams-printing-admit-card');
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      window.print();
      window.setTimeout(cleanup, 60000);
      return;
    }

    setPdfGenerating(true);
    try {
      const seat = cardView.isSeatPublished ? cardView.seat : null;
      const examHall = seat
        ? `${seat.centerName} · ${seat.buildingName}, Room ${seat.roomNumber}, Seat ${seat.seatNumber}`
        : 'To be announced (Seat plan not published yet)';
      await downloadAdmitCardPdf({
        cycleName: cardView.cycle.name,
        unitCode: cardView.program.unitCode,
        programName: cardView.program.name,
        rollNumber: cardView.admitCard.rollNumber,
        applicationNo: cardView.application.applicationNo,
        applicantName: cardView.applicantName,
        fatherName: cardView.fatherName,
        motherName: extraMeta.motherName || '—',
        quota: extraMeta.quota || 'General',
        dateTime: `${cardView.admitCard.examDate}, ${cardView.admitCard.examTime}`,
        examHall,
        seatNumber: seat?.seatNumber ?? null,
        logoUrl: COU_LOGO_URL,
        photoUrl: extraMeta.photoUrl ?? cardView.photoDataUrl ?? cardView.photoUrl ?? null,
        signatureUrl: extraMeta.signatureUrl ?? cardView.signatureDataUrl ?? null,
        fallbackInstructions: cardView.instructions,
      });
      if (mountedRef.current) {
        toast.success('Admit card PDF downloaded.');
      }
    } catch (err) {
      if (mountedRef.current) {
        toast.error(
          err instanceof Error ? err.message : 'Unable to generate admit card PDF.'
        );
      }
    } finally {
      if (mountedRef.current) {
        setPdfGenerating(false);
      }
    }
  };

  if (loading) {
    return <LoadingState rows={5} label="Loading admit card..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadAdmitCard()} />;
  }

  const unitSwitcher =
    applications.length > 1 ? (
      <div
        role="group"
        aria-label="Select application unit"
        className="flex flex-wrap items-center gap-2 aams-no-print"
      >
        <span className="text-xs font-semibold text-cou-text-muted">Unit Application:</span>
        {applications.map((app) => {
          const p = programsById[app.programId];
          const active = application?.id === app.id;
          return (
            <button
              key={app.id}
              type="button"
              onClick={() => setSearchParams({ applicationId: app.id })}
              className={`min-h-[34px] rounded-[4px] border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'border-cou-blue bg-cou-blue text-white'
                  : 'border-cou-border bg-white text-cou-text-main hover:border-cou-blue hover:text-cou-blue'
              }`}
            >
              {p ? `Unit ${p.unitCode}` : app.applicationNo}
            </button>
          );
        })}
      </div>
    ) : null;

  const paid = isApplicationPaid(application, payments) || Boolean(cardView?.isPaid);
  const seatPublished = Boolean(cardView?.seat && cardView?.isSeatPublished);

  if (!application || !paid) {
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

        {unitSwitcher}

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

  // Show Admit Card once Admin generates it (or seat plan is published for a paid application)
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

        {unitSwitcher}

        <Alert
          variant="info"
          title="Admit Card Not Available Yet"
          message="Your Admit Card will be available once it is generated by the admission office or your exam seat plan is published."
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
              label="Payment Status"
              value={<StatusBadge status="PAID" />}
              tabular={false}
            />
            <InfoRow
              label="Seat Plan Status"
              value={<StatusBadge status="NOT_ALLOCATED" />}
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

  const publishedSeat = seatPublished ? cardView.seat : null;
  const resolvedPhotoUrl =
    extraMeta.photoUrl ?? cardView.photoDataUrl ?? cardView.photoUrl ?? null;
  const resolvedSignatureUrl =
    extraMeta.signatureUrl ?? cardView.signatureDataUrl ?? null;
  const resolvedMotherName = extraMeta.motherName || cardView.motherName || '—';
  const resolvedQuota = extraMeta.quota || cardView.quota || 'General';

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
            Download or print your Admit Card as a PDF and bring it to the examination hall.
          </p>
        </div>

        <div className="hidden md:flex items-center gap-3">
          <Button
            type="button"
            variant="primary-blue"
            loading={pdfGenerating}
            disabled={pdfGenerating}
            onClick={() => void handlePrint()}
          >
            {!pdfGenerating && <Download className="h-4 w-4" aria-hidden="true" />}
            <span>{pdfGenerating ? 'Preparing PDF...' : 'Print / Download PDF'}</span>
          </Button>
        </div>
      </header>

      {unitSwitcher}

      {!publishedSeat && (
        <div className="aams-no-print">
          <Alert
            variant="info"
            title="Seat Assignment Pending"
            message="Your Admit Card is ready to view and download. Your exam hall, room, and seat number will appear automatically once the admission office publishes the seat plan."
          />
        </div>
      )}

      {/* Official Comilla University A4 Admit Card Theme */}
      <article
        aria-label="Comilla University Admit Card"
        className="aams-print-admit-card-root border-2 border-[#14213d] bg-white p-4 sm:p-7 text-[#14213d]"
      >
        {/* 1. Header Row: CoU Logo + Title + Applicant Photo */}
        <div className="grid grid-cols-[64px_1fr_68px] sm:grid-cols-[96px_1fr_92px] items-center gap-3 sm:gap-4 border-b-[1.5px] border-[#0b5d3b] pb-3.5">
          <div className="flex h-16 w-16 sm:h-[88px] sm:w-[88px] items-center justify-center">
            {!logoLoadError ? (
              <img
                src={COU_LOGO_URL}
                alt="Comilla University logo"
                onError={() => setLogoLoadError(true)}
                className="h-full w-full object-contain"
              />
            ) : (
              <svg
                viewBox="0 0 100 100"
                role="img"
                aria-label="Comilla University circular emblem"
                className="h-full w-full"
              >
                <circle cx="50" cy="50" r="46" fill="#0b5d3b" />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="2"
                />
                <text
                  x="50"
                  y="57"
                  textAnchor="middle"
                  fill="#ffffff"
                  fontFamily="Georgia, 'Times New Roman', serif"
                  fontSize="26"
                  fontWeight="700"
                >
                  CoU
                </text>
              </svg>
            )}
          </div>

          <div className="text-center">
            <h2 className="font-serif text-lg sm:text-[26px] font-bold leading-tight text-[#0b5d3b]">
              Comilla University
            </h2>
            <p className="mt-1 font-serif text-xs sm:text-sm font-semibold text-[#14213d]">
              Undergraduate Admission Test {cardView.cycle.name}
            </p>
          </div>

          <div className="flex h-20 w-16 sm:h-[112px] sm:w-[92px] shrink-0 items-center justify-center overflow-hidden border-[1.5px] border-[#14213d] bg-[#f8fafc] justify-self-end">
            {resolvedPhotoUrl ? (
              <img
                src={resolvedPhotoUrl}
                alt={`${cardView.applicantName} passport photograph`}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-1 p-1 text-center text-slate-400">
                <UserIcon className="h-6 w-6" aria-hidden="true" />
                <span className="text-[9px] font-medium leading-tight">Applicant Photo</span>
              </div>
            )}
          </div>
        </div>

        {/* 2. Center Title Badge */}
        <div className="my-3.5 text-center">
          <span className="inline-block rounded-full border-[1.5px] border-[#0b5d3b] bg-white px-7 py-1 font-serif text-xs sm:text-sm font-bold tracking-wider text-[#0b5d3b]">
            Admit Card
          </span>
        </div>

        {/* 3. Meta Row */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-y border-[#b8c4d4] px-2 py-2 text-xs sm:text-sm font-semibold text-[#14213d]">
          <span>
            Unit :{' '}
            <strong className="font-bold text-[#0b5d3b]">
              {cardView.program.unitCode} ({cardView.program.name})
            </strong>
          </span>
          <span>
            Roll :{' '}
            <strong className="font-bold text-[#0b5d3b] tabular-nums">
              {cardView.admitCard.rollNumber}
            </strong>
          </span>
        </div>

        {/* 4. Info Section: Details Table + Verification Box */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-[1fr_160px] md:items-start">
          <table
            aria-label="Applicant and Examination Details"
            className="w-full border-collapse text-xs sm:text-sm leading-relaxed"
          >
            <tbody>
              <tr className="border-b border-dotted border-slate-500">
                <th scope="row" className="w-24 sm:w-28 py-2 text-left font-semibold whitespace-nowrap">
                  Candidate
                </th>
                <td className="w-4 py-2 text-center font-semibold">:</td>
                <td className="py-2 font-bold">{cardView.applicantName}</td>
              </tr>
              <tr className="border-b border-dotted border-slate-500">
                <th scope="row" className="w-24 sm:w-28 py-2 text-left font-semibold whitespace-nowrap">
                  Father
                </th>
                <td className="w-4 py-2 text-center font-semibold">:</td>
                <td className="py-2 font-medium">{cardView.fatherName}</td>
              </tr>
              <tr className="border-b border-dotted border-slate-500">
                <th scope="row" className="w-24 sm:w-28 py-2 text-left font-semibold whitespace-nowrap">
                  Mother
                </th>
                <td className="w-4 py-2 text-center font-semibold">:</td>
                <td className="py-2 font-medium">{resolvedMotherName}</td>
              </tr>
              <tr className="border-b border-dotted border-slate-500">
                <th scope="row" className="w-24 sm:w-28 py-2 text-left font-semibold whitespace-nowrap">
                  Quota
                </th>
                <td className="w-4 py-2 text-center font-semibold">:</td>
                <td className="py-2 font-medium">{resolvedQuota}</td>
              </tr>
              <tr className="border-b border-dotted border-slate-500">
                <th scope="row" className="w-24 sm:w-28 py-2 text-left font-semibold whitespace-nowrap">
                  Date &amp; Time
                </th>
                <td className="w-4 py-2 text-center font-semibold">:</td>
                <td className="py-2 font-medium tabular-nums">
                  {cardView.admitCard.examDate}, {cardView.admitCard.examTime}
                </td>
              </tr>
              <tr className="border-b border-dotted border-slate-500">
                <th scope="row" className="w-24 sm:w-28 py-2 text-left font-semibold whitespace-nowrap">
                  Exam Hall
                </th>
                <td className="w-4 py-2 text-center font-semibold">:</td>
                <td className="py-2 font-medium">
                  {publishedSeat
                    ? `${publishedSeat.centerName} · ${publishedSeat.buildingName}, Room ${publishedSeat.roomNumber}, Seat ${publishedSeat.seatNumber}`
                    : 'To be announced (Seat plan not published yet)'}
                </td>
              </tr>
            </tbody>
          </table>

          <div className="flex flex-col items-center text-center">
            <div className="flex h-[144px] w-[144px] flex-col items-center justify-center gap-1 border border-[#14213d] bg-white p-2.5 text-[11px] leading-snug">
              <p className="w-full border-b border-[#b8c4d4] pb-1 text-[10px] font-bold uppercase tracking-wider text-[#0b5d3b]">
                Admit Verification
              </p>
              <p className="mt-1 font-mono font-bold text-[#14213d] tabular-nums">
                Roll: {cardView.admitCard.rollNumber}
              </p>
              <p className="font-mono text-[10px] text-[#14213d] tabular-nums">
                {cardView.application.applicationNo}
              </p>
              <p className="text-[10px] font-medium text-[#14213d]">
                Unit: {cardView.program.unitCode}
              </p>
              <p className="font-bold text-[#0b5d3b] tabular-nums">
                {publishedSeat ? `Seat: ${publishedSeat.seatNumber}` : 'Seat: TBA'}
              </p>
            </div>
            <p className="mt-1.5 text-[11px] font-semibold text-[#14213d]">
              Applicant &amp; Seat Info
            </p>
          </div>
        </div>

        {/* 5. Applicant Signature */}
        <div className="mt-8 mb-4 flex justify-end">
          <div className="w-48 text-center">
            {resolvedSignatureUrl && (
              <img
                src={resolvedSignatureUrl}
                alt="Applicant signature"
                className="mx-auto mb-1.5 h-[20px] w-[100px] object-contain"
              />
            )}
            <div className="mb-1 border-t border-[#14213d]" />
            <div className="text-xs font-semibold text-[#14213d]">Applicant Signature</div>
          </div>
        </div>

        {/* 6. Instructions Block */}
        <section
          aria-label="নির্দেশাবলী"
          className="border-t-[1.5px] border-[#14213d] pt-3.5"
        >
          <h3 className="mb-2.5 font-serif text-sm sm:text-base font-bold text-[#0b5d3b]">
            নির্দেশাবলী
          </h3>
          <div className="space-y-1.5 text-justify text-xs leading-relaxed text-[#14213d]">
            {ADMIT_CARD_BENGALI_INSTRUCTIONS.map((line, index) => (
              <p key={index}>{line}</p>
            ))}
          </div>
        </section>
      </article>

      {/* Sticky mobile bottom action bar (<768px) */}
      <div className="aams-no-print fixed inset-x-0 bottom-0 z-30 border-t border-cou-border bg-white px-4 py-3 shadow-lg md:hidden">
        <Button
          type="button"
          variant="primary-blue"
          loading={pdfGenerating}
          disabled={pdfGenerating}
          onClick={() => void handlePrint()}
          className="min-h-[44px] w-full"
        >
          {!pdfGenerating && <Download className="h-4 w-4" aria-hidden="true" />}
          <span>{pdfGenerating ? 'Preparing PDF...' : 'Print / Download PDF'}</span>
        </Button>
      </div>
    </div>
  );
}
