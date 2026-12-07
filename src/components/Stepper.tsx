import { AlertCircle, Check } from 'lucide-react';

export interface StepperStep {
  id: string;
  label: string;
  status: 'completed' | 'current' | 'upcoming' | 'error';
}

interface StepperProps {
  steps: StepperStep[];
  className?: string;
}

export function Stepper({ steps, className = '' }: StepperProps) {
  return (
    <nav aria-label="Progress steps" className={`overflow-x-auto ${className}`}>
      <ol className="flex min-w-max items-center gap-3 py-1">
        {steps.map((step, index) => {
          const isCompleted = step.status === 'completed';
          const isCurrent = step.status === 'current';
          const isError = step.status === 'error';

          return (
            <li key={step.id} className="flex items-center gap-2.5">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold tabular-nums ${
                    isCompleted
                      ? 'border-cou-green bg-cou-green text-white'
                      : isCurrent
                        ? 'border-cou-blue bg-cou-blue text-white'
                        : isError
                          ? 'border-cou-red bg-cou-red-light text-cou-red'
                          : 'border-cou-border bg-white text-cou-text-muted'
                  }`}
                >
                  {isCompleted ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : isError ? (
                    <AlertCircle className="h-3.5 w-3.5" />
                  ) : (
                    index + 1
                  )}
                </span>
                <span
                  aria-current={isCurrent ? 'step' : undefined}
                  className={`text-xs whitespace-nowrap ${
                    isCurrent
                      ? 'font-semibold text-cou-blue'
                      : isError
                        ? 'font-semibold text-cou-red'
                        : isCompleted
                          ? 'font-medium text-cou-text-main'
                          : 'font-medium text-cou-text-muted'
                  }`}
                >
                  {step.label}
                </span>
              </div>

              {index < steps.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`h-px w-6 shrink-0 ${
                    isCompleted ? 'bg-cou-green' : 'bg-cou-border'
                  }`}
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
