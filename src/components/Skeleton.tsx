interface SkeletonProps {
  variant?: 'block' | 'line' | 'card';
  lines?: number;
  className?: string;
}

export function Skeleton({
  variant = 'block',
  lines = 1,
  className = '',
}: SkeletonProps) {
  if (variant === 'card') {
    return (
      <div
        aria-hidden="true"
        className={`rounded-[4px] border border-cou-border bg-cou-surface p-4 space-y-3 ${className}`}
      >
        <div className="h-4 w-1/3 animate-pulse motion-reduce:animate-none rounded bg-cou-border" />
        <div className="h-8 w-full animate-pulse motion-reduce:animate-none rounded bg-cou-bg-page" />
        <div className="h-3.5 w-2/3 animate-pulse motion-reduce:animate-none rounded bg-cou-bg-page" />
      </div>
    );
  }

  if (variant === 'line') {
    if (lines > 1) {
      return (
        <div aria-hidden="true" className={`space-y-2 ${className}`}>
          {Array.from({ length: lines }).map((_, idx) => (
            <div
              key={idx}
              className={`h-4 animate-pulse motion-reduce:animate-none rounded bg-cou-border ${
                idx === lines - 1 ? 'w-3/4' : 'w-full'
              }`}
            />
          ))}
        </div>
      );
    }

    return (
      <div
        aria-hidden="true"
        className={`h-4 w-full animate-pulse motion-reduce:animate-none rounded bg-cou-border ${className}`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`h-16 w-full animate-pulse motion-reduce:animate-none rounded-[4px] bg-cou-bg-page ${className}`}
    />
  );
}
