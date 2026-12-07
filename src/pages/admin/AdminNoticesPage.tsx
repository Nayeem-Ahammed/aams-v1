import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, CheckCircle2, Edit3, Plus, Trash2 } from 'lucide-react';
import {
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DateInput,
  ErrorState,
  FileInput,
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
import type { AdmissionCycle, Notice, User } from '../../data/types';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { noticeService } from '../../services/noticeService';

interface NoticeFormState {
  cycleId: string;
  title: string;
  summary: string;
  category: string;
  publishedDate: string;
  pdfLabel: string;
  attachmentFileName: string;
  attachmentSizeBytes?: number;
  isActive: boolean;
}

const CATEGORY_OPTIONS = [
  { value: 'Circular', label: 'Circular' },
  { value: 'Schedule', label: 'Schedule' },
  { value: 'Admit Card', label: 'Admit Card' },
  { value: 'Seat Plan', label: 'Seat Plan' },
  { value: 'Result', label: 'Result' },
  { value: 'General', label: 'General' },
];

export function AdminNoticesPage() {
  const mountedRef = useRef(true);
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [cycles, setCycles] = useState<AdmissionCycle[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingNotice, setEditingNotice] = useState<Notice | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<NoticeFormState>({
    cycleId: '',
    title: '',
    summary: '',
    category: 'General',
    publishedDate: new Date().toISOString().slice(0, 10),
    pdfLabel: 'PDF',
    attachmentFileName: '',
    attachmentSizeBytes: undefined,
    isActive: true,
  });

  const [deleteTarget, setDeleteTarget] = useState<Notice | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadNotices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [user, cycleList, noticeList] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getAllCycles(),
        noticeService.listAdminNotices(),
      ]);
      if (!mountedRef.current) return;
      setCurrentUser(user);
      setCycles(cycleList);
      setNotices(noticeList);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load notices.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadNotices();
  }, [loadNotices]);

  const openCreateModal = () => {
    const activeCycle = cycles.find((c) => c.status === 'OPEN') ?? cycles[0];
    setEditingNotice(null);
    setForm({
      cycleId: activeCycle?.id ?? '',
      title: '',
      summary: '',
      category: 'General',
      publishedDate: new Date().toISOString().slice(0, 10),
      pdfLabel: 'PDF',
      attachmentFileName: '',
      attachmentSizeBytes: undefined,
      isActive: true,
    });
    setModalOpen(true);
  };

  const openEditModal = (notice: Notice) => {
    setEditingNotice(notice);
    setForm({
      cycleId: notice.cycleId,
      title: notice.title,
      summary: notice.summary ?? '',
      category: notice.category ?? 'General',
      publishedDate: notice.publishedDate,
      pdfLabel: notice.pdfLabel,
      attachmentFileName: notice.attachmentFileName ?? '',
      attachmentSizeBytes: notice.attachmentSizeBytes,
      isActive: notice.isActive !== false,
    });
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!currentUser) return;
    setSaving(true);
    try {
      if (editingNotice) {
        await noticeService.updateNotice(editingNotice.id, form, currentUser.id);
        toast.success('Notice updated.');
      } else {
        await noticeService.createNotice(form, currentUser.id);
        toast.success('Notice published.');
      }
      setModalOpen(false);
      await loadNotices();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save notice.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (notice: Notice) => {
    if (!currentUser) return;
    const nextActive = notice.isActive === false;
    try {
      await noticeService.setNoticeActive(notice.id, nextActive, currentUser.id);
      toast.success(nextActive ? 'Notice activated on portal.' : 'Notice archived.');
      await loadNotices();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update notice status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!currentUser || !deleteTarget) return;
    setDeleting(true);
    try {
      await noticeService.deleteNotice(deleteTarget.id, currentUser.id);
      toast.success('Notice deleted.');
      setDeleteTarget(null);
      await loadNotices();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete notice.');
    } finally {
      setDeleting(false);
    }
  };

  const columns: TableColumn<Notice>[] = [
    {
      key: 'title',
      header: 'Notice Title',
      sortable: true,
      render: (n) => (
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="cou-pdf-badge shrink-0">{n.pdfLabel}</span>
            <span className="font-semibold text-cou-text-main">{n.title}</span>
          </div>
          {n.attachmentFileName && (
            <p className="text-xs text-cou-text-muted">
              Attachment: {n.attachmentFileName}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      hideOnTablet: true,
      render: (n) => n.category ?? 'General',
    },
    {
      key: 'publishedDate',
      header: 'Date',
      tabular: true,
      sortable: true,
      render: (n) => n.publishedDate,
    },
    {
      key: 'isActive',
      header: 'Visibility',
      render: (n) => (
        <StatusBadge status={n.isActive === false ? 'ARCHIVED' : 'ACTIVE'} />
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (n) => (
        <div className="inline-flex flex-wrap justify-end gap-1.5">
          <Button
            type="button"
            variant="secondary"
            className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
            onClick={() => openEditModal(n)}
          >
            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Edit</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
            onClick={() => void handleToggleActive(n)}
          >
            {n.isActive === false ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-cou-green" aria-hidden="true" />
            ) : (
              <Archive className="h-3.5 w-3.5 text-cou-amber" aria-hidden="true" />
            )}
            <span>{n.isActive === false ? 'Activate' : 'Archive'}</span>
          </Button>
          <Button
            type="button"
            variant="danger"
            className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
            aria-label={`Delete ${n.title}`}
            onClick={() => setDeleteTarget(n)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      ),
    },
  ];

  if (loading) {
    return <LoadingState rows={4} label="Loading notices manager..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadNotices()} />;
  }

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="flex flex-col gap-3 border-b border-cou-border pb-4 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Admin', to: '/admin/dashboard' },
              { label: 'Notices' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Official Portal Notices
          </h1>
          <p className="text-sm text-cou-text-muted">
            Create, edit, archive, or remove admission announcements displayed on the public portal.
          </p>
        </div>

        <Button type="button" variant="primary-blue" onClick={openCreateModal}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New Notice</span>
        </Button>
      </header>

      <Card banner={`All Notices (${notices.length})`}>
        <Table
          columns={columns}
          rows={notices}
          rowKey={(n) => n.id}
          searchable
          searchPlaceholder="Search notice title or category..."
          pagination
          pageSize={10}
          emptyTitle="No notices created yet"
          emptyDescription="Click New Notice to publish an admission circular or update."
        />
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingNotice ? 'Edit Notice' : 'Create Notice'}
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary-blue"
              loading={saving}
              onClick={() => void handleSave()}
            >
              {editingNotice ? 'Save Changes' : 'Create Notice'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select
              label="Admission Cycle"
              required
              value={form.cycleId}
              onChange={(e) => setForm((prev) => ({ ...prev, cycleId: e.target.value }))}
              options={cycles.map((c) => ({ value: c.id, label: c.name }))}
            />
            <Select
              label="Category"
              value={form.category}
              onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
              options={CATEGORY_OPTIONS}
            />
          </div>

          <TextInput
            label="Notice Title"
            required
            placeholder="e.g. Unit A Merit List Publication Notice"
            value={form.title}
            onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
          />

          <TextArea
            label="Summary (Optional)"
            placeholder="Brief public summary shown under the notice headline..."
            value={form.summary}
            onChange={(e) => setForm((prev) => ({ ...prev, summary: e.target.value }))}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DateInput
              label="Published Date"
              required
              value={form.publishedDate}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, publishedDate: e.target.value }))
              }
            />
            <TextInput
              label="Badge Label"
              required
              placeholder="PDF"
              value={form.pdfLabel}
              onChange={(e) => setForm((prev) => ({ ...prev, pdfLabel: e.target.value }))}
            />
          </div>

          <FileInput
            label="Attachment Reference (Optional Metadata)"
            accept=".pdf,image/jpeg,image/png"
            hint={
              form.attachmentFileName
                ? `Selected file: ${form.attachmentFileName}`
                : 'Select a PDF or image to record attachment file name metadata.'
            }
            onFileChange={(file) => {
              if (file) {
                setForm((prev) => ({
                  ...prev,
                  attachmentFileName: file.name,
                  attachmentSizeBytes: file.size,
                }));
              } else {
                setForm((prev) => ({
                  ...prev,
                  attachmentFileName: '',
                  attachmentSizeBytes: undefined,
                }));
              }
            }}
          />

          <Checkbox
            label="Active (visible on public landing page)"
            checked={form.isActive}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, isActive: e.target.checked }))
            }
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        title="Delete Notice"
        message={`Permanently delete "${deleteTarget?.title ?? ''}"? Use Archive instead if you only want to hide it from the public portal.`}
        confirmLabel="Delete Notice"
        variant="danger"
        loading={deleting}
      />
    </div>
  );
}
