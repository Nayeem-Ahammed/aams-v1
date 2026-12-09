import { describe, expect, it } from 'vitest';
import type { AcademicRecord, ApplicantVerificationRecord } from '../src/data/types';
import { extractAcademicOverview } from '../src/pages/applicant/ApplicantDashboardPage';

describe('ApplicantDashboardPage academic overview extraction', () => {
  it('returns unverified fallback values when no record or verification exists', () => {
    expect(extractAcademicOverview(null, null)).toEqual({
      hasRecord: false,
      sscRoll: '—',
      sscBoard: '—',
      sscGpa: '—',
      hscRoll: '—',
      hscBoard: '—',
      hscGpa: '—',
    });
  });

  it('extracts SSC and HSC roll, board, and GPA from local AcademicRecord', () => {
    const record: AcademicRecord = {
      id: 'acad_1',
      applicantId: 'appl_1',
      sscBoard: 'Cumilla',
      sscRoll: '102030',
      sscYear: 2024,
      sscGroup: 'SCIENCE',
      sscGpa: 5,
      hscBoard: 'Dhaka',
      hscRoll: '405060',
      hscYear: 2026,
      hscGroup: 'SCIENCE',
      hscGpa: 4.83,
    };

    expect(extractAcademicOverview(record, null)).toEqual({
      hasRecord: true,
      sscRoll: '102030',
      sscBoard: 'Cumilla',
      sscGpa: '5.00',
      hscRoll: '405060',
      hscBoard: 'Dhaka',
      hscGpa: '4.83',
    });
  });

  it('extracts SSC and HSC roll, board, and GPA from API ApplicantVerificationRecord', () => {
    const verification: ApplicantVerificationRecord = {
      id: 'ver_1',
      applicantId: 'appl_1',
      student_id: 'STU-2026-01',
      ssc: { roll: '223344', board_name: 'Chattogram', gpa: 4.9 },
      hsc: { roll: '556677', board_name: 'Cumilla', gpa: 4.75 },
      hscGroup: 'SCIENCE',
      verifiedAt: '2026-04-01T10:00:00.000Z',
    };

    expect(extractAcademicOverview(null, verification)).toEqual({
      hasRecord: true,
      sscRoll: '223344',
      sscBoard: 'Chattogram',
      sscGpa: '4.90',
      hscRoll: '556677',
      hscBoard: 'Cumilla',
      hscGpa: '4.75',
    });
  });
});
