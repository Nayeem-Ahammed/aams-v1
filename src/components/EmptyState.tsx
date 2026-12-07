import React from 'react';
import { Inbox } from 'lucide-react';

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[4px] border border-dashed border-cou-border bg-cou-bg-page px-6 py-8 text-center">
      <Inbox className="mb-2.5 h-7 w-7 text-cou-text-muted" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-cou-text-main">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-cou-text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
