import React from 'react';

interface InfoRowProps {
  label: string;
  value: React.ReactNode;
  tabular?: boolean;
  className?: string;
}

export function InfoRow({
  label,
  value,
  tabular = true,
  className = '',
}: InfoRowProps) {
  return (
    <div
      className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-cou-border py-2.5 text-sm last:border-b-0 ${className}`}
    >
      <dt className="text-xs font-medium text-cou-text-muted">{label}:</dt>
      <dd
        className={`min-w-0 text-right font-medium text-cou-text-main ${
          tabular ? 'tabular-nums' : ''
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
