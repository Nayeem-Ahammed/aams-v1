import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SEED_CYCLES, SEED_PROGRAMS } from '../src/data/seed.ts';
import { createApp } from '../server/app.ts';
import { loadEnv, type AppEnv } from '../server/config/env.ts';
import { seedDatabase } from '../server/config/seedDatabase.ts';
import { createRepositories, type ServerRepositories } from '../server/repositories/index.ts';
import { JsonStore } from '../server/repositories/jsonStore.ts';

describe('Step B3: Public Cycles, Programs, and Notices API', () => {
  let tempDir: string;
  let testEnv: AppEnv;
  let repos: ServerRepositories;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-b3-test-'));
    testEnv = loadEnv({
      NODE_ENV: 'test',
      PORT: '3000',
      DATA_DIR: tempDir,
      UPLOAD_DIR: path.join(tempDir, 'uploads'),
      JWT_SECRET: 'test-only-jwt-secret-at-least-32-chars',
      ADMIN_SEED_EMAIL: 'admin.test@portal.edu',
      ADMIN_SEED_PASSWORD: 'AdminTestPassword123',
    });
    repos = createRepositories(new JsonStore(tempDir));
    await seedDatabase(repos, testEnv);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('GET /api/cycles returns seeded cycles without auth and sets Cache-Control no-store', async () => {
    const app = createApp({ env: testEnv, repos });
    const res = await request(app).get('/api/cycles');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.cycles).toHaveLength(SEED_CYCLES.length);
    expect(res.body.cycles[0].name).toBe('2026-2027');
    expect(res.body.cycles[0].status).toBe('OPEN');
  });

  it('GET /api/cycles/active returns the single OPEN cycle and returns 404 NOT_FOUND when none is OPEN', async () => {
    const app = createApp({ env: testEnv, repos });

    const okRes = await request(app).get('/api/cycles/active');
    expect(okRes.status).toBe(200);
    expect(okRes.headers['cache-control']).toBe('no-store');
    expect(okRes.body.cycle.id).toBe('cyc_2026_2027');
    expect(okRes.body.cycle.status).toBe('OPEN');

    await repos.cycles.update('cyc_2026_2027', { status: 'CLOSED' });

    const noneRes = await request(app).get('/api/cycles/active');
    expect(noneRes.status).toBe(404);
    expect(noneRes.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'No active admission cycle found.',
      },
    });
  });

  it('GET /api/programs returns 3 programs matching Phase 1 seed values without resultConfig fields', async () => {
    const app = createApp({ env: testEnv, repos });

    const res = await request(app).get('/api/programs?extraIgnored=123');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.programs).toHaveLength(3);

    const rawJson = JSON.stringify(res.body);
    expect(rawJson).not.toContain('resultConfig');
    expect(rawJson).not.toContain('passMark');
    expect(rawJson).not.toContain('gradingScale');
    expect(rawJson).not.toContain('marksDistribution');
    expect(rawJson).not.toContain('tieBreakers');
    expect(rawJson).not.toContain('passwordHash');

    for (const seedProg of SEED_PROGRAMS) {
      const found = res.body.programs.find(
        (p: { id: string }) => p.id === seedProg.id
      ) as Record<string, unknown>;
      expect(found).toBeDefined();
      expect(found.unitCode).toBe(seedProg.unitCode);
      expect(found.applicationFee).toBe(seedProg.applicationFee);
      expect(found.minSscGpa).toBe(seedProg.minSscGpa);
      expect(found.minHscGpa).toBe(seedProg.minHscGpa);
      expect(found.minCombinedGpa).toBe(seedProg.minCombinedGpa);
      expect(found.examDate).toBe(seedProg.examDate);
      expect(found.examTime).toBe(seedProg.examTime);
      expect(found.allowedGroups).toEqual(seedProg.allowedGroups);
    }

    const unknownCycleRes = await request(app).get('/api/programs?cycleId=unknown_cycle');
    expect(unknownCycleRes.status).toBe(200);
    expect(unknownCycleRes.body.programs).toEqual([]);
  });

  it('GET /api/programs/:id returns one public program and 404 for unknown or invalid id', async () => {
    const app = createApp({ env: testEnv, repos });

    const okRes = await request(app).get('/api/programs/prog_unit_a');
    expect(okRes.status).toBe(200);
    expect(okRes.headers['cache-control']).toBe('no-store');
    expect(okRes.body.program.unitCode).toBe('A');
    expect(okRes.body.program.resultConfig).toBeUndefined();

    const missingRes = await request(app).get('/api/programs/prog_does_not_exist');
    expect(missingRes.status).toBe(404);
    expect(missingRes.body.error.code).toBe('NOT_FOUND');

    const weirdIdRes = await request(app).get('/api/programs/bad$id!!');
    expect(weirdIdRes.status).toBe(404);
    expect(weirdIdRes.body.error.code).toBe('NOT_FOUND');
  });

  it('GET /api/notices returns only active notices newest-first and omits internal fields', async () => {
    const app = createApp({ env: testEnv, repos });

    await repos.notices.insert({
      id: 'not_inactive_test',
      cycleId: 'cyc_2026_2027',
      title: 'Hidden Archived Notice',
      publishedDate: '2026-12-20',
      pdfLabel: 'PDF',
      attachmentSizeBytes: 512000,
      isActive: false,
    });

    const res = await request(app).get('/api/notices?cycleId=cyc_2026_2027');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.notices).toHaveLength(4);

    const ids = res.body.notices.map((n: { id: string }) => n.id);
    expect(ids).not.toContain('not_inactive_test');

    const dates = res.body.notices.map((n: { publishedDate: string }) => n.publishedDate);
    const sorted = [...dates].sort((a, b) => b.localeCompare(a));
    expect(dates).toEqual(sorted);

    const rawJson = JSON.stringify(res.body);
    expect(rawJson).not.toContain('isActive');
    expect(rawJson).not.toContain('attachmentSizeBytes');
    expect(rawJson).not.toContain('passwordHash');
    expect(rawJson).not.toContain('usr_');
  });

  it('rejects write methods on public paths with 404', async () => {
    const app = createApp({ env: testEnv, repos });
    const postRes = await request(app)
      .post('/api/programs')
      .set('Origin', 'http://127.0.0.1:3000')
      .send({});
    // No write route exists; falls through CSRF (403) or 404
    expect([403, 404, 405]).toContain(postRes.status);

    // Explicitly verify without cookies/CSRF on public path: with valid CSRF cookie, POST still hits 404
    const csrfRes = await request(app).get('/api/auth/csrf');
    const token = csrfRes.body.csrfToken as string;
    const cookie = csrfRes.headers['set-cookie'];

    const postWithCsrf = await request(app)
      .post('/api/programs')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', token)
      .send({});
    expect([404, 405]).toContain(postWithCsrf.status);

    const putRes = await request(app)
      .put('/api/cycles/cyc_2026_2027')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', token)
      .send({});
    expect([404, 405]).toContain(putRes.status);

    const delRes = await request(app)
      .delete('/api/notices/not_1')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', token);
    expect([404, 405]).toContain(delRes.status);
  });

  it('public read rate limit returns 429 when exceeded', async () => {
    const app = createApp({ env: testEnv, repos });

    for (let i = 0; i < 120; i += 1) {
      const res = await request(app).get('/api/cycles');
      expect(res.status).toBe(200);
    }

    const throttled = await request(app).get('/api/cycles');
    expect(throttled.status).toBe(429);
    expect(throttled.body.error.code).toBe('RATE_LIMITED');
  });
});
