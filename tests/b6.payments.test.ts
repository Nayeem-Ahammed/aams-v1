import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  GATEWAY_TXN_PREFIX,
  MANUAL_PAYMENT_METHOD,
  MANUAL_TXN_PREFIX,
  PAYMENT_CURRENCY,
  SIMULATED_PAYMENT_METHODS,
} from '../src/data/paymentRules.ts';
import type { Application } from '../src/data/types.ts';
import { createApp } from '../server/app.ts';
import { loadEnv, type AppEnv } from '../server/config/env.ts';
import { seedDatabase } from '../server/config/seedDatabase.ts';
import { createRepositories, type ServerRepositories } from '../server/repositories/index.ts';
import { JsonStore } from '../server/repositories/jsonStore.ts';

async function getCsrfAgent(app: ReturnType<typeof createApp>) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/csrf');
  return { agent, csrfToken: res.body.csrfToken as string };
}

async function registerApplicant(
  app: ReturnType<typeof createApp>,
  email: string,
  fullName = 'Payment Applicant'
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
    cycleId: overrides.cycleId ?? 'cyc_2026_2027',
    programId: overrides.programId ?? 'prog_unit_a',
    applicationNo:
      overrides.applicationNo ?? `AAMS-2026-${Math.floor(100000 + Math.random() * 899999)}`,
    status: overrides.status ?? 'DOCUMENTS_VERIFIED',
    eligibilityStatus: 'ELIGIBLE',
    submittedAt: '2026-12-05T10:00:00.000Z',
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
  return repos.applications.insert(appRecord);
}

