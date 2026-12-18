import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { PDFDocument } from 'pdf-lib';
import readXlsxFile from 'read-excel-file/node';
import writeXlsxFile from 'write-excel-file/node';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const MAX_PDF_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_SPREADSHEET_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_SPREADSHEET_SHEETS = 30;
const MAX_SPREADSHEET_ROWS = 2000;
const MAX_PDF_PAGES = 40;
const CHUNK_SIZE = 4;
const CHUNK_OVERLAP = 1;

const SAMPLE_PDF_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/21db19be-9e88-43e5-8f4a-7c30355b871b1796872683259_02c467bf.pdf'
);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const SEED_EXAM_PATH = path.resolve(DATA_DIR, 'question-bank-seed.json');
const FALLBACK_SEED_PATH = path.resolve(process.cwd(), 'src/data/question-bank-seed.json');
const EXCEL_WORD_SEED_PATH = path.resolve(DATA_DIR, 'excel-and-word-seed.json');
const FALLBACK_EXCEL_WORD_SEED_PATH = path.resolve(
  process.cwd(),
  'src/data/excel-and-word-seed.json'
);
const EMAIL_P1_SEED_PATH = path.resolve(DATA_DIR, 'email-etiquette-part-1-seed.json');
const FALLBACK_EMAIL_P1_SEED_PATH = path.resolve(
  process.cwd(),
  'src/data/email-etiquette-part-1-seed.json'
);
const EMAIL_P2_SEED_PATH = path.resolve(DATA_DIR, 'email-etiquette-part-2-seed.json');
const FALLBACK_EMAIL_P2_SEED_PATH = path.resolve(
  process.cwd(),
  'src/data/email-etiquette-part-2-seed.json'
);
const ADDQ_P1_SEED_PATH = path.resolve(DATA_DIR, 'additional-question-part-1-seed.json');
const FALLBACK_ADDQ_P1_SEED_PATH = path.resolve(
  process.cwd(),
  'src/data/additional-question-part-1-seed.json'
);
const ADDQ_P2_SEED_PATH = path.resolve(DATA_DIR, 'additional-question-part-2-seed.json');
const FALLBACK_ADDQ_P2_SEED_PATH = path.resolve(
  process.cwd(),
  'src/data/additional-question-part-2-seed.json'
);
const ADDQ_P3_SEED_PATH = path.resolve(DATA_DIR, 'additional-question-part-3-seed.json');
const FALLBACK_ADDQ_P3_SEED_PATH = path.resolve(
  process.cwd(),
  'src/data/additional-question-part-3-seed.json'
);
const LOCAL_EXAMS_PATH = path.resolve(DATA_DIR, 'local-exams.json');
const LOCAL_SUBMISSIONS_PATH = path.resolve(DATA_DIR, 'local-submissions.json');
const LOCAL_SESSIONS_PATH = path.resolve(DATA_DIR, 'local-sessions.json');
const TRAINEES_SEED_PATH = path.resolve(DATA_DIR, 'trainees-seed.json');
const LOCAL_TRAINEES_PATH = path.resolve(DATA_DIR, 'local-trainees.json');
const ADMIN_AUTH_PATH = path.resolve(DATA_DIR, 'admin-auth.json');
const ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_ACTIVE_SESSIONS = 1000;
const MAX_TRAINEES = 2000;

interface ServerTraineeRecord {
  id: string;
  name: string;
  fatherName: string;
  email: string;
  designation: string;
  mobile: string;
  isSeeded?: boolean;
}

// Lightweight per-IP rate limiter for trainee login (max 60 attempts/minute)
const traineeLoginRateMap = new Map<string, { count: number; resetAt: number }>();

function checkTraineeLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = traineeLoginRateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    traineeLoginRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 60) {
    return false;
  }
  entry.count += 1;
  return true;
}

function normalizeTraineeEmail(raw: string): string {
  return String(raw ?? '').trim().toLowerCase();
}

function normalizeTraineeMobile(raw: string): string {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits;
}

