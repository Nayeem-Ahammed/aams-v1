import { Link } from 'react-router-dom';
import { Breadcrumb, Card } from '../../components';

const GUIDELINE_STEPS = [
  {
    step: 'Step 1: Check Eligibility',
    details:
      'Review unit-wise SSC and HSC GPA requirements, allowed HSC groups, and minimum combined GPA on the Admission Units section before starting your application.',
  },
  {
    step: 'Step 2: Register & Log In',
    details:
      'Create an applicant account using your valid email address, active mobile number, and academic roll/board details. Keep your credentials safe for future logins.',
  },
  {
    step: 'Step 3: Complete Online Application',
    details:
      'Fill in personal, guardian, and academic records carefully. Select your eligible admission unit and verify every entry before submitting the application.',
  },
  {
    step: 'Step 4: Upload Required Documents',
    details:
      'Upload a clear passport-size photograph (face clearly visible) along with your SSC and HSC academic transcripts or marksheets within the allowed file format and size limits.',
  },
  {
    step: 'Step 5: Pay Application Fee',
    details:
      'Complete the unit application fee payment through the supported online payment method and download your payment confirmation receipt.',
  },
  {
    step: 'Step 6: Download Admit Card & Check Seat Plan',
    details:
      'Once your documents and fee payment are verified and admit cards are published, download your admit card and check your assigned exam center and room.',
  },
];

export function ApplicationGuidelinePage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <Breadcrumb items={[{ label: 'Home', to: '/' }, { label: 'Application Guideline' }]} />

      <Card banner="Application Guideline">
        <div className="space-y-6">
          <p className="text-sm text-cou-text-muted">
            Follow the step-by-step instructions below to complete your Comilla University
            Undergraduate Admission 2026-2027 application smoothly.
          </p>

          <ol className="space-y-4">
            {GUIDELINE_STEPS.map((item) => (
              <li
                key={item.step}
                className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4"
              >
                <h3 className="text-sm font-bold text-cou-blue-dark">{item.step}</h3>
                <p className="mt-1 text-sm text-cou-text-muted">{item.details}</p>
              </li>
            ))}
          </ol>

          <div className="flex flex-wrap items-center gap-3 border-t border-cou-border pt-4">
            <Link
              to="/register"
              className="cou-apply-btn inline-flex min-h-[40px] items-center rounded-[4px] px-5 py-2 text-sm"
            >
              Apply Online
            </Link>
            <Link
              to="/login"
              className="inline-flex min-h-[40px] items-center rounded-[4px] border border-cou-border px-4 py-2 text-sm font-medium text-cou-text-main hover:bg-cou-bg-page"
            >
              Applicant Login
            </Link>
          </div>
        </div>
      </Card>
    </div>
  );
}
