import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { DEV_DEMO_CREDENTIALS } from '../data/seed';

// DEV-ONLY: Collapsible prototype demo credentials reference box for testing; removed in Phase 2.
export function DevDemoCredentialsBox() {
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-5 rounded-[4px] border border-cou-border bg-cou-bg-page">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs font-semibold text-cou-text-main hover:bg-white/70"
      >
        <span>DEV-ONLY: Demo credentials</span>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-cou-text-muted" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-cou-text-muted" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="border-t border-cou-border px-3.5 py-3 text-xs text-cou-text-muted space-y-2.5">
          {DEV_DEMO_CREDENTIALS.map((cred) => (
            <div key={cred.roleLabel} className="space-y-0.5">
              <p className="font-semibold text-cou-text-main">{cred.roleLabel}</p>
              <p className="tabular-nums">
                Email: <code className="font-mono text-cou-text-main">{cred.email}</code>
              </p>
              <p className="tabular-nums">
                Password: <code className="font-mono text-cou-text-main">{cred.password}</code>
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
