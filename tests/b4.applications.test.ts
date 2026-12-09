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
  expect(validateRes.body.canImport).toBe(true);

  const confirmRes = await agent
    .post('/api/admin/academic-data/confirm')
    .set('X-CSRF-Token', csrfToken)
    .send({ previewToken: validateRes.body.previewToken as string });
  expect(confirmRes.status).toBe(201);
}

async function registerApplicant(
  app: ReturnType<typeof createApp>,
  email: string,
  fullName = 'Test Applicant'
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

describe('Applicant Application Lifecycle API', () => {
  let tempDir: string;
  let uploadDir: string;
  let testEnv: AppEnv;
  let repos: ServerRepositories;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-b4-apps-'));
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
        student_id: 'STD2026001',
        ssc: { board_name: 'Dhaka', roll: '104521', gpa: 5.0 },
        hsc: { board_name: 'Dhaka', roll: '208911', gpa: 5.0 },
      },
      {
        student_id: 'STD2026002',
        ssc: { board_name: 'Cumilla', roll: '104522', gpa: 3.5 },
        hsc: { board_name: 'Cumilla', roll: '208912', gpa: 3.5 },
      },
    ]);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('completes verify -> eligibility -> create draft -> switch unit -> save draft -> submit -> admin visibility & persistence', async () => {
    const app = createApp({ env: testEnv, repos });
    const student = await registerApplicant(app, 'nayeem@std.edu', 'Nayeem Ahammed');

    // Initially no application exists
    const initialApp = await student.agent.get('/api/applicant/application?cycleId=cyc_2026_2027');
    expect(initialApp.status).toBe(200);
    expect(initialApp.body.application).toBeNull();

    // Verify academic record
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

    // Evaluate eligibility
    const evalRes = await student.agent
      .post('/api/applicant/eligibility/evaluate')
      .set('X-CSRF-Token', student.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', hscGroup: 'SCIENCE' });
    expect(evalRes.status).toBe(200);

    // Create draft for Unit A
    const draftRes = await student.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', student.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_a' });
    expect(draftRes.status).toBe(201);
    const draft = draftRes.body.application;
    expect(draft.status).toBe('DRAFT');
    expect(draft.programId).toBe('prog_unit_a');
    expect(draft.applicationNo).toMatch(/^AAMS-2026-\d{6}$/);

    // Switch draft unit to Unit C
    const switchRes = await student.agent
      .patch(`/api/applicant/application/${draft.id}/program`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({ programId: 'prog_unit_c' });
    expect(switchRes.status).toBe(200);
    expect(switchRes.body.application.programId).toBe('prog_unit_c');

    // Partial draft save succeeds on blur
    const partialSaveRes = await student.agent
      .put(`/api/applicant/application/${draft.id}/draft`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({
        dateOfBirth: '2007-05-15',
        gender: 'Male',
      });
    expect(partialSaveRes.status).toBe(200);
    expect(partialSaveRes.body.application.formSnapshot.dateOfBirth).toBe('2007-05-15');

    // Incomplete submit fails with field errors
    const incompleteSubmit = await student.agent
      .post(`/api/applicant/application/${draft.id}/submit`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({});
    expect(incompleteSubmit.status).toBe(400);
    expect(incompleteSubmit.body.error.code).toBe('VALIDATION_ERROR');
    expect(incompleteSubmit.body.error.fieldErrors).toBeTruthy();

    // Save complete draft form
    const fullSaveRes = await student.agent
      .put(`/api/applicant/application/${draft.id}/draft`)
      .set('X-CSRF-Token', student.csrfToken)
      .send(VALID_FORM_DATA);
    expect(fullSaveRes.status).toBe(200);

    // Submit application
    const submitRes = await student.agent
      .post(`/api/applicant/application/${draft.id}/submit`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({});
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.application.status).toBe('SUBMITTED');
    expect(submitRes.body.application.submittedAt).toBeTruthy();

    // Notification created for applicant
    const notifRes = await student.agent.get('/api/notifications');
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.notifications.some((n: { title: string }) => n.title === 'Application submitted')).toBe(
      true
    );

    // Cannot change unit or re-submit after submission
    const lockedUnit = await student.agent
      .patch(`/api/applicant/application/${draft.id}/program`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({ programId: 'prog_unit_a' });
    expect(lockedUnit.status).toBe(409);

    const doubleSubmit = await student.agent
      .post(`/api/applicant/application/${draft.id}/submit`)
      .set('X-CSRF-Token', student.csrfToken)
      .send({});
    expect(doubleSubmit.status).toBe(409);

    // Admin sees submitted application and synced academic record across server restart
    const restartedRepos = createRepositories(new JsonStore(tempDir));
    const app2 = createApp({ env: testEnv, repos: restartedRepos });
    const admin2 = await loginAdmin(app2, testEnv);

    const listRes = await admin2.agent.get('/api/admin/applications');
    expect(listRes.status).toBe(200);
    expect(listRes.body.applications).toHaveLength(1);
    expect(listRes.body.applications[0].status).toBe('SUBMITTED');
    expect(listRes.body.applications[0].unitCode).toBe('C');

    const detailRes = await admin2.agent.get(`/api/admin/applications/${draft.id}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.academicRecord).toBeTruthy();
    expect(detailRes.body.academicRecord.sscGpa).toBe(5);
  });

  it('rejects unverified, ineligible, duplicate, and cross-applicant application requests', async () => {
    const app = createApp({ env: testEnv, repos });
    const unverified = await registerApplicant(app, 'unverified@std.edu', 'Unverified Student');

    // Unverified applicant cannot create draft
    const unverifiedDraft = await unverified.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', unverified.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_a' });
    expect(unverifiedDraft.status).toBe(409);
    expect(unverifiedDraft.body.error.code).toBe('ACADEMIC_VERIFICATION_REQUIRED');

    // Low-GPA student verifies and tries Unit A (ineligible) vs Unit B (eligible)
    const lowGpa = await registerApplicant(app, 'lowgpa@std.edu', 'Low GPA Student');
    const verifyLow = await lowGpa.agent
      .post('/api/applicant/academic-verification/verify')
      .set('X-CSRF-Token', lowGpa.csrfToken)
      .send({
        sscBoard: 'Cumilla',
        sscRoll: '104522',
        sscGpa: 3.5,
        hscBoard: 'Cumilla',
        hscRoll: '208912',
        hscGpa: 3.5,
        hscGroup: 'HUMANITIES',
      });
    expect(verifyLow.status).toBe(200);

    const ineligibleDraft = await lowGpa.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', lowGpa.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_a' });
    expect(ineligibleDraft.status).toBe(400);
    expect(ineligibleDraft.body.error.code).toBe('INELIGIBLE');

    const eligibleDraft = await lowGpa.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', lowGpa.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_b' });
    expect(eligibleDraft.status).toBe(201);
    const appId = eligibleDraft.body.application.id as string;

    // Duplicate draft in same cycle is blocked
    const dupDraft = await lowGpa.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', lowGpa.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_b' });
    expect(dupDraft.status).toBe(409);
    expect(dupDraft.body.error.code).toBe('DUPLICATE_APPLICATION');

    // Cross-applicant access is forbidden
    const crossGet = await unverified.agent.get(`/api/applicant/applications/${appId}`);
    expect(crossGet.status).toBe(403);

    const crossSave = await unverified.agent
      .put(`/api/applicant/application/${appId}/draft`)
      .set('X-CSRF-Token', unverified.csrfToken)
      .send(VALID_FORM_DATA);
    expect(crossSave.status).toBe(403);

    const crossSubmit = await unverified.agent
      .post(`/api/applicant/application/${appId}/submit`)
      .set('X-CSRF-Token', unverified.csrfToken)
      .send({});
    expect(crossSubmit.status).toBe(403);
  });

  it('allows one application per unit in the same cycle and blocks duplicate applications for the same unit', async () => {
    const app = createApp({ env: testEnv, repos });
    const student = await registerApplicant(app, 'multiunit@std.edu', 'Multi Unit Student');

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

    const unitARes = await student.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', student.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_a' });
    expect(unitARes.status).toBe(201);

    const unitBRes = await student.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', student.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_b' });
    expect(unitBRes.status).toBe(201);

    const dupUnitARes = await student.agent
      .post('/api/applicant/application/draft')
      .set('X-CSRF-Token', student.csrfToken)
      .send({ cycleId: 'cyc_2026_2027', programId: 'prog_unit_a' });
    expect(dupUnitARes.status).toBe(409);
    expect(dupUnitARes.body.error.code).toBe('DUPLICATE_APPLICATION');

    const listRes = await student.agent.get('/api/applicant/applications?cycleId=cyc_2026_2027');
    expect(listRes.status).toBe(200);
    expect(listRes.body.applications).toHaveLength(2);
  });
});
