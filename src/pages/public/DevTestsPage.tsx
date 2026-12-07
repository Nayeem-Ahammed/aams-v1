// DEV-ONLY: M1 Test Runner (removed in Phase 2)
import { useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCopy, Play, XCircle } from 'lucide-react';
import { Alert, Button, Card, EmptyState, StatCard, useToast } from '../../components';
import {
  M1_TEST_COUNT,
  runAllM1Tests,
  type M1TestCaseResult,
  type M1TestGroup,
  type M1TestSuiteResult,
} from '../../tests/m1TestSuite';

const GROUP_ORDER: M1TestGroup[] = [
  'Authentication & registration',
  'Eligibility engine',
  'Academic record & validation',
  'Application lifecycle',
  'Role & privacy',
  'Dashboards',
  'Document handling & verification',
  'Payment & application confirmation',
  'Admit card & exam seat plan',
  'Result management & finalization',
];

function formatCopyText(suite: M1TestSuiteResult): string {
  const header = `AAMS M1-M5 Test Result: ${suite.passed} passed, ${suite.failed} failed (${suite.durationMs} ms)`;
  const lines = suite.results.map(
    (r) =>
      `[${r.passed ? 'PASS' : 'FAIL'}] (${r.group}) ${r.name} - ${r.durationMs} ms${
        r.error ? ` | ${r.error}` : ''
      }`
  );
  return [header, ...lines].join('\n');
}

export function DevTestsPage() {
  const toast = useToast();
  const [running, setRunning] = useState(false);
  const [suiteResult, setSuiteResult] = useState<M1TestSuiteResult | null>(null);

  const handleRunAll = async () => {
    setRunning(true);
    try {
      const result = await runAllM1Tests();
      setSuiteResult(result);
    } finally {
      setRunning(false);
    }
  };

  const handleCopyResults = async () => {
    if (!suiteResult) return;
    const text = formatCopyText(suiteResult);
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Test results copied');
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      toast.success('Test results copied');
    }
  };

  const groupedResults = useMemo(() => {
    if (!suiteResult) return [];
    const byGroup = new Map<M1TestGroup, M1TestCaseResult[]>();
    GROUP_ORDER.forEach((group) => byGroup.set(group, []));
    suiteResult.results.forEach((item) => {
      const list = byGroup.get(item.group) ?? [];
      list.push(item);
      byGroup.set(item.group, list);
    });
    return GROUP_ORDER.map((group) => ({
      group,
      items: byGroup.get(group) ?? [],
    }));
  }, [suiteResult]);

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-6 px-4 py-8">
      <Alert
        variant="warning"
        title="DEV-ONLY: M1 Test Runner (removed in Phase 2)"
        message="Tests run in an isolated localStorage namespace (aams_test_*) and clean up automatically after each test so demo portal data is untouched."
      />

      <header className="flex flex-col gap-4 border-b border-cou-border pb-4 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Automated Verification Test Suite (M1–M5)
          </h1>
          <p className="text-sm text-cou-text-muted tabular-nums">
            {M1_TEST_COUNT} checks covering authentication, eligibility, academic validation,
            application lifecycle, privacy, dashboards, document verification, payment
            confirmation, admit cards, exam seat planning, result calculation, and admin management.
          </p>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <Button
            type="button"
            variant="primary-blue"
            loading={running}
            onClick={() => void handleRunAll()}
            className="w-full sm:w-auto"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            <span>{running ? 'Running tests...' : 'Run all tests'}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!suiteResult || running}
            onClick={() => void handleCopyResults()}
            className="w-full sm:w-auto"
          >
            <ClipboardCopy className="h-4 w-4" aria-hidden="true" />
            <span>Copy results</span>
          </Button>
        </div>
      </header>

      {suiteResult ? (
        <>
          <Alert
            variant={suiteResult.failed === 0 ? 'success' : 'error'}
            title={`Test Summary: ${suiteResult.passed} passed, ${suiteResult.failed} failed`}
            message={`Executed ${suiteResult.total} tests in ${suiteResult.durationMs} ms inside an isolated localStorage namespace.`}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Total Tests" value={suiteResult.total} />
            <StatCard label="Passed" value={suiteResult.passed} />
            <StatCard label="Failed" value={suiteResult.failed} />
            <StatCard label="Total Duration" value={`${suiteResult.durationMs} ms`} />
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {groupedResults.map(({ group, items }) => {
              const groupPassed = items.filter((i) => i.passed).length;
              return (
                <Card
                  key={group}
                  banner={`${group} (${groupPassed}/${items.length})`}
                >
                  <ul className="divide-y divide-cou-border">
                    {items.map((item) => (
                      <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-start gap-2.5">
                            {item.passed ? (
                              <CheckCircle2
                                className="mt-0.5 h-4 w-4 shrink-0 text-cou-green"
                                aria-hidden="true"
                              />
                            ) : (
                              <XCircle
                                className="mt-0.5 h-4 w-4 shrink-0 text-cou-red"
                                aria-hidden="true"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-cou-text-main">
                                {item.name}
                              </p>
                              {item.error && (
                                <p className="mt-1 text-xs text-cou-red break-words">
                                  {item.error}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-col items-end gap-0.5">
                            <span
                              className={`text-xs font-bold tracking-wide ${
                                item.passed ? 'text-cou-green-dark' : 'text-cou-red'
                              }`}
                            >
                              {item.passed ? 'PASS' : 'FAIL'}
                            </span>
                            <span className="text-[11px] text-cou-text-muted tabular-nums">
                              {item.durationMs} ms
                            </span>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Card>
              );
            })}
          </div>
        </>
      ) : (
        <Card banner="Ready to Run">
          <EmptyState
            title="No test run recorded yet"
            description={`Click "Run all tests" above to execute all ${M1_TEST_COUNT} isolated M1–M5 verification tests.`}
          />
        </Card>
      )}
    </div>
  );
}
