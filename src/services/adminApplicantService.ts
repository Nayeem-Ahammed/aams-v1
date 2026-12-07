import { MIN_ACCOUNT_STATUS_REASON_LENGTH } from '../data/resultRules';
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
  AcademicRecord,
  AdmitCard,
  Applicant,
  Application,
  ApplicationStatus,
  AuditLog,
  Payment,
  Program,
  Result,
  User,
} from '../data/types';
import { assertAdminAccess } from './ownership';

export interface AdminApplicantFilters {
  search?: string;
  status?: 'ALL' | ApplicationStatus | 'NO_APPLICATION';
  accountState?: 'ALL' | 'ACTIVE' | 'INACTIVE';
}

export interface AdminApplicantListItem {
  applicantId: string;
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  isActive: boolean;
  createdAt: string;
  applicationId: string | null;
  applicationNo: string;
  programId: string | null;
  unitCode: string;
  programName: string;
  applicationStatus: ApplicationStatus | null;
  rollNumber: string;
  sscGpa: number | null;
  hscGpa: number | null;
}

export interface AdminApplicantDetail {
  user: User;
  applicant: Applicant;
  academicRecord: AcademicRecord | null;
  application: Application | null;
  program: Program | null;
  admitCard: AdmitCard | null;
  payment: Payment | null;
  result: Result | null;
  auditLogs: AuditLog[];
}

function commitApplicantAccountAtomically(
  writes: Array<{ key: string; value: unknown[] }>
): void {
  const snapshots = writes.map(({ key }) => ({
    key,
    prevRaw: getStorageItem(key),
  }));
  try {
    writes.forEach(({ key, value }) => setCollection(key, value));
  } catch (err) {
    snapshots.forEach(({ key, prevRaw }) => {
      if (prevRaw !== null) setStorageItem(key, prevRaw);
      else removeStorageItem(key);
    });
    throw err;
  }
}

export const adminApplicantService = {
  async listApplicants(
    filters: AdminApplicantFilters = {}
  ): Promise<AdminApplicantListItem[]> {
    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);

    const userById = new Map(users.map((u) => [u.id, u]));
    const programById = new Map(programs.map((p) => [p.id, p]));
    const appByApplicantId = new Map(applications.map((a) => [a.applicantId, a]));
    const recordByApplicantId = new Map(records.map((r) => [r.applicantId, r]));
    const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));

    const search = (filters.search ?? '').trim().toLowerCase();
    const statusFilter = filters.status ?? 'ALL';
    const accountFilter = filters.accountState ?? 'ALL';

    const rows: AdminApplicantListItem[] = [];
    for (const applicant of applicants) {
      const user = userById.get(applicant.userId);
      if (!user || user.role !== 'APPLICANT') continue;

      if (accountFilter === 'ACTIVE' && !user.isActive) continue;
      if (accountFilter === 'INACTIVE' && user.isActive) continue;

      const app = appByApplicantId.get(applicant.id) ?? null;
      if (statusFilter === 'NO_APPLICATION' && app !== null) continue;
      if (
        statusFilter !== 'ALL' &&
        statusFilter !== 'NO_APPLICATION' &&
        app?.status !== statusFilter
      ) {
        continue;
      }

      const program = app ? programById.get(app.programId) ?? null : null;
      const acad = recordByApplicantId.get(applicant.id) ?? null;
      const card = app ? cardByAppId.get(app.id) ?? null : null;

      const row: AdminApplicantListItem = {
        applicantId: applicant.id,
        userId: user.id,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        isActive: user.isActive,
        createdAt: user.createdAt,
        applicationId: app?.id ?? null,
        applicationNo: app?.applicationNo ?? '—',
        programId: app?.programId ?? null,
        unitCode: program?.unitCode ?? '—',
        programName: program?.name ?? '—',
        applicationStatus: app?.status ?? null,
        rollNumber: card?.rollNumber ?? '—',
        sscGpa: acad?.sscGpa ?? null,
        hscGpa: acad?.hscGpa ?? null,
      };

      if (search) {
        const hit =
          row.fullName.toLowerCase().includes(search) ||
          row.email.toLowerCase().includes(search) ||
          row.phone.toLowerCase().includes(search) ||
          row.applicationNo.toLowerCase().includes(search) ||
          row.rollNumber.toLowerCase().includes(search);
        if (!hit) continue;
      }

      rows.push(row);
    }

    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async getApplicantDetail(applicantId: string): Promise<AdminApplicantDetail> {
    initializeSeedData();
    await simulatedDelay(60);
    assertAdminAccess();

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === applicantId);
    if (!applicant) {
      throw new Error('Applicant record not found.');
    }

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const user = users.find((u) => u.id === applicant.userId);
    if (!user) {
      throw new Error('Applicant user account not found.');
    }

    const academicRecord =
      getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS).find(
        (r) => r.applicantId === applicantId
      ) ?? null;
    const application =
      getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).find(
        (a) => a.applicantId === applicantId
      ) ?? null;
    const program = application
      ? getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS).find(
          (p) => p.id === application.programId
        ) ?? null
      : null;
    const admitCard = application
      ? getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS).find(
          (c) => c.applicationId === application.id
        ) ?? null
      : null;
    const payment = application
      ? getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS).find(
          (p) => p.applicationId === application.id
        ) ?? null
      : null;
    const result = application
      ? getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).find(
          (r) => r.applicationId === application.id
        ) ?? null
      : null;

    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS).filter(
      (l) => l.entityType === 'USER' && l.entityId === user.id
    );

    return {
      user,
      applicant,
      academicRecord,
      application,
      program,
      admitCard,
      payment,
      result,
      auditLogs,
    };
  },

  async setApplicantAccountActive(
    applicantId: string,
    isActive: boolean,
    reason: string,
    adminUserId: string
  ): Promise<User> {
    initializeSeedData();
    await simulatedDelay(100);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required.');
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_ACCOUNT_STATUS_REASON_LENGTH) {
      throw new Error(
        `Reason must be at least ${MIN_ACCOUNT_STATUS_REASON_LENGTH} characters.`
      );
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === applicantId);
    if (!applicant) {
      throw new Error('Applicant record not found.');
    }

    const targetUser = users.find((u) => u.id === applicant.userId);
    if (!targetUser) {
      throw new Error('User account not found.');
    }

    const updatedUser: User = { ...targetUser, isActive };
    const nextUsers = users.map((u) => (u.id === targetUser.id ? updatedUser : u));
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'USER',
      entityId: targetUser.id,
      action: isActive ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
      reason: trimmedReason,
      beforeSnapshot: JSON.stringify({ isActive: targetUser.isActive }),
      afterSnapshot: JSON.stringify({ isActive }),
      createdAt: new Date().toISOString(),
    };

    commitApplicantAccountAtomically([
      { key: AAMS_STORAGE_KEYS.USERS, value: nextUsers },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return updatedUser;
  },
};
