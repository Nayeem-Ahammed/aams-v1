import { describe, expect, it } from 'vitest';
import { inspectLegacyLocalStorage, type StorageReader } from '../src/services/legacyImportService';

function createMemoryStorage(entries: Record<string, string>): StorageReader {
  const keys = Object.keys(entries);
  return {
    get length() {
      return keys.length;
    },
    key(index: number) {
      return keys[index] ?? null;
    },
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(entries, key) ? entries[key] : null;
    },
  };
}

describe('legacyImportService.inspectLegacyLocalStorage', () => {
  it('parses legacy collections and normalizes singular aams_application entries', () => {
    const storage = createMemoryStorage({
      aams_users: JSON.stringify([
        {
          id: 'usr_stu_1',
          email: 'student1@example.com',
          fullName: 'Student One',
          phone: '01711111111',
          role: 'APPLICANT',
        },
        {
          id: 'usr_admin_1',
          email: 'admin@example.com',
          fullName: 'Portal Admin',
          role: 'ADMIN',
        },
      ]),
      aams_applicants: JSON.stringify([
        {
          id: 'app_prof_1',
          userId: 'usr_stu_1',
          dateOfBirth: '2007-05-01',
          gender: 'Female',
          guardianName: 'Guardian One',
          address: 'Cumilla',
          quota: 'General',
        },
      ]),
      aams_programs: JSON.stringify([
        {
          id: 'prog_unit_a',
          cycleId: 'cyc_2026_2027',
          unitCode: 'A',
          name: 'Science Unit',
          totalSeats: 200,
          applicationFee: 700,
          minSscGpa: 3.5,
          minHscGpa: 3.5,
          minCombinedGpa: 7.5,
          allowedGroups: ['SCIENCE'],
          examDate: '2026-10-15',
          examTime: '10:00 AM',
        },
      ]),
      aams_applications: JSON.stringify([
        {
          id: 'app_1',
          applicantId: 'app_prof_1',
          cycleId: 'cyc_2026_2027',
          programId: 'prog_unit_a',
          applicationNo: 'AAMS-2026-0001',
          status: 'CONFIRMED',
          eligibilityStatus: 'ELIGIBLE',
        },
      ]),
      // Legacy singular key with missing unitId/createdAt/zone and one duplicate ID
      aams_application: JSON.stringify([
        {
          id: 'app_1',
          applicantId: 'app_prof_1',
          programId: 'prog_unit_a',
          status: 'DRAFT',
        },
        {
          id: 'app_2',
          applicantId: 'app_prof_1',
          programId: 'prog_unit_a',
          status: 'SUBMITTED',
          submittedAt: '2026-08-01T10:00:00.000Z',
        },
      ]),
      aams_payments: JSON.stringify([
        {
          id: 'pay_1',
          applicationId: 'app_1',
          applicantId: 'app_prof_1',
          amount: 700,
          method: 'bKash',
          transactionId: 'TXN123',
          status: 'PAID',
          paidAt: '2026-08-01T11:00:00.000Z',
          createdAt: '2026-08-01T10:55:00.000Z',
          updatedAt: '2026-08-01T11:00:00.000Z',
        },
      ]),
    });

    const snapshot = inspectLegacyLocalStorage(storage);

    expect(snapshot.hasLegacySingularApplication).toBe(true);
    expect(snapshot.users).toHaveLength(2);
    expect(snapshot.users[1].role).toBe('ADMIN');
    expect(snapshot.applicants).toHaveLength(1);
    expect(snapshot.programs).toHaveLength(1);
    expect(snapshot.payments).toHaveLength(1);

    // Deduplicated app_1 + normalized app_2
    expect(snapshot.applications).toHaveLength(2);
    const app2 = snapshot.applications.find((a) => a.id === 'app_2');
    expect(app2).toBeDefined();
    expect(app2?.unitId).toBe('prog_unit_a');
    expect(app2?.zone).toBe('');
    expect(app2?.createdAt).toBe('2026-08-01T10:00:00.000Z');
    expect(snapshot.totalRecords).toBe(7);
  });

  it('ignores isolated test namespace keys and malformed JSON payloads', () => {
    const storage = createMemoryStorage({
      aams_test_applications: JSON.stringify([
        { id: 'test_app', applicantId: 'test_stu', programId: 'prog_unit_a' },
      ]),
      aams_applications: '{broken-json',
    });

    const snapshot = inspectLegacyLocalStorage(storage);

    expect(snapshot.applications).toHaveLength(0);
    expect(snapshot.totalRecords).toBe(0);
  });
});
