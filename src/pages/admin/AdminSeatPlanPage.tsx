import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Plus } from 'lucide-react';
import { isApiMode } from '../../config/dataSource';
import { MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH } from '../../data/examRules';
import type { AdmissionCycle, ExamCenter, ExamRoom, Program } from '../../data/types';
import { ApiError } from '../../lib/apiClient';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  SearchInput,
  Select,
  StatCard,
  StatusBadge,
  Table,
  Tabs,
  TextInput,
  useToast,
  type TableColumn,
} from '../../components';
import {
  admitCardService,
  type AdminAdmitCardListItem,
  type GenerateAdmitCardsResult,
} from '../../services/admitCardService';
import { isCycleOpenForApplication } from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { examCenterService } from '../../services/examCenterService';
import { programService } from '../../services/programService';
import {
  buildSeatRosterCsv,
  getExportSeatRosterCsvUrl,
  seatPlanService,
  type AllocationPreview,
  type ProgramAllocationStatus,
  type SeatRosterRow,
} from '../../services/seatPlanService';

type SeatPlanTabId = 'centers' | 'admit-cards' | 'allocation' | 'roster';

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminSeatPlanPage() {
  const toast = useToast();
  const mountedRef = useRef(true);

  const [activeTab, setActiveTab] = useState<SeatPlanTabId>('centers');
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState<string>('');

  // Tab 1: Centers & Rooms state
  const [centers, setCenters] = useState<ExamCenter[]>([]);
  const [rooms, setRooms] = useState<ExamRoom[]>([]);
  const [centersLoading, setCentersLoading] = useState(true);
  const [centersError, setCentersError] = useState<string | null>(null);
  const [centerFilterId, setCenterFilterId] = useState<string>('ALL');
  const [roomSearch, setRoomSearch] = useState('');

  // Center Modal state
  const [centerModalOpen, setCenterModalOpen] = useState(false);
  const [editingCenter, setEditingCenter] = useState<ExamCenter | null>(null);
  const [centerCode, setCenterCode] = useState('');
  const [centerName, setCenterName] = useState('');
  const [centerAddress, setCenterAddress] = useState('');
  const [centerFormError, setCenterFormError] = useState<string | null>(null);
  const [centerSaving, setCenterSaving] = useState(false);

  // Room Modal state
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<ExamRoom | null>(null);
  const [roomCenterId, setRoomCenterId] = useState('');
  const [roomBuilding, setRoomBuilding] = useState('');
  const [roomNumber, setRoomNumber] = useState('');
  const [roomFloor, setRoomFloor] = useState('');
  const [roomCapacity, setRoomCapacity] = useState('40');
  const [roomFormError, setRoomFormError] = useState<string | null>(null);
  const [roomSaving, setRoomSaving] = useState(false);

  // Delete Room Confirm state
  const [deleteRoomTarget, setDeleteRoomTarget] = useState<ExamRoom | null>(null);
  const [deleteRoomLoading, setDeleteRoomLoading] = useState(false);
  const [deleteRoomError, setDeleteRoomError] = useState<string | null>(null);

  // Tab 2: Admit Cards state
  const [cardsLoading, setCardsLoading] = useState(false);
  const [cardsError, setCardsError] = useState<string | null>(null);
  const [admitCards, setAdmitCards] = useState<AdminAdmitCardListItem[]>([]);
  const [cardSearch, setCardSearch] = useState('');
  const [programStatus, setProgramStatus] = useState<ProgramAllocationStatus | null>(null);
  const [generateConfirmOpen, setGenerateConfirmOpen] = useState(false);
  const [generatingCards, setGeneratingCards] = useState(false);
  const [generateSummary, setGenerateSummary] =
    useState<GenerateAdmitCardsResult | null>(null);

  // Tab 3: Seat Allocation state
  const [selectedRoomIds, setSelectedRoomIds] = useState<string[]>([]);
  const [slotConflictsByRoom, setSlotConflictsByRoom] = useState<Map<string, string>>(
    new Map()
  );
  const [previewData, setPreviewData] = useState<AllocationPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [allocationError, setAllocationError] = useState<string | null>(null);
  const [allocateConfirmOpen, setAllocateConfirmOpen] = useState(false);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [unpublishConfirmOpen, setUnpublishConfirmOpen] = useState(false);
  const [seatActionLoading, setSeatActionLoading] = useState(false);

  // Tab 4: Seat Roster state
  const [rosterProgramId, setRosterProgramId] = useState<string>('');
  const [rosterRoomId, setRosterRoomId] = useState<string>('ALL');
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterRows, setRosterRows] = useState<SeatRosterRow[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadMetadata = useCallback(async () => {
    setMetaLoading(true);
    setMetaError(null);
    try {
      const activeCycle = await cycleService.getActiveCycle();
      if (!mountedRef.current) return;
      setCycle(activeCycle);
      if (activeCycle) {
        const list = await programService.getProgramsByCycle(activeCycle.id);
        if (!mountedRef.current) return;
        const sorted = [...list].sort((a, b) => a.unitCode.localeCompare(b.unitCode));
        setPrograms(sorted);
        if (sorted.length > 0) {
          setSelectedProgramId((prev) => prev || sorted[0].id);
          setRosterProgramId((prev) => prev || sorted[0].id);
        }
      }
      setMetaLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setMetaError(
          err instanceof Error ? err.message : 'Unable to load admission programs.'
        );
        setMetaLoading(false);
      }
    }
  }, []);

  const loadCentersAndRooms = useCallback(async () => {
    setCentersLoading(true);
    setCentersError(null);
    try {
      const [centerList, roomList] = await Promise.all([
        examCenterService.listCenters(),
        examCenterService.listRooms(),
      ]);
      if (!mountedRef.current) return;
      setCenters(centerList);
      setRooms(roomList);
      setCentersLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setCentersError(
          err instanceof Error ? err.message : 'Unable to load exam centers and rooms.'
        );
        setCentersLoading(false);
      }
    }
  }, []);

  const loadProgramState = useCallback(async () => {
    if (!selectedProgramId) return;
    setCardsLoading(true);
    setCardsError(null);
    try {
      const [cards, status] = await Promise.all([
        admitCardService.listAdmitCards({
          programId: selectedProgramId,
          search: cardSearch,
        }),
        seatPlanService.getAllocationStatus(selectedProgramId),
      ]);
      if (!mountedRef.current) return;
      setAdmitCards(cards);
      setProgramStatus(status);
      setCardsLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setCardsError(
          err instanceof Error ? err.message : 'Unable to load admit cards.'
        );
        setCardsLoading(false);
      }
    }
  }, [selectedProgramId, cardSearch]);

  const loadSlotConflicts = useCallback(async () => {
    if (!selectedProgramId || rooms.length === 0) return;
    const selectedProg = programs.find((p) => p.id === selectedProgramId);
    if (!selectedProg) return;

    try {
      const entries = await Promise.all(
        rooms.map(async (r) => {
          const usages = await examCenterService.getRoomUsage(r.id);
          const conflict = usages.find(
            (u) =>
              u.programId !== selectedProg.id &&
              u.examDate === selectedProg.examDate &&
              u.examTime.trim().toLowerCase() ===
                selectedProg.examTime.trim().toLowerCase()
          );
          return [
            r.id,
            conflict
              ? `Occupied by Unit ${conflict.unitCode} (${conflict.examDate} ${conflict.examTime})`
              : '',
          ] as const;
        })
      );
      if (!mountedRef.current) return;
      const map = new Map<string, string>();
      entries.forEach(([id, msg]) => {
        if (msg) map.set(id, msg);
      });
      setSlotConflictsByRoom(map);
    } catch {
      // Ignore non-fatal conflict lookup refresh errors; service validates strictly anyway
    }
  }, [selectedProgramId, programs, rooms]);

  const loadRoster = useCallback(async () => {
    if (!rosterProgramId) return;
    setRosterLoading(true);
    setRosterError(null);
    try {
      const rows = await seatPlanService.getSeatRoster(rosterProgramId, {
        roomId: rosterRoomId,
        search: rosterSearch,
      });
      if (!mountedRef.current) return;
      setRosterRows(rows);
      setRosterLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setRosterError(
          err instanceof Error ? err.message : 'Unable to load seat roster.'
        );
        setRosterLoading(false);
      }
    }
  }, [rosterProgramId, rosterRoomId, rosterSearch]);

  useEffect(() => {
    void loadMetadata();
    void loadCentersAndRooms();
  }, [loadMetadata, loadCentersAndRooms]);

  useEffect(() => {
    void loadProgramState();
  }, [loadProgramState]);

  useEffect(() => {
    void loadSlotConflicts();
  }, [loadSlotConflicts]);

  useEffect(() => {
    void loadRoster();
  }, [loadRoster]);

  useEffect(() => {
    setPreviewData(null);
    setAllocationError(null);
  }, [selectedProgramId, selectedRoomIds]);

  const selectedProgram = useMemo(
    () => programs.find((p) => p.id === selectedProgramId) ?? null,
    [programs, selectedProgramId]
  );

  const centerById = useMemo(
    () => new Map(centers.map((c) => [c.id, c])),
    [centers]
  );

  const filteredRooms = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    return rooms.filter((room) => {
      if (centerFilterId !== 'ALL' && room.centerId !== centerFilterId) return false;
      if (!q) return true;
      const center = centerById.get(room.centerId);
      return (
        room.buildingName.toLowerCase().includes(q) ||
        room.roomNumber.toLowerCase().includes(q) ||
        room.floor.toLowerCase().includes(q) ||
        (center?.name.toLowerCase().includes(q) ?? false) ||
        (center?.code.toLowerCase().includes(q) ?? false)
      );
    });
  }, [rooms, centerFilterId, roomSearch, centerById]);

  // Center modal handlers
  const openCreateCenterModal = () => {
    setEditingCenter(null);
    setCenterCode('');
    setCenterName('');
    setCenterAddress('');
    setCenterFormError(null);
    setCenterModalOpen(true);
  };

  const openEditCenterModal = (center: ExamCenter) => {
    setEditingCenter(center);
    setCenterCode(center.code);
    setCenterName(center.name);
    setCenterAddress(center.address);
    setCenterFormError(null);
    setCenterModalOpen(true);
  };

  const handleSaveCenter = async () => {
    setCenterSaving(true);
    setCenterFormError(null);
    try {
      if (editingCenter) {
        await examCenterService.updateCenter(editingCenter.id, {
          code: centerCode,
          name: centerName,
          address: centerAddress,
        });
        toast.success(`Updated exam center ${centerCode.toUpperCase()}.`);
      } else {
        await examCenterService.createCenter({
          code: centerCode,
          name: centerName,
          address: centerAddress,
        });
        toast.success(`Created exam center ${centerCode.toUpperCase()}.`);
      }
      if (!mountedRef.current) return;
      setCenterModalOpen(false);
      await loadCentersAndRooms();
    } catch (err) {
      if (mountedRef.current) {
        setCenterFormError(
          err instanceof Error ? err.message : 'Unable to save exam center.'
        );
      }
    } finally {
      if (mountedRef.current) setCenterSaving(false);
    }
  };

  const handleToggleCenterActive = async (center: ExamCenter) => {
    try {
      await examCenterService.setCenterActive(center.id, !center.isActive);
      toast.success(
        `${center.name} ${center.isActive ? 'deactivated' : 'activated'}.`
      );
      await loadCentersAndRooms();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update center.');
    }
  };

  // Room modal handlers
  const openCreateRoomModal = () => {
    setEditingRoom(null);
    setRoomCenterId(
      centerFilterId !== 'ALL' ? centerFilterId : (centers[0]?.id ?? '')
    );
    setRoomBuilding('');
    setRoomNumber('');
    setRoomFloor('');
    setRoomCapacity('40');
    setRoomFormError(null);
    setRoomModalOpen(true);
  };

  const openEditRoomModal = (room: ExamRoom) => {
    setEditingRoom(room);
    setRoomCenterId(room.centerId);
    setRoomBuilding(room.buildingName);
    setRoomNumber(room.roomNumber);
    setRoomFloor(room.floor);
    setRoomCapacity(String(room.capacity));
    setRoomFormError(null);
    setRoomModalOpen(true);
  };

  const handleSaveRoom = async () => {
    setRoomSaving(true);
    setRoomFormError(null);
    try {
      const capNum = Number(roomCapacity);
      if (editingRoom) {
        await examCenterService.updateRoom(editingRoom.id, {
          buildingName: roomBuilding,
          roomNumber,
          floor: roomFloor,
          capacity: capNum,
        });
        toast.success(`Updated Room ${roomNumber}.`);
      } else {
        await examCenterService.createRoom({
          centerId: roomCenterId,
          buildingName: roomBuilding,
          roomNumber,
          floor: roomFloor,
          capacity: capNum,
        });
        toast.success(`Added Room ${roomNumber}.`);
      }
      if (!mountedRef.current) return;
      setRoomModalOpen(false);
      await loadCentersAndRooms();
    } catch (err) {
      if (mountedRef.current) {
        setRoomFormError(
          err instanceof Error ? err.message : 'Unable to save exam room.'
        );
      }
    } finally {
      if (mountedRef.current) setRoomSaving(false);
    }
  };

  const handleToggleRoomActive = async (room: ExamRoom) => {
    try {
      await examCenterService.setRoomActive(room.id, !room.isActive);
      toast.success(
        `Room ${room.roomNumber} ${room.isActive ? 'deactivated' : 'activated'}.`
      );
      await loadCentersAndRooms();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update room.');
    }
  };

  const handleConfirmDeleteRoom = async () => {
    if (!deleteRoomTarget) return;
    setDeleteRoomLoading(true);
    setDeleteRoomError(null);
    try {
      await examCenterService.deleteRoom(deleteRoomTarget.id);
      if (!mountedRef.current) return;
      toast.success(`Deleted Room ${deleteRoomTarget.roomNumber}.`);
      setDeleteRoomTarget(null);
      setSelectedRoomIds((prev) =>
        prev.filter((id) => id !== deleteRoomTarget.id)
      );
      await loadCentersAndRooms();
    } catch (err) {
      if (mountedRef.current) {
        setDeleteRoomError(
          err instanceof Error ? err.message : 'Unable to delete room.'
        );
      }
    } finally {
      if (mountedRef.current) setDeleteRoomLoading(false);
    }
  };

  // Admit card batch generation handler (auto-assigns random seats & publishes seat plan)
  const handleConfirmGenerateAdmitCards = async () => {
    if (!selectedProgramId) return;
    setGeneratingCards(true);
    try {
      const adminUser = await authService.getCurrentUser();
      if (!adminUser) throw new Error('Admin session expired.');
      const res = await admitCardService.generateAdmitCards(
        selectedProgramId,
        adminUser.id,
        { autoAllocateAndPublish: true }
      );
      if (!mountedRef.current) return;
      setGenerateConfirmOpen(false);
      setGenerateSummary(res);
      if (res.seatInsufficient) {
        toast.warning(
          res.seatMessage ??
            `Insufficient seats: ${res.neededSeats ?? 0} needed, only ${res.availableSeats ?? 0} available.`,
          'Insufficient Seat Capacity'
        );
      } else {
        toast.success(
          `Generated ${res.generated} admit card(s) and published ${res.seatPublishedCount ?? 0} random seat(s).`
        );
      }
      await Promise.all([loadProgramState(), loadSlotConflicts(), loadRoster()]);
    } catch (err) {
      if (mountedRef.current) {
        setGenerateConfirmOpen(false);
        toast.error(
          err instanceof Error ? err.message : 'Failed to generate admit cards.'
        );
      }
    } finally {
      if (mountedRef.current) setGeneratingCards(false);
    }
  };

  // Seat allocation handlers
  const liveAvailableSeats = useMemo(() => {
    const roomById = new Map(rooms.map((r) => [r.id, r]));
    return selectedRoomIds.reduce((sum, id) => {
      const room = roomById.get(id);
      const center = room ? centerById.get(room.centerId) : undefined;
      if (!room || !room.isActive || !center?.isActive) return sum;
      if (slotConflictsByRoom.has(room.id)) return sum;
      return sum + room.capacity;
    }, 0);
  }, [selectedRoomIds, rooms, centerById, slotConflictsByRoom]);

  const toggleSelectedRoom = (roomId: string, checked: boolean) => {
    setSelectedRoomIds((prev) => {
      if (checked) return prev.includes(roomId) ? prev : [...prev, roomId];
      return prev.filter((id) => id !== roomId);
    });
  };

  const handlePreviewAllocation = async () => {
    if (!selectedProgramId) return;
    setPreviewLoading(true);
    setAllocationError(null);
    try {
      const data = await seatPlanService.previewAllocation(
        selectedProgramId,
        selectedRoomIds
      );
      if (!mountedRef.current) return;
      setPreviewData(data);
      if (!data.canAllocate && data.errorMessage) {
        setAllocationError(data.errorMessage);
      }
    } catch (err) {
      if (mountedRef.current) {
        setAllocationError(
          err instanceof Error ? err.message : 'Unable to preview allocation.'
        );
      }
    } finally {
      if (mountedRef.current) setPreviewLoading(false);
    }
  };

  const handleConfirmAllocateSeats = async () => {
    if (!selectedProgramId) return;
    setSeatActionLoading(true);
    setAllocationError(null);
    try {
      const adminUser = await authService.getCurrentUser();
      if (!adminUser) throw new Error('Admin session expired.');
      const res = await seatPlanService.allocateSeats(
        selectedProgramId,
        selectedRoomIds,
        adminUser.id
      );
      if (!mountedRef.current) return;
      setAllocateConfirmOpen(false);
      toast.success(`Allocated ${res.allocatedCount} seat(s).`);
      await Promise.all([loadProgramState(), loadSlotConflicts(), loadRoster()]);
    } catch (err) {
      if (mountedRef.current) {
        setAllocateConfirmOpen(false);
        const msg = err instanceof Error ? err.message : 'Seat allocation failed.';
        setAllocationError(msg);
        toast.error(msg);
      }
    } finally {
      if (mountedRef.current) setSeatActionLoading(false);
    }
  };

  const handleRequestPublish = () => {
    if (!programStatus || programStatus.seatsAllocatedCount === 0) {
      const msg =
        'Cannot publish seat plan: no seat assignments exist for this plan. Allocate seats first.';
      setAllocationError(msg);
      toast.error(msg);
      return;
    }
    setAllocationError(null);
    setPublishConfirmOpen(true);
  };

  const handleConfirmPublish = async () => {
    if (!selectedProgramId) return;
    setSeatActionLoading(true);
    setAllocationError(null);
    try {
      const adminUser = await authService.getCurrentUser();
      if (!adminUser) throw new Error('Admin session expired.');
      const res = await seatPlanService.publishSeatPlan(
        selectedProgramId,
        adminUser.id
      );
      if (!mountedRef.current) return;
      setPublishConfirmOpen(false);
      toast.success(`Published ${res.publishedCount} exam seat(s) to applicants.`);
      await Promise.all([loadProgramState(), loadSlotConflicts(), loadRoster()]);
    } catch (err) {
      if (mountedRef.current) {
        setPublishConfirmOpen(false);
        const msg = err instanceof Error ? err.message : 'Publish failed.';
        setAllocationError(msg);
        toast.error(msg);
      }
    } finally {
      if (mountedRef.current) setSeatActionLoading(false);
    }
  };

  const handleConfirmUnpublish = async (reason?: string) => {
    if (!selectedProgramId) return;
    setSeatActionLoading(true);
    setAllocationError(null);
    try {
      const adminUser = await authService.getCurrentUser();
      if (!adminUser) throw new Error('Admin session expired.');
      const res = await seatPlanService.unpublishSeatPlan(
        selectedProgramId,
        adminUser.id,
        reason ?? ''
      );
      if (!mountedRef.current) return;
      setUnpublishConfirmOpen(false);
      toast.success(`Unpublished ${res.unpublishedCount} seat(s).`);
      await Promise.all([loadProgramState(), loadSlotConflicts(), loadRoster()]);
    } catch (err) {
      if (mountedRef.current) {
        setUnpublishConfirmOpen(false);
        const msg =
          err instanceof ApiError
            ? (err.fieldErrors?.reason ?? err.message)
            : err instanceof Error
              ? err.message
              : 'Unpublish failed.';
        setAllocationError(msg);
        toast.error(msg);
      }
    } finally {
      if (mountedRef.current) setSeatActionLoading(false);
    }
  };

  const handleExportRosterCsv = async () => {
    const prog = programs.find((p) => p.id === rosterProgramId);
    const fileName = `aams-seat-roster-${prog ? `unit-${prog.unitCode}` : 'all'}-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;

    if (isApiMode()) {
      try {
        const url = getExportSeatRosterCsvUrl(rosterProgramId, {
          roomId: rosterRoomId,
          search: rosterSearch,
        });
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) {
          throw new Error('Unable to export seat roster CSV from server.');
        }
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.setAttribute('download', fileName);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(objectUrl);
        toast.success(`Exported ${rosterRows.length} seat roster row(s) to CSV.`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Unable to export seat roster CSV.');
      }
      return;
    }

    const csv = buildSeatRosterCsv(rosterRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success(`Exported ${rosterRows.length} seat roster row(s) to CSV.`);
  };

  const roomColumns: TableColumn<ExamRoom>[] = useMemo(
    () => [
      {
        key: 'centerId',
        header: 'Center',
        sortable: true,
        render: (row) => {
          const center = centerById.get(row.centerId);
          return (
            <span className="font-medium text-cou-text-main">
              {center ? `${center.code} · ${center.name}` : row.centerId}
            </span>
          );
        },
      },
      {
        key: 'buildingName',
        header: 'Building',
        sortable: true,
        render: (row) => row.buildingName,
      },
      {
        key: 'roomNumber',
        header: 'Room',
        tabular: true,
        sortable: true,
        render: (row) => <span className="font-semibold tabular-nums">{row.roomNumber}</span>,
      },
      {
        key: 'floor',
        header: 'Floor',
        hideOnTablet: true,
        render: (row) => row.floor,
      },
      {
        key: 'capacity',
        header: 'Capacity',
        align: 'right',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="font-semibold tabular-nums">{row.capacity}</span>
        ),
      },
      {
        key: 'isActive',
        header: 'Status',
        render: (row) => <StatusBadge status={row.isActive ? 'ACTIVE' : 'INACTIVE'} />,
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        render: (row) => (
          <div className="inline-flex flex-wrap justify-end gap-1.5">
            <Button
              type="button"
              variant="secondary"
              onClick={() => openEditRoomModal(row)}
              className="!min-h-[32px] !px-2.5 !py-1 text-xs"
            >
              Edit
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleToggleRoomActive(row)}
              className="!min-h-[32px] !px-2.5 !py-1 text-xs"
            >
              {row.isActive ? 'Deactivate' : 'Activate'}
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={() => {
                setDeleteRoomError(null);
                setDeleteRoomTarget(row);
              }}
              className="!min-h-[32px] !px-2.5 !py-1 text-xs"
            >
              Delete
            </Button>
          </div>
        ),
      },
    ],
    [centerById]
  );

  const admitCardColumns: TableColumn<AdminAdmitCardListItem>[] = useMemo(
    () => [
      {
        key: 'rollNumber',
        header: 'Roll Number',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="font-bold text-cou-text-main tabular-nums">
            {row.rollNumber}
          </span>
        ),
      },
      {
        key: 'applicantName',
        header: 'Applicant Name',
        sortable: true,
        render: (row) => row.applicantName,
      },
      {
        key: 'applicationNo',
        header: 'Application No',
        tabular: true,
        sortable: true,
        render: (row) => <span className="tabular-nums">{row.applicationNo}</span>,
      },
      {
        key: 'unitCode',
        header: 'Unit',
        render: (row) => row.unitCode,
      },
      {
        key: 'seatAssigned',
        header: 'Seat Status',
        hideOnTablet: true,
        render: (row) => (
          <StatusBadge
            status={
              row.seatPublished
                ? 'PUBLISHED'
                : row.seatAssigned
                  ? 'ALLOCATED'
                  : 'NOT_ALLOCATED'
            }
          />
        ),
      },
      {
        key: 'issuedAt',
        header: 'Issued Date',
        align: 'right',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="text-xs text-cou-text-muted tabular-nums">
            {formatDateTime(row.issuedAt)}
          </span>
        ),
      },
    ],
    []
  );

  const rosterColumns: TableColumn<SeatRosterRow>[] = useMemo(
    () => [
      {
        key: 'rollNumber',
        header: 'Roll',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="font-bold text-cou-text-main tabular-nums">
            {row.rollNumber}
          </span>
        ),
      },
      {
        key: 'applicantName',
        header: 'Name',
        sortable: true,
        render: (row) => row.applicantName,
      },
      {
        key: 'centerName',
        header: 'Center',
        sortable: true,
        render: (row) => `${row.centerCode} · ${row.centerName}`,
      },
      {
        key: 'roomNumber',
        header: 'Room',
        sortable: true,
        render: (row) => `${row.buildingName} · Room ${row.roomNumber}`,
      },
      {
        key: 'floor',
        header: 'Floor',
        hideOnTablet: true,
        render: (row) => row.floor,
      },
      {
        key: 'seatNumber',
        header: 'Seat',
        align: 'right',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="font-semibold tabular-nums">{row.seatNumber}</span>
        ),
      },
      {
        key: 'isPublished',
        header: 'Status',
        render: (row) => (
          <StatusBadge status={row.isPublished ? 'PUBLISHED' : 'ALLOCATED'} />
        ),
      },
    ],
    []
  );

  const programOptions = useMemo(
    () =>
      programs.map((p) => ({
        value: p.id,
        label: `Unit ${p.unitCode} — ${p.name} (${p.examDate} ${p.examTime})`,
      })),
    [programs]
  );

  const pendingIssueCount = programStatus
    ? Math.max(0, programStatus.confirmedCount - programStatus.admitCardsIssuedCount)
    : 0;

  const autoNeededSeatsCount =
    pendingIssueCount + (programStatus?.cardsWithoutSeatsCount ?? 0);

  const autoFreeSeatsCount = useMemo(() => {
    const totalActiveCapacity = rooms.reduce((sum, room) => {
      const center = centerById.get(room.centerId);
      if (!room.isActive || !center?.isActive) return sum;
      if (slotConflictsByRoom.has(room.id)) return sum;
      return sum + room.capacity;
    }, 0);
    const alreadyAllocatedForUnit = programStatus?.seatsAllocatedCount ?? 0;
    return Math.max(0, totalActiveCapacity - alreadyAllocatedForUnit);
  }, [rooms, centerById, slotConflictsByRoom, programStatus?.seatsAllocatedCount]);

  const isCycleStillOpen = isCycleOpenForApplication(cycle).open;

  if (metaLoading) {
    return <LoadingState rows={5} label="Loading exam centers and seat planning..." />;
  }

  if (metaError) {
    return <ErrorState message={metaError} onRetry={() => void loadMetadata()} />;
  }

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 pb-20 md:pb-0">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[
            { label: 'Admin', to: '/admin/dashboard' },
            { label: 'Admit Card & Seat Plan' },
          ]}
        />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Admit Card &amp; Exam Seat Plan
        </h1>
        <p className="text-sm text-cou-text-muted">
          Configure exam centers and rooms, generate sequential roll numbers and admit cards,
          allocate seats by roll order, and publish seat plans to applicants.
        </p>
      </header>

      <Tabs
        ariaLabel="Seat Plan and Admit Card sections"
        activeId={activeTab}
        onChange={(id) => setActiveTab(id as SeatPlanTabId)}
        items={[
          { id: 'centers', label: 'Centers and Rooms', count: rooms.length },
          { id: 'admit-cards', label: 'Admit Cards', count: admitCards.length },
          { id: 'allocation', label: 'Seat Allocation' },
          { id: 'roster', label: 'Seat Roster', count: rosterRows.length },
        ]}
      />

      {/* TAB 1: CENTERS AND ROOMS */}
      {activeTab === 'centers' && (
        <div className="space-y-6">
          <Card banner="Exam Centers">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-cou-text-muted">
                  Manage campus examination centers. Deactivated centers cannot be used for new
                  seat allocations.
                </p>
                <Button
                  type="button"
                  variant="primary-blue"
                  onClick={openCreateCenterModal}
                  className="w-full sm:w-auto"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Add Exam Center</span>
                </Button>
              </div>

              {centersLoading ? (
                <LoadingState rows={3} label="Loading exam centers..." />
              ) : centersError ? (
                <ErrorState
                  message={centersError}
                  onRetry={() => void loadCentersAndRooms()}
                />
              ) : centers.length === 0 ? (
                <EmptyState
                  title="No exam centers configured"
                  description="Add an exam center before creating exam rooms."
                />
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {centers.map((center) => {
                    const roomCount = rooms.filter((r) => r.centerId === center.id).length;
                    return (
                      <div
                        key={center.id}
                        className="flex flex-col justify-between gap-3 rounded-[4px] border border-cou-border bg-white p-4"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-bold text-cou-text-main">
                              {center.code} · {center.name}
                            </span>
                            <StatusBadge status={center.isActive ? 'ACTIVE' : 'INACTIVE'} />
                          </div>
                          <p className="text-xs text-cou-text-muted">{center.address}</p>
                          <p className="text-xs font-medium text-cou-text-muted tabular-nums">
                            {roomCount} room{roomCount === 1 ? '' : 's'}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2 border-t border-cou-border pt-3">
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => openEditCenterModal(center)}
                            className="!min-h-[36px] text-xs"
                          >
                            Edit Center
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => void handleToggleCenterActive(center)}
                            className="!min-h-[36px] text-xs"
                          >
                            {center.isActive ? 'Deactivate' : 'Activate'}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>

          <Card banner="Exam Rooms">
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                <div className="md:col-span-5">
                  <SearchInput
                    value={roomSearch}
                    onChange={setRoomSearch}
                    placeholder="Search building, room, floor, or center..."
                    ariaLabel="Search exam rooms"
                  />
                </div>
                <div className="md:col-span-4">
                  <Select
                    label="Filter by Center"
                    value={centerFilterId}
                    onChange={(e) => setCenterFilterId(e.target.value)}
                    options={[
                      { value: 'ALL', label: 'All Centers' },
                      ...centers.map((c) => ({
                        value: c.id,
                        label: `${c.code} — ${c.name}`,
                      })),
                    ]}
                  />
                </div>
                <div className="md:col-span-3 flex md:justify-end">
                  <Button
                    type="button"
                    variant="primary-blue"
                    disabled={centers.length === 0}
                    onClick={openCreateRoomModal}
                    className="w-full md:w-auto"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Add Room</span>
                  </Button>
                </div>
              </div>

              <Table
                caption="Exam rooms across centers"
                columns={roomColumns}
                rows={filteredRooms}
                rowKey={(row) => row.id}
                loading={centersLoading}
                error={centersError}
                onRetry={() => void loadCentersAndRooms()}
                pagination
                pageSize={10}
                emptyTitle="No exam rooms found"
                emptyDescription="Add a room to an active exam center to begin seat allocation."
              />
            </div>
          </Card>
        </div>
      )}

      {/* TAB 2: ADMIT CARDS */}
      {activeTab === 'admit-cards' && (
        <div className="space-y-5">
          <Card banner="Admit Card Batch Generation">
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
                <div className="md:col-span-7">
                  <Select
                    label="Select Admission Unit / Program"
                    value={selectedProgramId}
                    onChange={(e) => {
                      setSelectedProgramId(e.target.value);
                      setGenerateSummary(null);
                    }}
                    options={programOptions}
                  />
                </div>
                <div className="md:col-span-5 flex md:justify-end">
                  <Button
                    type="button"
                    variant="apply-green"
                    disabled={!selectedProgramId || generatingCards}
                    loading={generatingCards}
                    onClick={() => setGenerateConfirmOpen(true)}
                    className="w-full md:w-auto"
                  >
                    Generate Admit Cards
                  </Button>
                </div>
              </div>

              {generateSummary && (
                <div className="space-y-2">
                  <Alert
                    variant={
                      generateSummary.seatInsufficient
                        ? 'warning'
                        : generateSummary.generated > 0 || (generateSummary.seatAssignedCount ?? 0) > 0
                          ? 'success'
                          : 'info'
                    }
                    title={
                      generateSummary.seatInsufficient
                        ? 'Batch Generation Summary — Insufficient Seat Capacity'
                        : 'Batch Generation & Seat Publish Summary'
                    }
                    message={`Admit cards generated: ${generateSummary.generated} · Random seats assigned: ${generateSummary.seatAssignedCount ?? 0} · Total published seats: ${generateSummary.seatPublishedCount ?? 0} · Skipped (already issued): ${generateSummary.skippedAlreadyIssued} · Skipped (not confirmed): ${generateSummary.skippedNotConfirmed}.${
                      generateSummary.seatMessage ? ` ${generateSummary.seatMessage}` : ''
                    }`}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <StatCard
                  label="Confirmed (Total Eligible)"
                  value={programStatus?.confirmedCount ?? 0}
                  caption="Paid & confirmed applications"
                />
                <StatCard
                  label="Admit Cards Issued"
                  value={programStatus?.admitCardsIssuedCount ?? 0}
                  caption="Sequential roll numbers assigned"
                />
                <StatCard
                  label="Pending Issue"
                  value={pendingIssueCount}
                  caption="CONFIRMED without admit card"
                />
              </div>
            </div>
          </Card>

          <Card banner="Issued Admit Cards">
            <div className="space-y-4">
              <SearchInput
                value={cardSearch}
                onChange={setCardSearch}
                placeholder="Search roll number, applicant name, or application no..."
                ariaLabel="Search issued admit cards"
              />

              <Table
                caption="Issued admit cards"
                columns={admitCardColumns}
                rows={admitCards}
                rowKey={(row) => row.admitCardId}
                loading={cardsLoading}
                error={cardsError}
                onRetry={() => void loadProgramState()}
                pagination
                pageSize={10}
                emptyTitle="No admit cards issued for this unit yet"
                emptyDescription="Confirm applicant payments and click Generate Admit Cards above."
              />
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: SEAT ALLOCATION */}
      {activeTab === 'allocation' && (
        <div className="space-y-5">
          {programStatus && programStatus.cardsWithoutSeatsCount > 0 && (
            <Alert
              variant="warning"
              title="Admit Cards Without Seat Assignments"
              message={`${programStatus.cardsWithoutSeatsCount} issued admit card(s) do not have seat assignments yet. Re-run seat allocation to include them.`}
            />
          )}

          {allocationError && (
            <Alert
              variant="error"
              title="Allocation Notice"
              message={allocationError}
            />
          )}

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
            {/* Left controls (7 cols desktop) */}
            <Card banner="Seat Allocation Controls" className="lg:col-span-7">
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:items-end">
                  <Select
                    label="Admission Unit / Program"
                    value={selectedProgramId}
                    onChange={(e) => setSelectedProgramId(e.target.value)}
                    options={programOptions}
                  />
                  <div className="rounded-[4px] border border-cou-border bg-cou-bg-page px-3.5 py-2.5 text-xs">
                    <p className="font-medium text-cou-text-muted">Exam Slot</p>
                    <p className="mt-0.5 font-semibold text-cou-text-main tabular-nums">
                      {selectedProgram
                        ? `${selectedProgram.examDate} · ${selectedProgram.examTime}`
                        : '—'}
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-cou-text-main">
                      Select Exam Rooms (in fill order)
                    </h3>
                    <span className="text-xs text-cou-text-muted tabular-nums">
                      {selectedRoomIds.length} selected
                    </span>
                  </div>

                  {rooms.length === 0 ? (
                    <EmptyState
                      title="No rooms available"
                      description="Create exam rooms in the Centers and Rooms tab first."
                    />
                  ) : (
                    <div className="divide-y divide-cou-border rounded-[4px] border border-cou-border bg-white">
                      {rooms.map((room) => {
                        const center = centerById.get(room.centerId);
                        const conflictMsg = slotConflictsByRoom.get(room.id);
                        const isInactive = !room.isActive || !center?.isActive;
                        const disabled =
                          isInactive ||
                          Boolean(conflictMsg) ||
                          Boolean(programStatus?.isPublished);
                        const checked = selectedRoomIds.includes(room.id);

                        return (
                          <div
                            key={room.id}
                            className={`flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 ${
                              disabled ? 'bg-cou-bg-page/70 opacity-75' : ''
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <Checkbox
                                label={`${center?.code ?? ''} · ${room.buildingName} — Room ${room.roomNumber} (${room.floor})`}
                                checked={checked}
                                disabled={disabled}
                                onChange={(e) =>
                                  toggleSelectedRoom(room.id, e.target.checked)
                                }
                              />
                              {conflictMsg && (
                                <p className="mt-0.5 pl-6 text-xs text-cou-red">
                                  {conflictMsg}
                                </p>
                              )}
                              {isInactive && (
                                <p className="mt-0.5 pl-6 text-xs text-cou-text-muted">
                                  {!center?.isActive
                                    ? 'Center inactive — cannot select'
                                    : 'Room inactive — cannot select'}
                                </p>
                              )}
                            </div>

                            <span className="shrink-0 rounded-[4px] border border-cou-border bg-cou-bg-page px-2.5 py-1 text-xs font-semibold text-cou-text-main tabular-nums">
                              Cap: {room.capacity}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </Card>

            {/* Right summary & actions panel (5 cols desktop) */}
            <Card banner="Capacity & Publish Status" className="lg:col-span-5">
              <div className="space-y-4">
                <div className="space-y-1.5 border-b border-cou-border pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-cou-text-main">
                      Current Seat Plan State
                    </span>
                    <StatusBadge
                      status={programStatus?.allocationState ?? 'NOT_ALLOCATED'}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-cou-text-muted">
                    <span>
                      Plan Status:{' '}
                      <strong className="font-semibold uppercase text-cou-text-main">
                        {programStatus?.status ?? (programStatus?.isPublished ? 'published' : 'draft')}
                      </strong>
                    </span>
                    {programStatus?.publishedAt && (
                      <span className="tabular-nums">
                        Published: {formatDateTime(programStatus.publishedAt)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <StatCard
                    label="Needed Seats"
                    value={programStatus?.admitCardsIssuedCount ?? 0}
                    caption="Issued admit cards"
                  />
                  <StatCard
                    label="Available Seats"
                    value={liveAvailableSeats}
                    caption="Selected active rooms"
                  />
                </div>

                {programStatus && programStatus.seatsAllocatedCount === 0 && (
                  <p className="rounded-[4px] border border-cou-border bg-cou-bg-page px-3 py-2 text-xs text-cou-text-muted">
                    No seat assignments yet. Allocate seats before publishing.
                  </p>
                )}

                <div className="hidden md:flex flex-wrap gap-2 border-t border-cou-border pt-4">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={
                      !selectedProgramId ||
                      previewLoading ||
                      Boolean(programStatus?.isPublished)
                    }
                    loading={previewLoading}
                    onClick={() => void handlePreviewAllocation()}
                  >
                    Preview
                  </Button>
                  <Button
                    type="button"
                    variant="primary-blue"
                    disabled={
                      !selectedProgramId ||
                      seatActionLoading ||
                      Boolean(programStatus?.isPublished)
                    }
                    loading={seatActionLoading}
                    onClick={() => setAllocateConfirmOpen(true)}
                  >
                    Allocate Seats
                  </Button>
                  <Button
                    type="button"
                    variant="apply-green"
                    disabled={
                      !programStatus ||
                      programStatus.isPublished ||
                      seatActionLoading
                    }
                    onClick={handleRequestPublish}
                  >
                    Publish
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    disabled={
                      !programStatus ||
                      !programStatus.isPublished ||
                      seatActionLoading
                    }
                    onClick={() => setUnpublishConfirmOpen(true)}
                  >
                    Unpublish
                  </Button>
                </div>

                {previewData && previewData.perRoomFill.length > 0 && (
                  <div className="space-y-2 border-t border-cou-border pt-3">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-cou-text-muted">
                      Preview Room Fill (Roll Order)
                    </h4>
                    <ul className="divide-y divide-cou-border rounded-[4px] border border-cou-border bg-white px-3">
                      {previewData.perRoomFill.map((item) => (
                        <li
                          key={item.roomId}
                          className="flex items-center justify-between gap-2 py-2 text-xs"
                        >
                          <span className="font-medium text-cou-text-main">
                            {item.centerCode} · Room {item.roomNumber}
                          </span>
                          <span className="text-cou-text-muted tabular-nums">
                            {item.assignedCount}/{item.capacity}
                            {item.firstRoll && item.lastRoll
                              ? ` (${item.firstRoll}–${item.lastRoll})`
                              : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* Sticky mobile action bar (<768px) */}
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-cou-border bg-white px-3 py-2.5 shadow-lg md:hidden">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={
                  !selectedProgramId ||
                  previewLoading ||
                  Boolean(programStatus?.isPublished)
                }
                onClick={() => void handlePreviewAllocation()}
                className="min-h-[44px] flex-1 text-xs"
              >
                Preview
              </Button>
              <Button
                type="button"
                variant="primary-blue"
                disabled={
                  !selectedProgramId ||
                  seatActionLoading ||
                  Boolean(programStatus?.isPublished)
                }
                onClick={() => setAllocateConfirmOpen(true)}
                className="min-h-[44px] flex-1 text-xs"
              >
                Allocate
              </Button>
              {programStatus?.isPublished ? (
                <Button
                  type="button"
                  variant="danger"
                  disabled={seatActionLoading}
                  onClick={() => setUnpublishConfirmOpen(true)}
                  className="min-h-[44px] flex-1 text-xs"
                >
                  Unpublish
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="apply-green"
                  disabled={!programStatus || seatActionLoading}
                  onClick={handleRequestPublish}
                  className="min-h-[44px] flex-1 text-xs"
                >
                  Publish
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SEAT ROSTER */}
      {activeTab === 'roster' && (
        <Card banner="Seat Roster">
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-4">
                <Select
                  label="Unit / Program"
                  value={rosterProgramId}
                  onChange={(e) => setRosterProgramId(e.target.value)}
                  options={programOptions}
                />
              </div>
              <div className="md:col-span-3">
                <Select
                  label="Room Filter"
                  value={rosterRoomId}
                  onChange={(e) => setRosterRoomId(e.target.value)}
                  options={[
                    { value: 'ALL', label: 'All Rooms' },
                    ...rooms.map((r) => {
                      const c = centerById.get(r.centerId);
                      return {
                        value: r.id,
                        label: `${c?.code ?? ''} · ${r.buildingName} Room ${r.roomNumber}`,
                      };
                    }),
                  ]}
                />
              </div>
              <div className="md:col-span-3">
                <SearchInput
                  value={rosterSearch}
                  onChange={setRosterSearch}
                  placeholder="Search roll, name, room..."
                  ariaLabel="Search seat roster"
                />
              </div>
              <div className="md:col-span-2 flex md:justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={rosterLoading || rosterRows.length === 0}
                  onClick={() => void handleExportRosterCsv()}
                  className="w-full md:w-auto"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Export CSV</span>
                </Button>
              </div>
            </div>

            <Table
              caption="Allocated exam seat roster"
              columns={rosterColumns}
              rows={rosterRows}
              rowKey={(row) => row.seatPlanId}
              loading={rosterLoading}
              error={rosterError}
              onRetry={() => void loadRoster()}
              pagination
              pageSize={10}
              emptyTitle="No seat assignments found"
              emptyDescription="Allocate seats for this unit in the Seat Allocation tab first."
            />
          </div>
        </Card>
      )}

      {/* Add / Edit Center Modal */}
      <Modal
        open={centerModalOpen}
        onClose={() => !centerSaving && setCenterModalOpen(false)}
        title={editingCenter ? 'Edit Exam Center' : 'Add Exam Center'}
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={centerSaving}
              onClick={() => setCenterModalOpen(false)}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary-blue"
              loading={centerSaving}
              onClick={() => void handleSaveCenter()}
              className="w-full sm:w-auto"
            >
              {editingCenter ? 'Save Changes' : 'Create Center'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {centerFormError && <Alert variant="error" message={centerFormError} />}
          <TextInput
            label="Center Code"
            required
            placeholder="e.g., CEN-03"
            value={centerCode}
            onChange={(e) => setCenterCode(e.target.value)}
            disabled={centerSaving}
          />
          <TextInput
            label="Center Name"
            required
            placeholder="e.g., Social Sciences Complex"
            value={centerName}
            onChange={(e) => setCenterName(e.target.value)}
            disabled={centerSaving}
          />
          <TextInput
            label="Address"
            required
            placeholder="Campus sector and street details"
            value={centerAddress}
            onChange={(e) => setCenterAddress(e.target.value)}
            disabled={centerSaving}
          />
        </div>
      </Modal>

      {/* Add / Edit Room Modal */}
      <Modal
        open={roomModalOpen}
        onClose={() => !roomSaving && setRoomModalOpen(false)}
        title={editingRoom ? 'Edit Exam Room' : 'Add Exam Room'}
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={roomSaving}
              onClick={() => setRoomModalOpen(false)}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary-blue"
              loading={roomSaving}
              onClick={() => void handleSaveRoom()}
              className="w-full sm:w-auto"
            >
              {editingRoom ? 'Save Changes' : 'Add Room'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {roomFormError && <Alert variant="error" message={roomFormError} />}
          <Select
            label="Exam Center"
            required
            disabled={Boolean(editingRoom) || roomSaving}
            value={roomCenterId}
            onChange={(e) => setRoomCenterId(e.target.value)}
            options={centers.map((c) => ({
              value: c.id,
              label: `${c.code} — ${c.name}`,
            }))}
          />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <TextInput
              label="Building Name"
              required
              placeholder="e.g., Academic Building 1"
              value={roomBuilding}
              onChange={(e) => setRoomBuilding(e.target.value)}
              disabled={roomSaving}
            />
            <TextInput
              label="Room Number"
              required
              placeholder="e.g., 103"
              value={roomNumber}
              onChange={(e) => setRoomNumber(e.target.value)}
              disabled={roomSaving}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <TextInput
              label="Floor"
              required
              placeholder="e.g., 1st Floor"
              value={roomFloor}
              onChange={(e) => setRoomFloor(e.target.value)}
              disabled={roomSaving}
            />
            <TextInput
              label="Seat Capacity"
              required
              type="number"
              min={1}
              step={1}
              value={roomCapacity}
              onChange={(e) => setRoomCapacity(e.target.value)}
              disabled={roomSaving}
              hint="Must be an integer greater than 0."
            />
          </div>
        </div>
      </Modal>

      {/* Delete Room ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(deleteRoomTarget)}
        onClose={() => !deleteRoomLoading && setDeleteRoomTarget(null)}
        onConfirm={handleConfirmDeleteRoom}
        title="Delete Exam Room"
        message={`Delete ${deleteRoomTarget?.buildingName ?? ''} Room ${
          deleteRoomTarget?.roomNumber ?? ''
        }? Rooms with existing seat assignments cannot be deleted.`}
        confirmLabel="Delete Room"
        cancelLabel="Cancel"
        variant="danger"
        loading={deleteRoomLoading}
      >
        {deleteRoomError && <Alert variant="error" message={deleteRoomError} />}
      </ConfirmDialog>

      {/* Generate Admit Cards ConfirmDialog */}
      <ConfirmDialog
        open={generateConfirmOpen}
        onClose={() => !generatingCards && setGenerateConfirmOpen(false)}
        onConfirm={handleConfirmGenerateAdmitCards}
        title="Generate Admit Cards & Publish Seat Plan"
        message={
          isCycleStillOpen
            ? `The application period for ${
                cycle?.name ?? 'this cycle'
              } is still open. Generate Admit Cards now for pending CONFIRMED applications in ${
                selectedProgram?.name ?? 'this unit'
              }, and automatically assign & publish random exam seats to their admit cards?`
            : `Generate Admit Cards for pending CONFIRMED applications in ${
                selectedProgram?.name ?? 'this unit'
              }, and automatically assign & publish random exam seats to their admit cards?`
        }
        confirmLabel="Generate Admit Cards"
        cancelLabel="Cancel"
        variant="primary"
        loading={generatingCards}
      >
        <div className="space-y-2">
          <p className="text-xs text-cou-text-muted tabular-nums">
            Applicants needing seats:{' '}
            <strong className="font-semibold text-cou-text-main">
              {autoNeededSeatsCount}
            </strong>{' '}
            · Available free seats in active rooms:{' '}
            <strong className="font-semibold text-cou-text-main">
              {autoFreeSeatsCount}
            </strong>
          </p>
          {autoNeededSeatsCount > autoFreeSeatsCount && (
            <Alert
              variant="warning"
              title="Insufficient Seat Capacity"
              message={`There are ${autoNeededSeatsCount} applicant(s) needing seats, but only ${autoFreeSeatsCount} free seat(s) available across active non-conflicting exam rooms. Only ${autoFreeSeatsCount} seat(s) can be assigned and published now; ${autoNeededSeatsCount - autoFreeSeatsCount} applicant(s) will remain without a seat until you add more rooms or capacity.`}
            />
          )}
        </div>
      </ConfirmDialog>

      {/* Allocate Seats ConfirmDialog */}
      <ConfirmDialog
        open={allocateConfirmOpen}
        onClose={() => !seatActionLoading && setAllocateConfirmOpen(false)}
        onConfirm={handleConfirmAllocateSeats}
        title="Allocate Exam Seats"
        message={
          programStatus && programStatus.seatsAllocatedCount > 0
            ? `An unpublished allocation of ${programStatus.seatsAllocatedCount} seat(s) already exists for ${
                selectedProgram?.name ?? 'this unit'
              }. Re-running allocation will replace the previous unpublished seat assignments. Continue?`
            : `Allocate seats in roll-number order for ${
                programStatus?.admitCardsIssuedCount ?? 0
              } issued admit card(s) across ${selectedRoomIds.length} selected room(s)?`
        }
        confirmLabel="Confirm Allocate"
        cancelLabel="Cancel"
        variant="primary"
        loading={seatActionLoading}
      />

      {/* Publish Seat Plan ConfirmDialog */}
      <ConfirmDialog
        open={publishConfirmOpen}
        onClose={() => !seatActionLoading && setPublishConfirmOpen(false)}
        onConfirm={handleConfirmPublish}
        title="Publish Exam Seat Plan"
        message={`Publish ${
          programStatus?.seatsAllocatedCount ?? 0
        } seat assignment(s) for ${
          selectedProgram?.name ?? 'this unit'
        }? Applicants will immediately see their exam center, room, and seat number.`}
        confirmLabel="Publish Seat Plan"
        cancelLabel="Cancel"
        variant="primary"
        loading={seatActionLoading}
      />

      {/* Unpublish Seat Plan ConfirmDialog */}
      <ConfirmDialog
        open={unpublishConfirmOpen}
        onClose={() => !seatActionLoading && setUnpublishConfirmOpen(false)}
        onConfirm={handleConfirmUnpublish}
        title="Unpublish Exam Seat Plan"
        message={`Unpublish the seat plan for ${
          selectedProgram?.name ?? 'this unit'
        }? Seat details will be hidden from applicants and applications will revert to Admit Card Issued.`}
        confirmLabel="Confirm Unpublish"
        cancelLabel="Cancel"
        variant="danger"
        requireReason
        minReasonLength={MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH}
        reasonLabel="Unpublish Reason"
        reasonPlaceholder="Explain why this seat plan is being unpublished (min 10 characters)..."
        loading={seatActionLoading}
      />
    </div>
  );
}
