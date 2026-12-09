import { isApiMode } from '../config/dataSource';
import {
  AAMS_STORAGE_KEYS,
  commitCollection,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import type { ExamCenter, ExamRoom, Program, SeatPlan } from '../data/types';
import { apiRequest } from '../lib/apiClient';
import { assertAdminAccess } from './ownership';

export interface CreateExamCenterInput {
  code: string;
  name: string;
  address: string;
}

export interface UpdateExamCenterInput {
  code: string;
  name: string;
  address: string;
  isActive?: boolean;
}

export interface CreateExamRoomInput {
  centerId: string;
  buildingName: string;
  roomNumber: string;
  floor: string;
  capacity: number;
}

export interface UpdateExamRoomInput {
  buildingName: string;
  roomNumber: string;
  floor: string;
  capacity: number;
  isActive?: boolean;
}

export interface RoomSlotUsage {
  examDate: string;
  examTime: string;
  programId: string;
  unitCode: string;
  programName: string;
  usedSeats: number;
  isPublished: boolean;
}

function assertValidRoomCapacity(capacity: number): void {
  if (
    typeof capacity !== 'number' ||
    !Number.isFinite(capacity) ||
    !Number.isInteger(capacity) ||
    capacity <= 0
  ) {
    throw new Error('Room capacity must be an integer greater than 0.');
  }
}

function getMaxUsedSeatsForRoom(roomId: string, seatPlans: SeatPlan[]): number {
  const countsBySlot = new Map<string, number>();
  for (const seat of seatPlans) {
    if (seat.examRoomId !== roomId) continue;
    const key = `${seat.examDate}__${seat.examTime.trim().toLowerCase()}`;
    countsBySlot.set(key, (countsBySlot.get(key) ?? 0) + 1);
  }
  let maxUsed = 0;
  for (const count of countsBySlot.values()) {
    if (count > maxUsed) maxUsed = count;
  }
  return maxUsed;
}

export const examCenterService = {
  async listCenters(): Promise<ExamCenter[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ centers: ExamCenter[] }>('/api/admin/exam-centers');
      return res.centers;
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();
    return getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS).sort((a, b) =>
      a.code.localeCompare(b.code)
    );
  },

  async createCenter(input: CreateExamCenterInput): Promise<ExamCenter> {
    if (isApiMode()) {
      const res = await apiRequest<{ center: ExamCenter }>('/api/admin/exam-centers', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return res.center;
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    const address = input.address.trim();

    if (!code || code.length < 2) {
      throw new Error('Center code must be at least 2 characters.');
    }
    if (!name || name.length < 3) {
      throw new Error('Center name must be at least 3 characters.');
    }
    if (!address || address.length < 5) {
      throw new Error('Center address must be at least 5 characters.');
    }

    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);
    if (centers.some((c) => c.code.trim().toUpperCase() === code)) {
      throw new Error(`Exam center code "${code}" already exists.`);
    }

    const newCenter: ExamCenter = {
      id: `cen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      code,
      name,
      address,
      isActive: true,
    };

    await commitCollection(AAMS_STORAGE_KEYS.EXAM_CENTERS, [...centers, newCenter]);
    return newCenter;
  },

  async updateCenter(
    centerId: string,
    input: UpdateExamCenterInput
  ): Promise<ExamCenter> {
    if (isApiMode()) {
      const res = await apiRequest<{ center: ExamCenter }>(
        `/api/admin/exam-centers/${encodeURIComponent(centerId)}`,
        {
          method: 'PUT',
          body: JSON.stringify(input),
        }
      );
      return res.center;
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    const address = input.address.trim();

    if (!code || code.length < 2) {
      throw new Error('Center code must be at least 2 characters.');
    }
    if (!name || name.length < 3) {
      throw new Error('Center name must be at least 3 characters.');
    }
    if (!address || address.length < 5) {
      throw new Error('Center address must be at least 5 characters.');
    }

    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);
    const existing = centers.find((c) => c.id === centerId);
    if (!existing) {
      throw new Error('Exam center not found.');
    }

    if (
      centers.some(
        (c) => c.id !== centerId && c.code.trim().toUpperCase() === code
      )
    ) {
      throw new Error(`Exam center code "${code}" is already used by another center.`);
    }

    const updated: ExamCenter = {
      ...existing,
      code,
      name,
      address,
      isActive: input.isActive ?? existing.isActive,
    };

    await commitCollection(
      AAMS_STORAGE_KEYS.EXAM_CENTERS,
      centers.map((c) => (c.id === centerId ? updated : c))
    );
    return updated;
  },

  async setCenterActive(centerId: string, isActive: boolean): Promise<ExamCenter> {
    if (isApiMode()) {
      const res = await apiRequest<{ center: ExamCenter }>(
        `/api/admin/exam-centers/${encodeURIComponent(centerId)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive }),
        }
      );
      return res.center;
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();

    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);
    const existing = centers.find((c) => c.id === centerId);
    if (!existing) {
      throw new Error('Exam center not found.');
    }

    const updated: ExamCenter = { ...existing, isActive };
    await commitCollection(
      AAMS_STORAGE_KEYS.EXAM_CENTERS,
      centers.map((c) => (c.id === centerId ? updated : c))
    );
    return updated;
  },

  async deactivateCenter(centerId: string): Promise<ExamCenter> {
    return this.setCenterActive(centerId, false);
  },

  async listRooms(centerId?: string): Promise<ExamRoom[]> {
    if (isApiMode()) {
      const qs = centerId ? `?centerId=${encodeURIComponent(centerId)}` : '';
      const res = await apiRequest<{ rooms: ExamRoom[] }>(`/api/admin/exam-rooms${qs}`);
      return res.rooms;
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const filtered = centerId
      ? rooms.filter((r) => r.centerId === centerId)
      : rooms;
    return filtered.sort((a, b) => {
      const bCmp = a.buildingName.localeCompare(b.buildingName);
      if (bCmp !== 0) return bCmp;
      return a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true });
    });
  },

  async createRoom(input: CreateExamRoomInput): Promise<ExamRoom> {
    if (isApiMode()) {
      const res = await apiRequest<{ room: ExamRoom }>('/api/admin/exam-rooms', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return res.room;
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);
    if (!centers.some((c) => c.id === input.centerId)) {
      throw new Error('Selected exam center was not found.');
    }

    const buildingName = input.buildingName.trim();
    const roomNumber = input.roomNumber.trim();
    const floor = input.floor.trim();

    if (!buildingName) throw new Error('Building name is required.');
    if (!roomNumber) throw new Error('Room number is required.');
    if (!floor) throw new Error('Floor is required.');
    assertValidRoomCapacity(input.capacity);

    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const duplicate = rooms.find(
      (r) =>
        r.centerId === input.centerId &&
        r.buildingName.trim().toLowerCase() === buildingName.toLowerCase() &&
        r.roomNumber.trim().toLowerCase() === roomNumber.toLowerCase()
    );
    if (duplicate) {
      throw new Error(
        `Room ${roomNumber} in ${buildingName} already exists in this exam center.`
      );
    }

    const newRoom: ExamRoom = {
      id: `room_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      centerId: input.centerId,
      buildingName,
      roomNumber,
      floor,
      capacity: input.capacity,
      isActive: true,
    };

    await commitCollection(AAMS_STORAGE_KEYS.EXAM_ROOMS, [...rooms, newRoom]);
    return newRoom;
  },

  async updateRoom(roomId: string, input: UpdateExamRoomInput): Promise<ExamRoom> {
    if (isApiMode()) {
      const res = await apiRequest<{ room: ExamRoom }>(
        `/api/admin/exam-rooms/${encodeURIComponent(roomId)}`,
        {
          method: 'PUT',
          body: JSON.stringify(input),
        }
      );
      return res.room;
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const buildingName = input.buildingName.trim();
    const roomNumber = input.roomNumber.trim();
    const floor = input.floor.trim();

    if (!buildingName) throw new Error('Building name is required.');
    if (!roomNumber) throw new Error('Room number is required.');
    if (!floor) throw new Error('Floor is required.');
    assertValidRoomCapacity(input.capacity);

    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const existing = rooms.find((r) => r.id === roomId);
    if (!existing) {
      throw new Error('Exam room not found.');
    }

    const duplicate = rooms.find(
      (r) =>
        r.id !== roomId &&
        r.centerId === existing.centerId &&
        r.buildingName.trim().toLowerCase() === buildingName.toLowerCase() &&
        r.roomNumber.trim().toLowerCase() === roomNumber.toLowerCase()
    );
    if (duplicate) {
      throw new Error(
        `Room ${roomNumber} in ${buildingName} already exists in this exam center.`
      );
    }

    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const maxUsed = getMaxUsedSeatsForRoom(roomId, seatPlans);
    if (input.capacity < maxUsed) {
      throw new Error(
        `Cannot lower room capacity to ${input.capacity}: ${maxUsed} seat(s) are already assigned in this room.`
      );
    }

    const updated: ExamRoom = {
      ...existing,
      buildingName,
      roomNumber,
      floor,
      capacity: input.capacity,
      isActive: input.isActive ?? existing.isActive,
    };

    await commitCollection(
      AAMS_STORAGE_KEYS.EXAM_ROOMS,
      rooms.map((r) => (r.id === roomId ? updated : r))
    );
    return updated;
  },

  async setRoomActive(roomId: string, isActive: boolean): Promise<ExamRoom> {
    if (isApiMode()) {
      const res = await apiRequest<{ room: ExamRoom }>(
        `/api/admin/exam-rooms/${encodeURIComponent(roomId)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive }),
        }
      );
      return res.room;
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();

    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const existing = rooms.find((r) => r.id === roomId);
    if (!existing) {
      throw new Error('Exam room not found.');
    }

    const updated: ExamRoom = { ...existing, isActive };
    await commitCollection(
      AAMS_STORAGE_KEYS.EXAM_ROOMS,
      rooms.map((r) => (r.id === roomId ? updated : r))
    );
    return updated;
  },

  async deactivateRoom(roomId: string): Promise<ExamRoom> {
    return this.setRoomActive(roomId, false);
  },

  async deleteRoom(roomId: string): Promise<void> {
    if (isApiMode()) {
      await apiRequest<void>(`/api/admin/exam-rooms/${encodeURIComponent(roomId)}`, {
        method: 'DELETE',
      });
      return;
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();

    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const existing = rooms.find((r) => r.id === roomId);
    if (!existing) {
      throw new Error('Exam room not found.');
    }

    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const assignedCount = seatPlans.filter((s) => s.examRoomId === roomId).length;
    if (assignedCount > 0) {
      throw new Error(
        `Cannot delete room while it has ${assignedCount} seat assignment(s). Deactivate it instead or unallocate the seat plan first.`
      );
    }

    await commitCollection(
      AAMS_STORAGE_KEYS.EXAM_ROOMS,
      rooms.filter((r) => r.id !== roomId)
    );
  },

  async getRoomUsage(roomId: string): Promise<RoomSlotUsage[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ usage: RoomSlotUsage[] }>(
        `/api/admin/exam-rooms/${encodeURIComponent(roomId)}/usage`
      );
      return res.usage;
    }

    initializeSeedData();
    await simulatedDelay(60);
    assertAdminAccess();

    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS).filter(
      (s) => s.examRoomId === roomId
    );
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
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
