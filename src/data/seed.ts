import type {
  AdmissionCycle,
  Applicant,
  ExamCenter,
  ExamRoom,
  Notice,
  Program,
  User,
} from './types';
import { makeDefaultResultConfig } from './resultRules';

// DEV-ONLY: Seeded Admin and Applicant demo credentials for Phase 1 localStorage prototype; removed in Phase 2.
export const DEV_DEMO_CREDENTIALS = [
  {
    roleLabel: 'Applicant',
    email: 'applicant@student.edu',
    password: 'student123',
  },
  {
    roleLabel: 'Admin',
    email: 'admin@portal.edu',
    password: 'admin123',
  },
] as const;

// DEV-ONLY: Client-side SHA-256 salted hashes matching DEV_DEMO_CREDENTIALS; replaced by server bcrypt in Phase 2.
export const SEED_USERS: User[] = [
  {
    id: 'usr_admin_1',
    email: 'admin@portal.edu',
    passwordHash:
      'sha256:aams_salt_admin_2026:a1655dfaeabc76899d4599e8ba0f6e7650b8fd332dfb31efb670c2261e9f81c9',
    role: 'ADMIN',
    fullName: 'Admission Portal Administrator',
    phone: '+880-1700-000001',
    isActive: true,
    createdAt: '2026-12-01T09:00:00.000Z',
  },
  // DEV-ONLY: Seeded demo Applicant account added in F3.
  {
    id: 'usr_applicant_1',
    email: 'applicant@student.edu',
    passwordHash:
      'sha256:aams_salt_applicant_2026:1cff663d577b59bfda2668aac02881cd35d4e66a270ef1417d5b3dd28f2a85ea',
    role: 'APPLICANT',
    fullName: 'Nusrat Jahan',
    phone: '+880-1711-223344',
    isActive: true,
    createdAt: '2026-12-02T10:00:00.000Z',
  },
];

// DEV-ONLY: Seeded Applicant profile corresponding to usr_applicant_1.
export const SEED_APPLICANTS: Applicant[] = [
  {
    id: 'app_prof_1',
    userId: 'usr_applicant_1',
    dateOfBirth: '2007-05-14',
    gender: 'Female',
    guardianName: 'Md. Abdul Karim',
    address: 'Kandirpar, Cumilla-3500',
    quota: 'General',
  },
];

export const SEED_CYCLES: AdmissionCycle[] = [
  {
    id: 'cyc_2026_2027',
    name: '2026-2027',
    academicYear: '2026-2027',
    status: 'OPEN',
    applicationStart: '2026-12-01',
    applicationEnd: '2027-02-15',
    instructions:
      'Eligible HSC/Equivalent graduates may register online, verify unit eligibility, and submit one application for one selected unit within the 2026-2027 admission cycle.',
  },
];

export const SEED_PROGRAMS: Program[] = [
  {
    id: 'prog_unit_a',
    cycleId: 'cyc_2026_2027',
    unitCode: 'A',
    name: 'Unit A — Science',
    description:
      'Faculty of Science and Engineering undergraduate degree programs including CSE, ICT, Mathematics, Physics, Chemistry, Statistics, and Pharmacy.',
    totalSeats: 350,
    applicationFee: 1100,
    minSscGpa: 3.5,
    minHscGpa: 3.5,
    minCombinedGpa: 8.0,
    allowedGroups: ['SCIENCE'],
    examDate: '2027-03-12',
    examTime: '10:00 AM',
    resultConfig: makeDefaultResultConfig('A'),
  },
  {
    id: 'prog_unit_b',
    cycleId: 'cyc_2026_2027',
    unitCode: 'B',
    name: 'Unit B — Arts and Humanities',
    description:
      'Faculty of Arts, Humanities, and Social Sciences undergraduate programs including English, Bangla, Economics, Law, Public Administration, and Mass Communication.',
    totalSeats: 420,
    applicationFee: 950,
    minSscGpa: 3.0,
    minHscGpa: 3.0,
    minCombinedGpa: 7.0,
    allowedGroups: ['SCIENCE', 'HUMANITIES', 'BUSINESS'],
    examDate: '2027-03-13',
    examTime: '10:00 AM',
    resultConfig: makeDefaultResultConfig('B'),
  },
  {
    id: 'prog_unit_c',
    cycleId: 'cyc_2026_2027',
    unitCode: 'C',
    name: 'Unit C — Business Studies',
    description:
      'Faculty of Business Studies undergraduate programs including Management Studies, Accounting and Information Systems, Marketing, and Finance and Banking.',
    totalSeats: 280,
    applicationFee: 950,
    minSscGpa: 3.25,
    minHscGpa: 3.25,
    minCombinedGpa: 7.5,
    allowedGroups: ['BUSINESS', 'SCIENCE', 'HUMANITIES'],
    examDate: '2027-03-14',
    examTime: '10:00 AM',
    resultConfig: makeDefaultResultConfig('C'),
  },
];

