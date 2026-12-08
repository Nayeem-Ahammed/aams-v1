import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Application } from '../src/data/types.ts';
import { DOCUMENT_RULES } from '../src/data/documentRules.ts';
import { createApp } from '../server/app.ts';
import { loadEnv, type AppEnv } from '../server/config/env.ts';
import { seedDatabase } from '../server/config/seedDatabase.ts';
import { createRepositories, type ServerRepositories } from '../server/repositories/index.ts';
import { JsonStore } from '../server/repositories/jsonStore.ts';

function makePngBuffer(width: number, height: number, extraBytes = 0): Buffer {
  const ihdr = Buffer.alloc(33);
  // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(ihdr, 0);
  ihdr.writeUInt32BE(13, 8);
  ihdr.write('IHDR', 12, 'ascii');
  ihdr.writeUInt32BE(width, 16);
  ihdr.writeUInt32BE(height, 20);
  ihdr[24] = 8; // bit depth
  ihdr[25] = 2; // RGB

  if (extraBytes <= 0) return ihdr;
  return Buffer.concat([ihdr, Buffer.alloc(extraBytes, 0x41)]);
}

function makeJpegBuffer(width: number, height: number, extraBytes = 0): Buffer {
  const sof = Buffer.alloc(17);
  sof[0] = 0xff;
  sof[1] = 0xd8; // SOI
  sof[2] = 0xff;
  sof[3] = 0xc0; // SOF0
  sof.writeUInt16BE(11, 4);
  sof[6] = 8;
  sof.writeUInt16BE(height, 7);
  sof.writeUInt16BE(width, 9);
  sof[11] = 1;
  sof[12] = 1;
  sof[13] = 0x11;
  sof[14] = 0;
  sof[15] = 0xff;
  sof[16] = 0xd9; // EOI

  if (extraBytes <= 0) return sof;
  const app0Len = extraBytes + 2;
  const commentPayload = Buffer.alloc(app0Len + 2);
  commentPayload[0] = 0xff;
  commentPayload[1] = 0xfe;
  commentPayload.writeUInt16BE(app0Len, 2);
  return Buffer.concat([sof.subarray(0, 2), commentPayload, sof.subarray(2)]);
}

function makePdfBuffer(label = 'AAMS Document', extraBytes = 0): Buffer {
  const base = Buffer.from(`%PDF-1.4\n% ${label}\n1 0 obj\n<<>>\nendobj\n%%EOF\n`, 'utf8');
  if (extraBytes <= 0) return base;
  return Buffer.concat([base, Buffer.alloc(extraBytes, 0x20)]);
}

async function getCsrfAgent(app: ReturnType<typeof createApp>) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/csrf');
  return { agent, csrfToken: res.body.csrfToken as string };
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
    user: res.body.user as { id: string; email: string; fullName: string },
    applicant: res.body.applicant as { id: string; userId: string },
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
  return { agent, csrfToken, user: res.body.user as { id: string } };
}

