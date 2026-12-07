// DEV-ONLY: Component Gallery (removed in Phase 2)
import { useState } from 'react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DateInput,
  EmptyState,
  ErrorState,
  FileInput,
  InfoRow,
  LoadingState,
  Modal,
  Pagination,
  PasswordInput,
  RadioGroup,
  SearchInput,
  Select,
  Skeleton,
  StatCard,
  StatusBadge,
  Stepper,
  Table,
  Tabs,
  TextArea,
  TextInput,
  useToast,
  type ModalSize,
  type TableColumn,
} from '../../components';

interface SampleRow {
  id: string;
  unit: string;
  applicant: string;
  gpa: string;
  status: string;
}

const SAMPLE_ROWS: SampleRow[] = [
  { id: '1', unit: 'Unit A', applicant: 'Nusrat Jahan', gpa: '9.50', status: 'CONFIRMED' },
  { id: '2', unit: 'Unit B', applicant: 'Tariqul Islam', gpa: '8.75', status: 'DOC_EXCEPTION' },
  { id: '3', unit: 'Unit C', applicant: 'Farhana Akter', gpa: '8.40', status: 'PAYMENT_PENDING' },
  { id: '4', unit: 'Unit A', applicant: 'Mahmudul Hasan', gpa: '9.10', status: 'ADMIT_CARD_ISSUED' },
  { id: '5', unit: 'Unit B', applicant: 'Sadia Afrin', gpa: '8.20', status: 'SUBMITTED' },
  { id: '6', unit: 'Unit C', applicant: 'Rakibul Islam', gpa: '7.95', status: 'SEAT_ASSIGNED' },
];

const SAMPLE_COLUMNS: TableColumn<SampleRow>[] = [
  {
    key: 'unit',
    header: 'Unit',
    sortable: true,
    render: (r) => <span className="font-semibold">{r.unit}</span>,
  },
  {
    key: 'applicant',
    header: 'Applicant',
    sortable: true,
    render: (r) => r.applicant,
  },
  {
    key: 'gpa',
    header: 'Combined GPA',
    align: 'right',
    tabular: true,
    sortable: true,
    hideOnTablet: true,
    render: (r) => r.gpa,
  },
  {
    key: 'status',
    header: 'Status',
    render: (r) => <StatusBadge status={r.status} />,
  },
];

