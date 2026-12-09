import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Printer } from 'lucide-react';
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
import { applicantProfileService } from '../../services/applicantProfileService';
import { authService } from '../../services/authService';
import {
  resultService,
  type ApplicantResultView,
} from '../../services/resultService';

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

export function ApplicantResultPage() {
  const mountedRef = useRef(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAppId = searchParams.get('applicationId') ?? undefined;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resultViews, setResultViews] = useState<ApplicantResultView[]>([]);
  const [resultView, setResultView] = useState<ApplicantResultView | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      document.body.classList.remove('aams-printing-result');
    };
  }, []);

  const loadResult = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const user = await authService.getCurrentUser();
      if (!mountedRef.current) return;
      if (!user) {
        setError('Unable to load your user session.');
        setLoading(false);
        return;
      }

      const applicant = await applicantProfileService.getApplicantByUserId(user.id);
      if (!mountedRef.current) return;
      if (!applicant) {
        setResultViews([]);
        setResultView({
          state: 'LOCKED',
          application: null,
          program: null,
          admitCard: null,
          examDate: null,
          result: null,
        });
        setLoading(false);
        return;
      }

      const views = await resultService.getMyResults(applicant.id);
      if (!mountedRef.current) return;
      setResultViews(views);

      const selected =
        (requestedAppId ? views.find((v) => v.application?.id === requestedAppId) : undefined) ??
        views.find((v) => v.state === 'PUBLISHED') ??
        views[0] ??
        (await resultService.getMyResult(applicant.id, requestedAppId));
      if (!mountedRef.current) return;
      setResultView(selected);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load result.');
        setLoading(false);
      }
    }
  }, [requestedAppId]);

  useEffect(() => {
    void loadResult();
  }, [loadResult]);

  const handlePrint = () => {
    document.body.classList.add('aams-printing-result');
    const cleanup = () => {
      document.body.classList.remove('aams-printing-result');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 800);
  };

  if (loading) {
    return <LoadingState rows={5} label="Loading admission result..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadResult()} />;
  }

  const unitSwitcher =
    resultViews.length > 1 ? (
      <div
        role="group"
        aria-label="Select application unit"
        className="flex flex-wrap items-center gap-2 aams-no-print"
      >
        <span className="text-xs font-semibold text-cou-text-muted">Unit Application:</span>
        {resultViews.map((v) => {
          if (!v.application) return null;
          const active = resultView?.application?.id === v.application.id;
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

  if (!resultView || resultView.state !== 'PUBLISHED' || !resultView.result) {
    const app = resultView?.application ?? null;
    const examDate = resultView?.examDate ?? resultView?.program?.examDate ?? null;

    return (
      <div className="mx-auto max-w-[1040px] space-y-6">
        <header className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'My Result' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            My Result
          </h1>
          {app && (
            <p className="text-sm text-cou-text-muted">
              Application {app.applicationNo}
              {resultView?.program ? ` · ${resultView.program.name}` : ''}
            </p>
          )}
        </header>

        {unitSwitcher}

        <Alert
          variant="info"
          title="Result not published yet"
          message={
            examDate
              ? `Official admission test results for ${
                  resultView?.program?.name ?? 'your selected unit'
                } (Exam Date: ${examDate}) have not been published yet.`
              : 'Official admission test results have not been published yet. Your score and merit position will appear here once published by the admission office.'
          }
        />

        <Card banner="Result Status">
          <EmptyState
            title="Result not published yet"
            description="Only officially published results are displayed on this page. Check back after the admission office completes marks verification and result publication."
            action={
              <Link
                to={app ? '/applicant/dashboard' : '/applicant/eligibility'}
                className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark"
              >
                <span>{app ? 'Back to Dashboard' : 'Check Eligibility'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  const res = resultView.result;

  return (
    <div className="mx-auto max-w-[920px] space-y-6 pb-20 md:pb-0">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between aams-no-print">
        <div className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'My Result' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            My Result
          </h1>
          <p className="text-sm text-cou-text-muted">
            Official published admission test result for Unit {res.unitCode}.
          </p>
        </div>

        <div className="hidden md:flex items-center gap-3">
          <Button type="button" variant="primary-blue" onClick={handlePrint}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Print Result</span>
          </Button>
        </div>
      </header>

      {unitSwitcher}

      <article
        aria-label="Official Admission Test Result"
        className="aams-print-result-root rounded-[4px] border border-cou-border bg-white p-4 sm:p-6 space-y-6"
      >
        {/* Official Result Header */}
        <div className="flex flex-col gap-4 border-b-2 border-cou-blue pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <PortalLogo className="h-11 w-11 shrink-0" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-cou-blue">
                Admission Portal (Prototype)
              </p>
              <h2 className="text-lg font-bold tracking-tight text-cou-text-main">
                OFFICIAL ADMISSION RESULT
              </h2>
              <p className="text-xs text-cou-text-muted">
                Unit {res.unitCode} — {res.programName}
              </p>
            </div>
          </div>

          <div className="rounded-[4px] border border-cou-blue bg-cou-blue-light/50 px-4 py-2.5 text-left sm:text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-cou-blue-dark">
              Roll Number
            </p>
            <p className="text-2xl font-extrabold tracking-wider text-cou-text-main tabular-nums">
              {res.rollNumber}
            </p>
          </div>
        </div>

        {/* Summary Metrics */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4">
            <p className="text-xs font-medium text-cou-text-muted">Result Status</p>
            <div className="mt-1.5">
              <StatusBadge status={res.passStatus} />
            </div>
          </div>

          <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4">
            <p className="text-xs font-medium text-cou-text-muted">Total Score</p>
            <p className="mt-1 text-xl font-bold text-cou-text-main tabular-nums">
              {res.passStatus === 'ABSENT'
                ? 'ABSENT'
                : `${res.totalMarks} / ${res.maxTotalMarks}`}
            </p>
            {res.passStatus !== 'ABSENT' && (
              <p className="text-xs text-cou-text-muted tabular-nums">
                {res.percentage}%
              </p>
            )}
          </div>

          <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4">
            <p className="text-xs font-medium text-cou-text-muted">Merit Position</p>
            <p className="mt-1 text-xl font-bold text-cou-blue-dark tabular-nums">
              {res.passStatus !== 'PASS'
                ? '—'
                : res.tiePendingReview
                  ? 'Pending Tie Review'
                  : res.meritPosition !== null && res.totalRankedCount !== null
                    ? `#${res.meritPosition} of ${res.totalRankedCount} ranked`
                    : '—'}
            </p>
          </div>
        </div>

        {/* Section-wise Marks Breakdown */}
        <div className="space-y-2.5">
          <h3 className="text-sm font-bold text-cou-text-main">
            Section-wise Marks Breakdown
          </h3>
          <div className="overflow-x-auto rounded-[4px] border border-cou-border">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="border-b border-cou-border bg-cou-bg-page">
                <tr className="h-[40px]">
                  <th className="px-3.5 py-2 text-xs font-semibold text-cou-text-muted">
                    Exam Section
                  </th>
                  <th className="px-3.5 py-2 text-right text-xs font-semibold text-cou-text-muted">
                    Marks Obtained
                  </th>
                  <th className="px-3.5 py-2 text-right text-xs font-semibold text-cou-text-muted">
                    Maximum Marks
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cou-border">
                {res.sectionMarks.map((sec) => (
                  <tr key={sec.name} className="h-[40px]">
                    <td className="px-3.5 py-2 font-medium text-cou-text-main">
                      {sec.name}
                    </td>
                    <td className="px-3.5 py-2 text-right font-semibold text-cou-text-main tabular-nums">
                      {res.passStatus === 'ABSENT' ? 'ABSENT' : sec.score}
                    </td>
                    <td className="px-3.5 py-2 text-right text-cou-text-muted tabular-nums">
                      {sec.maxMarks}
                    </td>
                  </tr>
                ))}
                <tr className="h-[40px] bg-cou-bg-page/70 font-bold">
                  <td className="px-3.5 py-2 text-cou-text-main">Total</td>
                  <td className="px-3.5 py-2 text-right text-cou-text-main tabular-nums">
                    {res.passStatus === 'ABSENT' ? 'ABSENT' : res.totalMarks}
                  </td>
                  <td className="px-3.5 py-2 text-right text-cou-text-main tabular-nums">
                    {res.maxTotalMarks}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Optional Grade/GPA & Metadata */}
        <dl className="divide-y divide-cou-border rounded-[4px] border border-cou-border px-3.5">
          {res.showGradeScale && (
            <>
              <InfoRow
                label="Letter Grade"
                value={res.passStatus === 'ABSENT' ? '—' : res.grade ?? '—'}
              />
              <InfoRow
                label="GPA"
                value={
                  res.passStatus === 'ABSENT' || res.gpa === undefined
                    ? '—'
                    : res.gpa.toFixed(2)
                }
              />
            </>
          )}
          <InfoRow
            label="Application Number"
            value={resultView.application?.applicationNo ?? '—'}
          />
          <InfoRow
            label="Published At"
            value={formatDateTime(res.publishedAt)}
          />
        </dl>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-cou-border pt-3 text-[11px] text-cou-text-muted">
          <span>{res.prototypeNote}</span>
          <span className="tabular-nums">
            Roll: {res.rollNumber} · Unit {res.unitCode}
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
          <span>Print Result</span>
        </Button>
      </div>
    </div>
  );
}
