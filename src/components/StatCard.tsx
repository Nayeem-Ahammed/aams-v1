interface StatCardProps {
  label: string;
  value: string | number;
  caption?: string;
  className?: string;
}

export function StatCard({ label, value, caption, className = '' }: StatCardProps) {
  return (
    <div
      className={`rounded-[4px] border border-cou-border bg-cou-surface p-4 ${className}`}
    >
      <p className="text-xs font-medium text-cou-text-muted">{label}</p>
      <p className="mt-1.5 text-2xl font-bold tracking-tight text-cou-text-main tabular-nums">
        {value}
      </p>
      {caption && (
        <p className="mt-1 text-xs text-cou-text-muted tabular-nums">{caption}</p>
      )}
    </div>
  );
}
