import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  SUPPORTED_ACADEMIC_BOARDS,
  type AcademicConfirmImportResponse,
  type AcademicDatasetInput,
  type AcademicGroup,
  type AcademicImportErrorDetail,
  type AcademicImportHistoryEntry,
  type AcademicStatsSummary,
  type AcademicValidationPreviewResponse,
  type AcademicValidationRowPreview,
  type StoredAcademicDatasetRecord,
} from '../../src/data/types.ts';
import type { AppEnv } from '../config/env.ts';
import { AppError, badRequest, notFound } from '../utils/AppError.ts';
import { atomicWriteFile, ensureDir, fileExists } from '../utils/atomicFile.ts';
import { withTransactionLock } from '../utils/mutex.ts';

const ACADEMIC_RECORDS_FILE = 'academic_records.json';
const IMPORT_HISTORY_FILE = 'import_history.json';
const STAGING_SUBDIR = 'academic-staging';
const STAGING_TTL_MS = 30 * 60 * 1000;
const MAX_PREVIEW_ROWS = 200;
const MAX_ERROR_DETAILS = 500;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const CANONICAL_BOARD_MAP = new Map<string, string>(
  SUPPORTED_ACADEMIC_BOARDS.map((b) => [b.toLowerCase(), b])
);

interface StagedAcademicImport {
  previewToken: string;
  adminId: string;
  adminEmail?: string;
  filename: string;
  fileSizeBytes: number;
  createdAt: string;
  totalRecords: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  validRecords: AcademicDatasetInput[];
  sampleErrors: AcademicImportErrorDetail[];
}

export interface AcademicDatasetIndexes {
  records: StoredAcademicDatasetRecord[];
  byStudentId: Map<string, StoredAcademicDatasetRecord>;
  bySscKey: Map<string, StoredAcademicDatasetRecord>;
  byHscKey: Map<string, StoredAcademicDatasetRecord>;
  byPairKey: Map<string, StoredAcademicDatasetRecord>;
}

interface IndexCacheEntry {
  mtimeMs: number;
  size: number;
  indexes: AcademicDatasetIndexes;
}

const datasetCacheByDir = new Map<string, IndexCacheEntry>();

function getAcademicRecordsPath(dataDir: string): string {
  return path.join(path.resolve(dataDir), ACADEMIC_RECORDS_FILE);
}

function getImportHistoryPath(dataDir: string): string {
  return path.join(path.resolve(dataDir), IMPORT_HISTORY_FILE);
}

function getStagingDir(uploadDir: string): string {
  return path.resolve(uploadDir, STAGING_SUBDIR);
}

function resolveStagingPath(uploadDir: string, previewToken: string): string {
  if (!UUID_REGEX.test(previewToken)) {
    throw badRequest('Invalid preview token.', 'INVALID_PREVIEW_TOKEN');
  }
  const baseDir = getStagingDir(uploadDir);
  const resolved = path.resolve(baseDir, `${previewToken}.json`);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw badRequest('Invalid preview token path.', 'INVALID_PREVIEW_TOKEN');
  }
  return resolved;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

export function normalizeSupportedBoard(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return CANONICAL_BOARD_MAP.get(trimmed) ?? null;
}

function normalizeAcademicGroup(raw: unknown): AcademicGroup | undefined | null {
  if (raw === undefined || raw === null || raw === '') {
    return undefined;
  }
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toUpperCase();
  if (val === 'SCIENCE' || val === 'SCI') return 'SCIENCE';
  if (val === 'HUMANITIES' || val === 'ARTS' || val === 'HUM') return 'HUMANITIES';
  if (val === 'BUSINESS' || val === 'BUSINESS STUDIES' || val === 'COMMERCE' || val === 'BUS') {
    return 'BUSINESS';
  }
  return null;
}

export function makeExamKey(boardName: string, roll: string): string {
  return `${boardName.trim().toLowerCase()}|${roll.trim()}`;
}

