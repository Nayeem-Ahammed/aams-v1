import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AcademicDatasetInput } from '../src/data/types.ts';
import { createApp } from '../server/app.ts';
import { loadEnv, type AppEnv } from '../server/config/env.ts';
import { createRepositories, type ServerRepositories } from '../server/repositories/index.ts';
import { JsonStore } from '../server/repositories/jsonStore.ts';
import { seedDatabase } from '../server/config/seedDatabase.ts';

function makePngBuffer(width: number, height: number, extraByte = 0x41): Buffer {
  const ihdr = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(ihdr, 0);
  ihdr.writeUInt32BE(13, 8);
  ihdr.write('IHDR', 12, 'ascii');
  ihdr.writeUInt32BE(width, 16);
  ihdr.writeUInt32BE(height, 20);
  ihdr[24] = 8;
  ihdr[25] = 2;
  ihdr.fill(extraByte, 33);
  return ihdr;
}

async function getCsrfAgent(app: ReturnType<typeof createApp>) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/csrf');
  return { agent, csrfToken: res.body.csrfToken as string };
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
  return { agent, csrfToken };
}

async function importAcademicRecords(
  agent: request.Agent,
  csrfToken: string,
  records: AcademicDatasetInput[]
) {
  const validateRes = await agent
    .post('/api/admin/academic-data/validate')
    .set('X-CSRF-Token', csrfToken)
    .attach('file', Buffer.from(JSON.stringify(records), 'utf8'), {
      filename: 'records.json',
      contentType: 'application/json',
    });
  expect(validateRes.status).toBe(200);
  const confirmRes = await agent
    .post('/api/admin/academic-data/confirm')
    .set('X-CSRF-Token', csrfToken)
    .send({ previewToken: validateRes.body.previewToken as string });
  expect(confirmRes.status).toBe(201);
}

async function registerApplicant(
  app: ReturnType<typeof createApp>,
  email: string,
  fullName = 'Multi Unit Applicant'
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
    user: res.body.user as { id: string },
    applicant: res.body.applicant as { id: string },
  };
}

