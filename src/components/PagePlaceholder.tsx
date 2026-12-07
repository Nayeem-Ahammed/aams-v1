import { useState } from 'react';
import { Card } from './Card';
import { Button } from './Button';
import { LoadingState } from './LoadingState';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';

type DemoViewState = 'ready' | 'loading' | 'empty' | 'error';

export function PagePlaceholder({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  const [viewState, setViewState] = useState<DemoViewState>('ready');

  return (
    <div className="space-y-4">
      <Card banner={title}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cou-border pb-3">
            <div>
              <p className="text-sm font-semibold text-cou-text-main">Coming in a later step</p>
              {description && (
                <p className="mt-0.5 text-xs text-cou-text-muted">{description}</p>
              )}
            </div>

            <div className="flex flex-wrap gap-2" role="group" aria-label="Preview screen states">
              <Button
                variant={viewState === 'ready' ? 'primary' : 'secondary'}
                onClick={() => setViewState('ready')}
                className="min-h-[44px] sm:min-h-[34px] px-3 py-1 text-xs"
              >
                Default
              </Button>
              <Button
                variant={viewState === 'loading' ? 'primary' : 'secondary'}
                onClick={() => setViewState('loading')}
                className="min-h-[44px] sm:min-h-[34px] px-3 py-1 text-xs"
              >
                Loading State
              </Button>
              <Button
                variant={viewState === 'empty' ? 'primary' : 'secondary'}
                onClick={() => setViewState('empty')}
                className="min-h-[44px] sm:min-h-[34px] px-3 py-1 text-xs"
              >
                Empty State
              </Button>
              <Button
                variant={viewState === 'error' ? 'primary' : 'secondary'}
                onClick={() => setViewState('error')}
                className="min-h-[44px] sm:min-h-[34px] px-3 py-1 text-xs"
              >
                Error State
              </Button>
            </div>
          </div>

          {viewState === 'loading' && <LoadingState rows={3} label={`Loading ${title}...`} />}
          {viewState === 'empty' && (
            <EmptyState
              title={`No ${title.toLowerCase()} records yet`}
              description="Coming in a later step. Data records will appear here once this module is built."
            />
          )}
          {viewState === 'error' && (
            <ErrorState
              message={`Sample error preview for ${title}.`}
              onRetry={() => setViewState('ready')}
            />
          )}
          {viewState === 'ready' && (
            <div className="space-y-4">
              <p className="text-sm text-cou-text-muted">
                This screen shell is wired with role-protected routing and layout chrome. Full
                interactive functionality is coming in a later step.
              </p>
              <EmptyState
                title={title}
                description="Coming in a later step."
              />
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
