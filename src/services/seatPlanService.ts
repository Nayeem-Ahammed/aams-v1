import { isApiMode } from '../config/dataSource';
import { MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH } from '../data/examRules';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  getStorageItem,
  initializeSeedData,
  removeStorageItem,
  setCollection,
  setStorageItem,
  simulatedDelay,
} from '../data/store';
import type {
  AdmitCard,
  Applicant,
  Application,
  AuditLog,
  ExamCenter,
  ExamRoom,
  Notification,
  Program,
  PublicProgram,
  SeatPlan,
  User,
} from '../data/types';
import { apiRequest } from '../lib/apiClient';
import { assertAdminAccess, assertApplicantOwnership } from './ownership';

export interface PreviewRoomFill {
  roomId: string;
  centerCode: string;
  centerName: string;
  buildingName: string;
  roomNumber: string;
  floor: string;
  capacity: number;
  assignedCount: number;
  firstRoll: string | null;
  lastRoll: string | null;
}

export interface RoomSlotConflict {
  roomId: string;
  roomLabel: string;
  reason: string;
}

export interface AllocationPreview {
  programId: string;
  unitCode: string;
  programName: string;
  examDate: string;
  examTime: string;
  neededSeats: number;
  availableSeats: number;
  canAllocate: boolean;
  hasExistingAllocation: boolean;
  alreadyPublished: boolean;
  conflicts: RoomSlotConflict[];
  perRoomFill: PreviewRoomFill[];
  errorMessage?: string;
}

export interface AllocateSeatsResult {
  programId: string;
  allocatedCount: number;
  replacedPrevious: boolean;
  seats: SeatPlan[];
}

export interface PublishSeatPlanResult {
  programId: string;
  publishedCount: number;
}

export interface UnpublishSeatPlanResult {
  programId: string;
  unpublishedCount: number;
}

export interface SeatRosterRow {
  seatPlanId: string;
  rollNumber: string;
  applicantName: string;
  applicationNo: string;
  examRoomId: string;
  centerCode: string;
  centerName: string;
  buildingName: string;
  roomNumber: string;
  floor: string;
  seatNumber: number;
  isPublished: boolean;
}

export interface SeatRosterFilters {
  roomId?: string;
  search?: string;
}

export interface ApplicantSeatView {
  state: 'LOCKED' | 'NOT_PUBLISHED' | 'PUBLISHED';
  application: Application | null;
  program: (PublicProgram & Partial<Pick<Program, 'resultConfig'>>) | null;
  admitCard: AdmitCard | null;
  seat: {
    centerName: string;
    centerCode: string;
    centerAddress: string;
    buildingName: string;
    roomNumber: string;
    floor: string;
    seatNumber: number;
    rollNumber: string;
    examDate: string;
    examTime: string;
  } | null;
}

export interface ProgramAllocationStatus {
  programId: string;
  confirmedCount: number;
  admitCardsIssuedCount: number;
  seatsAllocatedCount: number;
  cardsWithoutSeatsCount: number;
  isPublished: boolean;
  status: 'draft' | 'published';
  publishedAt?: string;
  allocationState: 'NOT_ALLOCATED' | 'ALLOCATED' | 'PUBLISHED';
}

function isSeatPublished(seat: SeatPlan): boolean {
  if (seat.status === 'draft') return false;
  if (seat.status === 'published') return true;
  return seat.isPublished === true;
}

function normalizeSlot(examDate: string, examTime: string): string {
  return `${examDate.trim()}__${examTime.trim().toLowerCase()}`;
}

