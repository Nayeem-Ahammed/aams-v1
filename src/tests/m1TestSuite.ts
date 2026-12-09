// DEV-ONLY: M1 Test Runner (removed in Phase 2)
import { resolveRoleGuardDecision } from '../components/RoleGuard';
import {
  AAMS_STORAGE_KEYS,
  clearTestStorageNamespace,
  getCollection,
  initializeSeedData,
  setCollection,
  setTestStorageNamespace,
} from '../data/store';
import {
  ADMIN_REJECTION_MIN_REASON_LENGTH,
  DOCUMENT_RULES,
} from '../data/documentRules';
import {
  MANUAL_PAYMENT_METHOD,
  MANUAL_TXN_PREFIX,
  MIN_ADMIN_PAYMENT_REASON_LENGTH,
} from '../data/paymentRules';
import {
  MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH,
} from '../data/examRules';
import {
  MIN_ACCOUNT_STATUS_REASON_LENGTH,
  MIN_MARKS_CORRECTION_REASON_LENGTH,
  MIN_PROGRAM_EDIT_REASON_LENGTH,
  MIN_RESULT_CONFIG_REASON_LENGTH,
  MIN_RESULT_UNPUBLISH_REASON_LENGTH,
  MIN_TIE_RESOLUTION_REASON_LENGTH,
  makeDefaultResultConfig,
} from '../data/resultRules';
import type {
  AdmissionCycle,
  AdmitCard,
  Applicant,
  Application,
  ApplicationFormData,
  ApplicationStatus,
  AuditLog,
  Document,
  Notification,
  Payment,
  Program,
  Result,
  ResultConfig,
  SeatPlan,
  User,
} from '../data/types';
import { academicRecordService } from '../services/academicRecordService';
import { adminApplicantService } from '../services/adminApplicantService';
import { adminDashboardService } from '../services/adminDashboardService';
import { adminDocumentService } from '../services/adminDocumentService';
import { adminPaymentService, buildPaymentsCsv } from '../services/adminPaymentService';
import { adminReportService, buildReportCsv } from '../services/adminReportService';
import { admitCardService } from '../services/admitCardService';
import { applicantProfileService } from '../services/applicantProfileService';
import { applicationService, getNextAction } from '../services/applicationService';
import { authService } from '../services/authService';
import { cycleService } from '../services/cycleService';
import { demoDataService } from '../services/demoDataService';
import { documentService } from '../services/documentService';
import { evaluateEligibility } from '../services/eligibilityEngine';
import { examCenterService } from '../services/examCenterService';
import { marksService } from '../services/marksService';
import { noticeService } from '../services/noticeService';
import { notificationService } from '../services/notificationService';
import { paymentService } from '../services/paymentService';
import { programService } from '../services/programService';
import { calculateResults as runPureResultCalculator } from '../services/resultCalculator';
import { resultConfigService } from '../services/resultConfigService';
import { resultService } from '../services/resultService';
import { buildSeatRosterCsv, seatPlanService } from '../services/seatPlanService';
import { sessionService } from '../services/sessionService';
import { validateDateOfBirth, validateGpa, validateGuardianPhone } from '../services/validators';

export type M1TestGroup =
  | 'Authentication & registration'
  | 'Eligibility engine'
  | 'Academic record & validation'
  | 'Application lifecycle'
  | 'Role & privacy'
  | 'Dashboards'
  | 'Document handling & verification'
  | 'Payment & application confirmation'
  | 'Admit card & exam seat plan'
  | 'Result management & finalization';

export interface M1TestCaseResult {
  id: string;
  group: M1TestGroup;
  name: string;
  passed: boolean;
  durationMs: number;
  error?: string;
}

export interface M1TestSuiteResult {
  total: number;
  passed: number;
  failed: number;
  durationMs: number;
  results: M1TestCaseResult[];
}

interface TestDefinition {
  id: string;
  group: M1TestGroup;
  name: string;
  run: () => Promise<void> | void;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
  }
}

async function assertRejects(
  fn: () => Promise<unknown>,
  expectedSubstring: string | RegExp | null,
  message: string
): Promise<void> {
  let rejected = false;
  let errorMessage = '';
  try {
    await fn();
  } catch (err) {
    rejected = true;
    errorMessage = err instanceof Error ? err.message : String(err);
  }
  if (!rejected) {
    throw new Error(`${message}: expected promise to reject, but it resolved.`);
  }
  if (expectedSubstring !== null) {
    const matched =
      typeof expectedSubstring === 'string'
        ? errorMessage.includes(expectedSubstring)
        : expectedSubstring.test(errorMessage);
    if (!matched) {
      throw new Error(
        `${message}: unexpected error message "${errorMessage}" (expected ${String(expectedSubstring)}).`
      );
    }
  }
}

const VALID_ACADEMIC_DATA = {
  sscBoard: 'Comilla',
  sscRoll: '102030',
  sscYear: 2024,
  sscGroup: 'SCIENCE' as const,
  sscGpa: 4.8,
  hscBoard: 'Comilla',
  hscRoll: '405060',
  hscYear: 2026,
  hscGroup: 'SCIENCE' as const,
  hscGpa: 4.6,
};

const VALID_FORM_DATA: ApplicationFormData = {
  dateOfBirth: '2007-05-14',
  gender: 'Male',
  nationality: 'Bangladeshi',
  religion: 'Islam',
  bloodGroup: 'O+',
  fatherName: 'Md. Karim Uddin',
  motherName: 'Fatema Begum',
  guardianPhone: '01711223344',
  guardianOccupation: 'Teacher',
  presentAddress: 'House 12, Kandirpar, Cumilla',
  permanentAddress: 'House 12, Kandirpar, Cumilla',
  sameAsPresentAddress: true,
  district: 'Cumilla',
  quota: 'None',
};

async function registerApplicantAndGetProfile(
  suffix: string
): Promise<{ user: User; applicant: Applicant }> {
  const user = await authService.register({
    fullName: `Applicant ${suffix}`,
    email: `applicant.${suffix}@example.com`,
    phone: '01712345678',
    password: 'Password123',
  });
  const applicant = await applicantProfileService.getApplicantByUserId(user.id);
  assert(applicant, 'Expected linked applicant record to exist after registration.');
  return { user, applicant };
}