function loadSeededTrainees(): ServerTraineeRecord[] {
  try {
    if (!fs.existsSync(TRAINEES_SEED_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(TRAINEES_SEED_PATH, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t) => t && typeof t.name === 'string' && typeof t.mobile === 'string')
      .map((t) => ({
        id: String(t.id ?? '').trim(),
        name: String(t.name ?? '').trim(),
        fatherName: String(t.fatherName ?? '').trim(),
        email: String(t.email ?? '').trim(),
        designation: String(t.designation ?? 'MEO').trim() || 'MEO',
        mobile: normalizeTraineeMobile(String(t.mobile ?? '')),
        isSeeded: true,
      }));
  } catch {
    return [];
  }
}

function readCustomTrainees(): ServerTraineeRecord[] {
  try {
    if (!fs.existsSync(LOCAL_TRAINEES_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(LOCAL_TRAINEES_PATH, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string')
      .map((t) => ({
        id: String(t.id).trim(),
        name: String(t.name).trim(),
        fatherName: String(t.fatherName ?? '').trim(),
        email: String(t.email ?? '').trim(),
        designation: String(t.designation ?? 'MEO').trim() || 'MEO',
        mobile: normalizeTraineeMobile(String(t.mobile ?? '')),
        isSeeded: false,
      }));
  } catch {
    return [];
  }
}

function writeCustomTrainees(list: ServerTraineeRecord[]): void {
  ensureDataDir();
  const payload = list.map(({ isSeeded: _s, ...rest }) => rest);
  fs.writeFileSync(LOCAL_TRAINEES_PATH, JSON.stringify(payload, null, 2), 'utf8');
}

function loadAllTrainees(): ServerTraineeRecord[] {
  const seeded = loadSeededTrainees();
  const custom = readCustomTrainees();
  const seenIds = new Set(seeded.map((t) => t.id));
  const merged = [...seeded];
  for (const c of custom) {
    if (!seenIds.has(c.id)) {
      seenIds.add(c.id);
      merged.push(c);
    }
  }
  return merged;
}

function findTraineeByIdentifier(identifier: string): ServerTraineeRecord | null {
  const trimmed = identifier.trim();
  if (!trimmed || trimmed.length > 120) return null;
  const all = loadAllTrainees();

  if (trimmed.includes('@')) {
    const normEmail = normalizeTraineeEmail(trimmed);
    return all.find((t) => normalizeTraineeEmail(t.email) === normEmail) ?? null;
  }

  const normMobile = normalizeTraineeMobile(trimmed);
  if (normMobile.length === 10) {
    return all.find((t) => normalizeTraineeMobile(t.mobile) === normMobile) ?? null;
  }

  return null;
}

// In-memory admin session store (token -> expiryMs)
const adminSessions = new Map<string, number>();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface ExtractedQuestionRaw {
  sourceNumber?: number;
  text: string;
  options: string[];
  correctIndex: number;
}

interface ExtractedChunkResult {
  suggestedTitle?: string;
  suggestedSubject?: string;
  detectedMode?: string;
  questions: ExtractedQuestionRaw[];
}

interface MCQQuestion {
  id: string;
  text: string;
  options: string[];
  correctIndex: number;
}

interface LocalExamRecord {
  id: string;
  title: string;
  subject: string;
  description: string;
  ownerId: string;
  ownerName: string;
  durationMinutes: number;
  passingPercent: number;
  marksPerQuestion: number;
  negativeMarking: number;
  shuffleQuestions: boolean;
  showResultBreakdown: boolean;
  isPublished: boolean;
  questionCount: number;
  questions: MCQQuestion[];
  createdAtMs: number;
  updatedAtMs: number;
}

interface LocalSubmissionRecord {
  id: string;
  examId: string;
  examTitle: string;
  examOwnerId: string;
  studentName: string;
  studentRollNo: string;
  totalQuestions: number;
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  score: number;
  maxScore: number;
  percentage: number;
  passed: boolean;
  timeTakenSeconds: number;
  answers: number[];
  submittedAtMs: number;
}

interface LocalExamSessionRecord {
  sessionKey: string;
  examId: string;
  examTitle: string;
  examSubject: string;
  examOwnerId: string;
  studentName: string;
  studentRollNo: string;
  totalQuestions: number;
  questionOrder: number[];
  savedAnswers: number[];
  visitedIndices: number[];
  markedIndices: number[];
  currentSlot: number;
  pendingOption: number;
  remainingSeconds: number;
  durationSeconds: number;
  answeredCount: number;
  markedCount: number;
  visitedCount: number;
  startedAtMs: number;
  lastUpdatedAtMs: number;
}

interface AdminAuthFile {
  salt: string;
  hash: string;
  claimedAtMs: number;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function getLanIpv4Addresses(): string[] {
  const nets = os.networkInterfaces();
  const addresses: string[] = [];
  for (const name of Object.keys(nets)) {
    const entries = nets[name] ?? [];
    for (const net of entries) {
      if (
        net.family === 'IPv4' &&
        !net.internal &&
        !net.address.startsWith('169.254.')
      ) {
        addresses.push(net.address);
      }
    }
  }
  return addresses;
}

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE ?? '').trim();
}

function readAdminAuthFile(): AdminAuthFile | null {
  if (!fs.existsSync(ADMIN_AUTH_PATH)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(ADMIN_AUTH_PATH, 'utf8'));
    if (typeof parsed?.salt === 'string' && typeof parsed?.hash === 'string') {
      return parsed as AdminAuthFile;
    }
  } catch {
    // ignore corrupt file
  }
  return null;
}

function issueAdminToken(): string {
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

function verifyBearerToken(req: express.Request): boolean {
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;
  const expiry = adminSessions.get(token);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

function requireAdminAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (!verifyBearerToken(req)) {
    return res.status(401).json({ error: 'Admin sign-in required.' });
  }
  next();
}

interface SeededExamDefinition {
  id: string;
  primaryPath: string;
  fallbackPath: string;
  defaultTitle: string;
  defaultSubject: string;
  description: string;
  durationMinutes: number;
  createdAtMs: number;
}

const SEEDED_EXAM_DEFS: SeededExamDefinition[] = [
  {
    id: 'question-bank',
    primaryPath: SEED_EXAM_PATH,
    fallbackPath: FALLBACK_SEED_PATH,
    defaultTitle: 'Question Bank - Additional Type Questions',
    defaultSubject: 'Module 1 - Computer Fundamentals & MS Office',
    description:
      'Objective CBT test generated from Question Bank - Additional Type Questions PDF (104 MCQs). Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 90,
    createdAtMs: 1765300000000,
  },
  {
    id: 'excel-and-word',
    primaryPath: EXCEL_WORD_SEED_PATH,
    fallbackPath: FALLBACK_EXCEL_WORD_SEED_PATH,
    defaultTitle: 'Question Bank - Excel and Word',
    defaultSubject: 'Module 2 - Excel and Word',
    description:
      'Separate objective CBT test for Question Bank - Excel and Word (151 MCQs). Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    createdAtMs: 1765400000000,
  },
  {
    id: 'email-etiquette-part-1',
    primaryPath: EMAIL_P1_SEED_PATH,
    fallbackPath: FALLBACK_EMAIL_P1_SEED_PATH,
    defaultTitle: 'Question Bank - Email Etiquette and Best Practices (Part 1)',
    defaultSubject: 'Module 3 - Email Etiquette (Part 1)',
    description:
      'Separate objective CBT test — Part 1 (Questions 1–161) of Question Bank - Email Etiquette and Best Practices. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    createdAtMs: 1765500000000,
  },
  {
    id: 'email-etiquette-part-2',
    primaryPath: EMAIL_P2_SEED_PATH,
    fallbackPath: FALLBACK_EMAIL_P2_SEED_PATH,
    defaultTitle: 'Question Bank - Email Etiquette and Best Practices (Part 2)',
    defaultSubject: 'Module 4 - Email Etiquette (Part 2)',
    description:
      'Separate objective CBT test — Part 2 (Questions 162–322) of Question Bank - Email Etiquette and Best Practices. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    createdAtMs: 1765600000000,
  },
  {
    id: 'additional-question-part-1',
    primaryPath: ADDQ_P1_SEED_PATH,
    fallbackPath: FALLBACK_ADDQ_P1_SEED_PATH,
    defaultTitle: 'Question Bank - Additional Question (Part 1)',
    defaultSubject: 'Module 5 - Additional Question (Part 1)',
    description:
      'Separate objective CBT test — Part 1 (Questions 1–137) of Question Bank - Additional Question. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    createdAtMs: 1765700000000,
  },
  {
    id: 'additional-question-part-2',
    primaryPath: ADDQ_P2_SEED_PATH,
    fallbackPath: FALLBACK_ADDQ_P2_SEED_PATH,
    defaultTitle: 'Question Bank - Additional Question (Part 2)',
    defaultSubject: 'Module 6 - Additional Question (Part 2)',
    description:
      'Separate objective CBT test — Part 2 (Questions 138–274) of Question Bank - Additional Question. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    createdAtMs: 1765800000000,
  },
  {
    id: 'additional-question-part-3',
    primaryPath: ADDQ_P3_SEED_PATH,
    fallbackPath: FALLBACK_ADDQ_P3_SEED_PATH,
    defaultTitle: 'Question Bank - Additional Question (Part 3)',
    defaultSubject: 'Module 7 - Additional Question (Part 3)',
    description:
      'Separate objective CBT test — Part 3 (Questions 275–410) of Question Bank - Additional Question. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 120,
    createdAtMs: 1765900000000,
  },
];

function loadSeededExamByDef(def: SeededExamDefinition): LocalExamRecord | null {
  const seedFile = fs.existsSync(def.primaryPath)
    ? def.primaryPath
    : fs.existsSync(def.fallbackPath)
    ? def.fallbackPath
    : null;
  if (!seedFile) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
    const questions: MCQQuestion[] = Array.isArray(raw.questions) ? raw.questions : [];
    if (questions.length === 0) return null;
    return {
      id: def.id,
      title: String(raw.title || def.defaultTitle).slice(0, 200),
      subject: String(raw.subject || def.defaultSubject).slice(0, 120),
      description: def.description,
      ownerId: 'local_host',
      ownerName: 'ExamDesk Local',
      durationMinutes: def.durationMinutes,
      passingPercent: 40,
      marksPerQuestion: 1,
      negativeMarking: 0,
      shuffleQuestions: false,
      showResultBreakdown: true,
      isPublished: true,
      questionCount: questions.length,
      questions,
      createdAtMs: def.createdAtMs,
      updatedAtMs: def.createdAtMs,
    };
  } catch (err) {
    console.error(`[seed-exam load error: ${def.id}]`, err);
    return null;
  }
}

function loadSeededExam(): LocalExamRecord | null {
  return loadSeededExamByDef(SEEDED_EXAM_DEFS[0]);
}

function loadAllSeededExams(): LocalExamRecord[] {
  const loaded: LocalExamRecord[] = [];
  for (const def of SEEDED_EXAM_DEFS) {
    const exam = loadSeededExamByDef(def);
    if (exam) loaded.push(exam);
  }
  return loaded;
}

function readCustomLocalExams(): LocalExamRecord[] {
  if (!fs.existsSync(LOCAL_EXAMS_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCAL_EXAMS_PATH, 'utf8'));
    return Array.isArray(parsed) ? (parsed as LocalExamRecord[]) : [];
  } catch {
    return [];
  }
}

function writeCustomLocalExams(items: LocalExamRecord[]): void {
  ensureDataDir();
  fs.writeFileSync(LOCAL_EXAMS_PATH, JSON.stringify(items, null, 2), 'utf8');
}

function getAllLocalExams(): LocalExamRecord[] {
  const custom = readCustomLocalExams();
  const customIds = new Set(custom.map((e) => e.id));
  const seededMissing = loadAllSeededExams().filter((s) => !customIds.has(s.id));
  const combined = [...custom, ...seededMissing];
  combined.sort((a, b) => b.createdAtMs - a.createdAtMs);
  return combined;
}

function findLocalExamById(examId: string): LocalExamRecord | null {
  const custom = readCustomLocalExams();
  const foundCustom = custom.find((e) => e.id === examId);
  if (foundCustom) return foundCustom;
  const def = SEEDED_EXAM_DEFS.find((d) => d.id === examId);
  if (def) {
    return loadSeededExamByDef(def);
  }
  return null;
}

function readLocalSubmissions(): LocalSubmissionRecord[] {
  if (!fs.existsSync(LOCAL_SUBMISSIONS_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCAL_SUBMISSIONS_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalSubmissions(items: LocalSubmissionRecord[]): void {
  ensureDataDir();
  fs.writeFileSync(LOCAL_SUBMISSIONS_PATH, JSON.stringify(items.slice(0, 1000), null, 2), 'utf8');
}

function normalizeIdentityPart(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

function buildExamSessionKey(examId: string, studentName: string, studentRollNo: string): string {
  const payload = `${examId}\0${normalizeIdentityPart(studentName)}\0${normalizeIdentityPart(studentRollNo)}`;
  const digest = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24);
  return `sess_${digest}`;
}

function readLocalSessions(): LocalExamSessionRecord[] {
  if (!fs.existsSync(LOCAL_SESSIONS_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCAL_SESSIONS_PATH, 'utf8'));
    return Array.isArray(parsed) ? (parsed as LocalExamSessionRecord[]) : [];
  } catch {
    return [];
  }
}

function writeLocalSessions(items: LocalExamSessionRecord[]): void {
  ensureDataDir();
  fs.writeFileSync(
    LOCAL_SESSIONS_PATH,
    JSON.stringify(items.slice(0, MAX_ACTIVE_SESSIONS), null, 2),
    'utf8'
  );
}

function deleteSessionByKey(sessionKey: string): boolean {
  const existing = readLocalSessions();
  const next = existing.filter((s) => s.sessionKey !== sessionKey);
  if (next.length !== existing.length) {
    writeLocalSessions(next);
    return true;
  }
  return false;
}

function buildSanitizedSessionRecord(
  exam: LocalExamRecord,
  sessionKey: string,
  studentName: string,
  studentRollNo: string,
  body: Record<string, unknown>,
  existing?: LocalExamSessionRecord | null
): LocalExamSessionRecord {
  const totalQuestions = exam.questions.length;
  const durationSeconds = exam.durationMinutes * 60;

  let questionOrder: number[];
  if (
    Array.isArray(body.questionOrder) &&
    body.questionOrder.length === totalQuestions &&
    body.questionOrder.every(
      (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < totalQuestions
    )
  ) {
    questionOrder = body.questionOrder as number[];
  } else if (existing && existing.questionOrder.length === totalQuestions) {
    questionOrder = existing.questionOrder;
  } else {
    questionOrder = Array.from({ length: totalQuestions }, (_, i) => i);
  }

  const rawAnswers = Array.isArray(body.savedAnswers) ? body.savedAnswers : existing?.savedAnswers ?? [];
  const savedAnswers: number[] = Array.from({ length: totalQuestions }, (_, idx) => {
    const val = Number(rawAnswers[idx]);
    return Number.isInteger(val) && val >= -1 && val <= 10 ? val : -1;
  });

  const sanitizeIndexList = (raw: unknown, fallback: number[]): number[] => {
    const src = Array.isArray(raw) ? raw : fallback;
    const seen = new Set<number>();
    for (const item of src) {
      const n = Number(item);
      if (Number.isInteger(n) && n >= 0 && n < totalQuestions) {
        seen.add(n);
      }
    }
    return Array.from(seen);
  };

  const visitedIndices = sanitizeIndexList(body.visitedIndices, existing?.visitedIndices ?? []);
  const markedIndices = sanitizeIndexList(body.markedIndices, existing?.markedIndices ?? []);

  const currentSlotRaw =
    body.currentSlot !== undefined ? Number(body.currentSlot) : existing?.currentSlot ?? 0;
  const currentSlot = Math.round(clamp(currentSlotRaw, 0, Math.max(0, totalQuestions - 1)));

  const pendingRaw =
    body.pendingOption !== undefined ? Number(body.pendingOption) : existing?.pendingOption ?? -1;
  const pendingOption =
    Number.isInteger(pendingRaw) && pendingRaw >= -1 && pendingRaw <= 10 ? pendingRaw : -1;

  const remainingRaw =
    body.remainingSeconds !== undefined
      ? Number(body.remainingSeconds)
      : existing?.remainingSeconds ?? durationSeconds;
  const remainingSeconds = Math.round(clamp(remainingRaw, 0, durationSeconds));

  const markedSet = new Set(markedIndices);
  const visitedSet = new Set(visitedIndices);
  let answeredCount = 0;
  let markedCount = 0;
  let visitedCount = 0;
  for (let i = 0; i < totalQuestions; i++) {
    if (markedSet.has(i)) markedCount++;
    else if (savedAnswers[i] !== -1) answeredCount++;
    else if (visitedSet.has(i)) visitedCount++;
  }

  const now = Date.now();
  return {
    sessionKey,
    examId: exam.id,
    examTitle: exam.title,
    examSubject: exam.subject || 'General Module',
    examOwnerId: exam.ownerId,
    studentName,
    studentRollNo,
    totalQuestions,
    questionOrder,
    savedAnswers,
    visitedIndices,
    markedIndices,
    currentSlot,
    pendingOption,
    remainingSeconds,
    durationSeconds,
    answeredCount,
    markedCount,
    visitedCount,
    startedAtMs: existing?.startedAtMs ?? now,
    lastUpdatedAtMs: now,
  };
}

function gradeAndSaveLocalSubmission(
  exam: LocalExamRecord,
  studentName: string,
  studentRollNo: string,
  rawAnswers: unknown[],
  timeTakenSeconds: number
): LocalSubmissionRecord {
  const normalizedAnswers: number[] = exam.questions.map((_q, idx) => {
    const val = Number(rawAnswers[idx]);
    return Number.isInteger(val) && val >= -1 && val <= 10 ? val : -1;
  });

  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;

  exam.questions.forEach((q, idx) => {
    const chosen = normalizedAnswers[idx];
    if (chosen === -1) skippedCount++;
    else if (chosen === q.correctIndex) correctCount++;
    else wrongCount++;
  });

  const answeredCount = correctCount + wrongCount;
  const maxScore = Number((exam.questions.length * exam.marksPerQuestion).toFixed(2));
  const score = Number(
    (correctCount * exam.marksPerQuestion - wrongCount * exam.negativeMarking).toFixed(2)
  );
  const percentage = Number(
    Math.min(100, Math.max(0, maxScore > 0 ? (Math.max(0, score) / maxScore) * 100 : 0)).toFixed(1)
  );
  const passed = percentage >= exam.passingPercent;

  const record: LocalSubmissionRecord = {
    id: `sub_${crypto.randomBytes(4).toString('hex')}`,
    examId: exam.id,
    examTitle: exam.title,
    examOwnerId: exam.ownerId,
    studentName,
    studentRollNo,
    totalQuestions: exam.questions.length,
    answeredCount,
    correctCount,
    wrongCount,
    skippedCount,
    score,
    maxScore,
    percentage,
    passed,
    timeTakenSeconds,
    answers: normalizedAnswers,
    submittedAtMs: Date.now(),
  };

  // Automatically remove any in-progress Exam Process session for this student + exam
  const sessionKey = buildExamSessionKey(exam.id, studentName, studentRollNo);
  deleteSessionByKey(sessionKey);

  const existing = readLocalSubmissions();
  writeLocalSubmissions([record, ...existing]);
  return record;
}

function sanitizeQuestionsInput(rawQuestions: unknown): MCQQuestion[] {
  if (!Array.isArray(rawQuestions)) return [];
  return rawQuestions.slice(0, 300).map((item, idx) => {
    const q = item as Partial<MCQQuestion>;
    const opts = (Array.isArray(q.options) ? q.options : [])
      .map((o) => String(o ?? '').trim().slice(0, 300))
      .filter(Boolean)
      .slice(0, 6);
    const safeOpts = opts.length >= 2 ? opts : ['Option A', 'Option B'];
    const correctIndex =
      typeof q.correctIndex === 'number' &&
      Number.isInteger(q.correctIndex) &&
      q.correctIndex >= 0 &&
      q.correctIndex < safeOpts.length
        ? q.correctIndex
        : 0;
    return {
      id: `q_${idx + 1}`,
      text: String(q.text ?? '').trim().slice(0, 800) || `Question ${idx + 1}`,
      options: safeOpts,
      correctIndex,
    };
  });
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add GEMINI_API_KEY in your local .env file (or AI Studio Secrets) and restart the server.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// --- Excel (.xlsx) & CSV Spreadsheet Importer with Module Splitting ---

function normalizeHeaderKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function extractExcelCellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (part && typeof part === 'object' ? String((part as Record<string, unknown>).text ?? '') : ''))
        .join('')
        .trim();
    }
    if ('result' in obj && obj.result !== undefined && obj.result !== null) {
      return extractExcelCellText(obj.result);
    }
    if ('text' in obj && typeof obj.text === 'string') {
      return obj.text.trim();
    }
    if ('hyperlink' in obj && typeof obj.hyperlink === 'string') {
      return obj.hyperlink.trim();
    }
  }
  return String(value).trim();
}

function parseCsvRows(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleaned[i + 1] === '\n') i++;
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
      if (rows.length >= MAX_SPREADSHEET_ROWS) break;
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((cell) => cell.length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

function resolveCorrectOptionIndex(rawAnswer: string, options: string[]): number {
  const trimmed = rawAnswer.trim();
  if (!trimmed || options.length === 0) return 0;

  // Match exact or case-insensitive option text first when answer is longer than a short label
  const lower = trimmed.toLowerCase();
  const textMatch = options.findIndex((opt) => opt.trim().toLowerCase() === lower);
  if (textMatch !== -1) return textMatch;

  // Match letter indicators: A, (A), A., A), Option A, Opt A, Answer: B
  const letterMatch = trimmed.match(/^(?:option|opt|ans|answer)?[\s:.\-()]*([a-f])[\s).:\]]*$/i);
  if (letterMatch) {
    const idx = letterMatch[1].toUpperCase().charCodeAt(0) - 65;
    if (idx >= 0 && idx < options.length) return idx;
  }

  // Match 1-based numeric indicators: 1, 2, 3, 4, Option 2
  const numMatch = trimmed.match(/^(?:option|opt|ans|answer)?[\s:.\-()]*([1-6])[\s).:\]]*$/i);
  if (numMatch) {
    const idx = Number(numMatch[1]) - 1;
    if (idx >= 0 && idx < options.length) return idx;
  }

  // Partial normalized text fallback (strips leading A)/1. prefix if user pasted "B) DBMS")
  const stripped = trimmed.replace(/^(?:\(?[a-f1-6]\)?[.):\-]\s+)/i, '').trim().toLowerCase();
  if (stripped) {
    const strippedMatch = options.findIndex((opt) => opt.trim().toLowerCase() === stripped);
    if (strippedMatch !== -1) return strippedMatch;
  }

  return 0;
}