export function makePairKey(
  sscBoard: string,
  sscRoll: string,
  hscBoard: string,
  hscRoll: string
): string {
  return `${makeExamKey(sscBoard, sscRoll)}::${makeExamKey(hscBoard, hscRoll)}`;
}

function buildIndexes(records: StoredAcademicDatasetRecord[]): AcademicDatasetIndexes {
  const byStudentId = new Map<string, StoredAcademicDatasetRecord>();
  const bySscKey = new Map<string, StoredAcademicDatasetRecord>();
  const byHscKey = new Map<string, StoredAcademicDatasetRecord>();
  const byPairKey = new Map<string, StoredAcademicDatasetRecord>();

  for (const record of records) {
    byStudentId.set(record.student_id.trim().toLowerCase(), record);
    bySscKey.set(makeExamKey(record.ssc.board_name, record.ssc.roll), record);
    byHscKey.set(makeExamKey(record.hsc.board_name, record.hsc.roll), record);
    byPairKey.set(
      makePairKey(
        record.ssc.board_name,
        record.ssc.roll,
        record.hsc.board_name,
        record.hsc.roll
      ),
      record
    );
  }

  return {
    records,
    byStudentId,
    bySscKey,
    byHscKey,
    byPairKey,
  };
}

async function ensureStorageInitialized(dataDir: string): Promise<void> {
  const resolvedDir = path.resolve(dataDir);
  await ensureDir(resolvedDir);

  const recordsPath = getAcademicRecordsPath(resolvedDir);
  if (!(await fileExists(recordsPath))) {
    await atomicWriteFile(recordsPath, '[]');
  }

  const historyPath = getImportHistoryPath(resolvedDir);
  if (!(await fileExists(historyPath))) {
    await atomicWriteFile(historyPath, '[]');
  }
}

async function readJsonArraySafely<T>(filePath: string, label: string): Promise<T[]> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return [];
    }
    throw new AppError(500, 'DATA_FILE_READ_ERROR', `Unable to read ${label}.`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError(
      500,
      'CORRUPTED_DATA_FILE',
      `${label} contains corrupted JSON and could not be parsed.`
    );
  }

  if (!Array.isArray(parsed)) {
    throw new AppError(
      500,
      'CORRUPTED_DATA_FILE',
      `${label} is corrupted (root element must be an array).`
    );
  }

  return parsed as T[];
}

async function getIndexedDataset(dataDir: string): Promise<AcademicDatasetIndexes> {
  const resolvedDir = path.resolve(dataDir);
  await ensureStorageInitialized(resolvedDir);

  const recordsPath = getAcademicRecordsPath(resolvedDir);
  const stat = await fs.stat(recordsPath);
  const cached = datasetCacheByDir.get(resolvedDir);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.indexes;
  }

  const records = await readJsonArraySafely<StoredAcademicDatasetRecord>(
    recordsPath,
    ACADEMIC_RECORDS_FILE
  );
  const indexes = buildIndexes(records);
  datasetCacheByDir.set(resolvedDir, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    indexes,
  });
  return indexes;
}

function invalidateDatasetCache(dataDir: string): void {
  datasetCacheByDir.delete(path.resolve(dataDir));
}

async function purgeExpiredStagingFiles(uploadDir: string): Promise<void> {
  const stagingDir = getStagingDir(uploadDir);
  try {
    const entries = await fs.readdir(stagingDir);
    const now = Date.now();
    await Promise.all(
      entries.map(async (name) => {
        if (!name.endsWith('.json')) return;
        const fullPath = path.join(stagingDir, name);
        try {
          const stat = await fs.stat(fullPath);
          if (now - stat.mtimeMs > STAGING_TTL_MS) {
            await fs.unlink(fullPath);
          }
        } catch {
          // Ignore individual cleanup errors
        }
      })
    );
  } catch {
    // Staging directory may not exist yet
  }
}

