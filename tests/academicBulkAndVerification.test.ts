import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SUPPORTED_ACADEMIC_BOARDS, type AcademicDatasetInput } from '../src/data/types.ts';
import { createApp } from '../server/app.ts';
import { loadEnv, type AppEnv } from '../server/config/env.ts';
import { seedDatabase } from '../server/config/seedDatabase.ts';
import { createRepositories, type ServerRepositories } from '../server/repositories/index.ts';
import { JsonStore } from '../server/repositories/jsonStore.ts';

function buildStudentBatch(count: number, offset = 0): AcademicDatasetInput[] {
  const rows: AcademicDatasetInput[] = [];
  for (let i = 0; i < count; i += 1) {
    const seq = offset + i + 1;
    const sscBoard = SUPPORTED_ACADEMIC_BOARDS[i % SUPPORTED_ACADEMIC_BOARDS.length];
    const hscBoard = SUPPORTED_ACADEMIC_BOARDS[(i + 1) % SUPPORTED_ACADEMIC_BOARDS.length];
    const sscGpa = Number((3.0 + ((seq * 7) % 21) * 0.1).toFixed(2));
    const hscGpa = Number((3.0 + ((seq * 11) % 21) * 0.1).toFixed(2));
    rows.push({
      student_id: `AAMS2026${String(seq).padStart(5, '0')}`,
      ssc: {
        board_name: sscBoard,
        roll: String(100000 + seq),
        gpa: Math.min(5.0, sscGpa),
      },
      hsc: {
        board_name: hscBoard,
        roll: String(200000 + seq),
        gpa: Math.min(5.0, hscGpa),
      },
    });
  }
  return rows;
}

async function getCsrfAgent(app: ReturnType<typeof createApp>) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/csrf');
  return { agent, csrfToken: res.body.csrfToken as string };
}

