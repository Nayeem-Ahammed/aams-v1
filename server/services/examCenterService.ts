import crypto from 'node:crypto';
import type { ExamCenter, ExamRoom } from '../../src/data/types.ts';
import type {
  CreateExamCenterInput,
  CreateExamRoomInput,
  RoomSlotUsage,
  UpdateExamCenterInput,
  UpdateExamRoomInput,
} from '../../src/services/examCenterService.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { badRequest, conflict, notFound } from '../utils/AppError.ts';

function assertValidRoomCapacity(capacity: number): void {
  if (
    typeof capacity !== 'number' ||
    !Number.isFinite(capacity) ||
    !Number.isInteger(capacity) ||
    capacity <= 0
  ) {
    throw badRequest('Room capacity must be an integer greater than 0.', 'VALIDATION_ERROR', {
      capacity: 'Room capacity must be an integer greater than 0.',
    });
  }
}

export const serverExamCenterService = {
  async listCenters(repos: ServerRepositories): Promise<ExamCenter[]> {
    const centers = await repos.examCenters.list();
    return [...centers].sort((a, b) => a.code.localeCompare(b.code));
  },

  async createCenter(
    repos: ServerRepositories,
    input: CreateExamCenterInput
  ): Promise<ExamCenter> {
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    const address = input.address.trim();

    const fieldErrors: Record<string, string> = {};
    if (!code || code.length < 2) {
      fieldErrors.code = 'Center code must be at least 2 characters.';
    }
    if (!name || name.length < 3) {
      fieldErrors.name = 'Center name must be at least 3 characters.';
    }
    if (!address || address.length < 5) {
      fieldErrors.address = 'Center address must be at least 5 characters.';
    }
    if (Object.keys(fieldErrors).length > 0) {
      throw badRequest(Object.values(fieldErrors)[0], 'VALIDATION_ERROR', fieldErrors);
    }

    const newCenter: ExamCenter = {
      id: `cen_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      code,
      name,
      address,
      isActive: true,
    };

    return repos.examCenters.insert(newCenter, {
      uniqueCheck: (existing) => {
        if (existing.some((c) => c.code.trim().toUpperCase() === code)) {
          throw conflict(`Exam center code "${code}" already exists.`);
        }
      },
    });
  },

  async updateCenter(
    repos: ServerRepositories,
    centerId: string,
    input: UpdateExamCenterInput
  ): Promise<ExamCenter> {
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    const address = input.address.trim();

    const fieldErrors: Record<string, string> = {};
    if (!code || code.length < 2) {
      fieldErrors.code = 'Center code must be at least 2 characters.';
    }
    if (!name || name.length < 3) {
      fieldErrors.name = 'Center name must be at least 3 characters.';
    }
    if (!address || address.length < 5) {
      fieldErrors.address = 'Center address must be at least 5 characters.';
    }
    if (Object.keys(fieldErrors).length > 0) {
      throw badRequest(Object.values(fieldErrors)[0], 'VALIDATION_ERROR', fieldErrors);
    }

    const existingCenters = await repos.examCenters.list();
    const existing = existingCenters.find((c) => c.id === centerId);
    if (!existing) {
      throw notFound('Exam center not found.');
    }

    if (
      existingCenters.some((c) => c.id !== centerId && c.code.trim().toUpperCase() === code)
    ) {
      throw conflict(`Exam center code "${code}" is already used by another center.`);
    }

    return repos.examCenters.update(centerId, (current) => ({
      ...current,
      code,
      name,
      address,
      isActive: input.isActive ?? current.isActive,
    }));
  },

  async setCenterActive(
    repos: ServerRepositories,
    centerId: string,
    isActive: boolean
  ): Promise<ExamCenter> {
    const existing = await repos.examCenters.getById(centerId);
    if (!existing) {
      throw notFound('Exam center not found.');
    }

    if (!isActive) {
      const [rooms, seatPlans] = await Promise.all([
        repos.examRooms.find((r) => r.centerId === centerId),
        repos.seatPlans.list(),
      ]);
      const roomIds = new Set(rooms.map((r) => r.id));
      const hasPublishedSeats = seatPlans.some(
        (s) => roomIds.has(s.examRoomId) && s.isPublished
      );
      if (hasPublishedSeats) {
        throw conflict(
          'Cannot deactivate center while it has rooms assigned to a published seat plan.'
        );
      }
    }

    return repos.examCenters.update(centerId, { isActive });
  },

  async listRooms(repos: ServerRepositories, centerId?: string): Promise<ExamRoom[]> {
    const rooms = centerId
      ? await repos.examRooms.find((r) => r.centerId === centerId)
      : await repos.examRooms.list();

    return [...rooms].sort((a, b) => {
      const bCmp = a.buildingName.localeCompare(b.buildingName);
      if (bCmp !== 0) return bCmp;
      return a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true });
    });
  },

  async createRoom(
    repos: ServerRepositories,
    input: CreateExamRoomInput
  ): Promise<ExamRoom> {
    const center = await repos.examCenters.getById(input.centerId);
    if (!center) {
      throw notFound('Selected exam center was not found.');
    }

    const buildingName = input.buildingName.trim();
    const roomNumber = input.roomNumber.trim();
    const floor = input.floor.trim();

    const fieldErrors: Record<string, string> = {};
    if (!buildingName) fieldErrors.buildingName = 'Building name is required.';
    if (!roomNumber) fieldErrors.roomNumber = 'Room number is required.';
    if (!floor) fieldErrors.floor = 'Floor is required.';
    if (Object.keys(fieldErrors).length > 0) {
      throw badRequest(Object.values(fieldErrors)[0], 'VALIDATION_ERROR', fieldErrors);
    }

    assertValidRoomCapacity(input.capacity);

    const newRoom: ExamRoom = {
      id: `room_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      centerId: input.centerId,
      buildingName,
      roomNumber,
      floor,
      capacity: input.capacity,
      isActive: true,
    };

    return repos.examRooms.insert(newRoom, {
      uniqueCheck: (existing) => {
        const dup = existing.find(
          (r) =>
            r.centerId === input.centerId &&
            r.buildingName.trim().toLowerCase() === buildingName.toLowerCase() &&
            r.roomNumber.trim().toLowerCase() === roomNumber.toLowerCase()
        );
        if (dup) {
          throw conflict(
            `Room ${roomNumber} in ${buildingName} already exists in this exam center.`
          );
        }
      },
    });
  },

  async updateRoom(
    repos: ServerRepositories,
    roomId: string,
    input: UpdateExamRoomInput
  ): Promise<ExamRoom> {
    const buildingName = input.buildingName.trim();
    const roomNumber = input.roomNumber.trim();
    const floor = input.floor.trim();

    const fieldErrors: Record<string, string> = {};
    if (!buildingName) fieldErrors.buildingName = 'Building name is required.';
    if (!roomNumber) fieldErrors.roomNumber = 'Room number is required.';
    if (!floor) fieldErrors.floor = 'Floor is required.';
    if (Object.keys(fieldErrors).length > 0) {
      throw badRequest(Object.values(fieldErrors)[0], 'VALIDATION_ERROR', fieldErrors);
    }

    assertValidRoomCapacity(input.capacity);

    const [rooms, seatPlans] = await Promise.all([
      repos.examRooms.list(),
      repos.seatPlans.find((s) => s.examRoomId === roomId),
    ]);

    const existing = rooms.find((r) => r.id === roomId);
    if (!existing) {
      throw notFound('Exam room not found.');
    }

    const dup = rooms.find(
      (r) =>
        r.id !== roomId &&
        r.centerId === existing.centerId &&
        r.buildingName.trim().toLowerCase() === buildingName.toLowerCase() &&
        r.roomNumber.trim().toLowerCase() === roomNumber.toLowerCase()
    );
    if (dup) {
      throw conflict(
        `Room ${roomNumber} in ${buildingName} already exists in this exam center.`
      );
    }

    const countsBySlot = new Map<string, number>();
    for (const seat of seatPlans) {
      const key = `${seat.examDate}__${seat.examTime.trim().toLowerCase()}`;
      countsBySlot.set(key, (countsBySlot.get(key) ?? 0) + 1);
    }
    let maxUsed = 0;
    for (const count of countsBySlot.values()) {
      if (count > maxUsed) maxUsed = count;
    }

    if (input.capacity < maxUsed) {
      throw conflict(
        `Cannot lower room capacity to ${input.capacity}: ${maxUsed} seat(s) are already assigned in this room.`
      );
    }

    return repos.examRooms.update(roomId, (current) => ({
      ...current,
      buildingName,
      roomNumber,
      floor,
      capacity: input.capacity,
      isActive: input.isActive ?? current.isActive,
    }));
  },

  async setRoomActive(
    repos: ServerRepositories,
    roomId: string,
    isActive: boolean
  ): Promise<ExamRoom> {
    const existing = await repos.examRooms.getById(roomId);
    if (!existing) {
      throw notFound('Exam room not found.');
    }

    if (!isActive) {
      const publishedSeats = await repos.seatPlans.find(
        (s) => s.examRoomId === roomId && s.isPublished
      );
      if (publishedSeats.length > 0) {
        throw conflict(
          'Cannot deactivate room while it has seat assignments in a published seat plan.'
        );
      }
    }

    return repos.examRooms.update(roomId, { isActive });
  },

  async deleteRoom(repos: ServerRepositories, roomId: string): Promise<void> {
    const existing = await repos.examRooms.getById(roomId);
    if (!existing) {
      throw notFound('Exam room not found.');
    }

    const assignedSeats = await repos.seatPlans.find((s) => s.examRoomId === roomId);
    if (assignedSeats.length > 0) {
      throw conflict(
        `Cannot delete room while it has ${assignedSeats.length} seat assignment(s). Deactivate it instead or unallocate the seat plan first.`
      );
    }

    await repos.examRooms.remove(roomId);
  },

  async getRoomUsage(repos: ServerRepositories, roomId: string): Promise<RoomSlotUsage[]> {
    const room = await repos.examRooms.getById(roomId);
    if (!room) {
      throw notFound('Exam room not found.');
    }

    const [seatPlans, programs] = await Promise.all([
      repos.seatPlans.find((s) => s.examRoomId === roomId),
      repos.programs.list(),
    ]);
    const programById = new Map(programs.map((p) => [p.id, p]));

    const grouped = new Map<string, RoomSlotUsage>();
    for (const seat of seatPlans) {
      const key = `${seat.programId}__${seat.examDate}__${seat.examTime}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.usedSeats += 1;
        existing.isPublished = existing.isPublished || seat.isPublished;
      } else {
        const prog = programById.get(seat.programId);
        grouped.set(key, {
          examDate: seat.examDate,
          examTime: seat.examTime,
          programId: seat.programId,
          unitCode: prog?.unitCode ?? '—',
          programName: prog?.name ?? 'Program',
          usedSeats: 1,
          isPublished: seat.isPublished,
        });
      }
    }

    return Array.from(grouped.values()).sort((a, b) =>
      `${a.examDate} ${a.examTime}`.localeCompare(`${b.examDate} ${b.examTime}`)
    );
  },
};
