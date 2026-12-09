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

export interface GenerateAdmitCardsOptions {
  autoAllocateAndPublish?: boolean;
}

export interface GenerateAdmitCardsResult {
  programId: string;
  generated: number;
  skippedAlreadyIssued: number;
  skippedNotConfirmed: number;
  generatedCards: AdmitCard[];
  seatAssignedCount?: number;
  seatPublishedCount?: number;
  unseatedApplicantsCount?: number;
  neededSeats?: number;
  availableSeats?: number;
  seatInsufficient?: boolean;
  seatMessage?: string;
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
  motherName?: string;
  quota?: string;
  photoDataUrl?: string;
  photoUrl?: string | null;
  signatureDataUrl?: string;
  instructions: ReadonlyArray<string>;
  labels: typeof ADMIT_CARD_LABELS;
  seat: PublishedSeatDetails | null;
  isSeatPublished?: boolean;
  isPaid?: boolean;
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

function isSeatRecordPublished(seat: SeatPlan): boolean {
  if (seat.status === 'draft') return false;
  if (seat.status === 'published') return true;
  return seat.isPublished === true;
}

function normalizeExamSlot(examDate: string, examTime: string): string {
  return `${examDate.trim()}__${examTime.trim().toLowerCase()}`;
}

function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function isApplicationPaid(application: Application, payments: Payment[]): boolean {
  if (payments.some((p) => p.applicationId === application.id && p.status === 'PAID')) {
    return true;
  }
  return ['CONFIRMED', 'ADMIT_CARD_ISSUED', 'SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(
    application.status
  );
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
    adminUserId: string,
    options: GenerateAdmitCardsOptions = {}
  ): Promise<GenerateAdmitCardsResult> {
    const autoAllocateAndPublish = options.autoAllocateAndPublish === true;

    if (isApiMode()) {
      return apiRequest<GenerateAdmitCardsResult>('/api/admin/admit-cards/generate', {
        method: 'POST',
        body: JSON.stringify({
          programId,
          ...(autoAllocateAndPublish ? { autoAllocateAndPublish: true } : {}),
        }),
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
    const appById = new Map(applications.map((a) => [a.id, a]));

    const programApps = applications.filter((a) => a.programId === programId);
    const programAppIds = new Set(programApps.map((a) => a.id));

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

    if (eligibleApps.length === 0 && !autoAllocateAndPublish) {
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

      if (!autoAllocateAndPublish) {
        const applicant = applicantById.get(app.applicantId);
        if (applicant) {
          newNotifications.push({
            id: `notif_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
            userId: applicant.userId,
            applicantId: app.applicantId,
            applicationId: app.id,
            type: 'admit_card_issued',
            link: `/applicant/admit-card?applicationId=${encodeURIComponent(app.id)}`,
            title: 'Admit card is ready',
            message: `Your Admit Card (Roll ${rollNumber}) for ${program.name} (${app.applicationNo}) is ready to view and print.`,
            isRead: false,
            createdAt: now,
          });
        }
      }
    }

    const nextCards = [...existingCards, ...generatedCards];
    const newAuditEntries: AuditLog[] = [];

    if (generatedCards.length > 0) {
      newAuditEntries.push({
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
      });
    }

    let seatAssignedCount = 0;
    let seatPublishedCount = 0;
    let unseatedApplicantsCount = 0;
    let neededSeats = 0;
    let availableSeats = 0;
    let seatInsufficient = false;
    let seatMessage: string | undefined;
    let nextSeatPlans: SeatPlan[] | null = null;

    if (autoAllocateAndPublish) {
      const existingSeatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
      const existingProgramSeats = existingSeatPlans.filter((s) => s.programId === programId);
      const otherSeats = existingSeatPlans.filter((s) => s.programId !== programId);

      const allProgramCards = nextCards.filter((c) => programAppIds.has(c.applicationId));
      const seatedAppIds = new Set(existingProgramSeats.map((s) => s.applicationId));
      const unseatedCards = allProgramCards.filter((c) => !seatedAppIds.has(c.applicationId));

      const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
      const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);
      const centerById = new Map(centers.map((c) => [c.id, c]));
      const roomById = new Map(rooms.map((r) => [r.id, r]));

      const targetSlot = normalizeExamSlot(program.examDate, program.examTime);
      const conflictingRoomIds = new Set(
        otherSeats
          .filter((s) => normalizeExamSlot(s.examDate, s.examTime) === targetSlot)
          .map((s) => s.examRoomId)
      );

      const eligibleRooms = rooms.filter(
        (r) =>
          r.isActive &&
          Boolean(centerById.get(r.centerId)?.isActive) &&
          !conflictingRoomIds.has(r.id)
      );

      const usedRoomSeatKeys = new Set<string>();
      for (const s of existingProgramSeats) {
        usedRoomSeatKeys.add(`${s.examRoomId}__${s.seatNumber}`);
      }
      for (const s of otherSeats) {
        if (normalizeExamSlot(s.examDate, s.examTime) === targetSlot) {
          usedRoomSeatKeys.add(`${s.examRoomId}__${s.seatNumber}`);
        }
      }

      const freeSlots: Array<{ room: ExamRoom; center?: ExamCenter; seatNumber: number }> = [];
      for (const room of eligibleRooms) {
        const center = centerById.get(room.centerId);
        for (let seatNum = 1; seatNum <= room.capacity; seatNum += 1) {
          if (!usedRoomSeatKeys.has(`${room.id}__${seatNum}`)) {
            freeSlots.push({ room, center, seatNumber: seatNum });
          }
        }
      }
      shuffleInPlace(freeSlots);

      neededSeats = unseatedCards.length;
      availableSeats = freeSlots.length;
      const assignableCount = Math.min(neededSeats, availableSeats);
      unseatedApplicantsCount = Math.max(0, neededSeats - assignableCount);
      seatInsufficient = neededSeats > availableSeats;

      const existingPublishedNotifAppIds = new Set(
        notifications
          .filter((n) => n.type === 'seat_plan_published' && n.applicationId)
          .map((n) => n.applicationId as string)
      );

      const newlyCreatedSeats: SeatPlan[] = [];
      const newlySeatedAppIds = new Set<string>();
      const publishedDraftSeats: SeatPlan[] = [];

      for (const seat of existingProgramSeats) {
        if (!isSeatRecordPublished(seat)) {
          const updatedSeat: SeatPlan = {
            ...seat,
            status: 'published',
            isPublished: true,
            publishedAt: now,
          };
          publishedDraftSeats.push(updatedSeat);
          const currentApp = updatedAppMap.get(seat.applicationId) ?? appById.get(seat.applicationId);
          if (
            currentApp &&
            (currentApp.status === 'CONFIRMED' || currentApp.status === 'ADMIT_CARD_ISSUED')
          ) {
            updatedAppMap.set(currentApp.id, {
              ...currentApp,
              status: 'SEAT_ASSIGNED',
              updatedAt: now,
            });
          }
          if (!existingPublishedNotifAppIds.has(seat.applicationId)) {
            const applicant = applicantById.get(seat.applicantId);
            if (applicant) {
              const room = roomById.get(seat.examRoomId);
              const center = room ? centerById.get(room.centerId) : undefined;
              existingPublishedNotifAppIds.add(seat.applicationId);
              newNotifications.push({
                id: `notif_${Date.now()}_draftseat_${publishedDraftSeats.length}_${Math.random()
                  .toString(36)
                  .slice(2, 6)}`,
                userId: applicant.userId,
                applicantId: seat.applicantId,
                applicationId: seat.applicationId,
                type: 'seat_plan_published',
                link: `/applicant/admit-card?applicationId=${encodeURIComponent(seat.applicationId)}`,
                title: 'Your exam seat is published',
                message: `Unit ${program.unitCode} (${program.name}) exam seat is published for ${seat.examDate} at ${seat.examTime}: Seat ${seat.seatNumber} (${
                  center ? `${center.name}, ` : ''
                }${room ? `${room.buildingName} Room ${room.roomNumber}` : 'Assigned Room'}), Roll ${seat.rollNumber}.`,
                isRead: false,
                createdAt: now,
              });
            }
          }
        }
      }

      for (let i = 0; i < assignableCount; i += 1) {
        const card = unseatedCards[i];
        const slot = freeSlots[i];

        const seatRecord: SeatPlan = {
          id: `seat_${Date.now()}_auto_${i}_${Math.random().toString(36).slice(2, 6)}`,
          cycleId: program.cycleId,
          programId: program.id,
          examRoomId: slot.room.id,
          examDate: program.examDate,
          examTime: program.examTime,
          applicantId: card.applicantId,
          applicationId: card.applicationId,
          rollNumber: card.rollNumber,
          seatNumber: slot.seatNumber,
          status: 'published',
          publishedAt: now,
          isPublished: true,
          ...(card.isDemo ? { isDemo: true } : {}),
        };
        newlyCreatedSeats.push(seatRecord);
        newlySeatedAppIds.add(card.applicationId);

        const currentApp = updatedAppMap.get(card.applicationId) ?? appById.get(card.applicationId);
        if (
          currentApp &&
          (currentApp.status === 'CONFIRMED' || currentApp.status === 'ADMIT_CARD_ISSUED')
        ) {
          updatedAppMap.set(currentApp.id, {
            ...currentApp,
            status: 'SEAT_ASSIGNED',
            updatedAt: now,
          });
        }

        if (!existingPublishedNotifAppIds.has(card.applicationId)) {
          const applicant = applicantById.get(card.applicantId);
          if (applicant) {
            existingPublishedNotifAppIds.add(card.applicationId);
            newNotifications.push({
              id: `notif_${Date.now()}_seat_${i}_${Math.random().toString(36).slice(2, 6)}`,
              userId: applicant.userId,
              applicantId: card.applicantId,
              applicationId: card.applicationId,
              type: 'seat_plan_published',
              link: `/applicant/admit-card?applicationId=${encodeURIComponent(card.applicationId)}`,
              title: 'Your exam seat is published',
              message: `Unit ${program.unitCode} (${program.name}) exam seat is published for ${program.examDate} at ${program.examTime}: Seat ${slot.seatNumber} (${
                slot.center ? `${slot.center.name}, ` : ''
              }${slot.room.buildingName} Room ${slot.room.roomNumber}), Roll ${card.rollNumber}.`,
              isRead: false,
              createdAt: now,
            });
          }
        }
      }

      // Any newly generated card that could NOT get a seat due to insufficient capacity still gets an Admit Card notification
      for (let idx = 0; idx < generatedCards.length; idx += 1) {
        const card = generatedCards[idx];
        if (newlySeatedAppIds.has(card.applicationId)) continue;
        const app = updatedAppMap.get(card.applicationId) ?? appById.get(card.applicationId);
        const applicant = applicantById.get(card.applicantId);
        if (applicant && app) {
          newNotifications.push({
            id: `notif_${Date.now()}_ac_${idx}_${Math.random().toString(36).slice(2, 6)}`,
            userId: applicant.userId,
            applicantId: card.applicantId,
            applicationId: card.applicationId,
            type: 'admit_card_issued',
            link: `/applicant/admit-card?applicationId=${encodeURIComponent(card.applicationId)}`,
            title: 'Admit card is ready',
            message: `Your Admit Card (Roll ${card.rollNumber}) for ${program.name} (${app.applicationNo}) is ready to view and print. Exam seat assignment is pending room capacity.`,
            isRead: false,
            createdAt: now,
          });
        }
      }

      const publishedById = new Map(publishedDraftSeats.map((s) => [s.id, s]));
      const updatedExistingProgramSeats = existingProgramSeats.map(
        (s) => publishedById.get(s.id) ?? s
      );
      const finalProgramSeats = [...updatedExistingProgramSeats, ...newlyCreatedSeats];
      nextSeatPlans = [...otherSeats, ...finalProgramSeats];

      seatAssignedCount = newlyCreatedSeats.length;
      seatPublishedCount = finalProgramSeats.filter((s) => isSeatRecordPublished(s)).length;

      if (newlyCreatedSeats.length > 0 || publishedDraftSeats.length > 0) {
        newAuditEntries.push({
          id: `audit_${Date.now()}_seat_${Math.random().toString(36).slice(2, 6)}`,
          actorUserId: adminUser.id,
          entityType: 'SEAT_PLAN',
          entityId: programId,
          action: 'PUBLISH_SEAT_PLAN',
          reason: `Auto-assigned and published ${newlyCreatedSeats.length + publishedDraftSeats.length} random seat(s) for Unit ${program.unitCode}.`,
          beforeSnapshot: JSON.stringify({
            existingSeats: existingProgramSeats.length,
          }),
          afterSnapshot: JSON.stringify({
            status: 'published',
            isPublished: true,
            publishedAt: now,
            newlyAssigned: newlyCreatedSeats.length,
            publishedDrafts: publishedDraftSeats.length,
            unseatedApplicantsCount,
          }),
          createdAt: now,
        });
      }

      if (seatInsufficient && assignableCount === 0 && publishedDraftSeats.length === 0) {
        seatMessage = `Insufficient seat capacity: ${neededSeats} applicant(s) need seats, but 0 seat(s) are available in active non-conflicting rooms. Admit cards were generated without seats; please add more rooms or capacity.`;
      } else if (seatInsufficient) {
        seatMessage = `Insufficient seat capacity: ${neededSeats} applicant(s) needed seats, but only ${availableSeats} seat(s) were available. Randomly assigned & published ${assignableCount} seat(s); ${unseatedApplicantsCount} applicant(s) remain without a seat.`;
      } else if (newlyCreatedSeats.length + publishedDraftSeats.length > 0) {
        seatMessage = `Randomly allocated and published ${newlyCreatedSeats.length + publishedDraftSeats.length} exam seat(s) across active rooms.`;
      } else if (allProgramCards.length > 0) {
        seatMessage = `All ${allProgramCards.length} issued admit card(s) already have published seat assignments.`;
      } else {
        seatMessage = 'No confirmed applications pending admit cards or seat assignments.';
      }
    }

    const nextApplications = applications.map((app) => updatedAppMap.get(app.id) ?? app);
    const nextNotifications = [...newNotifications, ...notifications];

    const writes: Array<{ key: string; value: unknown[] }> = [];
    if (generatedCards.length > 0) {
      writes.push({ key: AAMS_STORAGE_KEYS.ADMIT_CARDS, value: nextCards });
    }
    if (nextSeatPlans !== null) {
      writes.push({ key: AAMS_STORAGE_KEYS.SEAT_PLANS, value: nextSeatPlans });
    }
    if (updatedAppMap.size > 0) {
      writes.push({ key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications });
    }
    if (newNotifications.length > 0) {
      writes.push({ key: AAMS_STORAGE_KEYS.NOTIFICATIONS, value: nextNotifications });
    }
    if (newAuditEntries.length > 0) {
      writes.push({
        key: AAMS_STORAGE_KEYS.AUDIT_LOGS,
        value: [...newAuditEntries, ...auditLogs],
      });
    }

    if (writes.length > 0) {
      commitAdmitCardBatchAtomically(writes);
    }

    if (newNotifications.length > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('aams-notifications-updated'));
    }

    return {
      programId,
      generated: generatedCards.length,
      skippedAlreadyIssued,
      skippedNotConfirmed,
      generatedCards,
      ...(autoAllocateAndPublish
        ? {
            seatAssignedCount,
            seatPublishedCount,
            unseatedApplicantsCount,
            neededSeats,
            availableSeats,
            seatInsufficient,
            seatMessage,
          }
        : {}),
    };
  },

  async getMyAdmitCard(
    applicantId: string,
    applicationId?: string
  ): Promise<ApplicantAdmitCardView | null> {
    if (isApiMode()) {
      try {
        const qs = applicationId ? `?applicationId=${encodeURIComponent(applicationId)}` : '';
        const res = await apiRequest<ApplicantAdmitCardView>(`/api/applicant/admit-card${qs}`);
        return {
          ...res,
          photoDataUrl: res.photoDataUrl ?? res.photoUrl ?? undefined,
          isSeatPublished: Boolean(res.seat),
          isPaid: true,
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

    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);

    const application = applicationId
      ? applications.find((a) => a.id === applicationId) ?? null
      : applications.find(
          (a) =>
            seatPlans.some((s) => s.applicationId === a.id && isSeatRecordPublished(s)) &&
            isApplicationPaid(a, payments)
        ) ??
        applications.find((a) => admitCards.some((c) => c.applicationId === a.id)) ??
        applications[0];

    if (!application) return null;

    const seatPlan = seatPlans.find(
      (s) => s.applicationId === application.id && isSeatRecordPublished(s)
    );
    const isPaid = isApplicationPaid(application, payments);

    const existingCard = admitCards.find((c) => c.applicationId === application.id);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === application.programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const admitCard: AdmitCard | undefined =
      existingCard ??
      (seatPlan && isPaid
        ? {
            id: `ac_seat_${seatPlan.id}`,
            applicantId: application.applicantId,
            cycleId: application.cycleId,
            applicationId: application.id,
            rollNumber: seatPlan.rollNumber,
            issuedAt: seatPlan.publishedAt ?? application.updatedAt,
            examDate: seatPlan.examDate || program.examDate,
            examTime: seatPlan.examTime || program.examTime,
          }
        : undefined);

    if (!admitCard) return null;

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const cycle = cycles.find((c) => c.id === application.cycleId);
    if (!cycle) {
      throw new Error('Admission cycle not found.');
    }

    const documents = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
    const photoDoc =
      documents.find(
        (d) =>
          d.applicationId === application.id &&
          d.docType === 'PHOTO' &&
          d.verificationStatus === 'VERIFIED'
      ) ??
      documents.find((d) => d.applicationId === application.id && d.docType === 'PHOTO');
    const signatureDoc =
      documents.find(
        (d) =>
          d.applicationId === application.id &&
          d.docType === 'SIGNATURE' &&
          d.verificationStatus === 'VERIFIED'
      ) ??
      documents.find((d) => d.applicationId === application.id && d.docType === 'SIGNATURE');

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
      motherName:
        application.formSnapshot?.motherName ||
        applicant.motherName ||
        '—',
      quota: application.formSnapshot?.quota || applicant.quota || 'General',
      photoDataUrl: photoDoc?.previewDataUrl || applicant.profilePhotoDataUrl,
      signatureDataUrl: signatureDoc?.previewDataUrl,
      instructions: EXAM_INSTRUCTIONS,
      labels: ADMIT_CARD_LABELS,
      seat,
      isSeatPublished: Boolean(seatPlan),
      isPaid,
    };
  },

  async getMyAdmitCards(applicantId: string): Promise<ApplicantAdmitCardView[]> {
    if (isApiMode()) {
      const single = await this.getMyAdmitCard(applicantId).catch(() => null);
      return single ? [single] : [];
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertApplicantOwnership(applicantId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.applicantId === applicantId
    );
    const views = await Promise.all(
      applications.map((app) => this.getMyAdmitCard(applicantId, app.id).catch(() => null))
    );
    return views.filter((v): v is ApplicantAdmitCardView => v !== null);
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
        seatPublished: Boolean(seat && isSeatRecordPublished(seat)),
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
