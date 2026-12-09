import type { AcademicGroup, AcademicRecord, AdmissionCycle, Application } from '../data/types';
import {
  AAMS_STORAGE_KEYS,
  commitCollection,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import { assertApplicantOwnership } from './ownership';
import {
  validateAcademicGroup,
  validateBoard,
  validateGpa,
  validatePassingYears,
  validateRollNumber,
} from './validators';

export interface SaveAcademicRecordInput {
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

function getActiveCycleIdFallback(): string | null {
  const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
  const open = cycles.find((c) => c.status === 'OPEN') ?? cycles[0];
  return open?.id ?? null;
}

export const academicRecordService = {
  async getMyAcademicRecord(applicantId: string): Promise<AcademicRecord | null> {
    initializeSeedData();
    await simulatedDelay(80);
    assertApplicantOwnership(applicantId);
    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    return records.find((r) => r.applicantId === applicantId) ?? null;
  },

  async saveMyAcademicRecord(
    applicantId: string,
    data: SaveAcademicRecordInput,
    cycleId?: string
  ): Promise<AcademicRecord> {
    initializeSeedData();
    await simulatedDelay(140);
    assertApplicantOwnership(applicantId);

    const targetCycleId = cycleId ?? getActiveCycleIdFallback();
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const lockedApp = applications.find(
      (app) =>
        app.applicantId === applicantId &&
        (!targetCycleId || app.cycleId === targetCycleId) &&
        app.status !== 'DRAFT'
    );

    if (lockedApp) {
      throw new Error('Academic information is locked after submission.');
    }

    const sscBoardErr = validateBoard(data.sscBoard, 'SSC board');
    if (sscBoardErr) throw new Error(sscBoardErr);
    const sscRollErr = validateRollNumber(data.sscRoll, 'SSC roll');
    if (sscRollErr) throw new Error(sscRollErr);
    const sscGroupErr = validateAcademicGroup(data.sscGroup, 'SSC group');
    if (sscGroupErr) throw new Error(sscGroupErr);
    const sscGpaErr = validateGpa(data.sscGpa, 'SSC GPA');
    if (sscGpaErr) throw new Error(sscGpaErr);

    const hscBoardErr = validateBoard(data.hscBoard, 'HSC board');
    if (hscBoardErr) throw new Error(hscBoardErr);
    const hscRollErr = validateRollNumber(data.hscRoll, 'HSC roll');
    if (hscRollErr) throw new Error(hscRollErr);
    const hscGroupErr = validateAcademicGroup(data.hscGroup, 'HSC group');
    if (hscGroupErr) throw new Error(hscGroupErr);
    const hscGpaErr = validateGpa(data.hscGpa, 'HSC GPA');
    if (hscGpaErr) throw new Error(hscGpaErr);

    const { sscYearError, hscYearError } = validatePassingYears(data.sscYear, data.hscYear);
    if (sscYearError) throw new Error(sscYearError);
    if (hscYearError) throw new Error(hscYearError);

    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const existing = records.find((r) => r.applicantId === applicantId);

    const saved: AcademicRecord = {
      id: existing?.id ?? `acad_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      applicantId,
      sscBoard: data.sscBoard.trim(),
      sscRoll: data.sscRoll.trim(),
      sscYear: Number(data.sscYear),
      sscGroup: data.sscGroup,
      sscGpa: Number(Number(data.sscGpa).toFixed(2)),
      hscBoard: data.hscBoard.trim(),
      hscRoll: data.hscRoll.trim(),
      hscYear: Number(data.hscYear),
      hscGroup: data.hscGroup,
      hscGpa: Number(Number(data.hscGpa).toFixed(2)),
    };

    const nextRecords = existing
      ? records.map((r) => (r.id === existing.id ? saved : r))
      : [...records, saved];
    await commitCollection(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS, nextRecords);

    return saved;
  },
};
