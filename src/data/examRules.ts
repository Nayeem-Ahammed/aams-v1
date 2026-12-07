import type { ApplicationStatus } from './types';

export const ROLL_SEQUENCE_PAD_LENGTH = 5;

export const MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH = 10;
export const MAX_DEMO_APPLICANTS_PER_BATCH = 500;

export const ADMIT_CARD_PORTAL_TITLE = 'Admission Portal (Prototype)';
export const ADMIT_CARD_DOCUMENT_TITLE = 'ADMISSION TEST ADMIT CARD';
export const ADMIT_CARD_PROTOTYPE_NOTE = 'Simulated prototype document';

export const ADMIT_CARD_ELIGIBLE_APPLICATION_STATUS: ApplicationStatus = 'CONFIRMED';

export const ADMIT_CARD_VISIBLE_STATUSES: ReadonlyArray<ApplicationStatus> = [
  'ADMIT_CARD_ISSUED',
  'SEAT_ASSIGNED',
  'RESULT_PUBLISHED',
];

export const ADMIT_CARD_LABELS = {
  rollNumber: 'Roll Number',
  applicationNo: 'Application Number',
  applicantName: 'Applicant Name',
  fatherName: "Father's Name",
  unit: 'Admission Unit',
  cycle: 'Admission Cycle',
  examDate: 'Exam Date',
  examTime: 'Exam Time',
  examCenter: 'Exam Center',
  seatDetails: 'Building / Room / Seat',
  issuedAt: 'Issued On',
  instructionsTitle: 'Important Examination Instructions',
} as const;

export const EXAM_INSTRUCTIONS: ReadonlyArray<string> = [
  'Bring a printed copy of this Admit Card and an original valid photo ID (NID, Birth Certificate, or HSC Registration Card) to the examination hall.',
  'Report to your assigned examination center at least 30 minutes before the scheduled start time. Gates close 10 minutes prior to the exam.',
  'Mobile phones, smartwatches, programmable calculators, and any electronic communication devices are strictly prohibited inside the exam room.',
  'Occupy only the exact room and seat number assigned to your Roll Number on the published Seat Plan.',
  'Use only a black ballpoint pen for filling OMR circles and written sections unless otherwise instructed by the invigilator.',
  'This Admit Card is provisional and subject to final verification of original academic credentials at the time of admission.',
];

export function formatRollNumber(unitCode: string, sequence: number): string {
  const cleanUnit = unitCode.trim().toUpperCase() || 'X';
  const safeSeq = Math.max(1, Math.floor(sequence));
  return `${cleanUnit}${String(safeSeq).padStart(ROLL_SEQUENCE_PAD_LENGTH, '0')}`;
}

export function parseRollSequence(rollNumber: string): number | null {
  const match = rollNumber.trim().match(/(\d+)$/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isNaN(parsed) ? null : parsed;
}
