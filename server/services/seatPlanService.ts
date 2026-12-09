import crypto from 'node:crypto';
import { MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH } from '../../src/data/examRules.ts';
import type {
  AdmitCard,
  Application,
  AuditLog,
  ExamCenter,
  ExamRoom,
  Notification,
  Program,
  PublicProgram,
  SeatPlan,
} from '../../src/data/types.ts';
import type {
  AllocateSeatsResult,
  AllocationPreview,
  PreviewRoomFill,
  ProgramAllocationStatus,
  PublishSeatPlanResult,
  RoomSlotConflict,
  SeatRosterFilters,
  SeatRosterRow,
  UnpublishSeatPlanResult,
} from '../../src/services/seatPlanService.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { badRequest, conflict, notFound } from '../utils/AppError.ts';
import { withTransactionLock } from '../utils/mutex.ts';
import { toPublicProgram } from './programService.ts';

export interface ServerApplicantSeatView {
  state: 'LOCKED' | 'NOT_PUBLISHED' | 'PUBLISHED';
  seatPlan: SeatPlan | null;
  application: Application | null;
  program: PublicProgram | null;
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

export interface ServerSeatRosterFilters extends SeatRosterFilters {
  page?: number;
  limit?: number;
}

function normalizeSlot(examDate: string, examTime: string): string {
  return `${examDate.trim()}__${examTime.trim().toLowerCase()}`;
}

function escapeCsvCellSafe(value: string | number): string {
  let str = String(value ?? '');
  // Neutralize spreadsheet formula prefixes (=, +, -, @, tab, CR) on non-numeric strings
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r']/.test(str) && str.startsWith("'")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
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

interface EvaluatedPlan {
  preview: AllocationPreview;
  missingRoomIds: string[];
  inactiveConflicts: RoomSlotConflict[];
  slotConflicts: RoomSlotConflict[];
}

function evaluateAllocationPlan(
  program: Program,
  roomIds: string[],
  admitCards: AdmitCard[],
  rooms: ExamRoom[],
  centers: ExamCenter[],
  programs: Program[],
  existingSeats: SeatPlan[]
): EvaluatedPlan {
  const uniqueRoomIds = Array.from(new Set(roomIds));
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const centerById = new Map(centers.map((c) => [c.id, c]));
  const programById = new Map(programs.map((p) => [p.id, p]));

  const existingProgramSeats = existingSeats.filter((s) => s.programId === program.id);
  const hasExistingAllocation = existingProgramSeats.length > 0;
  const alreadyPublished = existingProgramSeats.some((s) => s.isPublished);

  const targetSlot = normalizeSlot(program.examDate, program.examTime);
  const conflicts: RoomSlotConflict[] = [];
  const missingRoomIds: string[] = [];
  const inactiveConflicts: RoomSlotConflict[] = [];
  const slotConflicts: RoomSlotConflict[] = [];
  const validRooms: ExamRoom[] = [];

  for (const roomId of uniqueRoomIds) {
    const room = roomById.get(roomId);
    if (!room) {
      missingRoomIds.push(roomId);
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
      const c: RoomSlotConflict = {
        roomId,
        roomLabel,
        reason: !center?.isActive
          ? 'Exam center is deactivated.'
          : 'Exam room is deactivated.',
      };
      inactiveConflicts.push(c);
      conflicts.push(c);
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
      const c: RoomSlotConflict = {
        roomId,
        roomLabel,
        reason: `Already assigned to ${
          otherProg ? `Unit ${otherProg.unitCode}` : conflictingSeat.programId
        } at ${program.examDate} ${program.examTime}.`,
      };
      slotConflicts.push(c);
      conflicts.push(c);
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
    preview: {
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
    },
    missingRoomIds,
    inactiveConflicts,
    slotConflicts,
  };
}

async function querySeatRoster(
  repos: ServerRepositories,
  programId: string,
  filters: ServerSeatRosterFilters = {}
): Promise<SeatRosterRow[]> {
  if (programId && programId !== 'ALL') {
    const program = await repos.programs.getById(programId);
    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }
  }

  const roomFilter = filters.roomId ?? 'ALL';
  const search = (filters.search ?? '').trim().toLowerCase();

  const [allSeatPlans, applications, applicants, users, rooms, centers] =
    await Promise.all([
      repos.seatPlans.list(),
      repos.applications.list(),
      repos.applicants.list(),
      repos.users.list(),
      repos.examRooms.list(),
      repos.examCenters.list(),
    ]);

  const seatPlans = allSeatPlans.filter((s) =>
    programId && programId !== 'ALL' ? s.programId === programId : true
  );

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
      isPublished: seat.isPublished,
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
}

export const serverSeatPlanService = {
  async getAllocationStatus(
    repos: ServerRepositories,
    programId: string
  ): Promise<ProgramAllocationStatus> {
    const program = await repos.programs.getById(programId);
    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }

    const [applications, admitCards, seatPlans] = await Promise.all([
      repos.applications.find((a) => a.programId === programId),
      repos.admitCards.list(),
      repos.seatPlans.find((s) => s.programId === programId),
    ]);

    const appIds = new Set(applications.map((a) => a.id));
    const programCards = admitCards.filter((c) => appIds.has(c.applicationId));

    const confirmedStatuses = new Set([
      'CONFIRMED',
      'ADMIT_CARD_ISSUED',
      'SEAT_ASSIGNED',
      'RESULT_PUBLISHED',
    ]);
    const confirmedCount = applications.filter((a) =>
      confirmedStatuses.has(a.status)
    ).length;

    const seatedAppIds = new Set(seatPlans.map((s) => s.applicationId));
    const cardsWithoutSeatsCount = programCards.filter(
      (c) => !seatedAppIds.has(c.applicationId)
    ).length;

    const isPublished =
      seatPlans.length > 0 && seatPlans.every((s) => s.isPublished);
    const allocationState: ProgramAllocationStatus['allocationState'] = isPublished
      ? 'PUBLISHED'
      : seatPlans.length > 0
        ? 'ALLOCATED'
        : 'NOT_ALLOCATED';

    return {
      programId,
      confirmedCount,
      admitCardsIssuedCount: programCards.length,
      seatsAllocatedCount: seatPlans.length,
      cardsWithoutSeatsCount,
      isPublished,
      status: isPublished ? 'published' : 'draft',
      allocationState,
    };
  },

  async previewAllocation(
    repos: ServerRepositories,
    programId: string,
    roomIds: string[]
  ): Promise<AllocationPreview> {
    const [programs, applications, admitCards, rooms, centers, seatPlans] =
      await Promise.all([
        repos.programs.list(),
        repos.applications.list(),
        repos.admitCards.list(),
        repos.examRooms.list(),
        repos.examCenters.list(),
        repos.seatPlans.list(),
      ]);

    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }

    const sortedCards = getProgramAdmitCardsSorted(programId, applications, admitCards);
    return evaluateAllocationPlan(
      program,
      roomIds,
      sortedCards,
      rooms,
      centers,
      programs,
      seatPlans
    ).preview;
  },