function validateExamNode(
  node: unknown,
  prefix: 'ssc' | 'hsc',
  reasons: string[]
): { board_name: string; roll: string; gpa: number; rawGpa: number | string | null } {
  if (!isPlainObject(node)) {
    reasons.push(`${prefix} object is required.`);
    return { board_name: '', roll: '', gpa: -1, rawGpa: null };
  }

  const rawBoard = node.board_name;
  const canonicalBoard = normalizeSupportedBoard(rawBoard);
  if (typeof rawBoard !== 'string' || !rawBoard.trim()) {
    reasons.push(`${prefix}.board_name is required.`);
  } else if (!canonicalBoard) {
    reasons.push(
      `${prefix}.board_name "${rawBoard}" is not a supported board (${SUPPORTED_ACADEMIC_BOARDS.join(', ')}).`
    );
  }

  const rawRoll = node.roll;
  let roll = '';
  if (typeof rawRoll !== 'string') {
    reasons.push(`${prefix}.roll must be a non-empty string.`);
  } else if (!rawRoll.trim()) {
    reasons.push(`${prefix}.roll must be a non-empty string.`);
  } else if (rawRoll.trim().length > 32) {
    reasons.push(`${prefix}.roll cannot exceed 32 characters.`);
  } else {
    roll = rawRoll.trim();
  }

  const rawGpa = node.gpa;
  let gpa = -1;
  if (typeof rawGpa !== 'number' || !Number.isFinite(rawGpa)) {
    reasons.push(`${prefix}.gpa must be a valid number between 0.00 and 5.00.`);
  } else if (rawGpa < 0 || rawGpa > 5) {
    reasons.push(`${prefix}.gpa (${rawGpa}) must be between 0.00 and 5.00.`);
  } else {
    gpa = Number(rawGpa.toFixed(2));
  }

  return {
    board_name: canonicalBoard ?? (typeof rawBoard === 'string' ? rawBoard.trim() : ''),
    roll,
    gpa,
    rawGpa:
      typeof rawGpa === 'number' || typeof rawGpa === 'string' ? rawGpa : null,
  };
}