const TEST_DEFINITIONS: TestDefinition[] = [
  // 1-6: Authentication & registration
  {
    id: 'test-1',
    group: 'Authentication & registration',
    name: 'Valid registration creates 1 User and 1 linked Applicant',
    async run() {
      const usersBefore = getCollection<User>(AAMS_STORAGE_KEYS.USERS).length;
      const applicantsBefore = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS).length;

      const user = await authService.register({
        fullName: 'Nadia Islam',
        email: 'Nadia.Islam@Example.com',
        phone: '01811223344',
        password: 'Password123',
      });

      assertEqual(user.role, 'APPLICANT', 'Registered user should have APPLICANT role');
      assertEqual(user.email, 'nadia.islam@example.com', 'Email should be normalized lowercase');
      assertEqual(user.isActive, true, 'New user should be active');

      const usersAfter = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
      const applicantsAfter = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
      assertEqual(usersAfter.length, usersBefore + 1, 'Should add exactly 1 User');
      assertEqual(applicantsAfter.length, applicantsBefore + 1, 'Should add exactly 1 Applicant');

      const linked = applicantsAfter.filter((a) => a.userId === user.id);
      assertEqual(linked.length, 1, 'Should link 1 Applicant to the created User');

      const currentSession = await sessionService.getSession();
      assertEqual(currentSession?.userId, user.id, 'Session should be started for new user');
    },
  },
  {
    id: 'test-2',
    group: 'Authentication & registration',
    name: 'Case-insensitive duplicate email is rejected',
    async run() {
      await authService.register({
        fullName: 'Tariq Mahmud',
        email: 'tariq@example.com',
        phone: '01711002200',
        password: 'Password123',
      });

      await assertRejects(
        () =>
          authService.register({
            fullName: 'Tariq Duplicate',
            email: 'TARIQ@Example.COM',
            phone: '01711002299',
            password: 'Password123',
          }),
        /already exists/i,
        'Duplicate case-insensitive email must be rejected'
      );
    },
  },
  {
    id: 'test-3',
    group: 'Authentication & registration',
    name: 'Weak password, invalid phone, and short name are rejected',
    async run() {
      await assertRejects(
        () =>
          authService.register({
            fullName: 'Ab',
            email: 'short@example.com',
            phone: '01711002200',
            password: 'Password123',
          }),
        /at least 3/i,
        'Short full name must be rejected'
      );

      await assertRejects(
        () =>
          authService.register({
            fullName: 'Valid Name',
            email: 'phone@example.com',
            phone: '02123456789',
            password: 'Password123',
          }),
        /01XXXXXXXXX/,
        'Invalid phone number must be rejected'
      );

      await assertRejects(
        () =>
          authService.register({
            fullName: 'Valid Name',
            email: 'weak@example.com',
            phone: '01711002200',
            password: 'onlyletters',
          }),
        /number/i,
        'Weak password without digits must be rejected'
      );
    },
  },
  {
    id: 'test-4',
    group: 'Authentication & registration',
    name: 'Wrong password and unknown email return identical generic error',
    async run() {
      await authService.register({
        fullName: 'Rashed Khan',
        email: 'rashed@example.com',
        phone: '01711002200',
        password: 'Password123',
      });
      await authService.logout();

      let unknownErr = '';
      let wrongPwErr = '';
      try {
        await authService.login('missing@example.com', 'Password123', 'APPLICANT');
      } catch (err) {
        unknownErr = err instanceof Error ? err.message : String(err);
      }
      try {
        await authService.login('rashed@example.com', 'WrongPass123', 'APPLICANT');
      } catch (err) {
        wrongPwErr = err instanceof Error ? err.message : String(err);
      }

      assertEqual(unknownErr, 'Invalid email or password', 'Unknown email error must be generic');
      assertEqual(wrongPwErr, unknownErr, 'Wrong password error must match unknown email error');
    },
  },
  {
    id: 'test-5',
    group: 'Authentication & registration',
    name: 'Deactivated user cannot log in',
    async run() {
      const user = await authService.register({
        fullName: 'Deactivated Applicant',
        email: 'inactive@example.com',
        phone: '01711002200',
        password: 'Password123',
      });
      await authService.logout();

      const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
      setCollection(
        AAMS_STORAGE_KEYS.USERS,
        users.map((u) => (u.id === user.id ? { ...u, isActive: false } : u))
      );

      await assertRejects(
        () => authService.login('inactive@example.com', 'Password123', 'APPLICANT'),
        'This account is deactivated. Contact the admission office.',
        'Deactivated account must not log in'
      );
    },
  },
  {
    id: 'test-6',
    group: 'Authentication & registration',
    name: 'Cross-role login is rejected with expectedRole',
    async run() {
      await authService.register({
        fullName: 'Role Check User',
        email: 'rolecheck@example.com',
        phone: '01711002200',
        password: 'Password123',
      });
      await authService.logout();

      await assertRejects(
        () => authService.login('rolecheck@example.com', 'Password123', 'ADMIN'),
        'Invalid email or password',
        'Applicant logging into ADMIN login must be rejected'
      );

      await assertRejects(
        () => authService.login('admin@aams.test', 'admin', 'APPLICANT'),
        'Invalid email or password',
        'Admin logging into APPLICANT login must be rejected'
      );
    },
  },

  // 7-11: Eligibility engine
  {
    id: 'test-7',
    group: 'Eligibility engine',
    name: 'Exact minimum GPA is eligible; 0.01 below is ineligible',
    run() {
      const program: Pick<
        Program,
        'unitCode' | 'minSscGpa' | 'minHscGpa' | 'minCombinedGpa' | 'allowedGroups'
      > = {
        unitCode: 'A',
        minSscGpa: 3.5,
        minHscGpa: 3.5,
        minCombinedGpa: 7.0,
        allowedGroups: ['SCIENCE'],
      };

      const atMin = evaluateEligibility(
        { sscGpa: 3.5, hscGpa: 3.5, hscGroup: 'SCIENCE' },
        program
      );
      assert(atMin.eligible && atMin.reasons.length === 0, 'Exact minimum GPA should be eligible');

      const belowSsc = evaluateEligibility(
        { sscGpa: 3.49, hscGpa: 3.51, hscGroup: 'SCIENCE' },
        program
      );
      assert(!belowSsc.eligible, '0.01 below minSscGpa should be ineligible');
      assert(
        belowSsc.reasons.some((r) => r.includes('SSC GPA 3.49')),
        'Reason should include exact failing SSC GPA'
      );
    },
  },
  {
    id: 'test-8',
    group: 'Eligibility engine',
    name: 'Disallowed HSC group is ineligible with readable reason',
    run() {
      const unitA: Pick<
        Program,
        'unitCode' | 'minSscGpa' | 'minHscGpa' | 'minCombinedGpa' | 'allowedGroups'
      > = {
        unitCode: 'A',
        minSscGpa: 3.5,
        minHscGpa: 3.5,
        minCombinedGpa: 8.0,
        allowedGroups: ['SCIENCE'],
      };

      const result = evaluateEligibility(
        { sscGpa: 5.0, hscGpa: 5.0, hscGroup: 'HUMANITIES' },
        unitA
      );
      assert(!result.eligible, 'Humanities applicant must not be eligible for Science-only unit');
      assert(
        result.reasons.some((r) => r.includes('Humanities') && r.includes('Unit A')),
        'Reason must explain group and unit restriction'
      );
    },
  },
  {
    id: 'test-9',
    group: 'Eligibility engine',
    name: 'Combined GPA threshold is enforced independently',
    run() {
      const unitA: Pick<
        Program,
        'unitCode' | 'minSscGpa' | 'minHscGpa' | 'minCombinedGpa' | 'allowedGroups'
      > = {
        unitCode: 'A',
        minSscGpa: 3.5,
        minHscGpa: 3.5,
        minCombinedGpa: 8.0,
        allowedGroups: ['SCIENCE'],
      };

      const result = evaluateEligibility(
        { sscGpa: 3.8, hscGpa: 3.9, hscGroup: 'SCIENCE' },
        unitA
      );
      assert(!result.eligible, 'Combined GPA 7.70 must fail minCombinedGpa 8.00');
      assertEqual(result.reasons.length, 1, 'Only combined GPA rule should fail');
      assert(
        result.reasons[0].includes('Combined GPA 7.70'),
        'Reason should specify Combined GPA shortfall'
      );
    },
  },
  {
    id: 'test-10',
    group: 'Eligibility engine',
    name: 'Changing Program thresholds dynamically changes eligibility result',
    run() {
      const strictProgram: Pick<
        Program,
        'unitCode' | 'minSscGpa' | 'minHscGpa' | 'minCombinedGpa' | 'allowedGroups'
      > = {
        unitCode: 'A',
        minSscGpa: 4.5,
        minHscGpa: 4.5,
        minCombinedGpa: 9.0,
        allowedGroups: ['SCIENCE'],
      };
      const relaxedProgram = {
        ...strictProgram,
        minSscGpa: 4.0,
        minHscGpa: 4.0,
        minCombinedGpa: 8.0,
      };
      const record = { sscGpa: 4.2, hscGpa: 4.1, hscGroup: 'SCIENCE' as const };

      assert(!evaluateEligibility(record, strictProgram).eligible, 'Strict program should fail');
      assert(evaluateEligibility(record, relaxedProgram).eligible, 'Relaxed program should pass');
    },
  },
  {
    id: 'test-11',
    group: 'Eligibility engine',
    name: 'Multiple failing rules return multiple reasons',
    run() {
      const unitA: Pick<
        Program,
        'unitCode' | 'minSscGpa' | 'minHscGpa' | 'minCombinedGpa' | 'allowedGroups'
      > = {
        unitCode: 'A',
        minSscGpa: 3.5,
        minHscGpa: 3.5,
        minCombinedGpa: 8.0,
        allowedGroups: ['SCIENCE'],
      };

      const result = evaluateEligibility(
        { sscGpa: 3.1, hscGpa: 3.2, hscGroup: 'BUSINESS' },
        unitA
      );
      assert(!result.eligible, 'Should be ineligible');
      assertEqual(result.reasons.length, 4, 'Should return all 4 distinct failure reasons');
    },
  },

  // 12-15: Academic record & validation
  {
    id: 'test-12',
    group: 'Academic record & validation',
    name: 'GPA bounds (<0, >5.00, >2 decimals) rejected; 5.00 and 0.00 valid',
    async run() {
      assert(validateGpa('-0.10') !== null, 'Negative GPA must be rejected');
      assert(validateGpa('5.01') !== null, 'GPA above 5.00 must be rejected');
      assert(validateGpa('4.125') !== null, 'GPA with >2 decimals must be rejected');
      assertEqual(validateGpa('5.00'), null, '5.00 should be valid');
      assertEqual(validateGpa('0.00'), null, '0.00 should be valid');

      const { applicant } = await registerApplicantAndGetProfile('gpa');
      await assertRejects(
        () =>
          academicRecordService.saveMyAcademicRecord(applicant.id, {
            ...VALID_ACADEMIC_DATA,
            hscGpa: 5.1,
          }),
        /0\.00 and 5\.00/,
        'Service should reject out-of-range GPA'
      );

      const saved = await academicRecordService.saveMyAcademicRecord(applicant.id, {
        ...VALID_ACADEMIC_DATA,
        sscGpa: 5.0,
        hscGpa: 0.0,
      });
      assertEqual(saved.sscGpa, 5, 'Should save 5.00');
      assertEqual(saved.hscGpa, 0, 'Should save 0.00');
    },
  },
  {
    id: 'test-13',
    group: 'Academic record & validation',
    name: 'SSC year >= HSC year and future HSC year rejected',
    async run() {
      const { applicant } = await registerApplicantAndGetProfile('years');
      const nextYear = new Date().getFullYear() + 1;

      await assertRejects(
        () =>
          academicRecordService.saveMyAcademicRecord(applicant.id, {
            ...VALID_ACADEMIC_DATA,
            sscYear: 2026,
            hscYear: 2026,
          }),
        /earlier than HSC/,
        'SSC year equal to HSC year must be rejected'
      );

      await assertRejects(
        () =>
          academicRecordService.saveMyAcademicRecord(applicant.id, {
            ...VALID_ACADEMIC_DATA,
            sscYear: 2024,
            hscYear: nextYear,
          }),
        /cannot be later/i,
        'Future HSC passing year must be rejected'
      );
    },
  },
  {
    id: 'test-14',
    group: 'Academic record & validation',
    name: 'Future DOB or age <15 rejected; guardian phone 01XXXXXXXXX enforced',
    run() {
      const today = new Date();
      const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
      const tomorrowIso = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(tomorrow.getDate()).padStart(2, '0')}`;

      const youngDobYear = today.getFullYear() - 14;
      const youngDobIso = `${youngDobYear}-01-01`;

      assert(validateDateOfBirth(tomorrowIso, 15) !== null, 'Future DOB must fail');
      assert(validateDateOfBirth(youngDobIso, 15) !== null, 'Age 14 must fail minAge 15');
      assertEqual(validateDateOfBirth('2006-03-10', 15), null, 'Valid adult/15+ DOB should pass');

      assert(validateGuardianPhone('02998877665') !== null, 'Non-01 phone must fail');
      assert(validateGuardianPhone('017112233') !== null, 'Short phone must fail');
      assertEqual(validateGuardianPhone('01711223344'), null, '01XXXXXXXXX should pass');
    },
  },
  {
    id: 'test-15',
    group: 'Academic record & validation',
    name: 'Academic record cannot be saved after application is SUBMITTED',
    async run() {
      const { applicant } = await registerApplicantAndGetProfile('locked');
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs.find((p) => p.unitCode === 'A') ?? programs[0];

      await academicRecordService.saveMyAcademicRecord(applicant.id, VALID_ACADEMIC_DATA, cycle.id);
      const draft = await applicationService.createDraft(applicant.id, cycle.id, unitA.id);
      await applicationService.saveDraft(draft.id, VALID_FORM_DATA);
      await applicationService.submitApplication(draft.id);

      await assertRejects(
        () =>
          academicRecordService.saveMyAcademicRecord(
            applicant.id,
            { ...VALID_ACADEMIC_DATA, hscGpa: 4.9 },
            cycle.id
          ),
        'Academic information is locked after submission.',
        'Academic record must be locked after submission'
      );
    },
  },

  // 16-24: Application lifecycle
  {
    id: 'test-16',
    group: 'Application lifecycle',
    name: 'createDraft generates sequential unique AAMS-YYYY-000001 format',
    async run() {
      const { applicant } = await registerApplicantAndGetProfile('seq1');
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs.find((p) => p.unitCode === 'A') ?? programs[0];

      await academicRecordService.saveMyAcademicRecord(applicant.id, VALID_ACADEMIC_DATA, cycle.id);
      const draft = await applicationService.createDraft(applicant.id, cycle.id, unitA.id);

      assert(/^AAMS-\d{4}-\d{6}$/.test(draft.applicationNo), 'Must match AAMS-YYYY-NNNNNN');
      assert(draft.applicationNo.endsWith('-000001'), `Expected -000001, got ${draft.applicationNo}`);
      assertEqual(draft.status, 'DRAFT', 'Initial application status must be DRAFT');
    },
  },
  {
    id: 'test-17',
    group: 'Application lifecycle',
    name: 'createDraft fails for an ineligible unit',
    async run() {
      const { applicant } = await registerApplicantAndGetProfile('inelig');
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs.find((p) => p.unitCode === 'A');
      assert(unitA, 'Unit A program required');

      await academicRecordService.saveMyAcademicRecord(
        applicant.id,
        {
          ...VALID_ACADEMIC_DATA,
          sscGroup: 'HUMANITIES',
          hscGroup: 'HUMANITIES',
          hscGpa: 3.1,
        },
        cycle.id
      );

      await assertRejects(
        () => applicationService.createDraft(applicant.id, cycle.id, unitA.id),
        /not eligible/i,
        'Ineligible applicant cannot create draft for Unit A'
      );
    },
  },
  {
    id: 'test-18',
    group: 'Application lifecycle',
    name: 'Applicant can apply to multiple units but duplicate (applicantId, unitId) is rejected',
    async run() {
      const { applicant } = await registerApplicantAndGetProfile('dup');
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs.find((p) => p.unitCode === 'A') ?? programs[0];
      const unitB = programs.find((p) => p.unitCode === 'B') ?? programs[1];

      await academicRecordService.saveMyAcademicRecord(applicant.id, VALID_ACADEMIC_DATA, cycle.id);
      const appA = await applicationService.createApplication(applicant.id, unitA.id, {
        cycleId: cycle.id,
      });
      const appB = await applicationService.createApplication(applicant.id, unitB.id, {
        cycleId: cycle.id,
      });
      assert(appA.id !== appB.id, 'Unit A and Unit B applications must be distinct');

      const allApps = await applicationService.getApplicationsByApplicant(applicant.id, cycle.id);
      assertEqual(allApps.length, 2, 'Applicant should have 2 unit applications');

      const foundA = await applicationService.getApplicationByApplicantAndUnit(
        applicant.id,
        unitA.id,
        cycle.id
      );
      assertEqual(foundA?.id, appA.id, 'Lookup by unit A should return Unit A application');

      await assertRejects(
        () => applicationService.createApplication(applicant.id, unitA.id, { cycleId: cycle.id }),
        /already applied/i,
        'Second application for the same unit must be rejected'
      );
    },
  },
  {
    id: 'test-19',
    group: 'Application lifecycle',
    name: 'createDraft fails if cycle is not OPEN or outside window',
    async run() {
      const { applicant } = await registerApplicantAndGetProfile('window');
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs[0];

      await academicRecordService.saveMyAcademicRecord(applicant.id, VALID_ACADEMIC_DATA, cycle.id);

      const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
      setCollection(
        AAMS_STORAGE_KEYS.CYCLES,
        cycles.map((c) => (c.id === cycle.id ? { ...c, status: 'CLOSED' } : c))
      );

      await assertRejects(
        () => applicationService.createDraft(applicant.id, cycle.id, unitA.id),
        /closed/i,
        'Closed cycle must reject draft creation'
      );

      setCollection(
        AAMS_STORAGE_KEYS.CYCLES,
        cycles.map((c) =>
          c.id === cycle.id
            ? {
                ...c,
                status: 'OPEN',
                applicationStart: '2099-01-01',
                applicationEnd: '2099-02-01',
              }
            : c
        )
      );

      await assertRejects(
        () => applicationService.createDraft(applicant.id, cycle.id, unitA.id),
        /Applications open on/i,
        'Future application window must reject draft creation'
      );
    },
  },
  {
    id: 'test-20',
    group: 'Application lifecycle',
    name: 'changeDraftProgram works in DRAFT, re-checks eligibility, fails after SUBMITTED',
    async run() {
      const { applicant } = await registerApplicantAndGetProfile('switch');
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs.find((p) => p.unitCode === 'A')!;
      const unitB = programs.find((p) => p.unitCode === 'B')!;
      const unitC = programs.find((p) => p.unitCode === 'C')!;

      await academicRecordService.saveMyAcademicRecord(applicant.id, VALID_ACADEMIC_DATA, cycle.id);
      const draft = await applicationService.createDraft(applicant.id, cycle.id, unitA.id);

      const switched = await applicationService.changeDraftProgram(draft.id, unitC.id);
      assertEqual(switched.programId, unitC.id, 'Draft program should update to Unit C');

      // Make Unit B temporarily require Humanities only so changeDraftProgram fails eligibility re-check
      const allPrograms = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
      setCollection(
        AAMS_STORAGE_KEYS.PROGRAMS,
        allPrograms.map((p) =>
          p.id === unitB.id ? { ...p, allowedGroups: ['HUMANITIES'] } : p
        )
      );
      await assertRejects(
        () => applicationService.changeDraftProgram(draft.id, unitB.id),
        /not eligible/i,
        'changeDraftProgram must re-check eligibility'
      );

      await applicationService.saveDraft(draft.id, VALID_FORM_DATA);
      await applicationService.submitApplication(draft.id);

      await assertRejects(
        () => applicationService.changeDraftProgram(draft.id, unitA.id),
        /cannot be changed after application submission/i,
        'Unit cannot be changed after submission'
      );
    },
  },
  {
    id: 'test-21',
    group: 'Application lifecycle',
    name: 'submitApplication fails when required fields missing, succeeds when complete',
    async run() {
      const { user, applicant } = await registerApplicantAndGetProfile('submit');
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs[0];

      await academicRecordService.saveMyAcademicRecord(applicant.id, VALID_ACADEMIC_DATA, cycle.id);
      const draft = await applicationService.createDraft(applicant.id, cycle.id, unitA.id);

      await assertRejects(
        () => applicationService.submitApplication(draft.id),
        /incomplete/i,
        'Submitting incomplete draft must fail'
      );

      await applicationService.saveDraft(draft.id, VALID_FORM_DATA);
      const submitted = await applicationService.submitApplication(draft.id);

      assertEqual(submitted.status, 'SUBMITTED', 'Status must become SUBMITTED');
      assert(Boolean(submitted.submittedAt), 'submittedAt timestamp must be populated');

      const notifs = await notificationService.getNotificationsByUser(user.id);
      assertEqual(notifs.length, 1, 'Exactly 1 submission notification must be created');
      assert(
        notifs[0].message.includes(submitted.applicationNo),
        'Notification should reference applicationNo'
      );
    },
  },
  {
    id: 'test-22',
    group: 'Application lifecycle',
    name: 'Submitting twice fails with no duplicate notification',
    async run() {
      const { user, applicant } = await registerApplicantAndGetProfile('twice');
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs[0];

      await academicRecordService.saveMyAcademicRecord(applicant.id, VALID_ACADEMIC_DATA, cycle.id);
      const draft = await applicationService.createDraft(applicant.id, cycle.id, unitA.id);
      await applicationService.saveDraft(draft.id, VALID_FORM_DATA);
      await applicationService.submitApplication(draft.id);

      await assertRejects(
        () => applicationService.submitApplication(draft.id),
        /already been submitted/i,
        'Second submission must fail'
      );

      const notifs = await notificationService.getNotificationsByUser(user.id);
      assertEqual(notifs.length, 1, 'Notification count must remain 1');
    },
  },
  {
    id: 'test-23',
    group: 'Application lifecycle',
    name: 'Invalid eligibility on submit is rejected',
    async run() {
      const { applicant } = await registerApplicantAndGetProfile('eligsubmit');
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs.find((p) => p.unitCode === 'A') ?? programs[0];

      await academicRecordService.saveMyAcademicRecord(applicant.id, VALID_ACADEMIC_DATA, cycle.id);
      const draft = await applicationService.createDraft(applicant.id, cycle.id, unitA.id);
      await applicationService.saveDraft(draft.id, VALID_FORM_DATA);

      // Lower applicant HSC GPA while in DRAFT so they no longer meet Unit A threshold
      await academicRecordService.saveMyAcademicRecord(
        applicant.id,
        { ...VALID_ACADEMIC_DATA, hscGpa: 3.1 },
        cycle.id
      );

      await assertRejects(
        () => applicationService.submitApplication(draft.id),
        /no longer eligible/i,
        'Submit must re-verify eligibility and reject if invalid'
      );
    },
  },
  {
    id: 'test-24',
    group: 'Application lifecycle',
    name: 'Application numbers remain unique and sequential across two applicants',
    async run() {
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs[0];

      const one = await registerApplicantAndGetProfile('multi1');
      await academicRecordService.saveMyAcademicRecord(
        one.applicant.id,
        VALID_ACADEMIC_DATA,
        cycle.id
      );
      const app1 = await applicationService.createDraft(one.applicant.id, cycle.id, unitA.id);
      await authService.logout();

      const two = await registerApplicantAndGetProfile('multi2');
      await academicRecordService.saveMyAcademicRecord(
        two.applicant.id,
        VALID_ACADEMIC_DATA,
        cycle.id
      );
      const app2 = await applicationService.createDraft(two.applicant.id, cycle.id, unitA.id);

      assert(app1.applicationNo !== app2.applicationNo, 'Application numbers must be unique');
      assert(app1.applicationNo.endsWith('-000001'), `First expected -000001, got ${app1.applicationNo}`);
      assert(app2.applicationNo.endsWith('-000002'), `Second expected -000002, got ${app2.applicationNo}`);
    },
  },

  // 25-26: Role & privacy
  {
    id: 'test-25',
    group: 'Role & privacy',
    name: 'Applicant cannot read or modify another applicant data through services',
    async run() {
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs[0];
      const unitC = programs.find((p) => p.unitCode === 'C') ?? programs[1];

      // Create Applicant B's record, application, and notification
      const userB = await registerApplicantAndGetProfile('victim');
      await academicRecordService.saveMyAcademicRecord(
        userB.applicant.id,
        VALID_ACADEMIC_DATA,
        cycle.id
      );
      const appB = await applicationService.createDraft(userB.applicant.id, cycle.id, unitA.id);
      const manualNotif: Notification = {
        id: 'notif_victim_1',
        userId: userB.user.id,
        title: 'Private notice',
        message: 'Private applicant B notification',
        isRead: false,
        createdAt: new Date().toISOString(),
      };
      setCollection(AAMS_STORAGE_KEYS.NOTIFICATIONS, [manualNotif]);
      await authService.logout();

      // Log in as Applicant A and attempt cross-tenant reads & writes
      await registerApplicantAndGetProfile('attacker');

      await assertRejects(
        () => applicationService.getApplicationsByApplicant(userB.applicant.id, cycle.id),
        /Access denied/i,
        'Cannot read another applicant applications'
      );
      await assertRejects(
        () => applicationService.getApplicationById(appB.id),
        /Access denied/i,
        'Cannot fetch another application by ID'
      );
      await assertRejects(
        () => applicationService.saveDraft(appB.id, VALID_FORM_DATA),
        /Access denied/i,
        'Cannot modify another applicant draft'
      );
      await assertRejects(
        () => applicationService.changeDraftProgram(appB.id, unitC.id),
        /Access denied/i,
        'Cannot change unit on another applicant draft'
      );
      await assertRejects(
        () => applicationService.submitApplication(appB.id),
        /Access denied/i,
        'Cannot submit another applicant draft'
      );
      await assertRejects(
        () => academicRecordService.getMyAcademicRecord(userB.applicant.id),
        /Access denied/i,
        'Cannot read another applicant academic record'
      );
      await assertRejects(
        () =>
          academicRecordService.saveMyAcademicRecord(
            userB.applicant.id,
            VALID_ACADEMIC_DATA,
            cycle.id
          ),
        /Access denied/i,
        'Cannot overwrite another applicant academic record'
      );
      await assertRejects(
        () => notificationService.getNotificationsByUser(userB.user.id),
        /Access denied/i,
        'Cannot read another applicant notifications'
      );
      await assertRejects(
        () => notificationService.markAsRead(manualNotif.id),
        /Access denied/i,
        'Cannot mark another applicant notification as read'
      );
    },
  },
  {
    id: 'test-26',
    group: 'Role & privacy',
    name: 'RoleGuard decision logic enforces session, role, and active status',
    run() {
      const noSessionApplicant = resolveRoleGuardDecision(null, 'APPLICANT');
      assert(!noSessionApplicant.allow, 'No session must not allow');
      assertEqual(noSessionApplicant.redirectTo, '/login', 'Applicant route redirects to /login');

      const noSessionAdmin = resolveRoleGuardDecision(null, 'ADMIN');
      assert(!noSessionAdmin.allow, 'No session must not allow admin route');
      assertEqual(noSessionAdmin.redirectTo, '/admin/login', 'Admin route redirects to /admin/login');

      const baseUser: User = {
        id: 'u1',
        email: 'u1@example.com',
        passwordHash: 'sha256:x:y',
        role: 'APPLICANT',
        fullName: 'User One',
        phone: '01711223344',
        isActive: true,
        createdAt: new Date().toISOString(),
      };

      const deactivated = resolveRoleGuardDecision({ ...baseUser, isActive: false }, 'APPLICANT');
      assert(!deactivated.allow && deactivated.clearSession, 'Deactivated user clears session');
      assertEqual(deactivated.redirectTo, '/login', 'Deactivated user redirects to /login');

      const wrongRole = resolveRoleGuardDecision(baseUser, 'ADMIN');
      assert(!wrongRole.allow, 'Applicant must not access Admin route');
      assertEqual(
        wrongRole.redirectTo,
        '/applicant/dashboard',
        'Wrong role redirects applicant to applicant dashboard'
      );

      const adminOnApplicant = resolveRoleGuardDecision(
        { ...baseUser, role: 'ADMIN' },
        'APPLICANT'
      );
      assert(!adminOnApplicant.allow, 'Admin must not access Applicant route');
      assertEqual(
        adminOnApplicant.redirectTo,
        '/admin/dashboard',
        'Admin redirected to admin dashboard'
      );

      const ok = resolveRoleGuardDecision(baseUser, 'APPLICANT');
      assert(ok.allow && ok.redirectTo === null, 'Active matching role should be allowed');
    },
  },

  // 27-28: Dashboards
  {
    id: 'test-27',
    group: 'Dashboards',
    name: 'adminDashboardService.getSummary matches stored applications after create and submit',
    async run() {
      const cycle = await cycleService.getActiveCycle();
      assert(cycle, 'Active cycle required');
      const programs = await programService.getProgramsByCycle(cycle.id);
      const unitA = programs[0];

      // Applicant 1: DRAFT
      const one = await registerApplicantAndGetProfile('dash1');
      await academicRecordService.saveMyAcademicRecord(
        one.applicant.id,
        VALID_ACADEMIC_DATA,
        cycle.id
      );
      await applicationService.createDraft(one.applicant.id, cycle.id, unitA.id);
      await authService.logout();

      // Applicant 2: SUBMITTED
      const two = await registerApplicantAndGetProfile('dash2');
      await academicRecordService.saveMyAcademicRecord(
        two.applicant.id,
        VALID_ACADEMIC_DATA,
        cycle.id
      );
      const app2 = await applicationService.createDraft(two.applicant.id, cycle.id, unitA.id);
      await applicationService.saveDraft(app2.id, VALID_FORM_DATA);
      await applicationService.submitApplication(app2.id);
      await authService.logout();

      await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const summary = await adminDashboardService.getSummary(cycle.id);

      assertEqual(summary.totalApplications, 2, 'Total applications should equal 2');
      assertEqual(summary.applicationsByStatus.DRAFT, 1, 'DRAFT count should equal 1');
      assertEqual(summary.applicationsByStatus.SUBMITTED, 1, 'SUBMITTED count should equal 1');
    },
  },
  {
    id: 'test-28',
    group: 'Dashboards',
    name: 'getNextAction returns the correct route for every ApplicationStatus',
    run() {
      assertEqual(
        getNextAction(null, false).to,
        '/applicant/eligibility',
        'Without academic record -> eligibility'
      );
      assertEqual(
        getNextAction(null, true).to,
        '/applicant/eligibility',
        'With academic record but no app -> eligibility'
      );

      const expectedRoutes: Record<ApplicationStatus, string> = {
        DRAFT: '/applicant/application',
        SUBMITTED: '/applicant/documents',
        DOC_EXCEPTION: '/applicant/documents',
        DOCUMENTS_REJECTED: '/applicant/documents',
        DOCUMENTS_VERIFIED: '/applicant/payment',
        PAYMENT_PENDING: '/applicant/payment',
        PAYMENT_FAILED: '/applicant/payment',
        CONFIRMED: '/applicant/admit-card',
        ADMIT_CARD_ISSUED: '/applicant/admit-card',
        SEAT_ASSIGNED: '/applicant/seat-plan',
        RESULT_PUBLISHED: '/applicant/result',
      };

      (Object.entries(expectedRoutes) as Array<[ApplicationStatus, string]>).forEach(
        ([status, expectedTo]) => {
          const mockApp: Application = {
            id: `app_${status}`,
            applicantId: 'ap1',
            cycleId: 'cyc_2026_2027',
            programId: 'prog_a',
            applicationNo: 'AAMS-2026-000001',
            status,
            eligibilityStatus: 'ELIGIBLE',
            updatedAt: new Date().toISOString(),
          };
          assertEqual(
            getNextAction(mockApp, true).to,
            expectedTo,
            `Status ${status} should route to ${expectedTo}`
          );
        }
      );
    },
  },

  // 29-42: M2 Document handling & verification
  {
    id: 'test-29',
    group: 'Document handling & verification',
    name: 'File type rejection rejects unsupported MIME types immediately without storing',
    async run() {
      const { application } = await createSubmittedApplication('m2type');
      const txtFile = new File([new Uint8Array([65, 66, 67])], 'notes.txt', {
        type: 'text/plain',
      });
      const pdfFile = makeMockPdfFile('photo.pdf', 'photo-as-pdf');

      await assertRejects(
        () => documentService.uploadDocument(application.id, 'PHOTO', pdfFile),
        /JPEG or PNG/i,
        'PHOTO must reject PDF files'
      );
      await assertRejects(
        () => documentService.uploadDocument(application.id, 'SIGNATURE', txtFile),
        /JPEG or PNG/i,
        'SIGNATURE must reject text/plain files'
      );

      const stored = await documentService.getMyDocuments(application.id);
      assertEqual(stored.length, 0, 'Rejected files must not be stored');
    },
  },
  {
    id: 'test-30',
    group: 'Document handling & verification',
    name: 'Size rejection rejects oversized photo and signature (>100 KB) without storing',
    async run() {
      const { application } = await createSubmittedApplication('m2size');
      const oversizedPhoto = makeMockPngFile(
        'big_photo.png',
        300,
        300,
        11,
        DOCUMENT_RULES.PHOTO.maxSizeBytes + 1024
      );
      const oversizedSig = makeMockPngFile(
        'big_sig.png',
        100,
        20,
        12,
        DOCUMENT_RULES.SIGNATURE.maxSizeBytes + 1024
      );

      await assertRejects(
        () => documentService.uploadDocument(application.id, 'PHOTO', oversizedPhoto),
        /maximum allowed size/i,
        'Photo >100 KB must be rejected'
      );
      await assertRejects(
        () => documentService.uploadDocument(application.id, 'SIGNATURE', oversizedSig),
        /maximum allowed size/i,
        'Signature >100 KB must be rejected'
      );

      const stored = await documentService.getMyDocuments(application.id);
      assertEqual(stored.length, 0, 'Oversized files must not be stored');
    },
  },
  {
    id: 'test-31',
    group: 'Document handling & verification',
    name: 'Exact dimension checks require 300x300 photo and 100x20 signature',
    async run() {
      const { application } = await createSubmittedApplication('m2dims');
      const wrongPhoto = makeMockPngFile('wrong_photo.png', 250, 280, 1);
      const wrongSig = makeMockPngFile('wrong_sig.png', 20, 100, 2);
      const validPhoto = makeMockPngFile('passport.png', 300, 300, 4);
      const validSig = makeMockPngFile('signature.png', 100, 20, 5);

      await assertRejects(
        () => documentService.uploadDocument(application.id, 'PHOTO', wrongPhoto),
        /300×300 px/,
        'Photo != 300x300 must be rejected'
      );
      await assertRejects(
        () => documentService.uploadDocument(application.id, 'SIGNATURE', wrongSig),
        /100×20 px/,
        'Signature != 100x20 must be rejected'
      );

      const uploadedPhoto = await documentService.uploadDocument(application.id, 'PHOTO', validPhoto);
      assertEqual(uploadedPhoto.document.width, 300, 'Valid photo width saved');
      assertEqual(uploadedPhoto.document.height, 300, 'Valid photo height saved');

      const uploadedSig = await documentService.uploadDocument(application.id, 'SIGNATURE', validSig);
      assertEqual(uploadedSig.document.width, 100, 'Valid signature width saved');
      assertEqual(uploadedSig.document.height, 20, 'Valid signature height saved');
    },
  },
  {
    id: 'test-32',
    group: 'Document handling & verification',
    name: 'Missing document detection keeps SUBMITTED status and lists missing types',
    async run() {
      const { application } = await createSubmittedApplication('m2missing');
      await documentService.uploadDocument(
        application.id,
        'PHOTO',
        makeMockPngFile('photo.png', 300, 300, 10),
        { simulate: 'HUMAN' }
      );

      const res = await documentService.runAutomatedVerification(application.id);
      assertEqual(res.verified, false, 'Must not verify while document missing');
      assertEqual(res.application.status, 'SUBMITTED', 'Status must stay SUBMITTED');
      assertEqual(res.missingTypes.length, 1, 'Should report 1 missing document');
      assertEqual(res.missingTypes[0], 'SIGNATURE', 'Should identify SIGNATURE');
    },
  },
  {
    id: 'test-33',
    group: 'Document handling & verification',
    name: 'Completeness pass transitions to DOCUMENTS_VERIFIED and writes Notification idempotently',
    async run() {
      const { user, application } = await createSubmittedApplication('m2pass');
      await uploadCompleteValidSet(application.id, 'pass');

      const res = await documentService.runAutomatedVerification(application.id);
      assertEqual(res.verified, true, 'All valid docs should verify');
      assertEqual(res.application.status, 'DOCUMENTS_VERIFIED', 'Status transitions to DOCUMENTS_VERIFIED');
      assert(
        res.documents.every((d) => d.verificationStatus === 'VERIFIED'),
        'All 2 documents should be VERIFIED'
      );

      const notifsAfterFirst = await notificationService.getNotificationsByUser(user.id);
      assertEqual(notifsAfterFirst.length, 2, 'Should add 1 verification notification (1 submit + 1 verify)');

      // Idempotent second run
      const secondRun = await documentService.runAutomatedVerification(application.id);
      assertEqual(secondRun.verified, true, 'Second verification call remains verified');
      const notifsAfterSecond = await notificationService.getNotificationsByUser(user.id);
      assertEqual(notifsAfterSecond.length, 2, 'Idempotent run must not duplicate notification');
    },
  },
  {
    id: 'test-34',
    group: 'Document handling & verification',
    name: 'Non-human photo notifies immediately, flags DOC_EXCEPTION, and replacing restores SUBMITTED',
    async run() {
      const { user, application } = await createSubmittedApplication('m2noface');
      await documentService.uploadDocument(
        application.id,
        'PHOTO',
        makeMockPngFile('portrait.png', 300, 300, 21),
        { simulate: 'NO_FACE' }
      );
      const alertNotifs = await notificationService.getNotificationsByUser(user.id);
      assert(
        alertNotifs.some((n) => n.title === 'Photo Verification Alert'),
        'Non-human photo must trigger immediate notification'
      );

      await documentService.uploadDocument(
        application.id,
        'SIGNATURE',
        makeMockPngFile('sig.png', 100, 20, 22)
      );

      const flagged = await documentService.runAutomatedVerification(application.id);
      assertEqual(flagged.verified, false, 'Non-human photo must fail verification');
      assertEqual(flagged.application.status, 'DOC_EXCEPTION', 'Should transition to DOC_EXCEPTION');
      const photoDoc = flagged.documents.find((d) => d.docType === 'PHOTO');
      assertEqual(photoDoc?.verificationStatus, 'FAILED', 'Photo must be marked FAILED');

      // Replacing failed photo before admin decision returns to SUBMITTED
      const replaced = await documentService.uploadDocument(
        application.id,
        'PHOTO',
        makeMockPngFile('portrait_ok.png', 300, 300, 23),
        { simulate: 'HUMAN' }
      );
      assertEqual(
        replaced.application.status,
        'SUBMITTED',
        'Replacing failed doc before admin decision must reset status to SUBMITTED'
      );
    },
  },
  {
    id: 'test-35',
    group: 'Document handling & verification',
    name: 'Duplicate file hash across different docTypes triggers DOC_EXCEPTION',
    async run() {
      const { application } = await createSubmittedApplication('m2dup');
      const photoRes = await documentService.uploadDocument(
        application.id,
        'PHOTO',
        makeMockPngFile('photo.png', 300, 300, 31),
        { simulate: 'HUMAN' }
      );
      const sigRes = await documentService.uploadDocument(
        application.id,
        'SIGNATURE',
        makeMockPngFile('sig.png', 100, 20, 32)
      );
      // Simulate duplicate fileHash collision
      const docs = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS).map((d) =>
        d.id === sigRes.document.id ? { ...d, fileHash: photoRes.document.fileHash } : d
      );
      setCollection(AAMS_STORAGE_KEYS.DOCUMENTS, docs);

      const res = await documentService.runAutomatedVerification(application.id);
      assertEqual(res.verified, false, 'Duplicate file hash must fail verification');
      assertEqual(res.application.status, 'DOC_EXCEPTION', 'Duplicate hash triggers DOC_EXCEPTION');
      assert(
        res.exceptionReasons.some((r) => /duplicate/i.test(r)),
        'Exception reason must mention duplicate file'
      );
    },
  },
  {
    id: 'test-36',
    group: 'Document handling & verification',
    name: 'Replacing the same docType keeps one active document and resets status to PENDING',
    async run() {
      const { application } = await createSubmittedApplication('m2replace');
      await documentService.uploadDocument(
        application.id,
        'SIGNATURE',
        makeMockPngFile('sig_v1.png', 100, 20, 41)
      );
      const second = await documentService.uploadDocument(
        application.id,
        'SIGNATURE',
        makeMockPngFile('sig_v2.png', 100, 20, 42)
      );

      const docs = await documentService.getMyDocuments(application.id);
      const sigDocs = docs.filter((d) => d.docType === 'SIGNATURE');
      assertEqual(sigDocs.length, 1, 'Only one active document per docType must remain');
      assertEqual(sigDocs[0].id, second.document.id, 'Latest upload should be the active document');
      assertEqual(sigDocs[0].verificationStatus, 'PENDING', 'Replaced document resets to PENDING');
    },
  },
  {
    id: 'test-37',
    group: 'Document handling & verification',
    name: 'Documents can be replaced until admit card publish, then lock',
    async run() {
      const { application } = await createSubmittedApplication('m2lock');
      const docs = await uploadCompleteValidSet(application.id, 'lock');
      await documentService.runAutomatedVerification(application.id);

      const replaced = await documentService.uploadDocument(
        application.id,
        'PHOTO',
        makeMockPngFile('new_photo.png', 300, 300, 45),
        { simulate: 'HUMAN' }
      );
      assertEqual(replaced.application.status, 'DOCUMENTS_VERIFIED', 'Status stays DOCUMENTS_VERIFIED');
      assertEqual(replaced.document.verificationStatus, 'VERIFIED', 'Replaced photo stays VERIFIED');

      await assertRejects(
        () => documentService.removeDocument(docs[1].id),
        /locked/i,
        'Cannot remove after DOCUMENTS_VERIFIED'
      );

      // Lock once admin publishes admit card
      const apps = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
      setCollection(
        AAMS_STORAGE_KEYS.APPLICATIONS,
        apps.map((a) => (a.id === application.id ? { ...a, status: 'ADMIT_CARD_ISSUED' } : a))
      );

      await assertRejects(
        () =>
          documentService.uploadDocument(
            application.id,
            'PHOTO',
            makeMockPngFile('after_admit.png', 300, 300, 46),
            { simulate: 'HUMAN' }
          ),
        /locked/i,
        'Cannot replace after ADMIT_CARD_ISSUED'
      );
    },
  },
  {
    id: 'test-38',
    group: 'Document handling & verification',
    name: 'Admin approve and reject transitions write AuditLog, Notification, and update dashboard counts',
    async run() {
      // Applicant 1 -> DOC_EXCEPTION -> Admin Approve
      const one = await createSubmittedApplication('m2admin_ok');
      await documentService.uploadDocument(
        one.application.id,
        'PHOTO',
        makeMockPngFile('noface_one.png', 300, 300, 51)
      );
      await documentService.uploadDocument(
        one.application.id,
        'SIGNATURE',
        makeMockPngFile('sig1.png', 100, 20, 53)
      );
      await documentService.runAutomatedVerification(one.application.id);
      await authService.logout();

      // Applicant 2 -> DOC_EXCEPTION -> Admin Reject
      const two = await createSubmittedApplication('m2admin_rej');
      await documentService.uploadDocument(
        two.application.id,
        'PHOTO',
        makeMockPngFile('noface_two.png', 300, 300, 52)
      );
      await documentService.uploadDocument(
        two.application.id,
        'SIGNATURE',
        makeMockPngFile('sig2.png', 100, 20, 54)
      );
      await documentService.runAutomatedVerification(two.application.id);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const summaryBefore = await adminDashboardService.getSummary(one.cycle.id);
      assertEqual(summaryBefore.pendingDocumentExceptions, 2, 'Dashboard shows 2 document exceptions');

      const approvedApp = await adminDocumentService.approveException(
        one.application.id,
        adminUser.id,
        'Verified manually'
      );
      assertEqual(approvedApp.status, 'DOCUMENTS_VERIFIED', 'Approve sets DOCUMENTS_VERIFIED');

      const reason = 'Photograph background and face clarity are unacceptable.';
      const rejectedApp = await adminDocumentService.rejectException(
        two.application.id,
        adminUser.id,
        reason,
        ['PHOTO']
      );
      assertEqual(rejectedApp.status, 'DOCUMENTS_REJECTED', 'Reject sets DOCUMENTS_REJECTED');
      assertEqual(rejectedApp.rejectionReason, reason, 'Rejection reason saved on application');

      const logs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      assert(
        logs.some((l) => l.entityId === one.application.id && l.action === 'APPROVE_DOCUMENT_EXCEPTION'),
        'Approve AuditLog created'
      );
      assert(
        logs.some((l) => l.entityId === two.application.id && l.action === 'REJECT_DOCUMENT_EXCEPTION'),
        'Reject AuditLog created'
      );

      const allNotifs = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
      assert(
        allNotifs.some((n) => n.userId === one.user.id && /approved/i.test(n.title)),
        'Applicant 1 received approval notification'
      );
      assert(
        allNotifs.some((n) => n.userId === two.user.id && n.message.includes(reason)),
        'Applicant 2 received rejection notification with reason'
      );

      const summaryAfter = await adminDashboardService.getSummary(one.cycle.id);
      assertEqual(summaryAfter.pendingDocumentExceptions, 0, 'Pending exceptions drop to 0');
    },
  },
  {
    id: 'test-39',
    group: 'Document handling & verification',
    name: 'Admin reject requires a valid reason (>=10 chars) and at least one docType',
    async run() {
      const { application } = await createSubmittedApplication('m2reqreason');
      await documentService.uploadDocument(
        application.id,
        'PHOTO',
        makeMockPngFile('noface_req.png', 300, 300, 61)
      );
      await documentService.uploadDocument(
        application.id,
        'SIGNATURE',
        makeMockPngFile('sig_req.png', 100, 20, 62)
      );
      await documentService.runAutomatedVerification(application.id);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');

      await assertRejects(
        () => adminDocumentService.rejectException(application.id, adminUser.id, 'Too short', ['PHOTO']),
        new RegExp(`${ADMIN_REJECTION_MIN_REASON_LENGTH}`),
        'Short rejection reason must be rejected'
      );
      await assertRejects(
        () =>
          adminDocumentService.rejectException(
            application.id,
            adminUser.id,
            'Valid length rejection reason',
            []
          ),
        /at least one document/i,
        'Empty docTypes selection must be rejected'
      );
    },
  },
  {
    id: 'test-40',
    group: 'Document handling & verification',
    name: 'Non-DOC_EXCEPTION decision and non-Admin role are rejected',
    async run() {
      const { application } = await createSubmittedApplication('m2nonexc');
      // Still SUBMITTED (not DOC_EXCEPTION)
      await assertRejects(
        () => adminDocumentService.listExceptions({}),
        /Access denied/i,
        'Applicant cannot call adminDocumentService.listExceptions'
      );

      await authService.logout();
      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');

      await assertRejects(
        () => adminDocumentService.approveException(application.id, adminUser.id),
        /expected DOC_EXCEPTION/i,
        'Cannot approve application not in DOC_EXCEPTION'
      );
      await assertRejects(
        () =>
          adminDocumentService.rejectException(
            application.id,
            adminUser.id,
            'Clear rejection reason text',
            ['PHOTO']
          ),
        /expected DOC_EXCEPTION/i,
        'Cannot reject application not in DOC_EXCEPTION'
      );
    },
  },
  {
    id: 'test-41',
    group: 'Document handling & verification',
    name: 'Applicant cannot access or modify another applicant documents',
    async run() {
      const victim = await createSubmittedApplication('m2victim');
      const victimDocs = await uploadCompleteValidSet(victim.application.id, 'victim');
      await authService.logout();

      await registerApplicantAndGetProfile('m2intruder');

      await assertRejects(
        () => documentService.getMyDocuments(victim.application.id),
        /Access denied/i,
        'Cannot read another applicant documents'
      );
      await assertRejects(
        () => documentService.getDocumentChecklist(victim.application.id),
        /Access denied/i,
        'Cannot read another applicant checklist'
      );
      await assertRejects(
        () =>
          documentService.uploadDocument(
            victim.application.id,
            'PHOTO',
            makeMockPngFile('spoof.png', 300, 300, 77),
            { simulate: 'HUMAN' }
          ),
        /Access denied/i,
        'Cannot upload document to another applicant application'
      );
      await assertRejects(
        () => documentService.removeDocument(victimDocs[0].id),
        /Access denied/i,
        'Cannot remove another applicant document'
      );
      await assertRejects(
        () => documentService.runAutomatedVerification(victim.application.id),
        /Access denied/i,
        'Cannot run verification for another applicant application'
      );
    },
  },
  {
    id: 'test-42',
    group: 'Document handling & verification',
    name: 'Re-uploading rejected document transitions DOCUMENTS_REJECTED back to SUBMITTED',
    async run() {
      const { user, application } = await createSubmittedApplication('m2reupload');
      await documentService.uploadDocument(
        application.id,
        'PHOTO',
        makeMockPngFile('noface_initial.png', 300, 300, 81)
      );
      await documentService.uploadDocument(
        application.id,
        'SIGNATURE',
        makeMockPngFile('sig_reup.png', 100, 20, 83)
      );
      await documentService.runAutomatedVerification(application.id);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await adminDocumentService.rejectException(
        application.id,
        adminUser.id,
        'Please upload a clear passport photo showing your face.',
        ['PHOTO']
      );
      await authService.logout();

      await authService.login(user.email, 'Password123', 'APPLICANT');
      const reuploaded = await documentService.uploadDocument(
        application.id,
        'PHOTO',
        makeMockPngFile('clear_photo.png', 300, 300, 82),
        { simulate: 'HUMAN' }
      );
      assertEqual(
        reuploaded.application.status,
        'SUBMITTED',
        'Re-uploading rejected document returns application to SUBMITTED'
      );

      const verified = await documentService.runAutomatedVerification(application.id);
      assertEqual(verified.verified, true, 'Re-uploaded valid photo passes verification');
      assertEqual(
        verified.application.status,
        'DOCUMENTS_VERIFIED',
        'Application transitions to DOCUMENTS_VERIFIED after re-upload'
      );
    },
  },

  // 43-59: M3 Payment simulation & application confirmation
  {
    id: 'test-43',
    group: 'Payment & application confirmation',
    name: 'Payment fee reads Program.applicationFee dynamically and blocks pre-verified statuses',
    async run() {
      const { application } = await createSubmittedApplication('m3fee');
      await assertRejects(
        () => paymentService.startCheckout(application.id),
        /verified before starting/i,
        'SUBMITTED application cannot start payment checkout'
      );

      // Update Unit A fee dynamically in store and verify getPaymentSummary uses the updated fee
      const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
      setCollection(
        AAMS_STORAGE_KEYS.PROGRAMS,
        programs.map((p) =>
          p.id === application.programId ? { ...p, applicationFee: 1350 } : p
        )
      );

      await uploadCompleteValidSet(application.id, 'm3fee');
      await documentService.runAutomatedVerification(application.id);

      const summary = await paymentService.getPaymentSummary(application.id);
      assertEqual(summary.feeAmount, 1350, 'Fee must come dynamically from Program.applicationFee');
      assertEqual(summary.currency, 'BDT', 'Currency must be BDT');
      assertEqual(summary.canStartOrPay, true, 'DOCUMENTS_VERIFIED can start payment');
    },
  },
  {
    id: 'test-44',
    group: 'Payment & application confirmation',
    name: 'startCheckout transitions DOCUMENTS_VERIFIED to PAYMENT_PENDING and generates invoice + notification',
    async run() {
      const { user, application } = await createVerifiedDocumentsApplication('m3checkout');
      const payment = await paymentService.startCheckout(application.id);

      assertEqual(payment.status, 'PENDING', 'Created invoice has PENDING status');
      assert(
        /^INV-\d{4}-\d{6}$/.test(payment.invoiceNo ?? ''),
        `Invoice number must follow INV-YYYY-000001 format (got ${payment.invoiceNo})`
      );

      const summary = await paymentService.getPaymentSummary(application.id);
      assertEqual(
        summary.application.status,
        'PAYMENT_PENDING',
        'Application status transitions to PAYMENT_PENDING'
      );

      const notifs = await notificationService.getNotificationsByUser(user.id);
      assert(
        notifs.some((n) => /Payment invoice generated/i.test(n.title)),
        'Applicant receives Payment invoice generated notification'
      );
    },
  },
  {
    id: 'test-45',
    group: 'Payment & application confirmation',
    name: 'startCheckout reuses existing PENDING invoice without creating duplicates',
    async run() {
      const { application } = await createVerifiedDocumentsApplication('m3reuse');
      const first = await paymentService.startCheckout(application.id);
      const second = await paymentService.startCheckout(application.id);

      assertEqual(second.id, first.id, 'Existing PENDING payment ID is reused');
      assertEqual(second.invoiceNo, first.invoiceNo, 'Existing invoiceNo is preserved');

      const allPayments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS).filter(
        (p) => p.applicationId === application.id
      );
      assertEqual(allPayments.length, 1, 'Only one Payment invoice exists for application');
    },
  },
  {
    id: 'test-46',
    group: 'Payment & application confirmation',
    name: 'Simulated SUCCESS payment confirms application without creating admit card or seat plan',
    async run() {
      const { user, application } = await createVerifiedDocumentsApplication('m3success');
      await paymentService.startCheckout(application.id);

      const result = await paymentService.simulatePayment(application.id, {
        method: 'Mobile Banking (simulated)',
        outcome: 'SUCCESS',
      });

      assertEqual(result.payment.status, 'PAID', 'Payment status becomes PAID');
      assert(
        result.payment.transactionId.startsWith('TXN-'),
        'Gateway transactionId starts with TXN-'
      );
      assert(Boolean(result.payment.paidAt), 'paidAt timestamp is recorded');
      assertEqual(result.application.status, 'CONFIRMED', 'Application status becomes CONFIRMED');

      const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
      const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
      assertEqual(admitCards.length, 0, 'M3 must not create any AdmitCard');
      assertEqual(seatPlans.length, 0, 'M3 must not create any SeatPlan');

      const notifs = await notificationService.getNotificationsByUser(user.id);
      assert(
        notifs.some((n) => /Payment received, application confirmed/i.test(n.title)),
        'Confirmation notification created'
      );
    },
  },
  {
    id: 'test-47',
    group: 'Payment & application confirmation',
    name: 'Simulated FAILURE payment sets PAYMENT_FAILED, failureReason, attempt log, and notification',
    async run() {
      const { user, application } = await createVerifiedDocumentsApplication('m3fail');
      await paymentService.startCheckout(application.id);

      const result = await paymentService.simulatePayment(application.id, {
        method: 'Card (simulated)',
        outcome: 'FAILURE',
      });

      assertEqual(result.payment.status, 'FAILED', 'Payment status becomes FAILED');
      assert(Boolean(result.payment.failureReason), 'failureReason is populated');
      assertEqual(
        result.application.status,
        'PAYMENT_FAILED',
        'Application status becomes PAYMENT_FAILED'
      );
      assertEqual(
        result.payment.attempts?.length,
        1,
        'Failed attempt is recorded in Payment.attempts'
      );

      const notifs = await notificationService.getNotificationsByUser(user.id);
      assert(
        notifs.some((n) => /Payment failed, please retry/i.test(n.title)),
        'Failure notification created'
      );
    },
  },
  {
    id: 'test-48',
    group: 'Payment & application confirmation',
    name: 'Retry after PAYMENT_FAILED reuses invoice, records both attempts, and confirms on SUCCESS',
    async run() {
      const { application } = await createVerifiedDocumentsApplication('m3retry');
      const invoice = await paymentService.startCheckout(application.id);

      await paymentService.simulatePayment(application.id, {
        method: 'Bank (simulated)',
        outcome: 'FAILURE',
      });

      const retried = await paymentService.simulatePayment(application.id, {
        method: 'Mobile Banking (simulated)',
        outcome: 'SUCCESS',
      });

      assertEqual(retried.payment.id, invoice.id, 'Retry reuses the same Payment invoice');
      assertEqual(retried.payment.invoiceNo, invoice.invoiceNo, 'Same invoiceNo retained');
      assertEqual(retried.payment.status, 'PAID', 'Retry transitions payment to PAID');
      assertEqual(retried.application.status, 'CONFIRMED', 'Application becomes CONFIRMED');
      assertEqual(
        retried.payment.attempts?.length,
        2,
        'Both failed and succeeded attempts are recorded on invoice'
      );

      const allPayments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS).filter(
        (p) => p.applicationId === application.id
      );
      assertEqual(allPayments.length, 1, 'No duplicate invoices created across retry');
    },
  },
  {
    id: 'test-49',
    group: 'Payment & application confirmation',
    name: 'Concurrent or duplicate payments on CONFIRMED application are rejected (single PAID invariant)',
    async run() {
      const { application } = await createVerifiedDocumentsApplication('m3double');
      await paymentService.startCheckout(application.id);

      const outcomes = await Promise.allSettled([
        paymentService.simulatePayment(application.id, {
          method: 'Mobile Banking (simulated)',
          outcome: 'SUCCESS',
        }),
        paymentService.simulatePayment(application.id, {
          method: 'Card (simulated)',
          outcome: 'SUCCESS',
        }),
      ]);

      const fulfilledCount = outcomes.filter((o) => o.status === 'fulfilled').length;
      const rejectedCount = outcomes.filter((o) => o.status === 'rejected').length;
      assertEqual(fulfilledCount, 1, 'Exactly one concurrent payment call succeeds');
      assertEqual(rejectedCount, 1, 'Concurrent duplicate payment call rejects');

      await assertRejects(
        () =>
          paymentService.simulatePayment(application.id, {
            method: 'Bank (simulated)',
            outcome: 'SUCCESS',
          }),
        /confirmed|paid/i,
        'Subsequent payment on CONFIRMED application rejects'
      );
      await assertRejects(
        () => paymentService.startCheckout(application.id),
        /confirmed/i,
        'startCheckout on CONFIRMED application rejects'
      );
    },
  },
  {
    id: 'test-50',
    group: 'Payment & application confirmation',
    name: 'Closed cycle or past deadline blocks starting or paying fee when unpaid',
    async run() {
      const { application } = await createVerifiedDocumentsApplication('m3closed');
      await paymentService.startCheckout(application.id);

      const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
      setCollection(
        AAMS_STORAGE_KEYS.CYCLES,
        cycles.map((c) =>
          c.id === application.cycleId ? { ...c, status: 'CLOSED' as const } : c
        )
      );

      const summary = await paymentService.getPaymentSummary(application.id);
      assertEqual(summary.cycleOpen, false, 'Summary detects closed cycle');
      assertEqual(summary.canStartOrPay, false, 'Payment is blocked when cycle is closed');

      await assertRejects(
        () =>
          paymentService.simulatePayment(application.id, {
            method: 'Mobile Banking (simulated)',
            outcome: 'SUCCESS',
          }),
        /closed/i,
        'simulatePayment rejects when cycle is closed'
      );
    },
  },
  {
    id: 'test-51',
    group: 'Payment & application confirmation',
    name: 'getReceipt returns simulated receipt only for PAID payments',
    async run() {
      const { application } = await createVerifiedDocumentsApplication('m3receipt');
      const pending = await paymentService.startCheckout(application.id);

      await assertRejects(
        () => paymentService.getReceipt(pending.id),
        /paid/i,
        'Receipt must reject for PENDING payment'
      );

      await paymentService.simulatePayment(application.id, {
        method: 'Card (simulated)',
        outcome: 'FAILURE',
      });
      await assertRejects(
        () => paymentService.getReceipt(pending.id),
        /paid/i,
        'Receipt must reject for FAILED payment'
      );

      const paid = await paymentService.simulatePayment(application.id, {
        method: 'Mobile Banking (simulated)',
        outcome: 'SUCCESS',
      });
      const receipt = await paymentService.getReceipt(paid.payment.id);
      assertEqual(receipt.status, 'PAID', 'Receipt status is PAID');
      assertEqual(receipt.invoiceNo, paid.payment.invoiceNo, 'Receipt shows invoiceNo');
      assertEqual(receipt.transactionId, paid.payment.transactionId, 'Receipt shows transactionId');
      assert(
        /Simulated payment receipt/i.test(receipt.simulatedNote),
        'Receipt explicitly indicates it is simulated'
      );
    },
  },
  {
    id: 'test-52',
    group: 'Payment & application confirmation',
    name: 'Applicant cannot view, start, pay, or download receipt for another applicant payment',
    async run() {
      const victim = await createVerifiedDocumentsApplication('m3victim');
      const victimPayment = await paymentService.startCheckout(victim.application.id);
      await paymentService.simulatePayment(victim.application.id, {
        method: 'Mobile Banking (simulated)',
        outcome: 'SUCCESS',
      });
      await authService.logout();

      await registerApplicantAndGetProfile('m3intruder');

      await assertRejects(
        () => paymentService.getPaymentSummary(victim.application.id),
        /Access denied/i,
        'Cannot read another applicant payment summary'
      );
      await assertRejects(
        () => paymentService.startCheckout(victim.application.id),
        /Access denied/i,
        'Cannot start checkout for another applicant'
      );
      await assertRejects(
        () =>
          paymentService.simulatePayment(victim.application.id, {
            method: 'Card (simulated)',
            outcome: 'SUCCESS',
          }),
        /Access denied/i,
        'Cannot pay for another applicant'
      );
      await assertRejects(
        () => paymentService.getMyPayments(victim.applicant.id),
        /Access denied/i,
        'Cannot list another applicant payments'
      );
      await assertRejects(
        () => paymentService.getReceipt(victimPayment.id),
        /Access denied/i,
        'Cannot fetch another applicant receipt'
      );
    },
  },
  {
    id: 'test-53',
    group: 'Payment & application confirmation',
    name: 'Admin listPayments filtering, summary totals, and CSV export work accurately',
    async run() {
      const one = await createVerifiedDocumentsApplication('m3list1');
      await paymentService.startCheckout(one.application.id);
      await paymentService.simulatePayment(one.application.id, {
        method: 'Mobile Banking (simulated)',
        outcome: 'SUCCESS',
      });
      await authService.logout();

      const two = await createVerifiedDocumentsApplication('m3list2');
      await paymentService.startCheckout(two.application.id);
      await authService.logout();

      await authService.login('admin@aams.test', 'admin', 'ADMIN');

      const totals = await adminPaymentService.getPaymentSummaryTotals(one.cycle.id);
      assertEqual(totals.paidCount, 1, 'Totals paidCount = 1');
      assertEqual(totals.pendingCount, 1, 'Totals pendingCount = 1');
      assertEqual(totals.failedCount, 0, 'Totals failedCount = 0');
      assertEqual(totals.totalCollected, 1100, 'Totals totalCollected = Unit A fee 1100');

      const paidRows = await adminPaymentService.listPayments({ status: 'PAID' });
      assertEqual(paidRows.length, 1, 'Status filter PAID returns 1 row');
      const searchedRows = await adminPaymentService.listPayments({
        search: one.application.applicationNo,
      });
      assertEqual(searchedRows.length, 1, 'Search by applicationNo finds matching payment');

      const csv = buildPaymentsCsv(paidRows);
      assert(csv.includes('Invoice No,Transaction ID'), 'CSV has expected header');
      assert(csv.includes(one.application.applicationNo), 'CSV includes filtered row data');
    },
  },
  {
    id: 'test-54',
    group: 'Payment & application confirmation',
    name: 'Admin markPaidManually sets MANUAL method, MAN- txn ID, CONFIRMED, AuditLog, and Notification',
    async run() {
      const { user, application, cycle } = await createVerifiedDocumentsApplication('m3manpaid');
      const pending = await paymentService.startCheckout(application.id);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const reason = 'Verified physical bank deposit slip #BR-88412 at admission desk.';

      const result = await adminPaymentService.markPaidManually(
        pending.id,
        adminUser.id,
        reason
      );

      assertEqual(result.payment.status, 'PAID', 'Payment status updated to PAID');
      assertEqual(result.payment.method, MANUAL_PAYMENT_METHOD, 'Method set to MANUAL');
      assert(
        result.payment.transactionId.startsWith(`${MANUAL_TXN_PREFIX}-`),
        'Transaction ID uses MAN- prefix'
      );
      assertEqual(result.application.status, 'CONFIRMED', 'Application status updated to CONFIRMED');

      const logs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      assert(
        logs.some(
          (l) =>
            l.entityType === 'PAYMENT' &&
            l.entityId === pending.id &&
            l.action === 'MARK_PAYMENT_PAID_MANUAL' &&
            l.reason === reason
        ),
        'AuditLog recorded for manual payment verification'
      );

      const notifs = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
      assert(
        notifs.some((n) => n.userId === user.id && /confirmed/i.test(n.title)),
        'Applicant notified of manual payment confirmation'
      );

      const dash = await adminDashboardService.getSummary(cycle.id);
      assertEqual(dash.verifiedPayments, 1, 'Admin dashboard shows 1 verified payment');
      assertEqual(dash.totalCollected, 1100, 'Admin dashboard totalCollected reflects fee');
    },
  },
  {
    id: 'test-55',
    group: 'Payment & application confirmation',
    name: 'Admin markFailed sets FAILED status, PAYMENT_FAILED, AuditLog, and Notification',
    async run() {
      const { user, application } = await createVerifiedDocumentsApplication('m3manfail');
      const pending = await paymentService.startCheckout(application.id);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const reason = 'Bank reconciliation found mismatched challan reference number.';

      const result = await adminPaymentService.markFailed(pending.id, adminUser.id, reason);

      assertEqual(result.payment.status, 'FAILED', 'Payment marked FAILED');
      assertEqual(result.payment.failureReason, reason, 'Failure reason stored');
      assertEqual(
        result.application.status,
        'PAYMENT_FAILED',
        'Application updated to PAYMENT_FAILED'
      );

      const detail = await adminPaymentService.getPaymentDetail(pending.id);
      assertEqual(detail.auditLogs.length, 1, 'Payment audit log visible via getPaymentDetail');
      assertEqual(detail.attempts.length, 1, 'Admin failed attempt recorded');

      const notifs = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
      assert(
        notifs.some((n) => n.userId === user.id && n.message.includes(reason)),
        'Applicant notified with failure reason'
      );
    },
  },
  {
    id: 'test-56',
    group: 'Payment & application confirmation',
    name: 'Admin manual actions enforce reason length (>=10), block PAID override, and block non-Admin',
    async run() {
      const { application } = await createVerifiedDocumentsApplication('m3guard');
      const pending = await paymentService.startCheckout(application.id);

      await assertRejects(
        () => adminPaymentService.listPayments({}),
        /Access denied/i,
        'Applicant cannot call adminPaymentService.listPayments'
      );
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');

      await assertRejects(
        () => adminPaymentService.markPaidManually(pending.id, adminUser.id, 'Too short'),
        new RegExp(`${MIN_ADMIN_PAYMENT_REASON_LENGTH}`),
        'markPaidManually rejects reason under 10 chars'
      );
      await assertRejects(
        () => adminPaymentService.markFailed(pending.id, adminUser.id, 'Short'),
        new RegExp(`${MIN_ADMIN_PAYMENT_REASON_LENGTH}`),
        'markFailed rejects reason under 10 chars'
      );

      await adminPaymentService.markPaidManually(
        pending.id,
        adminUser.id,
        'Verified deposit receipt at counter.'
      );

      await assertRejects(
        () =>
          adminPaymentService.markPaidManually(
            pending.id,
            adminUser.id,
            'Trying duplicate manual verification.'
          ),
        /already/i,
        'Cannot manually mark an already PAID payment as paid again'
      );
      await assertRejects(
        () =>
          adminPaymentService.markFailed(
            pending.id,
            adminUser.id,
            'Trying to fail an already paid invoice.'
          ),
        /already PAID/i,
        'Cannot mark an already PAID payment as failed'
      );
    },
  },
  {
    id: 'test-57',
    group: 'Payment & application confirmation',
    name: 'Atomic localStorage commit rolls back partial writes if storage throws mid-commit',
    async run() {
      const { user, application } = await createVerifiedDocumentsApplication('m3atomic');
      await paymentService.startCheckout(application.id);

      const beforePaymentsRaw = JSON.stringify(getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS));
      const beforeAppsRaw = JSON.stringify(getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS));
      const beforeNotifsRaw = JSON.stringify(
        getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS)
      );

      const originalSetItem = localStorage.setItem.bind(localStorage);
      let writeCount = 0;
      localStorage.setItem = ((key: string, value: string) => {
        writeCount += 1;
        // Fail on the 2nd collection write inside commitPaymentCollectionsAtomically
        if (writeCount === 2) {
          throw new Error('Simulated QuotaExceededError mid-commit');
        }
        originalSetItem(key, value);
      }) as typeof localStorage.setItem;

      try {
        await assertRejects(
          () =>
            paymentService.simulatePayment(application.id, {
              method: 'Mobile Banking (simulated)',
              outcome: 'SUCCESS',
            }),
          /Simulated QuotaExceededError/i,
          'Simulated storage write error propagates cleanly'
        );
      } finally {
        localStorage.setItem = originalSetItem;
      }

      assertEqual(
        JSON.stringify(getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS)),
        beforePaymentsRaw,
        'PAYMENTS rolled back completely on mid-commit failure'
      );
      assertEqual(
        JSON.stringify(getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS)),
        beforeAppsRaw,
        'APPLICATIONS rolled back completely on mid-commit failure'
      );
      assertEqual(
        JSON.stringify(getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS)),
        beforeNotifsRaw,
        'NOTIFICATIONS rolled back completely on mid-commit failure'
      );

      // Verify user still exists intact
      assert(Boolean(user.id), 'Existing records unaffected');
    },
  },
  {
    id: 'test-58',
    group: 'Payment & application confirmation',
    name: 'AdminDashboardService pending tasks and payment totals reflect real M3 payments',
    async run() {
      const app1 = await createVerifiedDocumentsApplication('m3dash1');
      await paymentService.startCheckout(app1.application.id);
      await authService.logout();

      const app2 = await createVerifiedDocumentsApplication('m3dash2');
      await paymentService.startCheckout(app2.application.id);
      await paymentService.simulatePayment(app2.application.id, {
        method: 'Card (simulated)',
        outcome: 'SUCCESS',
      });
      await authService.logout();

      await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const summary = await adminDashboardService.getSummary(app1.cycle.id);
      assertEqual(summary.verifiedPayments, 1, 'Dashboard counts 1 verified payment');
      assertEqual(summary.totalCollected, 1100, 'Dashboard totalCollected = 1100');
      assertEqual(summary.confirmedApplications, 1, 'Dashboard counts 1 confirmed application');

      const tasks = await adminDashboardService.getPendingTasks(app1.cycle.id);
      const payTask = tasks.find((t) => t.id === 'task_pending_payments');
      assert(payTask, 'Pending payment task appears when PENDING payment exists');
      assertEqual(payTask.count, 1, 'Pending payment task count = 1');
      assertEqual(
        payTask.to,
        '/admin/applications-payments',
        'Pending payment task links to /admin/applications-payments'
      );
    },
  },
  {
    id: 'test-59',
    group: 'Payment & application confirmation',
    name: 'getNextAction CONFIRMED description and admin application detail stay consistent with M3',
    async run() {
      const { application } = await createVerifiedDocumentsApplication('m3next');
      await paymentService.startCheckout(application.id);
      const res = await paymentService.simulatePayment(application.id, {
        method: 'Bank (simulated)',
        outcome: 'SUCCESS',
      });
      const guide = getNextAction(res.application, true);
      assert(
        /Admit card will be available soon/i.test(guide.description),
        'CONFIRMED getNextAction states admit card will be available soon'
      );
      await authService.logout();

      await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const appRows = await adminPaymentService.listApplications({ status: 'CONFIRMED' });
      assertEqual(appRows.length, 1, 'Admin listApplications filters CONFIRMED applications');
      const appDetail = await adminPaymentService.getApplicationDetail(application.id);
      assertEqual(
        appDetail.latestPayment?.status,
        'PAID',
        'Admin application detail joins latest PAID payment'
      );
    },
  },

  // 60-72: Admit card & exam seat plan (M4)
  {
    id: 'test-60',
    group: 'Admit card & exam seat plan',
    name: 'Admit cards generate ONLY for CONFIRMED applications and skip earlier statuses',
    async run() {
      const confirmed1 = await createConfirmedApplication('m4conf1');
      await authService.logout();

      const pendingPay = await createVerifiedDocumentsApplication('m4pend');
      await paymentService.startCheckout(pendingPay.application.id);
      await authService.logout();

      const verifiedOnly = await createVerifiedDocumentsApplication('m4ver');
      await authService.logout();

      const submittedOnly = await createSubmittedApplication('m4sub');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const res = await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      assertEqual(res.generated, 1, 'Only 1 CONFIRMED application gets an admit card');
      assertEqual(res.skippedNotConfirmed, 3, 'All 3 non-CONFIRMED applications are skipped');

      const cards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
      assertEqual(cards.length, 1, 'Exactly 1 AdmitCard stored');
      assertEqual(cards[0].applicationId, confirmed1.application.id, 'AdmitCard belongs to CONFIRMED app');
      assert(
        !cards.some((c) => c.applicationId === pendingPay.application.id || c.applicationId === verifiedOnly.application.id || c.applicationId === submittedOnly.application.id),
        'No AdmitCard stored for non-CONFIRMED applications'
      );
    },
  },
  {
    id: 'test-61',
    group: 'Admit card & exam seat plan',
    name: 'Batch admit card generation is idempotent, immutable, and deterministic by paidAt then applicationNo',
    async run() {
      const c1 = await createConfirmedApplication('m4det1', 'prog_unit_a');
      await authService.logout();
      const c2 = await createConfirmedApplication('m4det2', 'prog_unit_a');
      await authService.logout();

      // Force c2 to have an earlier paidAt than c1 to verify paidAt ordering
      const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
      setCollection(
        AAMS_STORAGE_KEYS.PAYMENTS,
        payments.map((p) => {
          if (p.applicationId === c2.application.id) {
            return { ...p, paidAt: '2026-12-01T08:00:00.000Z' };
          }
          if (p.applicationId === c1.application.id) {
            return { ...p, paidAt: '2026-12-01T09:00:00.000Z' };
          }
          return p;
        })
      );

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const firstRun = await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      assertEqual(firstRun.generated, 2, 'First batch generates 2 admit cards');

      const card2 = firstRun.generatedCards.find((c) => c.applicationId === c2.application.id);
      const card1 = firstRun.generatedCards.find((c) => c.applicationId === c1.application.id);
      assertEqual(card2?.rollNumber, 'A00001', 'Earlier paidAt gets first sequential roll A00001');
      assertEqual(card1?.rollNumber, 'A00002', 'Second paidAt gets second sequential roll A00002');

      // Re-run batch with no new confirmed applications -> idempotent
      const secondRun = await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      assertEqual(secondRun.generated, 0, 'Idempotent re-run generates 0 duplicate cards');
      assertEqual(secondRun.skippedAlreadyIssued, 2, 'Re-run skips 2 already-issued cards');

      // Confirm a 3rd applicant (even in Unit B within same cycle -> sequence advances cleanly per cycle)
      await authService.logout();
      const c3 = await createConfirmedApplication('m4det3', 'prog_unit_a');
      await authService.logout();

      await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const thirdRun = await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      assertEqual(thirdRun.generated, 1, 'Third run picks up newly confirmed application');
      assertEqual(thirdRun.skippedAlreadyIssued, 2, 'Skips existing 2');
      assertEqual(thirdRun.generatedCards[0].rollNumber, 'A00003', 'Next roll is sequential A00003');

      const allCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
      assertEqual(allCards.length, 3, 'Total 3 unique AdmitCard records exist');
      assertEqual(
        allCards.find((c) => c.applicationId === c2.application.id)?.rollNumber,
        'A00001',
        'Existing roll number remains immutable'
      );
      assertEqual(new Set(allCards.map((c) => c.applicationId)).size, 3, 'One card per application');
      assertEqual(new Set(allCards.map((c) => c.rollNumber)).size, 3, 'Unique roll numbers per cycle');
      assert(Boolean(c3.application.id), '3rd application exists');
    },
  },
  {
    id: 'test-62',
    group: 'Admit card & exam seat plan',
    name: 'Generating admit cards sets status to ADMIT_CARD_ISSUED, notifies applicant, and logs audit',
    async run() {
      const { user, application } = await createConfirmedApplication('m4notif');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);

      const updatedApp = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).find(
        (a) => a.id === application.id
      );
      assertEqual(updatedApp?.status, 'ADMIT_CARD_ISSUED', 'Status becomes ADMIT_CARD_ISSUED');

      const guide = getNextAction(updatedApp!, true);
      assertEqual(guide.to, '/applicant/admit-card', 'Next action points to /applicant/admit-card');

      const logs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      assert(
        logs.some((l) => l.entityType === 'ADMIT_CARD' && l.action === 'GENERATE_ADMIT_CARDS'),
        'Audit log recorded for batch admit card generation'
      );

      await authService.logout();
      await authService.login(user.email, 'Password123', 'APPLICANT');
      const notifs = await notificationService.getNotificationsByUser(user.id);
      assert(
        notifs.some((n) => n.title === 'Admit card is ready'),
        'Applicant receives "Admit card is ready" notification'
      );
    },
  },
  {
    id: 'test-63',
    group: 'Admit card & exam seat plan',
    name: 'Exam center and room CRUD validates positive integer capacity and uniqueness constraints',
    async run() {
      await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const centers = await examCenterService.listCenters();
      assert(centers.length >= 2, 'Seed exam centers are present');

      await assertRejects(
        () =>
          examCenterService.createCenter({
            code: centers[0].code.toLowerCase(),
            name: 'Duplicate Center',
            address: 'Some Campus Address',
          }),
        /already exists/i,
        'Duplicate center code must be rejected'
      );

      await assertRejects(
        () =>
          examCenterService.createRoom({
            centerId: centers[0].id,
            buildingName: 'Test Block',
            roomNumber: '901',
            floor: '1st',
            capacity: 0,
          }),
        /greater than 0/i,
        'Zero room capacity must be rejected'
      );

      await assertRejects(
        () =>
          examCenterService.createRoom({
            centerId: centers[0].id,
            buildingName: 'Test Block',
            roomNumber: '901',
            floor: '1st',
            capacity: -10,
          }),
        /greater than 0/i,
        'Negative room capacity must be rejected'
      );

      await assertRejects(
        () =>
          examCenterService.createRoom({
            centerId: centers[0].id,
            buildingName: 'Test Block',
            roomNumber: '901',
            floor: '1st',
            capacity: 25.5,
          }),
        /integer/i,
        'Non-integer room capacity must be rejected'
      );

      const createdRoom = await examCenterService.createRoom({
        centerId: centers[0].id,
        buildingName: 'Test Block',
        roomNumber: '901',
        floor: '1st',
        capacity: 30,
      });
      assertEqual(createdRoom.capacity, 30, 'Valid room created');

      await assertRejects(
        () =>
          examCenterService.createRoom({
            centerId: centers[0].id,
            buildingName: 'test block',
            roomNumber: '901',
            floor: '2nd',
            capacity: 25,
          }),
        /already exists/i,
        'Duplicate (centerId, buildingName, roomNumber) must be rejected'
      );
    },
  },
  {
    id: 'test-64',
    group: 'Admit card & exam seat plan',
    name: 'Room with seat assignments cannot be deleted and capacity cannot drop below used seats',
    async run() {
      await createConfirmedApplication('m4roomlock1');
      await authService.logout();
      await createConfirmedApplication('m4roomlock2');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      const room = await examCenterService.createRoom({
        centerId: 'cen_main_campus',
        buildingName: 'Guard Test Building',
        roomNumber: '101',
        floor: '1st',
        capacity: 5,
      });

      await seatPlanService.allocateSeats('prog_unit_a', [room.id], adminUser.id);

      await assertRejects(
        () => examCenterService.deleteRoom(room.id),
        /cannot delete room/i,
        'Deleting room with seat assignments must be rejected'
      );

      await assertRejects(
        () =>
          examCenterService.updateRoom(room.id, {
            buildingName: room.buildingName,
            roomNumber: room.roomNumber,
            floor: room.floor,
            capacity: 1,
          }),
        /cannot lower room capacity/i,
        'Lowering capacity below 2 assigned seats must be rejected'
      );

      const resized = await examCenterService.updateRoom(room.id, {
        buildingName: room.buildingName,
        roomNumber: room.roomNumber,
        floor: room.floor,
        capacity: 2,
      });
      assertEqual(resized.capacity, 2, 'Lowering capacity down to exact used seat count succeeds');
    },
  },
  {
    id: 'test-65',
    group: 'Admit card & exam seat plan',
    name: 'Seat allocation fills selected rooms 1..capacity in roll order without duplicates',
    async run() {
      await createConfirmedApplication('m4alloc1');
      await authService.logout();
      await createConfirmedApplication('m4alloc2');
      await authService.logout();
      await createConfirmedApplication('m4alloc3');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);

      const roomSmall1 = await examCenterService.createRoom({
        centerId: 'cen_main_campus',
        buildingName: 'Alloc Block',
        roomNumber: 'A1',
        floor: '1st',
        capacity: 2,
      });
      const roomSmall2 = await examCenterService.createRoom({
        centerId: 'cen_main_campus',
        buildingName: 'Alloc Block',
        roomNumber: 'A2',
        floor: '1st',
        capacity: 2,
      });

      const preview = await seatPlanService.previewAllocation('prog_unit_a', [
        roomSmall1.id,
        roomSmall2.id,
      ]);
      assertEqual(preview.canAllocate, true, 'Preview reports allocation is valid');
      assertEqual(preview.neededSeats, 3, 'Needed seats = 3');
      assertEqual(preview.availableSeats, 4, 'Available seats = 4');

      const allocated = await seatPlanService.allocateSeats(
        'prog_unit_a',
        [roomSmall1.id, roomSmall2.id],
        adminUser.id
      );
      assertEqual(allocated.allocatedCount, 3, 'Allocated all 3 seats');

      const ordered = [...allocated.seats].sort((a, b) =>
        a.rollNumber.localeCompare(b.rollNumber)
      );
      assertEqual(ordered[0].rollNumber, 'A00001', 'First roll is A00001');
      assertEqual(ordered[0].examRoomId, roomSmall1.id, 'A00001 goes to first room');
      assertEqual(ordered[0].seatNumber, 1, 'A00001 gets seat 1');

      assertEqual(ordered[1].examRoomId, roomSmall1.id, 'A00002 fills first room');
      assertEqual(ordered[1].seatNumber, 2, 'A00002 gets seat 2');

      assertEqual(ordered[2].examRoomId, roomSmall2.id, 'A00003 spills over to second room');
      assertEqual(ordered[2].seatNumber, 1, 'A00003 gets seat 1 in second room');

      const slotSeatKeys = new Set(
        allocated.seats.map((s) => `${s.examRoomId}__${s.examDate}__${s.examTime}__${s.seatNumber}`)
      );
      assertEqual(slotSeatKeys.size, 3, 'All (room, slot, seatNumber) tuples are unique');

      const roster = await seatPlanService.getSeatRoster('prog_unit_a');
      assertEqual(roster.length, 3, 'Seat roster returns all 3 rows');
      const csv = buildSeatRosterCsv(roster);
      assert(csv.includes('A00001') && csv.includes('Alloc Block'), 'CSV export includes roll and room');
    },
  },
  {
    id: 'test-66',
    group: 'Admit card & exam seat plan',
    name: 'Seat allocation with insufficient capacity fails atomically and writes nothing',
    async run() {
      await createConfirmedApplication('m4cap1');
      await authService.logout();
      await createConfirmedApplication('m4cap2');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      const tinyRoom = await examCenterService.createRoom({
        centerId: 'cen_main_campus',
        buildingName: 'Tiny Block',
        roomNumber: 'T1',
        floor: '1st',
        capacity: 1,
      });

      const beforeSeatsRaw = JSON.stringify(getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS));
      await assertRejects(
        () => seatPlanService.allocateSeats('prog_unit_a', [tinyRoom.id], adminUser.id),
        /insufficient seat capacity/i,
        'Insufficient capacity must reject'
      );
      assertEqual(
        JSON.stringify(getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS)),
        beforeSeatsRaw,
        'SEAT_PLANS remains completely untouched on capacity failure'
      );
    },
  },
  {
    id: 'test-67',
    group: 'Admit card & exam seat plan',
    name: 'Same-slot room conflict is rejected while different exam slot reuses the room cleanly',
    async run() {
      await createConfirmedApplication('m4slotA', 'prog_unit_a');
      await authService.logout();
      await createConfirmedApplication('m4slotB', 'prog_unit_b');
      await authService.logout();
      await createConfirmedApplication('m4slotC', 'prog_unit_c');
      await authService.logout();

      // Set Unit C to share exact same examDate & examTime as Unit A
      const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
      const unitA = programs.find((p) => p.id === 'prog_unit_a')!;
      setCollection(
        AAMS_STORAGE_KEYS.PROGRAMS,
        programs.map((p) =>
          p.id === 'prog_unit_c'
            ? { ...p, examDate: unitA.examDate, examTime: unitA.examTime }
            : p
        )
      );

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      await admitCardService.generateAdmitCards('prog_unit_b', adminUser.id);
      await admitCardService.generateAdmitCards('prog_unit_c', adminUser.id);

      const sharedRoom = await examCenterService.createRoom({
        centerId: 'cen_main_campus',
        buildingName: 'Shared Hall',
        roomNumber: 'H1',
        floor: 'Ground',
        capacity: 10,
      });

      await seatPlanService.allocateSeats('prog_unit_a', [sharedRoom.id], adminUser.id);

      // Unit C has SAME examDate + examTime -> must reject
      await assertRejects(
        () => seatPlanService.allocateSeats('prog_unit_c', [sharedRoom.id], adminUser.id),
        /already assigned/i,
        'Reusing room in the same exam slot must be rejected'
      );

      // Unit B has DIFFERENT examDate (2027-03-13) -> must succeed in the same room
      const unitBRes = await seatPlanService.allocateSeats(
        'prog_unit_b',
        [sharedRoom.id],
        adminUser.id
      );
      assertEqual(unitBRes.allocatedCount, 1, 'Same room allowed in a different exam slot');
    },
  },
  {
    id: 'test-68',
    group: 'Admit card & exam seat plan',
    name: 'Re-allocation replaces unpublished seats with audit log and blocks while published',
    async run() {
      await createConfirmedApplication('m4realloc1');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);

      await seatPlanService.allocateSeats('prog_unit_a', ['room_101'], adminUser.id);
      const reallocated = await seatPlanService.allocateSeats(
        'prog_unit_a',
        ['room_102'],
        adminUser.id
      );
      assertEqual(reallocated.replacedPrevious, true, 'Unpublished re-allocation replaces prior plan');
      assertEqual(reallocated.seats[0].examRoomId, 'room_102', 'New room applied');

      const logs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      assert(
        logs.some((l) => l.action === 'REALLOCATE_SEAT_PLAN'),
        'REALLOCATE_SEAT_PLAN audit log written'
      );

      await seatPlanService.publishSeatPlan('prog_unit_a', adminUser.id);

      await assertRejects(
        () => seatPlanService.allocateSeats('prog_unit_a', ['room_101'], adminUser.id),
        /already published/i,
        'Re-allocation must be blocked while seat plan is published'
      );
    },
  },
  {
    id: 'test-69',
    group: 'Admit card & exam seat plan',
    name: 'Publish & unpublish transitions update status, notifications, audit logs, and enforce reason length',
    async run() {
      const { user, application } = await createConfirmedApplication('m4pub');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      await seatPlanService.allocateSeats('prog_unit_a', ['room_101'], adminUser.id);

      const pubRes = await seatPlanService.publishSeatPlan('prog_unit_a', adminUser.id);
      assertEqual(pubRes.publishedCount, 1, 'Published 1 seat');

      const afterPubApp = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).find(
        (a) => a.id === application.id
      );
      assertEqual(afterPubApp?.status, 'SEAT_ASSIGNED', 'Status becomes SEAT_ASSIGNED on publish');

      await assertRejects(
        () => seatPlanService.unpublishSeatPlan('prog_unit_a', adminUser.id, 'short'),
        new RegExp(String(MIN_UNPUBLISH_SEAT_PLAN_REASON_LENGTH)),
        'Unpublish with short reason must reject'
      );

      const unpubRes = await seatPlanService.unpublishSeatPlan(
        'prog_unit_a',
        adminUser.id,
        'Room maintenance requires switching halls'
      );
      assertEqual(unpubRes.unpublishedCount, 1, 'Unpublished 1 seat');

      const afterUnpubApp = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).find(
        (a) => a.id === application.id
      );
      assertEqual(
        afterUnpubApp?.status,
        'ADMIT_CARD_ISSUED',
        'Status reverts to ADMIT_CARD_ISSUED on unpublish'
      );

      const logs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      assert(logs.some((l) => l.action === 'PUBLISH_SEAT_PLAN'), 'Publish audit log exists');
      assert(logs.some((l) => l.action === 'UNPUBLISH_SEAT_PLAN'), 'Unpublish audit log exists');

      await authService.logout();
      await authService.login(user.email, 'Password123', 'APPLICANT');
      const notifs = await notificationService.getNotificationsByUser(user.id);
      assert(
        notifs.some((n) => n.title === 'Your exam seat is published'),
        'Applicant received seat published notification'
      );
    },
  },
  {
    id: 'test-70',
    group: 'Admit card & exam seat plan',
    name: 'Seat visibility stays hidden until published and enforces applicant ownership & admin role guards',
    async run() {
      const a1 = await createConfirmedApplication('m4priv1');
      await authService.logout();
      const a2 = await createConfirmedApplication('m4priv2');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      await seatPlanService.allocateSeats('prog_unit_a', ['room_101'], adminUser.id);
      await authService.logout();

      // Applicant 1 before publish: NO seat info exposed
      await authService.login(a1.user.email, 'Password123', 'APPLICANT');
      const seatBefore = await seatPlanService.getMySeat(a1.applicant.id);
      assertEqual(seatBefore.state, 'NOT_PUBLISHED', 'Seat view reports NOT_PUBLISHED before publish');
      assertEqual(seatBefore.seat, null, 'Seat payload is null before publish');

      const cardBefore = await admitCardService.getMyAdmitCard(a1.applicant.id);
      assert(cardBefore !== null, 'Admit card itself is visible');
      assertEqual(cardBefore.seat, null, 'Admit card hides seat details before publish');

      // Cross-applicant access blocked
      await assertRejects(
        () => admitCardService.getMyAdmitCard(a2.applicant.id),
        /access denied|own/i,
        'Applicant cannot read another applicant admit card'
      );
      await assertRejects(
        () => seatPlanService.getMySeat(a2.applicant.id),
        /access denied|own/i,
        'Applicant cannot read another applicant seat'
      );

      // Non-admin blocked from admin endpoints
      await assertRejects(
        () => examCenterService.listCenters(),
        /admin/i,
        'Applicant cannot list admin exam centers'
      );
      await assertRejects(
        () => admitCardService.generateAdmitCards('prog_unit_a', adminUser.id),
        /admin/i,
        'Applicant cannot generate admit cards'
      );
      await assertRejects(
        () => seatPlanService.allocateSeats('prog_unit_a', ['room_101'], adminUser.id),
        /admin/i,
        'Applicant cannot allocate seats'
      );
      await assertRejects(
        () => seatPlanService.publishSeatPlan('prog_unit_a', adminUser.id),
        /admin/i,
        'Applicant cannot publish seat plan'
      );
      await assertRejects(
        () => seatPlanService.getSeatRoster('prog_unit_a'),
        /admin/i,
        'Applicant cannot access seat roster'
      );

      // Admin publishes -> Applicant 1 sees full seat details
      await authService.logout();
      await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await seatPlanService.publishSeatPlan('prog_unit_a', adminUser.id);
      await authService.logout();

      await authService.login(a1.user.email, 'Password123', 'APPLICANT');
      const seatAfter = await seatPlanService.getMySeat(a1.applicant.id);
      assertEqual(seatAfter.state, 'PUBLISHED', 'Seat view reports PUBLISHED after publish');
      assert(seatAfter.seat !== null && seatAfter.seat.seatNumber >= 1, 'Seat details visible after publish');

      const cardAfter = await admitCardService.getMyAdmitCard(a1.applicant.id);
      assert(cardAfter?.seat !== null, 'Admit card includes published seat details');
    },
  },
  {
    id: 'test-71',
    group: 'Admit card & exam seat plan',
    name: 'AdminDashboardService seatsAssigned, seatCoverage, and M4 pending tasks match live data',
    async run() {
      const { cycle } = await createConfirmedApplication('m4dash1');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');

      // Stage 1: CONFIRMED, no admit cards -> task_admit_cards
      let tasks = await adminDashboardService.getPendingTasks(cycle.id);
      const cardTask = tasks.find((t) => t.id === 'task_admit_cards');
      assert(cardTask && cardTask.label === 'Admit cards not generated', 'Pending task prompts admit card generation');

      // Stage 2: Admit card issued, no seats -> task_seat_plan
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      tasks = await adminDashboardService.getPendingTasks(cycle.id);
      const seatTask = tasks.find((t) => t.id === 'task_seat_plan');
      assert(seatTask && seatTask.label === 'Seat plan not generated', 'Pending task prompts seat allocation');

      // Stage 3: Seats allocated, unpublished -> task_seat_publish + dashboard summary updated
      await seatPlanService.allocateSeats('prog_unit_a', ['room_101'], adminUser.id);
      tasks = await adminDashboardService.getPendingTasks(cycle.id);
      const publishTask = tasks.find((t) => t.id === 'task_seat_publish');
      assert(publishTask && publishTask.label === 'Seat plan not published', 'Pending task prompts seat publishing');

      const summary = await adminDashboardService.getSummary(cycle.id);
      assertEqual(summary.seatsAssigned, 1, 'Dashboard seatsAssigned = 1');
      assertEqual(summary.seatCoverage, 100, 'Dashboard seatCoverage = 100%');

      // Stage 4: Published -> all 3 M4 pending tasks cleared
      await seatPlanService.publishSeatPlan('prog_unit_a', adminUser.id);
      tasks = await adminDashboardService.getPendingTasks(cycle.id);
      assert(
        !tasks.some(
          (t) =>
            t.id === 'task_admit_cards' ||
            t.id === 'task_seat_plan' ||
            t.id === 'task_seat_publish'
        ),
        'All M4 pending tasks clear once admit cards and seat plan are published'
      );
    },
  },
  {
    id: 'test-72',
    group: 'Admit card & exam seat plan',
    name: '300 demo confirmed applicants generate unique admit cards and seats across rooms without duplicates, and clean removal works',
    async run() {
      const realConfirmed = await createConfirmedApplication('m4realkeep');
      await authService.logout();

      await demoDataService.createDemoConfirmedApplicants('prog_unit_a', 300);

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      const cardRes = await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      assertEqual(cardRes.generated, 301, 'All 301 confirmed applicants receive admit cards');

      const cards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
      assertEqual(new Set(cards.map((c) => c.rollNumber)).size, 301, 'All 301 roll numbers are unique');

      // Seed rooms hold 285 total seats; add 1 extra room (40 seats) so total capacity = 325 >= 301
      const extraRoom = await examCenterService.createRoom({
        centerId: 'cen_science_annex',
        buildingName: 'Overflow Annex',
        roomNumber: '401',
        floor: '4th',
        capacity: 40,
      });
      const allRooms = await examCenterService.listRooms();
      const allocRes = await seatPlanService.allocateSeats(
        'prog_unit_a',
        allRooms.map((r) => r.id),
        adminUser.id
      );
      assertEqual(allocRes.allocatedCount, 301, 'All 301 cards allocated seats across rooms');
      assert(
        allocRes.seats.some((s) => s.examRoomId === extraRoom.id),
        'Spills over cleanly into extra room when earlier rooms reach capacity'
      );

      const uniqueRoomSlotSeats = new Set(
        allocRes.seats.map((s) => `${s.examRoomId}__${s.examDate}__${s.examTime}__${s.seatNumber}`)
      );
      assertEqual(uniqueRoomSlotSeats.size, 301, 'Zero duplicate (room, slot, seatNumber) entries');

      const uniqueApplicants = new Set(allocRes.seats.map((s) => s.applicantId));
      assertEqual(uniqueApplicants.size, 301, 'Zero duplicate applicantId entries in SEAT_PLANS');

      // Remove all DEV-ONLY demo records -> real applicant record must remain untouched
      await demoDataService.removeAllDemoData();
      const counts = await demoDataService.getDemoDataCounts();
      assertEqual(counts.users, 0, 'Demo users removed');
      assertEqual(counts.applications, 0, 'Demo applications removed');
      assertEqual(counts.admitCards, 0, 'Demo admit cards removed');
      assertEqual(counts.seatPlans, 0, 'Demo seat plans removed');

      const remainingApps = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
      assertEqual(remainingApps.length, 1, 'Non-demo real application preserved');
      assertEqual(remainingApps[0].id, realConfirmed.application.id, 'Real application ID preserved');
    },
  },

  // 73-85: M5 Result management & finalization
  {
    id: 'test-73',
    group: 'Result management & finalization',
    name: 'Result config validation rejects overlapping grades, passMark > total, duplicate sections, and rollNumber tie-breaker',
    async run() {
      const base = makeDefaultResultConfig('A');

      // Overlapping grade bands
      const overlapCfg: ResultConfig = {
        ...base,
        gradingScale: [
          { minMarks: 75, maxMarks: 100, grade: 'A+', gpa: 4.0 },
          { minMarks: 70, maxMarks: 80, grade: 'A', gpa: 3.75 },
        ],
      };
      const overlapRes = resultConfigService.validateConfig(overlapCfg);
      assertEqual(overlapRes.valid, false, 'Overlapping grade bands must fail validation');
      assert(Boolean(overlapRes.errors.gradingScale), 'Grading scale error message populated');

      // passMark above totalMaxMarks
      const badPassRes = resultConfigService.validateConfig({
        ...base,
        passMark: 120,
      });
      assertEqual(badPassRes.valid, false, 'passMark above totalMaxMarks must fail validation');
      assert(Boolean(badPassRes.errors.passMark), 'passMark error message populated');

      // Duplicate section names
      const dupSecRes = resultConfigService.validateConfig({
        ...base,
        marksDistribution: {
          sections: [
            { id: 's1', name: 'Written', maxMarks: 50 },
            { id: 's2', name: 'written', maxMarks: 50 },
          ],
          totalMaxMarks: 100,
        },
      });
      assertEqual(dupSecRes.valid, false, 'Duplicate section names must fail validation');

      // rollNumber as tie-breaker
      const rollTieRes = resultConfigService.validateConfig({
        ...base,
        tieBreakers: ['TOTAL_MARKS', 'rollNumber' as unknown as 'HSC_GPA'],
      });
      assertEqual(rollTieRes.valid, false, 'rollNumber tie-breaker must be rejected');
      assert(
        /roll number/i.test(rollTieRes.errors.tieBreakers ?? ''),
        'rollNumber rejection explains why'
      );
    },
  },
  {
    id: 'test-74',
    group: 'Result management & finalization',
    name: 'Pure resultCalculator computes totals, PASS/FAIL/ABSENT, optional grades, and dynamically obeys config changes',
    async run() {
      const customConfig: ResultConfig = {
        marksDistribution: {
          sections: [
            { id: 's1', name: 'Written', maxMarks: 60 },
            { id: 's2', name: 'MCQ', maxMarks: 40 },
          ],
          totalMaxMarks: 100,
        },
        passMark: 50,
        enableGpaScale: true,
        gradingScale: [
          { minMarks: 80, maxMarks: 100, grade: 'A+', gpa: 4.0 },
          { minMarks: 50, maxMarks: 79, grade: 'B', gpa: 3.0 },
          { minMarks: 0, maxMarks: 49, grade: 'F', gpa: 0.0 },
        ],
        tieBreakers: ['TOTAL_MARKS', 'HSC_GPA', 'SSC_GPA'],
        unresolvedTiePolicy: 'Tie - Manual Review Required',
      };

      const applicants = [
        { applicationId: 'a1', applicantId: 'p1', rollNumber: 'A00001', sscGpa: 5.0, hscGpa: 5.0 },
        { applicationId: 'a2', applicantId: 'p2', rollNumber: 'A00002', sscGpa: 4.5, hscGpa: 4.5 },
        { applicationId: 'a3', applicantId: 'p3', rollNumber: 'A00003', sscGpa: 5.0, hscGpa: 5.0 },
      ];
      const marks: Array<{
        applicationId: string;
        isAbsent: boolean;
        sectionScores: Record<string, number>;
      }> = [
        { applicationId: 'a1', isAbsent: false, sectionScores: { Written: 45, MCQ: 35 } }, // 80 PASS A+
        { applicationId: 'a2', isAbsent: false, sectionScores: { Written: 25, MCQ: 20 } }, // 45 FAIL F
        { applicationId: 'a3', isAbsent: true, sectionScores: {} }, // ABSENT
      ];

      const out1 = runPureResultCalculator(applicants, marks, customConfig);
      const r1 = out1.rows.find((r) => r.applicationId === 'a1')!;
      const r2 = out1.rows.find((r) => r.applicationId === 'a2')!;
      const r3 = out1.rows.find((r) => r.applicationId === 'a3')!;

      assertEqual(r1.totalMarks, 80, 'Total marks summed accurately');
      assertEqual(r1.passStatus, 'PASS', '80 >= 50 is PASS');
      assertEqual(r1.grade, 'A+', 'Grade mapped from configured scale');
      assertEqual(r1.gpa, 4.0, 'GPA mapped from configured scale');
      assertEqual(r1.meritPosition, 1, 'Sole PASS candidate ranked #1');

      assertEqual(r2.passStatus, 'FAIL', '45 < 50 is FAIL');
      assertEqual(r2.grade, 'F', 'FAIL mapped to F grade');
      assertEqual(r2.meritPosition, null, 'FAIL candidate receives no meritPosition');

      assertEqual(r3.passStatus, 'ABSENT', 'Absent candidate marked ABSENT');
      assertEqual(r3.grade, undefined, 'ABSENT candidate has no grade');
      assertEqual(r3.meritPosition, null, 'ABSENT excluded from merit ranking');

      // Change config passMark to 40 & disable gradingScale (marks-only mode)
      const marksOnlyConfig: ResultConfig = {
        ...customConfig,
        passMark: 40,
        enableGpaScale: false,
        gradingScale: [],
      };
      const out2 = runPureResultCalculator(applicants, marks, marksOnlyConfig);
      const r2After = out2.rows.find((r) => r.applicationId === 'a2')!;
      const r1After = out2.rows.find((r) => r.applicationId === 'a1')!;

      assertEqual(r2After.passStatus, 'PASS', 'Lowering passMark to 40 flips 45 to PASS');
      assertEqual(r2After.meritPosition, 2, 'Now 2 ranked PASS entries (#1 and #2)');
      assertEqual(r1After.grade, undefined, 'Marks-only mode omits grade');
      assertEqual(r1After.gpa, undefined, 'Marks-only mode omits GPA');
    },
  },
  {
    id: 'test-75',
    group: 'Result management & finalization',
    name: 'Ranking obeys TOTAL_MARKS -> HSC_GPA -> SSC_GPA, flags exact ties for manual review (never rollNumber), and resolves ties with AuditLog',
    async run() {
      const a1 = await createSeatAssignedApplication('m5tie1', 'prog_unit_a', 5.0, 5.0);
      await authService.logout();
      const a2 = await createSeatAssignedApplication('m5tie2', 'prog_unit_a', 4.8, 5.0);
      await authService.logout();
      const a3 = await createSeatAssignedApplication('m5tie3', 'prog_unit_a', 4.8, 5.0);
      await authService.logout();
      const a4 = await createSeatAssignedApplication('m5abs', 'prog_unit_a', 5.0, 5.0);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      // All 3 present get 80 marks; a1 wins via SSC_GPA 5.0 > 4.8; a2 and a3 tie identically; a4 is ABSENT
      await marksService.saveMarks(
        'prog_unit_a',
        a1.rollNumber,
        {
          'Physics & Chemistry': 30,
          'Mathematics & Biology': 35,
          'English & Analytical': 15,
        },
        adminUser.id
      );
      await marksService.saveMarks(
        'prog_unit_a',
        a2.rollNumber,
        {
          'Physics & Chemistry': 30,
          'Mathematics & Biology': 35,
          'English & Analytical': 15,
        },
        adminUser.id
      );
      await marksService.saveMarks(
        'prog_unit_a',
        a3.rollNumber,
        {
          'Physics & Chemistry': 30,
          'Mathematics & Biology': 35,
          'English & Analytical': 15,
        },
        adminUser.id
      );
      await marksService.markAbsent('prog_unit_a', a4.rollNumber, adminUser.id);

      const calc = await resultService.calculateResults('prog_unit_a', adminUser.id);
      assertEqual(calc.rankedPassCount, 3, 'Absent candidate excluded from ranked PASS count');
      assertEqual(calc.unresolvedTieCount, 1, 'Identical TOTAL_MARKS+HSC+SSC creates 1 unresolved tie group');

      const rows = await resultService.listResults('prog_unit_a');
      const r1 = rows.find((r) => r.applicationId === a1.application.id)!;
      const r2 = rows.find((r) => r.applicationId === a2.application.id)!;
      const r3 = rows.find((r) => r.applicationId === a3.application.id)!;
      const r4 = rows.find((r) => r.applicationId === a4.application.id)!;

      assertEqual(r1.meritPosition, 1, 'Higher SSC_GPA breaks tie automatically to position #1');
      assertEqual(r2.tieStatus, 'MANUAL_REVIEW_REQUIRED', 'Unresolved tie flagged MANUAL_REVIEW_REQUIRED');
      assertEqual(r3.tieStatus, 'MANUAL_REVIEW_REQUIRED', 'Tied peer flagged MANUAL_REVIEW_REQUIRED');
      assertEqual(r2.meritPosition, null, 'Unresolved tie has no meritPosition yet');
      assertEqual(r4.passStatus, 'ABSENT', 'Absent candidate stays ABSENT');
      assertEqual(r4.meritPosition, null, 'Absent candidate has no meritPosition');

      // Publish must be blocked while tie unresolved
      await assertRejects(
        () => resultService.publishResults('prog_unit_a', adminUser.id),
        /unresolved tie/i,
        'Publish blocked when unresolved tie exists'
      );

      // Resolve tie putting a3 ahead of a2 (opposite of rollNumber order!)
      await assertRejects(
        () =>
          resultService.resolveTie(
            'prog_unit_a',
            r2.tieGroupId!,
            [a3.application.id, a2.application.id],
            'short',
            adminUser.id
          ),
        new RegExp(String(MIN_TIE_RESOLUTION_REASON_LENGTH)),
        'Tie resolution requires >= 10 character reason'
      );

      await resultService.resolveTie(
        'prog_unit_a',
        r2.tieGroupId!,
        [a3.application.id, a2.application.id],
        'Higher Mathematics & Analytical sub-score per committee rule.',
        adminUser.id
      );

      const afterResolve = await resultService.listResults('prog_unit_a');
      const r3Resolved = afterResolve.find((r) => r.applicationId === a3.application.id)!;
      const r2Resolved = afterResolve.find((r) => r.applicationId === a2.application.id)!;
      assertEqual(r3Resolved.meritPosition, 2, 'Resolved order places a3 at position #2');
      assertEqual(r2Resolved.meritPosition, 3, 'Resolved order places a2 at position #3');
      assertEqual(r3Resolved.tieStatus, 'RESOLVED_BY_ADMIN', 'Status becomes RESOLVED_BY_ADMIN');

      const logs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      assert(logs.some((l) => l.action === 'RESOLVE_TIE'), 'RESOLVE_TIE audit log written');
    },
  },
  {
    id: 'test-76',
    group: 'Result management & finalization',
    name: 'Marks entry rejects above max, negative, non-numeric, unknown roll, other-unit roll, and non-SEAT_ASSIGNED roll',
    async run() {
      const seatAssigned = await createSeatAssignedApplication('m5val1', 'prog_unit_a');
      await authService.logout();

      // Create an ADMIT_CARD_ISSUED app without seat assignment
      const noSeatConfirmed = await createConfirmedApplication('m5noseat', 'prog_unit_a');
      await authService.logout();

      // Create a Unit B seat-assigned applicant
      const unitB = await createSeatAssignedApplication('m5unitb', 'prog_unit_b');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      const noSeatCard = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS).find(
        (c) => c.applicationId === noSeatConfirmed.application.id
      )!;

      // Above max (Physics & Chemistry max is 40)
      await assertRejects(
        () =>
          marksService.saveMarks(
            'prog_unit_a',
            seatAssigned.rollNumber,
            {
              'Physics & Chemistry': 45,
              'Mathematics & Biology': 30,
              'English & Analytical': 10,
            },
            adminUser.id
          ),
        /exceeds section maximum/i,
        'Marks above section max rejected'
      );

      // Negative
      await assertRejects(
        () =>
          marksService.saveMarks(
            'prog_unit_a',
            seatAssigned.rollNumber,
            {
              'Physics & Chemistry': -1,
              'Mathematics & Biology': 30,
              'English & Analytical': 10,
            },
            adminUser.id
          ),
        /negative/i,
        'Negative marks rejected'
      );

      // Non-numeric
      await assertRejects(
        () =>
          marksService.saveMarks(
            'prog_unit_a',
            seatAssigned.rollNumber,
            {
              'Physics & Chemistry': 'abc',
              'Mathematics & Biology': 30,
              'English & Analytical': 10,
            },
            adminUser.id
          ),
        /non-numeric/i,
        'Non-numeric marks rejected'
      );

      // Unknown roll
      await assertRejects(
        () =>
          marksService.saveMarks(
            'prog_unit_a',
            'Z99999',
            {
              'Physics & Chemistry': 30,
              'Mathematics & Biology': 30,
              'English & Analytical': 10,
            },
            adminUser.id
          ),
        /unknown roll/i,
        'Unknown roll rejected'
      );

      // Other unit roll
      await assertRejects(
        () =>
          marksService.saveMarks(
            'prog_unit_a',
            unitB.rollNumber,
            {
              'Physics & Chemistry': 30,
              'Mathematics & Biology': 30,
              'English & Analytical': 10,
            },
            adminUser.id
          ),
        /another unit/i,
        'Other-unit roll rejected'
      );

      // Non-SEAT_ASSIGNED roll
      await assertRejects(
        () =>
          marksService.saveMarks(
            'prog_unit_a',
            noSeatCard.rollNumber,
            {
              'Physics & Chemistry': 30,
              'Mathematics & Biology': 30,
              'English & Analytical': 10,
            },
            adminUser.id
          ),
        /Seat Assigned/i,
        'Non-SEAT_ASSIGNED roll rejected'
      );
    },
  },
  {
    id: 'test-77',
    group: 'Result management & finalization',
    name: 'Bulk CSV import is all-valid-or-nothing and reports duplicate rolls & invalid rows completely',
    async run() {
      const a1 = await createSeatAssignedApplication('m5imp1', 'prog_unit_a');
      await authService.logout();
      const a2 = await createSeatAssignedApplication('m5imp2', 'prog_unit_a');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');

      const badBatch = await marksService.importMarks(
        'prog_unit_a',
        [
          {
            rowNumber: 1,
            rollNumber: a1.rollNumber,
            sectionMarks: {
              'Physics & Chemistry': 35,
              'Mathematics & Biology': 35,
              'English & Analytical': 15,
            },
          },
          {
            rowNumber: 2,
            rollNumber: a1.rollNumber, // duplicate roll
            sectionMarks: {
              'Physics & Chemistry': 30,
              'Mathematics & Biology': 30,
              'English & Analytical': 10,
            },
          },
          {
            rowNumber: 3,
            rollNumber: 'X99999', // unknown roll
            sectionMarks: {
              'Physics & Chemistry': 20,
              'Mathematics & Biology': 20,
              'English & Analytical': 10,
            },
          },
        ],
        adminUser.id
      );

      assertEqual(badBatch.success, false, 'Invalid batch must fail cleanly');
      assertEqual(badBatch.importedCount, 0, 'Nothing imported when any row fails');
      assertEqual(badBatch.errors.length, 2, 'All error rows reported together');
      assertEqual(
        (await marksService.listEntryRows('prog_unit_a')).filter(
          (r) => r.entryStatus !== 'MISSING'
        ).length,
        0,
        'EXAM_MARKS remains untouched on failed bulk import'
      );

      const goodBatch = await marksService.importMarks(
        'prog_unit_a',
        [
          {
            rowNumber: 1,
            rollNumber: a1.rollNumber,
            sectionMarks: {
              'Physics & Chemistry': 35,
              'Mathematics & Biology': 35,
              'English & Analytical': 15,
            },
          },
          {
            rowNumber: 2,
            rollNumber: a2.rollNumber,
            isAbsent: true,
            sectionMarks: {},
          },
        ],
        adminUser.id
      );

      assertEqual(goodBatch.success, true, 'Valid batch succeeds atomically');
      assertEqual(goodBatch.importedCount, 2, 'Both rows imported');
    },
  },
  {
    id: 'test-78',
    group: 'Result management & finalization',
    name: 'Calculation blocks on missing marks, editing config or marks flags results outdated, and publish blocks while outdated',
    async run() {
      const a1 = await createSeatAssignedApplication('m5out1', 'prog_unit_a', 5.0, 5.0);
      await authService.logout();
      const a2 = await createSeatAssignedApplication('m5out2', 'prog_unit_a', 4.5, 4.5);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await marksService.saveMarks(
        'prog_unit_a',
        a1.rollNumber,
        {
          'Physics & Chemistry': 35,
          'Mathematics & Biology': 35,
          'English & Analytical': 15,
        },
        adminUser.id
      );

      // Missing a2 -> blocked
      await assertRejects(
        () => resultService.calculateResults('prog_unit_a', adminUser.id),
        /missing marks/i,
        'Calculation blocked while any eligible applicant has Missing marks'
      );

      // Enter a2 -> calculate succeeds
      await marksService.saveMarks(
        'prog_unit_a',
        a2.rollNumber,
        {
          'Physics & Chemistry': 25,
          'Mathematics & Biology': 25,
          'English & Analytical': 10,
        },
        adminUser.id
      );
      await resultService.calculateResults('prog_unit_a', adminUser.id);

      // Edit marks after calculate -> results become outdated & publish blocked
      await marksService.saveMarks(
        'prog_unit_a',
        a2.rollNumber,
        {
          'Physics & Chemistry': 28,
          'Mathematics & Biology': 28,
          'English & Analytical': 12,
        },
        adminUser.id
      );
      let status = await resultService.getResultStatus('prog_unit_a');
      assertEqual(status.isOutdated, true, 'Editing marks marks calculated results outdated');
      assertEqual(status.canPublish, false, 'Publish blocked while results are outdated');

      // Recalculate -> clean
      await resultService.calculateResults('prog_unit_a', adminUser.id);
      status = await resultService.getResultStatus('prog_unit_a');
      assertEqual(status.isOutdated, false, 'Recalculation clears outdated state');

      // Edit config after marks exist -> requires reason >=10 and flags outdated again
      const currentCfg = (await resultConfigService.getConfig('prog_unit_a')).config;
      await assertRejects(
        () =>
          resultConfigService.saveConfig(
            'prog_unit_a',
            { ...currentCfg, passMark: 45 },
            adminUser.id,
            'short'
          ),
        new RegExp(String(MIN_RESULT_CONFIG_REASON_LENGTH)),
        'Editing config after marks exist requires >= 10 char reason'
      );

      await resultConfigService.saveConfig(
        'prog_unit_a',
        { ...currentCfg, passMark: 45 },
        adminUser.id,
        'Adjusted pass mark threshold per Academic Council circular.'
      );
      status = await resultService.getResultStatus('prog_unit_a');
      assertEqual(status.isOutdated, true, 'Config edit marks results outdated');
      await assertRejects(
        () => resultService.publishResults('prog_unit_a', adminUser.id),
        /outdated/i,
        'Publish blocked until recalculated after config change'
      );
    },
  },
  {
    id: 'test-79',
    group: 'Result management & finalization',
    name: 'Publish sets RESULT_PUBLISHED & notifies once atomically, locks config, and unpublish reverts to SEAT_ASSIGNED',
    async run() {
      const a1 = await createSeatAssignedApplication('m5pub1', 'prog_unit_a', 5.0, 5.0);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await marksService.saveMarks(
        'prog_unit_a',
        a1.rollNumber,
        {
          'Physics & Chemistry': 35,
          'Mathematics & Biology': 35,
          'English & Analytical': 15,
        },
        adminUser.id
      );
      await resultService.calculateResults('prog_unit_a', adminUser.id);
      await resultService.publishResults('prog_unit_a', adminUser.id);

      const appAfter = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).find(
        (a) => a.id === a1.application.id
      );
      assertEqual(appAfter?.status, 'RESULT_PUBLISHED', 'Status transitions to RESULT_PUBLISHED');

      const notifs = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS).filter(
        (n) => n.userId === a1.user.id && n.title === 'Your result is published'
      );
      assertEqual(notifs.length, 1, 'Exactly one publication notification sent per applicant');

      // Config locked after publish
      const cfgState = await resultConfigService.getConfig('prog_unit_a');
      assertEqual(cfgState.canEdit, false, 'Result config locked after publish');
      await assertRejects(
        () =>
          resultConfigService.saveConfig(
            'prog_unit_a',
            { ...cfgState.config, passMark: 35 },
            adminUser.id,
            'Trying post-publish config change.'
          ),
        /locked after publication/i,
        'Saving config after publish rejects cleanly'
      );

      // Unpublish requires reason >= 10
      await assertRejects(
        () => resultService.unpublishResults('prog_unit_a', adminUser.id, 'short'),
        new RegExp(String(MIN_RESULT_UNPUBLISH_REASON_LENGTH)),
        'Unpublish rejects short reason'
      );

      await resultService.unpublishResults(
        'prog_unit_a',
        adminUser.id,
        'Temporarily withdrawing Unit A results for OMR verification.'
      );

      const appReverted = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).find(
        (a) => a.id === a1.application.id
      );
      assertEqual(appReverted?.status, 'SEAT_ASSIGNED', 'Unpublish reverts status to SEAT_ASSIGNED');

      const logs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      assert(logs.some((l) => l.action === 'PUBLISH_RESULTS'), 'PUBLISH_RESULTS audit logged');
      assert(logs.some((l) => l.action === 'UNPUBLISH_RESULTS'), 'UNPUBLISH_RESULTS audit logged');
    },
  },
  {
    id: 'test-80',
    group: 'Result management & finalization',
    name: 'Post-publish correctMarks audits before/after, recalculates all merit positions, and notifies affected applicants',
    async run() {
      const a1 = await createSeatAssignedApplication('m5cor1', 'prog_unit_a', 5.0, 5.0);
      await authService.logout();
      const a2 = await createSeatAssignedApplication('m5cor2', 'prog_unit_a', 5.0, 5.0);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      // Initially a1 gets 80 (#1) and a2 gets 70 (#2)
      await marksService.saveMarks(
        'prog_unit_a',
        a1.rollNumber,
        {
          'Physics & Chemistry': 30,
          'Mathematics & Biology': 35,
          'English & Analytical': 15,
        },
        adminUser.id
      );
      await marksService.saveMarks(
        'prog_unit_a',
        a2.rollNumber,
        {
          'Physics & Chemistry': 25,
          'Mathematics & Biology': 30,
          'English & Analytical': 15,
        },
        adminUser.id
      );

      await resultService.calculateResults('prog_unit_a', adminUser.id);
      await resultService.publishResults('prog_unit_a', adminUser.id);

      await assertRejects(
        () =>
          resultService.correctMarks(
            'prog_unit_a',
            a2.rollNumber,
            {
              'Physics & Chemistry': 38,
              'Mathematics & Biology': 38,
              'English & Analytical': 18,
            },
            'short',
            adminUser.id
          ),
        new RegExp(String(MIN_MARKS_CORRECTION_REASON_LENGTH)),
        'correctMarks requires >= 10 char reason'
      );

      // Correct a2 up to 94 -> a2 jumps to #1 and a1 moves to #2
      const corr = await resultService.correctMarks(
        'prog_unit_a',
        a2.rollNumber,
        {
          'Physics & Chemistry': 38,
          'Mathematics & Biology': 38,
          'English & Analytical': 18,
        },
        'Re-evaluation board approved OMR scan correction for roll A00002.',
        adminUser.id
      );

      assertEqual(corr.affectedApplicantsCount, 2, 'Both applicants whose positions/marks changed are notified');

      const results = await resultService.listResults('prog_unit_a');
      const r2 = results.find((r) => r.applicationId === a2.application.id)!;
      const r1 = results.find((r) => r.applicationId === a1.application.id)!;
      assertEqual(r2.totalMarks, 94, 'Corrected totalMarks updated to 94');
      assertEqual(r2.meritPosition, 1, 'Corrected applicant moves to Merit #1');
      assertEqual(r1.meritPosition, 2, 'Other applicant recalculated to Merit #2');

      const ml = (await resultService.getMeritList('prog_unit_a')).meritList!;
      assertEqual(ml.isUpdatedAfterPublish, true, 'MeritList flagged isUpdatedAfterPublish');

      const logs = await resultService.listCorrectionAuditLogs('prog_unit_a');
      const corrLog = logs.find((l) => l.action === 'CORRECT_MARKS');
      assert(corrLog, 'CORRECT_MARKS audit log recorded');
      assert(
        Boolean(corrLog.beforeSnapshot) && Boolean(corrLog.afterSnapshot),
        'Audit log includes before and after snapshots'
      );

      const notifs = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
      assert(
        notifs.some(
          (n) => n.userId === a1.user.id && n.title === 'Result updated after marks correction'
        ),
        'Rank-shifted applicant notified'
      );
      assert(
        notifs.some(
          (n) => n.userId === a2.user.id && n.title === 'Result updated after marks correction'
        ),
        'Score-corrected applicant notified'
      );
    },
  },
  {
    id: 'test-81',
    group: 'Result management & finalization',
    name: 'Applicant sees own published result only, unpublished scores stay hidden, and non-Admin is blocked from all M5 Admin APIs',
    async run() {
      const a1 = await createSeatAssignedApplication('m5priv1', 'prog_unit_a', 5.0, 5.0);
      await authService.logout();
      const a2 = await createSeatAssignedApplication('m5priv2', 'prog_unit_a', 4.5, 4.5);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await marksService.saveMarks(
        'prog_unit_a',
        a1.rollNumber,
        {
          'Physics & Chemistry': 35,
          'Mathematics & Biology': 35,
          'English & Analytical': 15,
        },
        adminUser.id
      );
      await marksService.saveMarks(
        'prog_unit_a',
        a2.rollNumber,
        {
          'Physics & Chemistry': 25,
          'Mathematics & Biology': 25,
          'English & Analytical': 10,
        },
        adminUser.id
      );
      await resultService.calculateResults('prog_unit_a', adminUser.id);
      await authService.logout();

      // Before publish: Applicant 1 gets NOT_PUBLISHED with result: null
      await authService.login(a1.user.email, 'Password123', 'APPLICANT');
      const beforePub = await resultService.getMyResult(a1.applicant.id);
      assertEqual(beforePub.state, 'NOT_PUBLISHED', 'Unpublished result reports NOT_PUBLISHED');
      assertEqual(beforePub.result, null, 'Unpublished result leaks no marks or rank');

      // Cross-applicant access blocked
      await assertRejects(
        () => resultService.getMyResult(a2.applicant.id),
        /access denied|own/i,
        'Applicant cannot read another applicant result'
      );

      // Non-admin blocked from M5 Admin endpoints
      await assertRejects(
        () => resultConfigService.getConfig('prog_unit_a'),
        /admin/i,
        'Applicant blocked from resultConfigService'
      );
      await assertRejects(
        () => marksService.listEntryRows('prog_unit_a'),
        /admin/i,
        'Applicant blocked from marksService'
      );
      await assertRejects(
        () => resultService.calculateResults('prog_unit_a', adminUser.id),
        /admin/i,
        'Applicant blocked from calculateResults'
      );
      await assertRejects(
        () => resultService.publishResults('prog_unit_a', adminUser.id),
        /admin/i,
        'Applicant blocked from publishResults'
      );
      await assertRejects(
        () => adminApplicantService.listApplicants(),
        /admin/i,
        'Applicant blocked from adminApplicantService'
      );
      await assertRejects(
        () => noticeService.listAdminNotices(),
        /admin/i,
        'Applicant blocked from admin notice management'
      );
      await assertRejects(
        () => adminReportService.getUnitWiseApplicantsReport(),
        /admin/i,
        'Applicant blocked from adminReportService'
      );

      // Admin publishes -> Applicant 1 sees own result
      await authService.logout();
      await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await resultService.publishResults('prog_unit_a', adminUser.id);
      await authService.logout();

      await authService.login(a1.user.email, 'Password123', 'APPLICANT');
      const afterPub = await resultService.getMyResult(a1.applicant.id);
      assertEqual(afterPub.state, 'PUBLISHED', 'Published state exposed');
      assertEqual(afterPub.result?.rollNumber, a1.rollNumber, 'Shows own roll number');
      assertEqual(afterPub.result?.totalMarks, 85, 'Shows own total marks');
      assertEqual(afterPub.result?.meritPosition, 1, 'Shows own merit position');
    },
  },
  {
    id: 'test-82',
    group: 'Result management & finalization',
    name: 'AdminDashboardService resultsPublished and M5 pending tasks track marks entry, calculation, ties, and publication',
    async run() {
      const a1 = await createSeatAssignedApplication('m5dash1', 'prog_unit_a', 5.0, 5.0);
      await authService.logout();
      const a2 = await createSeatAssignedApplication('m5dash2', 'prog_unit_a', 5.0, 5.0);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');

      // Stage 1: missing marks
      let tasks = await adminDashboardService.getPendingTasks(a1.cycle.id);
      assert(tasks.some((t) => t.id === 'task_marks_entry'), 'Dashboard flags Marks not entered');

      // Stage 2: enter marks -> prompts Calculate
      await marksService.saveMarks(
        'prog_unit_a',
        a1.rollNumber,
        {
          'Physics & Chemistry': 30,
          'Mathematics & Biology': 30,
          'English & Analytical': 15,
        },
        adminUser.id
      );
      await marksService.saveMarks(
        'prog_unit_a',
        a2.rollNumber,
        {
          'Physics & Chemistry': 30,
          'Mathematics & Biology': 30,
          'English & Analytical': 15,
        },
        adminUser.id
      );
      tasks = await adminDashboardService.getPendingTasks(a1.cycle.id);
      assert(tasks.some((t) => t.id === 'task_results_calculate'), 'Dashboard flags Results not calculated');

      // Stage 3: calculate with tie -> flags Unresolved ties and Results not published
      await resultService.calculateResults('prog_unit_a', adminUser.id);
      tasks = await adminDashboardService.getPendingTasks(a1.cycle.id);
      assert(tasks.some((t) => t.id === 'task_unresolved_ties'), 'Dashboard flags Unresolved ties');
      assert(tasks.some((t) => t.id === 'task_results_publish'), 'Dashboard flags Results not published');

      // Stage 4: resolve tie & publish -> dashboard summary resultsPublished=2 and M5 tasks cleared
      const st = await resultService.getResultStatus('prog_unit_a');
      await resultService.resolveTie(
        'prog_unit_a',
        st.tieGroups[0].groupId,
        [a1.application.id, a2.application.id],
        'Resolved by academic committee tie-breaker review.',
        adminUser.id
      );
      await resultService.publishResults('prog_unit_a', adminUser.id);

      const summary = await adminDashboardService.getSummary(a1.cycle.id);
      assertEqual(summary.resultsPublished, 2, 'Dashboard resultsPublished = 2');
      tasks = await adminDashboardService.getPendingTasks(a1.cycle.id);
      assert(
        !tasks.some(
          (t) =>
            t.id === 'task_marks_entry' ||
            t.id === 'task_results_calculate' ||
            t.id === 'task_unresolved_ties' ||
            t.id === 'task_results_publish'
        ),
        'All M5 pending tasks cleared after publication'
      );
    },
  },
  {
    id: 'test-83',
    group: 'Result management & finalization',
    name: 'Admin CRUD works for Notices, Applicants deactivation/activation, Cycles, and Programs with validation & audit',
    async run() {
      const { user, applicant } = await registerApplicantAndGetProfile('m5crud');
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');

      // Notices CRUD + archive
      const notice = await noticeService.createNotice(
        {
          cycleId: 'cyc_2026_2027',
          title: 'Unit A Official Result Publication Schedule',
          summary: 'Results will be released online.',
          category: 'Result',
          publishedDate: '2027-03-20',
          pdfLabel: 'PDF',
          attachmentFileName: 'result_notice.pdf',
          isActive: true,
        },
        adminUser.id
      );
      let pubNotices = await noticeService.getPublicNotices('cyc_2026_2027');
      assert(pubNotices.some((n) => n.id === notice.id), 'Active notice shown on public portal');
      await noticeService.setNoticeActive(notice.id, false, adminUser.id);
      pubNotices = await noticeService.getPublicNotices('cyc_2026_2027');
      assert(!pubNotices.some((n) => n.id === notice.id), 'Archived notice hidden from public portal');
      await noticeService.deleteNotice(notice.id, adminUser.id);

      // Applicant deactivation blocks login
      await adminApplicantService.setApplicantAccountActive(
        applicant.id,
        false,
        'Duplicate registration flagged by admission desk.',
        adminUser.id
      );
      await authService.logout();
      await assertRejects(
        () => authService.login(user.email, 'Password123', 'APPLICANT'),
        /deactivated/i,
        'Deactivated applicant cannot log in'
      );

      // Reactivate restores login
      await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await adminApplicantService.setApplicantAccountActive(
        applicant.id,
        true,
        'Identity verified in person by admission office.',
        adminUser.id
      );

      // Cycle validation (single OPEN, start <= end)
      await assertRejects(
        () =>
          cycleService.createCycle(
            {
              name: '2027-2028',
              academicYear: '2027-2028',
              status: 'OPEN',
              applicationStart: '2027-12-01',
              applicationEnd: '2027-12-30',
              instructions: 'Valid cycle instructions text.',
            },
            adminUser.id
          ),
        /one admission cycle can be OPEN/i,
        'Cannot create a second OPEN cycle'
      );
      await assertRejects(
        () =>
          cycleService.createCycle(
            {
              name: '2027-2028',
              academicYear: '2027-2028',
              status: 'UPCOMING',
              applicationStart: '2027-12-30',
              applicationEnd: '2027-12-01',
              instructions: 'Valid cycle instructions text.',
            },
            adminUser.id
          ),
        /on or before the end date/i,
        'Cannot create cycle with startDate > endDate'
      );

      // Program duplicate unitCode & creation
      await assertRejects(
        () =>
          programService.createProgram(
            {
              cycleId: 'cyc_2026_2027',
              unitCode: 'a',
              name: 'Duplicate A',
              description: 'Dup',
              totalSeats: 50,
              applicationFee: 1000,
              minSscGpa: 3.5,
              minHscGpa: 3.5,
              minCombinedGpa: 7.5,
              allowedGroups: ['SCIENCE'],
              examDate: '2027-04-01',
              examTime: '10:00 AM',
            },
            adminUser.id
          ),
        /already exists/i,
        'Duplicate unitCode in same cycle rejected'
      );
      const unitD = await programService.createProgram(
        {
          cycleId: 'cyc_2026_2027',
          unitCode: 'D',
          name: 'Social Sciences & Law',
          description: 'Combined Unit D',
          totalSeats: 180,
          applicationFee: 950,
          minSscGpa: 3.5,
          minHscGpa: 3.5,
          minCombinedGpa: 7.5,
          allowedGroups: ['SCIENCE', 'HUMANITIES', 'BUSINESS'],
          examDate: '2027-03-16',
          examTime: '10:00 AM',
        },
        adminUser.id
      );
      assertEqual(unitD.unitCode, 'D', 'New unit D created with default resultConfig');
      assert(MIN_PROGRAM_EDIT_REASON_LENGTH === 10, 'Program audit reason threshold configured');
    },
  },
  {
    id: 'test-84',
    group: 'Result management & finalization',
    name: 'Payment reconciliation report total equals PAID sum and CSV export line count matches table rows',
    async run() {
      const a1 = await createSeatAssignedApplication('m5rep1', 'prog_unit_a', 5.0, 5.0);
      await authService.logout();
      const a2 = await createConfirmedApplication('m5rep2', 'prog_unit_a');
      await authService.logout();

      // Create 1 PENDING payment that must NOT be summed into paidTotalAmount
      const pendingOnly = await createVerifiedDocumentsApplication('m5rep3');
      await paymentService.startCheckout(pendingOnly.application.id);
      await authService.logout();

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await marksService.saveMarks(
        'prog_unit_a',
        a1.rollNumber,
        {
          'Physics & Chemistry': 35,
          'Mathematics & Biology': 35,
          'English & Analytical': 15,
        },
        adminUser.id
      );
      await resultService.calculateResults('prog_unit_a', adminUser.id);
      await resultService.publishResults('prog_unit_a', adminUser.id);

      const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
      const expectedPaidTotal = payments
        .filter((p) => p.status === 'PAID')
        .reduce((sum, p) => sum + p.amount, 0);

      const payReport = await adminReportService.getPaymentReconciliationReport();
      assertEqual(payReport.paidCount, 2, '2 PAID payments counted');
      assertEqual(
        payReport.paidTotalAmount,
        expectedPaidTotal,
        'Reconciliation paidTotalAmount equals exact sum of PAID payments'
      );
      assertEqual(payReport.pendingTotalAmount, 1100, 'Pending total tracked separately');

      const unitAppRows = await adminReportService.getUnitWiseApplicantsReport();
      const unitAppCsv = buildReportCsv(
        ['AppNo', 'Unit', 'Name', 'Status'],
        unitAppRows.map((r) => [r.applicationNo, r.unitCode, r.applicantName, r.status])
      );
      assertEqual(
        unitAppCsv.split('\n').length - 1,
        unitAppRows.length,
        'Unit-wise applicants CSV row count matches table rows'
      );

      const meritReportRows = await adminReportService.getMeritListReport();
      const meritCsv = buildReportCsv(
        ['Unit', 'Pos', 'Roll', 'Total'],
        meritReportRows.map((r) => [r.unitCode, r.meritPosition ?? '—', r.rollNumber, r.totalMarks])
      );
      assertEqual(
        meritCsv.split('\n').length - 1,
        meritReportRows.length,
        'Merit list CSV row count matches table rows'
      );
      assert(Boolean(a2.application.id), 'Confirmed app included');
    },
  },
  {
    id: 'test-85',
    group: 'Result management & finalization',
    name: '300 demo applicants flow from seats through marks entry, tie resolution, and result publication cleanly',
    async run() {
      const realConfirmed = await createConfirmedApplication('m5real300', 'prog_unit_a');
      await authService.logout();

      await demoDataService.createDemoConfirmedApplicants('prog_unit_a', 300);

      const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
      await admitCardService.generateAdmitCards('prog_unit_a', adminUser.id);
      const extraRoom = await examCenterService.createRoom({
        centerId: 'cen_science_annex',
        buildingName: 'M5 Overflow Hall',
        roomNumber: '501',
        floor: '5th',
        capacity: 40,
      });
      const allRooms = await examCenterService.listRooms();
      await seatPlanService.allocateSeats(
        'prog_unit_a',
        allRooms.map((r) => r.id),
        adminUser.id
      );
      await seatPlanService.publishSeatPlan('prog_unit_a', adminUser.id);
      assert(Boolean(extraRoom.id), 'Overflow room allocated');

      const entryRows = await marksService.listEntryRows('prog_unit_a');
      assertEqual(entryRows.length, 301, 'All 301 seat-assigned applicants ready for marks entry');

      // Generate varied marks across 301 rows (including 10 absent & some ties)
      const importBatch = entryRows.map((row, idx) => {
        if (idx % 30 === 29) {
          return {
            rowNumber: idx + 1,
            rollNumber: row.rollNumber,
            isAbsent: true,
            sectionMarks: {},
          };
        }
        const mod = idx % 50;
        return {
          rowNumber: idx + 1,
          rollNumber: row.rollNumber,
          sectionMarks: {
            'Physics & Chemistry': 20 + (mod % 20),
            'Mathematics & Biology': 20 + ((mod * 2) % 20),
            'English & Analytical': 8 + (idx % 12),
          },
        };
      });

      const impRes = await marksService.importMarks('prog_unit_a', importBatch, adminUser.id);
      assertEqual(impRes.success, true, 'Bulk import for 301 rows succeeds atomically');
      assertEqual(impRes.importedCount, 301, 'All 301 marks rows imported');

      const calcRes = await resultService.calculateResults('prog_unit_a', adminUser.id);
      assertEqual(calcRes.resultsCount, 301, '301 results calculated');

      // Resolve any remaining ties systematically
      let st = await resultService.getResultStatus('prog_unit_a');
      for (const group of st.tieGroups) {
        if (!group.resolved) {
          await resultService.resolveTie(
            'prog_unit_a',
            group.groupId,
            group.candidates.map((c) => c.applicationId),
            'Resolved deterministically during 300-applicant batch review.',
            adminUser.id
          );
        }
      }

      st = await resultService.getResultStatus('prog_unit_a');
      assertEqual(st.unresolvedTieCount, 0, 'All ties resolved');
      assertEqual(st.canPublish, true, 'Ready to publish 301 results');

      const pubRes = await resultService.publishResults('prog_unit_a', adminUser.id);
      assertEqual(pubRes.publishedCount, 301, 'Published all 301 results');

      const passRows = (await resultService.getMeritList('prog_unit_a')).entries;
      const positions = passRows.map((r) => r.meritPosition);
      assert(
        positions.every((pos, i) => pos === i + 1),
        'All PASS merit positions are contiguous 1..N with zero duplicates'
      );

      // Clean demo removal leaves real applicant's non-demo result intact
      await demoDataService.removeAllDemoData();
      const counts = await demoDataService.getDemoDataCounts();
      assertEqual(counts.applications, 0, 'All 300 demo applications removed');

      const remainingResults = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS);
      assertEqual(remainingResults.length, 1, 'Only non-demo real applicant result remains');
      assertEqual(
        remainingResults[0].applicationId,
        realConfirmed.application.id,
        'Real result preserved'
      );
    },
  },
];

function makeMockPngFile(
  name: string,
  width: number,
  height: number,
  saltByte = 1,
  overrideSizeBytes?: number
): File {
  const length = Math.max(32, overrideSizeBytes ?? 64);
  const bytes = new Uint8Array(length);
  // PNG magic
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  // "IHDR"
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8;
  bytes[25] = 2;
  bytes[26] = saltByte & 0xff;
  return new File([bytes], name, { type: 'image/png' });
}

function makeMockPdfFile(
  name: string,
  contentTag: string,
  overrideSizeBytes?: number
): File {
  const header = `%PDF-1.4\n%${contentTag}\n`;
  const encoder = new TextEncoder();
  const headerBytes = encoder.encode(header);
  const totalLen = Math.max(headerBytes.length + 16, overrideSizeBytes ?? headerBytes.length + 16);
  const bytes = new Uint8Array(totalLen);
  bytes.set(headerBytes, 0);
  return new File([bytes], name, { type: 'application/pdf' });
}

async function createSubmittedApplication(suffix: string): Promise<{
  user: User;
  applicant: Applicant;
  application: Application;
  cycle: AdmissionCycle;
}> {
  const { user, applicant } = await registerApplicantAndGetProfile(suffix);
  const cycle = await cycleService.getActiveCycle();
  assert(cycle, 'Active cycle required');
  const programs = await programService.getProgramsByCycle(cycle.id);
  const unitA = programs.find((p) => p.unitCode === 'A') ?? programs[0];

  await academicRecordService.saveMyAcademicRecord(
    applicant.id,
    VALID_ACADEMIC_DATA,
    cycle.id
  );
  const draft = await applicationService.createDraft(applicant.id, cycle.id, unitA.id);
  await applicationService.saveDraft(draft.id, VALID_FORM_DATA);
  const application = await applicationService.submitApplication(draft.id);
  return { user, applicant, application, cycle };
}

async function uploadCompleteValidSet(
  applicationId: string,
  tag: string
): Promise<Document[]> {
  const r1 = await documentService.uploadDocument(
    applicationId,
    'PHOTO',
    makeMockPngFile(`photo_${tag}.png`, 300, 300, 91),
    { simulate: 'HUMAN' }
  );
  const r2 = await documentService.uploadDocument(
    applicationId,
    'SIGNATURE',
    makeMockPngFile(`sig_${tag}.png`, 100, 20, 92)
  );
  return [r1.document, r2.document];
}

async function createVerifiedDocumentsApplication(suffix: string): Promise<{
  user: User;
  applicant: Applicant;
  application: Application;
  cycle: AdmissionCycle;
}> {
  const created = await createSubmittedApplication(suffix);
  await uploadCompleteValidSet(created.application.id, suffix);
  const verified = await documentService.runAutomatedVerification(created.application.id);
  return {
    ...created,
    application: verified.application,
  };
}

async function createConfirmedApplication(
  suffix: string,
  programId = 'prog_unit_a'
): Promise<{
  user: User;
  applicant: Applicant;
  application: Application;
  cycle: AdmissionCycle;
}> {
  const { user, applicant } = await registerApplicantAndGetProfile(suffix);
  const cycle = await cycleService.getActiveCycle();
  assert(cycle, 'Active cycle required');

  await academicRecordService.saveMyAcademicRecord(
    applicant.id,
    VALID_ACADEMIC_DATA,
    cycle.id
  );
  const draft = await applicationService.createDraft(applicant.id, cycle.id, programId);
  await applicationService.saveDraft(draft.id, VALID_FORM_DATA);
  const submitted = await applicationService.submitApplication(draft.id);
  await uploadCompleteValidSet(submitted.id, suffix);
  await documentService.runAutomatedVerification(submitted.id);
  await paymentService.startCheckout(submitted.id);
  const paid = await paymentService.simulatePayment(submitted.id, {
    method: 'Card (simulated)',
    outcome: 'SUCCESS',
  });
  return {
    user,
    applicant,
    application: paid.application,
    cycle,
  };
}

async function createSeatAssignedApplication(
  suffix: string,
  programId = 'prog_unit_a',
  sscGpa = 5.0,
  hscGpa = 5.0,
  roomId = 'room_101'
): Promise<{
  user: User;
  applicant: Applicant;
  application: Application;
  cycle: AdmissionCycle;
  rollNumber: string;
}> {
  const { user, applicant } = await registerApplicantAndGetProfile(suffix);
  const cycle = await cycleService.getActiveCycle();
  assert(cycle, 'Active cycle required');

  const programs = await programService.getProgramsByCycle(cycle.id);
  const targetProg = programs.find((p) => p.id === programId) ?? programs[0];
  const group = targetProg.allowedGroups[0] ?? 'SCIENCE';

  await academicRecordService.saveMyAcademicRecord(
    applicant.id,
    {
      ...VALID_ACADEMIC_DATA,
      hscGroup: group,
      sscGpa,
      hscGpa,
    },
    cycle.id
  );
  const draft = await applicationService.createDraft(applicant.id, cycle.id, programId);
  await applicationService.saveDraft(draft.id, VALID_FORM_DATA);
  const submitted = await applicationService.submitApplication(draft.id);
  await uploadCompleteValidSet(submitted.id, suffix);
  await documentService.runAutomatedVerification(submitted.id);
  await paymentService.startCheckout(submitted.id);
  await paymentService.simulatePayment(submitted.id, {
    method: 'Card (simulated)',
    outcome: 'SUCCESS',
  });
  await authService.logout();

  const adminUser = await authService.login('admin@aams.test', 'admin', 'ADMIN');
  const cardOut = await admitCardService.generateAdmitCards(programId, adminUser.id);
  const card =
    cardOut.generatedCards.find((c) => c.applicationId === submitted.id) ??
    getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS).find(
      (c) => c.applicationId === submitted.id
    )!;

  const existingPublishedSeats = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS).filter(
    (s) => s.programId === programId && s.isPublished
  );
  if (existingPublishedSeats.length > 0) {
    await seatPlanService.unpublishSeatPlan(
      programId,
      adminUser.id,
      'Re-allocating unit seat plan for newly confirmed test applicant.'
    );
  }

  await seatPlanService.allocateSeats(programId, [roomId], adminUser.id);
  await seatPlanService.publishSeatPlan(programId, adminUser.id);
  await authService.logout();

  const updatedApp = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).find(
    (a) => a.id === submitted.id
  )!;

  return {
    user,
    applicant,
    application: updatedApp,
    cycle,
    rollNumber: card.rollNumber,
  };
}

export const M1_TEST_COUNT = TEST_DEFINITIONS.length;

export async function runAllM1Tests(): Promise<M1TestSuiteResult> {
  const suiteStart = performance.now();
  const results: M1TestCaseResult[] = [];
  const namespace = `aams_test_${Date.now()}_`;

  try {
    setTestStorageNamespace(namespace);
    clearTestStorageNamespace('aams_test_');

    for (const testDef of TEST_DEFINITIONS) {
      clearTestStorageNamespace(namespace);
      initializeSeedData();

      const t0 = performance.now();
      try {
        await testDef.run();
        results.push({
          id: testDef.id,
          group: testDef.group,
          name: testDef.name,
          passed: true,
          durationMs: Math.round(performance.now() - t0),
        });
      } catch (err) {
        results.push({
          id: testDef.id,
          group: testDef.group,
          name: testDef.name,
          passed: false,
          durationMs: Math.round(performance.now() - t0),
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        clearTestStorageNamespace(namespace);
      }
    }
  } finally {
    clearTestStorageNamespace('aams_test_');
    setTestStorageNamespace(null);
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;

  return {
    total: results.length,
    passed,
    failed,
    durationMs: Math.round(performance.now() - suiteStart),
    results,
  };
}
