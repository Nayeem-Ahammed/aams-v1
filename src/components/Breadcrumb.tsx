import React from 'react';
import { Link } from 'react-router-dom';

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

interface BreadcrumbProps {
  items: BreadcrumbItem[];
  className?: string;
}

export function Breadcrumb({ items, className = '' }: BreadcrumbProps) {
  return (
    <nav aria-label="Breadcrumb" className={`flex min-w-0 items-center gap-2 text-xs ${className}`}>
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <React.Fragment key={`${item.label}_${idx}`}>
            {idx > 0 && (
              <span aria-hidden="true" className="text-cou-text-muted shrink-0">
                /
              </span>
            )}
            {item.to && !isLast ? (
              <Link
                to={item.to}
                className="truncate text-cou-text-muted hover:text-cou-blue whitespace-nowrap"
              >
                {item.label}
              </Link>
            ) : (
              <span
                aria-current={isLast ? 'page' : undefined}
                className={`truncate ${
                  isLast ? 'font-semibold text-cou-text-main' : 'text-cou-text-muted'
                }`}
              >
                {item.label}
              </span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}
