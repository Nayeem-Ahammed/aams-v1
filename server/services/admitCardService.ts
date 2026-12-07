import crypto from 'node:crypto';
import {
  ADMIT_CARD_ELIGIBLE_APPLICATION_STATUS,
  ADMIT_CARD_LABELS,
  ADMIT_CARD_PORTAL_TITLE,
  ADMIT_CARD_PROTOTYPE_NOTE,
  EXAM_INSTRUCTIONS,
  formatRollNumber,
  parseRollSequence,
} from '../../src/data/examRules.ts';
import type {
  AdmissionCycle,
  AdmitCard,
  Applicant,
  Application,
  AuditLog,
  Notification,
  PublicProgram,
  PublicUser,
} from '../../src/data/types.ts';
import type {
  AdminAdmitCardFilters,
  AdminAdmitCardListItem,
  GenerateAdmitCardsResult,
  PublishedSeatDetails,
} from '../../src/services/admitCardService.ts';
import { toPublicUser, type ServerRepositories } from '../repositories/index.ts';
import { conflict, notFound } from '../utils/AppError.ts';
import { withTransactionLock } from '../utils/mutex.ts';
import { toPublicProgram } from './programService.ts';

export interface ServerGenerateAdmitCardsResult extends GenerateAdmitCardsResult {
  alreadyIssued: number;
  notConfirmed: number;
}

export interface ServerApplicantAdmitCardView {
  admitCard: AdmitCard;
  application: Application;
  program: PublicProgram;
  cycle: AdmissionCycle;
  applicant: Applicant;
  user: PublicUser;
  portalTitle: string;
  prototypeNote: string;
  applicantName: string;
  fatherName: string;
  photoUrl: string | null;
  instructions: ReadonlyArray<string>;
  labels: typeof ADMIT_CARD_LABELS;
  seat: PublishedSeatDetails | null;
}

export interface ServerAdminAdmitCardFilters extends AdminAdmitCardFilters {
  page?: number;
  limit?: number;
}

