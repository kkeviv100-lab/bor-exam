import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  ExamDoc,
  ExamDraft,
  ExamSessionDoc,
  ExamSessionSavePayload,
  LIMITS,
  MCQQuestion,
  PublicExamSummary,
  SpreadsheetImportResult,
  SubmissionDoc,
  TraineeExamStatus,
  TraineeRecord,
} from '../types';

export async function safeParseJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();
  if (!trimmed) {
    return {} as T;
  }
  if (trimmed.startsWith('<')) {
    throw new Error(
      'Server returned an HTML page instead of JSON. If running locally, make sure the server is started with "npm run dev" (not "vite") and restarted after updating files.'
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(
      `Server returned an unexpected non-JSON response (HTTP ${res.status}). Please retry or restart the server.`
    );
  }
}

interface BundledExamMeta extends PublicExamSummary {
  loadJson: () => Promise<{ title?: string; subject?: string; questions?: unknown[] }>;
}

const BUNDLED_EXAM_FALLBACKS: BundledExamMeta[] = [
  {
    id: 'computer-objective-part-2',
    title: 'Question Bank - Computer Objective Questions (Part 2)',
    subject: 'Module 9 - Computer Objective (Part 2)',
    description:
      'Random 100-MCQ CBT test drawn from Questions 421–840 of Computer Objective Questions Bank. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 90,
    passingPercent: 40,
    questionCount: 100,
    createdAtMs: 1766100000000,
    loadJson: () => import('../data/computer-objective-part-2-seed.json'),
  },
  {
    id: 'computer-objective-part-1',
    title: 'Question Bank - Computer Objective Questions (Part 1)',
    subject: 'Module 8 - Computer Objective (Part 1)',
    description:
      'Random 100-MCQ CBT test drawn from Questions 1–420 of Computer Objective Questions Bank. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 90,
    passingPercent: 40,
    questionCount: 100,
    createdAtMs: 1766000000000,
    loadJson: () => import('../data/computer-objective-part-1-seed.json'),
  },
  {
    id: 'additional-question-part-3',
    title: 'Question Bank - Additional Question (Part 3)',
    subject: 'Module 7 - Additional Question (Part 3)',
    description:
      'Separate objective CBT test — Part 3 (Questions 275–410) of Question Bank - Additional Question. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    passingPercent: 40,
    questionCount: 136,
    createdAtMs: 1765900000000,
    loadJson: () => import('../data/additional-question-part-3-seed.json'),
  },
  {
    id: 'additional-question-part-2',
    title: 'Question Bank - Additional Question (Part 2)',
    subject: 'Module 6 - Additional Question (Part 2)',
    description:
      'Separate objective CBT test — Part 2 (Questions 138–274) of Question Bank - Additional Question. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    passingPercent: 40,
    questionCount: 137,
    createdAtMs: 1765800000000,
    loadJson: () => import('../data/additional-question-part-2-seed.json'),
  },
  {
    id: 'additional-question-part-1',
    title: 'Question Bank - Additional Question (Part 1)',
    subject: 'Module 5 - Additional Question (Part 1)',
    description:
      'Separate objective CBT test — Part 1 (Questions 1–137) of Question Bank - Additional Question. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    passingPercent: 40,
    questionCount: 137,
    createdAtMs: 1765700000000,
    loadJson: () => import('../data/additional-question-part-1-seed.json'),
  },
  {
    id: 'email-etiquette-part-2',
    title: 'Question Bank - Email Etiquette and Best Practices (Part 2)',
    subject: 'Module 4 - Email Etiquette (Part 2)',
    description:
      'Separate objective CBT test — Part 2 (Questions 162–322) of Question Bank - Email Etiquette and Best Practices. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    passingPercent: 40,
    questionCount: 161,
    createdAtMs: 1765600000000,
    loadJson: () => import('../data/email-etiquette-part-2-seed.json'),
  },
  {
    id: 'email-etiquette-part-1',
    title: 'Question Bank - Email Etiquette and Best Practices (Part 1)',
    subject: 'Module 3 - Email Etiquette (Part 1)',
    description:
      'Separate objective CBT test — Part 1 (Questions 1–161) of Question Bank - Email Etiquette and Best Practices. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    passingPercent: 40,
    questionCount: 161,
    createdAtMs: 1765500000000,
    loadJson: () => import('../data/email-etiquette-part-1-seed.json'),
  },
  {
    id: 'excel-and-word',
    title: 'Question Bank - Excel and Word',
    subject: 'Module 2 - Excel and Word',
    description:
      'Separate objective CBT test for Question Bank - Excel and Word (151 MCQs). Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    passingPercent: 40,
    questionCount: 151,
    createdAtMs: 1765400000000,
    loadJson: () => import('../data/excel-and-word-seed.json'),
  },
  {
    id: 'question-bank',
    title: 'Question Bank - Additional Type Questions',
    subject: 'Module 1 - Computer Fundamentals & MS Office',
    description:
      'Objective CBT test generated from Question Bank - Additional Type Questions PDF (104 MCQs). Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 90,
    passingPercent: 40,
    questionCount: 104,
    createdAtMs: 1765300000000,
    loadJson: () => import('../data/question-bank-seed.json'),
  },
];

