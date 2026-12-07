import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { LoadingState } from './LoadingState';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { SearchInput } from './SearchInput';
import { Pagination } from './Pagination';

export interface TableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  tabular?: boolean;
  hideOnTablet?: boolean;
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
}

interface TableProps<T> {
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  caption?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  pagination?: boolean;
  pageSize?: number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  onRowClick?: (row: T) => void;
}

type SortDirection = 'asc' | 'desc';

export function Table<T>({
  columns,
  rows,
  rowKey,
  caption,
  searchable = false,
  searchPlaceholder = 'Search records...',
  searchFilter,
  pagination = false,
  pageSize = 10,
  loading = false,
  error = null,
  onRetry,
  emptyTitle = 'No records found',
  emptyDescription = 'Records will appear here once available.',
  emptyAction,
  onRowClick,
}: TableProps<T>) {
  const [query, setQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [sortState, setSortState] = useState<{ key: string; direction: SortDirection } | null>(
    null
  );

  const filteredRows = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!searchable || !trimmed) return rows;
    if (searchFilter) {
      return rows.filter((row) => searchFilter(row, trimmed));
    }
    return rows.filter((row) =>
      JSON.stringify(row).toLowerCase().includes(trimmed)
    );
  }, [rows, query, searchable, searchFilter]);

  const sortedRows = useMemo(() => {
    if (!sortState) return filteredRows;
    const col = columns.find((c) => c.key === sortState.key);
    if (!col || !col.sortable) return filteredRows;

    const getVal = (row: T): string | number => {
      if (col.sortValue) return col.sortValue(row);
      const raw = (row as Record<string, unknown>)[col.key];
      if (typeof raw === 'number' || typeof raw === 'string') return raw;
      return String(raw ?? '');
    };

    const copy = [...filteredRows];
    copy.sort((a, b) => {
      const va = getVal(a);
      const vb = getVal(b);
      let cmp = 0;
      if (typeof va === 'number' && typeof vb === 'number') {
        cmp = va - vb;
      } else {
        cmp = String(va).localeCompare(String(vb), undefined, { numeric: true });
      }
      return sortState.direction === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [filteredRows, sortState, columns]);

  useEffect(() => {
    setCurrentPage(1);
  }, [query, rows.length, pageSize]);

  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / safePageSize));
  const clampedPage = Math.min(currentPage, totalPages);

  const displayedRows = useMemo(() => {
    if (!pagination) return sortedRows;
    const start = (clampedPage - 1) * safePageSize;
    return sortedRows.slice(start, start + safePageSize);
  }, [pagination, sortedRows, clampedPage, safePageSize]);

  const handleToggleSort = (col: TableColumn<T>) => {
    if (!col.sortable) return;
    setSortState((prev) => {
      if (!prev || prev.key !== col.key) {
        return { key: col.key, direction: 'asc' };
      }
      if (prev.direction === 'asc') {
        return { key: col.key, direction: 'desc' };
      }
      return null;
    });
  };

  return (
    <div className="space-y-3">
      {searchable && (
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder={searchPlaceholder}
          ariaLabel={searchPlaceholder}
        />
      )}

      {loading ? (
        <LoadingState rows={4} label="Loading table data..." />
      ) : error ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : sortedRows.length === 0 ? (
        <EmptyState
          title={query.trim() ? 'No matching records' : emptyTitle}
          description={
            query.trim()
              ? 'Try adjusting your search query.'
              : emptyDescription
          }
          action={emptyAction}
        />
      ) : (
        <>
          {/* Mobile (<768px): stacked Label: value cards */}
          <div className="space-y-2.5 md:hidden">
            {displayedRows.map((row) => (
              <div
                key={rowKey(row)}
                role={onRowClick ? 'button' : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
                className={`rounded-[4px] border border-cou-border bg-white p-3.5 space-y-1.5 ${
                  onRowClick ? 'cursor-pointer transition-colors hover:bg-cou-blue-light/25' : ''
                }`}
              >
                {columns.map((col) => (
                  <div
                    key={col.key}
                    className="flex items-baseline justify-between gap-3 text-sm"
                  >
                    <span className="shrink-0 text-xs font-medium text-cou-text-muted">
                      {col.header}:
                    </span>
                    <span
                      className={`min-w-0 truncate text-right font-medium text-cou-text-main ${
                        col.tabular ? 'tabular-nums' : ''
                      }`}
                    >
                      {col.render(row)}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>

          {/* Tablet (768px-1023px) & Desktop (>=1024px) */}
          <div className="hidden md:block overflow-x-auto rounded-[4px] border border-cou-border bg-white">
            <table className="w-full border-collapse text-left text-sm">
              {caption && <caption className="sr-only">{caption}</caption>}
              <thead className="sticky top-0 z-10 border-b border-cou-border bg-cou-bg-page">
                <tr className="h-[40px]">
                  {columns.map((col) => {
                    const isSorted = sortState?.key === col.key;
                    const ariaSort = col.sortable
                      ? isSorted
                        ? sortState.direction === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                      : undefined;

                    return (
                      <th
                        key={col.key}
                        scope="col"
                        aria-sort={ariaSort}
                        className={`px-3.5 py-2 text-xs font-semibold text-cou-text-muted whitespace-nowrap ${
                          col.align === 'right' ? 'text-right' : 'text-left'
                        } ${col.hideOnTablet ? 'hidden lg:table-cell' : ''}`}
                      >
                        {col.sortable ? (
                          <button
                            type="button"
                            onClick={() => handleToggleSort(col)}
                            className={`inline-flex items-center gap-1 font-semibold text-cou-text-muted hover:text-cou-text-main whitespace-nowrap ${
                              col.align === 'right' ? 'flex-row-reverse' : ''
                            }`}
                          >
                            <span>{col.header}</span>
                            {isSorted ? (
                              sortState.direction === 'asc' ? (
                                <ArrowUp className="h-3.5 w-3.5 text-cou-blue" aria-hidden="true" />
                              ) : (
                                <ArrowDown className="h-3.5 w-3.5 text-cou-blue" aria-hidden="true" />
                              )
                            ) : (
                              <ArrowUpDown className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                            )}
                          </button>
                        ) : (
                          col.header
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-cou-border">
                {displayedRows.map((row) => (
                  <tr
                    key={rowKey(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onRowClick(row);
                            }
                          }
                        : undefined
                    }
                    className={`h-[40px] transition-colors ${
                      onRowClick
                        ? 'cursor-pointer hover:bg-cou-blue-light/30'
                        : 'hover:bg-cou-bg-page/70'
                    }`}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`px-3.5 py-2 text-sm text-cou-text-main ${
                          col.align === 'right' ? 'text-right' : 'text-left'
                        } ${col.tabular ? 'tabular-nums' : ''} ${
                          col.hideOnTablet ? 'hidden lg:table-cell' : ''
                        }`}
                      >
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {pagination && (
            <Pagination
              currentPage={clampedPage}
              totalItems={sortedRows.length}
              pageSize={safePageSize}
              onPageChange={setCurrentPage}
            />
          )}
        </>
      )}
    </div>
  );
}
