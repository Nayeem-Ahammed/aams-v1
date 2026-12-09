import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(process.cwd());
const BLUEPRINT_PATH = path.join(ROOT_DIR, 'firebase-blueprint.json');
const RULES_PATH = path.join(ROOT_DIR, 'firestore.rules');

interface BlueprintEntity {
  properties: Record<
    string,
    {
      type: string;
      maxLength?: number;
      minLength?: number;
      pattern?: string;
      enum?: string[];
    }
  >;
  required?: string[];
}

interface BlueprintJson {
  entities: Record<string, BlueprintEntity>;
  firestore: Record<string, { schema: { $ref: string }; description: string }>;
}

describe('Firebase Blueprint & Hardened Security Rules Audit', () => {
  const blueprint = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf8')) as BlueprintJson;
  const rulesText = fs.readFileSync(RULES_PATH, 'utf8');

  it('keeps default-deny catch-all safety net and strict rules_version 2', () => {
    expect(rulesText).toContain("rules_version = '2';");
    expect(rulesText).toMatch(/match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  });

  it('enforces all Eight Pillars primitives, verified email, bootstrapped admin, and temporal integrity', () => {
    expect(rulesText).toContain('request.auth.token.email_verified == true');
    expect(rulesText).toContain('nayeem.ahammed01@gmail.com');
    expect(rulesText).toContain('function isValidId(id)');
    expect(rulesText).toContain("id.matches('^[a-zA-Z0-9_\\\\-]+$')");
    expect(rulesText).toContain('incoming().createdAt == request.time');
    expect(rulesText).toContain('incoming().updatedAt == request.time');
    expect(rulesText).toContain('incoming().createdAt == existing().createdAt');
  });

  it('covers every Firestore collection defined in firebase-blueprint.json including students, applications, courses, payments', () => {
    const expectedMatches = [
      '/users/{userId}',
      '/admins/{userId}',
      '/students/{studentId}',
      '/courses/{courseId}',
      '/applications/{applicationId}',
      '/payments/{paymentId}',
      '/cycles/{cycleId}',
      '/notices/{noticeId}',
      '/documents/{docId}',
      '/admitCards/{admitCardId}',
      '/examCenters/{centerId}',
      '/examRooms/{roomId}',
      '/seatPlans/{seatPlanId}',
      '/examMarks/{marksId}',
      '/results/{resultId}',
      '/meritLists/{meritListId}',
      '/notifications/{notificationId}',
      '/boardRecords/{recordId}',
      '/auditLogs/{logId}',
      '/appMeta/{docId}',
    ];

    for (const colPath of expectedMatches) {
      expect(blueprint.firestore[colPath]).toBeDefined();
    }

    for (const block of [
      'match /users/{userId}',
      'match /admins/{userId}',
      'match /students/{studentId}',
      'match /courses/{courseId}',
      'match /applications/{applicationId}',
      'match /payments/{paymentId}',
      'match /cycles/{cycleId}',
      'match /notices/{noticeId}',
      'match /documents/{docId}',
      'match /admitCards/{admitCardId}',
      'match /examCenters/{centerId}',
      'match /examRooms/{roomId}',
      'match /seatPlans/{seatPlanId}',
      'match /examMarks/{marksId}',
      'match /results/{resultId}',
      'match /meritLists/{meritListId}',
      'match /notifications/{notificationId}',
      'match /boardRecords/{recordId}',
      'match /auditLogs/{logId}',
      'match /appMeta/{docId}',
    ]) {
      expect(rulesText).toContain(block);
    }
  });

  it('blocks every Dirty Dozen adversarial payload pattern via explicit rule guards and blueprint constraints', () => {
    // 1. Identity Spoofing & Owner Check
    expect(rulesText).toContain('function isOwner(userId)');
    expect(rulesText).toContain('incoming().uid == request.auth.uid');

    // 2. Privilege Escalation (role locked to student for non-admins)
    expect(rulesText).toContain("incoming().role == 'student'");
    expect(rulesText).toContain('incoming().role == existing().role');

    // 3. Admin Directory Tampering
    expect(rulesText).toMatch(/match \/admins\/\{userId\}[\s\S]*?allow create: if isAdmin\(\)/);

    // 4. Email Spoofing requires email_verified == true
    expect(rulesText).toContain("request.auth.token.email == 'nayeem.ahammed01@gmail.com' && request.auth.token.email_verified == true");

    // 5. Shadow Update (strict hasAll + hasOnly + affectedKeys().hasOnly)
    expect(rulesText).toContain('data.keys().hasAll(');
    expect(rulesText).toContain('data.keys().hasOnly(');
    expect(rulesText).toContain('incoming().diff(existing()).affectedKeys().hasOnly(');

    // 6. PII Blanket Read prevented
    expect(rulesText).not.toMatch(/allow\s+(read|get)\s*:\s*if\s+isSignedIn\(\)\s*;/);

    // 7. Secure List Queries (no blanket list without uid/published guard)
    expect(rulesText).toContain('allow list: if isAdmin() || (isSignedIn() && existing().uid == request.auth.uid)');

    // 8. ID Poisoning & String Size Limits match blueprint maxLength
    expect(rulesText).toContain(`data.fullName.size() <= ${blueprint.entities.StudentRecord.properties.fullName.maxLength}`);
    expect(rulesText).toContain(`optString(data, 'presentAddress', ${blueprint.entities.StudentRecord.properties.presentAddress.maxLength})`);
    expect(rulesText).toContain(`optString(fs, 'fatherName', 120)`);

    // 9 & 10. State Shortcutting & Terminal State Locking
    expect(rulesText).toContain('function isTerminalApplicationStatus(status)');
    expect(rulesText).toContain("incoming().status in ['DRAFT', 'SUBMITTED']");
    expect(rulesText).toContain('!isTerminalApplicationStatus(existing().status)');

    // 11. Orphan Application / Payment / Document Creation prevented by existsAfter + getAfter
    expect(rulesText).toContain('existsAfter(/databases/$(database)/documents/students/$(incoming().studentId))');
    expect(rulesText).toContain('existsAfter(/databases/$(database)/documents/applications/$(incoming().applicationId))');

    // 12. Value Poisoning & Immutable Fields
    expect(rulesText).toContain('incoming().studentId == existing().studentId');
    expect(rulesText).toContain('incoming().applicationId == existing().applicationId');
  });
});