export function DevComponentGalleryPage() {
  const toast = useToast();

  // Form states
  const [textVal, setTextVal] = useState('Nusrat Jahan');
  const [passVal, setPassVal] = useState('student123');
  const [areaVal, setAreaVal] = useState('Science group applicant.');
  const [selectVal, setSelectVal] = useState('A');
  const [checked, setChecked] = useState(true);
  const [radioVal, setRadioVal] = useState('A');
  const [dateVal, setDateVal] = useState('2026-12-15');
  const [fileVal, setFileVal] = useState<File | null>(null);

  // Interactive feedback states
  const [modalSize, setModalSize] = useState<ModalSize | null>(null);
  const [confirmMode, setConfirmMode] = useState<'primary' | 'danger' | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(1);
  const [tableViewMode, setTableViewMode] = useState<'ready' | 'loading' | 'empty' | 'error'>('ready');
  const [dismissedInfo, setDismissedInfo] = useState(false);

  const handleConfirmDemo = async (reason?: string) => {
    setConfirmLoading(true);
    await new Promise((r) => setTimeout(r, 400));
    setConfirmLoading(false);
    setConfirmMode(null);
    toast.success(reason ? `Action confirmed: ${reason}` : 'Action confirmed');
  };

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 md:px-6 md:py-8">
      {/* DEV-ONLY Header */}
      <header className="space-y-2 border-b border-cou-border pb-4">
        <Breadcrumb
          items={[
            { label: 'Home', to: '/' },
            { label: 'DEV-ONLY: Component Gallery' },
          ]}
        />
        <h1 className="text-2xl font-bold text-cou-text-main">
          DEV-ONLY: Component Gallery (removed in Phase 2)
        </h1>
        <p className="text-sm text-cou-text-muted">
          Shared UI component variants, interactive states, overlays, and responsive layouts.
        </p>
      </header>

      {/* Buttons & Badges */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card banner="Buttons">
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2.5">
              <Button variant="primary-blue">Primary Blue</Button>
              <Button variant="unit-outline">Unit Outline</Button>
              <Button variant="unit-outline" active>
                Unit Active
              </Button>
              <Button variant="apply-green">Apply Green</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="danger">Danger</Button>
              <Button variant="ghost">Ghost</Button>
            </div>
            <div className="flex flex-wrap gap-2.5 border-t border-cou-border pt-3">
              <Button variant="primary-blue" loading>
                Loading...
              </Button>
              <Button variant="apply-green" disabled>
                Disabled
              </Button>
              <Button variant="danger" disabled>
                Danger Disabled
              </Button>
            </div>
          </div>
        </Card>

        <Card banner="Status Badges, StatCards & Stepper">
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <StatusBadge status="DRAFT" />
              <StatusBadge status="SUBMITTED" />
              <StatusBadge status="DOC_EXCEPTION" />
              <StatusBadge status="DOCUMENTS_REJECTED" />
              <StatusBadge status="CONFIRMED" />
              <StatusBadge status="RESULT_PUBLISHED" />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <StatCard label="Total Applicants" value="1,240" caption="Current cycle" />
              <StatCard label="Total Collected" value="BDT 420,500" caption="Verified fees" />
            </div>

            <Stepper
              steps={[
                { id: '1', label: 'Eligibility', status: 'completed' },
                { id: '2', label: 'Application', status: 'completed' },
                { id: '3', label: 'Documents', status: 'current' },
                { id: '4', label: 'Payment', status: 'upcoming' },
              ]}
            />
          </div>
        </Card>
      </div>

      {/* FormField Variants */}
      <Card banner="FormField Variants & States">
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div className="space-y-4">
            <TextInput
              label="Text Input (Default)"
              required
              value={textVal}
              onChange={(e) => setTextVal(e.target.value)}
              hint="Enter applicant full name."
            />
            <TextInput
              label="Text Input (Error State)"
              required
              value="AB"
              onChange={() => {}}
              error="Full name must be at least 3 characters."
            />
            <TextInput
              label="Text Input (Disabled & Read-Only)"
              value="APP-2026-000142"
              readOnly
              hint="Read-only reference number."
            />
            <TextInput
              label="Text Input (Disabled)"
              value="Locked value"
              disabled
            />
            <PasswordInput
              label="Password Input"
              required
              value={passVal}
              onChange={(e) => setPassVal(e.target.value)}
              hint="Includes show/hide password toggle."
            />
            <DateInput
              label="Date Input"
              required
              value={dateVal}
              onChange={(e) => setDateVal(e.target.value)}
              hint="Admission cycle opening date."
            />
          </div>

          <div className="space-y-4">
            <Select
              label="Select Unit"
              required
              value={selectVal}
              onChange={(e) => setSelectVal(e.target.value)}
              options={[
                { value: 'A', label: 'Unit A — Science' },
                { value: 'B', label: 'Unit B — Arts and Humanities' },
                { value: 'C', label: 'Unit C — Business Studies' },
              ]}
            />
            <TextArea
              label="TextArea"
              value={areaVal}
              onChange={(e) => setAreaVal(e.target.value)}
              hint="Optional remarks."
            />
            <RadioGroup
              name="gallery-unit"
              label="RadioGroup"
              required
              value={radioVal}
              onChange={setRadioVal}
              options={[
                { value: 'A', label: 'Unit A', description: 'Science & Engineering' },
                { value: 'B', label: 'Unit B', description: 'Arts & Humanities' },
              ]}
            />
            <Checkbox
              label="I confirm all academic details are accurate"
              required
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <FileInput
              label="File Input (Transcript)"
              required
              accept=".pdf,.jpg,.jpeg,.png"
              file={fileVal}
              onFileChange={setFileVal}
              hint="Shows selected file name, size, and remove trigger."
            />
          </div>
        </div>
      </Card>

      {/* Alerts, Toasts, Modals & InfoRows */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card banner="Alerts & Toast Triggers">
          <div className="space-y-3">
            {!dismissedInfo && (
              <Alert
                variant="info"
                message="Information banner with optional dismiss."
                onDismiss={() => setDismissedInfo(true)}
              />
            )}
            <Alert variant="success" message="Success banner: Account created." />
            <Alert variant="warning" message="Warning banner: Deadline approaching." />
            <Alert variant="error" message="Error banner: Invalid email or password." />

            <div className="flex flex-wrap gap-2 border-t border-cou-border pt-3">
              <Button variant="apply-green" onClick={() => toast.success('Saved successfully')}>
                Success Toast
              </Button>
              <Button variant="danger" onClick={() => toast.error('Action failed')}>
                Error Toast
              </Button>
              <Button
                variant="secondary"
                onClick={() => toast.warning('Pending verification')}
              >
                Warning Toast
              </Button>
              <Button
                variant="primary-blue"
                onClick={() => toast.info('Cycle schedule updated')}
              >
                Info Toast
              </Button>
            </div>
          </div>
        </Card>

        <Card banner="Modals, ConfirmDialog & InfoRows">
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setModalSize('sm')}>
                Open Small Modal
              </Button>
              <Button variant="secondary" onClick={() => setModalSize('md')}>
                Open Medium Modal
              </Button>
              <Button variant="secondary" onClick={() => setModalSize('lg')}>
                Open Large Modal
              </Button>
              <Button variant="primary-blue" onClick={() => setConfirmMode('primary')}>
                Primary Confirm
              </Button>
              <Button variant="danger" onClick={() => setConfirmMode('danger')}>
                Danger Confirm (Reason)
              </Button>
            </div>

            <dl className="border-t border-cou-border pt-3">
              <InfoRow label="Application No" value="APP-2026-000142" />
              <InfoRow label="Selected Unit" value="Unit A — Science" tabular={false} />
              <InfoRow label="Fee Paid" value="BDT 1,100" />
            </dl>
          </div>
        </Card>
      </div>

      {/* Tabs, SearchInput, Pagination & Table */}
      <Card banner="Tabs, SearchInput, Pagination & Table">
        <div className="space-y-4">
          <Tabs
            ariaLabel="Gallery sample tabs"
            activeId={activeTab}
            onChange={setActiveTab}
            items={[
              { id: 'all', label: 'All Records', count: 6 },
              { id: 'confirmed', label: 'Confirmed', count: 2 },
              { id: 'exceptions', label: 'Exceptions', count: 1 },
              { id: 'disabled', label: 'Archived', disabled: true },
            ]}
          />

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:items-center">
            <SearchInput
              value={searchTerm}
              onChange={setSearchTerm}
              placeholder="Debounced search (300ms)..."
            />
            <div className="flex flex-wrap gap-2 md:justify-end">
              {(['ready', 'loading', 'empty', 'error'] as const).map((mode) => (
                <Button
                  key={mode}
                  variant={tableViewMode === mode ? 'primary-blue' : 'secondary'}
                  onClick={() => setTableViewMode(mode)}
                  className="text-xs"
                >
                  {mode.charAt(0).toUpperCase() + mode.slice(1)}
                </Button>
              ))}
            </div>
          </div>

          {searchTerm && (
            <p className="text-xs text-cou-text-muted">
              Debounced query: <span className="font-semibold text-cou-text-main">{searchTerm}</span>
            </p>
          )}

          <Table
            caption="Sample applicant table"
            columns={SAMPLE_COLUMNS}
            rows={tableViewMode === 'empty' ? [] : SAMPLE_ROWS}
            rowKey={(r) => r.id}
            searchable
            pagination
            pageSize={3}
            loading={tableViewMode === 'loading'}
            error={tableViewMode === 'error' ? 'Sample table error state.' : null}
            onRetry={() => setTableViewMode('ready')}
          />

          <div className="border-t border-cou-border pt-3">
            <Pagination
              currentPage={page}
              totalItems={42}
              pageSize={5}
              onPageChange={setPage}
            />
          </div>
        </div>
      </Card>

      {/* Skeleton, LoadingState, EmptyState, ErrorState */}
      <Card banner="Skeleton & Async Feedback States">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-3">
            <Skeleton variant="line" lines={3} />
            <Skeleton variant="card" />
            <LoadingState rows={2} label="Loading sample rows" />
          </div>
          <div className="space-y-3">
            <EmptyState
              title="No items found"
              description="EmptyState placeholder with optional action."
              action={<Button variant="secondary">Reset Filters</Button>}
            />
            <ErrorState
              message="Sample ErrorState with Retry button."
              onRetry={() => toast.info('Retried')}
            />
          </div>
        </div>
      </Card>

      {/* Modals */}
      <Modal
        open={modalSize !== null}
        onClose={() => setModalSize(null)}
        title={`Sample Modal (${modalSize ?? 'md'})`}
        size={modalSize ?? 'md'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalSize(null)}>
              Close
            </Button>
            <Button variant="primary-blue" onClick={() => setModalSize(null)}>
              Done
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-cou-text-muted">
          This modal traps keyboard focus, closes on Escape or backdrop click, locks body scroll,
          renders as a bottom sheet on mobile (&lt;768px), and restores focus to the trigger button
          upon closing.
        </p>
      </Modal>

      <ConfirmDialog
        open={confirmMode !== null}
        onClose={() => setConfirmMode(null)}
        onConfirm={handleConfirmDemo}
        title={confirmMode === 'danger' ? 'Reject Verification' : 'Confirm Action'}
        message={
          confirmMode === 'danger'
            ? 'Please enter an audit reason before rejecting this record.'
            : 'Are you sure you want to proceed with this action?'
        }
        variant={confirmMode ?? 'primary'}
        confirmLabel={confirmMode === 'danger' ? 'Reject' : 'Confirm'}
        requireReason={confirmMode === 'danger'}
        loading={confirmLoading}
      />
    </div>
  );
}
