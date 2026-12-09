import React from 'react';
import { Button } from './Button';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected application error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught error:', error, info);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      let friendlyMessage = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed?.error) {
          friendlyMessage = `Cloud sync permission error during ${parsed.operationType ?? 'operation'} (${parsed.path ?? 'unknown path'}): ${parsed.error}`;
        }
      } catch {
        // Non-JSON runtime error; preserve original message
      }

      return (
        <div className="mx-auto my-12 max-w-lg rounded-[4px] border border-cou-border bg-cou-surface p-6">
          <h1 className="text-lg font-semibold text-cou-text">Something went wrong</h1>
          <p className="mt-2 text-sm text-cou-text-muted">{friendlyMessage}</p>
          <div className="mt-4 flex gap-3">
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.assign('/');
              }}
            >
              Return Home
            </Button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
