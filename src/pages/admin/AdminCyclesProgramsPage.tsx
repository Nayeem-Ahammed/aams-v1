import { useCallback, useEffect, useRef, useState } from 'react';
import { Edit3, Plus } from 'lucide-react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  DateInput,
  ErrorState,
  LoadingState,
  Modal,
  Select,
  StatusBadge,
  Table,
  TextArea,
  TextInput,
  useToast,
  type TableColumn,
} from '../../components';
import { MIN_PROGRAM_EDIT_REASON_LENGTH } from '../../data/resultRules';
import type {
  AcademicGroup,
  AdmissionCycle,
  CycleStatus,
  Program,
  User,
} from '../../data/types';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { programService } from '../../services/programService';

const ALL_GROUPS: AcademicGroup[] = ['SCIENCE', 'HUMANITIES', 'BUSINESS'];

export function AdminCyclesProgramsPage() {
  const mountedRef = useRef(true);
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [cycles, setCycles] = useState<AdmissionCycle[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);

  // Cycle modal
  const [cycleModalOpen, setCycleModalOpen] = useState(false);
  const [editingCycle, setEditingCycle] = useState<AdmissionCycle | null>(null);
  const [savingCycle, setSavingCycle] = useState(false);
  const [cycleForm, setCycleForm] = useState({
    name: '',
    academicYear: '',
    status: 'UPCOMING' as CycleStatus,
    applicationStart: '',
    applicationEnd: '',
    instructions: '',
  });

  // Program modal
  const [progModalOpen, setProgModalOpen] = useState(false);
  const [editingProg, setEditingProg] = useState<Program | null>(null);
  const [progHasApps, setProgHasApps] = useState(false);
  const [savingProg, setSavingProg] = useState(false);
  const [progForm, setProgForm] = useState({
    cycleId: '',
    unitCode: '',
    name: '',
    description: '',
    totalSeats: '100',
    applicationFee: '1100',
    minSscGpa: '4.00',
    minHscGpa: '4.00',
    minCombinedGpa: '8.50',
    allowedGroups: ['SCIENCE'] as AcademicGroup[],
    examDate: '',
    examTime: '10:00 AM',
    reason: '',
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [user, cycleList, progList] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getAllCycles(),
        programService.getProgramsByCycle(),
      ]);
      if (!mountedRef.current) return;
      setCurrentUser(user);
      setCycles(cycleList);
      setPrograms(progList);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : 'Unable to load cycles and programs.'
        );
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openCreateCycle = () => {
    setEditingCycle(null);
    setCycleForm({
      name: '',
      academicYear: '2027-2028',
      status: 'UPCOMING',
      applicationStart: '',
      applicationEnd: '',
      instructions:
        'Verify academic GPA eligibility before submitting your unit application.',
    });
    setCycleModalOpen(true);
  };

  const openEditCycle = (c: AdmissionCycle) => {
    setEditingCycle(c);
    setCycleForm({
      name: c.name,
      academicYear: c.academicYear,
      status: c.status,
      applicationStart: c.applicationStart,
      applicationEnd: c.applicationEnd,
      instructions: c.instructions,
    });
    setCycleModalOpen(true);
  };

  const handleSaveCycle = async () => {
    if (!currentUser) return;
    setSavingCycle(true);
    try {
      if (editingCycle) {
        await cycleService.updateCycle(editingCycle.id, cycleForm, currentUser.id);
        toast.success('Admission cycle updated.');
      } else {
        await cycleService.createCycle(cycleForm, currentUser.id);
        toast.success('Admission cycle created.');
      }
      setCycleModalOpen(false);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save cycle.');
    } finally {
      setSavingCycle(false);
    }
  };

  const openCreateProgram = () => {
    const activeCycle = cycles.find((c) => c.status === 'OPEN') ?? cycles[0];
    setEditingProg(null);
    setProgHasApps(false);
    setProgForm({
      cycleId: activeCycle?.id ?? '',
      unitCode: '',
      name: '',
      description: '',
      totalSeats: '100',
      applicationFee: '1100',
      minSscGpa: '3.50',
      minHscGpa: '3.50',
      minCombinedGpa: '7.50',
      allowedGroups: ['SCIENCE'],
      examDate: '',
      examTime: '10:00 AM',
      reason: '',
    });
    setProgModalOpen(true);
  };

  const openEditProgram = async (p: Program) => {
    setEditingProg(p);
    setProgForm({
      cycleId: p.cycleId,
      unitCode: p.unitCode,
      name: p.name,
      description: p.description,
      totalSeats: String(p.totalSeats),
      applicationFee: String(p.applicationFee),
      minSscGpa: String(p.minSscGpa),
      minHscGpa: String(p.minHscGpa),
      minCombinedGpa: String(p.minCombinedGpa),
      allowedGroups: [...p.allowedGroups],
      examDate: p.examDate,
      examTime: p.examTime,
      reason: '',
    });
    setProgModalOpen(true);
    try {
      const hasApps = await programService.hasProgramApplications(p.id);
      if (mountedRef.current) setProgHasApps(hasApps);
    } catch {
      if (mountedRef.current) setProgHasApps(false);
    }
  };

  const handleSaveProgram = async () => {
    if (!currentUser) return;
    const payload = {
      cycleId: progForm.cycleId,
      unitCode: progForm.unitCode,
      name: progForm.name,
      description: progForm.description,
      totalSeats: Number(progForm.totalSeats),
      applicationFee: Number(progForm.applicationFee),
      minSscGpa: Number(progForm.minSscGpa),
      minHscGpa: Number(progForm.minHscGpa),
      minCombinedGpa: Number(progForm.minCombinedGpa),
      allowedGroups: progForm.allowedGroups,
      examDate: progForm.examDate,
      examTime: progForm.examTime,
    };

    setSavingProg(true);
    try {
      if (editingProg) {
        await programService.updateProgram(
          editingProg.id,
          payload,
          currentUser.id,
          progForm.reason
        );
        toast.success(`Unit ${payload.unitCode.toUpperCase()} updated.`);
      } else {
        await programService.createProgram(payload, currentUser.id);
        toast.success(`Unit ${payload.unitCode.toUpperCase()} created.`);
      }
      setProgModalOpen(false);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save program.');
    } finally {
      setSavingProg(false);
    }
  };

  const cycleById = new Map(cycles.map((c) => [c.id, c]));

  const cycleColumns: TableColumn<AdmissionCycle>[] = [
    {
      key: 'name',
      header: 'Cycle Name',
      render: (c) => <span className="font-semibold">{c.name}</span>,
    },
    {
      key: 'academicYear',
      header: 'Academic Year',
      tabular: true,
      render: (c) => c.academicYear,
    },
    {
      key: 'applicationStart',
      header: 'Application Window',
      tabular: true,
      render: (c) => `${c.applicationStart} to ${c.applicationEnd}`,
    },
    {
      key: 'status',
      header: 'Status',
      render: (c) => <StatusBadge status={c.status} />,
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'right',
      render: (c) => (
        <Button
          type="button"
          variant="secondary"
          className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
          onClick={() => openEditCycle(c)}
        >
          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Edit</span>
        </Button>
      ),
    },
  ];

  const progColumns: TableColumn<Program>[] = [
    {
      key: 'unitCode',
      header: 'Unit',
      render: (p) => <span className="font-bold">Unit {p.unitCode}</span>,
    },
    {
      key: 'name',
      header: 'Program Name',
      render: (p) => (
        <div>
          <p className="font-semibold text-cou-text-main">{p.name}</p>
          <p className="text-xs text-cou-text-muted">
            {cycleById.get(p.cycleId)?.name ?? p.cycleId}
          </p>
        </div>
      ),
    },
    {
      key: 'totalSeats',
      header: 'Seats',
      align: 'right',
      tabular: true,
      render: (p) => p.totalSeats,
    },
    {
      key: 'applicationFee',
      header: 'Fee (BDT)',
      align: 'right',
      tabular: true,
      render: (p) => p.applicationFee.toLocaleString(),
    },
    {
      key: 'examDate',
      header: 'Exam Slot',
      tabular: true,
      hideOnTablet: true,
      render: (p) => `${p.examDate} · ${p.examTime}`,
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'right',
      render: (p) => (
        <Button
          type="button"
          variant="secondary"
          className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
          onClick={() => void openEditProgram(p)}
        >
          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Edit</span>
        </Button>
      ),
    },
  ];

  if (loading) {
    return <LoadingState rows={5} label="Loading admission cycles and units..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadAll()} />;
  }

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="space-y-1.5 border-b border-cou-border pb-4">
        <Breadcrumb
          items={[
            { label: 'Admin', to: '/admin/dashboard' },
            { label: 'Cycles & Programs' },
          ]}
        />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Admission Cycles &amp; Units
        </h1>
        <p className="text-sm text-cou-text-muted">
          Configure admission cycles, open/close application windows, and manage unit seat quotas and exam schedules.
        </p>
      </header>

      <Card banner={`Admission Cycles (${cycles.length})`}>
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button
              type="button"
              variant="primary-blue"
              className="md:!min-h-[36px] !px-3 !py-1.5 text-xs"
              onClick={openCreateCycle}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Cycle</span>
            </Button>
          </div>
          <Table
            columns={cycleColumns}
            rows={cycles}
            rowKey={(c) => c.id}
            emptyTitle="No admission cycles"
            emptyDescription="Create an admission cycle to configure units and accept applications."
          />
        </div>
      </Card>

      <Card banner={`Admission Units & Programs (${programs.length})`}>
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button
              type="button"
              variant="primary-blue"
              className="md:!min-h-[36px] !px-3 !py-1.5 text-xs"
              onClick={openCreateProgram}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Unit / Program</span>
            </Button>
          </div>
          <Table
            columns={progColumns}
            rows={programs}
            rowKey={(p) => p.id}
            emptyTitle="No units configured"
            emptyDescription="Add an admission unit (e.g. Unit A) for applicants to apply."
          />
        </div>
      </Card>

      {/* Cycle Modal */}
      <Modal
        open={cycleModalOpen}
        onClose={() => setCycleModalOpen(false)}
        title={editingCycle ? `Edit Cycle — ${editingCycle.name}` : 'New Admission Cycle'}
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={savingCycle}
              onClick={() => setCycleModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary-blue"
              loading={savingCycle}
              onClick={() => void handleSaveCycle()}
            >
              {editingCycle ? 'Save Cycle' : 'Create Cycle'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextInput
              label="Cycle Name"
              required
              placeholder="e.g. 2027-2028"
              value={cycleForm.name}
              onChange={(e) => setCycleForm((p) => ({ ...p, name: e.target.value }))}
            />
            <TextInput
              label="Academic Year"
              required
              placeholder="e.g. 2027-2028"
              value={cycleForm.academicYear}
              onChange={(e) =>
                setCycleForm((p) => ({ ...p, academicYear: e.target.value }))
              }
            />
          </div>

          <Select
            label="Cycle Status"
            required
            value={cycleForm.status}
            onChange={(e) =>
              setCycleForm((p) => ({ ...p, status: e.target.value as CycleStatus }))
            }
            options={[
              { value: 'OPEN', label: 'OPEN (Only 1 cycle can be OPEN)' },
              { value: 'UPCOMING', label: 'UPCOMING' },
              { value: 'CLOSED', label: 'CLOSED' },
            ]}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DateInput
              label="Application Start"
              required
              value={cycleForm.applicationStart}
              onChange={(e) =>
                setCycleForm((p) => ({ ...p, applicationStart: e.target.value }))
              }
            />
            <DateInput
              label="Application End"
              required
              value={cycleForm.applicationEnd}
              onChange={(e) =>
                setCycleForm((p) => ({ ...p, applicationEnd: e.target.value }))
              }
            />
          </div>

          <TextArea
            label="Circular Instructions"
            required
            value={cycleForm.instructions}
            onChange={(e) =>
              setCycleForm((p) => ({ ...p, instructions: e.target.value }))
            }
          />
        </div>
      </Modal>

      {/* Program Modal */}
      <Modal
        open={progModalOpen}
        onClose={() => setProgModalOpen(false)}
        title={
          editingProg
            ? `Edit Unit ${editingProg.unitCode} — ${editingProg.name}`
            : 'New Unit / Program'
        }
        size="lg"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={savingProg}
              onClick={() => setProgModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary-blue"
              loading={savingProg}
              onClick={() => void handleSaveProgram()}
            >
              {editingProg ? 'Save Program' : 'Create Program'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {editingProg && progHasApps && (
            <Alert
              variant="warning"
              title="Applications Already Exist"
              message="Changing eligibility thresholds, application fee, or exam date/time requires an audit reason (min 10 characters)."
            />
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Select
              label="Admission Cycle"
              required
              value={progForm.cycleId}
              onChange={(e) => setProgForm((p) => ({ ...p, cycleId: e.target.value }))}
              options={cycles.map((c) => ({ value: c.id, label: c.name }))}
            />
            <TextInput
              label="Unit Code"
              required
              placeholder="e.g. D"
              value={progForm.unitCode}
              onChange={(e) => setProgForm((p) => ({ ...p, unitCode: e.target.value }))}
            />
            <TextInput
              label="Total Seats"
              type="number"
              min={1}
              tabular
              required
              value={progForm.totalSeats}
              onChange={(e) =>
                setProgForm((p) => ({ ...p, totalSeats: e.target.value }))
              }
            />
          </div>

          <TextInput
            label="Program Name"
            required
            placeholder="e.g. Social Sciences"
            value={progForm.name}
            onChange={(e) => setProgForm((p) => ({ ...p, name: e.target.value }))}
          />

          <TextArea
            label="Description"
            value={progForm.description}
            onChange={(e) =>
              setProgForm((p) => ({ ...p, description: e.target.value }))
            }
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <TextInput
              label="Fee (BDT)"
              type="number"
              min={0}
              tabular
              required
              value={progForm.applicationFee}
              onChange={(e) =>
                setProgForm((p) => ({ ...p, applicationFee: e.target.value }))
              }
            />
            <TextInput
              label="Min SSC GPA"
              type="number"
              step="0.01"
              min={0}
              max={5}
              tabular
              required
              value={progForm.minSscGpa}
              onChange={(e) =>
                setProgForm((p) => ({ ...p, minSscGpa: e.target.value }))
              }
            />
            <TextInput
              label="Min HSC GPA"
              type="number"
              step="0.01"
              min={0}
              max={5}
              tabular
              required
              value={progForm.minHscGpa}
              onChange={(e) =>
                setProgForm((p) => ({ ...p, minHscGpa: e.target.value }))
              }
            />
            <TextInput
              label="Min Combined GPA"
              type="number"
              step="0.01"
              min={0}
              max={10}
              tabular
              required
              value={progForm.minCombinedGpa}
              onChange={(e) =>
                setProgForm((p) => ({ ...p, minCombinedGpa: e.target.value }))
              }
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-sm font-semibold text-cou-text-main">
              Allowed HSC Academic Groups <span className="text-cou-red">*</span>
            </span>
            <div className="flex flex-wrap gap-4 rounded-[4px] border border-cou-border bg-cou-bg-page p-3">
              {ALL_GROUPS.map((grp) => (
                <Checkbox
                  key={grp}
                  label={grp}
                  checked={progForm.allowedGroups.includes(grp)}
                  onChange={(e) => {
                    setProgForm((prev) => ({
                      ...prev,
                      allowedGroups: e.target.checked
                        ? [...prev.allowedGroups, grp]
                        : prev.allowedGroups.filter((g) => g !== grp),
                    }));
                  }}
                />
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DateInput
              label="Exam Date"
              required
              value={progForm.examDate}
              onChange={(e) => setProgForm((p) => ({ ...p, examDate: e.target.value }))}
            />
            <TextInput
              label="Exam Time"
              required
              placeholder="e.g. 10:00 AM"
              value={progForm.examTime}
              onChange={(e) => setProgForm((p) => ({ ...p, examTime: e.target.value }))}
            />
          </div>

          {editingProg && progHasApps && (
            <TextArea
              label="Change Reason (Required when applications exist)"
              hint={`Minimum ${MIN_PROGRAM_EDIT_REASON_LENGTH} characters if editing fee, GPA, groups, or exam slot.`}
              value={progForm.reason}
              onChange={(e) => setProgForm((p) => ({ ...p, reason: e.target.value }))}
            />
          )}
        </div>
      </Modal>
    </div>
  );
}
