import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatRollNumber,
  MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH,
} from '../src/data/examRules.ts';
import type {
  Applicant,
  Application,
  Payment,
  PublicUser,
  User,
} from '../src/data/types.ts';
import { createApp } from '../server/app.ts';
import { loadEnv, type AppEnv } from '../server/config/env.ts';
import { seedDatabase } from '../server/config/seedDatabase.ts';
import {
  createRepositories,
  type ServerRepositories,
  type StoredDocument,
} from '../server/repositories/index.ts';
import { JsonStore } from '../server/repositories/jsonStore.ts';
import { serverAdmitCardService } from '../server/services/admitCardService.ts';

async function getCsrfAgent(app: ReturnType<typeof createApp>) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/csrf');
  return { agent, csrfToken: res.body.csrfToken as string };
}

async function registerApplicant(
  app: ReturnType<typeof createApp>,
  email: string,
  fullName = 'Exam Applicant'
) {
  const { agent, csrfToken } = await getCsrfAgent(app);
  const res = await agent
    .post('/api/auth/register')
    .set('X-CSRF-Token', csrfToken)
    .send({
      fullName,
      email,
      phone: '01712345678',
      password: 'Password123',
    });
  expect(res.status).toBe(201);
  return {
    agent,
    csrfToken,
    user: res.body.user as PublicUser,
    applicant: res.body.applicant as Applicant,
  };
}

async function loginAdmin(app: ReturnType<typeof createApp>, testEnv: AppEnv) {
  const { agent, csrfToken } = await getCsrfAgent(app);
  const res = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfToken)
    .send({
      email: testEnv.ADMIN_SEED_EMAIL,
      password: testEnv.ADMIN_SEED_PASSWORD,
      expectedRole: 'ADMIN',
    });
  expect(res.status).toBe(200);
  return { agent, csrfToken, user: res.body.user as PublicUser };
}

