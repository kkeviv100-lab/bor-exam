# Security Specification — ExamDesk Firestore Rules

## 1. Data Invariants
1. Every document in `/exams/{examId}` must have a valid alphanumeric ID, a verified `ownerId == request.auth.uid`, strict server timestamps (`createdAt == request.time`, `updatedAt == request.time`), and a bounded `questions` list (`1 <= size <= 300`).
2. Direct-URL exam takers can `get` a single published exam (`/exams/{examId}` where `isPublished == true`) without listing the `exams` collection. Unpublished exams are visible only to their owner or an admin.
3. Every submission in `/exams/{examId}/submissions/{submissionId}` must reference an existing, currently published parent exam, must match the parent exam's `ownerId` in `examOwnerId`, and must use `submittedAt == request.time`.
4. Submissions are strictly immutable (`allow update: if false;`) and readable only by the parent exam's owner or an admin.
5. No client can write to `/admins/{uid}` or self-assign admin privileges.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Exam Creation**: Creating `/exams/ex_1` without `request.auth` -> `PERMISSION_DENIED`.
2. **Owner Spoofing on Exam Create**: Authenticated user creates `/exams/ex_2` with `ownerId: "other_uid"` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection on Exam Create**: Creating `/exams/ex_3` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
4. **Oversized ID Poisoning**: Creating `/exams/aaaa...` (>128 chars or invalid chars) -> `PERMISSION_DENIED`.
5. **Blanket Exam Listing by Unauthenticated User**: Running `list` on `/exams` without auth -> `PERMISSION_DENIED`.
6. **Cross-Owner Exam Listing**: User B querying `/exams` where `ownerId == UserA` -> `PERMISSION_DENIED`.
7. **Unpublished Exam Read by Student**: Unauthenticated `get` on `/exams/draft_1` where `isPublished == false` -> `PERMISSION_DENIED`.
8. **Submission to Unpublished Exam**: Creating `/exams/draft_1/submissions/sub_1` when parent exam has `isPublished == false` -> `PERMISSION_DENIED`.
9. **Orphaned Submission**: Creating `/exams/nonexistent/submissions/sub_2` -> `PERMISSION_DENIED`.
10. **Submission Tampering (Update)**: Attempting to `update` an existing submission's `score` -> `PERMISSION_DENIED`.
11. **ExamOwnerId Spoofing on Submission**: Submitting with `examOwnerId` different from parent exam's `ownerId` -> `PERMISSION_DENIED`.
12. **Client Timestamp Forgery**: Creating an exam or submission with a backdated timestamp instead of `request.time` -> `PERMISSION_DENIED`.
