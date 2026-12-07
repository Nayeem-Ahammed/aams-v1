import { CheckCircle2 } from 'lucide-react';
import { PortalLogo } from './PortalLogo';

const PORTAL_STEPS = [
  'Register once and verify your eligibility across active undergraduate admission units.',
  'Submit one application for your chosen unit, upload required documents, and pay the fee.',
  'Download your Admit Card, check your assigned exam seat, and view published test results.',
];

export function AuthWelcomePanel() {
  return (
    <aside className="hidden lg:block lg:col-span-5">
      <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-6">
        <div className="flex items-center gap-3">
          <PortalLogo className="h-11 w-11 shrink-0" />
          <div>
            <h1 className="text-lg font-bold tracking-tight text-cou-text-main">
              Admission Portal (Prototype)
            </h1>
            <p className="text-xs text-cou-text-muted">
              Automated Admission Management System
            </p>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-cou-text-muted">
          Complete your undergraduate admission workflow online from registration to admission
          test result publication.
        </p>

        <ul className="mt-5 space-y-3 border-t border-cou-border pt-5">
          {PORTAL_STEPS.map((step) => (
            <li key={step} className="flex items-start gap-2.5 text-sm text-cou-text-main">
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-cou-blue"
                aria-hidden="true"
              />
              <span>{step}</span>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
