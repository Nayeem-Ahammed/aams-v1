import React, { useState } from 'react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Select,
  TextArea,
  TextInput,
} from '../../components';
import { validateEmail } from '../../services/validators';

interface ComplaintErrors {
  fullName?: string;
  email?: string;
  category?: string;
  details?: string;
}

const COMPLAINT_CATEGORIES = [
  { value: 'ELIGIBILITY', label: 'Eligibility / Academic Record' },
  { value: 'DOCUMENT', label: 'Document Upload / Photo Verification' },
  { value: 'PAYMENT', label: 'Fee Payment / Receipt' },
  { value: 'ADMIT_SEAT', label: 'Admit Card / Seat Plan' },
  { value: 'OTHER', label: 'Other Admission Inquiry' },
];

export function ComplaintPage() {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [applicationRef, setApplicationRef] = useState('');
  const [category, setCategory] = useState('PAYMENT');
  const [details, setDetails] = useState('');
  const [errors, setErrors] = useState<ComplaintErrors>({});
  const [submittedTicket, setSubmittedTicket] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittedTicket(null);

    const nextErrors: ComplaintErrors = {};
    if (!fullName.trim()) nextErrors.fullName = 'Full name is required.';
    const emailErr = validateEmail(email);
    if (emailErr) nextErrors.email = emailErr;
    if (!category) nextErrors.category = 'Please choose an issue category.';
    if (details.trim().length < 15) {
      nextErrors.details = 'Please describe your issue in at least 15 characters.';
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const ticketCode = `COU-CMP-${Date.now().toString().slice(-6)}`;
    setSubmittedTicket(ticketCode);
    setFullName('');
    setEmail('');
    setApplicationRef('');
    setDetails('');
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <Breadcrumb items={[{ label: 'Home', to: '/' }, { label: 'Complaint' }]} />

      <Card banner="Admission Complaint & Support Desk">
        <div className="space-y-5">
          <p className="text-sm text-cou-text-muted">
            Submit an admission complaint or correction request regarding documents, fee
            payments, admit card, or seat allocation. Keep your reference number for follow-up.
          </p>

          {submittedTicket && (
            <Alert
              variant="success"
              message={`Complaint recorded under reference ${submittedTicket}. Our Admission Helpline team will review it during office hours.`}
            />
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextInput
                id="complaint-name"
                label="Full Name"
                required
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (errors.fullName) setErrors((prev) => ({ ...prev, fullName: undefined }));
                }}
                error={errors.fullName}
                placeholder="Applicant full name"
              />

              <TextInput
                id="complaint-email"
                label="Email Address"
                type="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errors.email) setErrors((prev) => ({ ...prev, email: undefined }));
                }}
                error={errors.email}
                placeholder="applicant@student.edu"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                id="complaint-category"
                label="Issue Category"
                required
                value={category}
                options={COMPLAINT_CATEGORIES}
                onChange={(e) => setCategory(e.target.value)}
                error={errors.category}
              />

              <TextInput
                id="complaint-ref"
                label="Application / Roll Number (Optional)"
                value={applicationRef}
                onChange={(e) => setApplicationRef(e.target.value)}
                placeholder="e.g. APP-2026-0001"
              />
            </div>

            <TextArea
              id="complaint-details"
              label="Complaint Details"
              required
              rows={4}
              value={details}
              onChange={(e) => {
                setDetails(e.target.value);
                if (errors.details) setErrors((prev) => ({ ...prev, details: undefined }));
              }}
              error={errors.details}
              placeholder="Describe the issue clearly, including transaction ID or unit if applicable..."
            />

            <Button type="submit" variant="primary">
              Submit Complaint
            </Button>
          </form>
        </div>
      </Card>
    </div>
  );
}
