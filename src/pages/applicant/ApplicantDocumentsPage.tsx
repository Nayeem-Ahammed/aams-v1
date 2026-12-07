import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Download, FileText, Trash2, UploadCloud } from 'lucide-react';
import { isApiMode } from '../../config/dataSource';
import {
  DOCUMENT_RULES,
  formatDocumentSize,
  isDocumentLocked,
  isDocumentUploadAllowed,
} from '../../data/documentRules';
import type { AdmissionCycle, Application, DocumentType, Program } from '../../data/types';
import { ApiError } from '../../lib/apiClient';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  EmptyState,
  ErrorState,
  FileInput,
  InfoRow,
  LoadingState,
  RadioGroup,
  StatusBadge,
  useToast,
} from '../../components';
import { applicantProfileService } from '../../services/applicantProfileService';
import { applicationService, getNextAction } from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import {
  documentService,
  getDocumentFileUrl,
  type DocumentChecklistItem,
  type VerificationRunResult,
} from '../../services/documentService';
import type { PhotoPresenceSimulationMode } from '../../services/photoVerification';
import { programService } from '../../services/programService';

function getStatusExplanation(
  application: Application,
  missingTypes: DocumentType[]
): { title: string; body: string } {
  switch (application.status) {
    case 'DOCUMENTS_VERIFIED':
      return {
        title: 'All documents verified',
        body: 'Your photograph and academic transcripts have been verified and locked. You may now proceed to application fee payment.',
      };
    case 'DOC_EXCEPTION':
      return {
        title: 'Flagged for admin review',
        body: 'Automated verification detected an issue. You may replace the failed document below to re-submit, or wait for Admission Admin review.',
      };
    case 'DOCUMENTS_REJECTED':
      return {
        title: 'Re-upload required',
        body: 'One or more documents were rejected by the Admission Office. Replace the flagged document(s) below and run verification again.',
      };
    case 'SUBMITTED':
      if (missingTypes.length > 0) {
        return {
          title: 'Upload remaining documents',
          body: 'Upload all 3 required files in the Document Checklist, then click "Submit for Verification".',
        };
      }
      return {
        title: 'Ready for automated verification',
        body: 'All 3 required documents are uploaded. Click "Submit for Verification" to validate your files.',
      };
    default:
      return {
        title: 'Documents locked',
        body: 'Your documents are verified and locked for this admission cycle.',
      };
  }
}