export const serverAdmitCardService = {
  async generateAdmitCards(
    repos: ServerRepositories,
    programId: string,
    adminUserId: string
  ): Promise<ServerGenerateAdmitCardsResult> {
    const initialProgram = await repos.programs.getById(programId);
    if (!initialProgram) {
      throw notFound('Selected admission unit was not found.');
    }

    return withTransactionLock(`admitcards:cycle:${initialProgram.cycleId}`, async () => {
      return repos.store.withSnapshotRollback(
        ['admitCards', 'applications', 'notifications', 'auditLogs', 'rollCounters'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const [applications, existingCards, payments, applicants, rollCounters] =
            await Promise.all([
              repos.applications.list(),
              repos.admitCards.list(),
              repos.payments.list(),
              repos.applicants.list(),
              repos.rollCounters.list(),
            ]);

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
              alreadyIssued: skippedAlreadyIssued,
              notConfirmed: skippedNotConfirmed,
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

          const cycleCards = existingCards.filter((c) => c.cycleId === program.cycleId);
          const usedRolls = new Set(cycleCards.map((c) => c.rollNumber));
          let maxCardSeq = 0;
          for (const card of cycleCards) {
            const seq = parseRollSequence(card.rollNumber);
            if (seq !== null && seq > maxCardSeq) {
              maxCardSeq = seq;
            }
          }

          const counterId = `roll_${program.cycleId}`;
          const existingCounter = rollCounters.find((c) => c.id === counterId);
          let nextSeq = Math.max(existingCounter?.lastSeq ?? 0, maxCardSeq);

          const now = new Date().toISOString();
          const generatedCards: AdmitCard[] = [];

          for (const app of eligibleApps) {
            nextSeq += 1;
            let rollNumber = formatRollNumber(program.unitCode, nextSeq);
            while (usedRolls.has(rollNumber)) {
              nextSeq += 1;
              rollNumber = formatRollNumber(program.unitCode, nextSeq);
            }
            usedRolls.add(rollNumber);

            const newCard: AdmitCard = {
              id: `ac_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              applicantId: app.applicantId,
              cycleId: app.cycleId,
              applicationId: app.id,
              rollNumber,
              issuedAt: now,
              examDate: program.examDate,
              examTime: program.examTime,
              ...(app.isDemo ? { isDemo: true } : {}),
            };

            const insertedCard = await repos.admitCards.insert(newCard, {
              uniqueCheck: (currentCards) => {
                if (currentCards.some((c) => c.applicationId === app.id)) {
                  throw conflict(
                    `Admit card already exists for application ${app.applicationNo}.`
                  );
                }
                if (
                  currentCards.some(
                    (c) => c.cycleId === app.cycleId && c.rollNumber === rollNumber
                  )
                ) {
                  throw conflict(
                    `Roll number ${rollNumber} is already assigned in cycle ${app.cycleId}.`
                  );
                }
              },
            });
            generatedCards.push(insertedCard);

            await repos.applications.update(app.id, {
              status: 'ADMIT_CARD_ISSUED',
              updatedAt: now,
            });

            const applicant = applicantById.get(app.applicantId);
            if (applicant) {
              const notif: Notification = {
                id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                userId: applicant.userId,
                title: 'Admit card is ready',
                message: `Your Admit Card (Roll ${rollNumber}) for ${program.name} (${app.applicationNo}) is ready to view and print.`,
                isRead: false,
                createdAt: now,
              };
              await repos.notifications.insert(notif);
            }
          }

          if (existingCounter) {
            await repos.rollCounters.update(counterId, { lastSeq: nextSeq });
          } else {
            await repos.rollCounters.insert({
              id: counterId,
              cycleId: program.cycleId,
              lastSeq: nextSeq,
            });
          }

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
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
          await repos.auditLogs.insert(auditEntry);

          return {
            programId,
            generated: generatedCards.length,
            skippedAlreadyIssued,
            skippedNotConfirmed,
            alreadyIssued: skippedAlreadyIssued,
            notConfirmed: skippedNotConfirmed,
            generatedCards,
          };
        }
      );
    });
  },

  async listAdmitCards(
    repos: ServerRepositories,
    filters: ServerAdminAdmitCardFilters = {}
  ): Promise<{
    items: AdminAdmitCardListItem[];
    cards: AdminAdmitCardListItem[];
    total: number;
    page: number;
    limit: number;
  }> {
    const search = (filters.search ?? '').trim().toLowerCase();
    const programFilter = filters.programId ?? 'ALL';
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 50));

    const [admitCards, applications, applicants, users, programs, seatPlans] =
      await Promise.all([
        repos.admitCards.list(),
        repos.applications.list(),
        repos.applicants.list(),
        repos.users.list(),
        repos.programs.list(),
        repos.seatPlans.list(),
      ]);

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

    items.sort((a, b) =>
      a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true })
    );

    const offset = (page - 1) * limit;
    const paginated = items.slice(offset, offset + limit);

    return {
      items: paginated,
      cards: paginated,
      total: items.length,
      page,
      limit,
    };
  },

  async getMyAdmitCard(
    repos: ServerRepositories,
    applicantId: string
  ): Promise<ServerApplicantAdmitCardView> {
    const applicant = await repos.applicants.getById(applicantId);
    if (!applicant) {
      throw notFound('Applicant record not found.');
    }

    const user = await repos.users.getById(applicant.userId);
    if (!user) {
      throw notFound('Applicant user account not found.');
    }

    const applications = await repos.applications.find(
      (a) => a.applicantId === applicantId
    );
    if (applications.length === 0) {
      throw notFound('Admit card has not been issued yet.');
    }

    const application = applications[0];
    const admitCards = await repos.admitCards.find(
      (c) => c.applicationId === application.id
    );
    const admitCard = admitCards[0];
    if (!admitCard) {
      throw notFound('Admit card has not been issued yet.');
    }

    const [program, cycle, docs, seatPlans] = await Promise.all([
      repos.programs.getById(application.programId),
      repos.cycles.getById(application.cycleId),
      repos.documents.find(
        (d) =>
          d.applicationId === application.id &&
          d.docType === 'PHOTO' &&
          d.verificationStatus === 'VERIFIED'
      ),
      repos.seatPlans.find(
        (s) => s.applicationId === application.id && s.isPublished === true
      ),
    ]);

    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }
    if (!cycle) {
      throw notFound('Admission cycle not found.');
    }

    const photoDoc = docs[0];
    const photoUrl = photoDoc ? `/api/documents/${photoDoc.id}/file` : null;

    let seat: PublishedSeatDetails | null = null;
    const publishedSeat = seatPlans[0];
    if (publishedSeat) {
      const room = await repos.examRooms.getById(publishedSeat.examRoomId);
      const center = room ? await repos.examCenters.getById(room.centerId) : null;
      if (room && center) {
        seat = {
          centerName: center.name,
          centerCode: center.code,
          centerAddress: center.address,
          buildingName: room.buildingName,
          roomNumber: room.roomNumber,
          floor: room.floor,
          seatNumber: publishedSeat.seatNumber,
        };
      }
    }

    return {
      admitCard,
      application,
      program: toPublicProgram(program),
      cycle,
      applicant,
      user: toPublicUser(user),
      portalTitle: ADMIT_CARD_PORTAL_TITLE,
      prototypeNote: ADMIT_CARD_PROTOTYPE_NOTE,
      applicantName: user.fullName,
      fatherName:
        application.formSnapshot?.fatherName ||
        applicant.fatherName ||
        applicant.guardianName ||
        '—',
      photoUrl,
      instructions: EXAM_INSTRUCTIONS,
      labels: ADMIT_CARD_LABELS,
      seat,
    };
  },
};
