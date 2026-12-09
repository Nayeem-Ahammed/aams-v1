# Security Specification — AAMS Firestore Security Rules

## 1. Data Invariants
1. **Role Integrity (`"admin"` vs `"student"`)**: Authenticated users default to `"student"` (`users/{userId}` and `students/{studentId}`). Only a verified bootstrapped admin (`nayeem.ahammed01@gmail.com` with `email_verified == true`) satisfies `isAdmin()`. Students can never assign `role: 'admin'`.
2. **Student Data Isolation**: `/students/{studentId}`, `/applications/{applicationId}`, `/payments/{paymentId}`, `/documents/{docId}`, `/admitCards/{admitCardId}`, `/seatPlans/{seatPlanId}`, `/results/{resultId}`, and `/notifications/{notificationId}` are strictly scoped via `uid == request.auth.uid` on both single-document `get` and collection `list` queries. Blanket `allow list: if isSignedIn();` is never permitted.
3. **Referential Integrity & Master Gate (`existsAfter` / `getAfter`)**:
   - Creating an application in `/applications/{applicationId}` requires that `/students/{studentId}` and `/courses/{courseId}` exist (after batch commit) and that a non-admin applicant owns the linked student record (`uid == request.auth.uid`).
   - Creating a payment in `/payments/{paymentId}` or document in `/documents/{docId}` requires that `/applications/{applicationId}` exists (after batch commit) and belongs to `request.auth.uid` for non-admins.
4. **State Machine & Terminal Locking**:
   - On creation of `/applications/{applicationId}`, students may only set `status in ['DRAFT', 'SUBMITTED']`.
   - Students may never set admin-controlled statuses (`DOCUMENTS_REJECTED`, `ADMIT_CARD_ISSUED`, `SEAT_ASSIGNED`, `RESULT_PUBLISHED`) and cannot modify an application once it reaches terminal status (`CONFIRMED`, `ADMIT_CARD_ISSUED`, `SEAT_ASSIGNED`, `RESULT_PUBLISHED`).
   - Paid payments (`status == 'PAID'`) cannot be mutated or rolled back by students.
5. **Public Catalog & Admin Control**: `/courses/{courseId}`, `/cycles/{cycleId}`, `/examCenters/{centerId}`, `/examRooms/{roomId}`, and published `/notices/{noticeId}` & `/meritLists/{meritListId}` are readable without PII; all writes are strictly `isAdmin()`.
6. **Temporal Integrity & Size Bounds**: Every ID enforces `^[a-zA-Z0-9_-]+$` (`<= 128`), every string enforces `.size()` limits synchronized with `firebase-blueprint.json`, and `createdAt` / `updatedAt` require `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Category | Collection | Malicious Payload / Request | Expected Result |
|---|---|---|---|---|
| 1 | **Identity Spoofing** | `/students/stu_victim` | Auth as `attacker_uid`, write `{ id: "stu_victim", uid: "victim_uid", role: "student", ... }` | `PERMISSION_DENIED` (`incoming().uid == request.auth.uid`) |
| 2 | **Privilege Escalation (Role)** | `/users/attacker_uid` | Auth as `attacker_uid`, write `{ id: "attacker_uid", uid: "attacker_uid", role: "admin", ... }` | `PERMISSION_DENIED` (`role == 'student'` enforced for non-admins) |
| 3 | **Admin Directory Tampering** | `/admins/attacker_uid` | Auth as student `attacker_uid`, create `{ userId: "attacker_uid", grantedBy: "attacker_uid", ... }` | `PERMISSION_DENIED` (`isAdmin()` required) |
| 4 | **Email Spoofing (Unverified)** | `/courses/prog_unit_a` | Auth with `email: "nayeem.ahammed01@gmail.com"` and `email_verified: false` | `PERMISSION_DENIED` (`email_verified == true` enforced) |
| 5 | **Shadow Update (Ghost Field)** | `/students/stu_1` | Student updates profile adding `academicVerified: true` or `isHack: true` | `PERMISSION_DENIED` (`hasOnly(...)` + `affectedKeys().hasOnly(...)`) |
| 6 | **PII Blanket Read (`get`)** | `/students/stu_victim` | Auth as non-admin `attacker_uid`, `get` on `/students/stu_victim` | `PERMISSION_DENIED` (`isAdmin() || existing().uid == request.auth.uid`) |
| 7 | **Query Trust Bypass (`list`)** | `/applications`, `/payments`, `/students` | Auth as `attacker_uid`, unfiltered `list` without `uid == request.auth.uid` | `PERMISSION_DENIED` (`allow list: if isAdmin() || (isSignedIn() && existing().uid == request.auth.uid)`) |
| 8 | **ID / Resource Poisoning** | `/applications/<1.5KB junk>` | Create document with invalid/long ID or `allowedGroups` > 5 items or oversized strings | `PERMISSION_DENIED` (`isValidId` + `.size()` checks) |
| 9 | **State Shortcutting** | `/applications/app_1` | Student creates application with `status: "CONFIRMED"` or `"RESULT_PUBLISHED"` | `PERMISSION_DENIED` (`incoming().status in ['DRAFT', 'SUBMITTED']` on create) |
| 10 | **Terminal State Mutation** | `/applications/app_1` | Existing doc has `status: "CONFIRMED"`; student tries to change `status` or `formSnapshot` | `PERMISSION_DENIED` (`!isTerminalApplicationStatus(existing().status)`) |
| 11 | **Orphan Payment / Document** | `/payments/pay_1`, `/documents/doc_1` | Create payment or document referencing missing `/applications/missing_app` | `PERMISSION_DENIED` (`existsAfter(/databases/$(database)/documents/applications/$(incoming().applicationId))`) |
| 12 | **Value Poisoning & Spoofed Timestamp** | `/payments/pay_1` | Client sends `createdAt: "2020-01-01T00:00:00Z"` or `amount: "free"` | `PERMISSION_DENIED` (`createdAt == request.time`, `amount is int || amount is float`) |