  async allocateSeats(
    repos: ServerRepositories,
    programId: string,
    roomIds: string[],
    adminUserId: string
  ): Promise<AllocateSeatsResult> {
    const initialProgram = await repos.programs.getById(programId);
    if (!initialProgram) {
      throw notFound('Selected admission unit was not found.');
    }

    const slotLockKey = `seatplan:cycle:${initialProgram.cycleId}:slot:${normalizeSlot(
      initialProgram.examDate,
      initialProgram.examTime
    )}`;

    return withTransactionLock(slotLockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['seatPlans', 'auditLogs'],
        async () => {
          const [programs, applications, admitCards, rooms, centers, existingSeats] =
            await Promise.all([
              repos.programs.list(),
              repos.applications.list(),
              repos.admitCards.list(),
              repos.examRooms.list(),
              repos.examCenters.list(),
              repos.seatPlans.list(),
            ]);

          const program = programs.find((p) => p.id === programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const sortedCards = getProgramAdmitCardsSorted(
            programId,
            applications,
            admitCards
          );
          const evaluated = evaluateAllocationPlan(
            program,
            roomIds,
            sortedCards,
            rooms,
            centers,
            programs,
            existingSeats
          );
          const { preview } = evaluated;

          if (!preview.canAllocate) {
            if (
              preview.alreadyPublished ||
              preview.neededSeats === 0 ||
              evaluated.inactiveConflicts.length > 0 ||
              evaluated.slotConflicts.length > 0
            ) {
              throw conflict(
                preview.errorMessage ?? 'Unable to allocate seats due to conflict.'
              );
            }
            throw badRequest(
              preview.errorMessage ?? 'Unable to allocate seats with the selected rooms.',
              'VALIDATION_ERROR'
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

          for (const prevSeat of previousProgramSeats) {
            await repos.seatPlans.remove(prevSeat.id);
          }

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
                throw conflict(
                  `Seat ${seatNum} in room ${room.roomNumber} is already occupied in this exam slot.`
                );
              }
              usedRoomSlotSeat.add(roomSlotSeatKey);

              const programApplicantKey = `${program.id}__${card.applicantId}`;
              if (
                usedProgramApplicant.has(programApplicantKey) ||
                usedApplicationIds.has(card.applicationId)
              ) {
                throw conflict(
                  `Applicant ${card.applicantId} already has a seat assignment for Unit ${program.unitCode}.`
                );
              }
              usedProgramApplicant.add(programApplicantKey);
              usedApplicationIds.add(card.applicationId);

              const seatRecord: SeatPlan = {
                id: `seat_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                cycleId: program.cycleId,
                programId: program.id,
                examRoomId: room.id,
                examDate: program.examDate,
                examTime: program.examTime,
                applicantId: card.applicantId,
                applicationId: card.applicationId,
                rollNumber: card.rollNumber,
                seatNumber: seatNum,
                isPublished: false,
                ...(card.isDemo ? { isDemo: true } : {}),
              };

              const inserted = await repos.seatPlans.insert(seatRecord);
              newSeats.push(inserted);
            }
          }

          if (previousProgramSeats.length > 0) {
            const now = new Date().toISOString();
            const auditEntry: AuditLog = {
              id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              actorUserId: adminUserId,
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
            await repos.auditLogs.insert(auditEntry);
          }

          return {
            programId,
            allocatedCount: newSeats.length,
            replacedPrevious: previousProgramSeats.length > 0,
            seats: newSeats,
          };
        }
      );
    });
  },

  async publishSeatPlan(
    repos: ServerRepositories,
    programId: string,
    adminUserId: string
  ): Promise<PublishSeatPlanResult> {
    const initialProgram = await repos.programs.getById(programId);
    if (!initialProgram) {
      throw notFound('Selected admission unit was not found.');
    }

    const slotLockKey = `seatplan:cycle:${initialProgram.cycleId}:slot:${normalizeSlot(
      initialProgram.examDate,
      initialProgram.examTime
    )}`;

    return withTransactionLock(slotLockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['seatPlans', 'applications', 'notifications', 'auditLogs'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const [programSeats, applications, applicants, rooms, centers] =
            await Promise.all([
              repos.seatPlans.find((s) => s.programId === programId),
              repos.applications.list(),
              repos.applicants.list(),
              repos.examRooms.list(),
              repos.examCenters.list(),
            ]);

          if (programSeats.length === 0) {
            throw conflict(
              'No seat allocation found for this unit. Allocate seats first.'
            );
          }
          if (programSeats.every((s) => s.isPublished)) {
            throw conflict('Seat plan for this unit is already published.');
          }

          const applicantById = new Map(applicants.map((a) => [a.id, a]));
          const roomById = new Map(rooms.map((r) => [r.id, r]));
          const centerById = new Map(centers.map((c) => [c.id, c]));
          const appById = new Map(applications.map((a) => [a.id, a]));

          const now = new Date().toISOString();

          for (const seat of programSeats) {
            await repos.seatPlans.update(seat.id, { isPublished: true });

            const app = appById.get(seat.applicationId);
            if (
              app &&
              (app.status === 'ADMIT_CARD_ISSUED' || app.status === 'CONFIRMED')
            ) {
              await repos.applications.update(app.id, {
                status: 'SEAT_ASSIGNED',
                updatedAt: now,
              });
            }

            const applicant = applicantById.get(seat.applicantId);
            if (applicant) {
              const room = roomById.get(seat.examRoomId);
              const center = room ? centerById.get(room.centerId) : undefined;
              const notif: Notification = {
                id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                userId: applicant.userId,
                title: 'Your exam seat is published',
                message: `Seat ${seat.seatNumber} (${
                  center ? `${center.name}, ` : ''
                }${room ? `${room.buildingName} Room ${room.roomNumber}` : 'Assigned Room'}) is published for Roll ${seat.rollNumber} on ${seat.examDate} at ${seat.examTime}.`,
                isRead: false,
                createdAt: now,
              };
              await repos.notifications.insert(notif);
            }
          }

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
            entityType: 'SEAT_PLAN',
            entityId: programId,
            action: 'PUBLISH_SEAT_PLAN',
            reason: `Published seat plan for Unit ${program.unitCode} (${programSeats.length} seats).`,
            beforeSnapshot: JSON.stringify({ isPublished: false }),
            afterSnapshot: JSON.stringify({
              isPublished: true,
              publishedCount: programSeats.length,
            }),
            createdAt: now,
          };
          await repos.auditLogs.insert(auditEntry);

          return {
            programId,
            publishedCount: programSeats.length,
          };
        }
      );
    });
  },

  async unpublishSeatPlan(
    repos: ServerRepositories,
    programId: string,
    adminUserId: string,
    reason: string
  ): Promise<UnpublishSeatPlanResult> {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH) {
      throw badRequest(
        `Reason must be at least ${MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH} characters.`,
        'VALIDATION_ERROR',
        {
          reason: `Reason must be at least ${MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH} characters.`,
        }
      );
    }

    const initialProgram = await repos.programs.getById(programId);
    if (!initialProgram) {
      throw notFound('Selected admission unit was not found.');
    }

    const slotLockKey = `seatplan:cycle:${initialProgram.cycleId}:slot:${normalizeSlot(
      initialProgram.examDate,
      initialProgram.examTime
    )}`;

    return withTransactionLock(slotLockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['seatPlans', 'applications', 'auditLogs'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const [programSeats, applications] = await Promise.all([
            repos.seatPlans.find((s) => s.programId === programId),
            repos.applications.list(),
          ]);

          if (programSeats.length === 0 || !programSeats.some((s) => s.isPublished)) {
            throw conflict('No published seat plan found for this unit.');
          }

          const appById = new Map(applications.map((a) => [a.id, a]));
          const now = new Date().toISOString();

          for (const seat of programSeats) {
            if (seat.isPublished) {
              await repos.seatPlans.update(seat.id, { isPublished: false });
            }
            const app = appById.get(seat.applicationId);
            if (app && app.status === 'SEAT_ASSIGNED') {
              await repos.applications.update(app.id, {
                status: 'ADMIT_CARD_ISSUED',
                updatedAt: now,
              });
            }
          }

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
            entityType: 'SEAT_PLAN',
            entityId: programId,
            action: 'UNPUBLISH_SEAT_PLAN',
            reason: trimmedReason,
            beforeSnapshot: JSON.stringify({
              isPublished: true,
              seatsCount: programSeats.length,
            }),
            afterSnapshot: JSON.stringify({ isPublished: false }),
            createdAt: now,
          };
          await repos.auditLogs.insert(auditEntry);

          return {
            programId,
            unpublishedCount: programSeats.length,
          };
        }
      );
    });
  },

  async getSeatRoster(
    repos: ServerRepositories,
    programId: string,
    filters: ServerSeatRosterFilters = {}
  ): Promise<{
    rows: SeatRosterRow[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 100));
    const rows = await querySeatRoster(repos, programId, filters);
    const offset = (page - 1) * limit;

    return {
      rows: rows.slice(offset, offset + limit),
      total: rows.length,
      page,
      limit,
    };
  },

  async exportSeatRosterCsv(
    repos: ServerRepositories,
    programId: string,
    filters: SeatRosterFilters = {}
  ): Promise<string> {
    const rows = await querySeatRoster(repos, programId, filters);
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
    const lines = [headers.map(escapeCsvCellSafe).join(',')];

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
          .map(escapeCsvCellSafe)
          .join(',')
      );
    }

    return lines.join('\n');
  },

  async getMySeatPlan(
    repos: ServerRepositories,
    applicantId: string,
    applicationId?: string
  ): Promise<ServerApplicantSeatView> {
    const applications = await repos.applications.find(
      (a) => a.applicantId === applicantId
    );
    if (applications.length === 0) {
      return {
        state: 'LOCKED',
        seatPlan: null,
        application: null,
        program: null,
        admitCard: null,
        seat: null,
      };
    }

    const [allAdmitCards, allPublishedSeats] = await Promise.all([
      repos.admitCards.find((c) => c.applicantId === applicantId),
      repos.seatPlans.find(
        (s) => s.applicantId === applicantId && s.isPublished === true
      ),
    ]);

    const application = applicationId
      ? applications.find((a) => a.id === applicationId) ?? null
      : applications.find((a) =>
          allPublishedSeats.some((s) => s.applicationId === a.id)
        ) ??
        applications.find((a) =>
          allAdmitCards.some((c) => c.applicationId === a.id)
        ) ??
        applications[0];

    if (!application) {
      return {
        state: 'LOCKED',
        seatPlan: null,
        application: null,
        program: null,
        admitCard: null,
        seat: null,
      };
    }

    const program = await repos.programs.getById(application.programId);
    const publicProgram = program ? toPublicProgram(program) : null;
    const admitCard = allAdmitCards.find((c) => c.applicationId === application.id) ?? null;

    if (!admitCard) {
      return {
        state: 'LOCKED',
        seatPlan: null,
        application,
        program: publicProgram,
        admitCard: null,
        seat: null,
      };
    }

    const publishedSeat = allPublishedSeats.find(
      (s) => s.applicationId === application.id
    );
    if (!publishedSeat) {
      return {
        state: 'NOT_PUBLISHED',
        seatPlan: null,
        application,
        program: publicProgram,
        admitCard,
        seat: null,
      };
    }

    const room = await repos.examRooms.getById(publishedSeat.examRoomId);
    const center = room ? await repos.examCenters.getById(room.centerId) : null;

    return {
      state: 'PUBLISHED',
      seatPlan: publishedSeat,
      application,
      program: publicProgram,
      admitCard,
      seat: {
        centerName: center?.name ?? 'Exam Center',
        centerCode: center?.code ?? '—',
        centerAddress: center?.address ?? '—',
        buildingName: room?.buildingName ?? '—',
        roomNumber: room?.roomNumber ?? '—',
        floor: room?.floor ?? '—',
        seatNumber: publishedSeat.seatNumber,
        rollNumber: publishedSeat.rollNumber,
        examDate: publishedSeat.examDate,
        examTime: publishedSeat.examTime,
      },
    };
  },

  async getMySeatPlans(
    repos: ServerRepositories,
    applicantId: string
  ): Promise<ServerApplicantSeatView[]> {
    const applications = await repos.applications.find(
      (a) => a.applicantId === applicantId
    );
    if (applications.length === 0) return [];
    return Promise.all(
      applications.map((app) => this.getMySeatPlan(repos, applicantId, app.id))
    );
  },
};
