# Security Specification — Office Tax & Business Records Workspace

## 1. Data Invariants
1. **Strict Zero-Trust Default**: All unspecified paths under `/databases/{database}/documents` are denied (`allow read, write: if false;`).
2. **Verified Email Gate**: Every operation requires an authenticated Firebase user with `request.auth.token.email_verified == true`.
3. **Office Allowlist Gate**: Only the bootstrapped owner (`thongbao.khaithue@gmail.com`) or users with an active document in `/allowedMembers/{emailKey}` can access `/jobs`, `/suspensions`, or `/auditLogs`.
4. **PII Isolation on Members**: Only admins can list, create, update, or delete `/allowedMembers`. Non-admin authenticated users may only `get` their own document ID (`memberId == emailKey(request.auth.token.email)`) to check their access status.
5. **Immutable Audit Trail**: Documents in `/auditLogs` are strictly append-only (`allow update, delete: if false;`) and must stamp `actorUid == request.auth.uid`, `actorEmail == request.auth.token.email`, and `createdAt == request.time`.
6. **Immutability & Server Timestamps**: `createdByUid` and `createdAt` cannot be modified after creation; `updatedAt` must always equal `request.time`.
7. **Strict Schema & Size Bounds**: Every write validates exact allowed keys (`hasAll` + `hasOnly` on create; `affectedKeys().hasOnly(...)` on update), valid document IDs (`^[a-zA-Z0-9_\-]+$`), string length limits, and non-negative numeric fees.

## 2. The "Dirty Dozen" Attack Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated List Scrape**: Unauthenticated `list` on `/jobs`, `/suspensions`, `/auditLogs`, or `/allowedMembers`.
2. **Outsider Gmail Read**: Authenticated verified Gmail NOT in `/allowedMembers` attempting `list` or `get` on `/jobs`.
3. **Unverified Email Spoof**: User with `email: "thongbao.khaithue@gmail.com"` but `email_verified: false` attempting `get` on `/jobs`.
4. **Self-Assigned Admin Escalation**: Staff member attempting `create` or `update` on `/allowedMembers/{self}` with `{ role: "admin" }`.
5. **Member PII Enumeration**: Non-admin user attempting `list` on `/allowedMembers` or `get` on another colleague's `/allowedMembers/{otherEmailKey}`.
6. **Audit Log Deletion / Tampering**: Admin or staff attempting `delete` or `update` on `/auditLogs/{logId}`.
7. **Audit Log Actor Spoofing**: Office member attempting `create` on `/auditLogs/{logId}` with `actorUid: "another_uid"` or fake `actorEmail`.
8. **Shadow Ghost Field Injection**: Office member creating `/jobs/{id}` with extra field `{ isApproved: true }` not in schema.
9. **ID Poisoning**: Office member writing `/jobs/../../../etc/passwd` or 200-char document ID.
10. **Denial-of-Wallet Oversized String**: Office member creating `/jobs/{id}` with 50KB `noi_dung` string exceeding `maxLength: 2000`.
11. **Timestamp Forgery**: Office member creating `/jobs/{id}` with backdated `createdAt` not equal to `request.time`.
12. **Immutable Field Mutation**: Office member updating `/jobs/{id}` while modifying `createdByUid` or `createdAt`.
