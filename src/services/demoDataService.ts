// DEV-ONLY: Demo data generator for DEV pages & test suites.
import { MAX_DEMO_APPLICANTS_PER_BATCH } from '../data/examRules';
import {
  AAMS_STORAGE_KEYS,
  commitCollectionsAtomically,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import type {
  AcademicGroup,
  AcademicRecord,
  AdmissionCycle,
  AdmitCard,
  Applicant,
  Application,
  Document,
  ExamMarks,
  MeritList,
  Notification,
  Payment,
  Program,
  Result,
  SeatPlan,
  User,
} from '../data/types';

export interface CreateDemoResult {
  createdCount: number;
  programId: string;
  unitCode: string;
}

export interface DemoDataCounts {
  users: number;
  applications: number;
  admitCards: number;
  seatPlans: number;
}

export const demoDataService = {
  async createDemoConfirmedApplicants(
    programId: string,
    count: number
  ): Promise<CreateDemoResult> {
    initializeSeedData();
    await simulatedDelay(80);

    if (
      typeof count !== 'number' ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > MAX_DEMO_APPLICANTS_PER_BATCH
    ) {
      throw new Error(
        `Please enter an integer between 1 and ${MAX_DEMO_APPLICANTS_PER_BATCH}.`
      );
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const cycle = cycles.find((c) => c.id === program.cycleId);
    if (!cycle) {
      throw new Error('Admission cycle for selected unit was not found.');
    }

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const documents = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);

    const yearMatch =
      cycle.applicationStart.match(/^(\d{4})/) ?? cycle.academicYear.match(/^(\d{4})/);
    const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
    const appPrefix = `AAMS-${year}-`;
    let maxAppSeq = 0;
    for (const app of applications) {
      if (app.applicationNo.startsWith(appPrefix)) {
        const parsed = Number.parseInt(app.applicationNo.slice(appPrefix.length), 10);
        if (!Number.isNaN(parsed) && parsed > maxAppSeq) maxAppSeq = parsed;
      }
    }

    const invPrefix = `INV-${year}-`;
    let maxInvSeq = 0;
    for (const p of payments) {
      if (p.invoiceNo?.startsWith(invPrefix)) {
        const parsed = Number.parseInt(p.invoiceNo.slice(invPrefix.length), 10);
        if (!Number.isNaN(parsed) && parsed > maxInvSeq) maxInvSeq = parsed;
      }
    }

    const batchTag = Date.now();
    const baseTimeMs = batchTag;
    const defaultGroup: AcademicGroup = program.allowedGroups[0] ?? 'SCIENCE';
    const sscGpa = Math.min(5.0, Math.max(program.minSscGpa, 4.5));
    const hscGpa = Math.min(5.0, Math.max(program.minHscGpa, 4.5));

    const newUsers: User[] = [];
    const newApplicants: Applicant[] = [];
    const newRecords: AcademicRecord[] = [];
    const newApps: Application[] = [];
    const newDocs: Document[] = [];
    const newPayments: Payment[] = [];

    for (let i = 0; i < count; i += 1) {
      const idx = i + 1;
      const isoAt = new Date(baseTimeMs + i * 1000).toISOString();
      const uid = `demo_usr_${batchTag}_${idx}`;
      const aid = `demo_app_prof_${batchTag}_${idx}`;
      const appId = `demo_app_${batchTag}_${idx}`;
      const appNo = `${appPrefix}${String(maxAppSeq + idx).padStart(6, '0')}`;
      const invNo = `${invPrefix}${String(maxInvSeq + idx).padStart(6, '0')}`;
      const txnId = `TXN-${batchTag}-${String(idx).padStart(4, '0')}`;

      newUsers.push({
        id: uid,
        email: `demo.${program.unitCode.toLowerCase()}.${batchTag}.${idx}@student.demo`,
        passwordHash: 'sha256:demo_only:disabled',
        role: 'APPLICANT',
        fullName: `Demo Applicant ${program.unitCode}-${String(idx).padStart(3, '0')}`,
        phone: `+8801700${String((batchTag + idx) % 1000000).padStart(6, '0')}`,
        isActive: true,
        createdAt: isoAt,
        isDemo: true,
      });

      newApplicants.push({
        id: aid,
        userId: uid,
        dateOfBirth: '2007-04-15',
        gender: idx % 2 === 0 ? 'Female' : 'Male',
        guardianName: `Demo Guardian ${idx}`,
        fatherName: `Demo Father ${idx}`,
        motherName: `Demo Mother ${idx}`,
        address: 'Demo Campus Road, Cumilla',
        quota: 'None',
        isDemo: true,
      });

      newRecords.push({
        id: `demo_acad_${batchTag}_${idx}`,
        applicantId: aid,
        sscBoard: 'Dhaka',
        sscRoll: String(100000 + idx),
        sscYear: 2024,
        sscGroup: defaultGroup,
        sscGpa,
        hscBoard: 'Dhaka',
        hscRoll: String(200000 + idx),
        hscYear: 2026,
        hscGroup: defaultGroup,
        hscGpa,
        isDemo: true,
      });

      newApps.push({
        id: appId,
        applicantId: aid,
        cycleId: cycle.id,
        programId: program.id,
        unitId: program.id,
        zone: '',
        applicationNo: appNo,
        status: 'CONFIRMED',
        eligibilityStatus: 'ELIGIBLE',
        submittedAt: isoAt,
        createdAt: isoAt,
        updatedAt: isoAt,
        isDemo: true,
      });

      // Metadata-only verified documents (no previewDataUrl to stay within localStorage limits)
      newDocs.push(
        {
          id: `demo_doc_photo_${batchTag}_${idx}`,
          applicationId: appId,
          applicantId: aid,
          docType: 'PHOTO',
          fileName: `demo_photo_${idx}.jpg`,
          mimeType: 'image/jpeg',
          sizeBytes: 42000,
          width: 300,
          height: 300,
          humanPresencePassed: true,
          verificationStatus: 'VERIFIED',
          verificationNote: 'DEV-ONLY demo verified photo metadata',
          uploadedAt: isoAt,
          isDemo: true,
        },
        {
          id: `demo_doc_sig_${batchTag}_${idx}`,
          applicationId: appId,
          applicantId: aid,
          docType: 'SIGNATURE',
          fileName: `demo_signature_${idx}.png`,
          mimeType: 'image/png',
          sizeBytes: 12000,
          width: 20,
          height: 100,
          verificationStatus: 'VERIFIED',
          verificationNote: 'DEV-ONLY demo verified signature metadata',
          uploadedAt: isoAt,
          isDemo: true,
        }
      );

      newPayments.push({
        id: `demo_pay_${batchTag}_${idx}`,
        applicationId: appId,
        applicantId: aid,
        invoiceNo: invNo,
        amount: program.applicationFee,
        method: 'Mobile Banking (simulated)',
        transactionId: txnId,
        status: 'PAID',
        paidAt: isoAt,
        createdAt: isoAt,
        updatedAt: isoAt,
        isDemo: true,
      });
    }

    await commitCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.USERS, value: [...users, ...newUsers] },
      { key: AAMS_STORAGE_KEYS.APPLICANTS, value: [...applicants, ...newApplicants] },
      { key: AAMS_STORAGE_KEYS.ACADEMIC_RECORDS, value: [...records, ...newRecords] },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: [...applications, ...newApps] },
      { key: AAMS_STORAGE_KEYS.DOCUMENTS, value: [...documents, ...newDocs] },
      { key: AAMS_STORAGE_KEYS.PAYMENTS, value: [...payments, ...newPayments] },
    ]);

    return {
      createdCount: count,
      programId: program.id,
      unitCode: program.unitCode,
    };
  },

  async getDemoDataCounts(): Promise<DemoDataCounts> {
    initializeSeedData();
    await simulatedDelay(40);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS).filter((u) => u.isDemo);
    const applications = getCollection<Application>(
      AAMS_STORAGE_KEYS.APPLICATIONS
    ).filter((a) => a.isDemo);
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS).filter(
      (c) => c.isDemo
    );
    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS).filter(
      (s) => s.isDemo
    );
    return {
      users: users.length,
      applications: applications.length,
      admitCards: admitCards.length,
      seatPlans: seatPlans.length,
    };
  },

  async removeAllDemoData(): Promise<void> {
    initializeSeedData();
    await simulatedDelay(70);

    const demoUserIds = new Set(
      getCollection<User>(AAMS_STORAGE_KEYS.USERS)
        .filter((u) => u.isDemo)
        .map((u) => u.id)
    );

    await commitCollectionsAtomically([
      {
        key: AAMS_STORAGE_KEYS.USERS,
        value: getCollection<User>(AAMS_STORAGE_KEYS.USERS).filter((u) => !u.isDemo),
      },
      {
        key: AAMS_STORAGE_KEYS.APPLICANTS,
        value: getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS).filter((a) => !a.isDemo),
      },
      {
        key: AAMS_STORAGE_KEYS.ACADEMIC_RECORDS,
        value: getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS).filter(
          (r) => !r.isDemo
        ),
      },
      {
        key: AAMS_STORAGE_KEYS.APPLICATIONS,
        value: getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
          (a) => !a.isDemo
        ),
      },
      {
        key: AAMS_STORAGE_KEYS.DOCUMENTS,
        value: getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS).filter((d) => !d.isDemo),
      },
      {
        key: AAMS_STORAGE_KEYS.PAYMENTS,
        value: getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS).filter((p) => !p.isDemo),
      },
      {
        key: AAMS_STORAGE_KEYS.ADMIT_CARDS,
        value: getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS).filter((c) => !c.isDemo),
      },
      {
        key: AAMS_STORAGE_KEYS.SEAT_PLANS,
        value: getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS).filter((s) => !s.isDemo),
      },
      {
        key: AAMS_STORAGE_KEYS.EXAM_MARKS,
        value: getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS).filter((m) => !m.isDemo),
      },
      {
        key: AAMS_STORAGE_KEYS.RESULTS,
        value: getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).filter((r) => !r.isDemo),
      },
      {
        key: AAMS_STORAGE_KEYS.MERIT_LISTS,
        value: getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS).filter(
          (ml) => !ml.isDemo
        ),
      },
      {
        key: AAMS_STORAGE_KEYS.NOTIFICATIONS,
        value: getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS).filter(
          (n) => !demoUserIds.has(n.userId)
        ),
      },
    ]);
  },
};