const VALID_FORM_DATA = {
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

describe('Multi-unit end-to-end API workflow & state isolation', () => {
  let tempDir: string;
  let uploadDir: string;
  let testEnv: AppEnv;
  let repos: ServerRepositories;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-u2-multiunit-'));
    uploadDir = path.join(tempDir, 'uploads');
    testEnv = loadEnv({
      NODE_ENV: 'test',
      PORT: '3000',
      DATA_DIR: tempDir,
      UPLOAD_DIR: uploadDir,
      JWT_SECRET: 'test-only-jwt-secret-at-least-32-chars',
      ADMIN_SEED_EMAIL: 'admin@aams.test',
      ADMIN_SEED_PASSWORD: 'AdminTestPassword123',
      MAX_FILE_SIZE_BYTES: String(15 * 1024 * 1024),
      MAX_ACADEMIC_IMPORT_RECORDS: '5000',
    });
    repos = createRepositories(new JsonStore(tempDir));
    await seedDatabase(repos, testEnv);

    const app = createApp({ env: testEnv, repos });
    const admin = await loginAdmin(app, testEnv);
    await importAcademicRecords(admin.agent, admin.csrfToken, [
      {
        student_id: 'STD2026999',
        ssc: { board_name: 'Dhaka', roll: '104521', gpa: 5.0 },
        hsc: { board_name: 'Dhaka', roll: '208911', gpa: 5.0 },
      },
    ]);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('carries forward profile and saved documents cleanly across Unit A and Unit B with isolated state, admit cards, seat plans, and results', async () => {
    const app = createApp({ env: testEnv, repos });
    const student = await registerApplicant(app, 'multi.workflow@std.edu', 'Multi Workflow Student');
    const admin = await loginAdmin(app, testEnv);

    // 1. Academic verification (single source of truth per applicant)
    const verifyRes = await student.agent
      .post('/api/applicant/academic-verification/verify')
      .set('X-CSRF-Token', student.csrfToken)
      .send({
        sscBoard: 'Dhaka',
        sscRoll: '104521',
        sscGpa: 5.0,
        hscBoard: 'Dhaka',
        hscRoll: '208911',
        hscGpa: 5.0,
        hscGroup: 'SCIENCE',
      });
    expect(verifyRes.status).toBe(200);

    // 2. Apply to Unit A: create draft -> save form -> submit -> upload Photo & Signature -> verify -> pay
    const draftA = await student.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', student.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_a' });
    expect(draftA.status).toBe(201);
    const appAId = draftA.body.application.id as string;

    expect(
      (
        await student.agent
          .put(`/api/applicant/application/${appAId}/draft`)
          .set('X-CSRF-Token', student.csrfToken)
          .send(VALID_FORM_DATA)
      ).status
    ).toBe(200);

    expect(
      (
        await student.agent
          .post(`/api/applicant/application/${appAId}/submit`)
          .set('X-CSRF-Token', student.csrfToken)
          .send({})
      ).status
    ).toBe(200);

    const photoResA = await student.agent
      .post(`/api/applications/${appAId}/documents/PHOTO`)
      .set('X-CSRF-Token', student.csrfToken)
      .field('humanDetected', 'true')
      .attach('file', makePngBuffer(300, 300, 0x41), {
        filename: 'photo_unit_a.png',
        contentType: 'image/png',
      });
    expect(photoResA.status).toBe(201);
    const photoAId = photoResA.body.document.id as string;

    const sigResA = await student.agent
      .post(`/api/applications/${appAId}/documents/SIGNATURE`)
      .set('X-CSRF-Token', student.csrfToken)
      .attach('file', makePngBuffer(100, 20, 0x42), {
        filename: 'sig_unit_a.png',
        contentType: 'image/png',
      });
    expect(sigResA.status).toBe(201);

    const verifyDocsA = await student.agent
      .post(`/api/applications/${appAId}/documents/verify`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({});
    expect(verifyDocsA.status).toBe(200);
    expect(verifyDocsA.body.verified).toBe(true);

    const payResA = await student.agent
      .post(`/api/applications/${appAId}/payments/pay`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({ method: 'Mobile Banking (simulated)', outcome: 'SUCCESS' });
    expect(payResA.status).toBe(200);
    expect(payResA.body.application.status).toBe('CONFIRMED');

    // 3. Apply to Unit B: draft auto-fills profile info from saved applicant/Unit A record
    const draftB = await student.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', student.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_b' });
    expect(draftB.status).toBe(201);
    const appBId = draftB.body.application.id as string;
    expect(draftB.body.application.formSnapshot.fatherName).toBe('Md. Karim Uddin');
    expect(draftB.body.application.formSnapshot.district).toBe('Cumilla');

    // Submit Unit B cleanly without re-entering profile info -> documents auto-attach
    const submitB = await student.agent
      .post(`/api/applicant/application/${appBId}/submit`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({});
    expect(submitB.status).toBe(200);
    expect(submitB.body.application.status).toBe('SUBMITTED');
    expect(submitB.body.application.documentsAutoAttached).toBe(true);

    // Fetch Unit B documents -> both Photo & Signature are auto-attached & tagged reusedFromProfile
    const docsBRes = await student.agent.get(`/api/applications/${appBId}/documents`);
    expect(docsBRes.status).toBe(200);
    expect(docsBRes.body.documents).toHaveLength(2);
    expect(
      docsBRes.body.checklist.every(
        (c: { reusedFromProfile?: boolean; status: string }) =>
          c.reusedFromProfile === true && c.status === 'PENDING'
      )
    ).toBe(true);

    const autoSigB = docsBRes.body.documents.find((d: { docType: string }) => d.docType === 'SIGNATURE');
    expect(autoSigB).toBeTruthy();

    // Replacing Unit B's Signature creates an independent disk file and does NOT affect Unit A's Signature file
    const replaceSigB = await student.agent
      .post(`/api/applications/${appBId}/documents/SIGNATURE`)
      .set('X-CSRF-Token', student.csrfToken)
      .attach('file', makePngBuffer(100, 20, 0x45), {
        filename: 'sig_unit_b_new.png',
        contentType: 'image/png',
      });
    expect(replaceSigB.status).toBe(201);
    expect(replaceSigB.body.document.reusedFromProfile).toBe(false);

    // Unit A's documents remain intact & download succeeds
    const photoFileARead = await student.agent.get(`/api/documents/${photoAId}/file`);
    expect(photoFileARead.status).toBe(200);
    const docsARes = await student.agent.get(`/api/applications/${appAId}/documents`);
    expect(docsARes.body.documents.find((d: { docType: string }) => d.docType === 'SIGNATURE').fileName).toBe(
      'sig_unit_a.png'
    );

    // Verify Unit B documents & pay Unit B fee
    const verifyDocsB = await student.agent
      .post(`/api/applications/${appBId}/documents/verify`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({});
    expect(verifyDocsB.status).toBe(200);
    expect(verifyDocsB.body.verified).toBe(true);

    const payResB = await student.agent
      .post(`/api/applications/${appBId}/payments/pay`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({ method: 'Card (simulated)', outcome: 'SUCCESS' });
    expect(payResB.status).toBe(200);
    expect(payResB.body.application.status).toBe('CONFIRMED');

    // Duplicate Unit B submission/draft blocked with 409
    const dupB = await student.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', student.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_b' });
    expect(dupB.status).toBe(409);

    // 4. Generate Admit Cards & allocate/publish Seat Plans for BOTH Unit A and Unit B for the SAME applicant
    expect(
      (
        await admin.agent
          .post('/api/admin/admit-cards/generate')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ programId: 'prog_unit_a' })
      ).status
    ).toBe(200);
    expect(
      (
        await admin.agent
          .post('/api/admin/admit-cards/generate')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ programId: 'prog_unit_b' })
      ).status
    ).toBe(200);

    const roomsRes = await admin.agent.get('/api/admin/exam-rooms');
    const rooms = roomsRes.body.rooms as Array<{ id: string }>;
    expect(rooms.length).toBeGreaterThanOrEqual(2);

    const allocA = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_a/allocate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ roomIds: [rooms[0].id] });
    expect(allocA.status).toBe(200);
    expect(allocA.body.allocatedCount).toBe(1);

    const allocB = await admin.agent
      .post('/api/admin/seat-plans/prog_unit_b/allocate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ roomIds: [rooms[1].id] });
    expect(allocB.status).toBe(200);
    expect(allocB.body.allocatedCount).toBe(1);

    expect(
      (
        await admin.agent
          .post('/api/admin/seat-plans/prog_unit_a/publish')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({})
      ).status
    ).toBe(200);
    expect(
      (
        await admin.agent
          .post('/api/admin/seat-plans/prog_unit_b/publish')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({})
      ).status
    ).toBe(200);

    const allCardsRes = await student.agent.get('/api/applicant/admit-cards');
    expect(allCardsRes.status).toBe(200);
    expect(allCardsRes.body.admitCards).toHaveLength(2);

    const allSeatsRes = await student.agent.get('/api/applicant/seat-plans');
    expect(allSeatsRes.status).toBe(200);
    expect(allSeatsRes.body.seatPlans).toHaveLength(2);

    const seatARes = await student.agent.get(`/api/applicant/seat-plan?applicationId=${appAId}`);
    const seatBRes = await student.agent.get(`/api/applicant/seat-plan?applicationId=${appBId}`);
    expect(seatARes.body.state).toBe('PUBLISHED');
    expect(seatBRes.body.state).toBe('PUBLISHED');
    expect(seatARes.body.application.id).toBe(appAId);
    expect(seatBRes.body.application.id).toBe(appBId);
    expect(seatARes.body.seatPlan.examRoomId).not.toBe(seatBRes.body.seatPlan.examRoomId);

    // 5. Marks & Result publication for Unit A only -> Unit A published, Unit B unpublished
    const admitA = allCardsRes.body.admitCards.find(
      (c: { application: { id: string } }) => c.application.id === appAId
    );
    expect(admitA).toBeTruthy();

    expect(
      (
        await admin.agent
          .put(`/api/admin/programs/prog_unit_a/marks/${admitA.admitCard.rollNumber}`)
          .set('X-CSRF-Token', admin.csrfToken)
          .send({
            sectionMarks: {
              'Physics & Chemistry': 35,
              'Mathematics & Biology': 36,
              'English & Analytical': 16,
            },
          })
      ).status
    ).toBe(200);

    expect(
      (
        await admin.agent
          .post('/api/admin/programs/prog_unit_a/results/calculate')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({})
      ).status
    ).toBe(200);

    expect(
      (
        await admin.agent
          .post('/api/admin/programs/prog_unit_a/results/publish')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({})
      ).status
    ).toBe(200);

    const resultARes = await student.agent.get(`/api/applicant/result?applicationId=${appAId}`);
    const resultBRes = await student.agent.get(`/api/applicant/result?applicationId=${appBId}`);
    const allResultsRes = await student.agent.get('/api/applicant/results');

    expect(resultARes.status).toBe(200);
    expect(resultARes.body.state).toBe('PUBLISHED');
    expect(resultARes.body.result.totalMarks).toBe(87);

    expect(resultBRes.status).toBe(200);
    expect(resultBRes.body.state).toBe('NOT_PUBLISHED');
    expect(resultBRes.body.result).toBeNull();

    expect(allResultsRes.status).toBe(200);
    expect(allResultsRes.body.results).toHaveLength(2);
  });
});
