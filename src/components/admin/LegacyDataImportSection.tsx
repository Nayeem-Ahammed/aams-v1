import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Database, RefreshCw, UploadCloud } from 'lucide-react';
import { useFirebaseAuth } from '../../contexts/FirebaseContext';
import type { LegacyImportStatus } from '../../services/firestoreRepository';
import {
  legacyImportService,
  type LegacyLocalStorageSnapshot,
} from '../../services/legacyImportService';
import { Alert } from '../Alert';
import { Button } from '../Button';
import { Card } from '../Card';
import { ConfirmDialog } from '../ConfirmDialog';
import { LoadingState } from '../LoadingState';
import { useToast } from '../Toast';

interface LegacyDataImportSectionProps {
  onImportComplete?: () => Promise<void> | void;
}

function formatImportedTimestamp(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function LegacyDataImportSection({ onImportComplete }: LegacyDataImportSectionProps) {
  const toast = useToast();
  const { refreshCloudState } = useFirebaseAuth();
  const mountedRef = useRef(true);

  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<LegacyImportStatus>({ completed: false });
  const [localSnapshot, setLocalSnapshot] = useState<LegacyLocalStorageSnapshot | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccessMessage, setImportSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadImportState = useCallback(async () => {
    setLoadingStatus(true);
    setStatusError(null);
    try {
      const [status, snapshot] = await Promise.all([
        legacyImportService.getImportStatus(),
        Promise.resolve(legacyImportService.inspectLegacyLocalStorage()),
      ]);
      if (!mountedRef.current) return;
      setImportStatus(status);
      setLocalSnapshot(snapshot);
    } catch (err) {
      if (!mountedRef.current) return;
      setStatusError(
        err instanceof Error ? err.message : 'Unable to check legacy data import status.'
      );
    } finally {
      if (mountedRef.current) {
        setLoadingStatus(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadImportState();
  }, [loadImportState]);

  const handleConfirmImport = async () => {
    setImporting(true);
    setImportError(null);
    setImportSuccessMessage(null);
    try {
      const result = await legacyImportService.importLegacyDataToFirestore();
      await refreshCloudState();
      if (onImportComplete) {
        await onImportComplete();
      }
      if (!mountedRef.current) return;
      setImportStatus(result.status);
      setConfirmOpen(false);
      const summaryMsg =
        result.skippedOrphans > 0
          ? `Imported ${result.totalUploaded} legacy record(s) to Firestore (${result.skippedOrphans} orphaned record(s) skipped).`
          : `Imported ${result.totalUploaded} legacy record(s) to Firestore.`;
      setImportSuccessMessage(summaryMsg);
      toast.success('Legacy data imported to Firestore');
    } catch (err) {
      if (!mountedRef.current) return;
      setConfirmOpen(false);
      setImportError(
        err instanceof Error ? err.message : 'Failed to import legacy localStorage data.'
      );
    } finally {
      if (mountedRef.current) {
        setImporting(false);
      }
    }
  };

  const countEntries = localSnapshot
    ? [
        { label: 'Users', value: localSnapshot.counts.users ?? 0 },
        { label: 'Students', value: localSnapshot.counts.students ?? 0 },
        { label: 'Courses / Units', value: localSnapshot.counts.courses ?? 0 },
        { label: 'Applications', value: localSnapshot.counts.applications ?? 0 },
        { label: 'Payments', value: localSnapshot.counts.payments ?? 0 },
        { label: 'Documents', value: localSnapshot.counts.documents ?? 0 },
      ].filter((item) => item.value > 0)
    : [];

  const totalLocalRecords = localSnapshot?.totalRecords ?? 0;

  return (
    <section aria-labelledby="legacy-import-heading" className="space-y-4">
      <div className="cou-section-banner flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-white" aria-hidden="true" />
          <h2 id="legacy-import-heading" className="text-base font-semibold text-white">
            One-Time Legacy Data Migration
          </h2>
        </div>
      </div>

      <Card>
        {loadingStatus ? (
          <LoadingState rows={2} label="Checking legacy browser storage & import status..." />
        ) : statusError ? (
          <Alert
            variant="error"
            title="Unable to check migration status"
            message={statusError}
          />
        ) : importStatus.completed ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-cou-green-dark"
                aria-hidden="true"
              />
              <div className="space-y-1 text-sm">
                <p className="font-semibold text-cou-text-main">
                  Legacy localStorage import completed
                </p>
                <p className="text-xs text-cou-text-muted">
                  Imported
                  {importStatus.importedByEmail ? ` by ${importStatus.importedByEmail}` : ''}
                  {importStatus.completedAtIso
                    ? ` on ${formatImportedTimestamp(importStatus.completedAtIso)}`
                    : ''}
                  . This one-time migration cannot be run again.
                </p>
              </div>
            </div>

            <Button type="button" variant="secondary" disabled className="shrink-0">
              Import old data (Completed)
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {importError && (
              <Alert variant="error" title="Import failed" message={importError} />
            )}

            {importSuccessMessage && (
              <Alert variant="success" title="Import complete" message={importSuccessMessage} />
            )}

            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1.5">
                <p className="text-sm font-semibold text-cou-text-main">
                  Migrate saved browser records to Firestore
                </p>
                <p className="text-xs leading-relaxed text-cou-text-muted">
                  Reads existing <code className="font-mono">aams_*</code> localStorage records from
                  this browser and uploads students, courses, applications, payments, and supporting
                  records into Firestore once.
                </p>
                {totalLocalRecords > 0 ? (
                  <p className="text-xs font-medium text-cou-blue-dark tabular-nums">
                    Detected {totalLocalRecords.toLocaleString()} legacy record(s)
                    {countEntries.length > 0
                      ? `: ${countEntries.map((c) => `${c.value} ${c.label}`).join(', ')}`
                      : ''}
                    .
                  </p>
                ) : (
                  <p className="text-xs text-cou-text-muted">
                    No legacy browser records detected in this browser.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={importing}
                  onClick={() => void loadImportState()}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Rescan</span>
                </Button>

                <Button
                  type="button"
                  variant="primary"
                  loading={importing}
                  disabled={importing || totalLocalRecords === 0}
                  onClick={() => setConfirmOpen(true)}
                >
                  <UploadCloud className="h-4 w-4" aria-hidden="true" />
                  <span>{importing ? 'Importing old data...' : 'Import old data'}</span>
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => !importing && setConfirmOpen(false)}
        onConfirm={handleConfirmImport}
        title="Import Old Data to Firestore"
        message={`Upload ${totalLocalRecords.toLocaleString()} legacy localStorage record(s) from this browser to Firestore? This one-time operation links students, courses, applications, payments, and documents by ID and locks once complete.`}
        confirmLabel="Import old data"
        cancelLabel="Cancel"
        loading={importing}
      />
    </section>
  );
}
