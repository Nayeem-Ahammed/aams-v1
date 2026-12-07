import { isApiMode } from '../config/dataSource';
import {
  ADMIT_CARD_ELIGIBLE_APPLICATION_STATUS,
  ADMIT_CARD_LABELS,
  ADMIT_CARD_PORTAL_TITLE,
  ADMIT_CARD_PROTOTYPE_NOTE,
  EXAM_INSTRUCTIONS,
  formatRollNumber,
  parseRollSequence,
} from '../data/examRules';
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
  AdmissionCycle,
  AdmitCard,
  Applicant,
  Application,
  AuditLog,
  Document,
  ExamCenter,
  ExamRoom,
  Notification,
  Payment,
  Program,
  PublicProgram,
  SeatPlan,
  User,
} from '../data/types';
import { ApiError, apiRequest } from '../lib/apiClient';
import { assertAdminAccess, assertApplicantOwnership } from './ownership';

export interface GenerateAdmitCardsResult {
  programId: string;
  generated: number;
  skippedAlreadyIssued: number;
  skippedNotConfirmed: number;
  generatedCards: AdmitCard[];
}

export interface PublishedSeatDetails {
  centerName: string;
  centerCode: string;
  centerAddress: string;
  buildingName: string;
  roomNumber: string;
  floor: string;
  seatNumber: number;
}

export interface ApplicantAdmitCardView {
  admitCard: AdmitCard;
  application: Application;
  program: PublicProgram & Partial<Pick<Program, 'resultConfig'>>;
  cycle: AdmissionCycle;
  portalTitle: string;
  prototypeNote: string;
  applicantName: string;
  fatherName: string;
  photoDataUrl?: string;
  photoUrl?: string | null;
  instructions: ReadonlyArray<string>;
  labels: typeof ADMIT_CARD_LABELS;
  seat: PublishedSeatDetails | null;
}

export interface AdminAdmitCardFilters {
  programId?: string;
  search?: string;
}

export interface AdminAdmitCardListItem {
  admitCardId: string;
  applicationId: string;
  applicationNo: string;
  rollNumber: string;
  applicantId: string;
  applicantName: string;
  applicantEmail: string;
  programId: string;
  unitCode: string;
  programName: string;
  issuedAt: string;
  examDate: string;
  examTime: string;
  seatAssigned: boolean;
  seatPublished: boolean;
}

function commitAdmitCardBatchAtomically(
  writes: Array<{ key: string; value: unknown[] }>
): void {
  const snapshots = writes.map(({ key }) => ({
    key,
    prevRaw: getStorageItem(key),
  }));

  try {
    writes.forEach(({ key, value }) => {
      setCollection(key, value);
    });
  } catch (err) {
    snapshots.forEach(({ key, prevRaw }) => {
      if (prevRaw !== null) setStorageItem(key, prevRaw);
      else removeStorageItem(key);
    });
    throw err;
  }
}

