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
  ExamCenter,
  ExamRoom,
  Notification,
  PublicProgram,
  PublicUser,
  SeatPlan,
} from '../../src/data/types.ts';
import type {
  AdminAdmitCardFilters,
  AdminAdmitCardListItem,
  GenerateAdmitCardsOptions,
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
  motherName?: string;
  quota?: string;
  photoUrl: string | null;
  signatureDataUrl?: string;
  instructions: ReadonlyArray<string>;
  labels: typeof ADMIT_CARD_LABELS;
  seat: PublishedSeatDetails | null;
}

export interface ServerAdminAdmitCardFilters extends AdminAdmitCardFilters {
  page?: number;
  limit?: number;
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

export const serverAdmitCardService = {
  async generateAdmitCards(
    repos: ServerRepositories,
    programId: string,
    adminUserId: string,
    options: GenerateAdmitCardsOptions = {}
  ): Promise<ServerGenerateAdmitCardsResult> {
    const autoAllocateAndPublish = options.autoAllocateAndPublish === true;
    const initialProgram = await repos.programs.getById(programId);
    if (!initialProgram) {
      throw notFound('Selected admission unit was not found.');
    }

    return withTransactionLock(`admitcards:cycle:${initialProgram.cycleId}`, async () => {
      return repos.store.withSnapshotRollback(
        ['admitCards', 'seatPlans', 'applications', 'notifications', 'auditLogs', 'rollCounters'],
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

            if (!autoAllocateAndPublish) {
              const applicant = applicantById.get(app.applicantId);
              if (applicant) {
                const notif: Notification = {
                  id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                  userId: applicant.userId,
                  applicantId: app.applicantId,
                  applicationId: app.id,
                  type: 'admit_card_issued',
                  link: `/applicant/admit-card?applicationId=${encodeURIComponent(app.id)}`,
                  title: 'Admit card is ready',
                  message: `Your Admit Card (Roll ${rollNumber}) for ${program.name} (${app.applicationNo}) is ready to view and print.`,
                  isRead: false,
                  createdAt: now,
                };
                await repos.notifications.insert(notif);
              }
            }
          }

          if (generatedCards.length > 0) {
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
          }

          let seatAssignedCount = 0;
          let seatPublishedCount = 0;
          let unseatedApplicantsCount = 0;
          let neededSeats = 0;
          let availableSeats = 0;
          let seatInsufficient = false;
          let seatMessage: string | undefined;

          if (autoAllocateAndPublish) {
            const [allSeats, rooms, centers, notifications] = await Promise.all([
              repos.seatPlans.list(),
              repos.examRooms.list(),
              repos.examCenters.list(),
              repos.notifications.list(),
            ]);

            const existingProgramSeats = allSeats.filter((s) => s.programId === programId);
            const otherSeats = allSeats.filter((s) => s.programId !== programId);
            const allProgramCards = [...existingCards, ...generatedCards].filter((c) =>
              programAppIds.has(c.applicationId)
            );
            const seatedAppIds = new Set(existingProgramSeats.map((s) => s.applicationId));
            const unseatedCards = allProgramCards.filter(
              (c) => !seatedAppIds.has(c.applicationId)
            );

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

            const freeSlots: Array<{ room: ExamRoom; center?: ExamCenter; seatNumber: number }> =
              [];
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

            let publishedDraftCount = 0;
            for (const seat of existingProgramSeats) {
              if (!seat.isPublished) {
                publishedDraftCount += 1;
                await repos.seatPlans.update(seat.id, {
                  status: 'published',
                  isPublished: true,
                  publishedAt: now,
                });
                const app = appById.get(seat.applicationId);
                if (
                  app &&
                  (app.status === 'CONFIRMED' || app.status === 'ADMIT_CARD_ISSUED')
                ) {
                  await repos.applications.update(app.id, {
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
                    await repos.notifications.insert({
                      id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                      userId: applicant.userId,
                      applicantId: seat.applicantId,
                      applicationId: seat.applicationId,
                      type: 'seat_plan_published',
                      link: `/applicant/admit-card?applicationId=${encodeURIComponent(
                        seat.applicationId
                      )}`,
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

            const newlySeatedAppIds = new Set<string>();
            for (let i = 0; i < assignableCount; i += 1) {
              const card = unseatedCards[i];
              const slot = freeSlots[i];
              const seatRecord: SeatPlan = {
                id: `seat_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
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
              await repos.seatPlans.insert(seatRecord);
              newlySeatedAppIds.add(card.applicationId);

              await repos.applications.update(card.applicationId, {
                status: 'SEAT_ASSIGNED',
                updatedAt: now,
              });

              if (!existingPublishedNotifAppIds.has(card.applicationId)) {
                const applicant = applicantById.get(card.applicantId);
                if (applicant) {
                  existingPublishedNotifAppIds.add(card.applicationId);
                  await repos.notifications.insert({
                    id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                    userId: applicant.userId,
                    applicantId: card.applicantId,
                    applicationId: card.applicationId,
                    type: 'seat_plan_published',
                    link: `/applicant/admit-card?applicationId=${encodeURIComponent(
                      card.applicationId
                    )}`,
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

            for (const card of generatedCards) {
              if (newlySeatedAppIds.has(card.applicationId)) continue;
              const app = appById.get(card.applicationId);
              const applicant = applicantById.get(card.applicantId);
              if (applicant && app) {
                await repos.notifications.insert({
                  id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                  userId: applicant.userId,
                  applicantId: card.applicantId,
                  applicationId: card.applicationId,
                  type: 'admit_card_issued',
                  link: `/applicant/admit-card?applicationId=${encodeURIComponent(
                    card.applicationId
                  )}`,
                  title: 'Admit card is ready',
                  message: `Your Admit Card (Roll ${card.rollNumber}) for ${program.name} (${app.applicationNo}) is ready to view and print. Exam seat assignment is pending room capacity.`,
                  isRead: false,
                  createdAt: now,
                });
              }
            }

            seatAssignedCount = assignableCount;
            seatPublishedCount =
              existingProgramSeats.filter((s) => s.isPublished).length +
              publishedDraftCount +
              assignableCount;

            if (assignableCount > 0 || publishedDraftCount > 0) {
              await repos.auditLogs.insert({
                id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                actorUserId: adminUserId,
                entityType: 'SEAT_PLAN',
                entityId: programId,
                action: 'PUBLISH_SEAT_PLAN',
                reason: `Auto-assigned and published ${assignableCount + publishedDraftCount} random seat(s) for Unit ${program.unitCode}.`,
                beforeSnapshot: JSON.stringify({
                  existingSeats: existingProgramSeats.length,
                }),
                afterSnapshot: JSON.stringify({
                  isPublished: true,
                  newlyAssigned: assignableCount,
                  publishedDrafts: publishedDraftCount,
                  unseatedApplicantsCount,
                }),
                createdAt: now,
              });
            }

            if (seatInsufficient && assignableCount === 0 && publishedDraftCount === 0) {
              seatMessage = `Insufficient seat capacity: ${neededSeats} applicant(s) need seats, but 0 seat(s) are available in active non-conflicting rooms. Admit cards were generated without seats; please add more rooms or capacity.`;
            } else if (seatInsufficient) {
              seatMessage = `Insufficient seat capacity: ${neededSeats} applicant(s) needed seats, but only ${availableSeats} seat(s) were available. Randomly assigned & published ${assignableCount} seat(s); ${unseatedApplicantsCount} applicant(s) remain without a seat.`;
            } else if (assignableCount + publishedDraftCount > 0) {
              seatMessage = `Randomly allocated and published ${assignableCount + publishedDraftCount} exam seat(s) across active rooms.`;
            } else if (allProgramCards.length > 0) {
              seatMessage = `All ${allProgramCards.length} issued admit card(s) already have published seat assignments.`;
            } else {
              seatMessage = 'No confirmed applications pending admit cards or seat assignments.';
            }
          }

          return {
            programId,
            generated: generatedCards.length,
            skippedAlreadyIssued,
            skippedNotConfirmed,
            alreadyIssued: skippedAlreadyIssued,
            notConfirmed: skippedNotConfirmed,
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
    applicantId: string,
    applicationId?: string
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

    const allAdmitCards = await repos.admitCards.find(
      (c) => c.applicantId === applicantId
    );

    const application = applicationId
      ? applications.find((a) => a.id === applicationId)
      : applications.find((a) => allAdmitCards.some((c) => c.applicationId === a.id)) ??
        applications[0];

    if (!application) {
      throw notFound('Admit card has not been issued yet.');
    }

    const admitCard = allAdmitCards.find((c) => c.applicationId === application.id);
    if (!admitCard) {
      throw notFound('Admit card has not been issued yet.');
    }

    const [program, cycle, docs, seatPlans] = await Promise.all([
      repos.programs.getById(application.programId),
      repos.cycles.getById(application.cycleId),
      repos.documents.find((d) => d.applicationId === application.id),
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

    const photoDoc =
      docs.find((d) => d.docType === 'PHOTO' && d.verificationStatus === 'VERIFIED') ??
      docs.find((d) => d.docType === 'PHOTO');
    const signatureDoc =
      docs.find((d) => d.docType === 'SIGNATURE' && d.verificationStatus === 'VERIFIED') ??
      docs.find((d) => d.docType === 'SIGNATURE');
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
      motherName:
        application.formSnapshot?.motherName ||
        applicant.motherName ||
        '—',
      quota: application.formSnapshot?.quota || applicant.quota || 'General',
      photoUrl,
      signatureDataUrl: signatureDoc?.previewDataUrl,
      instructions: EXAM_INSTRUCTIONS,
      labels: ADMIT_CARD_LABELS,
      seat,
    };
  },

  async getMyAdmitCards(
    repos: ServerRepositories,
    applicantId: string
  ): Promise<ServerApplicantAdmitCardView[]> {
    const applications = await repos.applications.find(
      (a) => a.applicantId === applicantId
    );
    if (applications.length === 0) return [];
    const results = await Promise.all(
      applications.map((app) =>
        this.getMyAdmitCard(repos, applicantId, app.id).catch(() => null)
      )
    );
    return results.filter((v): v is ServerApplicantAdmitCardView => v !== null);
  },
};
