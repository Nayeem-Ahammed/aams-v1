import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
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
import type { Application } from '../../data/types';
import { applicantProfileService } from '../../services/applicantProfileService';
import { authService } from '../../services/authService';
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
        'Start your application, verify documents, confirm payment, and receive an Admit Card before viewing your exam seat plan.',
    };
  }
  switch (application.status) {
    case 'DRAFT':
      return {
        to: '/applicant/application',
        label: 'Complete Application',
        description: 'Submit your application and complete earlier admission steps first.',
      };
    case 'SUBMITTED':
    case 'DOC_EXCEPTION':
    case 'DOCUMENTS_REJECTED':
      return {
        to: '/applicant/documents',
        label: 'Go to Documents',
        description: 'Verify your documents and confirm fee payment first.',
      };
    case 'DOCUMENTS_VERIFIED':
    case 'PAYMENT_PENDING':
    case 'PAYMENT_FAILED':
      return {
        to: '/applicant/payment',
        label: 'Complete Fee Payment',
        description: 'Confirm your application fee payment so your Admit Card can be issued.',
      };
    case 'CONFIRMED':
      return {
        to: '/applicant/admit-card',
        label: 'View Admit Card Status',
        description:
          'Your Admit Card must be issued by the admission office before exam seat assignment.',
      };
    default:
      return {
        to: '/applicant/admit-card',
        label: 'Go to Admit Card',
        description: 'Your Admit Card must be issued before your seat plan is available.',
      };
  }
}

export function ApplicantSeatPlanPage() {
  const mountedRef = useRef(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [seatView, setSeatView] = useState<ApplicantSeatView | null>(null);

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

      const view = await seatPlanService.getMySeat(applicant.id);
      if (!mountedRef.current) return;
      setSeatView(view);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load seat plan.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSeatPlan();
  }, [loadSeatPlan]);

  if (loading) {
    return <LoadingState rows={5} label="Loading exam seat plan..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadSeatPlan()} />;
  }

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

        <Card banner="Seat Plan Locked">
          <EmptyState
            title="Admit card required before seat plan"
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

          <div className="mt-4 flex justify-end border-t border-cou-border pt-4">
            <Link
              to="/applicant/admit-card"
              className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] border border-cou-border bg-white px-4 py-2 text-sm font-semibold text-cou-blue hover:bg-cou-blue-light"
            >
              <span>View Admit Card</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const { seat } = seatView;
  if (!seat) return null;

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

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
          <p className="text-xs text-cou-text-muted">
            Your Admit Card now reflects this published seat assignment.
          </p>
          <Link
            to="/applicant/admit-card"
            className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark"
          >
            <span>Open Admit Card</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </Card>
    </div>
  );
}
