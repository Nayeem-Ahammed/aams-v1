import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import { loadEnv, type AppEnv } from '../server/config/env.ts';
import { seedDatabase } from '../server/config/seedDatabase.ts';
import { createRepositories, type ServerRepositories } from '../server/repositories/index.ts';
import { JsonStore } from '../server/repositories/jsonStore.ts';

function extractCookieValue(setCookieHeaders: string[] | string | undefined, name: string): string {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  for (const header of list) {
    const firstPart = header.split(';')[0] ?? '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0 && firstPart.slice(0, eqIdx).trim() === name) {
      return decodeURIComponent(firstPart.slice(eqIdx + 1).trim());
    }
  }
  return '';
}

async function getCsrfAgent(app: ReturnType<typeof createApp>) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/csrf');
  const csrfToken = res.body.csrfToken as string;
  return { agent, csrfToken };
}

describe('Step B2: Auth, JWT cookies, CSRF, rate limit, RBAC, profile & notifications', () => {
  let tempDir: string;
  let testEnv: AppEnv;
  let repos: ServerRepositories;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-b2-test-'));
    testEnv = loadEnv({
      NODE_ENV: 'test',
      PORT: '3000',
      DATA_DIR: tempDir,
      UPLOAD_DIR: path.join(tempDir, 'uploads'),
      JWT_SECRET: 'test-only-jwt-secret-at-least-32-chars',
      JWT_EXPIRES_IN: '1h',
      ALLOW_DEV_BEARER: 'false',
      ADMIN_SEED_EMAIL: 'admin.test@portal.edu',
      ADMIN_SEED_PASSWORD: 'AdminTestPassword123',
    });
    repos = createRepositories(new JsonStore(tempDir));
    await seedDatabase(repos, testEnv);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('register creates one user and one applicant, hashes password with bcrypt, and omits passwordHash', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await getCsrfAgent(app);

    const res = await agent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrfToken)
      .send({
        fullName: 'Farhana Yasmin',
        email: 'Farhana@Student.EDU',
        phone: '01712345678',
        password: 'Password123',
      });

    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('farhana@student.edu');
    expect(res.body.user.role).toBe('APPLICANT');
    expect(res.body.user.isActive).toBe(true);
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.applicant.userId).toBe(res.body.user.id);

    const storedUsers = await repos.users.find((u) => u.email === 'farhana@student.edu');
    expect(storedUsers).toHaveLength(1);
    expect(storedUsers[0].passwordHash).toMatch(/^\$2[aby]\$/);
    expect(storedUsers[0].passwordHash).not.toContain('Password123');
    expect(await bcrypt.compare('Password123', storedUsers[0].passwordHash)).toBe(true);

    const storedApplicants = await repos.applicants.find((a) => a.userId === storedUsers[0].id);
    expect(storedApplicants).toHaveLength(1);
  });

  it('rejects duplicate email case-insensitively and handles parallel duplicate registration cleanly', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent: a1, csrfToken: csrf1 } = await getCsrfAgent(app);
    const { agent: a2, csrfToken: csrf2 } = await getCsrfAgent(app);

    const [r1, r2] = await Promise.all([
      a1.post('/api/auth/register').set('X-CSRF-Token', csrf1).send({
        fullName: 'Applicant One',
        email: 'SameUser@Example.com',
        phone: '01711111111',
        password: 'Password123',
      }),
      a2.post('/api/auth/register').set('X-CSRF-Token', csrf2).send({
        fullName: 'Applicant Two',
        email: 'sameuser@example.com',
        phone: '01722222222',
        password: 'Password123',
      }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const users = await repos.users.find((u) => u.email === 'sameuser@example.com');
    expect(users).toHaveLength(1);
  });

  it('rejects weak password, invalid phone, short name, and unexpected fields', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await getCsrfAgent(app);

    const weakRes = await agent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrfToken)
      .send({
        fullName: 'Ab',
        email: 'bad@example.com',
        phone: '12345',
        password: 'short',
      });

    expect(weakRes.status).toBe(400);
    expect(weakRes.body.error.fieldErrors).toMatchObject({
      fullName: expect.any(String),
      phone: expect.any(String),
      password: expect.any(String),
    });

    const extraFieldRes = await agent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrfToken)
      .send({
        fullName: 'Valid Name',
        email: 'valid@example.com',
        phone: '01712345678',
        password: 'Password123',
        role: 'ADMIN',
      });

    expect(extraFieldRes.status).toBe(400);
    expect(extraFieldRes.body.error.fieldErrors?.role).toBeDefined();
  });

  it('login sets HttpOnly aams_token and hides passwordHash; unknown email, wrong password and role mismatch give identical 401', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await getCsrfAgent(app);

    await agent.post('/api/auth/register').set('X-CSRF-Token', csrfToken).send({
      fullName: 'Tariqul Islam',
      email: 'tariq@student.edu',
      phone: '01812345678',
      password: 'Password123',
    });
    await agent.post('/api/auth/logout').set('X-CSRF-Token', csrfToken);

    const unknownRes = await agent.post('/api/auth/login').set('X-CSRF-Token', csrfToken).send({
      email: 'nobody@student.edu',
      password: 'Password123',
      expectedRole: 'APPLICANT',
    });
    const wrongPassRes = await agent.post('/api/auth/login').set('X-CSRF-Token', csrfToken).send({
      email: 'tariq@student.edu',
      password: 'WrongPassword99',
      expectedRole: 'APPLICANT',
    });
    const roleMismatchRes = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrfToken)
      .send({
        email: 'tariq@student.edu',
        password: 'Password123',
        expectedRole: 'ADMIN',
      });

    expect(unknownRes.status).toBe(401);
    expect(wrongPassRes.status).toBe(401);
    expect(roleMismatchRes.status).toBe(401);
    expect(unknownRes.body.error.message).toBe('Invalid email or password');
    expect(wrongPassRes.body.error.message).toBe('Invalid email or password');
    expect(roleMismatchRes.body.error.message).toBe('Invalid email or password');

    const okRes = await agent.post('/api/auth/login').set('X-CSRF-Token', csrfToken).send({
      email: 'tariq@student.edu',
      password: 'Password123',
      expectedRole: 'APPLICANT',
    });

    expect(okRes.status).toBe(200);
    expect(okRes.body.user.passwordHash).toBeUndefined();
    const rawSetCookie = okRes.headers['set-cookie'] as unknown;
    const setCookies = Array.isArray(rawSetCookie)
      ? (rawSetCookie as string[])
      : typeof rawSetCookie === 'string'
        ? [rawSetCookie]
        : [];
    const authCookieHeader = setCookies.find((c) => c.startsWith('aams_token='));
    expect(authCookieHeader).toBeDefined();
    expect(authCookieHeader).toContain('HttpOnly');
  });

  it('deactivated user gets 403 on login and existing token stops working immediately', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await getCsrfAgent(app);

    const regRes = await agent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrfToken)
      .send({
        fullName: 'Deactivate Me',
        email: 'deact@student.edu',
        phone: '01912345678',
        password: 'Password123',
      });

    expect((await agent.get('/api/auth/me')).status).toBe(200);

    await repos.users.update(regRes.body.user.id, { isActive: false });

    // Existing valid cookie must be rejected after deactivation
    const meAfterDeact = await agent.get('/api/auth/me');
    expect(meAfterDeact.status).toBe(403);
    expect(meAfterDeact.body.error.message).toBe(
      'This account is deactivated. Contact the admission office.'
    );

    const loginAfterDeact = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrfToken)
      .send({
        email: 'deact@student.edu',
        password: 'Password123',
        expectedRole: 'APPLICANT',
      });

    expect(loginAfterDeact.status).toBe(403);
    expect(loginAfterDeact.body.error.message).toBe(
      'This account is deactivated. Contact the admission office.'
    );
  });

  it('login rate limit returns 429 after 10 attempts', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await getCsrfAgent(app);

    for (let i = 0; i < 10; i += 1) {
      const attempt = await agent
        .post('/api/auth/login')
        .set('X-CSRF-Token', csrfToken)
        .send({
          email: 'ratelimit@student.edu',
          password: 'WrongPassword1',
          expectedRole: 'APPLICANT',
        });
      expect(attempt.status).toBe(401);
    }

    const blocked = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrfToken)
      .send({
        email: 'ratelimit@student.edu',
        password: 'WrongPassword1',
        expectedRole: 'APPLICANT',
      });
    expect(blocked.status).toBe(429);
  });

  it('/api/auth/me requires cookie, returns 200 when signed in, and logout clears the cookie', async () => {
    const app = createApp({ env: testEnv, repos });
    expect((await request(app).get('/api/auth/me')).status).toBe(401);

    const { agent, csrfToken } = await getCsrfAgent(app);
    await agent.post('/api/auth/register').set('X-CSRF-Token', csrfToken).send({
      fullName: 'Session User',
      email: 'session@student.edu',
      phone: '01612345678',
      password: 'Password123',
    });

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe('session@student.edu');
    expect(meRes.body.user.passwordHash).toBeUndefined();

    const logoutRes = await agent.post('/api/auth/logout').set('X-CSRF-Token', csrfToken);
    expect(logoutRes.status).toBe(200);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('enforces CSRF header, matching cookie, and Origin check on mutations while exempting GET', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await getCsrfAgent(app);

    // GET exempt from CSRF
    expect((await agent.get('/api/health')).status).toBe(200);

    // Missing X-CSRF-Token -> 403
    const missingTokenRes = await agent.post('/api/auth/logout');
    expect(missingTokenRes.status).toBe(403);

    // Mismatched X-CSRF-Token -> 403
    const badTokenRes = await agent
      .post('/api/auth/logout')
      .set('X-CSRF-Token', 'totally-wrong-token');
    expect(badTokenRes.status).toBe(403);

    // Foreign Origin -> 403 even with valid CSRF token
    const foreignOriginRes = await agent
      .post('/api/auth/logout')
      .set('X-CSRF-Token', csrfToken)
      .set('Origin', 'https://evil.example.com');
    expect(foreignOriginRes.status).toBe(403);
  });

  it('enforces RBAC on /api/admin/* (401 unauth, 403 applicant, allowed for admin)', async () => {
    const app = createApp({ env: testEnv, repos });

    expect((await request(app).get('/api/admin/dashboard')).status).toBe(401);

    const { agent: applicantAgent, csrfToken: csrfA } = await getCsrfAgent(app);
    await applicantAgent.post('/api/auth/register').set('X-CSRF-Token', csrfA).send({
      fullName: 'Regular Applicant',
      email: 'app1@student.edu',
      phone: '01712345679',
      password: 'Password123',
    });

    const applicantAdminHit = await applicantAgent.get('/api/admin/dashboard');
    expect(applicantAdminHit.status).toBe(403);

    const { agent: adminAgent, csrfToken: csrfAdmin } = await getCsrfAgent(app);
    const adminLogin = await adminAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrfAdmin)
      .send({
        email: 'admin.test@portal.edu',
        password: 'AdminTestPassword123',
        expectedRole: 'ADMIN',
      });
    expect(adminLogin.status).toBe(200);
    // Passes RBAC middleware and hits API 404 (no business endpoints in B2 yet)
    expect((await adminAgent.get('/api/admin/dashboard')).status).toBe(404);
  });

  it('rejects Bearer header when ALLOW_DEV_BEARER is false or in production', async () => {
    const appNoBearer = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await getCsrfAgent(appNoBearer);
    const regRes = await agent.post('/api/auth/register').set('X-CSRF-Token', csrfToken).send({
      fullName: 'Bearer Test',
      email: 'bearer@student.edu',
      phone: '01712345680',
      password: 'Password123',
    });
    const token = extractCookieValue(regRes.headers['set-cookie'], 'aams_token');

    const rejectedRes = await request(appNoBearer)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(rejectedRes.status).toBe(401);

    const prodEnv = loadEnv({
      NODE_ENV: 'production',
      PORT: '3000',
      DATA_DIR: tempDir,
      UPLOAD_DIR: path.join(tempDir, 'uploads'),
      JWT_SECRET: 'prod-only-jwt-secret-at-least-32-chars',
      ALLOW_DEV_BEARER: 'true',
      ADMIN_SEED_EMAIL: 'admin.test@portal.edu',
      ADMIN_SEED_PASSWORD: 'AdminTestPassword123',
    });
    expect(prodEnv.ALLOW_DEV_BEARER).toBe(false);
    const appProd = createApp({ env: prodEnv, repos });
    const signedInProd = jwt.sign({ role: 'APPLICANT' }, prodEnv.JWT_SECRET, {
      algorithm: 'HS256',
      subject: regRes.body.user.id,
      expiresIn: '1h',
    });
    expect(
      (await request(appProd).get('/api/auth/me').set('Authorization', `Bearer ${signedInProd}`))
        .status
    ).toBe(401);
  });

  it('prevents cross-applicant notification access and validates applicant profile via req.user only', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent: agentA, csrfToken: csrfA } = await getCsrfAgent(app);
    const { agent: agentB, csrfToken: csrfB } = await getCsrfAgent(app);

    const regA = await agentA.post('/api/auth/register').set('X-CSRF-Token', csrfA).send({
      fullName: 'Applicant A',
      email: 'a@student.edu',
      phone: '01711111110',
      password: 'Password123',
    });
    const regB = await agentB.post('/api/auth/register').set('X-CSRF-Token', csrfB).send({
      fullName: 'Applicant B',
      email: 'b@student.edu',
      phone: '01722222220',
      password: 'Password123',
    });

    await repos.notifications.insert({
      id: 'notif_for_a',
      userId: regA.body.user.id,
      title: 'Application Update',
      message: 'Welcome A',
      isRead: false,
      createdAt: new Date().toISOString(),
    });

    // B only sees their own notifications (not A's)
    const bNotifs = await agentB.get('/api/notifications');
    expect(bNotifs.status).toBe(200);
    expect(bNotifs.body.notifications).toHaveLength(0);

    // B cannot mark A's notification read (403)
    const bMarkA = await agentB
      .patch('/api/notifications/notif_for_a/read')
      .set('X-CSRF-Token', csrfB);
    expect(bMarkA.status).toBe(403);

    // A can mark own notification read and filter unreadOnly
    expect((await agentA.get('/api/notifications?unreadOnly=true')).body.notifications).toHaveLength(1);
    expect(
      (await agentA.patch('/api/notifications/notif_for_a/read').set('X-CSRF-Token', csrfA)).status
    ).toBe(200);
    expect((await agentA.get('/api/notifications?unreadOnly=true')).body.notifications).toHaveLength(0);

    // Profile rejects unexpected fields (e.g. client trying to override applicantId/userId)
    const badProfilePut = await agentA
      .put('/api/applicant/profile')
      .set('X-CSRF-Token', csrfA)
      .send({
        userId: regB.body.user.id,
        dateOfBirth: '2007-05-14',
      });
    expect(badProfilePut.status).toBe(400);

    // Profile rejects invalid phone/DOB
    const invalidFieldsPut = await agentA
      .put('/api/applicant/profile')
      .set('X-CSRF-Token', csrfA)
      .send({
        dateOfBirth: '2025-01-01',
        guardianPhone: '999',
      });
    expect(invalidFieldsPut.status).toBe(400);

    // Valid profile update saves to A's record only
    const validProfilePut = await agentA
      .put('/api/applicant/profile')
      .set('X-CSRF-Token', csrfA)
      .send({
        dateOfBirth: '2007-05-14',
        gender: 'Female',
        nationality: 'Bangladeshi',
        fatherName: 'Md. Rahman',
        motherName: 'Fatema Begum',
        guardianPhone: '01755555555',
        presentAddress: 'Kandirpar, Cumilla',
        sameAsPresentAddress: true,
        district: 'Cumilla',
        quota: 'None',
      });
    expect(validProfilePut.status).toBe(200);
    expect(validProfilePut.body.applicant.id).toBe(regA.body.applicant.id);
    expect(validProfilePut.body.applicant.permanentAddress).toBe('Kandirpar, Cumilla');

    // Profile allows updating display name and valid profile photo data URL
    const samplePngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const identityPut = await agentA
      .put('/api/applicant/profile')
      .set('X-CSRF-Token', csrfA)
      .send({
        fullName: 'Amina Rahman Updated',
        profilePhotoDataUrl: samplePngDataUrl,
      });
    expect(identityPut.status).toBe(200);
    expect(identityPut.body.user.fullName).toBe('Amina Rahman Updated');
    expect(identityPut.body.applicant.profilePhotoDataUrl).toBe(samplePngDataUrl);

    // Rejects invalid photo data URL
    const badPhotoPut = await agentA
      .put('/api/applicant/profile')
      .set('X-CSRF-Token', csrfA)
      .send({
        profilePhotoDataUrl: 'https://example.com/evil.png',
      });
    expect(badPhotoPut.status).toBe(400);
  });

  it('rejects expired JWT with 401', async () => {
    const app = createApp({ env: testEnv, repos });
    const { agent, csrfToken } = await getCsrfAgent(app);
    const reg = await agent.post('/api/auth/register').set('X-CSRF-Token', csrfToken).send({
      fullName: 'Expired Jwt',
      email: 'exp@student.edu',
      phone: '01733333333',
      password: 'Password123',
    });

    const expiredToken = jwt.sign({ role: 'APPLICANT' }, testEnv.JWT_SECRET, {
      algorithm: 'HS256',
      subject: reg.body.user.id,
      expiresIn: -10,
    });

    const res = await request(app)
      .get('/api/auth/me')
      .set('Cookie', [`aams_token=${expiredToken}`]);
    expect(res.status).toBe(401);
  });

  it('seed is idempotent, hashes admin password with bcrypt, and creates no demo applicant', async () => {
    // Run seed a second time
    await seedDatabase(repos, testEnv);

    const users = await repos.users.list();
    expect(users).toHaveLength(1);
    expect(users[0].role).toBe('ADMIN');
    expect(users[0].email).toBe('admin.test@portal.edu');
    expect(users[0].passwordHash).toMatch(/^\$2[aby]\$/);
    expect(users[0].passwordHash).not.toBe('AdminTestPassword123');
    expect(await bcrypt.compare('AdminTestPassword123', users[0].passwordHash)).toBe(true);

    expect(await repos.applicants.list()).toHaveLength(0);
    expect(await repos.cycles.list()).toHaveLength(1);
    expect(await repos.programs.list()).toHaveLength(3);
    expect(await repos.examCenters.list()).toHaveLength(2);
    expect(await repos.notices.list()).toHaveLength(4);
  });
});