function commitSeatCollectionsAtomically(
  writes: Array<{ key: string; value: unknown[] }>
): void {
  const snapshots = writes.map(({ key }) => ({
    key,
    prevRaw: getStorageItem(key),
  }));

  try {
    writes.forEach(({ key, value }) => {
      setCollection(key, value);
    });
  } catch (err) {
    snapshots.forEach(({ key, prevRaw }) => {
      if (prevRaw !== null) setStorageItem(key, prevRaw);
      else removeStorageItem(key);
    });
    throw err;
  }
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSeatRosterCsv(rows: SeatRosterRow[]): string {
  const headers = [
    'Roll Number',
    'Applicant Name',
    'Application No',
    'Center',
    'Building',
    'Room',
    'Floor',
    'Seat Number',
    'Published',
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const row of rows) {
    lines.push(
      [
        row.rollNumber,
        row.applicantName,
        row.applicationNo,
        `${row.centerCode} - ${row.centerName}`,
        row.buildingName,
        row.roomNumber,
        row.floor,
        row.seatNumber,
        row.isPublished ? 'Yes' : 'No',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}

export function getExportSeatRosterCsvUrl(
  programId: string,
  filters: SeatRosterFilters = {}
): string {
  const params = new URLSearchParams();
  if (filters.roomId && filters.roomId !== 'ALL') {
    params.set('roomId', filters.roomId);
  }
  if (filters.search?.trim()) {
    params.set('search', filters.search.trim());
  }
  const qs = params.toString();
  const target = encodeURIComponent(programId || 'ALL');
  return `/api/admin/seat-plans/${target}/roster.csv${qs ? `?${qs}` : ''}`;
}

function getProgramAdmitCardsSorted(
  programId: string,
  applications: Application[],
  admitCards: AdmitCard[]
): AdmitCard[] {
  const appIds = new Set(
    applications.filter((a) => a.programId === programId).map((a) => a.id)
  );
  return admitCards
    .filter((c) => appIds.has(c.applicationId))
    .sort((a, b) =>
      a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true })
    );
}

function evaluateAllocationPlan(
  program: Program,
  roomIds: string[],
  admitCards: AdmitCard[],
  rooms: ExamRoom[],
  centers: ExamCenter[],
  existingSeats: SeatPlan[]
): AllocationPreview {
  const uniqueRoomIds = Array.from(new Set(roomIds));
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const centerById = new Map(centers.map((c) => [c.id, c]));
  const programById = new Map(
    getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS).map((p) => [p.id, p])
  );

  const existingProgramSeats = existingSeats.filter(
    (s) => s.programId === program.id
  );
  const hasExistingAllocation = existingProgramSeats.length > 0;
  const alreadyPublished = existingProgramSeats.some((s) => isSeatPublished(s));

  const targetSlot = normalizeSlot(program.examDate, program.examTime);
  const conflicts: RoomSlotConflict[] = [];
  const validRooms: ExamRoom[] = [];

  for (const roomId of uniqueRoomIds) {
    const room = roomById.get(roomId);
    if (!room) {
      conflicts.push({
        roomId,
        roomLabel: roomId,
        reason: 'Selected room no longer exists.',
      });
      continue;
    }

    const center = centerById.get(room.centerId);
    const roomLabel = `${center?.code ?? 'Center'} · ${room.buildingName} Room ${room.roomNumber}`;

    if (!room.isActive || !center?.isActive) {
      conflicts.push({
        roomId,
        roomLabel,
        reason: !center?.isActive
          ? 'Exam center is deactivated.'
          : 'Exam room is deactivated.',
      });
      continue;
    }

    const conflictingSeat = existingSeats.find(
      (s) =>
        s.examRoomId === room.id &&
        s.programId !== program.id &&
        normalizeSlot(s.examDate, s.examTime) === targetSlot
    );
    if (conflictingSeat) {
      const otherProg = programById.get(conflictingSeat.programId);
      conflicts.push({
        roomId,
        roomLabel,
        reason: `Already assigned to ${
          otherProg ? `Unit ${otherProg.unitCode}` : conflictingSeat.programId
        } at ${program.examDate} ${program.examTime}.`,
      });
      continue;
    }

    validRooms.push(room);
  }

  const neededSeats = admitCards.length;
  const availableSeats = validRooms.reduce((sum, r) => sum + r.capacity, 0);

  let cursor = 0;
  const perRoomFill: PreviewRoomFill[] = validRooms.map((room) => {
    const center = centerById.get(room.centerId);
    const slice = admitCards.slice(cursor, cursor + room.capacity);
    cursor += slice.length;
    return {
      roomId: room.id,
      centerCode: center?.code ?? '—',
      centerName: center?.name ?? 'Center',
      buildingName: room.buildingName,
      roomNumber: room.roomNumber,
      floor: room.floor,
      capacity: room.capacity,
      assignedCount: slice.length,
      firstRoll: slice[0]?.rollNumber ?? null,
      lastRoll: slice[slice.length - 1]?.rollNumber ?? null,
    };
  });

  let errorMessage: string | undefined;
  if (alreadyPublished) {
    errorMessage =
      'Seat plan is already published. Unpublish it with a reason before re-allocating.';
  } else if (neededSeats === 0) {
    errorMessage = 'No admit cards have been issued for this unit yet.';
  } else if (uniqueRoomIds.length === 0) {
    errorMessage = 'Select at least one active exam room.';
  } else if (conflicts.length > 0) {
    errorMessage = conflicts.map((c) => `${c.roomLabel}: ${c.reason}`).join(' ');
  } else if (availableSeats < neededSeats) {
    errorMessage = `Insufficient seat capacity: ${neededSeats} seat(s) needed, but only ${availableSeats} seat(s) available in the selected rooms.`;
  }

  const canAllocate =
    !alreadyPublished &&
    neededSeats > 0 &&
    uniqueRoomIds.length > 0 &&
    conflicts.length === 0 &&
    availableSeats >= neededSeats;

  return {
    programId: program.id,
    unitCode: program.unitCode,
    programName: program.name,
    examDate: program.examDate,
    examTime: program.examTime,
    neededSeats,
    availableSeats,
    canAllocate,
    hasExistingAllocation,
    alreadyPublished,
    conflicts,
    perRoomFill,
    errorMessage,
  };
}

export const seatPlanService = {
  async previewAllocation(
    programId: string,
    roomIds: string[]
  ): Promise<AllocationPreview> {
    if (isApiMode()) {
      return apiRequest<AllocationPreview>(
        `/api/admin/seat-plans/${encodeURIComponent(programId)}/preview`,
        {
          method: 'POST',
          body: JSON.stringify({ roomIds }),
        }
      );
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);
    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);

    const sortedCards = getProgramAdmitCardsSorted(
      programId,
      applications,
      admitCards
    );

    return evaluateAllocationPlan(
      program,
      roomIds,
      sortedCards,
      rooms,
      centers,
      seatPlans
    );
  },

  async allocateSeats(
    programId: string,
    roomIds: string[],
    adminUserId: string
  ): Promise<AllocateSeatsResult> {
    if (isApiMode()) {
      return apiRequest<AllocateSeatsResult>(
        `/api/admin/seat-plans/${encodeURIComponent(programId)}/allocate`,
        {
          method: 'POST',
          body: JSON.stringify({ roomIds }),
        }
      );
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to allocate seats.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);
    const existingSeats = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);

    const sortedCards = getProgramAdmitCardsSorted(
      programId,
      applications,
      admitCards
    );
    const preview = evaluateAllocationPlan(
      program,
      roomIds,
      sortedCards,
      rooms,
      centers,
      existingSeats
    );

    if (!preview.canAllocate) {
      throw new Error(
        preview.errorMessage ?? 'Unable to allocate seats with the selected rooms.'
      );
    }

    const uniqueRoomIds = Array.from(new Set(roomIds));
    const roomById = new Map(rooms.map((r) => [r.id, r]));
    const selectedRooms = uniqueRoomIds
      .map((id) => roomById.get(id))
      .filter((r): r is ExamRoom => Boolean(r));

    const previousProgramSeats = existingSeats.filter(
      (s) => s.programId === programId
    );
    const remainingSeats = existingSeats.filter(
      (s) => s.programId !== programId
    );

    // Enforce UNIQUE (examRoomId, examDate, examTime, seatNumber) & UNIQUE (programId, applicantId) / applicationId
    const usedRoomSlotSeat = new Set(
      remainingSeats.map(
        (s) =>
          `${s.examRoomId}__${normalizeSlot(s.examDate, s.examTime)}__${s.seatNumber}`
      )
    );
    const usedProgramApplicant = new Set(
      remainingSeats.map((s) => `${s.programId}__${s.applicantId}`)
    );
    const usedApplicationIds = new Set(
      remainingSeats.map((s) => s.applicationId)
    );

    const newSeats: SeatPlan[] = [];
    let cardCursor = 0;

    for (const room of selectedRooms) {
      for (let seatNum = 1; seatNum <= room.capacity; seatNum += 1) {
        if (cardCursor >= sortedCards.length) break;
        const card = sortedCards[cardCursor];
        cardCursor += 1;

        const roomSlotSeatKey = `${room.id}__${normalizeSlot(
          program.examDate,
          program.examTime
        )}__${seatNum}`;
        if (usedRoomSlotSeat.has(roomSlotSeatKey)) {
          throw new Error(
            `Seat ${seatNum} in room ${room.roomNumber} is already occupied in this exam slot.`
          );
        }
        usedRoomSlotSeat.add(roomSlotSeatKey);

        const programApplicantKey = `${program.id}__${card.applicantId}`;
        if (usedProgramApplicant.has(programApplicantKey) || usedApplicationIds.has(card.applicationId)) {
          throw new Error(
            `Applicant ${card.applicantId} already has a seat assignment for Unit ${program.unitCode}.`
          );
        }
        usedProgramApplicant.add(programApplicantKey);
        usedApplicationIds.add(card.applicationId);

        newSeats.push({
          id: `seat_${Date.now()}_${cardCursor}_${Math.random()
            .toString(36)
            .slice(2, 6)}`,
          cycleId: program.cycleId,
          programId: program.id,
          examRoomId: room.id,
          examDate: program.examDate,
          examTime: program.examTime,
          applicantId: card.applicantId,
          applicationId: card.applicationId,
          rollNumber: card.rollNumber,
          seatNumber: seatNum,
          status: 'draft',
          isPublished: false,
          ...(card.isDemo ? { isDemo: true } : {}),
        });
      }
    }

    const nextSeatPlans = [...remainingSeats, ...newSeats];
    const writes: Array<{ key: string; value: unknown[] }> = [
      { key: AAMS_STORAGE_KEYS.SEAT_PLANS, value: nextSeatPlans },
    ];

    if (previousProgramSeats.length > 0) {
      const now = new Date().toISOString();
      const auditEntry: AuditLog = {
        id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actorUserId: adminUser.id,
        entityType: 'SEAT_PLAN',
        entityId: programId,
        action: 'REALLOCATE_SEAT_PLAN',
        reason: `Re-allocated unpublished seat plan for Unit ${program.unitCode}.`,
        beforeSnapshot: JSON.stringify({
          allocatedCount: previousProgramSeats.length,
        }),
        afterSnapshot: JSON.stringify({
          allocatedCount: newSeats.length,
          roomIds: uniqueRoomIds,
        }),
        createdAt: now,
      };
      writes.push({
        key: AAMS_STORAGE_KEYS.AUDIT_LOGS,
        value: [auditEntry, ...auditLogs],
      });
    }

    commitSeatCollectionsAtomically(writes);

    return {
      programId,
      allocatedCount: newSeats.length,
      replacedPrevious: previousProgramSeats.length > 0,
      seats: newSeats,
    };
  },

  async publishSeatPlan(
    programId: string,
    adminUserId: string
  ): Promise<PublishSeatPlanResult> {
    if (isApiMode()) {
      return apiRequest<PublishSeatPlanResult>(
        `/api/admin/seat-plans/${encodeURIComponent(programId)}/publish`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        }
      );
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to publish seat plan.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const programSeats = seatPlans.filter((s) => s.programId === programId);
    if (programSeats.length === 0) {
      throw new Error('No seat assignments found for this seat plan. Allocate seats first.');
    }
    if (programSeats.every((s) => isSeatPublished(s))) {
      throw new Error('Seat plan for this unit is already published.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);
    const notifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);

    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const roomById = new Map(rooms.map((r) => [r.id, r]));
    const centerById = new Map(centers.map((c) => [c.id, c]));

    const seatByAppId = new Map(programSeats.map((s) => [s.applicationId, s]));
    const now = new Date().toISOString();

    const nextSeats: SeatPlan[] = seatPlans.map((s) =>
      s.programId === programId
        ? { ...s, status: 'published' as const, isPublished: true, publishedAt: now }
        : s
    );

    const nextApplications = applications.map((app) => {
      if (!seatByAppId.has(app.id)) return app;
      if (app.status === 'ADMIT_CARD_ISSUED' || app.status === 'CONFIRMED') {
        return {
          ...app,
          status: 'SEAT_ASSIGNED' as const,
          updatedAt: now,
        };
      }
      return app;
    });

    const existingPublishedNotifAppIds = new Set(
      notifications
        .filter((n) => n.type === 'seat_plan_published' && n.applicationId)
        .map((n) => n.applicationId as string)
    );

    const newNotifications: Notification[] = [];
    for (let idx = 0; idx < programSeats.length; idx += 1) {
      const seat = programSeats[idx];
      if (existingPublishedNotifAppIds.has(seat.applicationId)) {
        continue;
      }
      const applicant = applicantById.get(seat.applicantId);
      if (!applicant) continue;
      const room = roomById.get(seat.examRoomId);
      const center = room ? centerById.get(room.centerId) : undefined;
      existingPublishedNotifAppIds.add(seat.applicationId);
      newNotifications.push({
        id: `notif_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        userId: applicant.userId,
        applicantId: seat.applicantId,
        applicationId: seat.applicationId,
        type: 'seat_plan_published',
        link: `/applicant/admit-card?applicationId=${encodeURIComponent(seat.applicationId)}`,
        title: 'Your exam seat is published',
        message: `Unit ${program.unitCode} (${program.name}) exam seat is published for ${seat.examDate} at ${seat.examTime}: Seat ${seat.seatNumber} (${
          center ? `${center.name}, ` : ''
        }${room ? `${room.buildingName} Room ${room.roomNumber}` : 'Assigned Room'}), Roll ${seat.rollNumber}.`,
        isRead: false,
        createdAt: now,
      });
    }

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'SEAT_PLAN',
      entityId: programId,
      action: 'PUBLISH_SEAT_PLAN',
      reason: `Published seat plan for Unit ${program.unitCode} (${programSeats.length} seats).`,
      beforeSnapshot: JSON.stringify({ status: 'draft', isPublished: false }),
      afterSnapshot: JSON.stringify({
        status: 'published',
        isPublished: true,
        publishedAt: now,
        publishedCount: programSeats.length,
      }),
      createdAt: now,
    };

    commitSeatCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.SEAT_PLANS, value: nextSeats },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
      {
        key: AAMS_STORAGE_KEYS.NOTIFICATIONS,
        value: [...newNotifications, ...notifications],
      },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('aams-notifications-updated'));
    }

    return {
      programId,
      publishedCount: programSeats.length,
    };
  },

  async unpublishSeatPlan(
    programId: string,
    adminUserId: string,
    reason: string
  ): Promise<UnpublishSeatPlanResult> {
    if (isApiMode()) {
      return apiRequest<UnpublishSeatPlanResult>(
        `/api/admin/seat-plans/${encodeURIComponent(programId)}/unpublish`,
        {
          method: 'POST',
          body: JSON.stringify({ reason }),
        }
      );
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to unpublish seat plan.');
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH) {
      throw new Error(
        `Reason must be at least ${MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH} characters.`
      );
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const programSeats = seatPlans.filter((s) => s.programId === programId);
    if (programSeats.length === 0 || !programSeats.some((s) => isSeatPublished(s))) {
      throw new Error('No published seat plan found for this unit.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const seatAppIds = new Set(programSeats.map((s) => s.applicationId));
    const now = new Date().toISOString();

    const nextSeats: SeatPlan[] = seatPlans.map((s) =>
      s.programId === programId
        ? { ...s, status: 'draft' as const, isPublished: false, publishedAt: undefined }
        : s
    );

    const nextApplications = applications.map((app) => {
      if (!seatAppIds.has(app.id)) return app;
      if (app.status === 'SEAT_ASSIGNED') {
        return {
          ...app,
          status: 'ADMIT_CARD_ISSUED' as const,
          updatedAt: now,
        };
      }
      return app;
    });

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'SEAT_PLAN',
      entityId: programId,
      action: 'UNPUBLISH_SEAT_PLAN',
      reason: trimmedReason,
      beforeSnapshot: JSON.stringify({
        status: 'published',
        isPublished: true,
        seatsCount: programSeats.length,
      }),
      afterSnapshot: JSON.stringify({ status: 'draft', isPublished: false }),
      createdAt: now,
    };

    commitSeatCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.SEAT_PLANS, value: nextSeats },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return {
      programId,
      unpublishedCount: programSeats.length,
    };
  },

  async getSeatRoster(
    programId: string,
    filters: SeatRosterFilters = {}
  ): Promise<SeatRosterRow[]> {
    if (isApiMode()) {
      const params = new URLSearchParams();
      if (filters.roomId && filters.roomId !== 'ALL') {
        params.set('roomId', filters.roomId);
      }
      if (filters.search?.trim()) {
        params.set('search', filters.search.trim());
      }
      params.set('limit', '100');
      const qs = params.toString();
      const target = encodeURIComponent(programId || 'ALL');
      const res = await apiRequest<{ rows: SeatRosterRow[] }>(
        `/api/admin/seat-plans/${target}/roster${qs ? `?${qs}` : ''}`
      );
      return res.rows;
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();

    const roomFilter = filters.roomId ?? 'ALL';
    const search = (filters.search ?? '').trim().toLowerCase();

    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS).filter(
      (s) => (programId && programId !== 'ALL' ? s.programId === programId : true)
    );
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);

    const appById = new Map(applications.map((a) => [a.id, a]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const roomById = new Map(rooms.map((r) => [r.id, r]));
    const centerById = new Map(centers.map((c) => [c.id, c]));

    const rows: SeatRosterRow[] = [];
    for (const seat of seatPlans) {
      if (roomFilter !== 'ALL' && seat.examRoomId !== roomFilter) continue;

      const app = appById.get(seat.applicationId);
      const applicant = applicantById.get(seat.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      const room = roomById.get(seat.examRoomId);
      const center = room ? centerById.get(room.centerId) : undefined;

      const row: SeatRosterRow = {
        seatPlanId: seat.id,
        rollNumber: seat.rollNumber,
        applicantName: user?.fullName ?? 'Unknown Applicant',
        applicationNo: app?.applicationNo ?? '—',
        examRoomId: seat.examRoomId,
        centerCode: center?.code ?? '—',
        centerName: center?.name ?? 'Center',
        buildingName: room?.buildingName ?? '—',
        roomNumber: room?.roomNumber ?? '—',
        floor: room?.floor ?? '—',
        seatNumber: seat.seatNumber,
        isPublished: isSeatPublished(seat),
      };

      if (search) {
        const hit =
          row.rollNumber.toLowerCase().includes(search) ||
          row.applicantName.toLowerCase().includes(search) ||
          row.applicationNo.toLowerCase().includes(search) ||
          row.roomNumber.toLowerCase().includes(search) ||
          row.centerName.toLowerCase().includes(search);
        if (!hit) continue;
      }

      rows.push(row);
    }

    return rows.sort((a, b) =>
      a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true })
    );
  },

  async getMySeat(applicantId: string, applicationId?: string): Promise<ApplicantSeatView> {
    if (isApiMode()) {
      const qs = applicationId ? `?applicationId=${encodeURIComponent(applicationId)}` : '';
      return apiRequest<ApplicantSeatView>(`/api/applicant/seat-plan${qs}`);
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertApplicantOwnership(applicantId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.applicantId === applicantId
    );
    if (applications.length === 0) {
      return {
        state: 'LOCKED',
        application: null,
        program: null,
        admitCard: null,
        seat: null,
      };
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);

    const application = applicationId
      ? applications.find((a) => a.id === applicationId) ?? null
      : applications.find((a) =>
          seatPlans.some((s) => s.applicationId === a.id && isSeatPublished(s))
        ) ??
        applications.find((a) => admitCards.some((c) => c.applicationId === a.id)) ??
        applications[0];

    if (!application) {
      return {
        state: 'LOCKED',
        application: null,
        program: null,
        admitCard: null,
        seat: null,
      };
    }

    const program = programs.find((p) => p.id === application.programId) ?? null;
    const admitCard =
      admitCards.find((c) => c.applicationId === application.id) ?? null;
    const seatPlan = seatPlans.find(
      (s) => s.applicationId === application.id && isSeatPublished(s)
    );

    if (!admitCard && !seatPlan) {
      return {
        state: 'LOCKED',
        application,
        program,
        admitCard: null,
        seat: null,
      };
    }

    if (!seatPlan) {
      return {
        state: 'NOT_PUBLISHED',
        application,
        program,
        admitCard,
        seat: null,
      };
    }

    const room = rooms.find((r) => r.id === seatPlan.examRoomId);
    const center = room
      ? centers.find((c) => c.id === room.centerId)
      : undefined;

    return {
      state: 'PUBLISHED',
      application,
      program,
      admitCard,
      seat: {
        centerName: center?.name ?? 'Exam Center',
        centerCode: center?.code ?? '—',
        centerAddress: center?.address ?? '—',
        buildingName: room?.buildingName ?? '—',
        roomNumber: room?.roomNumber ?? '—',
        floor: room?.floor ?? '—',
        seatNumber: seatPlan.seatNumber,
        rollNumber: seatPlan.rollNumber,
        examDate: seatPlan.examDate,
        examTime: seatPlan.examTime,
      },
    };
  },

  async getMySeats(applicantId: string): Promise<ApplicantSeatView[]> {
    if (isApiMode()) {
      const single = await this.getMySeat(applicantId).catch(() => null);
      return single && single.application ? [single] : [];
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertApplicantOwnership(applicantId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.applicantId === applicantId
    );
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);

    return applications.map((application) => {
      const program = programs.find((p) => p.id === application.programId) ?? null;
      const admitCard =
        admitCards.find((c) => c.applicationId === application.id) ?? null;
      const seatPlan = seatPlans.find(
        (s) => s.applicationId === application.id && isSeatPublished(s)
      );

      if (!admitCard && !seatPlan) {
        return {
          state: 'LOCKED',
          application,
          program,
          admitCard: null,
          seat: null,
        };
      }

      if (!seatPlan) {
        return {
          state: 'NOT_PUBLISHED',
          application,
          program,
          admitCard,
          seat: null,
        };
      }

      const room = rooms.find((r) => r.id === seatPlan.examRoomId);
      const center = room
        ? centers.find((c) => c.id === room.centerId)
        : undefined;

      return {
        state: 'PUBLISHED',
        application,
        program,
        admitCard,
        seat: {
          centerName: center?.name ?? 'Exam Center',
          centerCode: center?.code ?? '—',
          centerAddress: center?.address ?? '—',
          buildingName: room?.buildingName ?? '—',
          roomNumber: room?.roomNumber ?? '—',
          floor: room?.floor ?? '—',
          seatNumber: seatPlan.seatNumber,
          rollNumber: seatPlan.rollNumber,
          examDate: seatPlan.examDate,
          examTime: seatPlan.examTime,
        },
      };
    });
  },

  async getAllocationStatus(programId: string): Promise<ProgramAllocationStatus> {
    if (isApiMode()) {
      return apiRequest<ProgramAllocationStatus>(
        `/api/admin/seat-plans/${encodeURIComponent(programId)}/status`
      );
    }

    initializeSeedData();
    await simulatedDelay(60);
    assertAdminAccess();

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.programId === programId
    );
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);

    const appIds = new Set(applications.map((a) => a.id));
    const programCards = admitCards.filter((c) => appIds.has(c.applicationId));
    const programSeats = seatPlans.filter((s) => s.programId === programId);

    const confirmedStatuses = new Set([
      'CONFIRMED',
      'ADMIT_CARD_ISSUED',
      'SEAT_ASSIGNED',
      'RESULT_PUBLISHED',
    ]);
    const confirmedCount = applications.filter((a) =>
      confirmedStatuses.has(a.status)
    ).length;

    const seatedAppIds = new Set(programSeats.map((s) => s.applicationId));
    const cardsWithoutSeatsCount = programCards.filter(
      (c) => !seatedAppIds.has(c.applicationId)
    ).length;

    const isPublished =
      programSeats.length > 0 && programSeats.every((s) => isSeatPublished(s));
    const publishedAt = isPublished
      ? programSeats.find((s) => typeof s.publishedAt === 'string')?.publishedAt
      : undefined;
    const allocationState: ProgramAllocationStatus['allocationState'] = isPublished
      ? 'PUBLISHED'
      : programSeats.length > 0
        ? 'ALLOCATED'
        : 'NOT_ALLOCATED';

    return {
      programId,
      confirmedCount,
      admitCardsIssuedCount: programCards.length,
      seatsAllocatedCount: programSeats.length,
      cardsWithoutSeatsCount,
      isPublished,
      status: isPublished ? 'published' : 'draft',
      publishedAt,
      allocationState,
    };
  },
};