async function loadBundledFallbackExam(meta: BundledExamMeta): Promise<ExamDoc> {
  const raw = await meta.loadJson();
  const questions = (raw.questions ?? []) as MCQQuestion[];
  return {
    id: meta.id,
    title: raw.title || meta.title,
    category: meta.category || 'Computer',
    subject: raw.subject || meta.subject,
    description: meta.description,
    ownerId: 'local_host',
    ownerName: 'ExamDesk Local',
    durationMinutes: meta.durationMinutes,
    passingPercent: meta.passingPercent,
    marksPerQuestion: 1,
    negativeMarking: 0,
    shuffleQuestions: false,
    showResultBreakdown: true,
    isPublished: true,
    questionCount: questions.length,
    questions,
    createdAtMs: meta.createdAtMs,
    updatedAtMs: meta.createdAtMs,
  };
}

function generateShortId(prefix: string): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `${prefix}_${suffix}`;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  return Date.now();
}

function sanitizeQuestions(rawQuestions: MCQQuestion[]): MCQQuestion[] {
  return rawQuestions
    .slice(0, LIMITS.MAX_QUESTIONS)
    .map((q, idx) => {
      const options = (Array.isArray(q.options) ? q.options : [])
        .map((o) => String(o ?? '').trim().slice(0, 300))
        .filter(Boolean)
        .slice(0, 6);
      const safeOptions = options.length >= 2 ? options : ['Option A', 'Option B'];
      const correctIndex =
        Number.isInteger(q.correctIndex) &&
        q.correctIndex >= 0 &&
        q.correctIndex < safeOptions.length
          ? q.correctIndex
          : 0;
      return {
        id: `q_${idx + 1}`,
        text: String(q.text ?? '').trim().slice(0, 800) || `Question ${idx + 1}`,
        options: safeOptions,
        correctIndex,
      };
    });
}

function mapExamDoc(id: string, data: Record<string, unknown>): ExamDoc {
  const questions = Array.isArray(data.questions)
    ? (data.questions as MCQQuestion[])
    : [];
  return {
    id,
    title: String(data.title ?? ''),
    category: String(data.category ?? '').trim() || 'Computer',
    subject: String(data.subject ?? ''),
    description: String(data.description ?? ''),
    ownerId: String(data.ownerId ?? ''),
    ownerName: String(data.ownerName ?? ''),
    durationMinutes: Number(data.durationMinutes ?? 30),
    passingPercent: Number(data.passingPercent ?? 40),
    marksPerQuestion: Number(data.marksPerQuestion ?? 1),
    negativeMarking: Number(data.negativeMarking ?? 0),
    shuffleQuestions: Boolean(data.shuffleQuestions),
    showResultBreakdown: Boolean(data.showResultBreakdown ?? true),
    isPublished: Boolean(data.isPublished),
    questionCount: Number(data.questionCount ?? questions.length),
    questions,
    createdAtMs: toMillis(data.createdAt),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

function mapSubmissionDoc(id: string, data: Record<string, unknown>): SubmissionDoc {
  return {
    id,
    examId: String(data.examId ?? ''),
    examTitle: String(data.examTitle ?? ''),
    examOwnerId: String(data.examOwnerId ?? ''),
    studentName: String(data.studentName ?? ''),
    studentRollNo: String(data.studentRollNo ?? ''),
    totalQuestions: Number(data.totalQuestions ?? 0),
    answeredCount: Number(data.answeredCount ?? 0),
    correctCount: Number(data.correctCount ?? 0),
    wrongCount: Number(data.wrongCount ?? 0),
    skippedCount: Number(data.skippedCount ?? 0),
    score: Number(data.score ?? 0),
    maxScore: Number(data.maxScore ?? 1),
    percentage: Number(data.percentage ?? 0),
    passed: Boolean(data.passed),
    timeTakenSeconds: Number(data.timeTakenSeconds ?? 0),
    answers: Array.isArray(data.answers) ? (data.answers as number[]) : [],
    submittedAtMs: toMillis(data.submittedAt),
  };
}

export function isUserAdmin(user: User | null): boolean {
  if (!user || !user.emailVerified) return false;
  return user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
}

// --- Local Network & No-Gmail Admin APIs ---

export interface NetworkInfo {
  port: number;
  lanUrls: string[];
}

export async function fetchNetworkInfo(): Promise<NetworkInfo> {
  try {
    const res = await fetch('/api/network-info');
    if (!res.ok) return { port: 3000, lanUrls: [] };
    return (await res.json()) as NetworkInfo;
  } catch {
    return { port: 3000, lanUrls: [] };
  }
}

export async function listPublicLocalExams(): Promise<PublicExamSummary[]> {
  try {
    const res = await fetch('/api/local/public-exams');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.exams)) {
        return data.exams as PublicExamSummary[];
      }
    }
  } catch {
    // fallback below only when server is unreachable
  }
  return BUNDLED_EXAM_FALLBACKS.map(({ loadJson: _load, ...summary }) => ({
    ...summary,
    category: summary.category || 'Computer',
  }));
}