interface ColumnMap {
  headerRowIndex: number;
  moduleCol: number;
  questionCol: number;
  optionCols: number[];
  answerCol: number;
}

const MODULE_HEADERS = new Set([
  'module',
  'modulename',
  'questionmodule',
  'subject',
  'topic',
  'unit',
  'chapter',
  'section',
  'category',
  'paper',
  'exammodule',
]);

const QUESTION_HEADERS = new Set([
  'question',
  'questiontext',
  'questions',
  'q',
  'qtext',
  'stem',
  'prompt',
  'problem',
  'sawal',
  'prashn',
]);

const OPTION_HEADER_SLOTS: Array<Set<string>> = [
  new Set(['optiona', 'opta', 'option1', 'opt1', 'a', 'choicea', 'choice1', 'answera']),
  new Set(['optionb', 'optb', 'option2', 'opt2', 'b', 'choiceb', 'choice2', 'answerb']),
  new Set(['optionc', 'optc', 'option3', 'opt3', 'c', 'choicec', 'choice3', 'answerc']),
  new Set(['optiond', 'optd', 'option4', 'opt4', 'd', 'choiced', 'choice4', 'answerd']),
  new Set(['optione', 'opte', 'option5', 'opt5', 'e', 'choicee', 'choice5']),
  new Set(['optionf', 'optf', 'option6', 'opt6', 'f', 'choicef', 'choice6']),
];

const ANSWER_HEADERS = new Set([
  'correctanswer',
  'correct',
  'answer',
  'ans',
  'correctoption',
  'rightanswer',
  'key',
  'answerkey',
  'solution',
  'correctans',
]);