describe('Step B6: Payments, Gateway Simulation, Receipts, Concurrency & Admin Ledger', () => {
  let tmpDir: string;
  let testEnv: AppEnv;
  let repos: ServerRepositories;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-b6-'));
    testEnv = loadEnv({
      NODE_ENV: 'test',
      PORT: '3000',
      JWT_SECRET: 'b6-test-secret-key-at-least-32-chars-long',
      DATA_DIR: path.join(tmpDir, 'data'),
      UPLOAD_DIR: path.join(tmpDir, 'uploads'),
      ADMIN_SEED_EMAIL: 'admin.b6@aams.test',
      ADMIN_SEED_PASSWORD: 'AdminPassword123!',
    });
    repos = createRepositories(new JsonStore(testEnv.DATA_DIR));
    await seedDatabase(repos, testEnv);
    app = createApp({ env: testEnv, repos });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('reads fee from Program dynamically, rejects client-supplied amount, blocks unverified status (409) and closed/out-of-window cycle (400)', async () => {
    const a1 = await registerApplicant(app, 'fee.check@example.com');
    const submittedApp = await seedApplication(repos, a1.applicant.id, {
      status: 'SUBMITTED',
      programId: 'prog_unit_a',
    });

    // Blocked before DOCUMENTS_VERIFIED (409)
    const unverifiedSummary = await a1.agent.get(
      `/api/applications/${submittedApp.id}/payment-summary`
    );
    expect(unverifiedSummary.status).toBe(200);
    expect(unverifiedSummary.body.canPay).toBe(false);
    expect(unverifiedSummary.body.feeAmount).toBe(1100);
    expect(JSON.stringify(unverifiedSummary.body)).not.toContain('passwordHash');

    const unverifiedCheckout = await a1.agent
      .post(`/api/applications/${submittedApp.id}/payments/checkout`)
      .set('X-CSRF-Token', a1.csrfToken);
    expect(unverifiedCheckout.status).toBe(409);

    const unverifiedPay = await a1.agent
      .post(`/api/applications/${submittedApp.id}/payments/pay`)
      .set('X-CSRF-Token', a1.csrfToken)
      .send({ method: SIMULATED_PAYMENT_METHODS[0], outcome: 'SUCCESS' });
    expect(unverifiedPay.status).toBe(409);

    // Move to DOCUMENTS_VERIFIED and change Program fee in store
    await repos.applications.update(submittedApp.id, { status: 'DOCUMENTS_VERIFIED' });
    await repos.programs.update('prog_unit_a', { applicationFee: 1450 });

    const summaryAfterFeeUpdate = await a1.agent.get(
      `/api/applications/${submittedApp.id}/payment-summary`
    );
    expect(summaryAfterFeeUpdate.status).toBe(200);
    expect(summaryAfterFeeUpdate.body.feeAmount).toBe(1450);
    expect(summaryAfterFeeUpdate.body.program.applicationFee).toBe(1450);
    expect(summaryAfterFeeUpdate.body.canPay).toBe(true);

    // Client-supplied amount is rejected (400)
    const badAmountCheckout = await a1.agent
      .post(`/api/applications/${submittedApp.id}/payments/checkout`)
      .set('X-CSRF-Token', a1.csrfToken)
      .send({ amount: 1 });
    expect(badAmountCheckout.status).toBe(400);
    expect(badAmountCheckout.body.error.code).toBe('VALIDATION_ERROR');

    const badAmountPay = await a1.agent
      .post(`/api/applications/${submittedApp.id}/payments/pay`)
      .set('X-CSRF-Token', a1.csrfToken)
      .send({ method: SIMULATED_PAYMENT_METHODS[0], amount: 1 });
    expect(badAmountPay.status).toBe(400);
    expect(badAmountPay.body.error.code).toBe('VALIDATION_ERROR');

    // Invalid method rejected (400)
    const badMethodPay = await a1.agent
      .post(`/api/applications/${submittedApp.id}/payments/pay`)
      .set('X-CSRF-Token', a1.csrfToken)
      .send({ method: 'Crypto (invalid)' });
    expect(badMethodPay.status).toBe(400);
    expect(badMethodPay.body.error.code).toBe('VALIDATION_ERROR');

    // Closed cycle blocks checkout and pay (400 CYCLE_CLOSED)
    await repos.cycles.update('cyc_2026_2027', { status: 'CLOSED' });
    const closedCheckout = await a1.agent
      .post(`/api/applications/${submittedApp.id}/payments/checkout`)
      .set('X-CSRF-Token', a1.csrfToken);
    expect(closedCheckout.status).toBe(400);
    expect(closedCheckout.body.error.code).toBe('CYCLE_CLOSED');

    const closedPay = await a1.agent
      .post(`/api/applications/${submittedApp.id}/payments/pay`)
      .set('X-CSRF-Token', a1.csrfToken)
      .send({ method: SIMULATED_PAYMENT_METHODS[0], outcome: 'SUCCESS' });
    expect(closedPay.status).toBe(400);
    expect(closedPay.body.error.code).toBe('CYCLE_CLOSED');

    // Open cycle but expired applicationEnd date also blocks (400 CYCLE_CLOSED)
    await repos.cycles.update('cyc_2026_2027', {
      status: 'OPEN',
      applicationStart: '2020-01-01',
      applicationEnd: '2020-02-01',
    });
    const expiredCheckout = await a1.agent
      .post(`/api/applications/${submittedApp.id}/payments/checkout`)
      .set('X-CSRF-Token', a1.csrfToken);
    expect(expiredCheckout.status).toBe(400);
    expect(expiredCheckout.body.error.code).toBe('CYCLE_CLOSED');
  });

  it('creates sequential invoices (INV-2026-000001, 000002), reuses on repeat checkout, handles failure + retry on same invoice, and never creates admit card/seat at CONFIRMED', async () => {
    const a1 = await registerApplicant(app, 'flow1@example.com');
    const a2 = await registerApplicant(app, 'flow2@example.com');
    const app1 = await seedApplication(repos, a1.applicant.id, {
      status: 'DOCUMENTS_VERIFIED',
      programId: 'prog_unit_a',
    });
    const app2 = await seedApplication(repos, a2.applicant.id, {
      status: 'DOCUMENTS_VERIFIED',
      programId: 'prog_unit_b',
    });

    // Checkout 1 -> INV-2026-000001
    const c1 = await a1.agent
      .post(`/api/applications/${app1.id}/payments/checkout`)
      .set('X-CSRF-Token', a1.csrfToken);
    expect(c1.status).toBe(201);
    expect(c1.body.payment.invoiceNo).toBe('INV-2026-000001');
    expect(c1.body.payment.status).toBe('PENDING');
    expect(c1.body.payment.amount).toBe(1100);
    expect(c1.body.application.status).toBe('PAYMENT_PENDING');

    // Repeat checkout reuses INV-2026-000001 without duplicate invoice
    const c1Repeat = await a1.agent
      .post(`/api/applications/${app1.id}/payments/checkout`)
      .set('X-CSRF-Token', a1.csrfToken);
    expect(c1Repeat.status).toBe(200);
    expect(c1Repeat.body.payment.id).toBe(c1.body.payment.id);
    expect(c1Repeat.body.payment.invoiceNo).toBe('INV-2026-000001');

    // Checkout 2 -> INV-2026-000002
    const c2 = await a2.agent
      .post(`/api/applications/${app2.id}/payments/checkout`)
      .set('X-CSRF-Token', a2.csrfToken);
    expect(c2.status).toBe(201);
    expect(c2.body.payment.invoiceNo).toBe('INV-2026-000002');

    // Failed pay on app1 -> PAYMENT_FAILED with failureReason
    const failRes = await a1.agent
      .post(`/api/applications/${app1.id}/payments/pay`)
      .set('X-CSRF-Token', a1.csrfToken)
      .send({ method: SIMULATED_PAYMENT_METHODS[0], outcome: 'FAILURE' });
    expect(failRes.status).toBe(200);
    expect(failRes.body.outcome).toBe('FAILURE');
    expect(failRes.body.payment.status).toBe('FAILED');
    expect(failRes.body.payment.failureReason).toBeTruthy();
    expect(failRes.body.payment.invoiceNo).toBe('INV-2026-000001');
    expect(failRes.body.application.status).toBe('PAYMENT_FAILED');

    // Receipt on unpaid/failed returns 409
    const unpaidReceipt = await a1.agent.get(`/api/payments/${c1.body.payment.id}/receipt`);
    expect(unpaidReceipt.status).toBe(409);

    // Retry pay on app1 -> SUCCEEDS on same invoice with new attempt
    const retryRes = await a1.agent
      .post(`/api/applications/${app1.id}/payments/pay`)
      .set('X-CSRF-Token', a1.csrfToken)
      .send({ method: SIMULATED_PAYMENT_METHODS[1], outcome: 'SUCCESS' });
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.outcome).toBe('SUCCESS');
    expect(retryRes.body.payment.id).toBe(c1.body.payment.id);
    expect(retryRes.body.payment.invoiceNo).toBe('INV-2026-000001');
    expect(retryRes.body.payment.status).toBe('PAID');
    expect(retryRes.body.payment.transactionId.startsWith(`${GATEWAY_TXN_PREFIX}-`)).toBe(true);
    expect(retryRes.body.payment.paidAt).toBeTruthy();
    expect(retryRes.body.payment.attempts).toHaveLength(2);
    expect(retryRes.body.payment.attempts[0].transactionId).not.toBe(
      retryRes.body.payment.attempts[1].transactionId
    );
    expect(retryRes.body.application.status).toBe('CONFIRMED');

    // Notifications: 1 invoice + 1 failed + 1 confirmed = 3 total, exactly 1 confirmed notification
    const notifs = await repos.notifications.find((n) => n.userId === a1.user.id);
    expect(notifs.filter((n) => n.title === 'Payment received, application confirmed')).toHaveLength(
      1
    );

    // No admit card or seat plan is created at CONFIRMED
    const admitCardsFile = await fs
      .readFile(path.join(testEnv.DATA_DIR, 'admitCards.json'), 'utf8')
      .catch(() => '[]');
    const seatPlansFile = await fs
      .readFile(path.join(testEnv.DATA_DIR, 'seatPlans.json'), 'utf8')
      .catch(() => '[]');
    expect(JSON.parse(admitCardsFile)).toHaveLength(0);
    expect(JSON.parse(seatPlansFile)).toHaveLength(0);

    // Second pay on already CONFIRMED application returns 409
    const duplicatePay = await a1.agent
      .post(`/api/applications/${app1.id}/payments/pay`)
      .set('X-CSRF-Token', a1.csrfToken)
      .send({ method: SIMULATED_PAYMENT_METHODS[0], outcome: 'SUCCESS' });
    expect(duplicatePay.status).toBe(409);

    // Receipt available for owner
    const receiptRes = await a1.agent.get(`/api/payments/${c1.body.payment.id}/receipt`);
    expect(receiptRes.status).toBe(200);
    expect(receiptRes.body.receipt.invoiceNo).toBe('INV-2026-000001');
    expect(receiptRes.body.receipt.currency).toBe(PAYMENT_CURRENCY);
    expect(receiptRes.body.receipt.status).toBe('PAID');
    expect(receiptRes.body.receipt.amount).toBe(1100);
  });

  it('ignores outcome field in production and always succeeds', async () => {
    const prodDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aams-b6-prod-'));
    try {
      const prodEnv = loadEnv({
        NODE_ENV: 'production',
        PORT: '3000',
        JWT_SECRET: 'b6-prod-secret-key-at-least-32-chars-long',
        DATA_DIR: path.join(prodDir, 'data'),
        UPLOAD_DIR: path.join(prodDir, 'uploads'),
        ADMIN_SEED_EMAIL: 'admin.prod@aams.test',
        ADMIN_SEED_PASSWORD: 'AdminPassword123!',
      });
      const prodRepos = createRepositories(new JsonStore(prodEnv.DATA_DIR));
      await seedDatabase(prodRepos, prodEnv);
      const prodApp = createApp({ env: prodEnv, repos: prodRepos });

      const { agent, csrfToken } = await getCsrfAgent(prodApp);
      const reg = await agent
        .post('/api/auth/register')
        .set('X-CSRF-Token', csrfToken)
        .send({
          fullName: 'Prod Applicant',
          email: 'prod.pay@example.com',
          phone: '01712345678',
          password: 'Password123',
        });
      expect(reg.status).toBe(201);
      const csrf2 = (await agent.get('/api/auth/csrf')).body.csrfToken as string;

      const appRec = await seedApplication(prodRepos, reg.body.applicant.id, {
        status: 'DOCUMENTS_VERIFIED',
      });

      const res = await agent
        .post(`/api/applications/${appRec.id}/payments/pay`)
        .set('X-CSRF-Token', csrf2)
        .send({ method: SIMULATED_PAYMENT_METHODS[0], outcome: 'FAILURE' });
      expect(res.status).toBe(200);
      expect(res.body.outcome).toBe('SUCCESS');
      expect(res.body.payment.status).toBe('PAID');
      expect(res.body.application.status).toBe('CONFIRMED');
    } finally {
      await fs.rm(prodDir, { recursive: true, force: true });
    }
  });

  it('prevents duplicate PAID payments on parallel pay requests and rolls back atomically on notification write failure', async () => {
    const a1 = await registerApplicant(app, 'concurrent@example.com');
    const app1 = await seedApplication(repos, a1.applicant.id, {
      status: 'DOCUMENTS_VERIFIED',
    });

    const [p1, p2] = await Promise.all([
      a1.agent
        .post(`/api/applications/${app1.id}/payments/pay`)
        .set('X-CSRF-Token', a1.csrfToken)
        .send({ method: SIMULATED_PAYMENT_METHODS[0], outcome: 'SUCCESS' }),
      a1.agent
        .post(`/api/applications/${app1.id}/payments/pay`)
        .set('X-CSRF-Token', a1.csrfToken)
        .send({ method: SIMULATED_PAYMENT_METHODS[0], outcome: 'SUCCESS' }),
    ]);

    const statuses = [p1.status, p2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const paidList = await repos.payments.find(
      (p) => p.applicationId === app1.id && p.status === 'PAID'
    );
    expect(paidList).toHaveLength(1);

    // Atomic rollback test: simulate write failure on notifications.insert after payment write
    const app2 = await seedApplication(repos, a1.applicant.id, {
      status: 'DOCUMENTS_VERIFIED',
    });
    const origInsert = repos.notifications.insert.bind(repos.notifications);
    repos.notifications.insert = async () => {
      throw new Error('Simulated disk write failure on notifications');
    };
    try {
      const failAtomic = await a1.agent
        .post(`/api/applications/${app2.id}/payments/pay`)
        .set('X-CSRF-Token', a1.csrfToken)
        .send({ method: SIMULATED_PAYMENT_METHODS[0], outcome: 'SUCCESS' });
      expect(failAtomic.status).toBe(500);

      const app2After = await repos.applications.getById(app2.id);
      const app2Payments = await repos.payments.find((p) => p.applicationId === app2.id);
      const userNotifs = await repos.notifications.find((n) => n.userId === a1.user.id);
      expect(app2After?.status).toBe('DOCUMENTS_VERIFIED');
      expect(app2Payments).toHaveLength(0);
      expect(userNotifs).toHaveLength(1);
    } finally {
      repos.notifications.insert = origInsert;
    }
  });

  it('enforces cross-applicant ownership (403), applicant history scoping, admin RBAC, auth (401), CSRF (403) and rate limiting (429)', async () => {
    const a1 = await registerApplicant(app, 'owner@example.com');
    const a2 = await registerApplicant(app, 'other@example.com');
    const admin = await loginAdmin(app, testEnv);

    const app1 = await seedApplication(repos, a1.applicant.id, { status: 'DOCUMENTS_VERIFIED' });
    const app2 = await seedApplication(repos, a2.applicant.id, { status: 'DOCUMENTS_VERIFIED' });

    const pay1 = await a1.agent
      .post(`/api/applications/${app1.id}/payments/pay`)
      .set('X-CSRF-Token', a1.csrfToken)
      .send({ method: SIMULATED_PAYMENT_METHODS[0], outcome: 'SUCCESS' });
    expect(pay1.status).toBe(200);

    await a2.agent
      .post(`/api/applications/${app2.id}/payments/pay`)
      .set('X-CSRF-Token', a2.csrfToken)
      .send({ method: SIMULATED_PAYMENT_METHODS[1], outcome: 'SUCCESS' });

    // Unauthenticated returns 401
    const unauthSummary = await request(app).get(`/api/applications/${app1.id}/payment-summary`);
    expect(unauthSummary.status).toBe(401);

    // Cross-applicant summary, checkout, pay, receipt -> 403
    expect((await a2.agent.get(`/api/applications/${app1.id}/payment-summary`)).status).toBe(403);
    expect(
      (
        await a2.agent
          .post(`/api/applications/${app1.id}/payments/checkout`)
          .set('X-CSRF-Token', a2.csrfToken)
      ).status
    ).toBe(403);
    expect((await a2.agent.get(`/api/payments/${pay1.body.payment.id}/receipt`)).status).toBe(403);

    // Admin can view summary and receipt
    expect((await admin.agent.get(`/api/applications/${app1.id}/payment-summary`)).status).toBe(200);
    expect((await admin.agent.get(`/api/payments/${pay1.body.payment.id}/receipt`)).status).toBe(200);

    // Applicant history lists only own payments
    const hist1 = await a1.agent.get('/api/applicant/payments');
    expect(hist1.status).toBe(200);
    expect(hist1.body.payments).toHaveLength(1);
    expect(hist1.body.payments[0].applicantId).toBe(a1.applicant.id);

    // Applicant calling /api/admin/payments gets 403
    expect((await a1.agent.get('/api/admin/payments')).status).toBe(403);

    // Missing CSRF token returns 403
    const noCsrf = await a2.agent.post(`/api/applications/${app2.id}/payments/checkout`);
    expect(noCsrf.status).toBe(403);

    // Rate limit: 20 payment requests per 15 min per user -> 21st returns 429
    const a3 = await registerApplicant(app, 'ratelimit@example.com');
    const app3 = await seedApplication(repos, a3.applicant.id, { status: 'DOCUMENTS_VERIFIED' });
    for (let i = 0; i < 20; i += 1) {
      const r = await a3.agent
        .post(`/api/applications/${app3.id}/payments/checkout`)
        .set('X-CSRF-Token', a3.csrfToken);
      expect([200, 201]).toContain(r.status);
    }
    const overLimit = await a3.agent
      .post(`/api/applications/${app3.id}/payments/checkout`)
      .set('X-CSRF-Token', a3.csrfToken);
    expect(overLimit.status).toBe(429);
    expect(overLimit.body.error.code).toBe('RATE_LIMITED');
  });

  it('supports admin payment filters, pagination, limit cap, totals accuracy, manual mark-paid/failed validation, and CSV injection neutralization', async () => {
    const evilApplicant = await registerApplicant(app, 'evil@example.com', '=CMD("calc")');
    const bob = await registerApplicant(app, 'bob@example.com', 'Bob Rahman');
    const carol = await registerApplicant(app, 'carol@example.com', 'Carol Akter');
    const admin = await loginAdmin(app, testEnv);

    const app1 = await seedApplication(repos, evilApplicant.applicant.id, {
      status: 'DOCUMENTS_VERIFIED',
      programId: 'prog_unit_a',
      applicationNo: 'AAMS-2026-100001',
    });
    const app2 = await seedApplication(repos, bob.applicant.id, {
      status: 'DOCUMENTS_VERIFIED',
      programId: 'prog_unit_b',
      applicationNo: 'AAMS-2026-100002',
    });
    const app3 = await seedApplication(repos, carol.applicant.id, {
      status: 'DOCUMENTS_VERIFIED',
      programId: 'prog_unit_c',
      applicationNo: 'AAMS-2026-100003',
    });

    // app1: PAID (1100), app2: PENDING (950), app3: FAILED (950)
    const p1Res = await evilApplicant.agent
      .post(`/api/applications/${app1.id}/payments/pay`)
      .set('X-CSRF-Token', evilApplicant.csrfToken)
      .send({ method: SIMULATED_PAYMENT_METHODS[0], outcome: 'SUCCESS' });
    expect(p1Res.status).toBe(200);

    const p2Res = await bob.agent
      .post(`/api/applications/${app2.id}/payments/checkout`)
      .set('X-CSRF-Token', bob.csrfToken);
    expect(p2Res.status).toBe(201);

    const p3Res = await carol.agent
      .post(`/api/applications/${app3.id}/payments/pay`)
      .set('X-CSRF-Token', carol.csrfToken)
      .send({ method: SIMULATED_PAYMENT_METHODS[2], outcome: 'FAILURE' });
    expect(p3Res.status).toBe(200);

    // Admin list, totals, pagination, and limit cap
    const listAll = await admin.agent.get('/api/admin/payments?limit=500');
    expect(listAll.status).toBe(200);
    expect(listAll.body.limit).toBe(100);
    expect(listAll.body.payments).toHaveLength(3);
    expect(listAll.body.totals.totalCollected).toBe(1100);
    expect(listAll.body.totals.paidCount).toBe(1);
    expect(listAll.body.totals.pendingCount).toBe(1);
    expect(listAll.body.totals.failedCount).toBe(1);
    expect(JSON.stringify(listAll.body)).not.toContain('passwordHash');

    // Pagination page=1&limit=2 and search filter
    const paged = await admin.agent.get('/api/admin/payments?page=1&limit=2');
    expect(paged.status).toBe(200);
    expect(paged.body.payments).toHaveLength(2);
    expect(paged.body.total).toBe(3);

    const searched = await admin.agent.get('/api/admin/payments?search=AAMS-2026-100002');
    expect(searched.status).toBe(200);
    expect(searched.body.payments).toHaveLength(1);
    expect(searched.body.payments[0].applicantName).toBe('Bob Rahman');

    // Admin application detail check
    const appDetailRes = await admin.agent.get(`/api/admin/applications/${app1.id}`);
    expect(appDetailRes.status).toBe(200);
    expect(appDetailRes.body.application.id).toBe(app1.id);
    expect(JSON.stringify(appDetailRes.body)).not.toContain('passwordHash');

    // CSV export check + formula injection neutralization
    const csvRes = await admin.agent.get('/api/admin/payments/export.csv');
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.headers['content-disposition']).toContain('attachment;');
    expect(csvRes.text).toContain('AAMS-2026-100001');
    expect(csvRes.text).toContain('Bob Rahman');
    expect(csvRes.text).toContain('\'=CMD(""calc"")');

    // Mark-paid validation (< 10 chars -> 400)
    const shortReason = await admin.agent
      .post(`/api/admin/payments/${p2Res.body.payment.id}/mark-paid`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'too short' });
    expect(shortReason.status).toBe(400);
    expect(shortReason.body.error.code).toBe('VALIDATION_ERROR');

    // Mark-paid / mark-failed on already PAID returns 409
    expect(
      (
        await admin.agent
          .post(`/api/admin/payments/${p1Res.body.payment.id}/mark-paid`)
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ reason: 'Already verified earlier by gateway.' })
      ).status
    ).toBe(409);
    expect(
      (
        await admin.agent
          .post(`/api/admin/payments/${p1Res.body.payment.id}/mark-failed`)
          .set('X-CSRF-Token', admin.csrfToken)
          .send({ reason: 'Trying to fail an already paid invoice.' })
      ).status
    ).toBe(409);

    // Valid manual mark-paid on PENDING payment (app2)
    const manualPaid = await admin.agent
      .post(`/api/admin/payments/${p2Res.body.payment.id}/mark-paid`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'Verified Sonali Bank deposit slip #88321 at desk.' });
    expect(manualPaid.status).toBe(200);
    expect(manualPaid.body.payment.status).toBe('PAID');
    expect(manualPaid.body.payment.method).toBe(MANUAL_PAYMENT_METHOD);
    expect(manualPaid.body.payment.transactionId.startsWith(`${MANUAL_TXN_PREFIX}-`)).toBe(true);
    expect(manualPaid.body.application.status).toBe('CONFIRMED');

    // Audit log + Notification + detail view
    const detailAfter = await admin.agent.get(`/api/admin/payments/${p2Res.body.payment.id}`);
    expect(detailAfter.status).toBe(200);
    expect(detailAfter.body.logs).toHaveLength(1);
    expect(detailAfter.body.logs[0].action).toBe('MARK_PAYMENT_PAID_MANUAL');
    expect(JSON.stringify(detailAfter.body)).not.toContain('passwordHash');

    const bobNotifs = await repos.notifications.find((n) => n.userId === bob.user.id);
    expect(bobNotifs.some((n) => n.title === 'Payment received, application confirmed')).toBe(true);

    // Totals now equal sum of PAID amounts (1100 + 950 = 2050)
    const updatedTotals = await admin.agent.get('/api/admin/payments');
    expect(updatedTotals.body.totals.totalCollected).toBe(2050);
    expect(updatedTotals.body.totals.paidCount).toBe(2);
  });
});
