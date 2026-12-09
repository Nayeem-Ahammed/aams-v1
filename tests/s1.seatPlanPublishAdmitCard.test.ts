import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  initializeSeedData,
  setCollection,
} from '../src/data/store';
import type { AdmitCard, Application, Payment, SeatPlan } from '../src/data/types';
import { admitCardService } from '../src/services/admitCardService';
import { notificationService } from '../src/services/notificationService';
import { seatPlanService } from '../src/services/seatPlanService';
import { sessionService } from '../src/services/sessionService';

function createMemoryLocalStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('UPGRADE S1: Seat plan publish + notification + admit card print/PDF (localStorage mode)', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryLocalStorage(),
      configurable: true,
      writable: true,
    });
  });

  it('blocks publishing when seat plan has zero seat assignments', async () => {
    initializeSeedData();
    await sessionService.setSession('usr_admin_1', 'ADMIN');

    await expect(
      seatPlanService.publishSeatPlan('prog_unit_a', 'usr_admin_1')
    ).rejects.toThrow(/no seat assignments/i);
  });

  it('enforces draft -> publish -> notification (no duplicates) -> admit card per application -> unpublish hiding', async () => {
    initializeSeedData();

    const now = new Date().toISOString();
    const appA: Application = {
      id: 'app_s1_unit_a',
      applicantId: 'app_prof_1',
      cycleId: 'cyc_2026_2027',
      unitId: 'prog_unit_a',
      programId: 'prog_unit_a',
      zone: 'Cumilla',
      applicationNo: 'AAMS-2026-S10001',
      status: 'ADMIT_CARD_ISSUED',
      eligibilityStatus: 'ELIGIBLE',
      formSnapshot: {
        dateOfBirth: '2007-05-14',
        gender: 'Female',
        nationality: 'Bangladeshi',
        religion: 'Islam',
        bloodGroup: 'A+',
        fatherName: 'Md. Abdul Karim',
        motherName: 'Rahima Begum',
        guardianPhone: '01711223344',
        guardianOccupation: 'Service',
        presentAddress: 'Kandirpar, Cumilla',
        permanentAddress: 'Kandirpar, Cumilla',
        sameAsPresentAddress: true,
        district: 'Cumilla',
        quota: 'None',
      },
      createdAt: now,
      submittedAt: now,
      updatedAt: now,
    };

    // Second unit application for the same applicant (multi-unit invariant)
    const appB: Application = {
      ...appA,
      id: 'app_s1_unit_b',
      unitId: 'prog_unit_b',
      programId: 'prog_unit_b',
      applicationNo: 'AAMS-2026-S10002',
    };

    const payA: Payment = {
      id: 'pay_s1_a',
      applicationId: appA.id,
      applicantId: 'app_prof_1',
      invoiceNo: 'INV-S1-A',
      amount: 1100,
      method: 'bKash (Simulated)',
      transactionId: 'TXN_S1_A',
      status: 'PAID',
      paidAt: now,
    };

    const payB: Payment = {
      ...payA,
      id: 'pay_s1_b',
      applicationId: appB.id,
      invoiceNo: 'INV-S1-B',
      transactionId: 'TXN_S1_B',
    };

    const cardA: AdmitCard = {
      id: 'ac_s1_a',
      applicantId: 'app_prof_1',
      cycleId: 'cyc_2026_2027',
      applicationId: appA.id,
      rollNumber: '100901',
      issuedAt: now,
      examDate: '2027-03-12',
      examTime: '10:00 AM',
    };

    const cardB: AdmitCard = {
      ...cardA,
      id: 'ac_s1_b',
      applicationId: appB.id,
      rollNumber: '200901',
      examDate: '2027-03-14',
      examTime: '10:00 AM',
    };

    setCollection(AAMS_STORAGE_KEYS.APPLICATIONS, [appA, appB]);
    setCollection(AAMS_STORAGE_KEYS.PAYMENTS, [payA, payB]);
    setCollection(AAMS_STORAGE_KEYS.ADMIT_CARDS, [cardA, cardB]);
    setCollection(AAMS_STORAGE_KEYS.SEAT_PLANS, []);
    setCollection(AAMS_STORAGE_KEYS.NOTIFICATIONS, []);

    // Admin allocates seats for Unit A & Unit B (same applicant across two units works cleanly!)
    await sessionService.setSession('usr_admin_1', 'ADMIN');
    const allocA = await seatPlanService.allocateSeats('prog_unit_a', ['room_101'], 'usr_admin_1');
    const allocB = await seatPlanService.allocateSeats('prog_unit_b', ['room_101'], 'usr_admin_1');

    expect(allocA.allocatedCount).toBe(1);
    expect(allocA.seats[0].status).toBe('draft');
    expect(allocA.seats[0].isPublished).toBe(false);
    expect(allocB.allocatedCount).toBe(1);
    expect(allocB.seats[0].status).toBe('draft');

    // Applicant sees NOTHING from draft plan
    await sessionService.setSession('usr_applicant_1', 'APPLICANT');
    const draftSeatA = await seatPlanService.getMySeat('app_prof_1', appA.id);
    expect(draftSeatA.state).toBe('NOT_PUBLISHED');
    expect(draftSeatA.seat).toBeNull();

    const draftCardA = await admitCardService.getMyAdmitCard('app_prof_1', appA.id);
    expect(draftCardA?.isSeatPublished).toBe(false);
    expect(draftCardA?.seat).toBeNull();

    // Admin publishes Unit A seat plan ONLY (Unit B remains draft)
    await sessionService.setSession('usr_admin_1', 'ADMIN');
    const publishRes = await seatPlanService.publishSeatPlan('prog_unit_a', 'usr_admin_1');
    expect(publishRes.publishedCount).toBe(1);

    const statusA = await seatPlanService.getAllocationStatus('prog_unit_a');
    expect(statusA.status).toBe('published');
    expect(statusA.isPublished).toBe(true);
    expect(statusA.publishedAt).toBeTruthy();

    // Verify SeatPlan stored status === 'published' and publishedAt
    const storedSeats = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const storedSeatA = storedSeats.find((s) => s.applicationId === appA.id);
    const storedSeatB = storedSeats.find((s) => s.applicationId === appB.id);
    expect(storedSeatA?.status).toBe('published');
    expect(storedSeatA?.publishedAt).toBeTruthy();
    expect(storedSeatB?.status).toBe('draft');

    // Calling publish again is blocked and creates zero duplicate notifications
    await expect(
      seatPlanService.publishSeatPlan('prog_unit_a', 'usr_admin_1')
    ).rejects.toThrow(/already published/i);

    // Applicant sees notification for Unit A mentioning unit & exam date
    await sessionService.setSession('usr_applicant_1', 'APPLICANT');
    const notifs = await notificationService.getNotificationsByApplicant('app_prof_1');
    const seatNotifs = notifs.filter((n) => n.type === 'seat_plan_published');
    expect(seatNotifs).toHaveLength(1);
    expect(seatNotifs[0]).toMatchObject({
      applicantId: 'app_prof_1',
      applicationId: appA.id,
      type: 'seat_plan_published',
      isRead: false,
      link: `/applicant/admit-card?applicationId=${encodeURIComponent(appA.id)}`,
    });
    expect(seatNotifs[0].message).toContain('Unit A');
    expect(seatNotifs[0].message).toContain('2027-03-12');

    // Clicking / opening notification marks as read
    await notificationService.markAsRead(seatNotifs[0].id);
    const notifsAfterRead = await notificationService.getNotificationsByApplicant('app_prof_1');
    expect(notifsAfterRead[0].isRead).toBe(true);

    // Applicant opens Admit Card for Unit A (published + paid), while Unit B (draft) still has no seat
    const publishedCardA = await admitCardService.getMyAdmitCard('app_prof_1', appA.id);
    expect(publishedCardA?.isSeatPublished).toBe(true);
    expect(publishedCardA?.isPaid).toBe(true);
    expect(publishedCardA?.admitCard.rollNumber).toBe('100901');
    expect(publishedCardA?.seat?.seatNumber).toBe(1);
    expect(publishedCardA?.seat?.roomNumber).toBeTruthy();
    expect(publishedCardA?.seat?.centerName).toBeTruthy();
    expect(publishedCardA?.instructions.length).toBeGreaterThan(0);

    const stillDraftCardB = await admitCardService.getMyAdmitCard('app_prof_1', appB.id);
    expect(stillDraftCardB?.isSeatPublished).toBe(false);
    expect(stillDraftCardB?.seat).toBeNull();

    // Admin unpublishes Unit A -> admit card & seat details hidden again; re-publishing creates no duplicate notification
    await sessionService.setSession('usr_admin_1', 'ADMIN');
    await seatPlanService.unpublishSeatPlan(
      'prog_unit_a',
      'usr_admin_1',
      'Room capacity adjustment requested by hall coordinator.'
    );
    const statusAfterUnpub = await seatPlanService.getAllocationStatus('prog_unit_a');
    expect(statusAfterUnpub.status).toBe('draft');
    expect(statusAfterUnpub.isPublished).toBe(false);

    await sessionService.setSession('usr_applicant_1', 'APPLICANT');
    const seatAfterUnpub = await seatPlanService.getMySeat('app_prof_1', appA.id);
    expect(seatAfterUnpub.state).toBe('NOT_PUBLISHED');
    expect(seatAfterUnpub.seat).toBeNull();

    const cardAfterUnpub = await admitCardService.getMyAdmitCard('app_prof_1', appA.id);
    expect(cardAfterUnpub?.isSeatPublished).toBe(false);
    expect(cardAfterUnpub?.seat).toBeNull();

    // Re-publish does not duplicate seat_plan_published notifications for same application
    await sessionService.setSession('usr_admin_1', 'ADMIN');
    await seatPlanService.publishSeatPlan('prog_unit_a', 'usr_admin_1');
    await sessionService.setSession('usr_applicant_1', 'APPLICANT');
    const notifsAfterRepublish = await notificationService.getNotificationsByApplicant('app_prof_1');
    expect(notifsAfterRepublish.filter((n) => n.type === 'seat_plan_published')).toHaveLength(1);
  });

  it('makes admin-generated admit card accessible immediately before seat plan allocation/publish', async () => {
    initializeSeedData();
    const now = new Date().toISOString();
    const confirmedApp: Application = {
      id: 'app_gen_first',
      applicantId: 'app_prof_1',
      cycleId: 'cyc_2026_2027',
      unitId: 'prog_unit_a',
      programId: 'prog_unit_a',
      zone: 'Cumilla',
      applicationNo: 'AAMS-2026-GEN01',
      status: 'CONFIRMED',
      eligibilityStatus: 'ELIGIBLE',
      createdAt: now,
      submittedAt: now,
      updatedAt: now,
    };
    const paidRecord: Payment = {
      id: 'pay_gen_first',
      applicationId: confirmedApp.id,
      applicantId: 'app_prof_1',
      invoiceNo: 'INV-GEN-1',
      amount: 1100,
      method: 'bKash (Simulated)',
      transactionId: 'TXN_GEN_1',
      status: 'PAID',
      paidAt: now,
    };

    setCollection(AAMS_STORAGE_KEYS.APPLICATIONS, [confirmedApp]);
    setCollection(AAMS_STORAGE_KEYS.PAYMENTS, [paidRecord]);
    setCollection(AAMS_STORAGE_KEYS.ADMIT_CARDS, []);
    setCollection(AAMS_STORAGE_KEYS.SEAT_PLANS, []);
    setCollection(AAMS_STORAGE_KEYS.NOTIFICATIONS, []);

    await sessionService.setSession('usr_admin_1', 'ADMIN');
    const genRes = await admitCardService.generateAdmitCards('prog_unit_a', 'usr_admin_1');
    expect(genRes.generated).toBe(1);

    await sessionService.setSession('usr_applicant_1', 'APPLICANT');
    const cards = await admitCardService.getMyAdmitCards('app_prof_1');
    expect(cards).toHaveLength(1);
    expect(cards[0].admitCard.rollNumber).toBe(genRes.generatedCards[0].rollNumber);
    expect(cards[0].isPaid).toBe(true);
    expect(cards[0].isSeatPublished).toBe(false);
    expect(cards[0].seat).toBeNull();

    const notifs = await notificationService.getNotificationsByApplicant('app_prof_1');
    expect(notifs[0]).toMatchObject({
      type: 'admit_card_issued',
      applicationId: confirmedApp.id,
      link: `/applicant/admit-card?applicationId=${encodeURIComponent(confirmedApp.id)}`,
    });
  });

  it('auto-allocates random seats, publishes seat plan, and attaches seat to admit card when autoAllocateAndPublish is true', async () => {
    initializeSeedData();
    const now = new Date().toISOString();
    const confirmedApp1: Application = {
      id: 'app_auto_1',
      applicantId: 'app_prof_1',
      cycleId: 'cyc_2026_2027',
      unitId: 'prog_unit_a',
      programId: 'prog_unit_a',
      zone: 'Cumilla',
      applicationNo: 'AAMS-2026-AUTO1',
      status: 'CONFIRMED',
      eligibilityStatus: 'ELIGIBLE',
      createdAt: now,
      submittedAt: now,
      updatedAt: now,
    };
    const confirmedApp2: Application = {
      ...confirmedApp1,
      id: 'app_auto_2',
      applicantId: 'app_prof_2',
      applicationNo: 'AAMS-2026-AUTO2',
    };

    const pay1: Payment = {
      id: 'pay_auto_1',
      applicationId: confirmedApp1.id,
      applicantId: 'app_prof_1',
      invoiceNo: 'INV-AUTO-1',
      amount: 1100,
      method: 'bKash (Simulated)',
      transactionId: 'TXN_AUTO_1',
      status: 'PAID',
      paidAt: now,
    };
    const pay2: Payment = {
      ...pay1,
      id: 'pay_auto_2',
      applicationId: confirmedApp2.id,
      applicantId: 'app_prof_2',
      invoiceNo: 'INV-AUTO-2',
      transactionId: 'TXN_AUTO_2',
    };

    setCollection(AAMS_STORAGE_KEYS.APPLICATIONS, [confirmedApp1, confirmedApp2]);
    setCollection(AAMS_STORAGE_KEYS.PAYMENTS, [pay1, pay2]);
    setCollection(AAMS_STORAGE_KEYS.ADMIT_CARDS, []);
    setCollection(AAMS_STORAGE_KEYS.SEAT_PLANS, []);
    setCollection(AAMS_STORAGE_KEYS.NOTIFICATIONS, []);

    await sessionService.setSession('usr_admin_1', 'ADMIN');
    const res = await admitCardService.generateAdmitCards('prog_unit_a', 'usr_admin_1', {
      autoAllocateAndPublish: true,
    });

    expect(res.generated).toBe(2);
    expect(res.seatAssignedCount).toBe(2);
    expect(res.seatPublishedCount).toBe(2);
    expect(res.unseatedApplicantsCount).toBe(0);
    expect(res.seatInsufficient).toBe(false);

    const seats = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    expect(seats).toHaveLength(2);
    for (const s of seats) {
      expect(s.status).toBe('published');
      expect(s.isPublished).toBe(true);
      expect(s.publishedAt).toBeTruthy();
    }

    await sessionService.setSession('usr_applicant_1', 'APPLICANT');
    const cardView = await admitCardService.getMyAdmitCard('app_prof_1', confirmedApp1.id);
    expect(cardView?.isSeatPublished).toBe(true);
    expect(cardView?.seat).not.toBeNull();
    expect(cardView?.seat?.seatNumber).toBeGreaterThanOrEqual(1);
    expect(cardView?.seat?.roomNumber).toBeTruthy();

    const notifs = await notificationService.getNotificationsByApplicant('app_prof_1');
    expect(notifs.some((n) => n.type === 'seat_plan_published' && n.applicationId === confirmedApp1.id)).toBe(true);
  });

  it('informs admin when available exam seats are fewer than applicants during autoAllocateAndPublish generation', async () => {
    initializeSeedData();
    const now = new Date().toISOString();

    // Limit active exam rooms to a single 2-seat room
    setCollection(AAMS_STORAGE_KEYS.EXAM_ROOMS, [
      {
        id: 'room_tiny_1',
        centerId: 'cen_main_campus',
        buildingName: 'Science Annex',
        roomNumber: 'S-1',
        floor: '1st Floor',
        capacity: 2,
        isActive: true,
      },
    ]);

    const apps: Application[] = ['app_prof_1', 'app_prof_2', 'app_prof_3'].map((applicantId, idx) => ({
      id: `app_cap_${idx + 1}`,
      applicantId,
      cycleId: 'cyc_2026_2027',
      unitId: 'prog_unit_a',
      programId: 'prog_unit_a',
      zone: 'Cumilla',
      applicationNo: `AAMS-2026-CAP0${idx + 1}`,
      status: 'CONFIRMED',
      eligibilityStatus: 'ELIGIBLE',
      createdAt: now,
      submittedAt: now,
      updatedAt: now,
    }));

    const payments: Payment[] = apps.map((app, idx) => ({
      id: `pay_cap_${idx + 1}`,
      applicationId: app.id,
      applicantId: app.applicantId,
      invoiceNo: `INV-CAP-${idx + 1}`,
      amount: 1100,
      method: 'bKash (Simulated)',
      transactionId: `TXN_CAP_${idx + 1}`,
      status: 'PAID',
      paidAt: now,
    }));

    setCollection(AAMS_STORAGE_KEYS.APPLICATIONS, apps);
    setCollection(AAMS_STORAGE_KEYS.PAYMENTS, payments);
    setCollection(AAMS_STORAGE_KEYS.ADMIT_CARDS, []);
    setCollection(AAMS_STORAGE_KEYS.SEAT_PLANS, []);
    setCollection(AAMS_STORAGE_KEYS.NOTIFICATIONS, []);

    await sessionService.setSession('usr_admin_1', 'ADMIN');
    const res = await admitCardService.generateAdmitCards('prog_unit_a', 'usr_admin_1', {
      autoAllocateAndPublish: true,
    });

    expect(res.generated).toBe(3);
    expect(res.neededSeats).toBe(3);
    expect(res.availableSeats).toBe(2);
    expect(res.seatAssignedCount).toBe(2);
    expect(res.seatPublishedCount).toBe(2);
    expect(res.unseatedApplicantsCount).toBe(1);
    expect(res.seatInsufficient).toBe(true);
    expect(res.seatMessage).toMatch(/insufficient/i);
    expect(res.seatMessage).toContain('3');
    expect(res.seatMessage).toContain('2');
  });

  it('includes @media print rules hiding navbar, sidebar, and buttons on A4 page', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/globals.css'), 'utf8');
    expect(css).toContain('@media print');
    expect(css).toContain('body.aams-printing-admit-card header');
    expect(css).toContain('body.aams-printing-admit-card aside');
    expect(css).toContain('body.aams-printing-admit-card .aams-no-print');
    expect(css).toContain('body.aams-printing-admit-card .aams-print-admit-card-root');
    expect(css).toContain('size: A4 portrait');
  });
});