export function ApplicantDocumentsPage() {
  const toast = useToast();
  const mountedRef = useRef(true);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [application, setApplication] = useState<Application | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [checklist, setChecklist] = useState<DocumentChecklistItem[]>([]);

  const [uploadingByType, setUploadingByType] = useState<Partial<Record<DocumentType, boolean>>>({});
  const [uploadProgressByType, setUploadProgressByType] = useState<
    Partial<Record<DocumentType, number>>
  >({});
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [uploadErrors, setUploadErrors] = useState<Partial<Record<DocumentType, string>>>({});
  const [selectedFiles, setSelectedFiles] = useState<Partial<Record<DocumentType, File | null>>>({});

  const [verifying, setVerifying] = useState(false);
  const [lastVerification, setLastVerification] = useState<VerificationRunResult | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(null);

  // DEV-ONLY: Simulated photo human-presence toggle (removed in B10 cleanup).
  const [photoSimulation, setPhotoSimulation] =
    useState<PhotoPresenceSimulationMode>('HUMAN');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshChecklist = useCallback(async (applicationId: string) => {
    const items = await documentService.getDocumentChecklist(applicationId);
    if (!mountedRef.current) return;
    setChecklist(items);
  }, []);

  const loadPage = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [user, activeCycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      if (!mountedRef.current) return;

      if (!user) {
        setLoadError('User session not found. Please sign in again.');
        setLoading(false);
        return;
      }

      const applicant = await applicantProfileService.getApplicantByUserId(user.id);
      if (!mountedRef.current) return;
      if (!applicant) {
        setLoadError('Applicant profile could not be loaded.');
        setLoading(false);
        return;
      }

      setCycle(activeCycle);
      // Note: applicationService remains on localStorage until B4 is wired.
      const app = activeCycle
        ? await applicationService.getMyApplication(applicant.id, activeCycle.id)
        : null;
      if (!mountedRef.current) return;

      setApplication(app);

      if (app) {
        const [prog, items] = await Promise.all([
          programService.getProgramById(app.programId),
          documentService.getDocumentChecklist(app.id),
        ]);
        if (!mountedRef.current) return;
        setProgram(prog);
        setChecklist(items);
      } else {
        setProgram(null);
        setChecklist([]);
      }

      setLoading(false);
    } catch {
      if (mountedRef.current) {
        setLoadError('Unable to load document upload page.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  const handleFileSelected = async (docType: DocumentType, file: File | null) => {
    if (!application) return;
    if (!file) {
      setSelectedFiles((prev) => ({ ...prev, [docType]: null }));
      return;
    }

    setUploadErrors((prev) => ({ ...prev, [docType]: undefined }));
    setVerificationError(null);
    setLastVerification(null);
    setUploadingByType((prev) => ({ ...prev, [docType]: true }));
    if (isApiMode()) {
      setUploadProgressByType((prev) => ({ ...prev, [docType]: 0 }));
    }

    try {
      const result = await documentService.uploadDocument(application.id, docType, file, {
        ...(docType === 'PHOTO' ? { simulate: photoSimulation } : {}),
        ...(isApiMode()
          ? {
              onProgress: (percent) => {
                if (mountedRef.current) {
                  setUploadProgressByType((prev) => ({ ...prev, [docType]: percent }));
                }
              },
            }
          : {}),
      });
      if (!mountedRef.current) return;
      setApplication(result.application);
      setSelectedFiles((prev) => ({ ...prev, [docType]: null }));
      await refreshChecklist(application.id);
      toast.success(`${DOCUMENT_RULES[docType].label} uploaded`);
    } catch (err) {
      if (!mountedRef.current) return;
      setSelectedFiles((prev) => ({ ...prev, [docType]: null }));
      const msg =
        err instanceof ApiError
          ? (err.fieldErrors?.file ?? err.message)
          : err instanceof Error
            ? err.message
            : 'Unable to upload file.';
      setUploadErrors((prev) => ({
        ...prev,
        [docType]: msg,
      }));
      if (
        err instanceof ApiError &&
        (err.code === 'CONFLICT' || err.code === 'RATE_LIMITED' || err.code === 'PAYLOAD_TOO_LARGE')
      ) {
        toast.error(msg);
      }
    } finally {
      if (mountedRef.current) {
        setUploadingByType((prev) => ({ ...prev, [docType]: false }));
        setUploadProgressByType((prev) => ({ ...prev, [docType]: undefined }));
      }
    }
  };

  const handleRemoveDocument = async (item: DocumentChecklistItem) => {
    if (!application || !item.document) return;
    setUploadErrors((prev) => ({ ...prev, [item.docType]: undefined }));
    setVerificationError(null);
    setLastVerification(null);
    setRemovingId(item.document.id);

    try {
      await documentService.removeDocument(item.document.id);
      if (!mountedRef.current) return;
      await refreshChecklist(application.id);
      toast.success(`${item.label} removed`);
    } catch (err) {
      if (mountedRef.current) {
        const msg = err instanceof Error ? err.message : 'Unable to remove document.';
        setUploadErrors((prev) => ({
          ...prev,
          [item.docType]: msg,
        }));
        toast.error(msg);
      }
    } finally {
      if (mountedRef.current) {
        setRemovingId(null);
      }
    }
  };

  const handleRunVerification = async () => {
    if (!application) return;
    setVerifying(true);
    setVerificationError(null);
    setLastVerification(null);

    try {
      const result = await documentService.runAutomatedVerification(application.id);
      if (!mountedRef.current) return;
      setApplication(result.application);
      setLastVerification(result);
      await refreshChecklist(application.id);

      if (result.verified) {
        toast.success('All documents verified');
      } else if (result.missingTypes.length > 0) {
        toast.info('Some required documents are missing');
      } else if (result.exceptionReasons.length > 0) {
        toast.warning('Document exception flagged for admin review');
      }
    } catch (err) {
      if (mountedRef.current) {
        const msg =
          err instanceof Error ? err.message : 'Unable to run document verification.';
        setVerificationError(msg);
        toast.error(msg);
      }
    } finally {
      if (mountedRef.current) {
        setVerifying(false);
      }
    }
  };

  if (loading) {
    return <LoadingState rows={5} label="Loading document checklist..." />;
  }

  if (loadError) {
    return <ErrorState message={loadError} onRetry={() => void loadPage()} />;
  }

  if (!application || application.status === 'DRAFT') {
    return (
      <div className="mx-auto max-w-[1280px] space-y-5">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Documents & Photo' },
          ]}
        />
        <Card banner="Documents & Photo Upload">
          <EmptyState
            title="Submit your application first"
            description={
              application?.status === 'DRAFT'
                ? `Application ${application.applicationNo} is still a Draft. Complete and submit your application form before uploading your photograph and transcripts.`
                : 'Evaluate your eligibility, start an application, and submit your form before uploading documents.'
            }
            action={
              <Link
                to="/applicant/application"
                className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark whitespace-nowrap"
              >
                <span>Go to Application</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  const editable = isDocumentUploadAllowed(application.status);
  const locked = isDocumentLocked(application.status);
  const missingItems = checklist.filter((c) => c.status === 'MISSING');
  const missingTypes = missingItems.map((c) => c.docType);
  const allUploaded = missingItems.length === 0 && checklist.length === 3;
  const anyUploading = Object.values(uploadingByType).some(Boolean);
  const statusExplanation = getStatusExplanation(application, missingTypes);
  const nextAction = getNextAction(application, true);

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Documents & Photo' },
          ]}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
              Documents & Photo Upload
            </h1>
            <p className="mt-1 text-sm text-cou-text-muted tabular-nums">
              Application {application.applicationNo}
              {program ? ` · Unit ${program.unitCode} (${program.name})` : ''}
              {cycle ? ` · Cycle ${cycle.name}` : ''}
            </p>
          </div>
          <StatusBadge status={application.status} />
        </div>
      </header>

      {locked && (
        <Alert
          variant="success"
          title="Documents Verified & Locked"
          message="Your photograph and transcripts have passed verification and are now locked (read-only)."
        >
          <div className="mt-2">
            <Link
              to={nextAction.to}
              className="inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1.5 rounded-[4px] bg-cou-green px-3 py-1.5 text-xs font-semibold text-white hover:bg-cou-green-dark whitespace-nowrap"
            >
              <span>{nextAction.label}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </Alert>
      )}

      {application.status === 'DOCUMENTS_REJECTED' && application.rejectionReason && (
        <Alert
          variant="error"
          title="Documents Rejected by Admission Office"
          message={application.rejectionReason}
        />
      )}

      {application.status === 'DOC_EXCEPTION' && (
        <Alert
          variant="warning"
          title="Document Exception Flagged"
          message={
            application.exceptionReasons && application.exceptionReasons.length > 0
              ? application.exceptionReasons.join(' ')
              : 'Your uploaded files require Admission Admin review. You may replace the flagged file below to re-run verification.'
          }
        />
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Document Checklist */}
        <div className="lg:col-span-8">
          <Card banner="Document Checklist">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-1">
              {checklist.map((item) => {
                const rule = DOCUMENT_RULES[item.docType];
                const isUploading = Boolean(uploadingByType[item.docType]);
                const isRemoving = removingId === item.document?.id;
                const acceptAttr = rule.allowedMimeTypes.join(',');
                const isPhoto = item.docType === 'PHOTO';
                const isPdf = item.mimeType === 'application/pdf';

                return (
                  <section
                    key={item.docType}
                    aria-labelledby={`doc-heading-${item.docType}`}
                    className="rounded-[4px] border border-cou-border bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3
                          id={`doc-heading-${item.docType}`}
                          className="text-sm font-bold text-cou-text-main"
                        >
                          {item.label}
                        </h3>
                        <p className="mt-0.5 text-xs text-cou-text-muted">
                          {item.requirementSummary}
                        </p>
                      </div>
                      <StatusBadge status={item.status} />
                    </div>

                    {item.rejectionReason && (
                      <Alert
                        variant="error"
                        title="Rejection Reason"
                        message={item.rejectionReason}
                      />
                    )}

                    {!item.rejectionReason &&
                      item.status === 'FAILED' &&
                      item.verificationNote && (
                        <Alert variant="warning" message={item.verificationNote} />
                      )}

                    {item.document && (
                      <div className="flex flex-col gap-3 rounded-[4px] border border-cou-border bg-cou-bg-page/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 items-center gap-3">
                          {item.previewDataUrl ? (
                            <img
                              src={item.previewDataUrl}
                              alt={`${item.label} preview`}
                              className="h-16 w-16 shrink-0 rounded-[4px] border border-cou-border bg-white object-cover"
                            />
                          ) : isPdf ? (
                            <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-[4px] border border-cou-border bg-white">
                              <FileText className="h-5 w-5 text-cou-red" aria-hidden="true" />
                              <span className="cou-pdf-badge">PDF</span>
                            </div>
                          ) : (
                            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[4px] border border-cou-border bg-white">
                              <FileText className="h-5 w-5 text-cou-blue" aria-hidden="true" />
                            </div>
                          )}

                          <div className="min-w-0 space-y-0.5">
                            <p className="truncate text-sm font-semibold text-cou-text-main">
                              {item.fileName}
                            </p>
                            <p className="text-xs text-cou-text-muted tabular-nums">
                              {formatDocumentSize(item.sizeBytes ?? 0)}
                              {item.document.width && item.document.height
                                ? ` · ${item.document.width}×${item.document.height} px`
                                : ''}
                            </p>
                            {isPhoto && item.humanPresencePassed !== undefined && (
                              <p
                                className={`text-xs font-medium ${
                                  item.humanPresencePassed
                                    ? 'text-cou-green-dark'
                                    : 'text-cou-red'
                                }`}
                              >
                                {item.humanPresencePassed
                                  ? 'Human presence check: Passed (simulated)'
                                  : 'Human presence check: Failed (simulated)'}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                          {isApiMode() && (
                            <a
                              href={getDocumentFileUrl(item.document.id, true)}
                              download={item.fileName || 'document'}
                              className="inline-flex min-h-[44px] md:min-h-[36px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-[4px] border border-cou-border bg-white px-3 py-1.5 text-xs font-semibold text-cou-blue hover:bg-cou-blue-light/40 whitespace-nowrap"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Download</span>
                            </a>
                          )}

                          {editable && (
                            <Button
                              type="button"
                              variant="secondary"
                              loading={isRemoving}
                              disabled={isUploading}
                              onClick={() => void handleRemoveDocument(item)}
                              className="w-full sm:w-auto"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Remove</span>
                            </Button>
                          )}
                        </div>
                      </div>
                    )}

                    {editable && (
                      <FileInput
                        label={item.document ? `Replace ${item.label}` : `Upload ${item.label}`}
                        accept={acceptAttr}
                        file={selectedFiles[item.docType] ?? null}
                        uploading={isUploading}
                        uploadProgress={uploadProgressByType[item.docType]}
                        disabled={isRemoving}
                        buttonLabel={item.document ? 'Replace File' : 'Upload File'}
                        onFileChange={(file) => void handleFileSelected(item.docType, file)}
                        error={uploadErrors[item.docType]}
                      />
                    )}
                  </section>
                );
              })}
            </div>
          </Card>
        </div>

        {/* Right Column: Verification Status + DEV-ONLY Photo Simulator */}
        <div className="space-y-5 lg:col-span-4">
          <Card banner="Verification Status">
            <div className="space-y-4">
              <dl>
                <InfoRow
                  label="Current Status"
                  value={<StatusBadge status={application.status} />}
                  tabular={false}
                />
                <InfoRow
                  label="Uploaded Files"
                  value={`${checklist.length - missingItems.length} / ${checklist.length}`}
                />
              </dl>

              <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-3 space-y-1">
                <p className="text-sm font-semibold text-cou-text-main">
                  {statusExplanation.title}
                </p>
                <p className="text-xs leading-relaxed text-cou-text-muted">
                  {statusExplanation.body}
                </p>
              </div>

              {missingItems.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-cou-text-main">
                    Missing Documents:
                  </p>
                  <ul className="list-disc space-y-1 pl-4 text-xs text-cou-text-muted">
                    {missingItems.map((m) => (
                      <li key={m.docType}>{m.label}</li>
                    ))}
                  </ul>
                </div>
              )}

              {verificationError && <Alert variant="error" message={verificationError} />}

              {lastVerification && lastVerification.missingTypes.length > 0 && (
                <Alert
                  variant="info"
                  title="Missing Required Documents"
                  message={`Upload: ${lastVerification.missingTypes
                    .map((t) => DOCUMENT_RULES[t].label)
                    .join(', ')}.`}
                />
              )}

              {lastVerification && lastVerification.exceptionReasons.length > 0 && (
                <Alert
                  variant="warning"
                  title="Sent to Admin Exception Review"
                  message={lastVerification.exceptionReasons.join(' ')}
                />
              )}

              {editable && (
                <Button
                  type="button"
                  variant="primary-blue"
                  loading={verifying}
                  disabled={!allUploaded || anyUploading}
                  onClick={() => void handleRunVerification()}
                  className="w-full"
                >
                  <UploadCloud className="h-4 w-4" aria-hidden="true" />
                  <span>{verifying ? 'Verifying Documents...' : 'Submit for Verification'}</span>
                </Button>
              )}

              {application.status === 'DOCUMENTS_VERIFIED' && (
                <Link
                  to="/applicant/payment"
                  className="inline-flex min-h-[44px] md:min-h-[40px] w-full items-center justify-center gap-2 rounded-[4px] bg-cou-green px-4 py-2 text-sm font-semibold text-white hover:bg-cou-green-dark"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Proceed to Payment</span>
                </Link>
              )}
            </div>
          </Card>

          {/* DEV-ONLY: Simulated photo human-presence toggle (removed in B10 cleanup). */}
          {editable && (
            <Card title="DEV-ONLY: Photo Check Simulator">
              <div className="space-y-3">
                <p className="text-xs text-cou-text-muted">
                  DEV-ONLY prototype control used when uploading your passport photograph to test
                  automated human-presence verification.
                </p>
                <RadioGroup
                  name="photo-presence-simulator"
                  label="Simulate Photo Verification"
                  value={photoSimulation}
                  onChange={(val) =>
                    setPhotoSimulation(val as PhotoPresenceSimulationMode)
                  }
                  options={[
                    {
                      value: 'HUMAN',
                      label: 'Human detected (Pass)',
                      description: 'Default simulated passport photo check.',
                    },
                    {
                      value: 'NO_FACE',
                      label: 'No face detected (Trigger Exception)',
                      description: 'Flags DOC_EXCEPTION for Admission Admin review.',
                    },
                  ]}
                />
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
