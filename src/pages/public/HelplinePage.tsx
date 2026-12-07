import { Mail, MapPin, Phone, Clock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Breadcrumb, Card, InfoRow } from '../../components';

export function HelplinePage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <Breadcrumb items={[{ label: 'Home', to: '/' }, { label: 'Helpline' }]} />

      <Card banner="Admission Helpline">
        <div className="space-y-6">
          <p className="text-sm text-cou-text-muted">
            Contact the Comilla University Undergraduate Admission Support Desk for assistance
            with eligibility, document upload, fee payment, or admit card issues.
          </p>

          <div className="grid gap-6 md:grid-cols-2">
            <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-cou-text-main">
                <Phone className="h-4 w-4 text-cou-blue" aria-hidden="true" />
                Telephone &amp; Email Support
              </h3>
              <dl>
                <InfoRow label="Hotline" value="+880-1700-000000" />
                <InfoRow label="Alternate Desk" value="+880-1800-000000" />
                <InfoRow label="Email" value="admission.help@cou.ac.bd" tabular={false} />
              </dl>
            </div>

            <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-cou-text-main">
                <Clock className="h-4 w-4 text-cou-blue" aria-hidden="true" />
                Service Hours &amp; Desk Location
              </h3>
              <dl>
                <InfoRow label="Office Hours" value="09:00 AM – 04:00 PM (Sun–Thu)" tabular={false} />
                <InfoRow
                  label="Location"
                  value="Academic Building, Comilla University, Kotbari, Cumilla"
                  tabular={false}
                />
                <InfoRow label="Notice Updates" value="Check Admission Notices regularly" tabular={false} />
              </dl>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-cou-border bg-cou-blue-light/50 p-4 text-sm">
            <div className="flex items-center gap-2 text-cou-text-main">
              <MapPin className="h-4 w-4 shrink-0 text-cou-blue-dark" aria-hidden="true" />
              <span>Need to submit a formal issue ticket with your application reference?</span>
            </div>
            <Link
              to="/complaint"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[4px] bg-cou-blue px-4 py-2 text-xs font-semibold text-white hover:bg-cou-blue-dark"
            >
              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              Submit a Complaint
            </Link>
          </div>
        </div>
      </Card>
    </div>
  );
}
