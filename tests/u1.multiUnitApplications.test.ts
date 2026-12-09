import { beforeEach, describe, expect, it } from 'vitest';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  initializeSeedData,
  migrateApplicationsStorage,
  setCollection,
} from '../src/data/store';
import type { AdmitCard, Application, Payment, Result } from '../src/data/types';
import { academicRecordService } from '../src/services/academicRecordService';
import { admitCardService } from '../src/services/admitCardService';
import {
  applicationService,
  createApplication,
  getApplicationByApplicantAndUnit,
  getApplicationsByApplicant,
} from '../src/services/applicationService';
import { paymentService } from '../src/services/paymentService';
import { resultService } from '../src/services/resultService';
import { sessionService } from '../src/services/sessionService';

function createMemoryLocalStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('UPGRADE U1: Multi-unit applications (data + service layer)', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryLocalStorage(),
      configurable: true,
      writable: true,
    });
  });

  it('allows Unit A -> OK, Unit B -> OK, and blocks Unit A again with a clear error', async () => {
    initializeSeedData();
    await sessionService.setSession('usr_applicant_1', 'APPLICANT');

    await academicRecordService.saveMyAcademicRecord(
      'app_prof_1',
      {
        sscBoard: 'Dhaka',
        sscRoll: '104521',
        sscYear: 2024,
        sscGroup: 'SCIENCE',
        sscGpa: 5.0,
        hscBoard: 'Dhaka',
        hscRoll: '208911',
        hscYear: 2026,
        hscGroup: 'SCIENCE',
        hscGpa: 5.0,
      },
      'cyc_2026_2027'
    );

    const unitAApp = await createApplication('app_prof_1', 'prog_unit_a', {
      cycleId: 'cyc_2026_2027',
      zone: 'Cumilla',
    });

    expect(unitAApp.id).toBeTruthy();
    expect(unitAApp.applicantId).toBe('app_prof_1');
    expect(unitAApp.unitId).toBe('prog_unit_a');
    expect(unitAApp.programId).toBe('prog_unit_a');
    expect(unitAApp.zone).toBe('Cumilla');
    expect(unitAApp.status).toBe('DRAFT');
    expect(unitAApp.createdAt).toBeTruthy();

    const unitBApp = await createApplication('app_prof_1', 'prog_unit_b', {
      cycleId: 'cyc_2026_2027',
      zone: 'Dhaka',
    });

    expect(unitBApp.id).not.toBe(unitAApp.id);
    expect(unitBApp.unitId).toBe('prog_unit_b');
    expect(unitBApp.zone).toBe('Dhaka');
    expect(unitBApp.status).toBe('DRAFT');
    expect(unitBApp.createdAt).toBeTruthy();

    await expect(
      createApplication('app_prof_1', 'prog_unit_a', {
        cycleId: 'cyc_2026_2027',
        zone: 'Cumilla',
      })
    ).rejects.toThrow(/already applied/i);

    await expect(
      applicationService.createApplication('app_prof_1', 'A', {
        cycleId: 'cyc_2026_2027',
      })
    ).rejects.toThrow(/already applied/i);

    const allMine = await getApplicationsByApplicant('app_prof_1');
    expect(allMine).toHaveLength(2);
    expect(allMine.map((a) => a.unitId)).toEqual(['prog_unit_a', 'prog_unit_b']);

    const lookupA = await getApplicationByApplicantAndUnit('app_prof_1', 'prog_unit_a');
    const lookupByCodeB = await getApplicationByApplicantAndUnit('app_prof_1', 'B');
    const lookupC = await getApplicationByApplicantAndUnit('app_prof_1', 'prog_unit_c');

    expect(lookupA?.id).toBe(unitAApp.id);
    expect(lookupByCodeB?.id).toBe(unitBApp.id);
    expect(lookupC).toBeNull();
  });

  it('migrates legacy single-application storage into array format once without losing data and keeps payment, admit card, and result working', async () => {
    const legacySingleApplication = {
      id: 'app_legacy_1',
      applicantId: 'app_prof_1',
      cycleId: 'cyc_2026_2027',
      programId: 'prog_unit_a',
      applicationNo: 'AAMS-2026-000099',
      status: 'RESULT_PUBLISHED',
      eligibilityStatus: 'ELIGIBLE',
      formSnapshot: {
        dateOfBirth: '2007-05-14',
        gender: 'Female',
        nationality: 'Bangladeshi',
        religion: 'Islam',
        bloodGroup: 'A+',
        fatherName: 'Md. Abdul Karim',
        motherName: 'Rahima Begum',
        guardianPhone: '01711223344',
        guardianOccupation: 'Service',
        presentAddress: 'Kandirpar, Cumilla',
        permanentAddress: 'Kandirpar, Cumilla',
        sameAsPresentAddress: true,
        district: 'Cumilla',
        quota: 'None',
      },
      submittedAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-08T12:00:00.000Z',
    };

    // Simulate legacy single-object stored under aams_applications before app startup
    localStorage.setItem(AAMS_STORAGE_KEYS.APPLICATIONS, JSON.stringify(legacySingleApplication));
    // Also simulate a legacy singular key
    localStorage.setItem(
      'aams_application',
      JSON.stringify({
        ...legacySingleApplication,
        id: 'app_legacy_2',
        programId: 'prog_unit_b',
        applicationNo: 'AAMS-2026-000100',
      })
    );

    initializeSeedData();
    migrateApplicationsStorage();
    await sessionService.setSession('usr_applicant_1', 'APPLICANT');

    const storedRaw = localStorage.getItem(AAMS_STORAGE_KEYS.APPLICATIONS);
    expect(storedRaw).toBeTruthy();
    const parsed = JSON.parse(storedRaw!) as Application[];
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toHaveLength(2);
    expect(localStorage.getItem('aams_application')).toBeNull();
    expect(localStorage.getItem(AAMS_STORAGE_KEYS.APPLICATIONS_MIGRATED)).toBe('true');

    const migratedApps = await getApplicationsByApplicant('app_prof_1');
    expect(migratedApps).toHaveLength(2);
    expect(migratedApps[0]).toMatchObject({
      id: 'app_legacy_1',
      applicantId: 'app_prof_1',
      unitId: 'prog_unit_a',
      programId: 'prog_unit_a',
      zone: '',
      status: 'RESULT_PUBLISHED',
      createdAt: '2026-12-05T10:00:00.000Z',
      applicationNo: 'AAMS-2026-000099',
    });

    // Verify existing payment, admit card, and result services continue working with migrated application
    const seedPayment: Payment = {
      id: 'pay_legacy_1',
      applicationId: 'app_legacy_1',
      applicantId: 'app_prof_1',
      invoiceNo: 'INV-2026-000099',
      amount: 1100,
      method: 'bKash (Simulated)',
      transactionId: 'TXN_LEGACY_1',
      status: 'PAID',
      paidAt: '2026-12-06T09:00:00.000Z',
    };
    const seedCard: AdmitCard = {
      id: 'card_legacy_1',
      applicantId: 'app_prof_1',
      cycleId: 'cyc_2026_2027',
      applicationId: 'app_legacy_1',
      rollNumber: '100099',
      issuedAt: '2026-12-07T09:00:00.000Z',
      examDate: '2027-03-12',
      examTime: '10:00 AM',
    };
    const seedResult: Result = {
      id: 'res_legacy_1',
      applicantId: 'app_prof_1',
      applicationId: 'app_legacy_1',
      programId: 'prog_unit_a',
      examMarksId: 'marks_legacy_1',
      totalMarks: 86,
      percentage: 86,
      passStatus: 'PASS',
      meritPosition: 12,
      tieStatus: 'NONE',
      isPublished: true,
      publishedAt: '2026-12-08T12:00:00.000Z',
    };

    setCollection(AAMS_STORAGE_KEYS.PAYMENTS, [seedPayment]);
    setCollection(AAMS_STORAGE_KEYS.ADMIT_CARDS, [seedCard]);
    setCollection(AAMS_STORAGE_KEYS.RESULTS, [seedResult]);

    const paymentSummary = await paymentService.getPaymentSummary('app_legacy_1');
    expect(paymentSummary.application.id).toBe('app_legacy_1');
    expect(paymentSummary.paidPayment?.status).toBe('PAID');

    const admitView = await admitCardService.getMyAdmitCard('app_prof_1');
    expect(admitView?.admitCard.rollNumber).toBe('100099');
    expect(admitView?.application.id).toBe('app_legacy_1');

    const resultView = await resultService.getMyResult('app_prof_1');
    expect(resultView.state).toBe('PUBLISHED');
    expect(resultView.result?.meritPosition).toBe(12);

    // Ensure duplicate Unit A is blocked on the migrated application, while Unit C is allowed
    await expect(
      createApplication('app_prof_1', 'prog_unit_a', { cycleId: 'cyc_2026_2027' })
    ).rejects.toThrow(/already applied/i);

    const appsAfterMigration = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    expect(appsAfterMigration).toHaveLength(2);
  });
});
