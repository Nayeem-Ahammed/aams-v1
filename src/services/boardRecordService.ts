import { isApiMode } from '../config/dataSource';
import type {
  AcademicGroup,
  AdmissionCycle,
  AuditLog,
  BoardStudentRecord,
  Program,
} from '../data/types';
import {
  AAMS_STORAGE_KEYS,
  commitCollectionsAtomically,
  ensurePublicCatalogLoaded,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import { ApiError, apiRequest } from '../lib/apiClient';
import { evaluateEligibility } from './eligibilityEngine';
import { assertAdminAccess } from './ownership';
import {
  validateBoard,
  validateGpa,
  validatePassingYears,
  validateRollNumber,
} from './validators';

export interface BoardStudentRecordInput {
  studentName?: string;
  sscBoard: string;
  sscRoll: string;
  sscYear: number;
  sscGroup: AcademicGroup;
  sscGpa: number;
  hscBoard: string;
  hscRoll: string;
  hscYear: number;
  hscGroup: AcademicGroup;
  hscGpa: number;
}

export interface BoardJsonParseError {
  rowIndex: number;
  message: string;
}

export interface BoardJsonParseResult {
  validRecords: BoardStudentRecordInput[];
  errors: BoardJsonParseError[];
}

export interface PublicEligibilityCheckQuery {
  sscBoard: string;
  sscRoll: string;
  sscYear?: string;
  hscBoard: string;
  hscRoll: string;
  hscYear?: string;
}

export interface PublicUnitEligibilityResult {
  program: Program;
  eligible: boolean;
  reasons: string[];
}

export interface PublicEligibilityCheckResponse {
  found: boolean;
  totalUploadedRecords: number;
  record: BoardStudentRecord | null;
  cycle: AdmissionCycle | null;
  results: PublicUnitEligibilityResult[];
}

export type BoardUploadMode = 'merge' | 'replace';

export const SAMPLE_BOARD_RECORDS: BoardStudentRecordInput[] = [
  {
    studentName: 'Nusrat Jahan',
    sscBoard: 'Comilla',
    sscRoll: '123456',
    sscYear: 2024,
    sscGroup: 'SCIENCE',
    sscGpa: 4.85,
    hscBoard: 'Comilla',
    hscRoll: '654321',
    hscYear: 2026,
    hscGroup: 'SCIENCE',
    hscGpa: 4.75,
  },
  {
    studentName: 'Tanvir Ahmed',
    sscBoard: 'Dhaka',
    sscRoll: '234567',
    sscYear: 2024,
    sscGroup: 'BUSINESS',
    sscGpa: 4.15,
    hscBoard: 'Dhaka',
    hscRoll: '765432',
    hscYear: 2026,
    hscGroup: 'BUSINESS',
    hscGpa: 4.05,
  },
  {
    studentName: 'Farhana Akter',
    sscBoard: 'Chattogram',
    sscRoll: '345678',
    sscYear: 2024,
    sscGroup: 'HUMANITIES',
    sscGpa: 3.75,
    hscBoard: 'Chattogram',
    hscRoll: '876543',
    hscYear: 2026,
    hscGroup: 'HUMANITIES',
    hscGpa: 3.65,
  },
  {
    studentName: 'Mehedi Hasan',
    sscBoard: 'Rajshahi',
    sscRoll: '456789',
    sscYear: 2024,
    sscGroup: 'SCIENCE',
    sscGpa: 2.9,
    hscBoard: 'Rajshahi',
    hscRoll: '987654',
    hscYear: 2026,
    hscGroup: 'SCIENCE',
    hscGpa: 2.85,
  },
];

function normalizeGroupValue(raw: unknown): AcademicGroup | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toUpperCase();
  if (!val) return null;
  if (val === 'SCIENCE' || val === 'SCI') return 'SCIENCE';
  if (val === 'HUMANITIES' || val === 'ARTS' || val === 'HUM') return 'HUMANITIES';
  if (
    val === 'BUSINESS' ||
    val === 'BUSINESS STUDIES' ||
    val === 'COMMERCE' ||
    val === 'BUS'
  ) {
    return 'BUSINESS';
  }
  return null;
}

