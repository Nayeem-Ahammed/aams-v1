import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Save } from 'lucide-react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  ErrorState,
  LoadingState,
  Select,
  Table,
  TextInput,
  useToast,
  type TableColumn,
} from '../../components';
import { AcademicDataManagementSection } from '../../components/admin/AcademicDataManagementSection';
import { MIN_PROGRAM_EDIT_REASON_LENGTH } from '../../data/resultRules';
import type { AcademicGroup, Program, User } from '../../data/types';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { programService } from '../../services/programService';

const ALL_GROUPS: AcademicGroup[] = ['SCIENCE', 'HUMANITIES', 'BUSINESS'];

export function AdminEligibilityFeesPage() {
  const mountedRef = useRef(true);
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState<string>('');
  const [hasApplications, setHasApplications] = useState(false);

  const [applicationFee, setApplicationFee] = useState('1100');
  const [minSscGpa, setMinSscGpa] = useState('4.00');
  const [minHscGpa, setMinHscGpa] = useState('4.00');
  const [minCombinedGpa, setMinCombinedGpa] = useState('8.50');
  const [allowedGroups, setAllowedGroups] = useState<AcademicGroup[]>(['SCIENCE']);

  const [saving, setSaving] = useState(false);
  const [reasonDialogOpen, setReasonDialogOpen] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncDraft = useCallback(async (prog: Program) => {
    setApplicationFee(String(prog.applicationFee));
    setMinSscGpa(String(prog.minSscGpa));
    setMinHscGpa(String(prog.minHscGpa));
    setMinCombinedGpa(String(prog.minCombinedGpa));
    setAllowedGroups([...prog.allowedGroups]);
    try {
      const hasApps = await programService.hasProgramApplications(prog.id);
      if (mountedRef.current) setHasApplications(hasApps);
    } catch {
      if (mountedRef.current) setHasApplications(false);
    }
  }, []);

  const loadPrograms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [user, cycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      const progs = await programService.getProgramsByCycle(cycle?.id);
      if (!mountedRef.current) return;
      setCurrentUser(user);
      setPrograms(progs);
      if (progs.length > 0) {
        const target =
          progs.find((p) => p.id === selectedProgramId) ?? progs[0];
        setSelectedProgramId(target.id);
        await syncDraft(target);
      }
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load eligibility and fee settings.'
        );
        setLoading(false);
      }
    }
  }, [selectedProgramId, syncDraft]);

  useEffect(() => {
    void loadPrograms();
  }, [loadPrograms]);

  const selectedProgram = useMemo(
    () => programs.find((p) => p.id === selectedProgramId) ?? null,
    [programs, selectedProgramId]
  );

  const handleSelectProgram = (nextId: string) => {
    setSelectedProgramId(nextId);
    const prog = programs.find((p) => p.id === nextId);
    if (prog) {
      void syncDraft(prog);
    }
  };

  const commitSave = async (reason?: string) => {
    if (!selectedProgram || !currentUser) return;
    setSaving(true);
    try {
      const updated = await programService.updateProgram(
        selectedProgram.id,
        {
          cycleId: selectedProgram.cycleId,
          unitCode: selectedProgram.unitCode,
          name: selectedProgram.name,
          description: selectedProgram.description,
          totalSeats: selectedProgram.totalSeats,
          applicationFee: Number(applicationFee),
          minSscGpa: Number(minSscGpa),
          minHscGpa: Number(minHscGpa),
          minCombinedGpa: Number(minCombinedGpa),
          allowedGroups,
          examDate: selectedProgram.examDate,
          examTime: selectedProgram.examTime,
        },
        currentUser.id,
        reason
      );
      toast.success(`Saved eligibility and fee rules for Unit ${updated.unitCode}.`);
      setReasonDialogOpen(false);
      await loadPrograms();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save unit rules.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveClick = () => {
    if (!selectedProgram) return;
    if (hasApplications) {
      setReasonDialogOpen(true);
    } else {
      void commitSave();
    }
  };


  const overviewCols: TableColumn<Program>[] = [
    {
      key: 'unitCode',
      header: 'Unit',
      render: (p) => <span className="font-bold">Unit {p.unitCode}</span>,
    },
    {
      key: 'name',
      header: 'Program',
      render: (p) => p.name,
    },
    {
      key: 'applicationFee',
      header: 'Fee (BDT)',
      align: 'right',
      tabular: true,
      render: (p) => p.applicationFee.toLocaleString(),
    },
    {
      key: 'minSscGpa',
      header: 'Min SSC / HSC',
      tabular: true,
      render: (p) => `${p.minSscGpa.toFixed(2)} / ${p.minHscGpa.toFixed(2)}`,
    },
    {
      key: 'minCombinedGpa',
      header: 'Min Combined',
      align: 'right',
      tabular: true,
      render: (p) => p.minCombinedGpa.toFixed(2),
    },
    {
      key: 'allowedGroups',
      header: 'Allowed Groups',
      hideOnTablet: true,
      render: (p) => p.allowedGroups.join(', '),
    },
  ];

  if (loading) {
    return <LoadingState rows={4} label="Loading unit eligibility and fee settings..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadPrograms()} />;
  }

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="flex flex-col gap-3 border-b border-cou-border pb-4 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Admin', to: '/admin/dashboard' },
              { label: 'Eligibility & Fees' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Eligibility Thresholds &amp; Application Fees
          </h1>
          <p className="text-sm text-cou-text-muted">
            Configure each unit&apos;s GPA requirements, allowed HSC groups, and fee in BDT. Both the eligibility engine and payment checkout read directly from these settings.
          </p>
        </div>

        <div className="w-full md:w-72">
          <Select
            label="Select Unit to Edit"
            value={selectedProgramId}
            onChange={(e) => handleSelectProgram(e.target.value)}
            options={programs.map((p) => ({
              value: p.id,
              label: `Unit ${p.unitCode} — ${p.name}`,
            }))}
          />
        </div>
      </header>

      <Card banner="Configured Rules Summary">
        <Table
          columns={overviewCols}
          rows={programs}
          rowKey={(p) => p.id}
          onRowClick={(p) => handleSelectProgram(p.id)}
        />
      </Card>

      {selectedProgram && (
        <Card banner={`Edit Unit ${selectedProgram.unitCode} — ${selectedProgram.name}`}>
          <div className="space-y-5">
            {hasApplications && (
              <Alert
                variant="warning"
                title="Applications Already Exist in This Unit"
                message="Saving changes to fee, GPA thresholds, or allowed groups will require an audit reason (minimum 10 characters)."
              />
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <TextInput
                label="Application Fee (BDT)"
                type="number"
                min={0}
                step="1"
                tabular
                required
                value={applicationFee}
                onChange={(e) => setApplicationFee(e.target.value)}
              />
              <TextInput
                label="Minimum SSC GPA"
                type="number"
                min={0}
                max={5}
                step="0.01"
                tabular
                required
                value={minSscGpa}
                onChange={(e) => setMinSscGpa(e.target.value)}
              />
              <TextInput
                label="Minimum HSC GPA"
                type="number"
                min={0}
                max={5}
                step="0.01"
                tabular
                required
                value={minHscGpa}
                onChange={(e) => setMinHscGpa(e.target.value)}
              />
              <TextInput
                label="Minimum Combined GPA"
                type="number"
                min={0}
                max={10}
                step="0.01"
                tabular
                required
                value={minCombinedGpa}
                onChange={(e) => setMinCombinedGpa(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-sm font-semibold text-cou-text-main">
                Allowed HSC Academic Groups <span className="text-cou-red">*</span>
              </span>
              <div className="flex flex-wrap gap-5 rounded-[4px] border border-cou-border bg-cou-bg-page p-3.5">
                {ALL_GROUPS.map((grp) => (
                  <Checkbox
                    key={grp}
                    label={grp}
                    checked={allowedGroups.includes(grp)}
                    onChange={(e) =>
                      setAllowedGroups((prev) =>
                        e.target.checked
                          ? [...prev, grp]
                          : prev.filter((item) => item !== grp)
                      )
                    }
                  />
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                type="button"
                variant="primary-blue"
                loading={saving}
                onClick={handleSaveClick}
                className="w-full sm:w-auto"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>Save Unit {selectedProgram.unitCode} Rules</span>
              </Button>
            </div>
          </div>
        </Card>
      )}

      <AcademicDataManagementSection />

      <ConfirmDialog
        open={reasonDialogOpen}
        onClose={() => setReasonDialogOpen(false)}
        onConfirm={(reason) => commitSave(reason)}
        title={`Confirm Unit ${selectedProgram?.unitCode ?? ''} Update`}
        message="Applications already exist for this unit. Enter an audit reason explaining why eligibility rules or fees are being updated."
        confirmLabel="Save & Log Audit"
        requireReason
        minReasonLength={MIN_PROGRAM_EDIT_REASON_LENGTH}
        reasonLabel="Audit Reason"
        reasonPlaceholder="Explain the policy or committee decision (min 10 characters)..."
        loading={saving}
      />
    </div>
  );
}