async function seedApplicationWithPayment(
  repos: ServerRepositories,
  applicantId: string,
  overrides: Partial<Application> = {},
  paidAt = '2026-12-05T10:00:00.000Z'
): Promise<Application> {
  const appId = overrides.id ?? `app_${Math.random().toString(36).slice(2, 10)}`;
  const appRecord: Application = {
    id: appId,
    applicantId,
    cycleId: overrides.cycleId ?? 'cyc_2026_2027',
    programId: overrides.programId ?? 'prog_unit_a',
    applicationNo:
      overrides.applicationNo ?? `AAMS-2026-${Math.floor(100000 + Math.random() * 899999)}`,
    status: overrides.status ?? 'CONFIRMED',
    eligibilityStatus: 'ELIGIBLE',
    submittedAt: '2026-12-05T09:00:00.000Z',
    updatedAt: paidAt,
    ...overrides,
  };
  await repos.applications.insert(appRecord);

  if (appRecord.status === 'CONFIRMED') {
    const payRecord: Payment = {
      id: `pay_${Math.random().toString(36).slice(2, 10)}`,
      applicationId: appRecord.id,
      applicantId,
      invoiceNo: `INV-2026-${Math.floor(10000 + Math.random() * 89999)}`,
      amount: 1100,
      method: 'bKash (Simulated)',
      transactionId: `TXN-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
      status: 'PAID',
      paidAt,
      createdAt: paidAt,
      updatedAt: paidAt,
    };
    await repos.payments.insert(payRecord);
  }

  return appRecord;
}

describe('Step B7: Exam Centers/Rooms, Admit Cards, Seat Allocation & Publish Flow', () => {
  let tmpDir: string;
  let testEnv: AppEnv;
  let repos: ServerRepositories;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-b7-'));
    testEnv = loadEnv({
      NODE_ENV: 'test',
      PORT: '3000',
      JWT_SECRET: 'b7-test-secret-key-at-least-32-chars-long',
      DATA_DIR: path.join(tmpDir, 'data'),
      UPLOAD_DIR: path.join(tmpDir, 'uploads'),
      ADMIN_SEED_EMAIL: 'admin.b7@aams.test',
      ADMIN_SEED_PASSWORD: 'AdminPassword123!',
    });
    repos = createRepositories(new JsonStore(testEnv.DATA_DIR));
    await seedDatabase(repos, testEnv);
    app = createApp({ env: testEnv, repos });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('supports exam centers and rooms CRUD, validation, duplicate checks, capacity guards, and delete rules', async () => {
    const admin = await loginAdmin(app, testEnv);

    // Seeded centers & rooms exist
    const listCenters = await admin.agent.get('/api/admin/exam-centers');
    expect(listCenters.status).toBe(200);
    expect(listCenters.body.centers.length).toBeGreaterThanOrEqual(2);

    // Invalid center -> 400 VALIDATION_ERROR
    const badCenter = await admin.agent
      .post('/api/admin/exam-centers')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ code: 'X', name: 'AB', address: '123' });
    expect(badCenter.status).toBe(400);
    expect(badCenter.body.error.code).toBe('VALIDATION_ERROR');
    expect(badCenter.body.error.fieldErrors.code).toBeDefined();

    // Create center -> 201
    const createdCenter = await admin.agent
      .post('/api/admin/exam-centers')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        code: 'cen-09',
        name: 'Engineering Annex',
        address: 'South Campus Academic Zone',
      });
    expect(createdCenter.status).toBe(201);
    expect(createdCenter.body.center.code).toBe('CEN-09');
    const centerId = createdCenter.body.center.id as string;

    // Duplicate code -> 409
    const dupCenter = await admin.agent
      .post('/api/admin/exam-centers')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        code: 'CEN-09',
        name: 'Duplicate Center',
        address: 'South Campus Road',
      });
    expect(dupCenter.status).toBe(409);

    // Update center
    const updatedCenter = await admin.agent
      .put(`/api/admin/exam-centers/${centerId}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        code: 'CEN-09',
        name: 'Engineering Annex Building',
        address: 'South Campus Academic Zone II',
      });
    expect(updatedCenter.status).toBe(200);
    expect(updatedCenter.body.center.name).toBe('Engineering Annex Building');

    // Invalid room capacity (0, -2, 3.5) -> 400
    for (const badCap of [0, -2, 3.5]) {
      const badRoom = await admin.agent
        .post('/api/admin/exam-rooms')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({
          centerId,
          buildingName: 'Block A',
          roomNumber: '201',
          floor: '2nd Floor',
          capacity: badCap,
        });
      expect(badRoom.status).toBe(400);
      expect(badRoom.body.error.code).toBe('VALIDATION_ERROR');
    }

    // Create room -> 201
    const createdRoom = await admin.agent
      .post('/api/admin/exam-rooms')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        centerId,
        buildingName: 'Block A',
        roomNumber: '201',
        floor: '2nd Floor',
        capacity: 15,
      });
    expect(createdRoom.status).toBe(201);
    const roomId = createdRoom.body.room.id as string;

    // Duplicate (centerId, buildingName, roomNumber) -> 409
    const dupRoom = await admin.agent
      .post('/api/admin/exam-rooms')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        centerId,
        buildingName: 'block a',
        roomNumber: '201',
        floor: '2nd Floor',
        capacity: 20,
      });
    expect(dupRoom.status).toBe(409);

    // Filter rooms by centerId
    const filteredRooms = await admin.agent.get(`/api/admin/exam-rooms?centerId=${centerId}`);
    expect(filteredRooms.status).toBe(200);
    expect(filteredRooms.body.rooms).toHaveLength(1);

    // Delete unused room -> 204
    const delUnused = await admin.agent
      .delete(`/api/admin/exam-rooms/${roomId}`)
      .set('X-CSRF-Token', admin.csrfToken);
    expect(delUnused.status).toBe(204);
  });

  it('generates admit cards only for CONFIRMED apps in deterministic paidAt/applicationNo order, stays idempotent, rolls back atomically on failure, and returns photoUrl without unpublished seats', async () => {
    const a1 = await registerApplicant(app, 'first@example.com', 'First Paid');
    const a2 = await registerApplicant(app, 'second@example.com', 'Second Paid');
    const a3 = await registerApplicant(app, 'unpaid@example.com', 'Unpaid User');
    const admin = await loginAdmin(app, testEnv);

    // a2 paid earlier than a1 -> a2 gets A00001, a1 gets A00002
    const app1 = await seedApplicationWithPayment(
      repos,
      a1.applicant.id,
      { applicationNo: 'AAMS-2026-000010', programId: 'prog_unit_a', status: 'CONFIRMED' },
      '2026-12-05T12:00:00.000Z'
    );
    const app2 = await seedApplicationWithPayment(
      repos,
      a2.applicant.id,
      { applicationNo: 'AAMS-2026-000020', programId: 'prog_unit_a', status: 'CONFIRMED' },
      '2026-12-05T11:00:00.000Z'
    );
    const app3 = await seedApplicationWithPayment(
      repos,
      a3.applicant.id,
      { applicationNo: 'AAMS-2026-000030', programId: 'prog_unit_a', status: 'DOCUMENTS_VERIFIED' }
    );

    // Seed verified PHOTO document for a2 (with storageKey that must NEVER leak)
    const photoDoc: StoredDocument = {
      id: 'doc_photo_a2',
      applicationId: app2.id,
      applicantId: a2.applicant.id,
      docType: 'PHOTO',
      fileName: 'photo.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 12000,
      verificationStatus: 'VERIFIED',
      verificationNote: 'Verified',
      uploadedAt: '2026-12-05T09:30:00.000Z',
      storageKey: 'secret/internal/path/photo.jpg',
    };
    await repos.documents.insert(photoDoc);

    // Before generation: applicant admit card -> 404; seat-plan -> LOCKED
    expect((await a2.agent.get('/api/applicant/admit-card')).status).toBe(404);
    const beforeSeat = await a2.agent.get('/api/applicant/seat-plan');
    expect(beforeSeat.status).toBe(200);
    expect(beforeSeat.body.state).toBe('LOCKED');
    expect(beforeSeat.body.seatPlan).toBeNull();

    // Atomic rollback test: fail on 2nd notification insert
    const origInsert = repos.notifications.insert.bind(repos.notifications);
    let notifCount = 0;
    const spy = vi.spyOn(repos.notifications, 'insert').mockImplementation(async (item, opts) => {
      notifCount += 1;
      if (notifCount === 2) {
        throw new Error('Simulated disk write failure mid-batch');
      }
      return origInsert(item, opts);
    });

    await expect(
      serverAdmitCardService.generateAdmitCards(repos, 'prog_unit_a', admin.user.id)
    ).rejects.toThrow('Simulated disk write failure mid-batch');
    spy.mockRestore();

    // Verify full rollback: 0 admit cards, apps still CONFIRMED, rollCounters clean
    expect(await repos.admitCards.list()).toHaveLength(0);
    expect((await repos.applications.getById(app1.id))?.status).toBe('CONFIRMED');
    expect((await repos.applications.getById(app2.id))?.status).toBe('CONFIRMED');
    expect(await repos.rollCounters.list()).toHaveLength(0);

    // Real generation via HTTP endpoint
    const genRes = await admin.agent
      .post('/api/admin/admit-cards/generate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ programId: 'prog_unit_a' });
    expect(genRes.status).toBe(200);
    expect(genRes.body.generated).toBe(2);
    expect(genRes.body.skippedAlreadyIssued).toBe(0);
    expect(genRes.body.skippedNotConfirmed).toBe(1);

    const expectedRoll1 = formatRollNumber('A', 1);
    const expectedRoll2 = formatRollNumber('A', 2);
    expect(genRes.body.generatedCards[0].applicationId).toBe(app2.id);
    expect(genRes.body.generatedCards[0].rollNumber).toBe(expectedRoll1);
    expect(genRes.body.generatedCards[1].applicationId).toBe(app1.id);
    expect(genRes.body.generatedCards[1].rollNumber).toBe(expectedRoll2);

    // Unpaid app3 stays untouched
    expect((await repos.applications.getById(app3.id))?.status).toBe('DOCUMENTS_VERIFIED');

    // Idempotent second run -> generated: 0, skippedAlreadyIssued: 2
    const secondGen = await admin.agent
      .post('/api/admin/admit-cards/generate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ programId: 'prog_unit_a' });
    expect(secondGen.status).toBe(200);
    expect(secondGen.body.generated).toBe(0);
    expect(secondGen.body.skippedAlreadyIssued).toBe(2);

    // Admin list with pagination cap
    const listRes = await admin.agent.get('/api/admin/admit-cards?programId=prog_unit_a&limit=500');
    expect(listRes.status).toBe(200);
    expect(listRes.body.limit).toBe(100);
    expect(listRes.body.items).toHaveLength(2);
    expect(JSON.stringify(listRes.body)).not.toContain('passwordHash');

    // Applicant views own admit card -> has photoUrl, no storageKey/passwordHash, seat: null
    const myCardRes = await a2.agent.get('/api/applicant/admit-card');
    expect(myCardRes.status).toBe(200);
    expect(myCardRes.body.admitCard.rollNumber).toBe(expectedRoll1);
    expect(myCardRes.body.photoUrl).toBe('/api/documents/doc_photo_a2/file');
    expect(myCardRes.body.seat).toBeNull();
    const rawCardJson = JSON.stringify(myCardRes.body);
    expect(rawCardJson).not.toContain('passwordHash');
    expect(rawCardJson).not.toContain('storageKey');
    expect(rawCardJson).not.toContain('resultConfig');

    // Applicant seat-plan while unpublished -> NOT_PUBLISHED, seatPlan: null
    const unpubSeat = await a2.agent.get('/api/applicant/seat-plan');
    expect(unpubSeat.status).toBe(200);
    expect(unpubSeat.body.state).toBe('NOT_PUBLISHED');
    expect(unpubSeat.body.seatPlan).toBeNull();
    expect(unpubSeat.body.seat).toBeNull();
  });

  it('enforces seat allocation validation, parallel slot-conflict prevention, capacity/delete/deactivate locks, publish/unpublish lifecycle, and CSV formula neutralization', async () => {
    const evilUser = await registerApplicant(app, 'formula@example.com', '=HYPERLINK("http://evil")');
    const normalUser = await registerApplicant(app, 'normal@example.com', 'Nadia Sultana');
    const unitBUser = await registerApplicant(app, 'unitb@example.com', 'Unit B Applicant');
    const admin = await loginAdmin(app, testEnv);

    await seedApplicationWithPayment(
      repos,
      evilUser.applicant.id,
      { programId: 'prog_unit_a', applicationNo: 'AAMS-2026-000101', status: 'CONFIRMED' },
      '2026-12-05T10:00:00.000Z'
    );
    await seedApplicationWithPayment(
      repos,
      normalUser.applicant.id,
      { programId: 'prog_unit_a', applicationNo: 'AAMS-2026-000102', status: 'CONFIRMED' },
      '2026-12-05T10:05:00.000Z'
    );
    await seedApplicationWithPayment(
      repos,
      unitBUser.applicant.id,
      { programId: 'prog_unit_b', applicationNo: 'AAMS-2026-000201', status: 'CONFIRMED' },
      '2026-12-05T10:10:00.000Z'
    );

    // Put prog_unit_b in the EXACT same examDate & examTime slot as prog_unit_a to test slot conflict
    const progA = (await repos.programs.getById('prog_unit_a'))!;
    await repos.programs.update('prog_unit_b', {
      examDate: progA.examDate,
      examTime: progA.examTime,
    });

    await admin.agent
      .post('/api/admin/admit-cards/generate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ programId: 'prog_unit_a' });
    await admin.agent
      .post('/api/admin/admit-cards/generate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ programId: 'prog_unit_b' });

    // Create tiny 1-seat room (insufficient for 2 applicants in Unit A) and 2-seat room
    const centerRes = await admin.agent
      .post('/api/admin/exam-centers')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ code: 'CEN-T1', name: 'Test Center 1', address: 'Main Campus Road' });
    const centerId = centerRes.body.center.id as string;

    const tinyRoomRes = await admin.agent
      .post('/api/admin/exam-rooms')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        centerId,
        buildingName: 'Test Hall',
        roomNumber: '1',
        floor: 'Ground',
        capacity: 1,
      });
    const tinyRoomId = tinyRoomRes.body.room.id as string;

    const room2Res = await admin.agent
      .post('/api/admin/exam-rooms')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        centerId,
        buildingName: 'Test Hall',
        roomNumber: '2',
        floor: 'Ground',
        capacity: 2,
      });
    const room2Id = room2Res.body.room.id as string;

    // Preview insufficient capacity
    const previewSmall = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_a/preview')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ roomIds: [tinyRoomId] });
    expect(previewSmall.status).toBe(200);
    expect(previewSmall.body.canAllocate).toBe(false);
    expect(previewSmall.body.neededSeats).toBe(2);
    expect(previewSmall.body.availableSeats).toBe(1);

    // Allocate with insufficient capacity -> 400 and saves nothing
    const allocFail = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_a/allocate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ roomIds: [tinyRoomId] });
    expect(allocFail.status).toBe(400);
    expect(await repos.seatPlans.list()).toHaveLength(0);

    // Inactive room cannot be allocated -> 409
    await admin.agent
      .patch(`/api/admin/exam-rooms/${room2Id}/status`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ isActive: false });
    const allocInactive = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_a/allocate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ roomIds: [room2Id] });
    expect(allocInactive.status).toBe(409);

    // Reactivate room2
    await admin.agent
      .patch(`/api/admin/exam-rooms/${room2Id}/status`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ isActive: true });

    // Parallel allocation of Unit A and Unit B into the SAME room2Id & SAME slot:
    // exactly one succeeds (200) and the other gets 409 CONFLICT
    const [resA, resB] = await Promise.all([
      admin.agent
        .post('/api/admin/seat-plans/prog_unit_a/allocate')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({ roomIds: [room2Id] }),
      admin.agent
        .post('/api/admin/seat-plans/prog_unit_b/allocate')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({ roomIds: [room2Id] }),
    ]);
    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);

    // Ensure Unit A holds room2Id (if Unit B won the race, re-allocate Unit B to tinyRoomId and Unit A to room2Id)
    if (resB.status === 200) {
      await admin.agent
        .post('/api/admin/seat-plans/prog_unit_b/allocate')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({ roomIds: [tinyRoomId] });
      const allocA = await admin.agent
        .post('/api/admin/seat-plans/prog_unit_a/allocate')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({ roomIds: [room2Id] });
      expect(allocA.status).toBe(200);
    }

    // Room usage reflects Unit A's 2 seats
    const usageRes = await admin.agent.get(`/api/admin/exam-rooms/${room2Id}/usage`);
    expect(usageRes.status).toBe(200);
    expect(usageRes.body.usage[0].usedSeats).toBe(2);

    // Cannot lower room2 capacity below 2 -> 409
    const lowerCap = await admin.agent
      .put(`/api/admin/exam-rooms/${room2Id}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        buildingName: 'Test Hall',
        roomNumber: '2',
        floor: 'Ground',
        capacity: 1,
      });
    expect(lowerCap.status).toBe(409);

    // Cannot delete room2 while it has seat assignments -> 409
    const delAssigned = await admin.agent
      .delete(`/api/admin/exam-rooms/${room2Id}`)
      .set('X-CSRF-Token', admin.csrfToken);
    expect(delAssigned.status).toBe(409);

    // Clear any unpublished Unit B seats if Unit B held tinyRoomId during race
    const bSeats = (await repos.seatPlans.list()).filter((s) => s.programId === 'prog_unit_b');
    for (const bSeat of bSeats) {
      await repos.seatPlans.remove(bSeat.id);
    }

    // Re-allocate unpublished Unit A across [tinyRoomId, room2Id] -> AuditLog REALLOCATE_SEAT_PLAN
    const reallocRes = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_a/allocate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ roomIds: [tinyRoomId, room2Id] });
    expect(reallocRes.status).toBe(200);
    expect(reallocRes.body.replacedPrevious).toBe(true);

    // Publish Unit A
    const pubRes = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_a/publish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.publishedCount).toBe(2);

    // Published plan blocks re-allocation (409) & center deactivation (409)
    expect(
      (
        await admin.agent
          .post('/api/admin/seat-plans/prog_unit_a/allocate')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ roomIds: [room2Id] })
      ).status
    ).toBe(409);
    expect(
      (
        await admin.agent
          .patch(`/api/admin/exam-centers/${centerId}/status`)
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ isActive: false })
      ).status
    ).toBe(409);

    // Applicant now sees published seat in BOTH admit-card and seat-plan
    const cardAfterPub = await evilUser.agent.get('/api/applicant/admit-card');
    expect(cardAfterPub.status).toBe(200);
    expect(cardAfterPub.body.seat).not.toBeNull();
    expect(cardAfterPub.body.seat.seatNumber).toBe(1);

    const seatAfterPub = await evilUser.agent.get('/api/applicant/seat-plan');
    expect(seatAfterPub.status).toBe(200);
    expect(seatAfterPub.body.state).toBe('PUBLISHED');
    expect(seatAfterPub.body.seatPlan.isPublished).toBe(true);
    expect(seatAfterPub.body.seat.centerCode).toBe('CEN-T1');

    // CSV export includes formula neutralization
    const csvRes = await admin.agent.get('/api/admin/seat-plans/prog_unit_a/roster.csv');
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('\'=HYPERLINK(""http://evil"")');

    // Unpublish requires valid reason >= MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH
    const badUnpub = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_a/unpublish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'short' });
    expect(badUnpub.status).toBe(400);
    expect(badUnpub.body.error.code).toBe('VALIDATION_ERROR');

    const validReason = 'A'.repeat(MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH + 2);
    const unpubRes = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_a/unpublish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: validReason });
    expect(unpubRes.status).toBe(200);
    expect(unpubRes.body.unpublishedCount).toBe(2);

    // Seat is hidden from applicant again and status reverted to ADMIT_CARD_ISSUED
    const cardAfterUnpub = await evilUser.agent.get('/api/applicant/admit-card');
    expect(cardAfterUnpub.body.seat).toBeNull();
    expect(cardAfterUnpub.body.application.status).toBe('ADMIT_CARD_ISSUED');

    const seatAfterUnpub = await evilUser.agent.get('/api/applicant/seat-plan');
    expect(seatAfterUnpub.body.state).toBe('NOT_PUBLISHED');
    expect(seatAfterUnpub.body.seatPlan).toBeNull();
  });

  it('batch generates admit cards and allocates/publishes seats for 300 confirmed applicants cleanly', async () => {
    const admin = await loginAdmin(app, testEnv);

    // Seed 300 confirmed applicants directly in repo for fast setup
    const now = '2026-12-05T10:00:00.000Z';
    const bulkUsers: User[] = [];
    const bulkApplicants: Applicant[] = [];
    const bulkApps: Application[] = [];
    const bulkPayments: Payment[] = [];

    for (let i = 1; i <= 300; i += 1) {
      const uid = `usr_bulk_${i}`;
      const aid = `app_prof_bulk_${i}`;
      const appId = `appl_bulk_${i}`;
      bulkUsers.push({
        id: uid,
        email: `bulk.${i}@example.com`,
        passwordHash: 'not-used-in-test',
        role: 'APPLICANT',
        fullName: `Bulk Applicant ${i}`,
        phone: '01700000000',
        isActive: true,
        createdAt: now,
      });
      bulkApplicants.push({
        id: aid,
        userId: uid,
        dateOfBirth: '2005-01-01',
        gender: 'Female',
        guardianName: 'Guardian',
        address: 'Cumilla',
        quota: 'General',
      });
      bulkApps.push({
        id: appId,
        applicantId: aid,
        cycleId: 'cyc_2026_2027',
        programId: 'prog_unit_a',
        applicationNo: `AAMS-2026-${String(i).padStart(6, '0')}`,
        status: 'CONFIRMED',
        eligibilityStatus: 'ELIGIBLE',
        submittedAt: now,
        updatedAt: now,
      });
      bulkPayments.push({
        id: `pay_bulk_${i}`,
        applicationId: appId,
        applicantId: aid,
        invoiceNo: `INV-2026-${String(i).padStart(5, '0')}`,
        amount: 1100,
        method: 'bKash (Simulated)',
        transactionId: `TXN-BULK-${i}`,
        status: 'PAID',
        paidAt: `2026-12-05T10:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
      });
    }

    await fs.writeFile(
      path.join(testEnv.DATA_DIR, 'users.json'),
      JSON.stringify([...(await repos.users.list()), ...bulkUsers])
    );
    await fs.writeFile(
      path.join(testEnv.DATA_DIR, 'applicants.json'),
      JSON.stringify([...(await repos.applicants.list()), ...bulkApplicants])
    );
    await fs.writeFile(
      path.join(testEnv.DATA_DIR, 'applications.json'),
      JSON.stringify([...(await repos.applications.list()), ...bulkApps])
    );
    await fs.writeFile(
      path.join(testEnv.DATA_DIR, 'payments.json'),
      JSON.stringify([...(await repos.payments.list()), ...bulkPayments])
    );

    const genRes = await admin.agent
      .post('/api/admin/admit-cards/generate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ programId: 'prog_unit_a' });
    expect(genRes.status).toBe(200);
    expect(genRes.body.generated).toBe(300);

    const [centersRes, roomsRes] = await Promise.all([
      admin.agent.get('/api/admin/exam-centers'),
      admin.agent.get('/api/admin/exam-rooms'),
    ]);
    const firstCenterId = (centersRes.body.centers as Array<{ id: string }>)[0].id;
    const seededRooms = roomsRes.body.rooms as Array<{ id: string; capacity: number }>;
    // Add one 100-seat hall so total capacity exceeds 300
    const extraRoom = await admin.agent
      .post('/api/admin/exam-rooms')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        centerId: firstCenterId,
        buildingName: 'Auditorium',
        roomNumber: 'AUD-1',
        floor: 'Ground Floor',
        capacity: 100,
      });
    expect(extraRoom.status).toBe(201);

    const allRoomIds = [...seededRooms.map((r) => r.id), extraRoom.body.room.id as string];

    const allocRes = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_a/allocate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ roomIds: allRoomIds });
    expect(allocRes.status).toBe(200);
    expect(allocRes.body.allocatedCount).toBe(300);

    const pubRes = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_a/publish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.publishedCount).toBe(300);

    // Roster pagination cap <= 100
    const rosterPage = await admin.agent.get(
      '/api/admin/seat-plans/prog_unit_a/roster?page=1&limit=500'
    );
    expect(rosterPage.status).toBe(200);
    expect(rosterPage.body.total).toBe(300);
    expect(rosterPage.body.limit).toBe(100);
    expect(rosterPage.body.rows).toHaveLength(100);
  });

  it('enforces unauth (401), RBAC (403), CSRF (403), and admin write rate limit (60/min -> 429)', async () => {
    const applicant = await registerApplicant(app, 'rbac.b7@example.com');
    const admin = await loginAdmin(app, testEnv);

    // Unauthenticated -> 401
    expect((await request(app).get('/api/admin/exam-centers')).status).toBe(401);
    expect((await request(app).get('/api/applicant/admit-card')).status).toBe(401);
    expect((await request(app).get('/api/applicant/seat-plan')).status).toBe(401);

    // Applicant hitting admin endpoints -> 403
    expect((await applicant.agent.get('/api/admin/exam-centers')).status).toBe(403);
    expect(
      (
        await applicant.agent
          .post('/api/admin/admit-cards/generate')
          .set('X-CSRF-Token', applicant.csrfToken)
          .send({ programId: 'prog_unit_a' })
      ).status
    ).toBe(403);

    // Admin hitting applicant endpoints -> 403
    expect((await admin.agent.get('/api/applicant/admit-card')).status).toBe(403);
    expect((await admin.agent.get('/api/applicant/seat-plan')).status).toBe(403);

    // Missing CSRF -> 403
    expect((await admin.agent.post('/api/admin/admit-cards/generate').send({ programId: 'prog_unit_a' })).status).toBe(403);

    // Admin write rate limit: 60 write requests/min -> 61st returns 429
    for (let i = 0; i < 60; i += 1) {
      const r = await admin.agent
        .post('/api/admin/admit-cards/generate')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({ programId: 'prog_unit_a' });
      expect(r.status).toBe(200);
    }
    const overLimit = await admin.agent
      .post('/api/admin/admit-cards/generate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ programId: 'prog_unit_a' });
    expect(overLimit.status).toBe(429);
    expect(overLimit.body.error.code).toBe('RATE_LIMITED');
  });
});