function buildRecordKey(
  record: Pick<BoardStudentRecordInput, 'sscBoard' | 'sscRoll' | 'hscBoard' | 'hscRoll'>
): string {
  return [
    record.sscBoard.trim().toLowerCase(),
    record.sscRoll.trim().toLowerCase(),
    record.hscBoard.trim().toLowerCase(),
    record.hscRoll.trim().toLowerCase(),
  ].join('|');
}

export function parseBoardRecordsJson(rawText: string): BoardJsonParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      validRecords: [],
      errors: [{ rowIndex: 0, message: 'Invalid JSON syntax. Please upload a valid .json file.' }],
    };
  }

  let items: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.records)) {
      items = obj.records;
    } else if (Array.isArray(obj.students)) {
      items = obj.students;
    }
  }

  if (!items) {
    return {
      validRecords: [],
      errors: [
        {
          rowIndex: 0,
          message:
            'JSON must be an array of student objects, or an object with a "records" or "students" array.',
        },
      ],
    };
  }

  if (items.length === 0) {
    return {
      validRecords: [],
      errors: [{ rowIndex: 0, message: 'The uploaded JSON array is empty.' }],
    };
  }

  const deduped = new Map<string, BoardStudentRecordInput>();
  const errors: BoardJsonParseError[] = [];

  items.forEach((rawItem, idx) => {
    const rowNumber = idx + 1;
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      errors.push({ rowIndex: rowNumber, message: 'Entry must be a JSON object.' });
      return;
    }

    const row = rawItem as Record<string, unknown>;
    const studentNameRaw = row.studentName ?? row.student_name ?? row.name;
    const studentName =
      typeof studentNameRaw === 'string' && studentNameRaw.trim()
        ? studentNameRaw.trim()
        : undefined;

    const sscBoard = String(row.sscBoard ?? row.ssc_board ?? '').trim();
    const sscRoll = String(row.sscRoll ?? row.ssc_roll ?? '').trim();
    const sscYearRaw = row.sscYear ?? row.ssc_year ?? 2024;
    const sscGpaRaw = row.sscGpa ?? row.ssc_gpa ?? '';

    const hscBoard = String(row.hscBoard ?? row.hsc_board ?? '').trim();
    const hscRoll = String(row.hscRoll ?? row.hsc_roll ?? '').trim();
    const hscYearRaw = row.hscYear ?? row.hsc_year ?? 2026;
    const hscGpaRaw = row.hscGpa ?? row.hsc_gpa ?? '';

    const rawGroupFallback = normalizeGroupValue(row.group);
    const parsedSscGroup = normalizeGroupValue(row.sscGroup ?? row.ssc_group);
    const parsedHscGroup = normalizeGroupValue(row.hscGroup ?? row.hsc_group);

    const hscGroup: AcademicGroup =
      parsedHscGroup ?? rawGroupFallback ?? parsedSscGroup ?? 'SCIENCE';
    const sscGroup: AcademicGroup =
      parsedSscGroup ?? rawGroupFallback ?? hscGroup;

    const rowIssues: string[] = [];

    const sscBoardErr = validateBoard(sscBoard, 'SSC board');
    if (sscBoardErr) rowIssues.push(sscBoardErr);

    const sscRollErr = validateRollNumber(sscRoll, 'SSC roll');
    if (sscRollErr) rowIssues.push(sscRollErr);

    const sscGpaErr = validateGpa(
      typeof sscGpaRaw === 'number' || typeof sscGpaRaw === 'string' ? sscGpaRaw : '',
      'SSC GPA'
    );
    if (sscGpaErr) rowIssues.push(sscGpaErr);

    const hscBoardErr = validateBoard(hscBoard, 'HSC board');
    if (hscBoardErr) rowIssues.push(hscBoardErr);

    const hscRollErr = validateRollNumber(hscRoll, 'HSC roll');
    if (hscRollErr) rowIssues.push(hscRollErr);

    const hscGpaErr = validateGpa(
      typeof hscGpaRaw === 'number' || typeof hscGpaRaw === 'string' ? hscGpaRaw : '',
      'HSC GPA'
    );
    if (hscGpaErr) rowIssues.push(hscGpaErr);

    const { sscYearError, hscYearError } = validatePassingYears(
      String(sscYearRaw),
      String(hscYearRaw)
    );
    if (sscYearError) rowIssues.push(sscYearError);
    if (hscYearError) rowIssues.push(hscYearError);

    if (rowIssues.length > 0) {
      errors.push({ rowIndex: rowNumber, message: rowIssues.join(' ') });
      return;
    }

    const normalized: BoardStudentRecordInput = {
      ...(studentName ? { studentName } : {}),
      sscBoard,
      sscRoll,
      sscYear: Number(sscYearRaw),
      sscGroup,
      sscGpa: Number(Number(sscGpaRaw).toFixed(2)),
      hscBoard,
      hscRoll,
      hscYear: Number(hscYearRaw),
      hscGroup,
      hscGpa: Number(Number(hscGpaRaw).toFixed(2)),
    };

    deduped.set(buildRecordKey(normalized), normalized);
  });

  return {
    validRecords: Array.from(deduped.values()),
    errors,
  };
}

