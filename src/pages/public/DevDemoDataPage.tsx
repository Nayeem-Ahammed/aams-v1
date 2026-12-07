// DEV-ONLY: Demo Data Generator (removed in Phase 2)
import { useCallback, useEffect, useRef, useState } from 'react';
import { Trash2, Users } from 'lucide-react';
import { MAX_DEMO_APPLICANTS_PER_BATCH } from '../../data/examRules';
import type { Program } from '../../data/types';
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  LoadingState,
  Select,
  StatCard,
  TextInput,
  useToast,
} from '../../components';
import { isApiMode } from '../../config/dataSource';
import { cycleService } from '../../services/cycleService';
import { demoDataService, type DemoDataCounts } from '../../services/demoDataService';
import { programService } from '../../services/programService';

export function DevDemoDataPage() {
  const toast = useToast();
  const mountedRef = useRef(true);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState('');
  const [countInput, setCountInput] = useState('50');
  const [counts, setCounts] = useState<DemoDataCounts>({
    users: 0,
    applications: 0,
    admitCards: 0,
    seatPlans: 0,
  });

  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [activeCycle, demoCounts] = await Promise.all([
        cycleService.getActiveCycle(),
        demoDataService.getDemoDataCounts(),
      ]);
      if (!mountedRef.current) return;
      if (activeCycle) {
        const list = await programService.getProgramsByCycle(activeCycle.id);
        if (!mountedRef.current) return;
        const sorted = [...list].sort((a, b) => a.unitCode.localeCompare(b.unitCode));
        setPrograms(sorted);
        if (sorted.length > 0) {
          setSelectedProgramId((prev) => prev || sorted[0].id);
        }
      }
      setCounts(demoCounts);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load demo generator.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateDemo = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setCreating(true);
    try {
      const parsed = Number.parseInt(countInput, 10);
      const res = await demoDataService.createDemoConfirmedApplicants(
        selectedProgramId,
        parsed
      );
      if (!mountedRef.current) return;
      toast.success(
        `Created ${res.createdCount} demo confirmed applicant(s) for Unit ${res.unitCode}.`
      );
      const refreshed = await demoDataService.getDemoDataCounts();
      if (mountedRef.current) setCounts(refreshed);
    } catch (err) {
      if (mountedRef.current) {
        setActionError(
          err instanceof Error ? err.message : 'Unable to create demo applicants.'
        );
      }
    } finally {
      if (mountedRef.current) setCreating(false);
    }
  };

  const handleConfirmRemoveAll = async () => {
    setRemoving(true);
    setActionError(null);
    try {
      await demoDataService.removeAllDemoData();
      if (!mountedRef.current) return;
      setRemoveConfirmOpen(false);
      toast.success('All demo data removed.');
      const refreshed = await demoDataService.getDemoDataCounts();
      if (mountedRef.current) setCounts(refreshed);
    } catch (err) {
      if (mountedRef.current) {
        setRemoveConfirmOpen(false);
        setActionError(
          err instanceof Error ? err.message : 'Unable to remove demo data.'
        );
      }
    } finally {
      if (mountedRef.current) setRemoving(false);
    }
  };

  if (loading) {
    return <LoadingState rows={4} label="Loading DEV-ONLY demo generator..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadData()} />;
  }

  return (
    <div className="mx-auto w-full max-w-[1040px] space-y-6 px-4 py-8">
      <Alert
        variant="warning"
        title="DEV-ONLY: Demo Data Generator (removed in Phase 2)"
        message="Creates lightweight CONFIRMED demo applicants (metadata-only documents, no image data) for testing batch Admit Card generation and Exam Seat Allocation."
      />

      {isApiMode() && (
        <Alert
          variant="info"
          title="DEV-ONLY: Local Storage Only (API Mode Notice)"
          message="VITE_DATA_SOURCE is set to api. This DEV-ONLY generator writes only to local browser storage (localStorage) and does not write to the backend server."
        />
      )}

      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Demo Confirmed Applicants Generator
        </h1>
        <p className="text-sm text-cou-text-muted">
          Create up to {MAX_DEMO_APPLICANTS_PER_BATCH} demo confirmed applicants per batch, or
          remove all demo records cleanly.
        </p>
      </header>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Demo Users" value={counts.users} />
        <StatCard label="Demo Applications" value={counts.applications} />
        <StatCard label="Demo Admit Cards" value={counts.admitCards} />
        <StatCard label="Demo Seat Plans" value={counts.seatPlans} />
      </div>

      <Card banner="Create N Demo Confirmed Applicants for Program X">
        <form onSubmit={(e) => void handleCreateDemo(e)} className="space-y-4">
          {actionError && <Alert variant="error" message={actionError} />}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Select
              label="Program / Unit (X)"
              required
              disabled={creating || removing}
              value={selectedProgramId}
              onChange={(e) => setSelectedProgramId(e.target.value)}
              options={programs.map((p) => ({
                value: p.id,
                label: `Unit ${p.unitCode} — ${p.name}`,
              }))}
            />

            <TextInput
              label={`Number of Demo Applicants (N, 1–${MAX_DEMO_APPLICANTS_PER_BATCH})`}
              required
              type="number"
              min={1}
              max={MAX_DEMO_APPLICANTS_PER_BATCH}
              step={1}
              disabled={creating || removing}
              value={countInput}
              onChange={(e) => setCountInput(e.target.value)}
              hint="All created records are flagged isDemo: true."
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
            <Button
              type="button"
              variant="danger"
              disabled={creating || removing || counts.users === 0}
              loading={removing}
              onClick={() => setRemoveConfirmOpen(true)}
              className="w-full sm:w-auto"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>Remove all demo data</span>
            </Button>

            <Button
              type="submit"
              variant="primary-blue"
              disabled={creating || removing || !selectedProgramId}
              loading={creating}
              className="w-full sm:w-auto"
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              <span>Create Demo Confirmed Applicants</span>
            </Button>
          </div>
        </form>
      </Card>

      <ConfirmDialog
        open={removeConfirmOpen}
        onClose={() => !removing && setRemoveConfirmOpen(false)}
        onConfirm={handleConfirmRemoveAll}
        title="Remove All Demo Data"
        message="Remove all records flagged isDemo: true across users, applicants, academic records, applications, documents, payments, admit cards, and seat plans?"
        confirmLabel="Remove All Demo Data"
        cancelLabel="Cancel"
        variant="danger"
        loading={removing}
      />
    </div>
  );
}