export async function importSpreadsheetFile(file: File): Promise<SpreadsheetImportResult> {
  const { parseSpreadsheetInBrowser } = await import('./spreadsheetParser');
  return parseSpreadsheetInBrowser(file);
}

export async function exportExamQuestionsFile(exam: ExamDoc): Promise<void> {
  const { exportExamQuestionsToXlsx } = await import('./spreadsheetParser');
  await exportExamQuestionsToXlsx(exam);
}

export class AdminUnauthorizedError extends Error {
  constructor(message = 'Admin session expired. Please sign in again.') {
    super(message);
    this.name = 'AdminUnauthorizedError';
  }
}

export async function getLocalAdminStatus(): Promise<{
  configured: boolean;
  envOverride: boolean;
  adminId?: string;
  isServerless?: boolean;
  persistentStore?: boolean;
}> {
  const res = await fetch('/api/admin/status');
  if (!res.ok) throw new Error('Unable to reach local server.');
  return safeParseJson<{
    configured: boolean;
    envOverride: boolean;
    adminId?: string;
    isServerless?: boolean;
    persistentStore?: boolean;
  }>(res);
}

export async function claimLocalAdminPasscode(
  adminId: string,
  passcode: string
): Promise<{ token: string; adminId: string }> {
  const res = await fetch('/api/admin/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adminId, passcode }),
  });
  const data = await safeParseJson<{ token?: string; adminId?: string; error?: string }>(res);
  if (!res.ok) throw new Error(data?.error || 'Could not create Admin ID & Passcode.');
  return {
    token: String(data.token ?? ''),
    adminId: String(data.adminId ?? adminId),
  };
}

export async function loginLocalAdminPasscode(
  adminId: string,
  passcode: string
): Promise<{ token: string; adminId: string }> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adminId, passcode }),
  });
  const data = await safeParseJson<{ token?: string; adminId?: string; error?: string }>(res);
  if (!res.ok) throw new Error(data?.error || 'Incorrect Admin ID or Passcode.');
  return {
    token: String(data.token ?? ''),
    adminId: String(data.adminId ?? adminId),
  };
}

