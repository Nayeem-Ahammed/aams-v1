import { Skeleton } from './Skeleton';

export function LoadingState({ rows = 3, label = 'Loading...' }: { rows?: number; label?: string }) {
  return (
    <div className="space-y-3 py-2" role="status" aria-label={label}>
      <Skeleton variant="line" className="w-44" />
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} variant="block" className="h-10" />
      ))}
    </div>
  );
}
