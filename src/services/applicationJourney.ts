import type {
  AcademicRecord,
  AdmissionCycle,
  ApplicantVerificationRecord,
  Application,
  Payment,
  Program,
} from '../data/types';
import type { WindingMilestone } from '../components';
import type { ApplicantAdmitCardView } from './admitCardService';
import type { DocumentChecklistItem } from './documentService';
import type { ApplicantResultView } from './resultService';
import type { ApplicantSeatView } from './seatPlanService';

export type JourneyPreviewStage =
  | 'LIVE'
  | 'ELIGIBILITY'
  | 'APPLICATION'
  | 'DOCUMENTS'
  | 'DOC_ERROR'
  | 'PAYMENT'
  | 'CONFIRMED'
  | 'ADMIT_CARD'
  | 'SEAT_PLAN'
  | 'RESULT';

export interface JourneyPreviewOption {
  id: JourneyPreviewStage;
  label: string;
}

export const JOURNEY_PREVIEW_OPTIONS: JourneyPreviewOption[] = [
  { id: 'LIVE', label: 'Live Status' },
  { id: 'ELIGIBILITY', label: '1. Eligibility' },
  { id: 'APPLICATION', label: '2. Application' },
  { id: 'DOCUMENTS', label: '3. Documents' },
  { id: 'DOC_ERROR', label: '3b. Doc Exception' },
  { id: 'PAYMENT', label: '4. Payment' },
  { id: 'CONFIRMED', label: '5. Confirmed' },
  { id: 'ADMIT_CARD', label: '6. Admit Card' },
  { id: 'SEAT_PLAN', label: '7. Seat Plan' },
  { id: 'RESULT', label: '8. Result' },
];

export interface LiveJourneyInput {
  academicRecord: AcademicRecord | null;
  verification: ApplicantVerificationRecord | null;
  application: Application | null;
  program: Program | null;
  cycle: AdmissionCycle | null;
  checklist: DocumentChecklistItem[];
  payments: Payment[];
  admitCardView: ApplicantAdmitCardView | null;
  seatView: ApplicantSeatView | null;
  resultView: ApplicantResultView | null;
}

