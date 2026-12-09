import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, MapPin } from 'lucide-react';
import {
  Alert,
  Breadcrumb,
  Card,
  EmptyState,
  ErrorState,
  InfoRow,
  LoadingState,
  StatusBadge,
} from '../../components';
import type { Application, Payment } from '../../data/types';
import { applicantProfileService } from '../../services/applicantProfileService';
import { authService } from '../../services/authService';
import { paymentService } from '../../services/paymentService';
import { seatPlanService, type ApplicantSeatView } from '../../services/seatPlanService';

function getEarlierActionForSeat(application: Application | null): {
  to: string;
  label: string;
  description: string;
} {
  if (!application) {
    return {
      to: '/applicant/eligibility',
      label: 'Check Eligibility & Apply',
      description:
        'Start your application, verify documents, and confirm fee payment before viewing your exam seat plan.',
    };
  }
  const appQuery = `?applicationId=${encodeURIComponent(application.id)}`;
  switch (application.status) {
    case 'DRAFT':
      return {
        to: `/applicant/application${appQuery}`,
        label: 'Complete Application',
        description: 'Submit your application and complete earlier admission steps first.',
      };
    case 'SUBMITTED':
    case 'DOC_EXCEPTION':
    case 'DOCUMENTS_REJECTED':
      return {
        to: `/applicant/documents${appQuery}`,
        label: 'Go to Documents',
        description: 'Verify your documents and confirm fee payment first.',
      };
    case 'DOCUMENTS_VERIFIED':
    case 'PAYMENT_PENDING':
    case 'PAYMENT_FAILED':
      return {
        to: `/applicant/payment${appQuery}`,
        label: 'Complete Fee Payment',
        description: 'Confirm your application fee payment so you can access seat plan updates.',
      };
    case 'CONFIRMED':
      return {
        to: `/applicant/status${appQuery}`,
        label: 'View Application Status',
        description:
          'Your fee payment is confirmed. Your exam seat plan will appear here once published by the admission office.',
      };
    default:
      return {
        to: `/applicant/status${appQuery}`,
        label: 'View Application Status',
        description: 'Your exam seat plan will appear here once published by the admission office.',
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

export function ApplicantSeatPlanPage() {
  const mountedRef = useRef(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAppId = searchParams.get('applicationId') ?? undefined;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [seatViews, setSeatViews] = useState<ApplicantSeatView[]>([]);
  const [seatView, setSeatView] = useState<ApplicantSeatView | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSeatPlan = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const currentUser = await authService.getCurrentUser();
      if (!mountedRef.current) return;
      if (!currentUser) {
        setError('Unable to load your user session.');
        setLoading(false);
        return;
      }

      const applicant = await applicantProfileService.getApplicantByUserId(currentUser.id);
      if (!mountedRef.current) return;
      if (!applicant) {
        setSeatViews([]);
        setPayments([]);
        setSeatView({
          state: 'LOCKED',
          application: null,
          program: null,
          admitCard: null,
          seat: null,
        });
        setLoading(false);
        return;
      }

      const [views, paymentList] = await Promise.all([
        seatPlanService.getMySeats(applicant.id),
        paymentService.getMyPayments(applicant.id).catch(() => []),
      ]);
      if (!mountedRef.current) return;

      setSeatViews(views);
      setPayments(paymentList);

      const selected =
        (requestedAppId
          ? views.find((v) => v.application?.id === requestedAppId)
          : undefined) ??
        views.find((v) => v.state === 'PUBLISHED') ??
        views.find((v) => v.state === 'NOT_PUBLISHED') ??
        views[0] ??
        (await seatPlanService.getMySeat(applicant.id, requestedAppId));

      if (!mountedRef.current) return;
      setSeatView(selected);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load seat plan.');
        setLoading(false);
      }
    }
  }, [requestedAppId]);

  useEffect(() => {
    void loadSeatPlan();
  }, [loadSeatPlan]);

  if (loading) {
    return <LoadingState rows={5} label="Loading exam seat plan..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadSeatPlan()} />;
  }

  const unitSwitcher =
    seatViews.length > 1 ? (
      <div
        role="group"
        aria-label="Select application unit"
        className="flex flex-wrap items-center gap-2"
      >
        <span className="text-xs font-semibold text-cou-text-muted">Unit Application:</span>
        {seatViews.map((v) => {
          if (!v.application) return null;
          const active = seatView?.application?.id === v.application.id;
          return (
            <button
              key={v.application.id}
              type="button"
              onClick={() => setSearchParams({ applicationId: v.application!.id })}
              className={`min-h-[34px] rounded-[4px] border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'border-cou-blue bg-cou-blue text-white'
                  : 'border-cou-border bg-white text-cou-text-main hover:border-cou-blue hover:text-cou-blue'
              }`}
            >
              {v.program ? `Unit ${v.program.unitCode}` : v.application.applicationNo}
            </button>
          );
        })}
      </div>
    ) : null;

  if (!seatView || seatView.state === 'LOCKED') {
    const earlier = getEarlierActionForSeat(seatView?.application ?? null);
    return (
      <div className="mx-auto max-w-[1040px] space-y-6">
        <header className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'Seat Plan' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Exam Seat Plan
          </h1>
        </header>

        {unitSwitcher}

        <Card banner="Seat Plan Locked">
          <EmptyState
            title="Seat plan not available yet"
            description={earlier.description}
            action={
              <Link
                to={earlier.to}
                className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark"
              >
                <span>{earlier.label}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  if (seatView.state === 'NOT_PUBLISHED') {
    return (
      <div className="mx-auto max-w-[1040px] space-y-6">
        <header className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'Seat Plan' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Exam Seat Plan
          </h1>
          <p className="text-sm text-cou-text-muted tabular-nums">
            Roll {seatView.admitCard?.rollNumber ?? '—'}
            {seatView.program ? ` · ${seatView.program.name}` : ''}
          </p>
        </header>

        {unitSwitcher}

        <Alert
          variant="info"
          title="Seat Plan Pending Publication"
          message={`Seat plan is not published yet. Scheduled exam date: ${
            seatView.admitCard?.examDate ?? seatView.program?.examDate ?? 'TBA'
          } at ${seatView.admitCard?.examTime ?? seatView.program?.examTime ?? 'TBA'}.`}
        />

        <Card banner="Exam Schedule Summary">
          <dl>
            <InfoRow
              label="Roll Number"
              value={seatView.admitCard?.rollNumber ?? '—'}
            />
            <InfoRow
              label="Application Number"
              value={seatView.application?.applicationNo ?? '—'}
            />
            <InfoRow
              label="Admission Unit"
              value={
                seatView.program
                  ? `${seatView.program.name} (Unit ${seatView.program.unitCode})`
                  : '—'
              }
              tabular={false}
            />
            <InfoRow
              label="Exam Date"
              value={seatView.admitCard?.examDate ?? seatView.program?.examDate ?? '—'}
            />
            <InfoRow
              label="Exam Time"
              value={seatView.admitCard?.examTime ?? seatView.program?.examTime ?? '—'}
            />
            <InfoRow
              label="Seat Plan Status"
              value={<StatusBadge status="NOT_ALLOCATED" />}
              tabular={false}
            />
          </dl>
        </Card>
      </div>
    );
  }

  const { seat } = seatView;
  if (!seat) return null;
  const isPaid = isApplicationPaid(seatView.application, payments);

  return (
    <div className="mx-auto max-w-[1040px] space-y-6">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Seat Plan' },
          ]}
        />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Exam Seat Plan
        </h1>
        <p className="text-sm text-cou-text-muted tabular-nums">
          Your examination center, room, and seat assignment for Roll {seat.rollNumber}.
        </p>
      </header>

      {unitSwitcher}

      <Alert
        variant="success"
        title="Exam Seat Published"
        message={`You are assigned Seat ${seat.seatNumber} in ${seat.buildingName}, Room ${seat.roomNumber} (${seat.centerName}). Please report 30 minutes before exam time.`}
      />

      <Card banner="Assigned Examination Seat">
        <dl>
          <InfoRow
            label="Exam Center"
            value={
              <span className="inline-flex items-center gap-1.5 font-semibold text-cou-text-main">
                <MapPin className="h-4 w-4 text-cou-blue" aria-hidden="true" />
                <span>
                  {seat.centerName} ({seat.centerCode})
                </span>
              </span>
            }
            tabular={false}
          />
          <InfoRow label="Center Address" value={seat.centerAddress} tabular={false} />
          <InfoRow label="Building" value={seat.buildingName} tabular={false} />
          <InfoRow label="Room Number" value={seat.roomNumber} />
          <InfoRow label="Floor" value={seat.floor} tabular={false} />
          <InfoRow
            label="Seat Number"
            value={
              <span className="text-base font-bold text-cou-green-dark tabular-nums">
                {seat.seatNumber}
              </span>
            }
          />
          <InfoRow
            label="Roll Number"
            value={
              <span className="font-bold text-cou-text-main tabular-nums">
                {seat.rollNumber}
              </span>
            }
          />
          <InfoRow label="Exam Date" value={seat.examDate} />
          <InfoRow label="Exam Time" value={seat.examTime} />
        </dl>

        {isPaid && seatView.application && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
            <p className="text-xs text-cou-text-muted">
              Your Admit Card is ready with this published seat assignment.
            </p>
            <Link
              to={`/applicant/admit-card?applicationId=${encodeURIComponent(seatView.application.id)}`}
              className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark"
            >
              <span>Admit Card</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        )}
      </Card>
    </div>
  );
}
