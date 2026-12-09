import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Download, ExternalLink, Eye, FileText } from 'lucide-react';
import type { AdmissionCycle, Notice } from '../../data/types';
import {
  Breadcrumb,
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  SearchInput,
} from '../../components';
import { cycleService } from '../../services/cycleService';
import { noticeService } from '../../services/noticeService';
import { createNoticePdfBlobUrl, getNoticePdfFileName } from '../../utils/noticePdf';

export function ApplicantNoticesPage() {
  const mountedRef = useRef(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedNotice, setSelectedNotice] = useState<Notice | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadNotices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const activeCycle = await cycleService.getActiveCycle();
      const list = await noticeService.getPublicNotices(activeCycle?.id);
      if (!mountedRef.current) return;
      setCycle(activeCycle);
      setNotices(list);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load admission notices.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadNotices();
  }, [loadNotices]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const n of notices) {
      if (n.category?.trim()) set.add(n.category.trim());
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [notices]);

  const filteredNotices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notices.filter((n) => {
      if (selectedCategory !== 'ALL' && (n.category ?? 'General') !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        (n.summary ?? '').toLowerCase().includes(q) ||
        (n.category ?? '').toLowerCase().includes(q)
      );
    });
  }, [notices, search, selectedCategory]);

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

  if (loading) {
    return <LoadingState rows={5} label="Loading admission notices..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadNotices()} />;
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Notices & Announcements' },
          ]}
        />
        <h1 className="text-xl font-bold text-cou-text-main">
          Notices &amp; Announcements
        </h1>
        <p className="text-sm text-cou-text-muted tabular-nums">
          {cycle
            ? `Official admission notices and circulars published for ${cycle.name}.`
            : 'Official admission notices and circulars published by the admission office.'}
        </p>
      </header>

      <section className="rounded-[4px] border border-cou-border bg-white p-4 space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="w-full md:max-w-sm">
            <SearchInput
              ariaLabel="Search notices"
              placeholder="Search by notice title or keyword..."
              value={search}
              onChange={setSearch}
            />
          </div>

          {categories.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter notices by category">
              {categories.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`min-h-[36px] rounded-[4px] px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-cou-blue text-white'
                        : 'bg-cou-bg-muted text-cou-text-muted hover:bg-cou-blue-light/50 hover:text-cou-blue'
                    }`}
                  >
                    {cat === 'ALL' ? 'All Notices' : cat}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {filteredNotices.length === 0 ? (
          <EmptyState
            title="No matching notices found"
            description="No admission notices match your current search or category filter."
          />
        ) : (
          <ul className="divide-y divide-cou-border">
            {filteredNotices.map((notice) => {
              const pdfUrl = noticePdfUrls[notice.id] ?? '#';
              const downloadName = getNoticePdfFileName(notice);
              return (
                <li
                  key={notice.id}
                  className="flex flex-col gap-3 py-4 first:pt-1 last:pb-1 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-cou-text-muted tabular-nums">
                      <span className="inline-flex items-center gap-1 font-medium text-cou-text-main">
                        <Calendar className="h-3.5 w-3.5 text-cou-blue" aria-hidden="true" />
                        {notice.publishedDate}
                      </span>
                      {notice.category && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{notice.category}</span>
                        </>
                      )}
                      {notice.pdfLabel && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{notice.pdfLabel}</span>
                        </>
                      )}
                    </div>
                    <h2 className="text-sm font-bold text-cou-text-main">{notice.title}</h2>
                    <p className="text-xs leading-relaxed text-cou-text-muted">
                      {notice.summary ||
                        'Official circular published by the Comilla University Admission Office.'}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setSelectedNotice(notice)}
                      className="!min-h-[38px] !px-3 !py-1.5 text-xs"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>View Details</span>
                    </Button>
                    <a
                      href={pdfUrl}
                      download={downloadName}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[4px] bg-cou-blue px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-cou-blue-dark whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download</span>
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Modal
        open={Boolean(selectedNotice)}
        onClose={() => setSelectedNotice(null)}
        title={selectedNotice?.title ?? 'Notice Details'}
        size="md"
        footer={
          selectedNotice ? (
            <div className="flex w-full flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setSelectedNotice(null)}
              >
                Close
              </Button>
              <a
                href={noticePdfUrls[selectedNotice.id] ?? '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[4px] border border-cou-border bg-white px-4 py-2 text-xs font-semibold text-cou-text-main hover:bg-cou-bg-muted"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open PDF</span>
              </a>
              <a
                href={noticePdfUrls[selectedNotice.id] ?? '#'}
                download={getNoticePdfFileName(selectedNotice)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[4px] bg-cou-blue px-4 py-2 text-xs font-semibold text-white hover:bg-cou-blue-dark"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download Circular</span>
              </a>
            </div>
          ) : null
        }
      >
        {selectedNotice && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-cou-text-muted tabular-nums">
              <span>Published: {selectedNotice.publishedDate}</span>
              {selectedNotice.category && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Category: {selectedNotice.category}</span>
                </>
              )}
              {selectedNotice.pdfLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Format: {selectedNotice.pdfLabel}</span>
                </>
              )}
            </div>

            <div className="rounded-[4px] border border-cou-border bg-cou-blue-light/30 p-4 text-sm leading-relaxed text-cou-text-main">
              {selectedNotice.summary ||
                'Please download the attached official circular PDF for complete instructions and schedule details.'}
            </div>

            {selectedNotice.attachmentFileName && (
              <div className="flex items-center gap-2 text-xs text-cou-text-muted">
                <FileText className="h-4 w-4 text-cou-blue" aria-hidden="true" />
                <span>Attachment: {selectedNotice.attachmentFileName}</span>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