export function findMatchingBoardRecord(
  records: BoardStudentRecord[],
  query: PublicEligibilityCheckQuery
): BoardStudentRecord | null {
  const targetSscBoard = query.sscBoard.trim().toLowerCase();
  const targetSscRoll = query.sscRoll.trim().toLowerCase();
  const targetHscBoard = query.hscBoard.trim().toLowerCase();
  const targetHscRoll = query.hscRoll.trim().toLowerCase();
  const targetSscYear = query.sscYear?.trim() ? Number(query.sscYear.trim()) : null;
  const targetHscYear = query.hscYear?.trim() ? Number(query.hscYear.trim()) : null;

  return (
    records.find((r) => {
      if (r.sscBoard.trim().toLowerCase() !== targetSscBoard) return false;
      if (r.sscRoll.trim().toLowerCase() !== targetSscRoll) return false;
      if (r.hscBoard.trim().toLowerCase() !== targetHscBoard) return false;
      if (r.hscRoll.trim().toLowerCase() !== targetHscRoll) return false;
      if (targetSscYear !== null && r.sscYear !== targetSscYear) return false;
      if (targetHscYear !== null && r.hscYear !== targetHscYear) return false;
      return true;
    }) ?? null
  );
}

export const boardRecordService = {
  async listBoardRecords(): Promise<BoardStudentRecord[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ records: BoardStudentRecord[] }>(
        '/api/admin/board-records'
      );
      return res.records;
    }

    initializeSeedData();
    await simulatedDelay(60);
    assertAdminAccess();
    return getCollection<BoardStudentRecord>(AAMS_STORAGE_KEYS.BOARD_RECORDS);
  },

  async getBoardRecordsCount(): Promise<number> {
    if (isApiMode()) {
      const res = await apiRequest<{ count: number }>('/api/eligibility/status', {
        skipUnauthorizedHandler: true,
      });
      return res.count;
    }

    initializeSeedData();
    await ensurePublicCatalogLoaded();
    await simulatedDelay(40);
    return getCollection<BoardStudentRecord>(AAMS_STORAGE_KEYS.BOARD_RECORDS).length;
  },

  async uploadBoardRecords(
    records: BoardStudentRecordInput[],
    mode: BoardUploadMode,
    adminUserId?: string
  ): Promise<{ totalCount: number; addedCount: number; updatedCount: number }> {
    if (records.length === 0) {
      throw new Error('No valid student records provided to upload.');
    }

    if (isApiMode()) {
      return apiRequest<{ totalCount: number; addedCount: number; updatedCount: number }>(
        '/api/admin/board-records',
        {
          method: 'POST',
          body: JSON.stringify({ mode, records }),
        }
      );
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const now = new Date().toISOString();
    const existing =
      mode === 'replace'
        ? []
        : getCollection<BoardStudentRecord>(AAMS_STORAGE_KEYS.BOARD_RECORDS);

    const byKey = new Map<string, BoardStudentRecord>();
    existing.forEach((item) => {
      byKey.set(buildRecordKey(item), item);
    });

    let addedCount = 0;
    let updatedCount = 0;

    records.forEach((input, idx) => {
      const key = buildRecordKey(input);
      const prev = byKey.get(key);
      if (prev) {
        updatedCount += 1;
        byKey.set(key, {
          ...prev,
          ...input,
          uploadedAt: now,
        });
      } else {
        addedCount += 1;
        byKey.set(key, {
          id: `brd_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          ...input,
          uploadedAt: now,
        });
      }
    });

    const nextRecords = Array.from(byKey.values());
    const writes: Array<{ key: string; value: unknown[] }> = [
      { key: AAMS_STORAGE_KEYS.BOARD_RECORDS, value: nextRecords },
    ];

    if (adminUserId) {
      const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      const logEntry: AuditLog = {
        id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actorUserId: adminUserId,
        entityType: 'BOARD_RECORD',
        entityId: 'board_records_bulk',
        action: mode === 'replace' ? 'REPLACE_BOARD_RECORDS' : 'MERGE_BOARD_RECORDS',
        reason: `Uploaded ${records.length} student board record(s) (${mode}).`,
        beforeSnapshot: JSON.stringify({ count: existing.length }),
        afterSnapshot: JSON.stringify({ count: nextRecords.length, addedCount, updatedCount }),
        createdAt: now,
      };
      writes.push({ key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [logEntry, ...auditLogs] });
    }

    await commitCollectionsAtomically(writes);

    return {
      totalCount: nextRecords.length,
      addedCount,
      updatedCount,
    };
  },

  async clearBoardRecords(adminUserId?: string): Promise<void> {
    if (isApiMode()) {
      await apiRequest<{ ok: boolean }>('/api/admin/board-records', {
        method: 'DELETE',
      });
      return;
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();
    const prevCount = getCollection<BoardStudentRecord>(AAMS_STORAGE_KEYS.BOARD_RECORDS).length;
    const writes: Array<{ key: string; value: unknown[] }> = [
      { key: AAMS_STORAGE_KEYS.BOARD_RECORDS, value: [] },
    ];

    if (adminUserId) {
      const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      const logEntry: AuditLog = {
        id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actorUserId: adminUserId,
        entityType: 'BOARD_RECORD',
        entityId: 'board_records_bulk',
        action: 'CLEAR_BOARD_RECORDS',
        reason: `Cleared ${prevCount} uploaded student board record(s).`,
        beforeSnapshot: JSON.stringify({ count: prevCount }),
        afterSnapshot: JSON.stringify({ count: 0 }),
        createdAt: new Date().toISOString(),
      };
      writes.push({ key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [logEntry, ...auditLogs] });
    }

    await commitCollectionsAtomically(writes);
  },

  async checkPublicEligibility(
    query: PublicEligibilityCheckQuery
  ): Promise<PublicEligibilityCheckResponse> {
    if (isApiMode()) {
      const params = new URLSearchParams({
        sscBoard: query.sscBoard.trim(),
        sscRoll: query.sscRoll.trim(),
        hscBoard: query.hscBoard.trim(),
        hscRoll: query.hscRoll.trim(),
      });
      if (query.sscYear?.trim()) {
        params.set('sscYear', query.sscYear.trim());
      }
      if (query.hscYear?.trim()) {
        params.set('hscYear', query.hscYear.trim());
      }
      try {
        return await apiRequest<PublicEligibilityCheckResponse>(
          `/api/eligibility/check?${params.toString()}`,
          { skipUnauthorizedHandler: true }
        );
      } catch (err) {
        if (err instanceof ApiError) {
          throw new Error(err.message);
        }
        throw err;
      }
    }

    initializeSeedData();
    await ensurePublicCatalogLoaded();
    await simulatedDelay(120);

    const records = getCollection<BoardStudentRecord>(AAMS_STORAGE_KEYS.BOARD_RECORDS);
    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const activeCycle = cycles.find((c) => c.status === 'OPEN') ?? cycles[0] ?? null;

    const matched = findMatchingBoardRecord(records, query);
    if (!matched || !activeCycle) {
      return {
        found: Boolean(matched),
        totalUploadedRecords: records.length,
        record: matched,
        cycle: activeCycle,
        results: [],
      };
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS)
      .filter((p) => p.cycleId === activeCycle.id)
      .sort((a, b) => a.unitCode.localeCompare(b.unitCode));

    const results: PublicUnitEligibilityResult[] = programs.map((program) => {
      const evaluation = evaluateEligibility(matched, program);
      return {
        program,
        eligible: evaluation.eligible,
        reasons: evaluation.reasons,
      };
    });

    return {
      found: true,
      totalUploadedRecords: records.length,
      record: matched,
      cycle: activeCycle,
      results,
    };
  },
};
