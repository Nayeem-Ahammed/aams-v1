import { Link } from 'react-router-dom';
import { BookOpen, Clock, HelpCircle, Mail, MapPin, MessageSquareWarning, Phone } from 'lucide-react';
import { Breadcrumb, InfoRow } from '../../components';

const SUPPORT_TOPICS = [
  {
    title: 'Eligibility & Academic Verification',
    detail:
      'Enter your exact SSC and HSC Education Board, Roll Number, and GPA (out of 5.00). Eligible units are automatically calculated from your verified academic record.',
    to: '/applicant/eligibility',
    cta: 'Open Academic Information',
  },
  {
    title: 'Photo & Signature Specifications',
    detail:
      'Upload a clear recent portrait photograph (300×300 px, max 100 KB, JPEG/PNG) and your signature (100×20 px, max 100 KB) after submitting the application form.',
    to: '/applicant/documents',
    cta: 'Open Documents',
  },
  {
    title: 'Fee Payment & Confirmation',
    detail:
      'Once documents are verified, complete the unit application fee payment to confirm your application and unlock your Admit Card.',
    to: '/applicant/payment',
    cta: 'Open Payment Information',
  },
  {
    title: 'Admit Card, Seat Plan & Results',
    detail:
      'Admit cards, room/seat allocations, and merit results become downloadable directly from your portal as soon as published by the admission office.',
    to: '/applicant/status',
    cta: 'View Admission Roadmap',
  },
];

export function ApplicantSupportPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Help & Support' },
          ]}
        />
        <h1 className="text-xl font-bold text-cou-text-main">Help &amp; Support</h1>
        <p className="text-sm text-cou-text-muted">
          Comilla University Undergraduate Admission Support Desk and quick troubleshooting guides.
        </p>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-[4px] border border-cou-border bg-white p-5 space-y-4">
          <h2 className="flex items-center gap-2 border-b border-cou-border pb-3 text-base font-bold text-cou-text-main">
            <Phone className="h-4 w-4 text-cou-blue" aria-hidden="true" />
            Telephone &amp; Email Helpdesk
          </h2>
          <dl>
            <InfoRow label="Admission Hotline" value="+880-1700-000000" />
            <InfoRow label="Alternate Desk" value="+880-1800-000000" />
            <InfoRow label="Official Email" value="admission.help@cou.ac.bd" tabular={false} />
          </dl>
        </section>

        <section className="rounded-[4px] border border-cou-border bg-white p-5 space-y-4">
          <h2 className="flex items-center gap-2 border-b border-cou-border pb-3 text-base font-bold text-cou-text-main">
            <Clock className="h-4 w-4 text-cou-blue" aria-hidden="true" />
            Office Hours &amp; Location
          </h2>
          <dl>
            <InfoRow label="Service Hours" value="09:00 AM – 04:00 PM (Sun–Thu)" tabular={false} />
            <InfoRow
              label="Office Location"
              value="Academic Building, Comilla University, Kotbari, Cumilla"
              tabular={false}
            />
            <InfoRow label="Support SLA" value="Within 1 working day" tabular={false} />
          </dl>
        </section>
      </div>

      <section className="rounded-[4px] border border-cou-border bg-white p-5 space-y-4">
        <h2 className="flex items-center gap-2 border-b border-cou-border pb-3 text-base font-bold text-cou-text-main">
          <HelpCircle className="h-4 w-4 text-cou-blue" aria-hidden="true" />
          Common Admission Help Topics
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {SUPPORT_TOPICS.map((topic) => (
            <div
              key={topic.title}
              className="flex flex-col justify-between rounded-[4px] border border-cou-border bg-cou-bg-muted p-4 space-y-3"
            >
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-cou-text-main">{topic.title}</h3>
                <p className="text-xs leading-relaxed text-cou-text-muted">{topic.detail}</p>
              </div>
              <div>
                <Link
                  to={topic.to}
                  className="text-xs font-semibold text-cou-blue hover:underline"
                >
                  {topic.cta} →
                </Link>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-[4px] border border-cou-border bg-cou-blue-light/30 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-cou-blue" aria-hidden="true" />
          <div className="space-y-0.5">
            <h3 className="text-sm font-bold text-cou-text-main">
              Need to report a payment or verification issue?
            </h3>
            <p className="text-xs text-cou-text-muted">
              Review the full Application Guideline or submit a formal support complaint with your Application Number.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            to="/guideline"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[4px] border border-cou-border bg-white px-3.5 py-2 text-xs font-semibold text-cou-text-main hover:bg-cou-bg-muted whitespace-nowrap"
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Guideline</span>
          </Link>
          <Link
            to="/complaint"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[4px] bg-cou-blue px-4 py-2 text-xs font-semibold text-white hover:bg-cou-blue-dark whitespace-nowrap"
          >
            <MessageSquareWarning className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Submit Complaint</span>
          </Link>
          <a
            href="mailto:admission.help@cou.ac.bd"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[4px] border border-cou-border bg-white px-3.5 py-2 text-xs font-semibold text-cou-text-main hover:bg-cou-bg-muted whitespace-nowrap"
          >
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Email Desk</span>
          </a>
        </div>
      </section>
    </div>
  );
}