export async function logoutLocalAdmin(token: string): Promise<void> {
  await fetch('/api/admin/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {});
}

function bearerHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

export async function listLocalExams(token: string): Promise<ExamDoc[]> {
  const res = await fetch('/api/local/exams?summary=1', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to load exams.');
  }
  const data = await safeParseJson<{ exams?: ExamDoc[] }>(res);
  return Array.isArray(data?.exams) ? data.exams : [];
}

export async function getLocalExamById(examId: string, token: string): Promise<ExamDoc> {
  const res = await fetch(`/api/local/exams/${encodeURIComponent(examId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to load exam details.');
  }
  return safeParseJson<ExamDoc>(res);
}

export async function createLocalExam(draft: ExamDraft, token: string): Promise<ExamDoc> {
  const res = await fetch('/api/local/exams', {
    method: 'POST',
    headers: bearerHeaders(token),
    body: JSON.stringify({
      ...draft,
      questions: sanitizeQuestions(draft.questions),
    }),
  });
  const data = await safeParseJson<ExamDoc & { error?: string }>(res);
  if (!res.ok) throw new Error(data?.error || 'Failed to save local exam.');
  return data;
}

export async function updateLocalExam(
  examId: string,
  draft: Partial<ExamDraft>,
  token: string
): Promise<ExamDoc> {
  const res = await fetch(`/api/local/exams/${encodeURIComponent(examId)}`, {
    method: 'PUT',
    headers: bearerHeaders(token),
    body: JSON.stringify(
      draft.questions
        ? { ...draft, questions: sanitizeQuestions(draft.questions) }
        : draft
    ),
  });
  const data = await safeParseJson<ExamDoc & { error?: string }>(res);
  if (!res.ok) throw new Error(data?.error || 'Failed to update local exam.');
  return data;
}

export async function deleteLocalExam(examId: string, token: string): Promise<void> {
  const res = await fetch(`/api/local/exams/${encodeURIComponent(examId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to delete local exam.');
  }
}

export async function bulkDeleteLocalExams(examIds: string[], token: string): Promise<void> {
  const res = await fetch('/api/local/exams/bulk-delete', {
    method: 'POST',
    headers: bearerHeaders(token),
    body: JSON.stringify({ examIds }),
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to delete selected exams.');
  }
}

export async function bulkSetLocalExamsPublished(
  examIds: string[],
  isPublished: boolean,
  token: string
): Promise<void> {
  const res = await fetch('/api/local/exams/bulk-status', {
    method: 'POST',
    headers: bearerHeaders(token),
    body: JSON.stringify({ examIds, isPublished }),
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to update selected exam status.');
  }
}

export async function listLocalSubmissions(token: string): Promise<SubmissionDoc[]> {
  const res = await fetch('/api/local/submissions', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to load student results.');
  }
  const data = await safeParseJson<{ submissions?: SubmissionDoc[] }>(res);
  return Array.isArray(data?.submissions) ? data.submissions : [];
}

export async function deleteLocalSubmission(
  submissionId: string,
  token: string
): Promise<void> {
  const res = await fetch(`/api/local/submissions/${encodeURIComponent(submissionId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to delete submission.');
  }
}

export async function bulkDeleteLocalSubmissions(ids: string[], token: string): Promise<void> {
  const res = await fetch('/api/local/submissions/bulk-delete', {
    method: 'POST',
    headers: bearerHeaders(token),
    body: JSON.stringify({ ids }),
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to delete selected submissions.');
  }
}

// --- Live Exam Process (Session Save / Resume / Auto-Delete on Submit) ---

function normalizeSessionKeyPart(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

function getLocalBackupStorageKey(
  examId: string,
  studentName: string,
  studentRollNo: string
): string {
  return `examdesk_live_session::${examId}::${normalizeSessionKeyPart(studentName)}::${normalizeSessionKeyPart(studentRollNo)}`;
}

function writeLocalSessionBackup(session: ExamSessionDoc): void {
  try {
    const key = getLocalBackupStorageKey(
      session.examId,
      session.studentName,
      session.studentRollNo
    );
    window.localStorage.setItem(key, JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

function readLocalSessionBackup(
  examId: string,
  studentName: string,
  studentRollNo: string
): ExamSessionDoc | null {
  try {
    const key = getLocalBackupStorageKey(examId, studentName, studentRollNo);
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ExamSessionDoc;
    if (parsed && parsed.examId === examId && Array.isArray(parsed.savedAnswers)) {
      return parsed;
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

export function clearLocalSessionBackup(
  examId: string,
  studentName: string,
  studentRollNo: string
): void {
  try {
    const key = getLocalBackupStorageKey(examId, studentName, studentRollNo);
    window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

export async function startOrResumeExamSession(
  exam: ExamDoc,
  studentName: string,
  studentRollNo: string,
  initialQuestionOrder: number[]
): Promise<{ resumed: boolean; session: ExamSessionDoc }> {
  const cleanName = studentName.trim().slice(0, LIMITS.STUDENT_NAME_MAX);
  const cleanRoll = studentRollNo.trim().slice(0, LIMITS.STUDENT_ROLL_MAX);

  if (exam.ownerId === 'local_host') {
    let rejectedMessage: string | null = null;
    try {
      const res = await fetch('/api/local/sessions/start-or-resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examId: exam.id,
          studentName: cleanName,
          studentRollNo: cleanRoll,
          questionOrder: initialQuestionOrder,
        }),
      });
      if (res.ok) {
        const data = await safeParseJson<{ resumed?: boolean; session?: ExamSessionDoc }>(res);
        if (data?.session) {
          writeLocalSessionBackup(data.session);
          return { resumed: Boolean(data.resumed), session: data.session };
        }
      } else if (res.status >= 400 && res.status < 500) {
        const errData = await safeParseJson<{ error?: string }>(res).catch(() => ({
          error: undefined,
        }));
        rejectedMessage = errData?.error || 'Unable to start exam session.';
      }
    } catch {
      // fall back to localStorage backup below
    }
    if (rejectedMessage) {
      throw new Error(rejectedMessage);
    }
  }

  const backup = readLocalSessionBackup(exam.id, cleanName, cleanRoll);
  if (backup && backup.totalQuestions === exam.questions.length) {
    return { resumed: true, session: backup };
  }

  const now = Date.now();
  const durationSeconds = exam.durationMinutes * 60;
  const fresh: ExamSessionDoc = {
    sessionKey: `local_${exam.id}`,
    examId: exam.id,
    examTitle: exam.title,
    examSubject: exam.subject || 'General Module',
    examOwnerId: exam.ownerId,
    studentName: cleanName,
    studentRollNo: cleanRoll,
    totalQuestions: exam.questions.length,
    questionOrder: initialQuestionOrder,
    savedAnswers: Array(exam.questions.length).fill(-1),
    visitedIndices: [],
    markedIndices: [],
    currentSlot: 0,
    pendingOption: -1,
    remainingSeconds: durationSeconds,
    durationSeconds,
    answeredCount: 0,
    markedCount: 0,
    visitedCount: 0,
    startedAtMs: now,
    lastUpdatedAtMs: now,
  };
  writeLocalSessionBackup(fresh);
  return { resumed: false, session: fresh };
}

export async function saveExamSessionProgress(
  exam: ExamDoc,
  payload: ExamSessionSavePayload
): Promise<{ saved: boolean; closed?: boolean }> {
  const existingBackup = readLocalSessionBackup(
    payload.examId,
    payload.studentName,
    payload.studentRollNo
  );
  const now = Date.now();
  const markedSet = new Set(payload.markedIndices);
  const visitedSet = new Set(payload.visitedIndices);
  let answeredCount = 0;
  let markedCount = 0;
  let visitedCount = 0;
  for (let i = 0; i < exam.questions.length; i++) {
    if (markedSet.has(i)) markedCount++;
    else if (payload.savedAnswers[i] !== -1) answeredCount++;
    else if (visitedSet.has(i)) visitedCount++;
  }

  writeLocalSessionBackup({
    sessionKey: existingBackup?.sessionKey ?? `local_${exam.id}`,
    examId: exam.id,
    examTitle: exam.title,
    examSubject: exam.subject || 'General Module',
    examOwnerId: exam.ownerId,
    studentName: payload.studentName.trim(),
    studentRollNo: payload.studentRollNo.trim(),
    totalQuestions: exam.questions.length,
    questionOrder: payload.questionOrder,
    savedAnswers: payload.savedAnswers,
    visitedIndices: payload.visitedIndices,
    markedIndices: payload.markedIndices,
    currentSlot: payload.currentSlot,
    pendingOption: payload.pendingOption,
    remainingSeconds: payload.remainingSeconds,
    durationSeconds: exam.durationMinutes * 60,
    answeredCount,
    markedCount,
    visitedCount,
    startedAtMs: existingBackup?.startedAtMs ?? now,
    lastUpdatedAtMs: now,
  });

  if (exam.ownerId !== 'local_host') {
    return { saved: true };
  }

  try {
    const res = await fetch('/api/local/sessions/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    });
    if (!res.ok) return { saved: false };
    const data = await safeParseJson<{ saved?: boolean; closed?: boolean }>(res);
    return { saved: Boolean(data?.saved), closed: Boolean(data?.closed) };
  } catch {
    return { saved: false };
  }
}

export function beaconSaveExamSessionProgress(
  exam: ExamDoc,
  payload: ExamSessionSavePayload
): void {
  const existingBackup = readLocalSessionBackup(
    payload.examId,
    payload.studentName,
    payload.studentRollNo
  );
  const now = Date.now();
  writeLocalSessionBackup({
    sessionKey: existingBackup?.sessionKey ?? `local_${exam.id}`,
    examId: exam.id,
    examTitle: exam.title,
    examSubject: exam.subject || 'General Module',
    examOwnerId: exam.ownerId,
    studentName: payload.studentName.trim(),
    studentRollNo: payload.studentRollNo.trim(),
    totalQuestions: exam.questions.length,
    questionOrder: payload.questionOrder,
    savedAnswers: payload.savedAnswers,
    visitedIndices: payload.visitedIndices,
    markedIndices: payload.markedIndices,
    currentSlot: payload.currentSlot,
    pendingOption: payload.pendingOption,
    remainingSeconds: payload.remainingSeconds,
    durationSeconds: exam.durationMinutes * 60,
    answeredCount: payload.savedAnswers.filter((a) => a !== -1).length,
    markedCount: payload.markedIndices.length,
    visitedCount: payload.visitedIndices.length,
    startedAtMs: existingBackup?.startedAtMs ?? now,
    lastUpdatedAtMs: now,
  });

  if (exam.ownerId !== 'local_host') return;

  try {
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon('/api/local/sessions/save', blob);
    } else {
      void fetch('/api/local/sessions/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      });
    }
  } catch {
    // ignore unload errors
  }
}

export async function listLocalSessions(token: string): Promise<ExamSessionDoc[]> {
  const res = await fetch('/api/local/sessions', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to load live exam sessions.');
  }
  const data = await safeParseJson<{ sessions?: ExamSessionDoc[] }>(res);
  return Array.isArray(data?.sessions) ? data.sessions : [];
}

export async function deleteLocalSession(sessionKey: string, token: string): Promise<void> {
  const res = await fetch(`/api/local/sessions/${encodeURIComponent(sessionKey)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to delete in-progress session.');
  }
}

export async function bulkDeleteLocalSessions(
  sessionKeys: string[],
  token: string
): Promise<void> {
  const res = await fetch('/api/local/sessions/bulk-delete', {
    method: 'POST',
    headers: bearerHeaders(token),
    body: JSON.stringify({ sessionKeys }),
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to delete selected sessions.');
  }
}

export async function forceSubmitLocalSession(
  sessionKey: string,
  token: string
): Promise<SubmissionDoc> {
  const res = await fetch(
    `/api/local/sessions/${encodeURIComponent(sessionKey)}/force-submit`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (res.status === 401) throw new AdminUnauthorizedError();
  const data = await safeParseJson<SubmissionDoc & { error?: string }>(res);
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to finalize in-progress exam.');
  }
  return data;
}

// --- Cloud Firestore APIs (Optional Google Sign-In mode) ---

export async function listOwnerExams(user: User): Promise<ExamDoc[]> {
  const path = 'exams';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(100));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => mapExamDoc(d.id, d.data() as Record<string, unknown>));
    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getExamById(examId: string): Promise<ExamDoc | null> {
  if (!examId || !LIMITS.ID_PATTERN.test(examId) || examId.length > 128) {
    return null;
  }
  // Always check local server first so same-Wi-Fi/LAN students never need Gmail or Firebase
  try {
    const res = await fetch(`/api/local/exams/${encodeURIComponent(examId)}`);
    if (res.ok) {
      return (await res.json()) as ExamDoc;
    }
    if (res.status === 403 || res.status === 404) {
      return null;
    }
  } catch {
    // ignore and check fallback
  }

  const bundledMeta = BUNDLED_EXAM_FALLBACKS.find((b) => b.id === examId);
  if (bundledMeta) {
    return loadBundledFallbackExam(bundledMeta);
  }

  const path = `exams/${examId}`;
  try {
    const snap = await getDoc(doc(db, 'exams', examId));
    if (!snap.exists()) return null;
    return mapExamDoc(snap.id, snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createExam(draft: ExamDraft, user: User): Promise<ExamDoc> {
  const examId = generateShortId('ex');
  const path = `exams/${examId}`;
  const cleanQuestions = sanitizeQuestions(draft.questions);
  if (cleanQuestions.length === 0) {
    throw new Error('Exam must include at least 1 question.');
  }

  const title = draft.title.trim().slice(0, LIMITS.TITLE_MAX) || 'Untitled Objective Exam';
  const category = (draft.category ?? 'Computer').trim().slice(0, 80) || 'Computer';
  const subject = draft.subject.trim().slice(0, LIMITS.SUBJECT_MAX);
  const description = draft.description.trim().slice(0, LIMITS.DESCRIPTION_MAX);
  const ownerName = (user.displayName || user.email || 'Admin')
    .trim()
    .slice(0, LIMITS.OWNER_NAME_MAX);
  const durationMinutes = Math.round(
    clamp(draft.durationMinutes, LIMITS.MIN_DURATION, LIMITS.MAX_DURATION)
  );
  const passingPercent = Number(
    clamp(draft.passingPercent, LIMITS.MIN_PASS_PERCENT, LIMITS.MAX_PASS_PERCENT).toFixed(1)
  );
  const marksPerQuestion = Number(
    clamp(draft.marksPerQuestion, LIMITS.MIN_MARKS, LIMITS.MAX_MARKS).toFixed(2)
  );
  const negativeMarking = Number(
    clamp(draft.negativeMarking, LIMITS.MIN_NEGATIVE, LIMITS.MAX_NEGATIVE).toFixed(2)
  );

  const payload = {
    title,
    category,
    subject,
    description,
    ownerId: user.uid,
    ownerName,
    durationMinutes,
    passingPercent,
    marksPerQuestion,
    negativeMarking,
    shuffleQuestions: Boolean(draft.shuffleQuestions),
    showResultBreakdown: Boolean(draft.showResultBreakdown),
    isPublished: Boolean(draft.isPublished),
    questionCount: cleanQuestions.length,
    questions: cleanQuestions,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'exams', examId), payload);
    const now = Date.now();
    return {
      id: examId,
      title,
      category,
      subject,
      description,
      ownerId: user.uid,
      ownerName,
      durationMinutes,
      passingPercent,
      marksPerQuestion,
      negativeMarking,
      shuffleQuestions: payload.shuffleQuestions,
      showResultBreakdown: payload.showResultBreakdown,
      isPublished: payload.isPublished,
      questionCount: cleanQuestions.length,
      questions: cleanQuestions,
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateExam(examId: string, draft: ExamDraft): Promise<void> {
  const path = `exams/${examId}`;
  const cleanQuestions = sanitizeQuestions(draft.questions);
  if (cleanQuestions.length === 0) {
    throw new Error('Exam must include at least 1 question.');
  }

  const payload = {
    title: draft.title.trim().slice(0, LIMITS.TITLE_MAX) || 'Untitled Objective Exam',
    category: (draft.category ?? 'Computer').trim().slice(0, 80) || 'Computer',
    subject: draft.subject.trim().slice(0, LIMITS.SUBJECT_MAX),
    description: draft.description.trim().slice(0, LIMITS.DESCRIPTION_MAX),
    durationMinutes: Math.round(
      clamp(draft.durationMinutes, LIMITS.MIN_DURATION, LIMITS.MAX_DURATION)
    ),
    passingPercent: Number(
      clamp(draft.passingPercent, LIMITS.MIN_PASS_PERCENT, LIMITS.MAX_PASS_PERCENT).toFixed(1)
    ),
    marksPerQuestion: Number(
      clamp(draft.marksPerQuestion, LIMITS.MIN_MARKS, LIMITS.MAX_MARKS).toFixed(2)
    ),
    negativeMarking: Number(
      clamp(draft.negativeMarking, LIMITS.MIN_NEGATIVE, LIMITS.MAX_NEGATIVE).toFixed(2)
    ),
    shuffleQuestions: Boolean(draft.shuffleQuestions),
    showResultBreakdown: Boolean(draft.showResultBreakdown),
    isPublished: Boolean(draft.isPublished),
    questionCount: cleanQuestions.length,
    questions: cleanQuestions,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'exams', examId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleExamPublished(examId: string, isPublished: boolean): Promise<void> {
  const path = `exams/${examId}`;
  try {
    await updateDoc(doc(db, 'exams', examId), {
      isPublished,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteExam(examId: string): Promise<void> {
  const path = `exams/${examId}`;
  try {
    await deleteDoc(doc(db, 'exams', examId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function submitExamAttempt(
  exam: ExamDoc,
  studentName: string,
  studentRollNo: string,
  answersByOriginalIndex: number[],
  timeTakenSeconds: number
): Promise<SubmissionDoc> {
  if (exam.ownerId === 'local_host') {
    const res = await fetch(`/api/local/exams/${encodeURIComponent(exam.id)}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentName: studentName.trim().slice(0, LIMITS.STUDENT_NAME_MAX),
        studentRollNo: studentRollNo.trim().slice(0, LIMITS.STUDENT_ROLL_MAX),
        answers: answersByOriginalIndex,
        timeTakenSeconds,
      }),
    });
    const data = await safeParseJson<SubmissionDoc & { error?: string }>(res);
    if (!res.ok) {
      throw new Error(data?.error || 'Failed to submit exam.');
    }
    return data;
  }

  const submissionId = generateShortId('sub');
  const path = `exams/${exam.id}/submissions/${submissionId}`;

  const cleanName = studentName.trim().slice(0, LIMITS.STUDENT_NAME_MAX);
  if (!cleanName) {
    throw new Error('Student name is required.');
  }
  const cleanRoll = studentRollNo.trim().slice(0, LIMITS.STUDENT_ROLL_MAX);

  const totalQuestions = exam.questions.length;
  const normalizedAnswers: number[] = exam.questions.map((_q, idx) => {
    const val = answersByOriginalIndex[idx];
    return typeof val === 'number' && Number.isInteger(val) && val >= -1 && val <= 10
      ? val
      : -1;
  });

  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;

  exam.questions.forEach((q, idx) => {
    const chosen = normalizedAnswers[idx];
    if (chosen === -1) {
      skippedCount++;
    } else if (chosen === q.correctIndex) {
      correctCount++;
    } else {
      wrongCount++;
    }
  });

  const answeredCount = correctCount + wrongCount;
  const maxScore = Number((totalQuestions * exam.marksPerQuestion).toFixed(2));
  const rawScore = correctCount * exam.marksPerQuestion - wrongCount * exam.negativeMarking;
  const score = Number(rawScore.toFixed(2));
  const percentage = Number(
    clamp(maxScore > 0 ? (Math.max(0, score) / maxScore) * 100 : 0, 0, 100).toFixed(1)
  );
  const passed = percentage >= exam.passingPercent;
  const safeSeconds = Math.round(clamp(timeTakenSeconds, 0, 86400));

  const payload = {
    examId: exam.id,
    examTitle: exam.title.slice(0, LIMITS.TITLE_MAX),
    examOwnerId: exam.ownerId,
    studentName: cleanName,
    studentRollNo: cleanRoll,
    totalQuestions,
    answeredCount,
    correctCount,
    wrongCount,
    skippedCount,
    score,
    maxScore,
    percentage,
    passed,
    timeTakenSeconds: safeSeconds,
    answers: normalizedAnswers,
    submittedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'exams', exam.id, 'submissions', submissionId), payload);
    return {
      id: submissionId,
      examId: payload.examId,
      examTitle: payload.examTitle,
      examOwnerId: payload.examOwnerId,
      studentName: payload.studentName,
      studentRollNo: payload.studentRollNo,
      totalQuestions: payload.totalQuestions,
      answeredCount: payload.answeredCount,
      correctCount: payload.correctCount,
      wrongCount: payload.wrongCount,
      skippedCount: payload.skippedCount,
      score: payload.score,
      maxScore: payload.maxScore,
      percentage: payload.percentage,
      passed: payload.passed,
      timeTakenSeconds: payload.timeTakenSeconds,
      answers: normalizedAnswers,
      submittedAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listSubmissionsForExams(
  exams: ExamDoc[],
  user: User
): Promise<SubmissionDoc[]> {
  if (exams.length === 0) return [];
  const admin = isUserAdmin(user);
  const all: SubmissionDoc[] = [];

  await Promise.all(
    exams.map(async (exam) => {
      const path = `exams/${exam.id}/submissions`;
      try {
        const q = admin
          ? query(collection(db, 'exams', exam.id, 'submissions'), limit(200))
          : query(
              collection(db, 'exams', exam.id, 'submissions'),
              where('examOwnerId', '==', user.uid),
              limit(200)
            );
        const snap = await getDocs(q);
        for (const d of snap.docs) {
          all.push(mapSubmissionDoc(d.id, d.data() as Record<string, unknown>));
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    })
  );

  all.sort((a, b) => b.submittedAtMs - a.submittedAtMs);
  return all;
}

export async function deleteSubmission(examId: string, submissionId: string): Promise<void> {
  const path = `exams/${examId}/submissions/${submissionId}`;
  try {
    await deleteDoc(doc(db, 'exams', examId, 'submissions', submissionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function formatDurationClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDurationHuman(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
}

// --- Trainee Portal & Roster APIs ---

export async function loginTraineeByIdentifier(
  identifier: string
): Promise<{ trainee: TraineeRecord; status: TraineeExamStatus }> {
  const res = await fetch('/api/local/trainees/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: identifier.trim() }),
  });
  const data = await safeParseJson<{
    trainee?: TraineeRecord;
    status?: TraineeExamStatus;
    error?: string;
  }>(res);
  if (!res.ok || !data.trainee) {
    throw new Error(
      data.error ||
        'Email or Mobile Number not found in the registered Trainee list.'
    );
  }
  return {
    trainee: data.trainee,
    status: data.status ?? { inProgressExamIds: [], completedExamIds: [] },
  };
}

export async function listLocalTrainees(token: string): Promise<TraineeRecord[]> {
  const res = await fetch('/api/local/trainees', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new AdminUnauthorizedError();
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to load trainees.');
  }
  const data = await safeParseJson<{ trainees?: TraineeRecord[] }>(res);
  return Array.isArray(data.trainees) ? data.trainees : [];
}

export async function createLocalTrainee(
  input: {
    name: string;
    fatherName: string;
    email: string;
    designation: string;
    mobile: string;
  },
  token: string
): Promise<TraineeRecord> {
  const res = await fetch('/api/local/trainees', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });
  const data = await safeParseJson<{ trainee?: TraineeRecord; error?: string }>(res);
  if (!res.ok || !data.trainee) {
    throw new Error(data.error || 'Could not add trainee.');
  }
  return data.trainee;
}

export async function deleteLocalTrainee(id: string, token: string): Promise<void> {
  const res = await fetch(`/api/local/trainees/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data.error || 'Could not delete trainee.');
  }
}

export function getShareableExamUrl(examId: string, lanBaseUrl?: string | null): string {
  const isLocalhost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  const base = isLocalhost && lanBaseUrl ? lanBaseUrl : window.location.origin;
  return `${base}/?exam=${examId}`;
}