export const academicDataService = {
  async validateAndStageUpload(
    appEnv: AppEnv,
    params: {
      tempFilePath: string;
      filename: string;
      fileSizeBytes: number;
      adminId: string;
      adminEmail?: string;
    }
  ): Promise<AcademicValidationPreviewResponse> {
    const { tempFilePath, filename, fileSizeBytes, adminId, adminEmail } = params;

    let rawText: string;
    try {
      rawText = await fs.readFile(tempFilePath, 'utf8');
    } finally {
      // Always clean up raw temporary file uploaded by multer
      await fs.unlink(tempFilePath).catch(() => undefined);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw badRequest(
        'Invalid JSON syntax. Please check the file formatting and upload a valid JSON array.',
        'INVALID_JSON_SYNTAX'
      );
    }

    if (!Array.isArray(parsed)) {
      throw badRequest(
        'Root JSON element must be an array of student academic records.',
        'INVALID_JSON_STRUCTURE'
      );
    }

    if (parsed.length === 0) {
      throw badRequest('The uploaded JSON array is empty.', 'EMPTY_ACADEMIC_DATASET');
    }

    if (parsed.length > appEnv.MAX_ACADEMIC_IMPORT_RECORDS) {
      throw badRequest(
        `Uploaded file contains ${parsed.length.toLocaleString()} records, exceeding the configured limit of ${appEnv.MAX_ACADEMIC_IMPORT_RECORDS.toLocaleString()} records per upload.`,
        'RECORD_LIMIT_EXCEEDED'
      );
    }

    const existingIndexes = await getIndexedDataset(appEnv.DATA_DIR);
    const seenStudentIds = new Set<string>();
    const seenSscKeys = new Set<string>();
    const seenHscKeys = new Set<string>();

    const validRecords: AcademicDatasetInput[] = [];
    const previewRows: AcademicValidationRowPreview[] = [];
    const errors: AcademicImportErrorDetail[] = [];

    let invalidCount = 0;
    let duplicateCount = 0;

    for (let i = 0; i < parsed.length; i += 1) {
      const recordNumber = i + 1;
      const rawItem = parsed[i];

      if (!isPlainObject(rawItem)) {
        invalidCount += 1;
        const reasons = ['Record must be a JSON object.'];
        if (errors.length < MAX_ERROR_DETAILS) {
          errors.push({ recordNumber, status: 'INVALID', reasons });
        }
        if (previewRows.length < MAX_PREVIEW_ROWS) {
          previewRows.push({
            recordNumber,
            student_id: '',
            ssc: { board_name: '', roll: '', gpa: null },
            hsc: { board_name: '', roll: '', gpa: null },
            status: 'INVALID',
            reasons,
          });
        }
        continue;
      }

      const validationReasons: string[] = [];
      const rawStudentId = rawItem.student_id;
      const studentId = typeof rawStudentId === 'string' ? rawStudentId.trim() : '';

      if (typeof rawStudentId !== 'string' || !studentId) {
        validationReasons.push('student_id must be a non-empty string.');
      } else if (studentId.length > 64) {
        validationReasons.push('student_id cannot exceed 64 characters.');
      }

      const ssc = validateExamNode(rawItem.ssc, 'ssc', validationReasons);
      const hsc = validateExamNode(rawItem.hsc, 'hsc', validationReasons);

      const hscGroup = normalizeAcademicGroup(rawItem.hsc_group ?? rawItem.group);
      if (hscGroup === null) {
        validationReasons.push('hsc_group must be SCIENCE, HUMANITIES, or BUSINESS.');
      }

      if (validationReasons.length > 0) {
        invalidCount += 1;
        if (errors.length < MAX_ERROR_DETAILS) {
          errors.push({
            recordNumber,
            ...(studentId ? { student_id: studentId } : {}),
            status: 'INVALID',
            reasons: validationReasons,
          });
        }
        if (previewRows.length < MAX_PREVIEW_ROWS) {
          previewRows.push({
            recordNumber,
            student_id: studentId,
            ssc: {
              board_name: ssc.board_name,
              roll: ssc.roll,
              gpa: ssc.rawGpa,
            },
            hsc: {
              board_name: hsc.board_name,
              roll: hsc.roll,
              gpa: hsc.rawGpa,
            },
            status: 'INVALID',
            reasons: validationReasons,
          });
        }
        continue;
      }

      const duplicateReasons: string[] = [];
      const normStudentId = studentId.toLowerCase();
      const sscKey = makeExamKey(ssc.board_name, ssc.roll);
      const hscKey = makeExamKey(hsc.board_name, hsc.roll);

      if (existingIndexes.byStudentId.has(normStudentId)) {
        duplicateReasons.push(`student_id "${studentId}" already exists in stored records.`);
      } else if (seenStudentIds.has(normStudentId)) {
        duplicateReasons.push(`Duplicate student_id "${studentId}" within this uploaded file.`);
      }

      if (existingIndexes.bySscKey.has(sscKey)) {
        duplicateReasons.push(
          `SSC record (${ssc.board_name} · ${ssc.roll}) already exists in stored records.`
        );
      } else if (seenSscKeys.has(sscKey)) {
        duplicateReasons.push(
          `Duplicate SSC record (${ssc.board_name} · ${ssc.roll}) within this uploaded file.`
        );
      }

      if (existingIndexes.byHscKey.has(hscKey)) {
        duplicateReasons.push(
          `HSC record (${hsc.board_name} · ${hsc.roll}) already exists in stored records.`
        );
      } else if (seenHscKeys.has(hscKey)) {
        duplicateReasons.push(
          `Duplicate HSC record (${hsc.board_name} · ${hsc.roll}) within this uploaded file.`
        );
      }

      if (duplicateReasons.length > 0) {
        duplicateCount += 1;
        if (errors.length < MAX_ERROR_DETAILS) {
          errors.push({
            recordNumber,
            student_id: studentId,
            status: 'DUPLICATE',
            reasons: duplicateReasons,
          });
        }
        if (previewRows.length < MAX_PREVIEW_ROWS) {
          previewRows.push({
            recordNumber,
            student_id: studentId,
            ssc: {
              board_name: ssc.board_name,
              roll: ssc.roll,
              gpa: ssc.gpa,
            },
            hsc: {
              board_name: hsc.board_name,
              roll: hsc.roll,
              gpa: hsc.gpa,
            },
            ...(hscGroup ? { hsc_group: hscGroup } : {}),
            status: 'DUPLICATE',
            reasons: duplicateReasons,
          });
        }
        continue;
      }

      seenStudentIds.add(normStudentId);
      seenSscKeys.add(sscKey);
      seenHscKeys.add(hscKey);

      const cleanRecord: AcademicDatasetInput = {
        student_id: studentId,
        ssc: {
          board_name: ssc.board_name,
          roll: ssc.roll,
          gpa: ssc.gpa,
        },
        hsc: {
          board_name: hsc.board_name,
          roll: hsc.roll,
          gpa: hsc.gpa,
        },
        ...(hscGroup ? { hsc_group: hscGroup } : {}),
      };
      validRecords.push(cleanRecord);

      if (previewRows.length < MAX_PREVIEW_ROWS) {
        previewRows.push({
          recordNumber,
          student_id: cleanRecord.student_id,
          ssc: cleanRecord.ssc,
          hsc: cleanRecord.hsc,
          ...(cleanRecord.hsc_group ? { hsc_group: cleanRecord.hsc_group } : {}),
          status: 'VALID',
          reasons: [],
        });
      }
    }

    await purgeExpiredStagingFiles(appEnv.UPLOAD_DIR);

    const previewToken = crypto.randomUUID();
    const stagingPath = resolveStagingPath(appEnv.UPLOAD_DIR, previewToken);
    const stagedPayload: StagedAcademicImport = {
      previewToken,
      adminId,
      adminEmail,
      filename,
      fileSizeBytes,
      createdAt: new Date().toISOString(),
      totalRecords: parsed.length,
      validCount: validRecords.length,
      invalidCount,
      duplicateCount,
      validRecords,
      sampleErrors: errors.slice(0, 50),
    };

    await atomicWriteFile(stagingPath, JSON.stringify(stagedPayload));

    return {
      previewToken,
      filename,
      fileSizeBytes,
      recordLimit: appEnv.MAX_ACADEMIC_IMPORT_RECORDS,
      totalRecords: parsed.length,
      validCount: validRecords.length,
      invalidCount,
      duplicateCount,
      canImport: validRecords.length > 0,
      previewRows,
      errors,
    };
  },

  async confirmImport(
    appEnv: AppEnv,
    params: { previewToken: string; adminId: string; adminEmail?: string }
  ): Promise<AcademicConfirmImportResponse> {
    const stagingPath = resolveStagingPath(appEnv.UPLOAD_DIR, params.previewToken);
    let staged: StagedAcademicImport;
    try {
      const rawStaged = await fs.readFile(stagingPath, 'utf8');
      staged = JSON.parse(rawStaged) as StagedAcademicImport;
    } catch {
      throw notFound(
        'Validation preview session expired or was not found. Please validate the JSON file again.',
        'PREVIEW_NOT_FOUND'
      );
    }

    if (staged.validRecords.length === 0) {
      await fs.unlink(stagingPath).catch(() => undefined);
      throw badRequest(
        'There are no valid, non-duplicate records to import from this file.',
        'NO_VALID_RECORDS'
      );
    }

    const resolvedDataDir = path.resolve(appEnv.DATA_DIR);
    const lockKeys = [
      `academic_records:${resolvedDataDir}`,
      `import_history:${resolvedDataDir}`,
    ];

    const result = await withTransactionLock(lockKeys, async () => {
      await ensureStorageInitialized(resolvedDataDir);

      const recordsPath = getAcademicRecordsPath(resolvedDataDir);
      const historyPath = getImportHistoryPath(resolvedDataDir);

      const existingRecords = await readJsonArraySafely<StoredAcademicDatasetRecord>(
        recordsPath,
        ACADEMIC_RECORDS_FILE
      );
      const existingHistory = await readJsonArraySafely<AcademicImportHistoryEntry>(
        historyPath,
        IMPORT_HISTORY_FILE
      );

      const indexes = buildIndexes(existingRecords);
      const importId = `imp_${crypto.randomUUID()}`;
      const importedAt = new Date().toISOString();

      const mergedRecords = [...existingRecords];
      let importedCount = 0;
      let concurrentDuplicates = 0;

      for (const candidate of staged.validRecords) {
        const normId = candidate.student_id.trim().toLowerCase();
        const sscKey = makeExamKey(candidate.ssc.board_name, candidate.ssc.roll);
        const hscKey = makeExamKey(candidate.hsc.board_name, candidate.hsc.roll);

        if (
          indexes.byStudentId.has(normId) ||
          indexes.bySscKey.has(sscKey) ||
          indexes.byHscKey.has(hscKey)
        ) {
          concurrentDuplicates += 1;
          continue;
        }

        const stored: StoredAcademicDatasetRecord = {
          student_id: candidate.student_id,
          ssc: {
            board_name: candidate.ssc.board_name,
            roll: String(candidate.ssc.roll),
            gpa: Number(candidate.ssc.gpa.toFixed(2)),
          },
          hsc: {
            board_name: candidate.hsc.board_name,
            roll: String(candidate.hsc.roll),
            gpa: Number(candidate.hsc.gpa.toFixed(2)),
          },
          ...(candidate.hsc_group ? { hsc_group: candidate.hsc_group } : {}),
          importedAt,
          importId,
        };

        indexes.byStudentId.set(normId, stored);
        indexes.bySscKey.set(sscKey, stored);
        indexes.byHscKey.set(hscKey, stored);
        mergedRecords.push(stored);
        importedCount += 1;
      }

      const duplicateCount = staged.duplicateCount + concurrentDuplicates;
      const rejectedCount = staged.invalidCount + duplicateCount;
      const importEntry: AcademicImportHistoryEntry = {
        importId,
        importedAt,
        adminId: params.adminId,
        adminEmail: params.adminEmail ?? staged.adminEmail,
        filename: staged.filename,
        fileSizeBytes: staged.fileSizeBytes,
        totalRecords: staged.totalRecords,
        validRecords: staged.validCount,
        importedCount,
        duplicateCount,
        invalidCount: staged.invalidCount,
        ...(staged.sampleErrors.length > 0 && rejectedCount > 0
          ? { sampleErrors: staged.sampleErrors.slice(0, 20) }
          : {}),
      };

      const nextHistory = [importEntry, ...existingHistory];

      // Write both JSON files atomically and roll back records file if history write fails
      const prevRecordsRaw = await fs.readFile(recordsPath, 'utf8');
      await atomicWriteFile(recordsPath, JSON.stringify(mergedRecords, null, 2));
      try {
        await atomicWriteFile(historyPath, JSON.stringify(nextHistory, null, 2));
      } catch (err) {
        await atomicWriteFile(recordsPath, prevRecordsRaw).catch(() => undefined);
        throw err;
      }

      invalidateDatasetCache(resolvedDataDir);

      return {
        importEntry,
        totalStoredRecords: mergedRecords.length,
      };
    });

    await fs.unlink(stagingPath).catch(() => undefined);
    return result;
  },

  async cancelPreview(appEnv: AppEnv, previewToken: string): Promise<void> {
    const stagingPath = resolveStagingPath(appEnv.UPLOAD_DIR, previewToken);
    await fs.unlink(stagingPath).catch(() => undefined);
  },

  async getStats(appEnv: AppEnv): Promise<AcademicStatsSummary> {
    const resolvedDir = path.resolve(appEnv.DATA_DIR);
    const indexes = await getIndexedDataset(resolvedDir);
    const history = await readJsonArraySafely<AcademicImportHistoryEntry>(
      getImportHistoryPath(resolvedDir),
      IMPORT_HISTORY_FILE
    );

    const sscBoardCounts = new Map<string, number>();
    const hscBoardCounts = new Map<string, number>();
    for (const board of SUPPORTED_ACADEMIC_BOARDS) {
      sscBoardCounts.set(board, 0);
      hscBoardCounts.set(board, 0);
    }

    let sscSum = 0;
    let hscSum = 0;

    for (const rec of indexes.records) {
      sscSum += rec.ssc.gpa;
      hscSum += rec.hsc.gpa;
      sscBoardCounts.set(rec.ssc.board_name, (sscBoardCounts.get(rec.ssc.board_name) ?? 0) + 1);
      hscBoardCounts.set(rec.hsc.board_name, (hscBoardCounts.get(rec.hsc.board_name) ?? 0) + 1);
    }

    const count = indexes.records.length;
    const latest = history[0] ?? null;

    return {
      totalRecords: count,
      totalImports: history.length,
      lastImportAt: latest?.importedAt ?? null,
      lastImportFilename: latest?.filename ?? null,
      averageSscGpa: count > 0 ? Number((sscSum / count).toFixed(2)) : 0,
      averageHscGpa: count > 0 ? Number((hscSum / count).toFixed(2)) : 0,
      boardBreakdown: SUPPORTED_ACADEMIC_BOARDS.map((board) => ({
        board_name: board,
        sscCount: sscBoardCounts.get(board) ?? 0,
        hscCount: hscBoardCounts.get(board) ?? 0,
      })),
      recordLimit: appEnv.MAX_ACADEMIC_IMPORT_RECORDS,
      maxFileSizeBytes: appEnv.MAX_FILE_SIZE_BYTES,
    };
  },

  async listRecords(
    appEnv: AppEnv,
    options: { page?: number; limit?: number; search?: string; board?: string }
  ): Promise<{
    records: StoredAcademicDatasetRecord[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const indexes = await getIndexedDataset(appEnv.DATA_DIR);
    const search = (options.search ?? '').trim().toLowerCase();
    const boardFilter = normalizeSupportedBoard(options.board) ?? '';

    const page = options.page && options.page > 0 ? options.page : 1;
    const limit =
      options.limit && options.limit > 0 ? Math.min(100, options.limit) : 20;

    const filtered = indexes.records.filter((rec) => {
      if (
        boardFilter &&
        rec.ssc.board_name !== boardFilter &&
        rec.hsc.board_name !== boardFilter
      ) {
        return false;
      }
      if (!search) return true;
      return (
        rec.student_id.toLowerCase().includes(search) ||
        rec.ssc.roll.toLowerCase().includes(search) ||
        rec.hsc.roll.toLowerCase().includes(search) ||
        rec.ssc.board_name.toLowerCase().includes(search) ||
        rec.hsc.board_name.toLowerCase().includes(search)
      );
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;

    return {
      records: filtered.slice(start, start + limit),
      total,
      page: safePage,
      limit,
      totalPages,
    };
  },

  async listImportHistory(
    appEnv: AppEnv,
    options: { page?: number; limit?: number }
  ): Promise<{
    history: AcademicImportHistoryEntry[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const resolvedDir = path.resolve(appEnv.DATA_DIR);
    await ensureStorageInitialized(resolvedDir);
    const history = await readJsonArraySafely<AcademicImportHistoryEntry>(
      getImportHistoryPath(resolvedDir),
      IMPORT_HISTORY_FILE
    );

    const page = options.page && options.page > 0 ? options.page : 1;
    const limit =
      options.limit && options.limit > 0 ? Math.min(50, options.limit) : 10;
    const total = history.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;

    return {
      history: history.slice(start, start + limit),
      total,
      page: safePage,
      limit,
      totalPages,
    };
  },

  async getIndexes(dataDir: string): Promise<AcademicDatasetIndexes> {
    return getIndexedDataset(dataDir);
  },

  async getPublicCount(dataDir: string): Promise<number> {
    const indexes = await getIndexedDataset(dataDir);
    return indexes.records.length;
  },
};
