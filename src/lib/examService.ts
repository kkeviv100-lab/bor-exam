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
import bundledQuestionBank from '../data/question-bank-seed.json';
import bundledExcelAndWord from '../data/excel-and-word-seed.json';
import bundledEmailPart1 from '../data/email-etiquette-part-1-seed.json';
import bundledEmailPart2 from '../data/email-etiquette-part-2-seed.json';
import bundledAdditionalPart1 from '../data/additional-question-part-1-seed.json';
import bundledAdditionalPart2 from '../data/additional-question-part-2-seed.json';
import bundledAdditionalPart3 from '../data/additional-question-part-3-seed.json';
import { parseSpreadsheetInBrowser } from './spreadsheetParser';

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
    throw new Error('Server returned an unexpected non-JSON response. Please retry or restart the server.');
  }
}

function getBundledQuestionBankExam(): ExamDoc {
  const questions = (bundledQuestionBank.questions ?? []) as MCQQuestion[];
  const now = 1765300000000;
  return {
    id: 'question-bank',
    title: bundledQuestionBank.title || 'Question Bank - Additional Type Questions',
    subject: bundledQuestionBank.subject || 'Module 1 - Computer Fundamentals & MS Office',
    description:
      'Objective CBT test generated from Question Bank - Additional Type Questions PDF (104 MCQs). Select one option per question and click Save & Next to record your answer.',
    ownerId: 'local_host',
    ownerName: 'ExamDesk Local',
    durationMinutes: 90,
    passingPercent: 40,
    marksPerQuestion: 1,
    negativeMarking: 0,
    shuffleQuestions: false,
    showResultBreakdown: true,
    isPublished: true,
    questionCount: questions.length,
    questions,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

function getBundledExcelAndWordExam(): ExamDoc {
  const questions = (bundledExcelAndWord.questions ?? []) as MCQQuestion[];
  const now = 1765400000000;
  return {
    id: 'excel-and-word',
    title: bundledExcelAndWord.title || 'Question Bank - Excel and Word',
    subject: bundledExcelAndWord.subject || 'Module 2 - Excel and Word',
    description:
      'Separate objective CBT test for Question Bank - Excel and Word (151 MCQs). Select one option per question and click Save & Next to record your answer.',
    ownerId: 'local_host',
    ownerName: 'ExamDesk Local',
    durationMinutes: 120,
    passingPercent: 40,
    marksPerQuestion: 1,
    negativeMarking: 0,
    shuffleQuestions: false,
    showResultBreakdown: true,
    isPublished: true,
    questionCount: questions.length,
    questions,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

function getBundledEmailEtiquettePart1Exam(): ExamDoc {
  const questions = (bundledEmailPart1.questions ?? []) as MCQQuestion[];
  const now = 1765500000000;
  return {
    id: 'email-etiquette-part-1',
    title:
      bundledEmailPart1.title ||
      'Question Bank - Email Etiquette and Best Practices (Part 1)',
    subject: bundledEmailPart1.subject || 'Module 3 - Email Etiquette (Part 1)',
    description:
      'Separate objective CBT test — Part 1 (Questions 1–161) of Question Bank - Email Etiquette and Best Practices. Select one option per question and click Save & Next to record your answer.',
    ownerId: 'local_host',
    ownerName: 'ExamDesk Local',
    durationMinutes: 120,
    passingPercent: 40,
    marksPerQuestion: 1,
    negativeMarking: 0,
    shuffleQuestions: false,
    showResultBreakdown: true,
    isPublished: true,
    questionCount: questions.length,
    questions,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

function getBundledEmailEtiquettePart2Exam(): ExamDoc {
  const questions = (bundledEmailPart2.questions ?? []) as MCQQuestion[];
  const now = 1765600000000;
  return {
    id: 'email-etiquette-part-2',
    title:
      bundledEmailPart2.title ||
      'Question Bank - Email Etiquette and Best Practices (Part 2)',
    subject: bundledEmailPart2.subject || 'Module 4 - Email Etiquette (Part 2)',
    description:
      'Separate objective CBT test — Part 2 (Questions 162–322) of Question Bank - Email Etiquette and Best Practices. Select one option per question and click Save & Next to record your answer.',
    ownerId: 'local_host',
    ownerName: 'ExamDesk Local',
    durationMinutes: 120,
    passingPercent: 40,
    marksPerQuestion: 1,
    negativeMarking: 0,
    shuffleQuestions: false,
    showResultBreakdown: true,
    isPublished: true,
    questionCount: questions.length,
    questions,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

function getBundledAdditionalQuestionPart1Exam(): ExamDoc {
  const questions = (bundledAdditionalPart1.questions ?? []) as MCQQuestion[];
  const now = 1765700000000;
  return {
    id: 'additional-question-part-1',
    title:
      bundledAdditionalPart1.title || 'Question Bank - Additional Question (Part 1)',
    subject:
      bundledAdditionalPart1.subject || 'Module 5 - Additional Question (Part 1)',
    description:
      'Separate objective CBT test — Part 1 (Questions 1–137) of Question Bank - Additional Question. Select one option per question and click Save & Next to record your answer.',
    ownerId: 'local_host',
    ownerName: 'ExamDesk Local',
    durationMinutes: 120,
    passingPercent: 40,
    marksPerQuestion: 1,
    negativeMarking: 0,
    shuffleQuestions: false,
    showResultBreakdown: true,
    isPublished: true,
    questionCount: questions.length,
    questions,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

function getBundledAdditionalQuestionPart2Exam(): ExamDoc {
  const questions = (bundledAdditionalPart2.questions ?? []) as MCQQuestion[];
  const now = 1765800000000;
  return {
    id: 'additional-question-part-2',
    title:
      bundledAdditionalPart2.title || 'Question Bank - Additional Question (Part 2)',
    subject:
      bundledAdditionalPart2.subject || 'Module 6 - Additional Question (Part 2)',
    description:
      'Separate objective CBT test — Part 2 (Questions 138–274) of Question Bank - Additional Question. Select one option per question and click Save & Next to record your answer.',
    ownerId: 'local_host',
    ownerName: 'ExamDesk Local',
    durationMinutes: 120,
    passingPercent: 40,
    marksPerQuestion: 1,
    negativeMarking: 0,
    shuffleQuestions: false,
    showResultBreakdown: true,
    isPublished: true,
    questionCount: questions.length,
    questions,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

function getBundledAdditionalQuestionPart3Exam(): ExamDoc {
  const questions = (bundledAdditionalPart3.questions ?? []) as MCQQuestion[];
  const now = 1765900000000;
  return {
    id: 'additional-question-part-3',
    title:
      bundledAdditionalPart3.title || 'Question Bank - Additional Question (Part 3)',
    subject:
      bundledAdditionalPart3.subject || 'Module 7 - Additional Question (Part 3)',
    description:
      'Separate objective CBT test — Part 3 (Questions 275–410) of Question Bank - Additional Question. Select one option per question and click Save & Next to record your answer.',
    ownerId: 'local_host',
    ownerName: 'ExamDesk Local',
    durationMinutes: 120,
    passingPercent: 40,
    marksPerQuestion: 1,
    negativeMarking: 0,
    shuffleQuestions: false,
    showResultBreakdown: true,
    isPublished: true,
    questionCount: questions.length,
    questions,
    createdAtMs: now,
    updatedAtMs: now,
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
      if (Array.isArray(data?.exams) && data.exams.length > 0) {
        return data.exams as PublicExamSummary[];
      }
    }
  } catch {
    // fallback below
  }
  const fallbacks = [
    getBundledAdditionalQuestionPart3Exam(),
    getBundledAdditionalQuestionPart2Exam(),
    getBundledAdditionalQuestionPart1Exam(),
    getBundledEmailEtiquettePart2Exam(),
    getBundledEmailEtiquettePart1Exam(),
    getBundledExcelAndWordExam(),
    getBundledQuestionBankExam(),
  ];
  return fallbacks.map((b) => ({
    id: b.id,
    title: b.title,
    subject: b.subject,
    description: b.description,
    durationMinutes: b.durationMinutes,
    passingPercent: b.passingPercent,
    questionCount: b.questionCount,
    createdAtMs: b.createdAtMs,
  }));
}

export async function importSpreadsheetFile(file: File): Promise<SpreadsheetImportResult> {
  return parseSpreadsheetInBrowser(file);
}

export async function getLocalAdminStatus(): Promise<{
  configured: boolean;
  envOverride: boolean;
}> {
  const res = await fetch('/api/admin/status');
  if (!res.ok) throw new Error('Unable to reach local server.');
  return safeParseJson<{ configured: boolean; envOverride: boolean }>(res);
}

export async function claimLocalAdminPasscode(passcode: string): Promise<string> {
  const res = await fetch('/api/admin/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  const data = await safeParseJson<{ token?: string; error?: string }>(res);
  if (!res.ok) throw new Error(data?.error || 'Could not set admin passcode.');
  return String(data.token ?? '');
}

export async function loginLocalAdminPasscode(passcode: string): Promise<string> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  const data = await safeParseJson<{ token?: string; error?: string }>(res);
  if (!res.ok) throw new Error(data?.error || 'Incorrect passcode.');
  return String(data.token ?? '');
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
  const res = await fetch('/api/local/exams', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  const data = await safeParseJson<{ exams?: ExamDoc[] }>(res).catch(() => ({ exams: [] }));
  return Array.isArray(data?.exams) ? data.exams : [];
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
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to delete local exam.');
  }
}

export async function listLocalSubmissions(token: string): Promise<SubmissionDoc[]> {
  const res = await fetch('/api/local/submissions', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  const data = await safeParseJson<{ submissions?: SubmissionDoc[] }>(res).catch(() => ({
    submissions: [],
  }));
  return Array.isArray(data?.submissions) ? data.submissions : [];
}

export async function deleteLocalSubmission(
  submissionId: string,
  token: string
): Promise<void> {
  await fetch(`/api/local/submissions/${encodeURIComponent(submissionId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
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
      }
    } catch {
      // fall back to localStorage backup below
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
  if (!res.ok) return [];
  const data = await safeParseJson<{ sessions?: ExamSessionDoc[] }>(res).catch(() => ({
    sessions: [],
  }));
  return Array.isArray(data?.sessions) ? data.sessions : [];
}

export async function deleteLocalSession(sessionKey: string, token: string): Promise<void> {
  const res = await fetch(`/api/local/sessions/${encodeURIComponent(sessionKey)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = await safeParseJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
    throw new Error(data?.error || 'Failed to delete in-progress session.');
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
    if (res.status === 403) {
      return null;
    }
  } catch {
    // ignore and check fallback
  }

  if (examId === 'question-bank') {
    return getBundledQuestionBankExam();
  }
  if (examId === 'excel-and-word') {
    return getBundledExcelAndWordExam();
  }
  if (examId === 'email-etiquette-part-1') {
    return getBundledEmailEtiquettePart1Exam();
  }
  if (examId === 'email-etiquette-part-2') {
    return getBundledEmailEtiquettePart2Exam();
  }
  if (examId === 'additional-question-part-1') {
    return getBundledAdditionalQuestionPart1Exam();
  }
  if (examId === 'additional-question-part-2') {
    return getBundledAdditionalQuestionPart2Exam();
  }
  if (examId === 'additional-question-part-3') {
    return getBundledAdditionalQuestionPart3Exam();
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
  if (!res.ok) return [];
  const data = await safeParseJson<{ trainees?: TraineeRecord[] }>(res).catch(() => ({
    trainees: [],
  }));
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