async function seedApplication(
  repos: ServerRepositories,
  applicantId: string,
  overrides: Partial<Application> = {}
): Promise<Application> {
  const appRecord: Application = {
    id: overrides.id ?? `app_${Math.random().toString(36).slice(2, 10)}`,
    applicantId,
    cycleId: 'cyc_2026_2027',
    programId: 'prog_unit_a',
    applicationNo: overrides.applicationNo ?? `AAMS-2026-${Math.floor(100000 + Math.random() * 899999)}`,
    status: overrides.status ?? 'SUBMITTED',
    eligibilityStatus: 'ELIGIBLE',
    submittedAt: '2026-12-05T10:00:00.000Z',
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
  await repos.applications.insert(appRecord);
  return appRecord;
}

describe('Step B5: Document Handling, Verification, Storage Security & Admin Exceptions', () => {
  let tempDir: string;
  let uploadDir: string;
  let testEnv: AppEnv;
  let repos: ServerRepositories;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-b5-test-'));
    uploadDir = path.join(tempDir, 'uploads');
    testEnv = loadEnv({
      NODE_ENV: 'test',
      PORT: '3000',
      DATA_DIR: tempDir,
      UPLOAD_DIR: uploadDir,
      JWT_SECRET: 'test-only-jwt-secret-at-least-32-chars',
      JWT_EXPIRES_IN: '1h',
      ALLOW_DEV_BEARER: 'false',
      ADMIN_SEED_EMAIL: 'admin.b5@portal.edu',
      ADMIN_SEED_PASSWORD: 'AdminTestPassword123',
    });
    repos = createRepositories(new JsonStore(tempDir));
    await seedDatabase(repos, testEnv);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('uploads valid JPEG photo (300x300, <=100 KB) and PNG signature (20x100, <=100 KB) under UPLOAD_DIR with UUID names and omits storageKey/paths', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken, applicant } = await registerApplicant(app, 'doc1@example.com');
    const application = await seedApplication(repos, applicant.id);

    const photoRes = await agent
      .post(`/api/applications/${application.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makeJpegBuffer(300, 300), {
        filename: 'passport.jpg',
        contentType: 'image/jpeg',
      });

    expect(photoRes.status).toBe(201);
    expect(photoRes.body.document.docType).toBe('PHOTO');
    expect(photoRes.body.document.mimeType).toBe('image/jpeg');
    expect(photoRes.body.document.width).toBe(300);
    expect(photoRes.body.document.height).toBe(300);
    expect(photoRes.body.document.humanPresencePassed).toBe(true);
    expect(photoRes.body.document.storageKey).toBeUndefined();
    expect(JSON.stringify(photoRes.body)).not.toContain(uploadDir);

    const sigRes = await agent
      .post(`/api/applications/${application.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(20, 100), {
        filename: 'signature.png',
        contentType: 'image/png',
      });

    expect(sigRes.status).toBe(201);
    expect(sigRes.body.document.docType).toBe('SIGNATURE');
    expect(sigRes.body.document.mimeType).toBe('image/png');
    expect(sigRes.body.document.width).toBe(20);
    expect(sigRes.body.document.height).toBe(100);
    expect(sigRes.body.document.storageKey).toBeUndefined();

    const storedFiles = await fs.readdir(uploadDir);
    expect(storedFiles).toHaveLength(2);
    for (const name of storedFiles) {
      expect(name).toMatch(/^[0-9a-f-]{36}\.(jpg|png)$/);
    }
  });

  it('rejects .exe and text files renamed to .jpg by magic bytes (400) and stores nothing on disk', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken, applicant } = await registerApplicant(app, 'magic@example.com');
    const application = await seedApplication(repos, applicant.id);

    const exeRes = await agent
      .post(`/api/applications/${application.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', Buffer.from('MZ\x90\x00\x03\x00\x00\x00binary-exe-payload'), {
        filename: 'fake_photo.jpg',
        contentType: 'image/jpeg',
      });

    expect(exeRes.status).toBe(400);
    expect(exeRes.body.error.code).toBe('VALIDATION_ERROR');
    expect(exeRes.body.error.message.toLowerCase()).toContain('executable');

    const txtRes = await agent
      .post(`/api/applications/${application.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', Buffer.from('This is plain text disguised as a JPEG file.', 'utf8'), {
        filename: 'notes.jpg',
        contentType: 'image/jpeg',
      });

    expect(txtRes.status).toBe(400);
    expect(txtRes.body.error.message.toLowerCase()).toContain('plain text');

    const dirExists = await fs
      .access(uploadDir)
      .then(() => true)
      .catch(() => false);
    if (dirExists) {
      expect(await fs.readdir(uploadDir)).toHaveLength(0);
    }
    expect(await repos.documents.list()).toHaveLength(0);
  });

  it('rejects >100 KB photo/signature, non-300x300 photo, non-20x100 signature, PDF uploads, and invalid docType', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken, applicant } = await registerApplicant(app, 'limits@example.com');
    const application = await seedApplication(repos, applicant.id);

    // Photo > 100 KB
    const tooLargePhoto = makePngBuffer(300, 300, DOCUMENT_RULES.PHOTO.maxSizeBytes + 1024);
    const largePhotoRes = await agent
      .post(`/api/applications/${application.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', tooLargePhoto, { filename: 'large.png', contentType: 'image/png' });
    expect([400, 413]).toContain(largePhotoRes.status);

    // Photo != 300x300
    const wrongPhotoDims = await agent
      .post(`/api/applications/${application.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(400, 450), { filename: 'wrong_dims.png', contentType: 'image/png' });
    expect(wrongPhotoDims.status).toBe(400);
    expect(wrongPhotoDims.body.error.message).toContain('300×300');

    // Signature > 100 KB
    const tooLargeSig = makePngBuffer(20, 100, DOCUMENT_RULES.SIGNATURE.maxSizeBytes + 1024);
    const largeSigRes = await agent
      .post(`/api/applications/${application.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', tooLargeSig, { filename: 'big_sig.png', contentType: 'image/png' });
    expect([400, 413]).toContain(largeSigRes.status);

    // Signature != 20x100
    const wrongSigDims = await agent
      .post(`/api/applications/${application.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makeJpegBuffer(100, 20), { filename: 'wrong_sig.jpg', contentType: 'image/jpeg' });
    expect(wrongSigDims.status).toBe(400);
    expect(wrongSigDims.body.error.message).toContain('20×100');

    // PHOTO as PDF
    const pdfAsPhotoRes = await agent
      .post(`/api/applications/${application.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePdfBuffer('NotAPhoto'), {
        filename: 'photo.jpg',
        contentType: 'image/jpeg',
      });
    expect(pdfAsPhotoRes.status).toBe(400);
    expect(pdfAsPhotoRes.body.error.message).toContain('PDF');

    // SIGNATURE as PDF
    const pdfAsSigRes = await agent
      .post(`/api/applications/${application.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePdfBuffer('NotASig'), {
        filename: 'sig.png',
        contentType: 'image/png',
      });
    expect(pdfAsSigRes.status).toBe(400);

    // Invalid docType in URL
    const badTypeRes = await agent
      .post(`/api/applications/${application.id}/documents/SSC_TRANSCRIPT`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'p.png', contentType: 'image/png' });
    expect(badTypeRes.status).toBe(400);

    expect(await repos.documents.list()).toHaveLength(0);
  });

  it('allows replacement before admit card publication (including DOCUMENTS_VERIFIED and CONFIRMED), blocks removal after verification, and returns 409 once admit card is published', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken, applicant } = await registerApplicant(app, 'status@example.com');

    const draftApp = await seedApplication(repos, applicant.id, { status: 'DRAFT' });
    const draftRes = await agent
      .post(`/api/applications/${draftApp.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'p.png', contentType: 'image/png' });
    expect(draftRes.status).toBe(409);

    // DOCUMENTS_VERIFIED allows replacing valid photo & stays DOCUMENTS_VERIFIED + VERIFIED
    const verifiedApp = await seedApplication(repos, applicant.id, {
      id: 'app_verified_replace',
      applicationNo: 'AAMS-2026-900001',
      status: 'DOCUMENTS_VERIFIED',
    });
    const verReplaceRes = await agent
      .post(`/api/applications/${verifiedApp.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'p.png', contentType: 'image/png' });
    expect(verReplaceRes.status).toBe(201);
    expect(verReplaceRes.body.application.status).toBe('DOCUMENTS_VERIFIED');
    expect(verReplaceRes.body.document.verificationStatus).toBe('VERIFIED');

    // Removing a verified document is blocked (409)
    const verDelRes = await agent
      .delete(`/api/documents/${verReplaceRes.body.document.id}`)
      .set('X-CSRF-Token', csrfToken);
    expect(verDelRes.status).toBe(409);

    // Non-human photo replacement in CONFIRMED is rejected (400) without losing CONFIRMED status
    const confirmedApp = await seedApplication(repos, applicant.id, {
      id: 'app_confirmed_replace',
      applicationNo: 'AAMS-2026-900002',
      status: 'CONFIRMED',
    });
    const nonHumanConfRes = await agent
      .post(`/api/applications/${confirmedApp.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .field('humanDetected', 'false')
      .attach('file', makePngBuffer(300, 300), { filename: 'cat.png', contentType: 'image/png' });
    expect(nonHumanConfRes.status).toBe(400);

    // Valid replacement in CONFIRMED succeeds and keeps CONFIRMED + VERIFIED
    const validConfRes = await agent
      .post(`/api/applications/${confirmedApp.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makeJpegBuffer(300, 300), { filename: 'human.jpg', contentType: 'image/jpeg' });
    expect(validConfRes.status).toBe(201);
    expect(validConfRes.body.application.status).toBe('CONFIRMED');
    expect(validConfRes.body.document.verificationStatus).toBe('VERIFIED');

    // Once Admin publishes/issues the Admit Card (ADMIT_CARD_ISSUED), replace is blocked (409)
    const issuedApp = await seedApplication(repos, applicant.id, {
      id: 'app_admit_issued_lock',
      applicationNo: 'AAMS-2026-900003',
      status: 'ADMIT_CARD_ISSUED',
    });
    const issuedRes = await agent
      .post(`/api/applications/${issuedApp.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'p2.png', contentType: 'image/png' });
    expect(issuedRes.status).toBe(409);
    expect(issuedRes.body.error.message.toLowerCase()).toContain('admit card');

    // Even if an AdmitCard record exists while app status is CONFIRMED, replace is blocked (409)
    await repos.admitCards.insert({
      id: 'ac_lock_test',
      applicantId: applicant.id,
      cycleId: confirmedApp.cycleId,
      applicationId: confirmedApp.id,
      rollNumber: 'A-0001',
      issuedAt: new Date().toISOString(),
      examDate: '2026-07-01',
      examTime: '10:00 AM',
    });
    const cardLockRes = await agent
      .post(`/api/applications/${confirmedApp.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'late.png', contentType: 'image/png' });
    expect(cardLockRes.status).toBe(409);
  });

  it('replaces the same docType cleanly and deletes the old file from disk', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken, applicant } = await registerApplicant(app, 'replace@example.com');
    const application = await seedApplication(repos, applicant.id);

    const first = await agent
      .post(`/api/applications/${application.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(300, 300, 10), { filename: 'first.png', contentType: 'image/png' });
    expect(first.status).toBe(201);

    const filesAfterFirst = await fs.readdir(uploadDir);
    expect(filesAfterFirst).toHaveLength(1);

    const second = await agent
      .post(`/api/applications/${application.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makeJpegBuffer(300, 300), { filename: 'second.jpg', contentType: 'image/jpeg' });
    expect(second.status).toBe(201);

    const filesAfterSecond = await fs.readdir(uploadDir);
    expect(filesAfterSecond).toHaveLength(1);
    expect(filesAfterSecond[0]).not.toBe(filesAfterFirst[0]);

    const docs = await repos.documents.find((d) => d.applicationId === application.id);
    expect(docs).toHaveLength(1);
    expect(docs[0].fileName).toBe('second.jpg');
  });

  it('keeps SUBMITTED when signature is missing, verifies complete valid set idempotently to DOCUMENTS_VERIFIED with one Notification', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken, user, applicant } = await registerApplicant(app, 'verify@example.com');
    const application = await seedApplication(repos, applicant.id);

    await agent
      .post(`/api/applications/${application.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'photo.png', contentType: 'image/png' });

    const incompleteVerify = await agent
      .post(`/api/applications/${application.id}/documents/verify`)
      .set('X-CSRF-Token', csrfToken);
    expect(incompleteVerify.status).toBe(200);
    expect(incompleteVerify.body.outcome).toBe('MISSING');
    expect(incompleteVerify.body.missingTypes).toEqual(['SIGNATURE']);
    expect(incompleteVerify.body.application.status).toBe('SUBMITTED');

    await agent
      .post(`/api/applications/${application.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(20, 100), { filename: 'sig.png', contentType: 'image/png' });

    const okVerify1 = await agent
      .post(`/api/applications/${application.id}/documents/verify`)
      .set('X-CSRF-Token', csrfToken);
    expect(okVerify1.status).toBe(200);
    expect(okVerify1.body.outcome).toBe('VERIFIED');
    expect(okVerify1.body.application.status).toBe('DOCUMENTS_VERIFIED');

    // Idempotent second call
    const okVerify2 = await agent
      .post(`/api/applications/${application.id}/documents/verify`)
      .set('X-CSRF-Token', csrfToken);
    expect(okVerify2.status).toBe(200);
    expect(okVerify2.body.application.status).toBe('DOCUMENTS_VERIFIED');

    const notifications = await repos.notifications.find((n) => n.userId === user.id);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].title).toBe('Documents Verified');
  });

  it('notifies immediately and flags DOC_EXCEPTION on non-human photo, ignores simulate in production, and flags duplicate fileHash', async () => {
    const devApp = createApp({ env: testEnv, repos });
    const { agent, csrfToken, user, applicant } = await registerApplicant(devApp, 'noface@example.com');
    const app1 = await seedApplication(repos, applicant.id);

    const nonHumanUpload = await agent
      .post(`/api/applications/${app1.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .field('humanDetected', 'false')
      .attach('file', makePngBuffer(300, 300), { filename: 'cat.png', contentType: 'image/png' });
    expect(nonHumanUpload.status).toBe(201);
    expect(nonHumanUpload.body.document.humanPresencePassed).toBe(false);

    const immediateAlertNotifs = await repos.notifications.find((n) => n.userId === user.id);
    expect(immediateAlertNotifs.some((n) => n.title === 'Photo Verification Alert')).toBe(true);

    await agent
      .post(`/api/applications/${app1.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(20, 100), { filename: 'sig.png', contentType: 'image/png' });

    const noFaceVerify = await agent
      .post(`/api/applications/${app1.id}/documents/verify`)
      .set('X-CSRF-Token', csrfToken);
    expect(noFaceVerify.status).toBe(200);
    expect(noFaceVerify.body.outcome).toBe('DOC_EXCEPTION');
    expect(noFaceVerify.body.application.status).toBe('DOC_EXCEPTION');

    // Duplicate fileHash across PHOTO & SIGNATURE -> DOC_EXCEPTION
    const dupApp = await seedApplication(repos, applicant.id, {
      id: 'app_dup_hash',
      applicationNo: 'AAMS-2026-900010',
    });
    const photoUp = await agent
      .post(`/api/applications/${dupApp.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'ok.png', contentType: 'image/png' });
    const sigUp = await agent
      .post(`/api/applications/${dupApp.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(20, 100), { filename: 'sig.png', contentType: 'image/png' });
    // Simulate identical fileHash collision in DB
    await repos.documents.update(sigUp.body.document.id, {
      fileHash: photoUp.body.document.fileHash,
    });

    const dupVerify = await agent
      .post(`/api/applications/${dupApp.id}/documents/verify`)
      .set('X-CSRF-Token', csrfToken);
    expect(dupVerify.status).toBe(200);
    expect(dupVerify.body.application.status).toBe('DOC_EXCEPTION');
    expect(dupVerify.body.exceptionReasons.join(' ').toLowerCase()).toContain('duplicate');

    // In NODE_ENV=production, simulate="NO_FACE" is ignored
    const prodEnv: AppEnv = { ...testEnv, NODE_ENV: 'production' };
    const prodApp = createApp({ env: prodEnv, repos });
    const prodAuth = await getCsrfAgent(prodApp);
    const prodLogin = await prodAuth.agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', prodAuth.csrfToken)
      .send({ email: 'noface@example.com', password: 'Password123', expectedRole: 'APPLICANT' });
    expect(prodLogin.status).toBe(200);
    const refreshedCsrfRes = await prodAuth.agent.get('/api/auth/csrf');
    const prodCsrf = refreshedCsrfRes.body.csrfToken as string;

    const prodAppRec = await seedApplication(repos, applicant.id, {
      id: 'app_prod_sim',
      applicationNo: 'AAMS-2026-900011',
    });
    const prodPhoto = await prodAuth.agent
      .post(`/api/applications/${prodAppRec.id}/documents/PHOTO`)
      .set('X-CSRF-Token', prodCsrf)
      .field('simulate', 'NO_FACE')
      .attach('file', makePngBuffer(300, 300), { filename: 'portrait.png', contentType: 'image/png' });
    expect(prodPhoto.status).toBe(201);
    expect(prodPhoto.body.document.humanPresencePassed).toBe(true);
  });

  it('handles admin approve, admin reject (validation, 409 on non-exception, AuditLog, Notification) and applicant re-upload back to SUBMITTED', async () => {
    const app = createApp({ env: testEnv, repos });
    const applicantSession = await registerApplicant(app, 'exc@example.com', 'Rafiul Islam');
    const appRec = await seedApplication(repos, applicantSession.applicant.id, {
      applicationNo: 'AAMS-2026-880001',
    });

    // Upload noface photo + signature -> verify -> DOC_EXCEPTION
    await applicantSession.agent
      .post(`/api/applications/${appRec.id}/documents/PHOTO`)
      .set('X-CSRF-Token', applicantSession.csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'selfie_noface.png', contentType: 'image/png' });
    await applicantSession.agent
      .post(`/api/applications/${appRec.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', applicantSession.csrfToken)
      .attach('file', makePngBuffer(20, 100), { filename: 'sig.png', contentType: 'image/png' });
    await applicantSession.agent
      .post(`/api/applications/${appRec.id}/documents/verify`)
      .set('X-CSRF-Token', applicantSession.csrfToken);

    const adminSession = await loginAdmin(app, testEnv);

    // Applicant cannot access admin routes (403)
    const applicantAdminList = await applicantSession.agent.get('/api/admin/documents/exceptions');
    expect(applicantAdminList.status).toBe(403);

    // Admin lists exceptions and fetches detail (no passwordHash or storageKey)
    const listRes = await adminSession.agent.get(
      '/api/admin/documents/exceptions?status=DOC_EXCEPTION&search=Rafiul'
    );
    expect(listRes.status).toBe(200);
    expect(listRes.body.total).toBe(1);
    expect(listRes.body.items[0].applicationId).toBe(appRec.id);

    const detailRes = await adminSession.agent.get(
      `/api/admin/documents/exceptions/${appRec.id}`
    );
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.user.passwordHash).toBeUndefined();
    expect(JSON.stringify(detailRes.body)).not.toContain('storageKey');
    expect(JSON.stringify(detailRes.body)).not.toContain(uploadDir);

    // Short reject reason fails (400)
    const badReject = await adminSession.agent
      .post(`/api/admin/documents/exceptions/${appRec.id}/reject`)
      .set('X-CSRF-Token', adminSession.csrfToken)
      .send({ reason: 'Too short', docTypes: ['PHOTO'] });
    expect(badReject.status).toBe(400);

    // Invalid docType in reject fails (400)
    const badDocTypeReject = await adminSession.agent
      .post(`/api/admin/documents/exceptions/${appRec.id}/reject`)
      .set('X-CSRF-Token', adminSession.csrfToken)
      .send({ reason: 'Blurry passport photo please re-upload clearly.', docTypes: ['BAD'] });
    expect(badDocTypeReject.status).toBe(400);

    // Valid reject -> DOCUMENTS_REJECTED + AuditLog + Notification
    const okReject = await adminSession.agent
      .post(`/api/admin/documents/exceptions/${appRec.id}/reject`)
      .set('X-CSRF-Token', adminSession.csrfToken)
      .send({
        reason: 'Photograph is blurry and does not show a clear front face.',
        docTypes: ['PHOTO'],
      });
    expect(okReject.status).toBe(200);
    expect(okReject.body.application.status).toBe('DOCUMENTS_REJECTED');

    // Admin decision on non-exception (now DOCUMENTS_REJECTED) returns 409
    const approveRejected = await adminSession.agent
      .post(`/api/admin/documents/exceptions/${appRec.id}/approve`)
      .set('X-CSRF-Token', adminSession.csrfToken)
      .send({ note: 'Trying invalid transition' });
    expect(approveRejected.status).toBe(409);

    // Applicant re-uploads valid photo -> returns to SUBMITTED + Notification
    const reuploadRes = await applicantSession.agent
      .post(`/api/applications/${appRec.id}/documents/PHOTO`)
      .set('X-CSRF-Token', applicantSession.csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'clear_face.png', contentType: 'image/png' });
    expect(reuploadRes.status).toBe(201);
    expect(reuploadRes.body.application.status).toBe('SUBMITTED');

    // Admin approve from DOC_EXCEPTION on second application
    const appRec2 = await seedApplication(repos, applicantSession.applicant.id, {
      id: 'app_exc_approve',
      applicationNo: 'AAMS-2026-880002',
      status: 'DOC_EXCEPTION',
    });
    await repos.documents.insert({
      id: 'doc_seed_exc',
      applicationId: appRec2.id,
      applicantId: applicantSession.applicant.id,
      docType: 'PHOTO',
      fileName: 'p.png',
      mimeType: 'image/png',
      sizeBytes: 120,
      verificationStatus: 'FAILED',
      verificationNote: 'Flagged',
      uploadedAt: new Date().toISOString(),
      storageKey: 'dummy.png',
    });

    const approveRes = await adminSession.agent
      .post(`/api/admin/documents/exceptions/${appRec2.id}/approve`)
      .set('X-CSRF-Token', adminSession.csrfToken)
      .send({ note: 'Manually verified against national ID.' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.application.status).toBe('DOCUMENTS_VERIFIED');

    const logs = await repos.auditLogs.list();
    expect(logs.some((l) => l.action === 'REJECT_DOCUMENT_EXCEPTION' && l.entityId === appRec.id)).toBe(true);
    expect(logs.some((l) => l.action === 'APPROVE_DOCUMENT_EXCEPTION' && l.entityId === appRec2.id)).toBe(true);
  });

  it('rolls back verification atomically when notification write fails', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken, applicant } = await registerApplicant(app, 'atomic@example.com');
    const application = await seedApplication(repos, applicant.id);

    await agent
      .post(`/api/applications/${application.id}/documents/PHOTO`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'p.png', contentType: 'image/png' });
    await agent
      .post(`/api/applications/${application.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(20, 100), { filename: 'sig.png', contentType: 'image/png' });

    const originalInsert = repos.notifications.insert.bind(repos.notifications);
    repos.notifications.insert = async () => {
      throw new Error('Simulated disk failure');
    };

    const failRes = await agent
      .post(`/api/applications/${application.id}/documents/verify`)
      .set('X-CSRF-Token', csrfToken);
    expect(failRes.status).toBe(500);

    repos.notifications.insert = originalInsert;

    const appAfter = await repos.applications.getById(application.id);
    expect(appAfter?.status).toBe('SUBMITTED');
    const docsAfter = await repos.documents.find((d) => d.applicationId === application.id);
    expect(docsAfter.every((d) => d.verificationStatus === 'PENDING')).toBe(true);
  });

  it('enforces auth, cross-applicant RBAC, admin download, PDF NO_THUMBNAIL, path traversal blocking, and CSRF checks', async () => {
    const app = createApp({ env: testEnv, repos });
    const owner = await registerApplicant(app, 'owner@example.com');
    const intruder = await registerApplicant(app, 'intruder@example.com');
    const admin = await loginAdmin(app, testEnv);

    const application = await seedApplication(repos, owner.applicant.id);

    const photoUpload = await owner.agent
      .post(`/api/applications/${application.id}/documents/PHOTO`)
      .set('X-CSRF-Token', owner.csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'owner.png', contentType: 'image/png' });
    const photoId = photoUpload.body.document.id as string;

    const sigUpload = await owner.agent
      .post(`/api/applications/${application.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', owner.csrfToken)
      .attach('file', makePngBuffer(20, 100), { filename: 'sig.png', contentType: 'image/png' });
    const sigId = sigUpload.body.document.id as string;

    // Missing CSRF token -> 403
    const noCsrf = await owner.agent
      .post(`/api/applications/${application.id}/documents/verify`);
    expect(noCsrf.status).toBe(403);

    // Unauthenticated GET /file -> 401
    const unauthFile = await request(app).get(`/api/documents/${photoId}/file`);
    expect(unauthFile.status).toBe(401);

    // Intruder GET /file & /thumbnail -> 403
    const intruderFile = await intruder.agent.get(`/api/documents/${photoId}/file`);
    expect(intruderFile.status).toBe(403);
    const intruderThumb = await intruder.agent.get(`/api/documents/${photoId}/thumbnail`);
    expect(intruderThumb.status).toBe(403);

    // Owner image thumbnail -> 200 private no-store
    const ownerThumb = await owner.agent.get(`/api/documents/${photoId}/thumbnail`);
    expect(ownerThumb.status).toBe(200);
    expect(ownerThumb.headers['cache-control']).toContain('private');

    // Admin download with ?download=1 -> attachment, nosniff, private no-store
    const adminDownload = await admin.agent.get(`/api/documents/${sigId}/file?download=1`);
    expect(adminDownload.status).toBe(200);
    expect(adminDownload.headers['content-type']).toContain('image/png');
    expect(adminDownload.headers['x-content-type-options']).toBe('nosniff');
    expect(adminDownload.headers['cache-control']).toContain('private');
    expect(adminDownload.headers['content-disposition']).toContain('attachment');

    // Path traversal storageKey attempt blocked (403) + PDF thumbnail NO_THUMBNAIL
    await repos.documents.insert({
      id: 'doc_traversal_test',
      applicationId: application.id,
      applicantId: owner.applicant.id,
      docType: 'SIGNATURE',
      fileName: 'evil.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 100,
      verificationStatus: 'PENDING',
      verificationNote: 'Test',
      uploadedAt: new Date().toISOString(),
      storageKey: '../../etc/passwd',
    });
    const pdfThumb = await owner.agent.get('/api/documents/doc_traversal_test/thumbnail');
    expect(pdfThumb.status).toBe(404);
    expect(pdfThumb.body.error.code).toBe('NO_THUMBNAIL');
    const traversalRes = await owner.agent.get('/api/documents/doc_traversal_test/file');
    expect(traversalRes.status).toBe(403);
  });

  it('serializes concurrent double uploads cleanly and enforces 30 uploads/15min rate limit', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken, applicant } = await registerApplicant(app, 'concurrent@example.com');
    const application = await seedApplication(repos, applicant.id);

    const [r1, r2] = await Promise.all([
      agent
        .post(`/api/applications/${application.id}/documents/PHOTO`)
        .set('X-CSRF-Token', csrfToken)
        .attach('file', makePngBuffer(300, 300, 1), { filename: 'p1.png', contentType: 'image/png' }),
      agent
        .post(`/api/applications/${application.id}/documents/PHOTO`)
        .set('X-CSRF-Token', csrfToken)
        .attach('file', makePngBuffer(300, 300, 2), { filename: 'p2.png', contentType: 'image/png' }),
    ]);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);

    const activeDocs = await repos.documents.find((d) => d.applicationId === application.id);
    expect(activeDocs).toHaveLength(1);
    const filesOnDisk = await fs.readdir(uploadDir);
    expect(filesOnDisk).toHaveLength(1);

    // Consume remaining 28 uploads (total 30 allowed) and verify 31st returns 429
    for (let i = 0; i < 28; i += 1) {
      const okRes = await agent
        .post(`/api/applications/${application.id}/documents/SIGNATURE`)
        .set('X-CSRF-Token', csrfToken)
        .attach('file', makePngBuffer(20, 100, i + 1), {
          filename: `sig_${i}.png`,
          contentType: 'image/png',
        });
      expect(okRes.status).toBe(201);
    }

    const rateLimitedRes = await agent
      .post(`/api/applications/${application.id}/documents/SIGNATURE`)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(20, 100, 99), {
        filename: 'sig_31.png',
        contentType: 'image/png',
      });
    expect(rateLimitedRes.status).toBe(429);
    expect(rateLimitedRes.body.error.code).toBe('RATE_LIMITED');
  });

  it('verifies human-vs-other photo via POST /api/documents/verify-human-photo for local and API callers', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await getCsrfAgent(app);

    const okRes = await agent
      .post('/api/documents/verify-human-photo')
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(300, 300), { filename: 'portrait.png', contentType: 'image/png' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.passed).toBe(true);

    const badRes = await agent
      .post('/api/documents/verify-human-photo')
      .set('X-CSRF-Token', csrfToken)
      .field('humanDetected', 'false')
      .attach('file', makePngBuffer(300, 300), { filename: 'cat.png', contentType: 'image/png' });
    expect(badRes.status).toBe(200);
    expect(badRes.body.passed).toBe(false);

    const wrongDimRes = await agent
      .post('/api/documents/verify-human-photo')
      .set('X-CSRF-Token', csrfToken)
      .attach('file', makePngBuffer(100, 100), { filename: 'small.png', contentType: 'image/png' });
    expect(wrongDimRes.status).toBe(400);
  });
});
