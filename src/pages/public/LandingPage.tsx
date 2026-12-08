import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Download } from 'lucide-react';
import type { AdmissionCycle, Notice, Program } from '../../data/types';
import { cycleService } from '../../services/cycleService';
import { programService } from '../../services/programService';
import { noticeService } from '../../services/noticeService';
import { createNoticePdfBlobUrl, getNoticePdfFileName } from '../../utils/noticePdf';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { LoadingState } from '../../components/LoadingState';

export function LandingPage() {
  const location = useLocation();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeCycle, setActiveCycle] = useState<AdmissionCycle | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [selectedUnitId, setSelectedUnitId] = useState<string>('');

  const loadLandingData = async () => {
    setLoading(true);
    setError(null);
    try {
      const cycle = await cycleService.getActiveCycle();
      setActiveCycle(cycle);

      const [programList, noticeList] = await Promise.all([
        programService.getProgramsByCycle(cycle?.id),
        noticeService.getPublicNotices(cycle?.id),
      ]);

      setPrograms(programList);
      setNotices(noticeList);
      if (programList.length > 0) {
        setSelectedUnitId((prev) =>
          programList.some((p) => p.id === prev) ? prev : programList[0].id
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admission portal details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLandingData();
  }, []);

  useEffect(() => {
    if (loading || !location.hash) return;
    const targetId = location.hash.replace(/^#/, '');
    const el = document.getElementById(targetId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [loading, location.hash]);

  const selectedProgram = programs.find((p) => p.id === selectedUnitId) ?? programs[0] ?? null;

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

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8">
      {error && <ErrorState message={error} onRetry={loadLandingData} />}

      {/* Section 1: Admission Circular */}
      <section id="circular" className="scroll-mt-24">
        <Card banner="Admission Circular">
          {loading ? (
            <LoadingState rows={3} label="Loading admission circular..." />
          ) : !activeCycle ? (
            <EmptyState
              title="No active admission circular"
              description="Circular details for the upcoming admission cycle will be posted here."
            />
          ) : (
            <div className="grid gap-6 md:grid-cols-12 md:items-center">
              <div className="space-y-3 md:col-span-8">
                <p className="text-xs font-semibold text-cou-blue-dark">
                  Admission Cycle {activeCycle.name} · Status: {activeCycle.status}
                </p>
                <h1 className="text-2xl font-bold tracking-tight text-cou-text-main sm:text-3xl">
                  Undergraduate Admission Session {activeCycle.academicYear}
                </h1>
                <p className="text-sm text-cou-text-muted">{activeCycle.instructions}</p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Link
                    to="/eligibility"
                    className="cou-unit-btn inline-flex min-h-[40px] items-center justify-center rounded-[4px] px-5 py-2 text-sm"
                  >
                    Check Eligibility
                  </Link>
                  <Link
                    to="/register"
                    className="cou-apply-btn inline-flex min-h-[40px] items-center justify-center rounded-[4px] px-5 py-2 text-sm"
                  >
                    Sign Up
                  </Link>
                </div>
              </div>

              <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4 md:col-span-4">
                <h3 className="text-sm font-semibold text-cou-text-main">Application Schedule</h3>
                <dl className="mt-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between border-b border-cou-border pb-2">
                    <dt className="text-cou-text-muted">Cycle Name</dt>
                    <dd className="font-semibold text-cou-text-main tabular-nums">
                      {activeCycle.name}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-b border-cou-border pb-2">
                    <dt className="text-cou-text-muted">Application Start</dt>
                    <dd className="font-semibold text-cou-text-main tabular-nums">
                      {activeCycle.applicationStart}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-cou-text-muted">Application End</dt>
                    <dd className="font-semibold text-cou-text-main tabular-nums">
                      {activeCycle.applicationEnd}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          )}
        </Card>
      </section>

      {/* Section 2: Admission Units */}
      <section id="units" className="scroll-mt-24">
        <Card banner="Admission Units">
          {loading ? (
            <LoadingState rows={3} label="Loading admission units..." />
          ) : programs.length === 0 ? (
            <EmptyState
              title="No admission units configured"
              description="Unit programs and eligibility details will appear here once published."
            />
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-3" role="tablist" aria-label="Admission Units">
                {programs.map((program) => {
                  const isActive = selectedProgram?.id === program.id;
                  return (
                    <button
                      key={program.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setSelectedUnitId(program.id)}
                      className={`cou-unit-btn min-h-[40px] rounded-[4px] px-5 py-2 text-sm whitespace-nowrap ${
                        isActive ? 'active' : ''
                      }`}
                    >
                      Unit {program.unitCode}
                    </button>
                  );
                })}
              </div>

              {selectedProgram && (
                <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-5">
                  <div className="grid gap-6 md:grid-cols-12">
                    <div className="space-y-2 md:col-span-6">
                      <p className="text-xs font-semibold text-cou-blue-dark">
                        Unit {selectedProgram.unitCode} Details
                      </p>
                      <h3 className="text-lg font-bold text-cou-text-main">
                        {selectedProgram.name}
                      </h3>
                      <p className="text-sm text-cou-text-muted">{selectedProgram.description}</p>
                      <p className="pt-1 text-xs text-cou-text-muted">
                        Allowed HSC Groups:{' '}
                        <strong className="text-cou-text-main">
                          {selectedProgram.allowedGroups.join(', ')}
                        </strong>
                      </p>
                    </div>

                    <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 md:col-span-6">
                      <div>
                        <dt className="text-xs text-cou-text-muted">Total Seats</dt>
                        <dd className="mt-0.5 font-bold text-cou-text-main tabular-nums">
                          {selectedProgram.totalSeats}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-cou-text-muted">Application Fee</dt>
                        <dd className="mt-0.5 font-bold text-cou-green-dark tabular-nums">
                          BDT {selectedProgram.applicationFee}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-cou-text-muted">Exam Date &amp; Time</dt>
                        <dd className="mt-0.5 font-semibold text-cou-text-main tabular-nums">
                          {selectedProgram.examDate} · {selectedProgram.examTime}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-cou-text-muted">Min SSC GPA</dt>
                        <dd className="mt-0.5 font-semibold text-cou-text-main tabular-nums">
                          {selectedProgram.minSscGpa.toFixed(2)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-cou-text-muted">Min HSC GPA</dt>
                        <dd className="mt-0.5 font-semibold text-cou-text-main tabular-nums">
                          {selectedProgram.minHscGpa.toFixed(2)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-cou-text-muted">Min Combined GPA</dt>
                        <dd className="mt-0.5 font-semibold text-cou-text-main tabular-nums">
                          {selectedProgram.minCombinedGpa.toFixed(2)}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>
      </section>

      {/* Section 3: Notices */}
      <section id="notices" className="scroll-mt-24">
        <Card banner="Notices">
          {loading ? (
            <LoadingState rows={4} label="Loading notices..." />
          ) : notices.length === 0 ? (
            <EmptyState
              title="No notices available"
              description="Admission notices and downloadable circulars will appear here."
            />
          ) : (
            <ul className="divide-y divide-cou-border">
              {notices.map((notice) => {
                const pdfUrl = noticePdfUrls[notice.id] ?? '#notices';
                const downloadFileName = getNoticePdfFileName(notice);
                return (
                  <li
                    key={notice.id}
                    className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 flex-1">
                      <a
                        href={pdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group flex min-w-0 items-start gap-3 rounded-[4px] transition-colors hover:bg-cou-bg-page/70"
                      >
                        <span className="cou-pdf-badge mt-0.5 shrink-0">{notice.pdfLabel}</span>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-cou-text-main group-hover:text-cou-blue group-hover:underline">
                              {notice.title}
                            </span>
                            {notice.category && (
                              <span className="rounded bg-cou-blue-light px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-cou-blue-dark">
                                {notice.category}
                              </span>
                            )}
                          </div>
                          {notice.summary && (
                            <p className="text-xs text-cou-text-muted">{notice.summary}</p>
                          )}
                        </div>
                      </a>
                    </div>
                    <a
                      href={pdfUrl}
                      download={downloadFileName}
                      title={`Download ${notice.title}`}
                      aria-label={`Download ${notice.title}`}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-cou-border bg-white text-cou-text-muted transition-colors hover:border-cou-blue hover:text-cou-blue"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </section>
    </div>
  );
}