export const admitCardService = {
  async generateAdmitCards(
    programId: string,
    adminUserId: string
  ): Promise<GenerateAdmitCardsResult> {
    if (isApiMode()) {
      return apiRequest<GenerateAdmitCardsResult>('/api/admin/admit-cards/generate', {
        method: 'POST',
        body: JSON.stringify({ programId }),
      });
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to generate admit cards.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const existingCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const notifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);

    const cardByAppId = new Map(existingCards.map((c) => [c.applicationId, c]));
    const paidAtByAppId = new Map<string, string>();
    for (const payment of payments) {
      if (payment.status === 'PAID' && payment.paidAt) {
        paidAtByAppId.set(payment.applicationId, payment.paidAt);
      }
    }
    const applicantById = new Map(applicants.map((a) => [a.id, a]));

    const programApps = applications.filter((a) => a.programId === programId);

    let skippedAlreadyIssued = 0;
    let skippedNotConfirmed = 0;
    const eligibleApps: Application[] = [];

    for (const app of programApps) {
      if (cardByAppId.has(app.id)) {
        skippedAlreadyIssued += 1;
        continue;
      }
      if (app.status !== ADMIT_CARD_ELIGIBLE_APPLICATION_STATUS) {
        skippedNotConfirmed += 1;
        continue;
      }
      eligibleApps.push(app);
    }

    if (eligibleApps.length === 0) {
      return {
        programId,
        generated: 0,
        skippedAlreadyIssued,
        skippedNotConfirmed,
        generatedCards: [],
      };
    }

    // Deterministic order: earliest payment paidAt, then applicationNo
    eligibleApps.sort((a, b) => {
      const paidA = paidAtByAppId.get(a.id) || a.updatedAt || '';
      const paidB = paidAtByAppId.get(b.id) || b.updatedAt || '';
      const paidCmp = paidA.localeCompare(paidB);
      if (paidCmp !== 0) return paidCmp;
      return a.applicationNo.localeCompare(b.applicationNo);
    });

    // Sequential and unique roll numbers per cycle
    const cycleCards = existingCards.filter((c) => c.cycleId === program.cycleId);
    const usedRolls = new Set(cycleCards.map((c) => c.rollNumber));
    let maxSeq = 0;
    for (const card of cycleCards) {
      const seq = parseRollSequence(card.rollNumber);
      if (seq !== null && seq > maxSeq) {
        maxSeq = seq;
      }
    }

    const now = new Date().toISOString();
    const generatedCards: AdmitCard[] = [];
    const updatedAppMap = new Map<string, Application>();
    const newNotifications: Notification[] = [];

    for (let idx = 0; idx < eligibleApps.length; idx += 1) {
      const app = eligibleApps[idx];
      maxSeq += 1;
      let rollNumber = formatRollNumber(program.unitCode, maxSeq);
      while (usedRolls.has(rollNumber)) {
        maxSeq += 1;
        rollNumber = formatRollNumber(program.unitCode, maxSeq);
      }
      usedRolls.add(rollNumber);

      const newCard: AdmitCard = {
        id: `ac_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        applicantId: app.applicantId,
        cycleId: app.cycleId,
        applicationId: app.id,
        rollNumber,
        issuedAt: now,
        examDate: program.examDate,
        examTime: program.examTime,
        ...(app.isDemo ? { isDemo: true } : {}),
      };
      generatedCards.push(newCard);

      updatedAppMap.set(app.id, {
        ...app,
        status: 'ADMIT_CARD_ISSUED',
        updatedAt: now,
      });

      const applicant = applicantById.get(app.applicantId);
      if (applicant) {
        newNotifications.push({
          id: `notif_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          userId: applicant.userId,
          title: 'Admit card is ready',
          message: `Your Admit Card (Roll ${rollNumber}) for ${program.name} (${app.applicationNo}) is ready to view and print.`,
          isRead: false,
          createdAt: now,
        });
      }
    }

    const nextCards = [...existingCards, ...generatedCards];
    const nextApplications = applications.map(
      (app) => updatedAppMap.get(app.id) ?? app
    );
    const nextNotifications = [...newNotifications, ...notifications];

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'ADMIT_CARD',
      entityId: programId,
      action: 'GENERATE_ADMIT_CARDS',
      reason: `Batch generated ${generatedCards.length} admit card(s) for Unit ${program.unitCode}.`,
      beforeSnapshot: JSON.stringify({ existingCount: existingCards.length }),
      afterSnapshot: JSON.stringify({
        generatedCount: generatedCards.length,
        firstRoll: generatedCards[0]?.rollNumber,
        lastRoll: generatedCards[generatedCards.length - 1]?.rollNumber,
      }),
      createdAt: now,
    };

    commitAdmitCardBatchAtomically([
      { key: AAMS_STORAGE_KEYS.ADMIT_CARDS, value: nextCards },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
      { key: AAMS_STORAGE_KEYS.NOTIFICATIONS, value: nextNotifications },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return {
      programId,
      generated: generatedCards.length,
      skippedAlreadyIssued,
      skippedNotConfirmed,
      generatedCards,
    };
  },

  async getMyAdmitCard(applicantId: string): Promise<ApplicantAdmitCardView | null> {
    if (isApiMode()) {
      try {
        const res = await apiRequest<ApplicantAdmitCardView>('/api/applicant/admit-card');
        return {
          ...res,
          photoDataUrl: res.photoDataUrl ?? res.photoUrl ?? undefined,
        };
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return null;
        }
        throw err;
      }
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertApplicantOwnership(applicantId);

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

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.applicantId === applicantId
    );
    if (applications.length === 0) return null;

    const application = applications[0];
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const admitCard = admitCards.find((c) => c.applicationId === application.id);
    if (!admitCard) return null;

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === application.programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const cycle = cycles.find((c) => c.id === application.cycleId);
    if (!cycle) {
      throw new Error('Admission cycle not found.');
    }

    const documents = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
    const photoDoc = documents.find(
      (d) =>
        d.applicationId === application.id &&
        d.docType === 'PHOTO' &&
        d.verificationStatus === 'VERIFIED'
    );

    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const seatPlan = seatPlans.find(
      (s) => s.applicationId === application.id && s.isPublished === true
    );

    let seat: PublishedSeatDetails | null = null;
    if (seatPlan) {
      const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
      const room = rooms.find((r) => r.id === seatPlan.examRoomId);
      const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);
      const center = room
        ? centers.find((c) => c.id === room.centerId)
        : undefined;

      if (room && center) {
        seat = {
          centerName: center.name,
          centerCode: center.code,
          centerAddress: center.address,
          buildingName: room.buildingName,
          roomNumber: room.roomNumber,
          floor: room.floor,
          seatNumber: seatPlan.seatNumber,
        };
      }
    }

    return {
      admitCard,
      application,
      program,
      cycle,
      portalTitle: ADMIT_CARD_PORTAL_TITLE,
      prototypeNote: ADMIT_CARD_PROTOTYPE_NOTE,
      applicantName: user.fullName,
      fatherName:
        application.formSnapshot?.fatherName ||
        applicant.fatherName ||
        applicant.guardianName ||
        '—',
      photoDataUrl: photoDoc?.previewDataUrl,
      instructions: EXAM_INSTRUCTIONS,
      labels: ADMIT_CARD_LABELS,
      seat,
    };
  },

  async listAdmitCards(
    filters: AdminAdmitCardFilters = {}
  ): Promise<AdminAdmitCardListItem[]> {
    if (isApiMode()) {
      const params = new URLSearchParams();
      if (filters.programId) params.set('programId', filters.programId);
      if (filters.search?.trim()) params.set('search', filters.search.trim());
      params.set('limit', '100');
      const qs = params.toString();
      const res = await apiRequest<{ items: AdminAdmitCardListItem[] }>(
        `/api/admin/admit-cards${qs ? `?${qs}` : ''}`
      );
      return res.items;
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();

    const search = (filters.search ?? '').trim().toLowerCase();
    const programFilter = filters.programId ?? 'ALL';

    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);

    const appById = new Map(applications.map((a) => [a.id, a]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const programById = new Map(programs.map((p) => [p.id, p]));
    const seatByAppId = new Map(seatPlans.map((s) => [s.applicationId, s]));

    const items: AdminAdmitCardListItem[] = [];
    for (const card of admitCards) {
      const app = appById.get(card.applicationId);
      if (!app) continue;
      if (programFilter !== 'ALL' && app.programId !== programFilter) continue;

      const applicant = applicantById.get(card.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      const program = programById.get(app.programId);
      const seat = seatByAppId.get(app.id);

      const row: AdminAdmitCardListItem = {
        admitCardId: card.id,
        applicationId: app.id,
        applicationNo: app.applicationNo,
        rollNumber: card.rollNumber,
        applicantId: card.applicantId,
        applicantName: user?.fullName ?? 'Unknown Applicant',
        applicantEmail: user?.email ?? '—',
        programId: app.programId,
        unitCode: program?.unitCode ?? '—',
        programName: program?.name ?? 'Program',
        issuedAt: card.issuedAt,
        examDate: card.examDate,
        examTime: card.examTime,
        seatAssigned: Boolean(seat),
        seatPublished: Boolean(seat?.isPublished),
      };

      if (search) {
        const hit =
          row.rollNumber.toLowerCase().includes(search) ||
          row.applicantName.toLowerCase().includes(search) ||
          row.applicationNo.toLowerCase().includes(search) ||
          row.unitCode.toLowerCase().includes(search);
        if (!hit) continue;
      }

      items.push(row);
    }

    return items.sort((a, b) =>
      a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true })
    );
  },
};