export function buildLiveApplicationMilestones(
  data: LiveJourneyInput
): WindingMilestone[] {
  const {
    academicRecord,
    verification,
    application,
    program,
    checklist,
    payments,
    admitCardView,
    seatView,
    resultView,
  } = data;

  const hasAcademicRecord = Boolean(academicRecord || verification);
  const status = application?.status;
  const appQuery = application?.id ? `?applicationId=${encodeURIComponent(application.id)}` : '';

  const submittedOrLater = Boolean(status && status !== 'DRAFT');
  const docsError = status === 'DOC_EXCEPTION' || status === 'DOCUMENTS_REJECTED';
  const docsDone = Boolean(
    status &&
      [
        'DOCUMENTS_VERIFIED',
        'PAYMENT_PENDING',
        'PAYMENT_FAILED',
        'CONFIRMED',
        'ADMIT_CARD_ISSUED',
        'SEAT_ASSIGNED',
        'RESULT_PUBLISHED',
      ].includes(status)
  );
  const paymentError = status === 'PAYMENT_FAILED';
  const paymentDone = Boolean(
    status &&
      ['CONFIRMED', 'ADMIT_CARD_ISSUED', 'SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(
        status
      )
  );
  const admitIssuedOrLater = Boolean(
    admitCardView ||
      (status &&
        ['ADMIT_CARD_ISSUED', 'SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(status))
  );
  const seatPublished = Boolean(
    seatView?.state === 'PUBLISHED' ||
      (status && ['SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(status))
  );
  const resultPublished = Boolean(
    resultView?.state === 'PUBLISHED' || status === 'RESULT_PUBLISHED'
  );

  const sscGpa = academicRecord?.sscGpa ?? verification?.ssc.gpa;
  const hscGpa = academicRecord?.hscGpa ?? verification?.hsc.gpa;
  const gpaSummary =
    sscGpa !== undefined && hscGpa !== undefined
      ? `SSC GPA ${sscGpa.toFixed(2)} · HSC GPA ${hscGpa.toFixed(2)}`
      : undefined;

  const uploadedDocsCount = checklist.filter((c) => c.status !== 'MISSING').length;
  const verifiedDocsCount = checklist.filter((c) => c.status === 'VERIFIED').length;
  const latestDocTimestamp = checklist
    .map((c) => c.document?.uploadedAt)
    .filter((d): d is string => Boolean(d))
    .sort()
    .pop();

  const paidPayment = payments.find((p) => p.status === 'PAID') ?? null;
  const failedPayment = payments.find((p) => p.status === 'FAILED') ?? null;

  return [
    {
      id: 'eligibility',
      stepNumber: 1,
      label: 'Eligibility',
      status: hasAcademicRecord ? 'completed' : 'current',
      statusLabel: hasAcademicRecord ? 'Completed' : 'In Progress',
      completedAt: hasAcademicRecord ? verification?.verifiedAt : undefined,
      note: hasAcademicRecord
        ? 'SSC & HSC academic records are verified against the education board dataset.'
        : 'Verify your SSC & HSC roll, registration, and board details to unlock eligible units.',
      meta: gpaSummary,
      actionLabel: hasAcademicRecord ? 'View Eligibility' : 'Check Eligibility',
      actionTo: '/applicant/eligibility',
    },
    {
      id: 'application',
      stepNumber: 2,
      label: 'Application',
      status: submittedOrLater
        ? 'completed'
        : hasAcademicRecord
          ? 'current'
          : 'upcoming',
      statusLabel: submittedOrLater
        ? 'Completed'
        : application?.status === 'DRAFT'
          ? 'Draft Saved'
          : hasAcademicRecord
            ? 'In Progress'
            : 'Locked',
      completedAt: submittedOrLater
        ? (application?.submittedAt ?? application?.updatedAt)
        : undefined,
      note: submittedOrLater
        ? `Application submitted for ${
            program ? `${program.name} (Unit ${program.unitCode})` : 'your chosen unit'
          }.`
        : application?.status === 'DRAFT'
          ? 'Draft saved. Complete personal, guardian, and address fields and submit.'
          : hasAcademicRecord
            ? 'Choose one eligible admission unit and submit your application form.'
            : 'Complete academic eligibility verification first to unlock the application form.',
      meta: application
        ? `Application No: ${application.applicationNo}${
            program ? ` · Unit ${program.unitCode}` : ''
          }`
        : undefined,
      actionLabel: hasAcademicRecord
        ? submittedOrLater
          ? 'View Application'
          : 'Complete & Submit'
        : undefined,
      actionTo: hasAcademicRecord
        ? application
          ? `/applicant/application${appQuery}`
          : '/applicant/eligibility'
        : undefined,
    },
    {
      id: 'documents',
      stepNumber: 3,
      label: 'Documents',
      status: docsError
        ? 'error'
        : docsDone
          ? 'completed'
          : status === 'SUBMITTED'
            ? 'current'
            : 'upcoming',
      statusLabel: docsError
        ? 'Action Required'
        : docsDone
          ? 'Completed'
          : status === 'SUBMITTED'
            ? 'In Progress'
            : 'Locked',
      completedAt: docsDone ? latestDocTimestamp : undefined,
      note: docsError
        ? (application?.rejectionReason ||
          application?.exceptionReasons?.[0] ||
          'One or more documents require attention. Re-upload and re-verify.')
        : docsDone
          ? 'Photo (300×300) and Signature (100×20) verified.'
          : status === 'SUBMITTED'
            ? 'Upload Photo (300×300) and Signature (100×20), then submit.'
            : 'Submit your application form first to unlock document uploads.',
      meta:
        checklist.length > 0
          ? `${verifiedDocsCount} verified · ${uploadedDocsCount} of ${checklist.length} uploaded`
          : undefined,
      actionLabel: docsError
        ? 'Fix Documents'
        : status === 'SUBMITTED'
          ? 'Upload Documents'
          : docsDone
            ? 'View Documents'
            : undefined,
      actionTo: submittedOrLater ? `/applicant/documents${appQuery}` : undefined,
    },
    {
      id: 'payment',
      stepNumber: 4,
      label: 'Payment',
      status: paymentError
        ? 'error'
        : paymentDone
          ? 'completed'
          : status === 'DOCUMENTS_VERIFIED' || status === 'PAYMENT_PENDING'
            ? 'current'
            : 'upcoming',
      statusLabel: paymentError
        ? 'Action Required'
        : paymentDone
          ? 'Completed'
          : status === 'DOCUMENTS_VERIFIED' || status === 'PAYMENT_PENDING'
            ? 'In Progress'
            : 'Locked',
      completedAt: paymentDone ? paidPayment?.paidAt : undefined,
      note: paymentError
        ? (failedPayment?.failureReason ||
          'Previous payment attempt did not succeed. Retry fee payment to confirm.')
        : paymentDone
          ? 'Application fee paid and verified. Official payment receipt is ready.'
          : status === 'DOCUMENTS_VERIFIED' || status === 'PAYMENT_PENDING'
            ? 'Documents verified. Complete the application fee payment to confirm your seat.'
            : 'Complete document verification first to unlock application fee payment.',
      meta: paidPayment
        ? `BDT ${paidPayment.amount.toLocaleString()} · Txn ${paidPayment.transactionId}`
        : program
          ? `Application Fee: BDT ${program.applicationFee.toLocaleString()}`
          : undefined,
      actionLabel: paymentError
        ? 'Retry Fee Payment'
        : status === 'DOCUMENTS_VERIFIED' || status === 'PAYMENT_PENDING'
          ? 'Complete Fee Payment'
          : paymentDone
            ? 'View Payment Receipt'
            : undefined,
      actionTo: docsDone || paymentDone || paymentError ? `/applicant/payment${appQuery}` : undefined,
    },
    {
      id: 'confirmed',
      stepNumber: 5,
      label: 'Confirmed',
      status: paymentDone ? 'completed' : 'upcoming',
      statusLabel: paymentDone ? 'Completed' : 'Locked',
      completedAt: paymentDone ? (paidPayment?.paidAt ?? application?.updatedAt) : undefined,
      note: paymentDone
        ? 'Your admission application is officially confirmed for the active cycle.'
        : 'Application confirmation happens automatically once fee payment succeeds.',
      meta:
        paymentDone && application
          ? `${application.applicationNo}${paidPayment ? ` · Invoice ${paidPayment.invoiceNo}` : ''}`
          : undefined,
      actionLabel: paymentDone ? 'View Payment Receipt' : undefined,
      actionTo: paymentDone ? `/applicant/payment${appQuery}` : undefined,
    },
    {
      id: 'admit-card',
      stepNumber: 6,
      label: 'Admit Card',
      status: admitIssuedOrLater
        ? 'completed'
        : status === 'CONFIRMED'
          ? 'current'
          : 'upcoming',
      statusLabel: admitIssuedOrLater
        ? 'Completed'
        : status === 'CONFIRMED'
          ? 'In Progress'
          : 'Locked',
      completedAt: admitCardView?.admitCard.issuedAt,
      note: admitIssuedOrLater
        ? admitCardView
          ? `Admit Card issued for Roll ${admitCardView.admitCard.rollNumber}. Download and print before exam day.`
          : 'Official Admit Card has been issued and is ready for download.'
        : status === 'CONFIRMED'
          ? 'Application confirmed. Roll number and Admit Card will appear here once issued.'
          : 'Unlocks after application confirmation.',
      meta: admitCardView
        ? `Roll ${admitCardView.admitCard.rollNumber} · Exam ${admitCardView.admitCard.examDate} (${admitCardView.admitCard.examTime})`
        : undefined,
      actionLabel: admitIssuedOrLater
        ? 'Download Admit Card'
        : status === 'CONFIRMED'
          ? 'Check Admit Card'
          : undefined,
      actionTo:
        admitIssuedOrLater || status === 'CONFIRMED'
          ? `/applicant/admit-card${appQuery}`
          : undefined,
    },
    {
      id: 'seat-plan',
      stepNumber: 7,
      label: 'Seat Plan',
      status: seatPublished
        ? 'completed'
        : admitIssuedOrLater
          ? 'current'
          : 'upcoming',
      statusLabel: seatPublished
        ? 'Completed'
        : admitIssuedOrLater
          ? 'In Progress'
          : 'Locked',
      completedAt: seatPublished ? application?.updatedAt : undefined,
      note: seatPublished
        ? seatView?.seat
          ? `Assigned to ${seatView.seat.centerName}, ${seatView.seat.buildingName} Room ${seatView.seat.roomNumber}, Seat #${seatView.seat.seatNumber}.`
          : 'Exam venue, room, and seat number have been published.'
        : admitIssuedOrLater
          ? 'Admit Card issued. Waiting for administration to publish the exam seat plan.'
          : 'Unlocks after Admit Card issuance.',
      meta: seatView?.seat
        ? `${seatView.seat.centerCode} · Room ${seatView.seat.roomNumber} · Seat ${seatView.seat.seatNumber}`
        : undefined,
      actionLabel: seatPublished
        ? 'View Seat Plan'
        : admitIssuedOrLater
          ? 'Check Seat Plan'
          : undefined,
      actionTo: seatPublished || admitIssuedOrLater ? `/applicant/seat-plan${appQuery}` : undefined,
    },
    {
      id: 'result',
      stepNumber: 8,
      label: 'Result',
      status: resultPublished
        ? 'completed'
        : seatPublished
          ? 'current'
          : 'upcoming',
      statusLabel: resultPublished
        ? 'Completed'
        : seatPublished
          ? 'In Progress'
          : 'Locked',
      completedAt: resultView?.result?.publishedAt,
      note: resultPublished
        ? resultView?.result
          ? `Official result published: ${resultView.result.passStatus} (${resultView.result.totalMarks}/${resultView.result.maxTotalMarks} marks).`
          : 'Official admission test result and merit ranking have been published.'
        : seatPublished
          ? 'Seat assigned. Final admission marks and merit ranking will appear once published.'
          : 'Unlocks after the admission examination and result publication.',
      meta: resultView?.result
        ? `Status: ${resultView.result.passStatus}${
            resultView.result.meritPosition
              ? ` · Merit #${resultView.result.meritPosition}`
              : ''
          } · Score ${resultView.result.totalMarks}/${resultView.result.maxTotalMarks}`
        : undefined,
      actionLabel: resultPublished
        ? 'View Official Result'
        : seatPublished
          ? 'Check Result Page'
          : undefined,
      actionTo: resultPublished || seatPublished ? `/applicant/result${appQuery}` : undefined,
    },
  ];
}

export function buildPreviewMilestones(
  stage: Exclude<JourneyPreviewStage, 'LIVE'>
): WindingMilestone[] {
  const activeStepMap: Record<Exclude<JourneyPreviewStage, 'LIVE'>, number> = {
    ELIGIBILITY: 1,
    APPLICATION: 2,
    DOCUMENTS: 3,
    DOC_ERROR: 3,
    PAYMENT: 4,
    CONFIRMED: 5,
    ADMIT_CARD: 6,
    SEAT_PLAN: 7,
    RESULT: 9, // all 8 completed
  };

  const activeIdx = activeStepMap[stage];

  const baseDefs: Array<{
    id: string;
    stepNumber: number;
    label: string;
    completedNote: string;
    currentNote: string;
    lockedNote: string;
    completedDate: string;
    meta: string;
    actionLabel: string;
    actionTo: string;
  }> = [
    {
      id: 'eligibility',
      stepNumber: 1,
      label: 'Eligibility',
      completedNote:
        'SSC & HSC academic records verified against education board records.',
      currentNote:
        'Verify your SSC and HSC board details to determine eligible units.',
      lockedNote: 'Academic eligibility check pending.',
      completedDate: '2026-04-02T09:15:00.000Z',
      meta: 'SSC GPA 5.00 · HSC GPA 4.92 · Eligible for Units A, B',
      actionLabel: 'Check Eligibility',
      actionTo: '/applicant/eligibility',
    },
    {
      id: 'application',
      stepNumber: 2,
      label: 'Application',
      completedNote:
        'Admission application submitted for Faculty of Science & Engineering (Unit A).',
      currentNote:
        'Select your preferred admission unit and submit your application form.',
      lockedNote: 'Unlocks after Eligibility verification.',
      completedDate: '2026-04-03T11:30:00.000Z',
      meta: 'Application No: AAMS-2026-000104 · Unit A',
      actionLabel: 'Open Application Form',
      actionTo: '/applicant/application',
    },
    {
      id: 'documents',
      stepNumber: 3,
      label: 'Documents',
      completedNote:
        'Photo (300×300) and Signature (100×20) verified.',
      currentNote:
        'Upload Photo (300×300) and Signature (100×20), then submit.',
      lockedNote: 'Unlocks after Application submission.',
      completedDate: '2026-04-04T14:20:00.000Z',
      meta: '2 verified · 2 of 2 uploaded',
      actionLabel:
        stage === 'DOC_ERROR' ? 'Fix & Re-upload Documents' : 'Manage Documents',
      actionTo: '/applicant/documents',
    },
    {
      id: 'payment',
      stepNumber: 4,
      label: 'Payment',
      completedNote:
        'Application fee of BDT 1,000 paid and verified. Receipt ready.',
      currentNote:
        'Documents verified. Pay BDT 1,000 via the payment gateway to confirm.',
      lockedNote: 'Unlocks after Document verification.',
      completedDate: '2026-04-05T16:10:00.000Z',
      meta: 'BDT 1,000 · Txn TXN-2026-88412',
      actionLabel: stage === 'PAYMENT' ? 'Complete Fee Payment' : 'View Payment Receipt',
      actionTo: '/applicant/payment',
    },
    {
      id: 'confirmed',
      stepNumber: 5,
      label: 'Confirmed',
      completedNote:
        'Application confirmed for the 2026–2027 admission cycle.',
      currentNote:
        'Payment received and application confirmed. Roll number generation is next.',
      lockedNote: 'Unlocks automatically after Payment confirmation.',
      completedDate: '2026-04-05T16:11:00.000Z',
      meta: 'AAMS-2026-000104 · Status: CONFIRMED',
      actionLabel: 'View Confirmation Receipt',
      actionTo: '/applicant/payment',
    },
    {
      id: 'admit-card',
      stepNumber: 6,
      label: 'Admit Card',
      completedNote:
        'Official Admit Card issued (Roll A-10024). Download and print for exam day.',
      currentNote:
        'Admit Card is active and ready to download (Roll A-10024).',
      lockedNote: 'Unlocks after Application confirmation.',
      completedDate: '2026-04-12T10:00:00.000Z',
      meta: 'Roll A-10024 · Exam 2026-05-15 (10:00 AM)',
      actionLabel: 'Download Admit Card',
      actionTo: '/applicant/admit-card',
    },
    {
      id: 'seat-plan',
      stepNumber: 7,
      label: 'Seat Plan',
      completedNote:
        'Assigned to Science Building, Room 204, Seat #18 at Comilla University Campus.',
      currentNote:
        'Exam seat plan is ready to inspect for your assigned room and seat number.',
      lockedNote: 'Unlocks after Admit Card issuance.',
      completedDate: '2026-04-18T12:00:00.000Z',
      meta: 'COU-MAIN · Science Building Room 204 · Seat 18',
      actionLabel: 'View Seat Plan',
      actionTo: '/applicant/seat-plan',
    },
    {
      id: 'result',
      stepNumber: 8,
      label: 'Result',
      completedNote:
        'Official result published: PASS with Merit Position #12 (84.5 / 100 marks).',
      currentNote: 'Awaiting official admission test result publication.',
      lockedNote: 'Unlocks after Seat Plan and exam completion.',
      completedDate: '2026-05-24T15:00:00.000Z',
      meta: 'PASS · Merit #12 · Score 84.5 / 100',
      actionLabel: 'View Official Result',
      actionTo: '/applicant/result',
    },
  ];

  return baseDefs.map((def) => {
    const isError = stage === 'DOC_ERROR' && def.stepNumber === 3;
    const isCompleted = def.stepNumber < activeIdx;
    const isCurrent = !isError && def.stepNumber === activeIdx;

    const status = isError
      ? 'error'
      : isCompleted
        ? 'completed'
        : isCurrent
          ? 'current'
          : 'upcoming';

    const statusLabel = isError
      ? 'Action Required'
      : isCompleted
        ? 'Completed'
        : isCurrent
          ? 'In Progress'
          : 'Locked';

    const note = isError
      ? 'Photo verification exception: Please upload a clearer passport photograph matching specifications.'
      : isCompleted
        ? def.completedNote
        : isCurrent
          ? def.currentNote
          : def.lockedNote;

    return {
      id: def.id,
      stepNumber: def.stepNumber,
      label: def.label,
      status,
      statusLabel,
      completedAt: isCompleted ? def.completedDate : undefined,
      note,
      meta: isCompleted || isCurrent || isError ? def.meta : undefined,
      actionLabel: isCompleted || isCurrent || isError ? def.actionLabel : undefined,
      actionTo: isCompleted || isCurrent || isError ? def.actionTo : undefined,
    };
  });
}
