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
  getNextAction,
} from '../src/services/applicationService';
import { documentService } from '../src/services/documentService';
import { paymentService } from '../src/services/paymentService';
import { resultService } from '../src/services/resultService';
import { seatPlanService } from '../src/services/seatPlanService';
import { sessionService } from '../src/services/sessionService';

function createPngFile(name: string, width: number, height: number, fillByte = 0x41): File {
  const ihdr = new Uint8Array(64);
  ihdr.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(ihdr.buffer);
  view.setUint32(8, 13, false);
  ihdr[12] = 73; // I
  ihdr[13] = 72; // H
  ihdr[14] = 68; // D
  ihdr[15] = 82; // R
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  ihdr[24] = 8;
  ihdr[25] = 2;
  ihdr.fill(fillByte, 33);
  return new File([ihdr], name, { type: 'image/png' });
}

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

  it('carries forward saved profile and documents to Unit B, allows independent replacement/verification without mutating Unit A, and isolates results per unit', async () => {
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

    // 1. Unit A draft -> save profile fields -> submit -> upload documents -> verify -> pay
    const unitA = await createApplication('app_prof_1', 'prog_unit_a', {
      cycleId: 'cyc_2026_2027',
    });
    expect(getNextAction(unitA, true).to).toBe(
      `/applicant/application?applicationId=${encodeURIComponent(unitA.id)}`
    );

    const formData = {
      dateOfBirth: '2007-05-15',
      gender: 'Male',
      nationality: 'Bangladeshi',
      religion: 'Islam',
      bloodGroup: 'O+',
      fatherName: 'Md. Karim Uddin',
      motherName: 'Fatema Begum',
      guardianPhone: '01711223344',
      guardianOccupation: 'Teacher',
      presentAddress: 'House 12, Kandirpar, Cumilla',
      permanentAddress: 'House 12, Kandirpar, Cumilla',
      sameAsPresentAddress: true,
      district: 'Cumilla',
      quota: 'None',
    };
    await applicationService.saveDraft(unitA.id, formData);
    const submittedA = await applicationService.submitApplication(unitA.id);
    expect(getNextAction(submittedA, true).to).toBe(
      `/applicant/documents?applicationId=${encodeURIComponent(unitA.id)}`
    );

    const photoFileA = createPngFile('human_portrait_a.png', 300, 300, 0x41);
    const sigFileA = createPngFile('signature_a.png', 100, 20, 0x42);

    await documentService.uploadDocument(unitA.id, 'PHOTO', photoFileA, { skipBackend: true });
    await documentService.uploadDocument(unitA.id, 'SIGNATURE', sigFileA, { skipBackend: true });
    const verifyA = await documentService.runAutomatedVerification(unitA.id);
    expect(verifyA.verified).toBe(true);

    const payA = await paymentService.simulatePayment(unitA.id, {
      method: 'Mobile Banking (simulated)',
      outcome: 'SUCCESS',
    });
    expect(payA.outcome).toBe('SUCCESS');

    // 2. Unit B draft auto-fills profile info from saved applicant profile / Unit A
    const unitB = await createApplication('app_prof_1', 'prog_unit_b', {
      cycleId: 'cyc_2026_2027',
    });
    expect(unitB.formSnapshot?.fatherName).toBe('Md. Karim Uddin');
    expect(unitB.formSnapshot?.motherName).toBe('Fatema Begum');
    expect(unitB.formSnapshot?.district).toBe('Cumilla');

    // Submit Unit B without re-entering profile -> saved Photo & Signature auto-attach cleanly
    const submittedB = await applicationService.submitApplication(unitB.id);
    expect(submittedB.documentsAutoAttached).toBe(true);

    const checklistB = await documentService.getDocumentChecklist(unitB.id);
    expect(checklistB).toHaveLength(2);
    expect(checklistB.every((item) => item.status === 'PENDING' && item.reusedFromProfile === true)).toBe(
      true
    );

    // Replace Unit B signature independently -> Unit A documents stay VERIFIED and untouched
    const replacementSigB = createPngFile('signature_b_custom.png', 100, 20, 0x43);
    const replaceRes = await documentService.uploadDocument(unitB.id, 'SIGNATURE', replacementSigB, {
      skipBackend: true,
    });
    expect(replaceRes.document.reusedFromProfile).toBe(false);
    expect(replaceRes.document.fileName).toBe('signature_b_custom.png');

    const checklistAAfter = await documentService.getDocumentChecklist(unitA.id);
    expect(checklistAAfter.find((i) => i.docType === 'SIGNATURE')?.fileName).toBe('signature_a.png');
    expect(checklistAAfter.every((i) => i.status === 'VERIFIED')).toBe(true);

    // Verify Unit B using auto-attached Photo + replaced Signature
    const verifyB = await documentService.runAutomatedVerification(unitB.id);
    expect(verifyB.verified).toBe(true);
    expect(verifyB.application.status).toBe('DOCUMENTS_VERIFIED');

    // Verify per-unit state of Unit A remains CONFIRMED regardless of Unit B's state transitions
    const reloadedA = await getApplicationByApplicantAndUnit('app_prof_1', 'prog_unit_a');
    expect(reloadedA?.status).toBe('CONFIRMED');

    // Verify independent per-unit results & seat queries
    const updatedApps = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).map((a) =>
      a.id === unitA.id ? { ...a, status: 'RESULT_PUBLISHED' as const } : a
    );
    setCollection(AAMS_STORAGE_KEYS.APPLICATIONS, updatedApps);
    setCollection(AAMS_STORAGE_KEYS.RESULTS, [
      {
        id: 'res_a_1',
        applicantId: 'app_prof_1',
        applicationId: unitA.id,
        programId: 'prog_unit_a',
        examMarksId: 'mk_a_1',
        totalMarks: 91,
        percentage: 91,
        passStatus: 'PASS',
        meritPosition: 3,
        tieStatus: 'NONE',
        isPublished: true,
        publishedAt: '2026-12-10T10:00:00.000Z',
      },
    ]);
    const resA = await resultService.getMyResult('app_prof_1', unitA.id);
    const resB = await resultService.getMyResult('app_prof_1', unitB.id);
    expect(resA.state).toBe('PUBLISHED');
    expect(resA.result?.totalMarks).toBe(91);
    expect(resB.state).toBe('LOCKED');
    expect(resB.result).toBeNull();

    const allResults = await resultService.getMyResults('app_prof_1');
    expect(allResults).toHaveLength(2);
    const seatViews = await seatPlanService.getMySeats('app_prof_1');
    expect(seatViews).toHaveLength(2);
  });
});