async function registerApplicant(
  app: ReturnType<typeof createApp>,
  email: string,
  fullName = 'Student Applicant'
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
  return { agent, csrfToken };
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

async function uploadAndConfirmJson(
  agent: request.Agent,
  csrfToken: string,
  payload: unknown,
  filename = 'academic-batch.json'
) {
  const buf = Buffer.from(
    typeof payload === 'string' ? payload : JSON.stringify(payload),
    'utf8'
  );
  const validateRes = await agent
    .post('/api/admin/academic-data/validate')
    .set('X-CSRF-Token', csrfToken)
    .attach('file', buf, { filename, contentType: 'application/json' });

  return {
    validateRes,
    confirm: async () => {
      const previewToken = validateRes.body.previewToken as string;
      return agent
        .post('/api/admin/academic-data/confirm')
        .set('X-CSRF-Token', csrfToken)
        .send({ previewToken });
    },
  };
}

describe('Admin Bulk Academic JSON Upload & Student Verification System', () => {
  let tempDir: string;
  let uploadDir: string;
  let testEnv: AppEnv;
  let repos: ServerRepositories;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-academic-test-'));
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
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('1. validates and imports 50 valid student records cleanly into DATA_DIR JSON files', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await loginAdmin(app, testEnv);
    const batch = buildStudentBatch(50);

    const { validateRes, confirm } = await uploadAndConfirmJson(
      agent,
      csrfToken,
      batch,
      'fifty-students.json'
    );

    expect(validateRes.status).toBe(200);
    expect(validateRes.body.totalRecords).toBe(50);
    expect(validateRes.body.validCount).toBe(50);
    expect(validateRes.body.invalidCount).toBe(0);
    expect(validateRes.body.duplicateCount).toBe(0);
    expect(validateRes.body.canImport).toBe(true);

    // Not yet saved before Admin confirmation
    const preStats = await agent.get('/api/admin/academic-data/stats');
    expect(preStats.status).toBe(200);
    expect(preStats.body.totalRecords).toBe(0);

    const confirmRes = await confirm();
    expect(confirmRes.status).toBe(201);
    expect(confirmRes.body.importEntry.importedCount).toBe(50);
    expect(confirmRes.body.totalStoredRecords).toBe(50);

    const storedRaw = await fs.readFile(path.join(tempDir, 'academic_records.json'), 'utf8');
    const stored = JSON.parse(storedRaw) as unknown[];
    expect(stored).toHaveLength(50);

    const historyRaw = await fs.readFile(path.join(tempDir, 'import_history.json'), 'utf8');
    const history = JSON.parse(historyRaw) as Array<{ filename: string; importedCount: number }>;
    expect(history).toHaveLength(1);
    expect(history[0].filename).toBe('fifty-students.json');
    expect(history[0].importedCount).toBe(50);
  });

  it('2. handles 1,000+ records quickly with paginated queries and search', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await loginAdmin(app, testEnv);
    const batch = buildStudentBatch(1200);

    const startMs = Date.now();
    const { validateRes, confirm } = await uploadAndConfirmJson(
      agent,
      csrfToken,
      batch,
      'bulk-1200.json'
    );
    expect(validateRes.status).toBe(200);
    expect(validateRes.body.totalRecords).toBe(1200);
    expect(validateRes.body.validCount).toBe(1200);
    expect(validateRes.body.previewRows.length).toBeLessThanOrEqual(200);

    const confirmRes = await confirm();
    expect(confirmRes.status).toBe(201);
    expect(confirmRes.body.totalStoredRecords).toBe(1200);
    expect(Date.now() - startMs).toBeLessThan(5000);

    const pageRes = await agent.get('/api/admin/academic-data/records?page=2&limit=25');
    expect(pageRes.status).toBe(200);
    expect(pageRes.body.total).toBe(1200);
    expect(pageRes.body.records).toHaveLength(25);
    expect(pageRes.body.totalPages).toBe(48);

    const searchRes = await agent.get('/api/admin/academic-data/records?search=AAMS202600999');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.total).toBe(1);
    expect(searchRes.body.records[0].student_id).toBe('AAMS202600999');
  });

  it('3 & 4 & 7. rejects invalid JSON syntax, non-array roots, missing fields, unsupported boards, numeric rolls, and invalid GPAs', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await loginAdmin(app, testEnv);

    // Invalid JSON syntax
    const badSyntax = await uploadAndConfirmJson(
      agent,
      csrfToken,
      '[{"student_id": "AAMS1",',
      'broken.json'
    );
    expect(badSyntax.validateRes.status).toBe(400);
    expect(badSyntax.validateRes.body.error.code).toBe('INVALID_JSON_SYNTAX');

    // Non-array root
    const nonArray = await uploadAndConfirmJson(
      agent,
      csrfToken,
      { student_id: 'AAMS1' },
      'object.json'
    );
    expect(nonArray.validateRes.status).toBe(400);
    expect(nonArray.validateRes.body.error.code).toBe('INVALID_JSON_STRUCTURE');

    // Detailed row-level errors (invalid GPA, numeric roll, unsupported board, empty student_id)
    const mixed = [
      {
        student_id: '',
        ssc: { board_name: 'Dhaka', roll: '100101', gpa: 5.0 },
        hsc: { board_name: 'Cumilla', roll: '200101', gpa: 5.0 },
      },
      {
        student_id: 'AAMS_NUMERIC_ROLL',
        ssc: { board_name: 'Dhaka', roll: 100102, gpa: 4.5 },
        hsc: { board_name: 'Cumilla', roll: '200102', gpa: 4.5 },
      },
      {
        student_id: 'AAMS_BAD_BOARD',
        ssc: { board_name: 'MarsBoard', roll: '100103', gpa: 4.5 },
        hsc: { board_name: 'Cumilla', roll: '200103', gpa: 4.5 },
      },
      {
        student_id: 'AAMS_BAD_GPA',
        ssc: { board_name: 'Dhaka', roll: '100104', gpa: 5.5 },
        hsc: { board_name: 'Cumilla', roll: '200104', gpa: -0.2 },
      },
      {
        student_id: 'AAMS_STR_GPA',
        ssc: { board_name: 'Dhaka', roll: '100105', gpa: '5.0' },
        hsc: { board_name: 'Cumilla', roll: '200105', gpa: 4.8 },
      },
    ];

    const invalidBatch = await uploadAndConfirmJson(agent, csrfToken, mixed, 'invalid-rows.json');
    expect(invalidBatch.validateRes.status).toBe(200);
    expect(invalidBatch.validateRes.body.totalRecords).toBe(5);
    expect(invalidBatch.validateRes.body.validCount).toBe(0);
    expect(invalidBatch.validateRes.body.invalidCount).toBe(5);
    expect(invalidBatch.validateRes.body.canImport).toBe(false);
    expect(invalidBatch.validateRes.body.errors).toHaveLength(5);
    expect(invalidBatch.validateRes.body.errors[0].recordNumber).toBe(1);
    expect(invalidBatch.validateRes.body.errors[3].recordNumber).toBe(4);
  });

  it('5 & 6 & 8 & 9. detects duplicate student_ids and SSC/HSC records within upload and merges subsequent batches safely without overwriting', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await loginAdmin(app, testEnv);

    const firstFile = [
      {
        student_id: 'AAMS2026001',
        ssc: { board_name: 'Dhaka', roll: '100137', gpa: 5.0 },
        hsc: { board_name: 'Cumilla', roll: '200173', gpa: 5.0 },
      },
      {
        student_id: 'AAMS2026001', // duplicate student_id in-file
        ssc: { board_name: 'Rajshahi', roll: '100199', gpa: 4.2 },
        hsc: { board_name: 'Sylhet', roll: '200199', gpa: 4.3 },
      },
      {
        student_id: 'AAMS2026002',
        ssc: { board_name: 'Dhaka', roll: '100137', gpa: 4.9 }, // duplicate SSC roll+board
        hsc: { board_name: 'Chattogram', roll: '200174', gpa: 4.8 },
      },
    ];

    const res1 = await uploadAndConfirmJson(agent, csrfToken, firstFile, 'first.json');
    expect(res1.validateRes.status).toBe(200);
    expect(res1.validateRes.body.validCount).toBe(1);
    expect(res1.validateRes.body.duplicateCount).toBe(2);

    const confirm1 = await res1.confirm();
    expect(confirm1.status).toBe(201);
    expect(confirm1.body.totalStoredRecords).toBe(1);

    // Re-uploading exact same dataset -> all flagged duplicate, 0 overwritten
    const replay = await uploadAndConfirmJson(agent, csrfToken, [firstFile[0]], 'replay.json');
    expect(replay.validateRes.body.validCount).toBe(0);
    expect(replay.validateRes.body.duplicateCount).toBe(1);
    expect(replay.validateRes.body.canImport).toBe(false);

    // Second dataset merges cleanly without losing first record
    const secondFile = [
      {
        student_id: 'AAMS2026003',
        ssc: { board_name: 'Chattogram', roll: '100138', gpa: 4.5 },
        hsc: { board_name: 'Dhaka', roll: '200174', gpa: 4.2 },
      },
    ];
    const res2 = await uploadAndConfirmJson(agent, csrfToken, secondFile, 'second.json');
    expect(res2.validateRes.body.validCount).toBe(1);
    const confirm2 = await res2.confirm();
    expect(confirm2.status).toBe(201);
    expect(confirm2.body.totalStoredRecords).toBe(2);

    const stored = JSON.parse(
      await fs.readFile(path.join(tempDir, 'academic_records.json'), 'utf8')
    ) as Array<{ student_id: string }>;
    expect(stored.map((s) => s.student_id)).toEqual(['AAMS2026001', 'AAMS2026003']);
  });

  it('10, 11, 12, 13. verifies valid students, rejects mismatched roll/board/GPA, and enforces backend-verified eligibility', async () => {
    const app = createApp({ env: testEnv, repos });
    const admin = await loginAdmin(app, testEnv);

    const dataset: AcademicDatasetInput[] = [
      {
        student_id: 'AAMS2026001',
        ssc: { board_name: 'Dhaka', roll: '100137', gpa: 5.0 },
        hsc: { board_name: 'Cumilla', roll: '200173', gpa: 5.0 },
      },
      {
        student_id: 'AAMS2026002',
        ssc: { board_name: 'Chattogram', roll: '100138', gpa: 3.1 },
        hsc: { board_name: 'Dhaka', roll: '200174', gpa: 3.1 },
      },
    ];

    const upload = await uploadAndConfirmJson(admin.agent, admin.csrfToken, dataset);
    expect((await upload.confirm()).status).toBe(201);

    const student = await registerApplicant(app, 'verified.student@example.com');

    // Cannot evaluate eligibility before verification
    const unverifiedEval = await student.agent
      .post('/api/applicant/eligibility/evaluate')
      .set('X-CSRF-Token', student.csrfToken)
      .send({});
    expect(unverifiedEval.status).toBe(409);
    expect(unverifiedEval.body.error.code).toBe('ACADEMIC_VERIFICATION_REQUIRED');

    // Scenario 11: Incorrect SSC roll
    const badSscRoll = await student.agent
      .post('/api/applicant/academic-verification/verify')
      .set('X-CSRF-Token', student.csrfToken)
      .send({
        sscBoard: 'Dhaka',
        sscRoll: '999999',
        sscGpa: 5.0,
        hscBoard: 'Cumilla',
        hscRoll: '200173',
        hscGpa: 5.0,
      });
    expect(badSscRoll.status).toBe(400);
    expect(badSscRoll.body.error.code).toBe('VERIFICATION_MISMATCH');

    // Scenario 12: Incorrect HSC board
    const badHscBoard = await student.agent
      .post('/api/applicant/academic-verification/verify')
      .set('X-CSRF-Token', student.csrfToken)
      .send({
        sscBoard: 'Dhaka',
        sscRoll: '100137',
        sscGpa: 5.0,
        hscBoard: 'Sylhet',
        hscRoll: '200173',
        hscGpa: 5.0,
      });
    expect(badHscBoard.status).toBe(400);
    expect(badHscBoard.body.error.code).toBe('VERIFICATION_MISMATCH');

    // Scenario 13: Mismatched GPA
    const badGpa = await student.agent
      .post('/api/applicant/academic-verification/verify')
      .set('X-CSRF-Token', student.csrfToken)
      .send({
        sscBoard: 'Dhaka',
        sscRoll: '100137',
        sscGpa: 4.9,
        hscBoard: 'Cumilla',
        hscRoll: '200173',
        hscGpa: 5.0,
      });
    expect(badGpa.status).toBe(400);
    expect(badGpa.body.error.code).toBe('GPA_MISMATCH');

    // Scenario 10: Valid details succeed and unlock backend eligibility evaluation
    const okVerify = await student.agent
      .post('/api/applicant/academic-verification/verify')
      .set('X-CSRF-Token', student.csrfToken)
      .send({
        sscBoard: 'Dhaka',
        sscRoll: '100137',
        sscGpa: 5.0,
        hscBoard: 'Cumilla',
        hscRoll: '200173',
        hscGpa: 5.0,
        hscGroup: 'SCIENCE',
      });
    expect(okVerify.status).toBe(200);
    expect(okVerify.body.verified).toBe(true);
    expect(okVerify.body.verification.student_id).toBe('AAMS2026001');

    const evalRes = await student.agent
      .post('/api/applicant/eligibility/evaluate')
      .set('X-CSRF-Token', student.csrfToken)
      .send({});
    expect(evalRes.status).toBe(200);
    expect(evalRes.body.verified).toBe(true);
    expect(evalRes.body.results.length).toBeGreaterThanOrEqual(3);
    const unitA = evalRes.body.results.find(
      (r: { program: { unitCode: string } }) => r.program.unitCode === 'A'
    );
    expect(unitA.eligible).toBe(true);

    // Public verification check without login also verifies GPAs and evaluates eligibility accurately
    const pubCsrf = await getCsrfAgent(app);
    const pubLowGpa = await pubCsrf.agent
      .post('/api/eligibility/verify')
      .set('X-CSRF-Token', pubCsrf.csrfToken)
      .send({
        sscBoard: 'Chattogram',
        sscRoll: '100138',
        sscGpa: 3.1,
        hscBoard: 'Dhaka',
        hscRoll: '200174',
        hscGpa: 3.1,
        hscGroup: 'HUMANITIES',
      });
    expect(pubLowGpa.status).toBe(200);
    expect(pubLowGpa.body.verified).toBe(true);
    const pubUnitA = pubLowGpa.body.results.find(
      (r: { program: { unitCode: string } }) => r.program.unitCode === 'A'
    );
    expect(pubUnitA.eligible).toBe(false);
  });

  it('14 & 16. blocks non-admin and unauthenticated access to upload/records and rejects non-json files & exposes no data files', async () => {
    const app = createApp({ env: testEnv, repos });
    const student = await registerApplicant(app, 'nonadmin@example.com');

    const nonAdminUpload = await uploadAndConfirmJson(
      student.agent,
      student.csrfToken,
      buildStudentBatch(1)
    );
    expect(nonAdminUpload.validateRes.status).toBe(403);

    const nonAdminStats = await student.agent.get('/api/admin/academic-data/stats');
    expect(nonAdminStats.status).toBe(403);

    const unauthStats = await request(app).get('/api/admin/academic-data/stats');
    expect(unauthStats.status).toBe(401);

    // Data files must never be exposed publicly
    const leaked = await request(app).get('/academic_records.json');
    expect(leaked.status).toBe(404);

    // Reject non-json file extension
    const admin = await loginAdmin(app, testEnv);
    const txtRes = await admin.agent
      .post('/api/admin/academic-data/validate')
      .set('X-CSRF-Token', admin.csrfToken)
      .attach('file', Buffer.from('[]', 'utf8'), {
        filename: 'students.txt',
        contentType: 'text/plain',
      });
    expect(txtRes.status).toBe(400);
    expect(txtRes.body.error.code).toBe('INVALID_FILE_TYPE');
  });

  it('15. persists imported academic_records.json and import_history.json across server restarts', async () => {
    const app1 = createApp({ env: testEnv, repos });
    const admin = await loginAdmin(app1, testEnv);
    const upload = await uploadAndConfirmJson(
      admin.agent,
      admin.csrfToken,
      [
        {
          student_id: 'AAMS_PERSIST_01',
          ssc: { board_name: 'Sylhet', roll: '112233', gpa: 4.8 },
          hsc: { board_name: 'Cumilla', roll: '223344', gpa: 4.9 },
        },
      ],
      'persist.json'
    );
    expect((await upload.confirm()).status).toBe(201);

    // Simulate complete backend restart using fresh repos + fresh Express app reading same DATA_DIR
    const restartedRepos = createRepositories(new JsonStore(tempDir));
    const app2 = createApp({ env: testEnv, repos: restartedRepos });
    const admin2 = await loginAdmin(app2, testEnv);

    const statsAfterRestart = await admin2.agent.get('/api/admin/academic-data/stats');
    expect(statsAfterRestart.status).toBe(200);
    expect(statsAfterRestart.body.totalRecords).toBe(1);
    expect(statsAfterRestart.body.totalImports).toBe(1);

    const statusPublic = await request(app2).get('/api/eligibility/status');
    expect(statusPublic.status).toBe(200);
    expect(statusPublic.body.academicDatasetCount).toBe(1);

    const pubCsrf = await getCsrfAgent(app2);
    const verifyRes = await pubCsrf.agent
      .post('/api/eligibility/verify')
      .set('X-CSRF-Token', pubCsrf.csrfToken)
      .send({
        sscBoard: 'Sylhet',
        sscRoll: '112233',
        sscGpa: 4.8,
        hscBoard: 'Cumilla',
        hscRoll: '223344',
        hscGpa: 4.9,
      });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);
    expect(verifyRes.body.verification.student_id).toBe('AAMS_PERSIST_01');
  });
});
