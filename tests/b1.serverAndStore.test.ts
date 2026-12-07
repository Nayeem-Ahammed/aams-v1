import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import { loadEnv, type AppEnv } from '../server/config/env.ts';
import { errorHandler, notFoundHandler } from '../server/middleware/errorHandler.ts';
import { JsonStore } from '../server/repositories/jsonStore.ts';
import { AppError, conflict } from '../server/utils/AppError.ts';
import { atomicWriteFile } from '../server/utils/atomicFile.ts';
import { withTransactionLock } from '../server/utils/mutex.ts';

interface TestUserRecord {
  id: string;
  email: string;
  name: string;
}

describe('Step B1: Server core, mutex, atomic writes & JsonStore', () => {
  let tempDir: string;
  let testEnv: AppEnv;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-b1-test-'));
    testEnv = loadEnv({
      NODE_ENV: 'test',
      PORT: '3000',
      DATA_DIR: tempDir,
      UPLOAD_DIR: path.join(tempDir, 'uploads'),
      JWT_SECRET: 'test-only-jwt-secret-at-least-32-chars',
    });
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('GET /api/health returns status ok and ISO timestamp', async () => {
    const app = createApp({ env: testEnv });
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.time).toBe('string');
    expect(Number.isNaN(Date.parse(res.body.time))).toBe(false);
  });

  it('central errorHandler hides stack traces and internal paths', async () => {
    const app = createApp({ env: testEnv, mountApiFallbacks: false });

    app.get('/api/test-crash', () => {
      const err = new Error('Sensitive DB path /var/private/secrets.json crashed');
      err.stack = 'Error: Sensitive\n    at /home/app/secret/file.ts:42:10';
      throw err;
    });

    app.get('/api/test-app-error', () => {
      throw new AppError(400, 'BAD_INPUT', 'Validation failed cleanly.');
    });

    app.use('/api', notFoundHandler);
    app.use(errorHandler);

    const crashRes = await request(app).get('/api/test-crash');
    expect(crashRes.status).toBe(500);
    expect(crashRes.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred.',
      },
    });
    expect(JSON.stringify(crashRes.body)).not.toContain('secrets.json');
    expect(JSON.stringify(crashRes.body)).not.toContain('file.ts');

    const appErrRes = await request(app).get('/api/test-app-error');
    expect(appErrRes.status).toBe(400);
    expect(appErrRes.body).toEqual({
      error: {
        code: 'BAD_INPUT',
        message: 'Validation failed cleanly.',
      },
    });
  });

  it('mutex runs same-key tasks sequentially and different keys in parallel', async () => {
    const sameKeyEvents: string[] = [];
    await Promise.all([
      withTransactionLock('same-resource', async () => {
        sameKeyEvents.push('start-1');
        await new Promise((r) => setTimeout(r, 25));
        sameKeyEvents.push('end-1');
      }),
      withTransactionLock('same-resource', async () => {
        sameKeyEvents.push('start-2');
        await new Promise((r) => setTimeout(r, 10));
        sameKeyEvents.push('end-2');
      }),
    ]);

    expect(sameKeyEvents).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);

    const parallelEvents: string[] = [];
    await Promise.all([
      withTransactionLock('resource-A', async () => {
        parallelEvents.push('start-A');
        await new Promise((r) => setTimeout(r, 40));
        parallelEvents.push('end-A');
      }),
      withTransactionLock('resource-B', async () => {
        await new Promise((r) => setTimeout(r, 5));
        parallelEvents.push('start-B');
        await new Promise((r) => setTimeout(r, 10));
        parallelEvents.push('end-B');
      }),
    ]);

    // Resource B should finish before Resource A finishes because they do not share a key
    expect(parallelEvents.indexOf('end-B')).toBeLessThan(parallelEvents.indexOf('end-A'));
  });

  it('atomicWriteFile writes cleanly and leaves no temporary files', async () => {
    const targetFile = path.join(tempDir, 'atomic-test.json');
    await atomicWriteFile(targetFile, JSON.stringify({ ok: true, step: 1 }));
    await atomicWriteFile(targetFile, JSON.stringify({ ok: true, step: 2 }));

    const saved = JSON.parse(await fs.readFile(targetFile, 'utf8')) as {
      ok: boolean;
      step: number;
    };
    expect(saved).toEqual({ ok: true, step: 2 });

    const files = await fs.readdir(tempDir);
    expect(files.some((name) => name.includes('.tmp.'))).toBe(false);
  });

  it('jsonStore insert, getById, find, update, and remove work properly', async () => {
    const store = new JsonStore(tempDir);
    const repo = store.collection<TestUserRecord>('users');

    const inserted = await repo.insert({
      id: 'u1',
      email: 'alice@example.com',
      name: 'Alice',
    });
    expect(inserted.id).toBe('u1');

    const fetched = await repo.getById('u1');
    expect(fetched).toEqual({ id: 'u1', email: 'alice@example.com', name: 'Alice' });

    const matched = await repo.find((u) => u.email === 'alice@example.com');
    expect(matched).toHaveLength(1);

    const updated = await repo.update('u1', { name: 'Alice Updated' });
    expect(updated.name).toBe('Alice Updated');
    expect((await repo.getById('u1'))?.name).toBe('Alice Updated');

    const removed = await repo.remove('u1');
    expect(removed).toBe(true);
    expect(await repo.getById('u1')).toBeNull();
    expect(await repo.remove('u1')).toBe(false);
  });

  it('snapshot rollback restores prior collections when a multi-step transaction throws', async () => {
    const store = new JsonStore(tempDir);
    const colA = store.collection<TestUserRecord>('col_a');
    const colB = store.collection<TestUserRecord>('col_b');

    await colA.insert({ id: 'a1', email: 'original@example.com', name: 'Original' });

    await expect(
      store.withSnapshotRollback(['col_a', 'col_b'], async () => {
        await colA.update('a1', { name: 'Modified Inside Failed Tx' });
        await colB.insert({ id: 'b1', email: 'temp@example.com', name: 'Temp' });
        throw new Error('Simulated crash mid-transaction');
      })
    ).rejects.toThrow('Simulated crash mid-transaction');

    expect((await colA.getById('a1'))?.name).toBe('Original');
    expect(await colB.list()).toEqual([]);
  });

  it('two parallel inserts with the same unique rule through the lock create only one record', async () => {
    const store = new JsonStore(tempDir);
    const users = store.collection<TestUserRecord>('unique_users');
    const email = 'duplicate@example.com';

    const tryInsert = (id: string) =>
      withTransactionLock(`unique:email:${email.toLowerCase()}`, async () => {
        return users.insert(
          { id, email, name: `User ${id}` },
          {
            uniqueCheck: (existing) => {
              if (existing.some((u) => u.email.toLowerCase() === email.toLowerCase())) {
                throw conflict('Email already exists.');
              }
            },
          }
        );
      });

    const results = await Promise.allSettled([tryInsert('u-first'), tryInsert('u-second')]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const allSaved = await users.list();
    expect(allSaved).toHaveLength(1);
  });
});