function detectColumns(rows: string[][]): ColumnMap | null {
  const scanLimit = Math.min(rows.length, 6);
  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r];
    let moduleCol = -1;
    let questionCol = -1;
    let answerCol = -1;
    const optionCols: number[] = [];

    for (let c = 0; c < row.length; c++) {
      const key = normalizeHeaderKey(row[c] ?? '');
      if (!key) continue;
      if (moduleCol === -1 && MODULE_HEADERS.has(key)) {
        moduleCol = c;
      } else if (questionCol === -1 && QUESTION_HEADERS.has(key)) {
        questionCol = c;
      } else if (answerCol === -1 && ANSWER_HEADERS.has(key)) {
        answerCol = c;
      } else {
        for (let slot = 0; slot < OPTION_HEADER_SLOTS.length; slot++) {
          if (OPTION_HEADER_SLOTS[slot].has(key)) {
            optionCols[slot] = c;
            break;
          }
        }
      }
    }

    const validOptionCols = optionCols.filter((c) => typeof c === 'number' && c >= 0);
    if (questionCol !== -1 && validOptionCols.length >= 2) {
      return {
        headerRowIndex: r,
        moduleCol,
        questionCol,
        optionCols: validOptionCols,
        answerCol,
      };
    }
  }

  // Positional fallback when no header row is present
  const firstRow = rows.find((r) => r.filter(Boolean).length >= 4);
  if (!firstRow) return null;

  const colCount = firstRow.length;
  // [Module, Question, OptA, OptB, OptC, OptD, Answer]
  if (colCount >= 7) {
    const col0 = (firstRow[0] ?? '').trim();
    const isSerial = /^(?:q?\d+[.)]?)$/i.test(col0);
    if (isSerial) {
      return {
        headerRowIndex: -1,
        moduleCol: -1,
        questionCol: 1,
        optionCols: [2, 3, 4, 5],
        answerCol: 6,
      };
    }
    return {
      headerRowIndex: -1,
      moduleCol: 0,
      questionCol: 1,
      optionCols: [2, 3, 4, 5],
      answerCol: 6,
    };
  }
  // [Question, OptA, OptB, OptC, OptD, Answer]
  if (colCount >= 6) {
    return {
      headerRowIndex: -1,
      moduleCol: -1,
      questionCol: 0,
      optionCols: [1, 2, 3, 4],
      answerCol: 5,
    };
  }
  // [Question, OptA, OptB, OptC, OptD]
  if (colCount >= 5) {
    return {
      headerRowIndex: -1,
      moduleCol: -1,
      questionCol: 0,
      optionCols: [1, 2, 3, 4],
      answerCol: -1,
    };
  }

  return null;
}

function isGenericSheetName(name: string): boolean {
  return /^(?:sheet\s*\d*|worksheet\s*\d*|data|questions|question_bank_template)$/i.test(
    name.trim()
  );
}

interface SpreadsheetModuleGroup {
  moduleName: string;
  questions: MCQQuestion[];
}

async function parseSpreadsheetBuffer(
  buffer: Buffer,
  fileName: string
): Promise<{
  fileName: string;
  totalQuestions: number;
  skippedRows: number;
  modules: SpreadsheetModuleGroup[];
}> {
  const baseFileName =
    fileName
      .replace(/\.(xlsx|xls|csv)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim()
      .slice(0, 100) || 'General Module';

  const sheetDataList: Array<{ sheetName: string; rows: string[][] }> = [];
  const lowerName = fileName.toLowerCase();

  if (lowerName.endsWith('.csv')) {
    const text = buffer.toString('utf8');
    sheetDataList.push({ sheetName: baseFileName, rows: parseCsvRows(text) });
  } else {
    const worksheets = (await readXlsxFile(buffer)).slice(0, MAX_SPREADSHEET_SHEETS);

    for (const ws of worksheets) {
      const rows: string[][] = [];
      for (const rawRow of ws.data) {
        if (rows.length >= MAX_SPREADSHEET_ROWS) break;
        const cells = rawRow
          .slice(0, 20)
          .map((cell) => extractExcelCellText(cell));
        if (cells.some((cell) => cell.length > 0)) {
          rows.push(cells);
        }
      }
      if (rows.length > 0) {
        sheetDataList.push({ sheetName: String(ws.sheet || '').trim() || baseFileName, rows });
      }
    }
  }

  const moduleBuckets = new Map<string, MCQQuestion[]>();
  const multiSheet = sheetDataList.length > 1;
  let skippedRows = 0;

  for (const sheet of sheetDataList) {
    const colMap = detectColumns(sheet.rows);
    if (!colMap) {
      skippedRows += sheet.rows.length;
      continue;
    }

    const defaultModuleName =
      multiSheet || !isGenericSheetName(sheet.sheetName) ? sheet.sheetName : baseFileName;

    for (let r = colMap.headerRowIndex + 1; r < sheet.rows.length; r++) {
      const row = sheet.rows[r];
      const questionText = cleanQuestionText(row[colMap.questionCol] ?? '').slice(0, 800);
      const options = colMap.optionCols
        .map((c) => cleanOptionText(row[c] ?? '').slice(0, 300))
        .filter(Boolean)
        .slice(0, 6);

      if (!questionText || options.length < 2) {
        skippedRows++;
        continue;
      }

      const rawAnswer = colMap.answerCol >= 0 ? (row[colMap.answerCol] ?? '') : '';
      const correctIndex = resolveCorrectOptionIndex(rawAnswer, options);

      const rawModule =
        colMap.moduleCol >= 0 ? (row[colMap.moduleCol] ?? '').trim() : '';
      const moduleName = (rawModule || defaultModuleName).slice(0, 120) || 'General Module';

      const bucket = moduleBuckets.get(moduleName) ?? [];
      if (bucket.length < 300) {
        bucket.push({
          id: `q_${bucket.length + 1}`,
          text: questionText,
          options,
          correctIndex,
        });
        moduleBuckets.set(moduleName, bucket);
      }
    }
  }

  const modules: SpreadsheetModuleGroup[] = Array.from(moduleBuckets.entries()).map(
    ([moduleName, questions]) => ({
      moduleName,
      questions,
    })
  );

  const totalQuestions = modules.reduce((sum, m) => sum + m.questions.length, 0);

  return {
    fileName,
    totalQuestions,
    skippedRows,
    modules,
  };
}

async function createTemplateWorkbookBuffer(): Promise<Buffer> {
  const headerRow = [
    { value: 'Module', fontWeight: 'bold' as const },
    { value: 'Question', fontWeight: 'bold' as const },
    { value: 'Option A', fontWeight: 'bold' as const },
    { value: 'Option B', fontWeight: 'bold' as const },
    { value: 'Option C', fontWeight: 'bold' as const },
    { value: 'Option D', fontWeight: 'bold' as const },
    { value: 'Correct Answer', fontWeight: 'bold' as const },
  ];

  const dataRows = [
    [
      { type: String, value: 'Module 1 - MS Word' },
      { type: String, value: 'Which shortcut key is used to save a document in MS Word?' },
      { type: String, value: 'Ctrl + P' },
      { type: String, value: 'Ctrl + S' },
      { type: String, value: 'Ctrl + C' },
      { type: String, value: 'Ctrl + V' },
      { type: String, value: 'B' },
    ],
    [
      { type: String, value: 'Module 1 - MS Word' },
      { type: String, value: 'What is the default file extension of a modern MS Word document?' },
      { type: String, value: '.docx' },
      { type: String, value: '.xlsx' },
      { type: String, value: '.pptx' },
      { type: String, value: '.pdf' },
      { type: String, value: 'A' },
    ],
    [
      { type: String, value: 'Module 2 - MS Excel' },
      { type: String, value: 'Every formula in MS Excel must begin with which symbol?' },
      { type: String, value: '#' },
      { type: String, value: '@' },
      { type: String, value: '=' },
      { type: String, value: '$' },
      { type: String, value: 'C' },
    ],
    [
      { type: String, value: 'Module 2 - MS Excel' },
      { type: String, value: 'Which Excel function calculates the arithmetic mean of a range?' },
      { type: String, value: 'SUM()' },
      { type: String, value: 'COUNT()' },
      { type: String, value: 'MAX()' },
      { type: String, value: 'AVERAGE()' },
      { type: String, value: 'D' },
    ],
  ];

  return writeXlsxFile([headerRow, ...dataRows], {
    sheet: 'Question_Modules',
    columns: [
      { width: 24 },
      { width: 48 },
      { width: 20 },
      { width: 20 },
      { width: 20 },
      { width: 20 },
      { width: 16 },
    ],
  }).toBuffer();
}

function isPdfBuffer(buf: Buffer): boolean {
  if (buf.length < 5) return false;
  const header = buf.subarray(0, 5).toString('ascii');
  return header === '%PDF-';
}

function buildPageChunks(totalPages: number): Array<{ start: number; end: number }> {
  if (totalPages <= CHUNK_SIZE) {
    return [{ start: 0, end: totalPages - 1 }];
  }
  const chunks: Array<{ start: number; end: number }> = [];
  const step = Math.max(1, CHUNK_SIZE - CHUNK_OVERLAP);
  for (let start = 0; start < totalPages; start += step) {
    const end = Math.min(totalPages - 1, start + CHUNK_SIZE - 1);
    chunks.push({ start, end });
    if (end >= totalPages - 1) break;
  }
  return chunks;
}

async function createSubPdfBase64(
  sourceDoc: PDFDocument,
  startPage: number,
  endPage: number
): Promise<string> {
  const subDoc = await PDFDocument.create();
  const pageIndices: number[] = [];
  for (let i = startPage; i <= endPage; i++) {
    pageIndices.push(i);
  }
  const copiedPages = await subDoc.copyPages(sourceDoc, pageIndices);
  for (const page of copiedPages) {
    subDoc.addPage(page);
  }
  const bytes = await subDoc.save();
  return Buffer.from(bytes).toString('base64');
}

async function extractChunkWithRetry(
  ai: GoogleGenAI,
  pdfBase64: string,
  chunkIndex: number,
  totalChunks: number,
  startPage: number,
  endPage: number,
  mode: 'auto' | 'extract' | 'generate',
  targetQuestionsForChunk: number | null
): Promise<ExtractedChunkResult> {
  const modeGuidance =
    mode === 'generate'
      ? `Generate ${targetQuestionsForChunk ?? 10} crisp, non-trivial multiple-choice questions (4 options each) directly from the study material in these pages.`
      : mode === 'extract'
      ? `These pages come from a Question Bank PDF. Extract EVERY complete multiple-choice question visible on pages ${startPage + 1} to ${endPage + 1}.`
      : `Inspect pages ${startPage + 1} to ${endPage + 1} carefully:
- If the pages already contain Multiple Choice Questions (such as a Question Bank), extract EVERY complete MCQ verbatim (do not skip any complete question).
- Pay VERY close visual attention to highlighted bars (for example pink, red, green, or yellow background highlights behind an option), bold text, checkmarks, or answer keys — the visually highlighted/marked option IS the correct answer (correctIndex).
- If no option is visually highlighted or marked for a question, determine the factually accurate correct option.
- If the pages are study notes, chapters, or textbook prose without pre-written MCQs, auto-generate ${targetQuestionsForChunk ?? 8} clear, well-structured 4-option MCQs from the content.`;

  const prompt = `You are an expert exam digitization engine processing chunk ${chunkIndex + 1} of ${totalChunks} (pages ${startPage + 1}–${endPage + 1}).

${modeGuidance}

STRICT RULES:
1. Only include COMPLETE questions that have both a question stem AND at least 2 options (normally 4 options). If a question is cut off at the top or bottom edge of the chunk without all its options, omit that partial fragment (an overlapping chunk will capture it completely).
2. Cleanly remove option prefixes like "1.", "2.", "A.", "B)", etc. from each option string so only the clean option text remains.
3. Cleanly remove "Question 12:" prefixes from the question text, and store the original integer question number in sourceNumber if present.
4. correctIndex MUST be a 0-based integer index into the options array (0 = first option, 1 = second option, 2 = third option, 3 = fourth option). Double-check visually which option row has a colored highlight bar!
5. Provide a concise suggestedTitle and suggestedSubject based on the document topic.`;

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: pdfBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestedTitle: { type: Type.STRING },
              suggestedSubject: { type: Type.STRING },
              detectedMode: { type: Type.STRING },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sourceNumber: { type: Type.INTEGER },
                    text: { type: Type.STRING },
                    options: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    correctIndex: { type: Type.INTEGER },
                  },
                  required: ['text', 'options', 'correctIndex'],
                },
              },
            },
            required: ['questions'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) throw new Error('Empty response from Gemini model');
      const parsed = JSON.parse(rawText) as ExtractedChunkResult;
      return {
        suggestedTitle: parsed.suggestedTitle,
        suggestedSubject: parsed.suggestedSubject,
        detectedMode: parsed.detectedMode,
        questions: Array.isArray(parsed.questions) ? parsed.questions : [],
      };
    } catch (err) {
      lastError = err;
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

function normalizeTextKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 72);
}

