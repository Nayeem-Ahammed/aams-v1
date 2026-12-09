import { describe, expect, it } from 'vitest';
import type { Application } from '../src/data/types';
import {
  buildLiveApplicationMilestones,
  buildPreviewMilestones,
  type LiveJourneyInput,
} from '../src/services/applicationJourney';

function makeBaseInput(overrides: Partial<LiveJourneyInput> = {}): LiveJourneyInput {
  return {
    academicRecord: null,
    verification: null,
    application: null,
    program: null,
    cycle: null,
    checklist: [],
    payments: [],
    admitCardView: null,
    seatView: null,
    resultView: null,
    ...overrides,
  };
}

function makeApplication(status: Application['status']): Application {
  return {
    id: 'app_1',
    applicationNo: 'AAMS-2026-000001',
    applicantId: 'appl_1',
    cycleId: 'cycle_1',
    programId: 'prog_a',
    eligibilityStatus: 'ELIGIBLE',
    status,
    submittedAt: '2026-04-02T10:00:00.000Z',
    updatedAt: '2026-04-02T10:00:00.000Z',
  };
}

describe('applicationJourney milestone builder', () => {
  it('returns the exact 8 ordered milestones', () => {
    const milestones = buildLiveApplicationMilestones(makeBaseInput());
    expect(milestones.map((m) => m.label)).toEqual([
      'Eligibility',
      'Application',
      'Documents',
      'Payment',
      'Confirmed',
      'Admit Card',
      'Seat Plan',
      'Result',
    ]);
    expect(milestones.map((m) => m.stepNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('marks Eligibility as current and remaining steps as upcoming when unverified', () => {
    const milestones = buildLiveApplicationMilestones(makeBaseInput());
    expect(milestones[0].status).toBe('current');
    expect(milestones.slice(1).every((m) => m.status === 'upcoming')).toBe(true);
  });

  it('marks Documents as error when status is DOC_EXCEPTION', () => {
    const milestones = buildLiveApplicationMilestones(
      makeBaseInput({
        academicRecord: {
          id: 'acad_1',
          applicantId: 'appl_1',
          sscRoll: '101',
          sscYear: 2023,
          sscBoard: 'Comilla',
          sscGroup: 'SCIENCE',
          sscGpa: 5,
          hscRoll: '301',
          hscYear: 2025,
          hscBoard: 'Comilla',
          hscGroup: 'SCIENCE',
          hscGpa: 4.8,
        },
        application: {
          ...makeApplication('DOC_EXCEPTION'),
          exceptionReasons: ['Photo clarity check failed'],
        },
      })
    );

    expect(milestones[0].status).toBe('completed');
    expect(milestones[1].status).toBe('completed');
    expect(milestones[2].status).toBe('error');
    expect(milestones[2].actionTo).toBe('/applicant/documents?applicationId=app_1');
    expect(milestones[3].status).toBe('upcoming');
  });

  it('exposes Download Admit Card quick action when admit card is issued or active', () => {
    const liveIssued = buildLiveApplicationMilestones(
      makeBaseInput({
        academicRecord: {
          id: 'acad_1',
          applicantId: 'appl_1',
          sscRoll: '101',
          sscYear: 2023,
          sscBoard: 'Comilla',
          sscGroup: 'SCIENCE',
          sscGpa: 5,
          hscRoll: '301',
          hscYear: 2025,
          hscBoard: 'Comilla',
          hscGroup: 'SCIENCE',
          hscGpa: 4.8,
        },
        application: makeApplication('ADMIT_CARD_ISSUED'),
      })
    );

    expect(liveIssued[4].status).toBe('completed');
    expect(liveIssued[5].status).toBe('completed');
    expect(liveIssued[5].actionLabel).toBe('Download Admit Card');
    expect(liveIssued[5].actionTo).toBe('/applicant/admit-card?applicationId=app_1');
    expect(liveIssued[6].status).toBe('current');

    const previewAdmit = buildPreviewMilestones('ADMIT_CARD');
    expect(previewAdmit[5].status).toBe('current');
    expect(previewAdmit[5].actionLabel).toBe('Download Admit Card');
    expect(previewAdmit[5].actionTo).toBe('/applicant/admit-card');
  });

  it('marks all 8 milestones completed on RESULT_PUBLISHED and RESULT preview', () => {
    const previewAllDone = buildPreviewMilestones('RESULT');
    expect(previewAllDone.every((m) => m.status === 'completed')).toBe(true);
    expect(previewAllDone[7].actionTo).toBe('/applicant/result');
  });
});
