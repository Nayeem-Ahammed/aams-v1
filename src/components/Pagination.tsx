import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  className?: string;
}

function getVisiblePages(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p += 1) {
    pages.push(p);
  }
  if (end < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

export function Pagination({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  className = '',
}: PaginationProps) {
  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startItem = totalItems === 0 ? 0 : (safePage - 1) * safePageSize + 1;
  const endItem = Math.min(totalItems, safePage * safePageSize);
  const visiblePages = getVisiblePages(safePage, totalPages);

  return (
    <nav
      aria-label="Pagination"
      className={`flex flex-wrap items-center justify-between gap-3 pt-2 ${className}`}
    >
      <p className="text-xs text-cou-text-muted tabular-nums">
        {totalItems === 0
          ? 'Showing 0 results'
          : `Showing ${startItem}–${endItem} of ${totalItems}`}
      </p>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          aria-label="Previous page"
          className="inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1 rounded-[4px] border border-cou-border bg-white px-2.5 text-xs font-semibold text-cou-text-main hover:bg-cou-bg-page disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Prev</span>
        </button>

        {/* Mobile collapsed indicator */}
        <span className="px-2 text-xs font-medium text-cou-text-main tabular-nums md:hidden">
          Page {safePage} of {totalPages}
        </span>

        {/* Tablet & Desktop page buttons */}
        <div className="hidden items-center gap-1 md:flex">
          {visiblePages.map((entry, idx) =>
            entry === 'ellipsis' ? (
              <span
                key={`ellipsis_${idx}`}
                className="px-1.5 text-xs text-cou-text-muted"
                aria-hidden="true"
              >
                ...
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                onClick={() => onPageChange(entry)}
                aria-current={entry === safePage ? 'page' : undefined}
                aria-label={`Page ${entry}`}
                className={`inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[4px] border px-2 text-xs font-semibold tabular-nums transition-colors ${
                  entry === safePage
                    ? 'border-cou-blue bg-cou-blue text-white'
                    : 'border-cou-border bg-white text-cou-text-main hover:bg-cou-bg-page'
                }`}
              >
                {entry}
              </button>
            )
          )}
        </div>

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= totalPages}
          aria-label="Next page"
          className="inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1 rounded-[4px] border border-cou-border bg-white px-2.5 text-xs font-semibold text-cou-text-main hover:bg-cou-bg-page disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
        >
          <span>Next</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
