import { Link } from 'react-router-dom';
import { Breadcrumb, Card } from '../../components';

const FAQ_ITEMS = [
  {
    question: 'Who is eligible to apply for Comilla University Undergraduate Admission 2026-2027?',
    answer:
      'Applicants must meet the minimum SSC GPA, HSC GPA, combined GPA, and allowed HSC academic group criteria set for the selected admission unit.',
  },
  {
    question: 'Can I edit my application after submitting and paying the fee?',
    answer:
      'Once an application is locked or paid, academic data cannot be freely altered. If a document is rejected by an administrator, you can re-upload the corrected file from your dashboard.',
  },
  {
    question: 'What documents are required during the application process?',
    answer:
      'You must upload a recent passport-size photograph with a clearly visible face, along with your SSC and HSC transcripts/marksheets in the supported formats.',
  },
  {
    question: 'My payment failed or timed out. Will I be charged twice?',
    answer:
      'Failed attempts do not mark your invoice as paid. You can safely retry payment from your Applicant Payment page and download the receipt once marked Paid.',
  },
  {
    question: 'When can I download my Admit Card and view my Exam Seat Plan?',
    answer:
      'After fee payment and document verification are completed and the administration publishes the admit cards and seat plan, both become available in your Applicant Dashboard.',
  },
];

export function FaqPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <Breadcrumb items={[{ label: 'Home', to: '/' }, { label: 'FAQ' }]} />

      <Card banner="Frequently Asked Questions (FAQ)">
        <div className="space-y-4">
          {FAQ_ITEMS.map((item) => (
            <div
              key={item.question}
              className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4"
            >
              <h3 className="text-sm font-bold text-cou-text-main">{item.question}</h3>
              <p className="mt-1.5 text-sm text-cou-text-muted">{item.answer}</p>
            </div>
          ))}

          <div className="border-t border-cou-border pt-4 text-sm text-cou-text-muted">
            Still need help? Visit our{' '}
            <Link to="/helpline" className="font-semibold text-cou-blue hover:underline">
              Helpline
            </Link>{' '}
            or submit an issue via{' '}
            <Link to="/complaint" className="font-semibold text-cou-blue hover:underline">
              Complaint
            </Link>
            .
          </div>
        </div>
      </Card>
    </div>
  );
}
