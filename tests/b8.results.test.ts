import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MIN_MARKS_CORRECTION_REASON_LENGTH,
  MIN_RESULT_CONFIG_REASON_LENGTH,
  MIN_RESULT_UNPUBLISH_REASON_LENGTH,
  MIN_TIE_RESOLUTION_REASON_LENGTH,
  makeDefaultResultConfig,
} from '../src/data/resultRules.ts';
import type {
  AcademicRecord,
  AdmitCard,
  Applicant,
  Application,
  ExamMarks,
  PublicUser,
  ResultConfig,
  SeatPlan,
  User,
} from '../src/data/types.ts';
import { createApp } from '../server/app.ts';
import { loadEnv, type AppEnv } from '../server/config/env.ts';
import { seedDatabase } from '../server/config/seedDatabase.ts';
import {
  createRepositories,
  type ServerRepositories,
} from '../server/repositories/index.ts';
import { JsonStore } from '../server/repositories/jsonStore.ts';

async function getCsrfAgent(app: ReturnType<typeof createApp>) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/csrf');
  return { agent, csrfToken: res.body.csrfToken as string };
}

async function registerApplicant(
  app: ReturnType<typeof createApp>,
  email: string,
  fullName = 'Result Applicant'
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

async function seedSeatedCandidate(
  repos: ServerRepositories,
  opts: {
    applicantId: string;
    userId?: string;
    programId?: string;
    rollNumber: string;
    sscGpa: number;
    hscGpa: number;
    status?: Application['status'];
    applicationId?: string;
  }
): Promise<{ application: Application; admitCard: AdmitCard }> {
  const programId = opts.programId ?? 'prog_unit_a';
  const appId = opts.applicationId ?? `app_${Math.random().toString(36).slice(2, 10)}`;
  const now = '2026-12-06T10:00:00.000Z';

  const existingRecords = await repos.academicRecords.find(
    (r) => r.applicantId === opts.applicantId
  );
  if (existingRecords.length === 0) {
    const rec: AcademicRecord = {
      id: `acad_${Math.random().toString(36).slice(2, 10)}`,
      applicantId: opts.applicantId,
      sscBoard: 'Cumilla',
      sscRoll: '100001',
      sscYear: 2022,
      sscGroup: 'SCIENCE',
      sscGpa: opts.sscGpa,
      hscBoard: 'Cumilla',
      hscRoll: '200001',
      hscYear: 2024,
      hscGpa: opts.hscGpa,
      hscGroup: 'SCIENCE',
    };
    await repos.academicRecords.insert(rec);
  } else {
    await repos.academicRecords.update(existingRecords[0].id, {
      sscGpa: opts.sscGpa,
      hscGpa: opts.hscGpa,
    });
  }

  const application: Application = {
    id: appId,
    applicantId: opts.applicantId,
    cycleId: 'cyc_2026_2027',
    programId,
    applicationNo: `AAMS-2026-${Math.floor(100000 + Math.random() * 899999)}`,
    status: opts.status ?? 'SEAT_ASSIGNED',
    eligibilityStatus: 'ELIGIBLE',
    submittedAt: now,
    updatedAt: now,
  };
  await repos.applications.insert(application);

  const admitCard: AdmitCard = {
    id: `ac_${Math.random().toString(36).slice(2, 10)}`,
    cycleId: 'cyc_2026_2027',
    applicationId: application.id,
    applicantId: opts.applicantId,
    rollNumber: opts.rollNumber,
    examDate: '2026-12-28',
    examTime: '10:00 AM - 11:30 AM',
    issuedAt: now,
  };
  await repos.admitCards.insert(admitCard);

  if (application.status === 'SEAT_ASSIGNED') {
    const seat: SeatPlan = {
      id: `seat_${Math.random().toString(36).slice(2, 10)}`,
      cycleId: 'cyc_2026_2027',
      programId,
      examRoomId: 'room_1',
      examDate: '2026-12-28',
      examTime: '10:00 AM - 11:30 AM',
      applicantId: opts.applicantId,
      applicationId: application.id,
      rollNumber: opts.rollNumber,
      seatNumber: Math.floor(1 + Math.random() * 100),
      isPublished: true,
    };
    await repos.seatPlans.insert(seat);
  }

  return { application, admitCard };
}

describe('Step B8: Result Settings, Marks Entry, Calculation, Tie Resolution, Publish & Corrections', () => {
  let tmpDir: string;
  let testEnv: AppEnv;
  let repos: ServerRepositories;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-b8-'));
    testEnv = loadEnv({
      NODE_ENV: 'test',
      DATA_DIR: tmpDir,
      UPLOAD_DIR: path.join(tmpDir, 'uploads'),
      JWT_SECRET: 'b8-test-secret-0123456789',
      COOKIE_SECURE: 'false',
      ADMIN_SEED_EMAIL: 'admin.b8@cou.ac.bd',
      ADMIN_SEED_PASSWORD: 'AdminPassword123',
      ALLOW_DEV_ROUTES: 'false',
      CORS_ORIGIN: 'http://localhost:3000',
    });

    const store = new JsonStore(testEnv.DATA_DIR);
    repos = createRepositories(store);
    await seedDatabase(repos, testEnv);
    app = createApp({ env: testEnv, repos });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('validates resultConfig, computes totalMaxMarks, requires reason+audit when marks exist, and locks on publish (409)', async () => {
    const admin = await loginAdmin(app, testEnv);

    // Reject duplicate section names
    const dupSecCfg: ResultConfig = {
      ...makeDefaultResultConfig('A'),
      marksDistribution: {
        sections: [
          { id: 's1', name: 'Physics', maxMarks: 50 },
          { id: 's2', name: 'physics', maxMarks: 50 },
        ],
        totalMaxMarks: 999,
      },
    };
    const r1 = await admin.agent
      .put('/api/admin/programs/prog_unit_a/result-config')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ config: dupSecCfg });
    expect(r1.status).toBe(400);
    expect(r1.body.error.code).toBe('VALIDATION_ERROR');

    // Reject non-positive/float section maxMarks
    const badMaxCfg: ResultConfig = {
      ...makeDefaultResultConfig('A'),
      marksDistribution: {
        sections: [{ id: 's1', name: 'Math', maxMarks: 50.5 }],
        totalMaxMarks: 50.5,
      },
      passMark: 20,
      gradingScale: [],
      enableGpaScale: false,
    };
    const r2 = await admin.agent
      .put('/api/admin/programs/prog_unit_a/result-config')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ config: badMaxCfg });
    expect(r2.status).toBe(400);

    // Reject passMark > computed total
    const badPassCfg: ResultConfig = {
      ...makeDefaultResultConfig('A'),
      marksDistribution: {
        sections: [{ id: 's1', name: 'Math', maxMarks: 40 }],
        totalMaxMarks: 100, // fake typed total ignored
      },
      passMark: 45,
      gradingScale: [],
      enableGpaScale: false,
    };
    const r3 = await admin.agent
      .put('/api/admin/programs/prog_unit_a/result-config')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ config: badPassCfg });
    expect(r3.status).toBe(400);

    // Reject overlapping grading rows
    const overlapCfg: ResultConfig = {
      ...makeDefaultResultConfig('A'),
      gradingScale: [
        { minMarks: 50, maxMarks: 80, grade: 'A', gpa: 3.75 },
        { minMarks: 75, maxMarks: 100, grade: 'A+', gpa: 4.0 },
      ],
    };
    const r4 = await admin.agent
      .put('/api/admin/programs/prog_unit_a/result-config')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ config: overlapCfg });
    expect(r4.status).toBe(400);

    // Reject rollNumber in tieBreakers
    const rollTieCfg: ResultConfig = {
      ...makeDefaultResultConfig('A'),
      tieBreakers: ['TOTAL_MARKS', 'rollNumber' as unknown as 'HSC_GPA'],
    };
    const r5 = await admin.agent
      .put('/api/admin/programs/prog_unit_a/result-config')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ config: rollTieCfg });
    expect(r5.status).toBe(400);

    // Valid custom config with wrong typed totalMaxMarks -> server computes true total (60) and emits gap warning
    const validCfg: ResultConfig = {
      marksDistribution: {
        sections: [
          { id: 's1', name: 'Part 1', maxMarks: 30 },
          { id: 's2', name: 'Part 2', maxMarks: 30 },
        ],
        totalMaxMarks: 999, // must be overwritten by computed 60
      },
      passMark: 24,
      enableGpaScale: true,
      gradingScale: [
        { minMarks: 48, maxMarks: 60, grade: 'A+', gpa: 4.0 },
        { minMarks: 24, maxMarks: 47, grade: 'B', gpa: 3.0 },
      ], // gap 0..23 triggers warning
      tieBreakers: ['TOTAL_MARKS', 'SECTION_MARKS(Part 1)', 'HSC_GPA'],
      unresolvedTiePolicy: 'Tie - Manual Review Required',
    };
    const savedRes = await admin.agent
      .put('/api/admin/programs/prog_unit_a/result-config')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ config: validCfg });
    expect(savedRes.status).toBe(200);
    expect(savedRes.body.config.marksDistribution.totalMaxMarks).toBe(60);
    expect(savedRes.body.warnings.length).toBeGreaterThan(0);

    // Seed applicant + enter marks + calculate results
    const cand = await registerApplicant(app, 'cfg.cand@example.com', 'Config Cand');
    await seedSeatedCandidate(repos, {
      applicantId: cand.applicant.id,
      rollNumber: 'A00101',
      sscGpa: 5.0,
      hscGpa: 5.0,
    });
    const markRes = await admin.agent
      .put('/api/admin/programs/prog_unit_a/marks/A00101')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ sectionMarks: { 'Part 1': 26, 'Part 2': 25 } });
    expect(markRes.status).toBe(200);

    const calcRes = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/calculate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(calcRes.status).toBe(200);

    // Now marks exist -> saving config without >=10 char reason fails with 400
    const noReasonSave = await admin.agent
      .put('/api/admin/programs/prog_unit_a/result-config')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        config: { ...validCfg, passMark: 25 },
        reason: 'too short',
      });
    expect(noReasonSave.status).toBe(400);

    // With >= 10 char reason -> succeeds, writes AuditLog, and marks results outdated
    const reasonSave = await admin.agent
      .put('/api/admin/programs/prog_unit_a/result-config')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        config: { ...validCfg, passMark: 25 },
        reason: 'Updated pass mark per academic committee directive.',
      });
    expect(reasonSave.status).toBe(200);

    const statusOutdated = await admin.agent.get(
      '/api/admin/programs/prog_unit_a/results/status'
    );
    expect(statusOutdated.status).toBe(200);
    expect(statusOutdated.body.isOutdated).toBe(true);
    expect(statusOutdated.body.canPublish).toBe(false);

    // AuditLog written for RESULT_CONFIG
    const logs = await repos.auditLogs.find(
      (l) => l.entityType === 'RESULT_CONFIG' && l.entityId === 'prog_unit_a'
    );
    expect(logs.length).toBeGreaterThanOrEqual(1);

    // Recalculate and publish -> config becomes locked (409)
    await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/calculate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    const pubRes = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/publish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(pubRes.status).toBe(200);

    const lockedPut = await admin.agent
      .put('/api/admin/programs/prog_unit_a/result-config')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        config: { ...validCfg, passMark: 26 },
        reason: 'Should fail because published results lock settings.',
      });
    expect(lockedPut.status).toBe(409);

    const lockedReset = await admin.agent
      .post('/api/admin/programs/prog_unit_a/result-config/reset')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'Should also fail with 409.' });
    expect(lockedReset.status).toBe(409);
  });

  it('enforces single marks validation and all-or-nothing bulk import with error report', async () => {
    const admin = await loginAdmin(app, testEnv);
    const a1 = await registerApplicant(app, 'm1@example.com', 'Marks One');
    const a2 = await registerApplicant(app, 'm2@example.com', 'Marks Two');
    const b1 = await registerApplicant(app, 'mb@example.com', 'Unit B Cand');

    await seedSeatedCandidate(repos, {
      applicantId: a1.applicant.id,
      programId: 'prog_unit_a',
      rollNumber: 'A00201',
      sscGpa: 5,
      hscGpa: 5,
    });
    await seedSeatedCandidate(repos, {
      applicantId: a2.applicant.id,
      programId: 'prog_unit_a',
      rollNumber: 'A00202',
      sscGpa: 4.5,
      hscGpa: 4.5,
    });
    await seedSeatedCandidate(repos, {
      applicantId: b1.applicant.id,
      programId: 'prog_unit_b',
      rollNumber: 'B00201',
      sscGpa: 4.5,
      hscGpa: 4.5,
    });

    // Reject unknown roll, wrong program, negative, non-numeric, and > max
    const baseValid = {
      'Physics & Chemistry': 30,
      'Mathematics & Biology': 30,
      'English & Analytical': 15,
    };

    expect(
      (
        await admin.agent
          .put('/api/admin/programs/prog_unit_a/marks/A99999')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ sectionMarks: baseValid })
      ).status
    ).toBe(400);

    expect(
      (
        await admin.agent
          .put('/api/admin/programs/prog_unit_a/marks/B00201')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ sectionMarks: baseValid })
      ).status
    ).toBe(400);

    expect(
      (
        await admin.agent
          .put('/api/admin/programs/prog_unit_a/marks/A00201')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ sectionMarks: { ...baseValid, 'Physics & Chemistry': -1 } })
      ).status
    ).toBe(400);

    expect(
      (
        await admin.agent
          .put('/api/admin/programs/prog_unit_a/marks/A00201')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ sectionMarks: { ...baseValid, 'Physics & Chemistry': 'abc' } })
      ).status
    ).toBe(400);

    expect(
      (
        await admin.agent
          .put('/api/admin/programs/prog_unit_a/marks/A00201')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ sectionMarks: { ...baseValid, 'English & Analytical': 21 } })
      ).status
    ).toBe(400);

    // Bulk import with 1 valid row + duplicate roll + unknown roll + wrong unit + bad score -> 400 and saves NOTHING
    const badBulk = await admin.agent
      .post('/api/admin/programs/prog_unit_a/marks/import')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        rows: [
          { rowNumber: 2, rollNumber: 'A00201', sectionMarks: baseValid },
          { rowNumber: 3, rollNumber: 'A00201', sectionMarks: baseValid }, // duplicate
          { rowNumber: 4, rollNumber: 'UNKNOWN', sectionMarks: baseValid }, // unknown
          { rowNumber: 5, rollNumber: 'B00201', sectionMarks: baseValid }, // wrong unit
          {
            rowNumber: 6,
            rollNumber: 'A00202',
            sectionMarks: { ...baseValid, 'Physics & Chemistry': 41 }, // above max 40
          },
        ],
      });
    expect(badBulk.status).toBe(400);
    expect(badBulk.body.error.code).toBe('VALIDATION_ERROR');
    expect(badBulk.body.errors).toHaveLength(4);

    // Verify NOTHING was saved
    const summaryBefore = await admin.agent.get(
      '/api/admin/programs/prog_unit_a/marks/summary'
    );
    expect(summaryBefore.body.entered).toBe(0);
    expect(summaryBefore.body.missing).toBe(2);

    // Valid bulk import (one entered, one absent) -> 200
    const goodBulk = await admin.agent
      .post('/api/admin/programs/prog_unit_a/marks/import')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        rows: [
          { rowNumber: 2, rollNumber: 'A00201', sectionMarks: baseValid },
          { rowNumber: 3, rollNumber: 'A00202', isAbsent: true, sectionMarks: {} },
        ],
      });
    expect(goodBulk.status).toBe(200);
    expect(goodBulk.body.success).toBe(true);
    expect(goodBulk.body.importedCount).toBe(2);

    const summaryAfter = await admin.agent.get(
      '/api/admin/programs/prog_unit_a/marks/summary'
    );
    expect(summaryAfter.body.entered).toBe(1);
    expect(summaryAfter.body.absent).toBe(1);
    expect(summaryAfter.body.missing).toBe(0);
  });

  it('runs complete calculation, tie-breaking, tie-resolution, atomic publish, privacy, correction, and unpublish workflow', async () => {
    const admin = await loginAdmin(app, testEnv);

    // 5 candidates:
    // c1 (A00001): total 85 (PASS)
    // c2 (A00002): total 72, HSC 5.0, SSC 5.0 (PASS, exact tie with c3!)
    // c3 (A00003): total 72, HSC 5.0, SSC 5.0 (PASS, exact tie with c2!)
    // c4 (A00004): total 30 (FAIL)
    // c5 (A00005): ABSENT
    const c1 = await registerApplicant(app, 'c1@example.com', 'Candidate One');
    const c2 = await registerApplicant(app, 'c2@example.com', 'Candidate Two');
    const c3 = await registerApplicant(app, 'c3@example.com', 'Candidate Three');
    const c4 = await registerApplicant(app, 'c4@example.com', 'Candidate Four');
    const c5 = await registerApplicant(app, 'c5@example.com', 'Candidate Five');

    await seedSeatedCandidate(repos, {
      applicantId: c1.applicant.id,
      rollNumber: 'A00001',
      sscGpa: 5.0,
      hscGpa: 5.0,
    });
    const s2 = await seedSeatedCandidate(repos, {
      applicantId: c2.applicant.id,
      rollNumber: 'A00002',
      sscGpa: 5.0,
      hscGpa: 5.0,
    });
    const s3 = await seedSeatedCandidate(repos, {
      applicantId: c3.applicant.id,
      rollNumber: 'A00003',
      sscGpa: 5.0,
      hscGpa: 5.0,
    });
    await seedSeatedCandidate(repos, {
      applicantId: c4.applicant.id,
      rollNumber: 'A00004',
      sscGpa: 4.5,
      hscGpa: 4.5,
    });
    await seedSeatedCandidate(repos, {
      applicantId: c5.applicant.id,
      rollNumber: 'A00005',
      sscGpa: 5.0,
      hscGpa: 5.0,
    });

    // Enter marks for first 4, leave c5 missing -> calculation must block with missingRolls
    await admin.agent
      .put('/api/admin/programs/prog_unit_a/marks/A00001')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        sectionMarks: {
          'Physics & Chemistry': 35,
          'Mathematics & Biology': 35,
          'English & Analytical': 15,
        },
      });
    await admin.agent
      .put('/api/admin/programs/prog_unit_a/marks/A00002')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        sectionMarks: {
          'Physics & Chemistry': 30,
          'Mathematics & Biology': 30,
          'English & Analytical': 12,
        },
      });
    await admin.agent
      .put('/api/admin/programs/prog_unit_a/marks/A00003')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        sectionMarks: {
          'Physics & Chemistry': 32,
          'Mathematics & Biology': 28,
          'English & Analytical': 12,
        },
      });
    await admin.agent
      .put('/api/admin/programs/prog_unit_a/marks/A00004')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        sectionMarks: {
          'Physics & Chemistry': 10,
          'Mathematics & Biology': 10,
          'English & Analytical': 10,
        },
      });

    const blockedCalc = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/calculate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(blockedCalc.status).toBe(400);
    expect(blockedCalc.body.error.details.missingRolls).toContain('A00005');

    // Mark A00005 absent -> calculation succeeds
    const absentRes = await admin.agent
      .post('/api/admin/programs/prog_unit_a/marks/A00005/absent')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(absentRes.status).toBe(200);

    const calcRes = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/calculate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(calcRes.status).toBe(200);
    expect(calcRes.body.resultsCount).toBe(5);
    expect(calcRes.body.rankedPassCount).toBe(3); // ABSENT & FAIL excluded
    expect(calcRes.body.unresolvedTieCount).toBe(1);

    // Applicant privacy BEFORE publish: { published: false } and zero score fields
    const prePubView = await c1.agent.get('/api/applicant/result');
    expect(prePubView.status).toBe(200);
    expect(prePubView.body.published).toBe(false);
    expect(prePubView.body.state).toBe('NOT_PUBLISHED');
    expect(prePubView.body.result).toBeNull();
    expect(JSON.stringify(prePubView.body)).not.toContain('"totalMarks"');

    // Publish blocked while unresolved tie exists
    const blockedPub = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/publish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(blockedPub.status).toBe(400);

    // Tie resolution: put A00003 ahead of A00002 (reverse of roll order)
    const statusRes = await admin.agent.get(
      '/api/admin/programs/prog_unit_a/results/status'
    );
    const groupId = statusRes.body.tieGroups[0].groupId as string;

    const shortTieRes = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/resolve-tie')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        groupId,
        orderedApplicationIds: [s3.application.id, s2.application.id],
        reason: 'short',
      });
    expect(shortTieRes.status).toBe(400);

    const validTieRes = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/resolve-tie')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        groupId,
        orderedApplicationIds: [s3.application.id, s2.application.id],
        reason: 'Higher Physics & Chemistry score prioritized by committee.',
      });
    expect(validTieRes.status).toBe(200);

    // Check positions recalculated: c1=#1, c3=#2, c2=#3
    const meritRes = await admin.agent.get(
      '/api/admin/programs/prog_unit_a/results/merit-list'
    );
    expect(meritRes.status).toBe(200);
    expect(meritRes.body.entries.map((e: { rollNumber: string }) => e.rollNumber)).toEqual([
      'A00001',
      'A00003',
      'A00002',
    ]);

    // Rollback check: simulate mid-publish notification failure -> nothing committed
    const spy = vi
      .spyOn(repos.notifications, 'insert')
      .mockRejectedValueOnce(new Error('Simulated DB write failure'));
    const failedPub = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/publish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(failedPub.status).toBe(500);
    spy.mockRestore();

    // Verify rollback restored unpublished state cleanly
    const afterRollbackStatus = await admin.agent.get(
      '/api/admin/programs/prog_unit_a/results/status'
    );
    expect(afterRollbackStatus.body.isPublished).toBe(false);
    expect((await repos.notifications.list()).filter((n) => n.title === 'Your result is published')).toHaveLength(0);
    expect((await repos.applications.getById(s2.application.id))?.status).toBe('SEAT_ASSIGNED');

    // Now publish cleanly
    const pubRes = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/publish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.publishedCount).toBe(5);

    // Applicant result check & strict privacy (no other applicant data leaked)
    const c1View = await c1.agent.get('/api/applicant/result');
    expect(c1View.status).toBe(200);
    expect(c1View.body.published).toBe(true);
    expect(c1View.body.result.rollNumber).toBe('A00001');
    expect(c1View.body.result.totalMarks).toBe(85);
    expect(c1View.body.result.meritPosition).toBe(1);
    expect(c1View.body.result.totalRankedCount).toBe(3);
    expect(c1View.body.result.grade).toBe('A+');
    const serializedC1 = JSON.stringify(c1View.body);
    expect(serializedC1).not.toContain('A00002');
    expect(serializedC1).not.toContain('Candidate Two');
    expect(serializedC1).not.toContain('passwordHash');

    // Marks edit locked after publish (409)
    expect(
      (
        await admin.agent
          .put('/api/admin/programs/prog_unit_a/marks/A00004')
          .set('X-CSRF-Token', admin.csrfToken)
          .send({
            sectionMarks: {
              'Physics & Chemistry': 30,
              'Mathematics & Biology': 30,
              'English & Analytical': 15,
            },
          })
      ).status
    ).toBe(409);

    // Post-publication correction: boost A00004 from 30 (FAIL) to 90 (PASS #1)
    // A00004, A00001 (#1->#2), A00003 (#2->#3), A00002 (#3->#4) change; A00005 (ABSENT) is unchanged!
    const shortCorrect = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/correct')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        rollNumber: 'A00004',
        sectionScores: {
          'Physics & Chemistry': 35,
          'Mathematics & Biology': 35,
          'English & Analytical': 20,
        },
        reason: 'short',
      });
    expect(shortCorrect.status).toBe(400);

    const notifsBeforeCorrect = (await repos.notifications.list()).length;
    const correctRes = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/correct')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        rollNumber: 'A00004',
        sectionScores: {
          'Physics & Chemistry': 35,
          'Mathematics & Biology': 35,
          'English & Analytical': 20,
        },
        reason: 'OMR re-evaluation confirmed missed answer sheet page.',
      });
    expect(correctRes.status).toBe(200);
    expect(correctRes.body.correctedRoll).toBe('A00004');
    expect(correctRes.body.affectedApplicantsCount).toBe(4); // A00005 absent unchanged

    const notifsAfterCorrect = await repos.notifications.list();
    expect(notifsAfterCorrect.length - notifsBeforeCorrect).toBe(4);
    expect(
      notifsAfterCorrect.some(
        (n) => n.userId === c5.user.id && n.title === 'Result updated after marks correction'
      )
    ).toBe(false);

    // Verify MeritList isUpdatedAfterPublish = true and C1 merit position shifted to #2
    const c1AfterCorrect = await c1.agent.get('/api/applicant/result');
    expect(c1AfterCorrect.body.result.meritPosition).toBe(2);
    expect(c1AfterCorrect.body.result.totalRankedCount).toBe(4);

    // Audit log captured correction before/after
    const auditLogsRes = await admin.agent.get(
      '/api/admin/programs/prog_unit_a/results/audit-logs'
    );
    expect(auditLogsRes.status).toBe(200);
    expect(
      auditLogsRes.body.logs.some((l: { action: string }) => l.action === 'CORRECT_MARKS')
    ).toBe(true);

    // Disable grading scale after unpublish -> grade/GPA omitted on recalculation
    const badUnpub = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/unpublish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'short' });
    expect(badUnpub.status).toBe(400);

    const validUnpub = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/unpublish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'A'.repeat(MIN_RESULT_UNPUBLISH_REASON_LENGTH + 2) });
    expect(validUnpub.status).toBe(200);

    // After unpublish, applicant result returns { published: false } and status reverted to SEAT_ASSIGNED
    const afterUnpubView = await c1.agent.get('/api/applicant/result');
    expect(afterUnpubView.body.published).toBe(false);
    expect((await repos.applications.getById(s2.application.id))?.status).toBe('SEAT_ASSIGNED');

    // Change config to marks-only mode (enableGpaScale: false) and recalculate
    const marksOnlyConfig: ResultConfig = {
      ...makeDefaultResultConfig('A'),
      enableGpaScale: false,
      gradingScale: [],
    };
    const updateCfgRes = await admin.agent
      .put('/api/admin/programs/prog_unit_a/result-config')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        config: marksOnlyConfig,
        reason: 'Switching Unit A output to marks-only ranking display.',
      });
    expect(updateCfgRes.status).toBe(200);

    const recalcMarksOnly = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/calculate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(recalcMarksOnly.status).toBe(200);

    const rowsMarksOnly = await admin.agent.get(
      '/api/admin/programs/prog_unit_a/results'
    );
    expect(rowsMarksOnly.body.rows[0].grade).toBeUndefined();
    expect(rowsMarksOnly.body.rows[0].gpa).toBeUndefined();

    // Tie decision preservation vs invalidation on recalculation:
    // Re-running calculateResults with same tie group [s2, s3] preserves resolvedTieGroups[groupId]
    const validTie2 = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/resolve-tie')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        groupId,
        orderedApplicationIds: [s3.application.id, s2.application.id],
        reason: 'Committee decision kept across matching recalculation.',
      });
    expect(validTie2.status).toBe(200);

    const recalcSameGroup = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/calculate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(recalcSameGroup.status).toBe(200);
    expect(recalcSameGroup.body.unresolvedTieCount).toBe(0);

    // Parallel calculate calls do not corrupt results or duplicate rows
    const [parCalc1, parCalc2] = await Promise.all([
      admin.agent
        .post('/api/admin/programs/prog_unit_a/results/calculate')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({}),
      admin.agent
        .post('/api/admin/programs/prog_unit_a/results/calculate')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({}),
    ]);
    expect(parCalc1.status).toBe(200);
    expect(parCalc2.status).toBe(200);
    expect(
      (await repos.results.find((r) => r.programId === 'prog_unit_a')).length
    ).toBe(5);

    // Parallel publish calls: one succeeds (200), the other returns 409 CONFLICT cleanly
    const [parPub1, parPub2] = await Promise.all([
      admin.agent
        .post('/api/admin/programs/prog_unit_a/results/publish')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({}),
      admin.agent
        .post('/api/admin/programs/prog_unit_a/results/publish')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({}),
    ]);
    expect([parPub1.status, parPub2.status].sort()).toEqual([200, 409]);

    // Unpublish & break the tie group membership by editing A00003 marks -> old tie decision is cleared
    await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/unpublish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'Verifying tie group invalidation after marks update.' });

    await admin.agent
      .put('/api/admin/programs/prog_unit_a/marks/A00003')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        sectionMarks: {
          'Physics & Chemistry': 33,
          'Mathematics & Biology': 28,
          'English & Analytical': 12,
        },
      });
    const afterTieGroupChanged = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/calculate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(afterTieGroupChanged.status).toBe(200);
    const mlAfter = await repos.meritLists.find((ml) => ml.programId === 'prog_unit_a');
    expect(Object.keys(mlAfter[0].resolvedTieGroups ?? {})).toHaveLength(0);
  });

  it('neutralizes CSV formula prefixes and handles 300-applicant batch calculation, publish & RBAC', async () => {
    const admin = await loginAdmin(app, testEnv);
    const evilCand = await registerApplicant(
      app,
      'evil.csv@example.com',
      '=HYPERLINK("http://evil")'
    );

    await seedSeatedCandidate(repos, {
      applicantId: evilCand.applicant.id,
      rollNumber: 'A00001',
      sscGpa: 5,
      hscGpa: 5,
    });
    await admin.agent
      .put('/api/admin/programs/prog_unit_a/marks/A00001')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        sectionMarks: {
          'Physics & Chemistry': 35,
          'Mathematics & Biology': 35,
          'English & Analytical': 15,
        },
      });
    await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/calculate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});

    const csvRes = await admin.agent.get(
      '/api/admin/programs/prog_unit_a/results/export.csv'
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('\'=HYPERLINK(""http://evil"")');

    // Seed 299 more applicants + marks directly for 300-applicant benchmark
    const now = '2026-12-06T12:00:00.000Z';
    const extraUsers: User[] = [];
    const extraApplicants: Applicant[] = [];
    const extraRecords: AcademicRecord[] = [];
    const extraApps: Application[] = [];
    const extraCards: AdmitCard[] = [];
    const extraMarks: ExamMarks[] = [];

    for (let i = 2; i <= 300; i += 1) {
      const uid = `usr_b8_${i}`;
      const aid = `app_prof_b8_${i}`;
      const appId = `appl_b8_${i}`;
      const roll = `A${String(i).padStart(5, '0')}`;
      extraUsers.push({
        id: uid,
        email: `b8.${i}@example.com`,
        passwordHash: 'not-used',
        role: 'APPLICANT',
        fullName: `Batch Student ${i}`,
        phone: '01700000000',
        isActive: true,
        createdAt: now,
      });
      extraApplicants.push({
        id: aid,
        userId: uid,
        dateOfBirth: '2005-01-01',
        gender: 'Female',
        guardianName: 'Guardian',
        address: 'Cumilla',
        quota: 'General',
      });
      extraRecords.push({
        id: `acad_b8_${i}`,
        applicantId: aid,
        sscBoard: 'Cumilla',
        sscRoll: String(100000 + i),
        sscYear: 2022,
        sscGroup: 'SCIENCE',
        sscGpa: Math.round((4.0 + i * 0.003) * 1000) / 1000,
        hscBoard: 'Cumilla',
        hscRoll: String(200000 + i),
        hscYear: 2024,
        hscGpa: 5 - (i % 7) * 0.05,
        hscGroup: 'SCIENCE',
      });
      extraApps.push({
        id: appId,
        applicantId: aid,
        cycleId: 'cyc_2026_2027',
        programId: 'prog_unit_a',
        applicationNo: `AAMS-2026-${String(i).padStart(6, '0')}`,
        status: 'SEAT_ASSIGNED',
        eligibilityStatus: 'ELIGIBLE',
        submittedAt: now,
        updatedAt: now,
      });
      extraCards.push({
        id: `ac_b8_${i}`,
        cycleId: 'cyc_2026_2027',
        applicationId: appId,
        applicantId: aid,
        rollNumber: roll,
        examDate: '2026-12-28',
        examTime: '10:00 AM - 11:30 AM',
        issuedAt: now,
      });
      const p1 = 20 + (i % 20);
      const p2 = 20 + ((i * 3) % 20);
      const p3 = 10 + (i % 10);
      extraMarks.push({
        id: `marks_b8_${i}`,
        applicationId: appId,
        applicantId: aid,
        programId: 'prog_unit_a',
        rollNumber: roll,
        sectionScores: {
          'Physics & Chemistry': p1,
          'Mathematics & Biology': p2,
          'English & Analytical': p3,
        },
        totalMarks: p1 + p2 + p3,
        isAbsent: false,
        enteredByAdminId: admin.user.id,
        updatedAt: now,
      });
    }

    await fs.writeFile(
      path.join(testEnv.DATA_DIR, 'users.json'),
      JSON.stringify([...(await repos.users.list()), ...extraUsers])
    );
    await fs.writeFile(
      path.join(testEnv.DATA_DIR, 'applicants.json'),
      JSON.stringify([...(await repos.applicants.list()), ...extraApplicants])
    );
    await fs.writeFile(
      path.join(testEnv.DATA_DIR, 'academicRecords.json'),
      JSON.stringify([...(await repos.academicRecords.list()), ...extraRecords])
    );
    await fs.writeFile(
      path.join(testEnv.DATA_DIR, 'applications.json'),
      JSON.stringify([...(await repos.applications.list()), ...extraApps])
    );
    await fs.writeFile(
      path.join(testEnv.DATA_DIR, 'admitCards.json'),
      JSON.stringify([...(await repos.admitCards.list()), ...extraCards])
    );
    await fs.writeFile(
      path.join(testEnv.DATA_DIR, 'examMarks.json'),
      JSON.stringify([...(await repos.examMarks.list()), ...extraMarks])
    );

    const calc300 = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/calculate')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(calc300.status).toBe(200);
    expect(calc300.body.resultsCount).toBe(300);
    expect(calc300.body.unresolvedTieCount).toBe(0);

    const pub300 = await admin.agent
      .post('/api/admin/programs/prog_unit_a/results/publish')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({});
    expect(pub300.status).toBe(200);
    expect(pub300.body.publishedCount).toBe(300);

    // Pagination limit capped at 100
    const pagedResults = await admin.agent.get(
      '/api/admin/programs/prog_unit_a/results?page=1&limit=500'
    );
    expect(pagedResults.status).toBe(200);
    expect(pagedResults.body.total).toBe(300);
    expect(pagedResults.body.limit).toBe(100);
    expect(pagedResults.body.rows).toHaveLength(100);

    // RBAC, Auth, CSRF checks
    expect((await request(app).get('/api/applicant/result')).status).toBe(401);
    expect(
      (await request(app).get('/api/admin/programs/prog_unit_a/results/status')).status
    ).toBe(401);
    expect(
      (await evilCand.agent.get('/api/admin/programs/prog_unit_a/results/status')).status
    ).toBe(403);
    expect((await admin.agent.get('/api/applicant/result')).status).toBe(403);
    expect(
      (
        await admin.agent
          .post('/api/admin/programs/prog_unit_a/results/calculate')
          .send({})
      ).status
    ).toBe(403); // Missing CSRF

    // Admin write rate limit (60 writes/min -> 429)
    // We already did 4 writes in this test (marks PUT, calc, calc300, pub300)
    let hit429 = false;
    for (let k = 0; k < 60; k += 1) {
      const r = await admin.agent
        .post('/api/admin/programs/prog_unit_a/results/publish')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({});
      if (r.status === 429) {
        hit429 = true;
        expect(r.body.error.code).toBe('RATE_LIMITED');
        break;
      }
      expect(r.status).toBe(409);
    }
    expect(hit429).toBe(true);
  });
});
