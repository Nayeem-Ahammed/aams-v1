import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { isApiMode } from '../../config/dataSource';
import {
  DOCUMENT_RULES,
  formatDocumentSize,
  isDocumentLocked,
  isDocumentPostVerificationStage,
  isDocumentRemovalAllowed,
  isDocumentUploadAllowed,
} from '../../data/documentRules';
import type { Application, DocumentType, Program } from '../../data/types';
import { ApiError } from '../../lib/apiClient';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  EmptyState,
  ErrorState,
  FileInput,
  LoadingState,
  StatusBadge,
  useToast,
} from '../../components';
import { admitCardService } from '../../services/admitCardService';
import { applicantProfileService } from '../../services/applicantProfileService';
import { applicationService, getNextAction } from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import {
  documentService,
  type DocumentChecklistItem,
  type VerificationRunResult,
} from '../../services/documentService';
import { programService } from '../../services/programService';

export function ApplicantDocumentsPage() {
  const toast = useToast();
  const mountedRef = useRef(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAppId = searchParams.get('applicationId') ?? undefined;
  const replaceInputRefs = useRef<Partial<Record<DocumentType, HTMLInputElement | null>>>({});

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [applications, setApplications] = useState<Application[]>([]);
  const [programsById, setProgramsById] = useState<Record<string, Program>>({});
  const [application, setApplication] = useState<Application | null>(null);
  const [hasAdmitCard, setHasAdmitCard] = useState(false);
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
    setLastVerification(null);
    setVerificationError(null);
    setUploadErrors({});
    try {
      const [user, activeCycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      if (!mountedRef.current) return;

      if (!user) {
        setLoadError('User session not found.');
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

      const apps = activeCycle
        ? await applicationService.getApplicationsByApplicant(applicant.id, activeCycle.id)
        : await applicationService.getApplicationsByApplicant(applicant.id);
      if (!mountedRef.current) return;

      const progEntries = await Promise.all(
        Array.from(new Set(apps.map((a) => a.programId))).map(async (pid) => {
          const p = await programService.getProgramById(pid).catch(() => null);
          return p ? ([pid, p] as const) : null;
        })
      );
      if (!mountedRef.current) return;
      const progMap: Record<string, Program> = {};
      for (const entry of progEntries) {
        if (entry) progMap[entry[0]] = entry[1];
      }

      const app =
        (requestedAppId ? apps.find((a) => a.id === requestedAppId) : undefined) ??
        apps.find((a) =>
          ['SUBMITTED', 'DOC_EXCEPTION', 'DOCUMENTS_REJECTED'].includes(a.status)
        ) ??
        apps.find((a) => a.status !== 'DRAFT') ??
        apps[0] ??
        null;

      setApplications(apps);
      setProgramsById(progMap);
      setApplication(app);

      if (app) {
        const [items, admitCardView] = await Promise.all([
          app.status !== 'DRAFT'
            ? documentService.getDocumentChecklist(app.id)
            : Promise.resolve([]),
          admitCardService.getMyAdmitCard(applicant.id, app.id).catch(() => null),
        ]);
        if (!mountedRef.current) return;
        setHasAdmitCard(
          Boolean(admitCardView && admitCardView.application.id === app.id && admitCardView.admitCard)
        );
        setChecklist(items);
      } else {
        setHasAdmitCard(false);
        setChecklist([]);
      }

      setLoading(false);
    } catch {
      if (mountedRef.current) {
        setLoadError('Unable to load documents.');
        setLoading(false);
      }
    }
  }, [requestedAppId]);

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

      if (docType === 'PHOTO') {
        if (result.document.humanPresencePassed === false) {
          toast.error(
            result.document.verificationNote || 'Not a human photo. Please upload your own photo.'
          );
        } else {
          toast.success('Photo saved · OK');
        }
      } else {
        toast.success(`${DOCUMENT_RULES[docType].label} saved`);
      }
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
        (err.code === 'CONFLICT' ||
          err.code === 'RATE_LIMITED' ||
          err.code === 'PAYLOAD_TOO_LARGE' ||
          err.code === 'VALIDATION_ERROR')
      ) {
        toast.error(msg);
      } else {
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

  const handleSubmitDocuments = async () => {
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
        toast.success('Documents submitted · OK');
      } else if (result.missingTypes.length > 0) {
        toast.info('Upload both Photo and Signature');
      } else if (result.exceptionReasons.length > 0) {
        toast.error(result.exceptionReasons[0]);
      }
    } catch (err) {
      if (mountedRef.current) {
        const msg =
          err instanceof Error ? err.message : 'Unable to submit documents.';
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
    return <LoadingState rows={4} label="Loading documents..." />;
  }

  if (loadError) {
    return <ErrorState message={loadError} onRetry={() => void loadPage()} />;
  }

  const unitSwitcher =
    applications.length > 1 ? (
      <div
        role="group"
        aria-label="Select application unit"
        className="flex flex-wrap items-center gap-2"
      >
        <span className="text-xs font-semibold text-cou-text-muted">Unit Application:</span>
        {applications.map((a) => {
          const p = programsById[a.programId];
          const active = application?.id === a.id;
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => setSearchParams({ applicationId: a.id })}
              className={`min-h-[34px] rounded-[4px] border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'border-cou-blue bg-cou-blue text-white'
                  : 'border-cou-border bg-white text-cou-text-main hover:border-cou-blue hover:text-cou-blue'
              }`}
            >
              {p ? `Unit ${p.unitCode}` : a.applicationNo}
            </button>
          );
        })}
      </div>
    ) : null;

  if (!application || application.status === 'DRAFT') {
    const applicationLink = application
      ? `/applicant/application?applicationId=${encodeURIComponent(application.id)}`
      : '/applicant/application';
    return (
      <div className="mx-auto max-w-[1280px] space-y-5">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Documents' },
          ]}
        />
        {unitSwitcher}
        <Card banner="Documents">
          <EmptyState
            title="Submit your application first"
            description="Complete and submit your application form before uploading Photo and Signature."
            action={
              <Link
                to={applicationLink}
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

  const admitCardLocked = isDocumentLocked(application.status) || hasAdmitCard;
  const editable = isDocumentUploadAllowed(application.status) && !admitCardLocked;
  const preVerification = isDocumentRemovalAllowed(application.status) && !admitCardLocked;
  const postVerifiedEditable =
    isDocumentPostVerificationStage(application.status) && !admitCardLocked;

  const missingItems = checklist.filter((c) => c.status === 'MISSING');
  const hasAnyUploaded = checklist.some((c) => Boolean(c.document));
  const hasReusedDocuments = checklist.some(
    (c) => Boolean(c.reusedFromProfile ?? c.document?.reusedFromProfile)
  );
  const allUploaded = missingItems.length === 0 && checklist.length === 2;
  const anyUploading = Object.values(uploadingByType).some(Boolean);
  const nextAction = getNextAction(application, true);
  const activeProgram = programsById[application.programId];

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Documents' },
          ]}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
              Documents
            </h1>
            <p className="text-xs text-cou-text-muted tabular-nums">
              Application {application.applicationNo}
              {activeProgram ? ` · ${activeProgram.name} (Unit ${activeProgram.unitCode})` : ''}
            </p>
          </div>
          <StatusBadge status={application.status} />
        </div>
      </header>

      {unitSwitcher}

      {hasReusedDocuments && editable && !admitCardLocked && (
        <Alert
          variant="info"
          title="Already saved / Auto-filled from profile"
          message="Your previously uploaded Photo and Signature from an earlier unit have been attached automatically. You can submit them for verification as-is, or replace either file for this unit independently."
        />
      )}

      {admitCardLocked && (
        <Alert
          variant="info"
          title="Documents Locked"
          message="Admit card has been published. Photo and signature can no longer be replaced."
        >
          <div className="mt-2">
            <Link
              to={nextAction.to}
              className="inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1.5 rounded-[4px] bg-cou-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-cou-blue-dark whitespace-nowrap"
            >
              <span>{nextAction.label}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </Alert>
      )}

      {postVerifiedEditable && (
        <Alert
          variant="success"
          title="Documents Verified"
          message="OK"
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
          title="Documents Rejected"
          message={application.rejectionReason}
        />
      )}

      {application.status === 'DOC_EXCEPTION' && (
        <Alert
          variant="warning"
          title="Photo Verification Alert"
          message={
            application.exceptionReasons && application.exceptionReasons.length > 0
              ? application.exceptionReasons.join(' ')
              : 'Uploaded photo requires review.'
          }
        />
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-8">
          <Card banner="Documents">
            <div className="space-y-5">
              {checklist.map((item) => {
                const rule = DOCUMENT_RULES[item.docType];
                const isUploading = Boolean(uploadingByType[item.docType]);
                const uploadProgress = uploadProgressByType[item.docType];
                const isRemoving = removingId === item.document?.id;
                const acceptAttr = rule.allowedMimeTypes.join(',');
                const isPhoto = item.docType === 'PHOTO';

                return (
                  <section
                    key={item.docType}
                    aria-labelledby={`doc-heading-${item.docType}`}
                    className="rounded-[4px] border border-cou-border bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2
                          id={`doc-heading-${item.docType}`}
                          className="text-sm font-bold text-cou-text-main"
                        >
                          {item.label}
                        </h2>
                        <p className="mt-0.5 text-xs text-cou-text-muted tabular-nums">
                          {item.requirementSummary}
                        </p>
                      </div>
                      <StatusBadge status={item.status} />
                    </div>

                    {item.rejectionReason && (
                      <Alert variant="error" message={item.rejectionReason} />
                    )}

                    {isPhoto && item.document && item.humanPresencePassed === false && (
                      <Alert
                        variant="warning"
                        title="Not a human photo"
                        message={item.verificationNote || 'Please upload your own 300×300 px photo.'}
                      />
                    )}

                    {item.document && (
                      <div className="flex flex-col gap-3 rounded-[4px] border border-cou-border bg-cou-bg-page/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 items-center gap-3">
                          {item.previewDataUrl && (
                            <img
                              src={item.previewDataUrl}
                              alt={`${item.label} preview`}
                              className={
                                isPhoto
                                  ? 'h-16 w-16 shrink-0 rounded-[4px] border border-cou-border bg-white object-cover'
                                  : 'box-content h-[20px] w-[100px] shrink-0 rounded-[4px] border border-cou-border bg-white object-contain p-1'
                              }
                            />
                          )}

                          <div className="min-w-0 space-y-1">
                            {(item.reusedFromProfile ?? item.document.reusedFromProfile) && (
                              <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#BAE6FD] bg-cou-blue-light px-2 py-0.5 text-[11px] font-semibold text-cou-blue-dark">
                                <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span>Already saved / Auto-filled from profile</span>
                              </span>
                            )}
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
                                className={`inline-flex items-center gap-1 text-xs font-semibold ${
                                  item.humanPresencePassed
                                    ? 'text-cou-green-dark'
                                    : 'text-cou-red'
                                }`}
                              >
                                {item.humanPresencePassed ? (
                                  <>
                                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Human photo: OK</span>
                                  </>
                                ) : (
                                  <>
                                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Not a human photo</span>
                                  </>
                                )}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                          {editable && (
                            <>
                              <input
                                ref={(el) => {
                                  replaceInputRefs.current[item.docType] = el;
                                }}
                                type="file"
                                accept={acceptAttr}
                                disabled={isUploading || isRemoving}
                                aria-label={`Replace ${item.label}`}
                                onChange={(e) => {
                                  const picked = e.target.files?.[0] ?? null;
                                  e.target.value = '';
                                  if (picked) {
                                    void handleFileSelected(item.docType, picked);
                                  }
                                }}
                                className="sr-only"
                              />
                              <button
                                type="button"
                                disabled={isUploading || isRemoving}
                                onClick={() => replaceInputRefs.current[item.docType]?.click()}
                                className="inline-flex min-h-[44px] md:min-h-[36px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-[4px] border border-cou-border bg-white px-3 py-1.5 text-xs font-semibold text-cou-blue hover:bg-cou-blue-light/40 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5 ${isUploading ? 'animate-spin' : ''}`}
                                  aria-hidden="true"
                                />
                                <span>
                                  {isUploading
                                    ? typeof uploadProgress === 'number'
                                      ? `Replacing (${uploadProgress}%)...`
                                      : 'Replacing...'
                                    : 'Replace'}
                                </span>
                              </button>
                            </>
                          )}

                          {preVerification && (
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

                    {item.document && editable && uploadErrors[item.docType] && (
                      <p className="text-xs font-medium text-cou-red">
                        {uploadErrors[item.docType]}
                      </p>
                    )}

                    {!item.document && editable && (
                      <FileInput
                        label={`Upload ${item.label}`}
                        accept={acceptAttr}
                        file={selectedFiles[item.docType] ?? null}
                        uploading={isUploading}
                        uploadProgress={uploadProgress}
                        disabled={isRemoving}
                        buttonLabel="Upload File"
                        onFileChange={(file) => void handleFileSelected(item.docType, file)}
                        error={uploadErrors[item.docType]}
                      />
                    )}
                  </section>
                );
              })}

              {verificationError && <Alert variant="error" message={verificationError} />}

              {lastVerification && lastVerification.exceptionReasons.length > 0 && (
                <Alert
                  variant="warning"
                  message={lastVerification.exceptionReasons.join(' ')}
                />
              )}

              {editable && hasAnyUploaded && (
                <div className="flex justify-end border-t border-cou-border pt-3">
                  <Button
                    type="button"
                    variant="primary-blue"
                    loading={verifying}
                    disabled={!allUploaded || anyUploading}
                    onClick={() => void handleSubmitDocuments()}
                  >
                    <span>{verifying ? 'Submitting...' : 'Submit'}</span>
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </div>

        <aside className="space-y-4 lg:col-span-4">
          <Card banner="Photo Resize">
            <a
              href="https://picresize.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-[44px] items-center justify-between gap-3 rounded-[4px] border border-cou-border bg-white px-4 py-3 text-sm font-semibold text-cou-blue transition-colors hover:border-cou-blue hover:bg-cou-blue-light/30"
            >
              <span>picresize.com</span>
              <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
            </a>
          </Card>

          {application.status === 'DOCUMENTS_VERIFIED' && (
            <Link
              to={`/applicant/payment?applicationId=${encodeURIComponent(application.id)}`}
              className="inline-flex min-h-[44px] md:min-h-[40px] w-full items-center justify-center gap-2 rounded-[4px] bg-cou-green px-4 py-2 text-sm font-semibold text-white hover:bg-cou-green-dark whitespace-nowrap"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>Proceed to Payment</span>
            </Link>
          )}
        </aside>
      </div>
    </div>
  );
}