export const SEED_NOTICES: Notice[] = [
  {
    id: 'not_1',
    cycleId: 'cyc_2026_2027',
    title: 'Undergraduate Admission Circular 2026-2027 (Units A, B, and C)',
    summary: 'Full eligibility criteria, unit schedule, and fee details for the 2026-2027 undergraduate admission session.',
    category: 'Circular',
    publishedDate: '2026-12-06',
    pdfLabel: 'PDF',
    attachmentFileName: 'admission_circular_2026_2027.pdf',
    isActive: true,
  },
  {
    id: 'not_2',
    cycleId: 'cyc_2026_2027',
    title: 'Online Application Guidelines & Eligibility Criteria 2026-2027',
    summary: 'Step-by-step instructions on registration, academic verification, and single-unit submission.',
    category: 'Guidelines',
    publishedDate: '2026-12-05',
    pdfLabel: 'PDF',
    attachmentFileName: 'application_guidelines_2026_2027.pdf',
    isActive: true,
  },
  {
    id: 'not_3',
    cycleId: 'cyc_2026_2027',
    title: 'Photograph & Academic Transcript Upload Instructions',
    summary: 'Required dimensions, size caps, and accepted formats for passport photographs and SSC/HSC transcripts.',
    category: 'Documents',
    publishedDate: '2026-12-04',
    pdfLabel: 'PDF',
    attachmentFileName: 'document_upload_instructions.pdf',
    isActive: true,
  },
  {
    id: 'not_4',
    cycleId: 'cyc_2026_2027',
    title: 'Tentative Admission Test Schedule — March 2027',
    summary: 'Unit A, Unit B, and Unit C admission examination dates and reporting times.',
    category: 'Schedule',
    publishedDate: '2026-12-02',
    pdfLabel: 'PDF',
    attachmentFileName: 'exam_schedule_march_2027.pdf',
    isActive: true,
  },
];

export const SEED_EXAM_CENTERS: ExamCenter[] = [
  {
    id: 'cen_main_campus',
    code: 'CEN-01',
    name: 'Main Academic Campus',
    address: 'Kotbari Road, Academic Sector A, University Campus',
    isActive: true,
  },
  {
    id: 'cen_science_annex',
    code: 'CEN-02',
    name: 'Science & Engineering Annex',
    address: 'North Campus Avenue, Block B, University Campus',
    isActive: true,
  },
];

export const SEED_EXAM_ROOMS: ExamRoom[] = [
  {
    id: 'room_101',
    centerId: 'cen_main_campus',
    buildingName: 'Academic Building 1',
    roomNumber: '101',
    floor: '1st Floor',
    capacity: 40,
    isActive: true,
  },
  {
    id: 'room_102',
    centerId: 'cen_main_campus',
    buildingName: 'Academic Building 1',
    roomNumber: '102',
    floor: '1st Floor',
    capacity: 50,
    isActive: true,
  },
  {
    id: 'room_201',
    centerId: 'cen_main_campus',
    buildingName: 'Arts & Humanities Building',
    roomNumber: '201',
    floor: '2nd Floor',
    capacity: 35,
    isActive: true,
  },
  {
    id: 'room_204',
    centerId: 'cen_main_campus',
    buildingName: 'Arts & Humanities Building',
    roomNumber: '204',
    floor: '2nd Floor',
    capacity: 30,
    isActive: true,
  },
  {
    id: 'room_301',
    centerId: 'cen_science_annex',
    buildingName: 'Science Complex',
    roomNumber: '301',
    floor: '3rd Floor',
    capacity: 60,
    isActive: true,
  },
  {
    id: 'room_302',
    centerId: 'cen_science_annex',
    buildingName: 'Science Complex',
    roomNumber: '302',
    floor: '3rd Floor',
    capacity: 45,
    isActive: true,
  },
  {
    id: 'room_105',
    centerId: 'cen_science_annex',
    buildingName: 'Engineering Faculty',
    roomNumber: '105',
    floor: '1st Floor',
    capacity: 25,
    isActive: true,
  },
];