function cleanOptionText(opt: string): string {
  return opt.replace(/^\s*(?:\(?[1-6A-Fa-f]\)?[.):\-]\s+)/, '').trim();
}

function cleanQuestionText(text: string): string {
  return text
    .replace(/^\s*(?:Question|Q\.?)\s*\d+\s*[:.)\-]?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function processPdfBuffer(
  buffer: Buffer,
  mode: 'auto' | 'extract' | 'generate',
  requestedCount?: number
) {
  if (!isPdfBuffer(buffer)) {
    throw new Error('Invalid PDF file. Please upload a valid .pdf document.');
  }

  const ai = getGeminiClient();
  const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const totalPages = pdfDoc.getPageCount();
  if (totalPages === 0) throw new Error('The uploaded PDF contains zero pages.');

  const pagesToProcess = Math.min(totalPages, MAX_PDF_PAGES);
  const chunks = buildPageChunks(pagesToProcess);
  const targetPerChunk =
    mode === 'generate' && requestedCount
      ? Math.max(2, Math.ceil(requestedCount / chunks.length))
      : null;

  const results: ExtractedChunkResult[] = new Array(chunks.length);
  let cursor = 0;

  async function worker() {
    while (cursor < chunks.length) {
      const idx = cursor++;
      const chunk = chunks[idx];
      const base64 = await createSubPdfBase64(pdfDoc, chunk.start, chunk.end);
      results[idx] = await extractChunkWithRetry(
        ai,
        base64,
        idx,
        chunks.length,
        chunk.start,
        chunk.end,
        mode,
        targetPerChunk
      );
    }
  }

  await Promise.all(Array.from({ length: Math.min(3, chunks.length) }, () => worker()));

  let suggestedTitle = '';
  let suggestedSubject = '';
  let detectedMode = mode === 'generate' ? 'generated' : 'extracted';

  const seenByNumber = new Set<number>();
  const seenByText = new Set<string>();
  const merged: Array<{
    sourceNumber: number;
    order: number;
    text: string;
    options: string[];
    correctIndex: number;
  }> = [];

  let orderCounter = 0;

  for (const chunkRes of results) {
    if (!chunkRes) continue;
    if (!suggestedTitle && chunkRes.suggestedTitle) suggestedTitle = chunkRes.suggestedTitle.trim();
    if (!suggestedSubject && chunkRes.suggestedSubject) suggestedSubject = chunkRes.suggestedSubject.trim();
    if (chunkRes.detectedMode === 'generated') detectedMode = 'generated';

    for (const q of chunkRes.questions) {
      const cleanedText = cleanQuestionText(String(q.text ?? ''));
      const cleanedOptions = Array.isArray(q.options)
        ? q.options.map((o) => cleanOptionText(String(o ?? ''))).filter(Boolean).slice(0, 6)
        : [];
      if (!cleanedText || cleanedOptions.length < 2) continue;

      const sourceNum =
        typeof q.sourceNumber === 'number' && Number.isFinite(q.sourceNumber) && q.sourceNumber > 0
          ? Math.floor(q.sourceNumber)
          : 0;
      const textKey = normalizeTextKey(cleanedText);

      if (sourceNum > 0 && seenByNumber.has(sourceNum)) continue;
      if (textKey && seenByText.has(textKey)) continue;

      if (sourceNum > 0) seenByNumber.add(sourceNum);
      if (textKey) seenByText.add(textKey);

      const safeCorrect =
        typeof q.correctIndex === 'number' &&
        Number.isInteger(q.correctIndex) &&
        q.correctIndex >= 0 &&
        q.correctIndex < cleanedOptions.length
          ? q.correctIndex
          : 0;

      merged.push({
        sourceNumber: sourceNum,
        order: orderCounter++,
        text: cleanedText,
        options: cleanedOptions,
        correctIndex: safeCorrect,
      });
    }
  }

  const numberedCount = merged.filter((q) => q.sourceNumber > 0).length;
  if (numberedCount >= merged.length * 0.6) {
    merged.sort((a, b) =>
      a.sourceNumber > 0 && b.sourceNumber > 0 ? a.sourceNumber - b.sourceNumber : a.order - b.order
    );
  }

  const finalLimit =
    mode === 'generate' && requestedCount && requestedCount > 0 ? Math.min(300, requestedCount) : 300;

  return {
    title: (suggestedTitle || 'Objective Assessment').slice(0, 180),
    subject: (suggestedSubject || 'General Assessment').slice(0, 100),
    pageCount: totalPages,
    processedPages: pagesToProcess,
    detectedMode,
    questions: merged.slice(0, finalLimit).map((q, index) => ({
      id: `q_${index + 1}`,
      text: q.text.slice(0, 800),
      options: q.options.map((o) => o.slice(0, 300)),
      correctIndex: q.correctIndex,
    })),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PDF_BYTES },
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/network-info', (_req, res) => {
    const lanIps = getLanIpv4Addresses();
    res.json({
      port: PORT,
      lanUrls: lanIps.map((ip) => `http://${ip}:${PORT}`),
    });
  });

  app.get('/api/sample-pdf-status', (_req, res) => {
    const exists =
      fs.existsSync(SAMPLE_PDF_PATH) ||
      fs.existsSync(SEED_EXAM_PATH) ||
      fs.existsSync(FALLBACK_SEED_PATH);
    res.json({
      available: exists,
      seededExamId: loadSeededExam() ? 'question-bank' : null,
      fileName: 'Question Bank - Additional Type Questions.pdf',
    });
  });

  // --- Local No-Gmail Admin Auth (scrypt hashed passcode + in-memory Bearer token) ---
  app.get('/api/admin/status', (_req, res) => {
    const envCode = getEnvPasscode();
    const claimed = readAdminAuthFile();
    res.json({
      configured: Boolean(envCode || claimed),
      envOverride: Boolean(envCode),
    });
  });

  app.post('/api/admin/claim', (req, res) => {
    const envCode = getEnvPasscode();
    if (envCode) {
      return res.status(409).json({
        error: 'Admin passcode is already configured via environment variables.',
      });
    }
    if (readAdminAuthFile()) {
      return res.status(409).json({
        error: 'Admin passcode has already been set. Please sign in with your passcode.',
      });
    }
    const passcode = String(req.body?.passcode ?? '').trim();
    if (passcode.length < 4 || passcode.length > 64) {
      return res.status(400).json({
        error: 'Passcode must be between 4 and 64 characters.',
      });
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasscode(passcode, salt);
    ensureDataDir();
    fs.writeFileSync(
      ADMIN_AUTH_PATH,
      JSON.stringify({ salt, hash, claimedAtMs: Date.now() }, null, 2),
      { encoding: 'utf8', flag: 'wx' }
    );
    const token = issueAdminToken();
    return res.status(201).json({ token });
  });

  app.post('/api/admin/login', (req, res) => {
    const passcode = String(req.body?.passcode ?? '').trim();
    if (!passcode) {
      return res.status(400).json({ error: 'Please enter your admin passcode.' });
    }
    const envCode = getEnvPasscode();
    if (envCode) {
      if (!safeEqualStrings(passcode, envCode)) {
        return res.status(401).json({ error: 'Incorrect admin passcode.' });
      }
      return res.json({ token: issueAdminToken() });
    }

    const stored = readAdminAuthFile();
    if (!stored) {
      return res.status(409).json({
        error: 'Admin passcode not set yet. Please set one first.',
      });
    }
    const candidateHash = hashPasscode(passcode, stored.salt);
    if (!safeEqualStrings(candidateHash, stored.hash)) {
      return res.status(401).json({ error: 'Incorrect admin passcode.' });
    }
    return res.json({ token: issueAdminToken() });
  });

  app.post('/api/admin/logout', (req, res) => {
    const authHeader = req.headers.authorization ?? '';
    if (authHeader.startsWith('Bearer ')) {
      adminSessions.delete(authHeader.slice(7).trim());
    }
    res.json({ ok: true });
  });

  // --- Public Student Routes (NO Gmail, NO login required on same Wi-Fi/LAN!) ---
  app.get('/api/local/public-exams', (_req, res) => {
    const published = getAllLocalExams()
      .filter((exam) => exam.isPublished)
      .map((exam) => ({
        id: exam.id,
        title: exam.title,
        subject: exam.subject || 'General Module',
        description: exam.description,
        durationMinutes: exam.durationMinutes,
        passingPercent: exam.passingPercent,
        questionCount: exam.questionCount,
        createdAtMs: exam.createdAtMs,
      }));
    res.json({ exams: published });
  });

  app.get('/api/local/exams/:examId', (req, res) => {
    const { examId } = req.params;
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const exam = findLocalExamById(examId);
    if (!exam) {
      return res.status(404).json({ error: 'Exam not found.' });
    }
    if (!exam.isPublished && !verifyBearerToken(req)) {
      return res.status(403).json({ error: 'This exam is currently paused.' });
    }
    return res.json(exam);
  });

  app.post('/api/local/exams/:examId/submit', (req, res) => {
    const { examId } = req.params;
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const exam = findLocalExamById(examId);
    if (!exam || !exam.isPublished) {
      return res.status(404).json({ error: 'Exam is unavailable.' });
    }

    const studentName = String(req.body?.studentName ?? '').trim().slice(0, 120);
    if (studentName.length < 1) {
      return res.status(400).json({ error: 'Student name is required.' });
    }
    const studentRollNo = String(req.body?.studentRollNo ?? '').trim().slice(0, 60);
    const rawAnswers = Array.isArray(req.body?.answers) ? req.body.answers : [];
    const timeTakenSeconds = Math.max(
      0,
      Math.min(86400, Math.round(Number(req.body?.timeTakenSeconds) || 0))
    );

    const record = gradeAndSaveLocalSubmission(
      exam,
      studentName,
      studentRollNo,
      rawAnswers,
      timeTakenSeconds
    );
    return res.status(201).json(record);
  });

  // --- Student Live Exam Session Save & Resume (No Gmail Needed) ---
  app.post('/api/local/sessions/start-or-resume', (req, res) => {
    const examId = String(req.body?.examId ?? '').trim();
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const exam = findLocalExamById(examId);
    if (!exam || !exam.isPublished) {
      return res.status(404).json({ error: 'Exam is unavailable.' });
    }

    const studentName = String(req.body?.studentName ?? '').trim().slice(0, 120);
    const studentRollNo = String(req.body?.studentRollNo ?? '').trim().slice(0, 60);
    if (studentName.length < 2) {
      return res.status(400).json({ error: 'Please enter your full name.' });
    }
    if (studentRollNo.length < 1) {
      return res.status(400).json({ error: 'Please enter your Student ID / Roll Number.' });
    }

    const sessionKey = buildExamSessionKey(exam.id, studentName, studentRollNo);
    const sessions = readLocalSessions();
    const existing = sessions.find((s) => s.sessionKey === sessionKey);

    if (existing && existing.totalQuestions === exam.questions.length) {
      const refreshed: LocalExamSessionRecord = {
        ...existing,
        studentName,
        studentRollNo,
        lastUpdatedAtMs: Date.now(),
      };
      writeLocalSessions([refreshed, ...sessions.filter((s) => s.sessionKey !== sessionKey)]);
      return res.json({ resumed: true, session: refreshed });
    }

    // Create initial in-progress session immediately upon login
    const initialOrder = Array.isArray(req.body?.questionOrder)
      ? req.body.questionOrder
      : Array.from({ length: exam.questions.length }, (_, i) => i);

    const created = buildSanitizedSessionRecord(
      exam,
      sessionKey,
      studentName,
      studentRollNo,
      {
        questionOrder: initialOrder,
        savedAnswers: Array(exam.questions.length).fill(-1),
        visitedIndices: [],
        markedIndices: [],
        currentSlot: 0,
        pendingOption: -1,
        remainingSeconds: exam.durationMinutes * 60,
      },
      null
    );

    writeLocalSessions([created, ...sessions.filter((s) => s.sessionKey !== sessionKey)]);
    return res.status(201).json({ resumed: false, session: created });
  });

  app.post('/api/local/sessions/save', (req, res) => {
    const examId = String(req.body?.examId ?? '').trim();
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const exam = findLocalExamById(examId);
    if (!exam || !exam.isPublished) {
      return res.status(404).json({ error: 'Exam is unavailable.' });
    }

    const studentName = String(req.body?.studentName ?? '').trim().slice(0, 120);
    const studentRollNo = String(req.body?.studentRollNo ?? '').trim().slice(0, 60);
    if (studentName.length < 2 || studentRollNo.length < 1) {
      return res.status(400).json({ error: 'Student name and ID are required.' });
    }

    const sessionKey = buildExamSessionKey(exam.id, studentName, studentRollNo);
    const sessions = readLocalSessions();
    const existing = sessions.find((s) => s.sessionKey === sessionKey);
    if (!existing) {
      return res.json({ saved: false, closed: true });
    }

    const updated = buildSanitizedSessionRecord(
      exam,
      sessionKey,
      studentName,
      studentRollNo,
      (req.body ?? {}) as Record<string, unknown>,
      existing
    );

    writeLocalSessions([updated, ...sessions.filter((s) => s.sessionKey !== sessionKey)]);
    return res.json({ saved: true, session: updated });
  });

  app.post('/api/local/sessions/complete', (req, res) => {
    const examId = String(req.body?.examId ?? '').trim();
    const studentName = String(req.body?.studentName ?? '').trim().slice(0, 120);
    const studentRollNo = String(req.body?.studentRollNo ?? '').trim().slice(0, 60);
    if (!ID_REGEX.test(examId) || !studentName || !studentRollNo) {
      return res.status(400).json({ error: 'Invalid session cleanup parameters.' });
    }
    const sessionKey = buildExamSessionKey(examId, studentName, studentRollNo);
    const deleted = deleteSessionByKey(sessionKey);
    return res.json({ deleted });
  });

  // --- Protected Local Admin Routes ---
  app.get('/api/local/exams', requireAdminAuth, (_req, res) => {
    res.json({ exams: getAllLocalExams() });
  });

  app.post('/api/local/exams', requireAdminAuth, (req, res) => {
    const questions = sanitizeQuestionsInput(req.body?.questions);
    if (questions.length === 0) {
      return res.status(400).json({ error: 'Exam must include at least 1 question.' });
    }
    const now = Date.now();
    const id = `ex_${crypto.randomBytes(4).toString('hex')}`;
    const record: LocalExamRecord = {
      id,
      title: String(req.body?.title ?? 'Untitled Objective Exam').trim().slice(0, 200) || 'Untitled Objective Exam',
      subject: String(req.body?.subject ?? '').trim().slice(0, 120),
      description: String(req.body?.description ?? '').trim().slice(0, 500),
      ownerId: 'local_host',
      ownerName: 'Local Admin',
      durationMinutes: Math.round(clamp(Number(req.body?.durationMinutes) || 30, 1, 360)),
      passingPercent: Number(clamp(Number(req.body?.passingPercent) || 40, 0, 100).toFixed(1)),
      marksPerQuestion: Number(clamp(Number(req.body?.marksPerQuestion) || 1, 1, 100).toFixed(2)),
      negativeMarking: Number(clamp(Number(req.body?.negativeMarking) || 0, 0, 10).toFixed(2)),
      shuffleQuestions: Boolean(req.body?.shuffleQuestions),
      showResultBreakdown: Boolean(req.body?.showResultBreakdown ?? true),
      isPublished: Boolean(req.body?.isPublished ?? true),
      questionCount: questions.length,
      questions,
      createdAtMs: now,
      updatedAtMs: now,
    };

    const custom = readCustomLocalExams();
    writeCustomLocalExams([record, ...custom]);
    return res.status(201).json(record);
  });

  app.put('/api/local/exams/:examId', requireAdminAuth, (req, res) => {
    const { examId } = req.params;
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const existingExam = findLocalExamById(examId);
    if (!existingExam) {
      return res.status(404).json({ error: 'Exam not found.' });
    }

    const questions =
      req.body?.questions !== undefined
        ? sanitizeQuestionsInput(req.body.questions)
        : existingExam.questions;

    if (questions.length === 0) {
      return res.status(400).json({ error: 'Exam must include at least 1 question.' });
    }

    const updated: LocalExamRecord = {
      ...existingExam,
      title:
        req.body?.title !== undefined
          ? String(req.body.title).trim().slice(0, 200) || existingExam.title
          : existingExam.title,
      subject:
        req.body?.subject !== undefined
          ? String(req.body.subject).trim().slice(0, 120)
          : existingExam.subject,
      description:
        req.body?.description !== undefined
          ? String(req.body.description).trim().slice(0, 500)
          : existingExam.description,
      durationMinutes:
        req.body?.durationMinutes !== undefined
          ? Math.round(clamp(Number(req.body.durationMinutes) || 30, 1, 360))
          : existingExam.durationMinutes,
      passingPercent:
        req.body?.passingPercent !== undefined
          ? Number(clamp(Number(req.body.passingPercent) || 40, 0, 100).toFixed(1))
          : existingExam.passingPercent,
      marksPerQuestion:
        req.body?.marksPerQuestion !== undefined
          ? Number(clamp(Number(req.body.marksPerQuestion) || 1, 1, 100).toFixed(2))
          : existingExam.marksPerQuestion,
      negativeMarking:
        req.body?.negativeMarking !== undefined
          ? Number(clamp(Number(req.body.negativeMarking) || 0, 0, 10).toFixed(2))
          : existingExam.negativeMarking,
      shuffleQuestions:
        req.body?.shuffleQuestions !== undefined
          ? Boolean(req.body.shuffleQuestions)
          : existingExam.shuffleQuestions,
      showResultBreakdown:
        req.body?.showResultBreakdown !== undefined
          ? Boolean(req.body.showResultBreakdown)
          : existingExam.showResultBreakdown,
      isPublished:
        req.body?.isPublished !== undefined
          ? Boolean(req.body.isPublished)
          : existingExam.isPublished,
      questionCount: questions.length,
      questions,
      updatedAtMs: Date.now(),
    };

    const custom = readCustomLocalExams().filter((e) => e.id !== examId);
    writeCustomLocalExams([updated, ...custom]);
    return res.json(updated);
  });

  app.delete('/api/local/exams/:examId', requireAdminAuth, (req, res) => {
    const { examId } = req.params;
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const custom = readCustomLocalExams().filter((e) => e.id !== examId);
    writeCustomLocalExams(custom);
    const subs = readLocalSubmissions().filter((s) => s.examId !== examId);
    writeLocalSubmissions(subs);
    const activeSessions = readLocalSessions().filter((s) => s.examId !== examId);
    writeLocalSessions(activeSessions);
    return res.json({ deleted: true });
  });

  app.get('/api/local/sessions', requireAdminAuth, (_req, res) => {
    const sessions = readLocalSessions().sort((a, b) => b.lastUpdatedAtMs - a.lastUpdatedAtMs);
    res.json({ sessions });
  });

  app.delete('/api/local/sessions/:sessionKey', requireAdminAuth, (req, res) => {
    const { sessionKey } = req.params;
    if (!ID_REGEX.test(sessionKey)) {
      return res.status(400).json({ error: 'Invalid session key.' });
    }
    const deleted = deleteSessionByKey(sessionKey);
    return res.json({ deleted });
  });

  app.post('/api/local/sessions/:sessionKey/force-submit', requireAdminAuth, (req, res) => {
    const { sessionKey } = req.params;
    if (!ID_REGEX.test(sessionKey)) {
      return res.status(400).json({ error: 'Invalid session key.' });
    }
    const sessions = readLocalSessions();
    const session = sessions.find((s) => s.sessionKey === sessionKey);
    if (!session) {
      return res.status(404).json({ error: 'In-progress exam session not found.' });
    }
    const exam = findLocalExamById(session.examId);
    if (!exam) {
      deleteSessionByKey(sessionKey);
      return res.status(404).json({ error: 'Exam not found.' });
    }

    const finalAnswers = [...session.savedAnswers];
    const currOrig = session.questionOrder[session.currentSlot];
    if (typeof currOrig === 'number' && session.pendingOption !== -1 && finalAnswers[currOrig] === -1) {
      finalAnswers[currOrig] = session.pendingOption;
    }

    const timeTakenSeconds = Math.max(
      1,
      Math.min(session.durationSeconds, session.durationSeconds - session.remainingSeconds)
    );

    const record = gradeAndSaveLocalSubmission(
      exam,
      session.studentName,
      session.studentRollNo,
      finalAnswers,
      timeTakenSeconds
    );
    return res.status(201).json(record);
  });

  app.get('/api/local/submissions', requireAdminAuth, (_req, res) => {
    res.json({ submissions: readLocalSubmissions() });
  });

  app.delete('/api/local/submissions/:submissionId', requireAdminAuth, (req, res) => {
    const { submissionId } = req.params;
    if (!ID_REGEX.test(submissionId)) {
      return res.status(400).json({ error: 'Invalid submission ID.' });
    }
    const next = readLocalSubmissions().filter((s) => s.id !== submissionId);
    writeLocalSubmissions(next);
    return res.json({ deleted: true });
  });

  // --- Trainee Directory & Email/Mobile Login APIs ---

  app.post('/api/local/trainees/login', (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'local';
    if (!checkTraineeLoginRateLimit(clientIp)) {
      return res
        .status(429)
        .json({ error: 'Too many login attempts. Please wait a minute and try again.' });
    }

    const rawId = req.body?.identifier;
    if (typeof rawId !== 'string' || rawId.trim().length < 3 || rawId.trim().length > 120) {
      return res
        .status(400)
        .json({ error: 'Please enter your registered Email address or 10-digit Mobile Number.' });
    }

    const trainee = findTraineeByIdentifier(rawId);
    if (!trainee) {
      return res.status(404).json({
        error:
          'This Email or Mobile Number is not found in the registered Trainee list. Please check and try again.',
      });
    }

    const normName = normalizeIdentityPart(trainee.name);
    const normMobile = normalizeIdentityPart(trainee.mobile);
    const normEmail = normalizeIdentityPart(trainee.email);

    const sessions = readLocalSessions();
    const inProgressExamIds = Array.from(
      new Set(
        sessions
          .filter((s) => {
            const sRoll = normalizeIdentityPart(s.studentRollNo);
            const sName = normalizeIdentityPart(s.studentName);
            return (
              sRoll === normMobile ||
              sRoll === normEmail ||
              (sName === normName && sRoll === normMobile)
            );
          })
          .map((s) => s.examId)
      )
    );

    const submissions = readLocalSubmissions();
    const completedExamIds = Array.from(
      new Set(
        submissions
          .filter((sub) => {
            const subRoll = normalizeIdentityPart(sub.studentRollNo);
            return subRoll === normMobile || subRoll === normEmail;
          })
          .map((sub) => sub.examId)
      )
    );

    return res.json({
      trainee: {
        id: trainee.id,
        name: trainee.name,
        fatherName: trainee.fatherName,
        email: trainee.email,
        designation: trainee.designation,
        mobile: trainee.mobile,
      },
      status: {
        inProgressExamIds,
        completedExamIds,
      },
    });
  });

  app.get('/api/local/trainees', requireAdminAuth, (_req, res) => {
    const trainees = loadAllTrainees();
    return res.json({ trainees });
  });

  app.post('/api/local/trainees', requireAdminAuth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const fatherName = typeof req.body?.fatherName === 'string' ? req.body.fatherName.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const designation =
      typeof req.body?.designation === 'string' && req.body.designation.trim()
        ? req.body.designation.trim().slice(0, 60)
        : 'MEO';
    const mobile = normalizeTraineeMobile(
      typeof req.body?.mobile === 'string' ? req.body.mobile : ''
    );

    if (name.length < 2 || name.length > 120) {
      return res.status(400).json({ error: 'Trainee full name must be 2 to 120 characters.' });
    }
    if (fatherName.length > 120) {
      return res.status(400).json({ error: 'Father name must be under 120 characters.' });
    }
    if (!email || email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid Email address.' });
    }
    if (mobile.length !== 10) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit Mobile Number.' });
    }

    const all = loadAllTrainees();
    if (all.length >= MAX_TRAINEES) {
      return res.status(400).json({ error: 'Trainee directory limit reached.' });
    }
    const normEmail = normalizeTraineeEmail(email);
    if (all.some((t) => normalizeTraineeEmail(t.email) === normEmail)) {
      return res.status(409).json({ error: 'A trainee with this Email is already registered.' });
    }
    if (all.some((t) => normalizeTraineeMobile(t.mobile) === mobile)) {
      return res
        .status(409)
        .json({ error: 'A trainee with this Mobile Number is already registered.' });
    }

    const record: ServerTraineeRecord = {
      id: `tr_${crypto.randomBytes(4).toString('hex')}`,
      name,
      fatherName,
      email,
      designation,
      mobile,
      isSeeded: false,
    };

    const custom = readCustomTrainees();
    custom.push(record);
    writeCustomTrainees(custom);
    return res.status(201).json({ trainee: record });
  });

  app.delete('/api/local/trainees/:id', requireAdminAuth, (req, res) => {
    const id = req.params.id;
    if (!ID_REGEX.test(id)) {
      return res.status(400).json({ error: 'Invalid trainee ID.' });
    }
    const seeded = loadSeededTrainees();
    if (seeded.some((t) => t.id === id)) {
      return res.status(400).json({ error: 'Built-in trainee roster entries cannot be deleted.' });
    }
    const custom = readCustomTrainees();
    const next = custom.filter((t) => t.id !== id);
    if (next.length === custom.length) {
      return res.status(404).json({ error: 'Trainee not found.' });
    }
    writeCustomTrainees(next);
    return res.json({ deleted: true });
  });

  app.post('/api/extract-pdf', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      if (!file || !file.buffer) {
        return res.status(400).json({ error: 'Please upload a PDF file.' });
      }
      const modeRaw = String(req.body?.mode ?? 'auto');
      const mode: 'auto' | 'extract' | 'generate' =
        modeRaw === 'extract' || modeRaw === 'generate' ? modeRaw : 'auto';
      const requestedCount = req.body?.questionCount
        ? Math.max(1, Math.min(200, Number(req.body.questionCount) || 15))
        : undefined;

      const result = await processPdfBuffer(file.buffer, mode, requestedCount);
      if (result.questions.length === 0) {
        return res.status(422).json({
          error: 'Could not extract or generate any valid MCQs from this PDF. Please verify the PDF is readable.',
        });
      }
      return res.json(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to process PDF.';
      console.error('[extract-pdf error]', err);
      const status =
        message.includes('Invalid PDF') || message.includes('zero pages') ? 400 : 500;
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/extract-sample', async (_req, res) => {
    try {
      const seedFile = fs.existsSync(SEED_EXAM_PATH)
        ? SEED_EXAM_PATH
        : fs.existsSync(FALLBACK_SEED_PATH)
        ? FALLBACK_SEED_PATH
        : null;
      if (seedFile) {
        const cached = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
        if (Array.isArray(cached.questions) && cached.questions.length > 0) {
          return res.json(cached);
        }
      }
      if (!fs.existsSync(SAMPLE_PDF_PATH)) {
        return res.status(404).json({ error: 'Sample PDF file is not available.' });
      }
      const buffer = fs.readFileSync(SAMPLE_PDF_PATH);
      const result = await processPdfBuffer(buffer, 'extract');
      return res.json({
        ...result,
        title: result.title || 'Question Bank — MS Office & Computer Fundamentals',
        subject: result.subject || 'Computer Fundamentals & MS Excel',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to process sample PDF.';
      console.error('[extract-sample error]', err);
      return res.status(500).json({ error: message });
    }
  });

  const spreadsheetUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_SPREADSHEET_BYTES },
  });

  app.get('/api/spreadsheet-template', async (_req, res) => {
    try {
      const buf = await createTemplateWorkbookBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="examdesk-question-template.xlsx"'
      );
      return res.send(buf);
    } catch (err) {
      console.error('[spreadsheet-template error]', err);
      return res.status(500).json({ error: 'Unable to generate Excel template.' });
    }
  });

  app.post('/api/import-spreadsheet', spreadsheetUpload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      if (!file || !file.buffer) {
        return res.status(400).json({ error: 'Please select an Excel (.xlsx) or CSV (.csv) file.' });
      }
      const lower = file.originalname.toLowerCase();
      if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
        return res.status(400).json({
          error: 'Unsupported format. Please upload an Excel (.xlsx) or CSV (.csv) file.',
        });
      }

      const result = await parseSpreadsheetBuffer(file.buffer, file.originalname);
      if (result.totalQuestions === 0) {
        return res.status(422).json({
          error:
            'No valid MCQ rows found. Make sure your sheet includes Question, Option A, Option B, Option C, Option D, and Correct Answer columns (plus optional Module column).',
        });
      }
      return res.json(result);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to parse Excel / CSV spreadsheet.';
      console.error('[import-spreadsheet error]', err);
      return res.status(400).json({ error: message });
    }
  });

  // Ensure unmatched /api/* routes always return JSON (never fall through to Vite HTML)
  app.use('/api', (_req, res) => {
    return res.status(404).json({
      error: 'API route not found. Please restart the server with the latest code.',
    });
  });

  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'Uploaded file exceeds the allowed size limit.' });
      }
      return res.status(400).json({ error: err.message });
    }
    if (req.path.startsWith('/api')) {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      console.error('[api error]', err);
      return res.status(status).json({ error: message });
    }
    next(err);
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');
  const publicDir = path.resolve(process.cwd(), 'public');

  const mountStaticFrontend = (staticDir: string) => {
    app.use(express.static(staticDir));
    if (fs.existsSync(publicDir)) {
      app.use(express.static(publicDir));
    }
    app.get('*', (_req, res) => {
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  };

  const buildFrontendWithEsbuild = async (targetDir: string): Promise<string> => {
    const esbuild = await import('esbuild');
    const assetsDir = path.join(targetDir, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });

    await esbuild.build({
      entryPoints: [path.resolve(process.cwd(), 'src/main.tsx')],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: ['es2020'],
      jsx: 'automatic',
      minify: true,
      outfile: path.join(assetsDir, 'app.js'),
      loader: {
        '.css': 'empty',
        '.json': 'json',
        '.png': 'file',
        '.jpg': 'file',
        '.jpeg': 'file',
        '.svg': 'file',
        '.webp': 'file',
      },
      define: {
        'process.env.NODE_ENV': '"production"',
      },
    });

    const templatePath = path.resolve(process.cwd(), 'index.html');
    const rawHtml = fs.existsSync(templatePath)
      ? fs.readFileSync(templatePath, 'utf8')
      : '<!doctype html><html><head><meta charset="UTF-8" /></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>';

    const cssTag = '<link rel="stylesheet" href="/app-styles.css" />';
    const withCss = rawHtml.includes('</head>')
      ? rawHtml.replace('</head>', `    ${cssTag}\n  </head>`)
      : `${cssTag}\n${rawHtml}`;
    const finalHtml = withCss.replace(
      /<script\s+type="module"\s+src="\/src\/main\.tsx"\s*><\/script>/i,
      '<script type="module" src="/assets/app.js"></script>'
    );

    fs.writeFileSync(path.join(targetDir, 'index.html'), finalHtml, 'utf8');
    return targetDir;
  };

  const useEsbuildMode =
    process.env.USE_ESBUILD_FALLBACK === 'true' ||
    (process.platform === 'win32' && process.env.FORCE_VITE_DEV !== 'true');

  if (isProd && fs.existsSync(path.join(distDir, 'index.html'))) {
    mountStaticFrontend(distDir);
  } else if (useEsbuildMode) {
    console.log('[ExamDesk] Building frontend with esbuild (Windows safe mode, zero Rollup DLLs)...');
    const builtDir = await buildFrontendWithEsbuild(distDir);
    console.log('[ExamDesk] Frontend built cleanly with esbuild.');
    mountStaticFrontend(builtDir);
  } else {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          watch: null,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (viteErr: unknown) {
      const reason =
        viteErr instanceof Error ? viteErr.message.split('\n')[0] : String(viteErr);
      console.warn(
        `[ExamDesk] Native Vite/Rollup blocked (${reason}). Automatically building frontend with esbuild...`
      );
      const builtDir = await buildFrontendWithEsbuild(distDir);
      console.log('[ExamDesk] Frontend built cleanly with esbuild (no Rollup DLL needed).');
      mountStaticFrontend(builtDir);
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    const lanIps = getLanIpv4Addresses();
    console.log('\n============================================================');
    console.log('  ExamDesk Local CBT Server is LIVE (No Gmail Needed)');
    console.log('============================================================');
    console.log(`  This PC Admin:   http://localhost:${PORT}/`);
    console.log(`  Trainee Portal:  http://localhost:${PORT}/trainee`);
    console.log(`  Module 1 Exam:   http://localhost:${PORT}/?exam=question-bank`);
    console.log(`  Module 2 Exam:   http://localhost:${PORT}/?exam=excel-and-word`);
    console.log(`  Module 3 Exam:   http://localhost:${PORT}/?exam=email-etiquette-part-1`);
    console.log(`  Module 4 Exam:   http://localhost:${PORT}/?exam=email-etiquette-part-2`);
    console.log(`  Module 5 Exam:   http://localhost:${PORT}/?exam=additional-question-part-1`);
    console.log(`  Module 6 Exam:   http://localhost:${PORT}/?exam=additional-question-part-2`);
    console.log(`  Module 7 Exam:   http://localhost:${PORT}/?exam=additional-question-part-3`);
    for (const ip of lanIps) {
      console.log(`  Wi-Fi Trainee:   http://${ip}:${PORT}/trainee`);
      console.log(`  Wi-Fi Module 1:  http://${ip}:${PORT}/?exam=question-bank`);
      console.log(`  Wi-Fi Module 2:  http://${ip}:${PORT}/?exam=excel-and-word`);
      console.log(`  Wi-Fi Module 3:  http://${ip}:${PORT}/?exam=email-etiquette-part-1`);
      console.log(`  Wi-Fi Module 4:  http://${ip}:${PORT}/?exam=email-etiquette-part-2`);
      console.log(`  Wi-Fi Module 5:  http://${ip}:${PORT}/?exam=additional-question-part-1`);
      console.log(`  Wi-Fi Module 6:  http://${ip}:${PORT}/?exam=additional-question-part-2`);
      console.log(`  Wi-Fi Module 7:  http://${ip}:${PORT}/?exam=additional-question-part-3`);
    }
    console.log('============================================================\n');
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
