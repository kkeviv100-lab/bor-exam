import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import multer from 'multer';
import type { PDFDocument as PDFDocumentType } from 'pdf-lib';
import type { GoogleGenAI } from '@google/genai';
import {
  ensureMongoReady,
  isMongoEnabled,
  mongoBulkDeleteExamsAndSessions,
  mongoBulkDeleteSessions,
  mongoBulkDeleteSubmissions,
  mongoBulkUpdateExamsPublished,
  mongoCountTrainees,
  mongoDeleteExamAndSessions,
  mongoDeleteSessionByKey,
  mongoDeleteSubmission,
  mongoDeleteTrainee,
  mongoFindExamById,
  mongoFindSessionByKey,
  mongoFindTraineeByEmail,
  mongoFindTraineeByMobile,
  mongoFindTraineeStudentActivity,
  mongoGetAdminAuth,
  mongoInsertSubmission,
  mongoInsertTrainee,
  mongoListExams,
  mongoListPublishedExamSummaries,
  mongoListSessions,
  mongoListSubmissions,
  mongoListTrainees,
  mongoSetAdminAuth,
  mongoUpsertExam,
  mongoUpsertSession,
  type MongoSeedPayload,
} from './_mongoStore.js';

export const PORT = Number(process.env.PORT) || 3000;
export const IS_VERCEL = Boolean(process.env.VERCEL || process.env.NOW_REGION);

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
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const CWD_DATA_DIR = path.resolve(process.cwd(), 'data');
const RELATIVE_DATA_DIR = path.resolve(MODULE_DIR, '../data');
const DATA_DIR = fs.existsSync(CWD_DATA_DIR) ? CWD_DATA_DIR : RELATIVE_DATA_DIR;
const WRITABLE_DATA_DIR = IS_VERCEL ? path.join(os.tmpdir(), 'examdesk-data') : DATA_DIR;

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
const COMP_OBJ_P1_SEED_PATH = path.resolve(DATA_DIR, 'computer-objective-part-1-seed.json');
const FALLBACK_COMP_OBJ_P1_SEED_PATH = path.resolve(
  process.cwd(),
  'src/data/computer-objective-part-1-seed.json'
);
const COMP_OBJ_P2_SEED_PATH = path.resolve(DATA_DIR, 'computer-objective-part-2-seed.json');
const FALLBACK_COMP_OBJ_P2_SEED_PATH = path.resolve(
  process.cwd(),
  'src/data/computer-objective-part-2-seed.json'
);
const TRAINEES_SEED_PATH = path.resolve(DATA_DIR, 'trainees-seed.json');

const LOCAL_EXAMS_FILENAME = 'local-exams.json';
const LOCAL_SUBMISSIONS_FILENAME = 'local-submissions.json';
const LOCAL_SESSIONS_FILENAME = 'local-sessions.json';
const LOCAL_TRAINEES_FILENAME = 'local-trainees.json';
const ADMIN_AUTH_FILENAME = 'admin-auth.json';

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

function getKvRestConfig(): { url: string; token: string } | null {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

function hasPersistentStore(): boolean {
  return !IS_VERCEL || isMongoEnabled() || Boolean(getKvRestConfig());
}

function readLocalFileJsonSync<T>(filename: string, fallback: T): T {
  const filePath = resolveReadableRuntimePath(filename);
  if (!filePath) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function kvGetText(key: string): Promise<string | null> {
  const cfg = getKvRestConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${cfg.token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: unknown };
    return typeof data?.result === 'string' ? data.result : null;
  } catch {
    return null;
  }
}

async function kvSetText(key: string, value: string): Promise<boolean> {
  const cfg = getKvRestConfig();
  if (!cfg) return false;
  try {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(['SET', key, value]),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function ensureWritableDataDir(): void {
  if (!fs.existsSync(WRITABLE_DATA_DIR)) {
    fs.mkdirSync(WRITABLE_DATA_DIR, { recursive: true });
  }
}

function resolveReadableRuntimePath(filename: string): string | null {
  const writablePath = path.resolve(WRITABLE_DATA_DIR, filename);
  if (fs.existsSync(writablePath)) return writablePath;
  if (WRITABLE_DATA_DIR !== DATA_DIR) {
    const bundledPath = path.resolve(DATA_DIR, filename);
    if (fs.existsSync(bundledPath)) return bundledPath;
  }
  return null;
}

async function readRuntimeJson<T>(filename: string, fallback: T): Promise<T> {
  const kvRaw = await kvGetText(`examdesk:${filename}`);
  if (kvRaw !== null) {
    try {
      return JSON.parse(kvRaw) as T;
    } catch {
      return fallback;
    }
  }
  const filePath = resolveReadableRuntimePath(filename);
  if (!filePath) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function writeRuntimeJson(filename: string, data: unknown, pretty = false): Promise<void> {
  const serialized = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  if (getKvRestConfig()) {
    await kvSetText(`examdesk:${filename}`, serialized);
    return;
  }
  ensureWritableDataDir();
  const targetPath = path.resolve(WRITABLE_DATA_DIR, filename);
  const tmpPath = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, serialized, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

let seededTraineesCache: ServerTraineeRecord[] | null = null;

function loadSeededTrainees(): ServerTraineeRecord[] {
  if (seededTraineesCache !== null) return seededTraineesCache;
  try {
    if (!fs.existsSync(TRAINEES_SEED_PATH)) {
      seededTraineesCache = [];
      return seededTraineesCache;
    }
    const parsed = JSON.parse(fs.readFileSync(TRAINEES_SEED_PATH, 'utf8'));
    if (!Array.isArray(parsed)) {
      seededTraineesCache = [];
      return seededTraineesCache;
    }
    seededTraineesCache = parsed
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
    return seededTraineesCache;
  } catch {
    return [];
  }
}

async function readCustomTrainees(): Promise<ServerTraineeRecord[]> {
  try {
    const parsed = await readRuntimeJson<unknown>(LOCAL_TRAINEES_FILENAME, []);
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

async function writeCustomTrainees(list: ServerTraineeRecord[]): Promise<void> {
  const payload = list.map(({ isSeeded: _s, ...rest }) => rest);
  await writeRuntimeJson(LOCAL_TRAINEES_FILENAME, payload, true);
}

async function loadAllTrainees(): Promise<ServerTraineeRecord[]> {
  if (isMongoEnabled()) {
    await ensureStoreInitialized();
    return mongoListTrainees();
  }
  const seeded = loadSeededTrainees();
  const custom = await readCustomTrainees();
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

async function findTraineeByIdentifier(identifier: string): Promise<ServerTraineeRecord | null> {
  const trimmed = identifier.trim();
  if (!trimmed || trimmed.length > 120) return null;

  if (isMongoEnabled()) {
    await ensureStoreInitialized();
    if (trimmed.includes('@')) {
      return mongoFindTraineeByEmail(normalizeTraineeEmail(trimmed));
    }
    const normMobile = normalizeTraineeMobile(trimmed);
    if (normMobile.length === 10) {
      return mongoFindTraineeByMobile(normMobile);
    }
    return null;
  }

  const all = await loadAllTrainees();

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

// Stateless HMAC-signed admin tokens (works across local restarts and Vercel serverless instances)
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const PROCESS_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
const revokedTokenIds = new Set<string>();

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
  category?: string;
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
  adminId?: string;
  salt: string;
  hash: string;
  claimedAtMs: number;
}

export function getLanIpv4Addresses(): string[] {
  if (IS_VERCEL) return [];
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

function getEnvAdminId(): string {
  return (process.env.ADMIN_ID ?? '').trim() || 'admin';
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE ?? '').trim();
}

let adminAuthCache: AdminAuthFile | null = null;

async function readAdminAuthFile(): Promise<AdminAuthFile | null> {
  if (adminAuthCache) return adminAuthCache;
  if (isMongoEnabled()) {
    await ensureStoreInitialized();
    const fromMongo = await mongoGetAdminAuth();
    if (typeof fromMongo?.salt === 'string' && typeof fromMongo?.hash === 'string') {
      adminAuthCache = fromMongo;
      return fromMongo;
    }
    return null;
  }
  const parsed = await readRuntimeJson<AdminAuthFile | null>(ADMIN_AUTH_FILENAME, null);
  if (typeof parsed?.salt === 'string' && typeof parsed?.hash === 'string') {
    adminAuthCache = parsed;
    return parsed;
  }
  return null;
}

function getTokenSigningKey(adminHashOverride?: string): Buffer {
  const explicitSecret = (process.env.ADMIN_SESSION_SECRET ?? '').trim();
  const envCode = getEnvPasscode();
  const storedHash = adminHashOverride ?? adminAuthCache?.hash ?? '';
  const seed = explicitSecret || envCode || storedHash || PROCESS_FALLBACK_SECRET;
  return crypto.createHmac('sha256', 'examdesk-admin-session-v1').update(seed).digest();
}

function issueAdminToken(adminHashOverride?: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      exp: Date.now() + SESSION_TTL_MS,
      jti: crypto.randomBytes(16).toString('hex'),
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getTokenSigningKey(adminHashOverride))
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

async function verifyBearerToken(req: express.Request): Promise<boolean> {
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return false;

  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return false;

  if (!getEnvPasscode() && !adminAuthCache) {
    await readAdminAuthFile();
  }

  const expectedSig = crypto
    .createHmac('sha256', getTokenSigningKey())
    .update(payloadB64)
    .digest('base64url');

  if (!safeEqualStrings(sigB64, expectedSig)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      exp?: number;
      jti?: string;
    };
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return false;
    }
    if (typeof parsed.jti === 'string' && revokedTokenIds.has(parsed.jti)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function requireAdminAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (!(await verifyBearerToken(req))) {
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
  {
    id: 'computer-objective-part-1',
    primaryPath: COMP_OBJ_P1_SEED_PATH,
    fallbackPath: FALLBACK_COMP_OBJ_P1_SEED_PATH,
    defaultTitle: 'Question Bank - Computer Objective Questions (Part 1)',
    defaultSubject: 'Module 8 - Computer Objective (Part 1)',
    description:
      'Random 100-MCQ CBT test drawn from Questions 1–420 of Computer Objective Questions Bank. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 90,
    createdAtMs: 1766000000000,
  },
  {
    id: 'computer-objective-part-2',
    primaryPath: COMP_OBJ_P2_SEED_PATH,
    fallbackPath: FALLBACK_COMP_OBJ_P2_SEED_PATH,
    defaultTitle: 'Question Bank - Computer Objective Questions (Part 2)',
    defaultSubject: 'Module 9 - Computer Objective (Part 2)',
    description:
      'Random 100-MCQ CBT test drawn from Questions 421–840 of Computer Objective Questions Bank. Select one option per question and click Save & Next to record your answer.',
    durationMinutes: 90,
    createdAtMs: 1766100000000,
  },
];

const seededExamCache = new Map<string, LocalExamRecord | null>();

function loadSeededExamByDef(def: SeededExamDefinition): LocalExamRecord | null {
  if (seededExamCache.has(def.id)) {
    return seededExamCache.get(def.id) ?? null;
  }
  const seedFile = fs.existsSync(def.primaryPath)
    ? def.primaryPath
    : fs.existsSync(def.fallbackPath)
    ? def.fallbackPath
    : null;
  if (!seedFile) {
    seededExamCache.set(def.id, null);
    return null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
    const questions: MCQQuestion[] = Array.isArray(raw.questions) ? raw.questions : [];
    if (questions.length === 0) {
      seededExamCache.set(def.id, null);
      return null;
    }
    const exam: LocalExamRecord = {
      id: def.id,
      title: String(raw.title || def.defaultTitle).slice(0, 200),
      category: 'Computer',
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
    seededExamCache.set(def.id, exam);
    return exam;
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

async function readCustomLocalExams(): Promise<LocalExamRecord[]> {
  const parsed = await readRuntimeJson<unknown>(LOCAL_EXAMS_FILENAME, []);
  return Array.isArray(parsed) ? (parsed as LocalExamRecord[]) : [];
}

async function writeCustomLocalExams(items: LocalExamRecord[]): Promise<void> {
  await writeRuntimeJson(LOCAL_EXAMS_FILENAME, items, true);
}

function buildMongoSeedPayload(): MongoSeedPayload {
  const seededExams = loadAllSeededExams();
  const rawCustomExams = readLocalFileJsonSync<unknown>(LOCAL_EXAMS_FILENAME, []);
  const customExams = Array.isArray(rawCustomExams) ? (rawCustomExams as LocalExamRecord[]) : [];
  const examById = new Map<string, LocalExamRecord>();
  for (const s of seededExams) examById.set(s.id, s);
  for (const c of customExams) {
    if (c && typeof c.id === 'string') examById.set(c.id, c);
  }

  const seededTrainees = loadSeededTrainees();
  const rawCustomTrainees = readLocalFileJsonSync<unknown>(LOCAL_TRAINEES_FILENAME, []);
  const customTrainees: ServerTraineeRecord[] = Array.isArray(rawCustomTrainees)
    ? rawCustomTrainees
        .filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string')
        .map((t) => ({
          id: String(t.id).trim(),
          name: String(t.name).trim(),
          fatherName: String(t.fatherName ?? '').trim(),
          email: String(t.email ?? '').trim(),
          designation: String(t.designation ?? 'MEO').trim() || 'MEO',
          mobile: normalizeTraineeMobile(String(t.mobile ?? '')),
          isSeeded: false,
        }))
    : [];
  const traineeById = new Map<string, ServerTraineeRecord>();
  for (const t of seededTrainees) traineeById.set(t.id, t);
  for (const c of customTrainees) traineeById.set(c.id, c);

  const rawSubs = readLocalFileJsonSync<unknown>(LOCAL_SUBMISSIONS_FILENAME, []);
  const submissions = Array.isArray(rawSubs) ? (rawSubs as LocalSubmissionRecord[]) : [];

  const rawSessions = readLocalFileJsonSync<unknown>(LOCAL_SESSIONS_FILENAME, []);
  const sessions = Array.isArray(rawSessions) ? (rawSessions as LocalExamSessionRecord[]) : [];

  const rawAuth = readLocalFileJsonSync<AdminAuthFile | null>(ADMIN_AUTH_FILENAME, null);
  const adminAuth =
    rawAuth && typeof rawAuth.salt === 'string' && typeof rawAuth.hash === 'string'
      ? rawAuth
      : null;

  return {
    exams: Array.from(examById.values()),
    trainees: Array.from(traineeById.values()),
    sessions,
    submissions,
    adminAuth,
  };
}

async function ensureStoreInitialized(): Promise<void> {
  if (isMongoEnabled()) {
    await ensureMongoReady(buildMongoSeedPayload);
  }
}

interface PublicExamSummaryCacheEntry {
  expiresAtMs: number;
  exams: Array<{
    id: string;
    title: string;
    category: string;
    subject: string;
    description: string;
    durationMinutes: number;
    passingPercent: number;
    questionCount: number;
    createdAtMs: number;
  }>;
}

let publicExamSummaryCache: PublicExamSummaryCacheEntry | null = null;

function invalidateExamCaches(): void {
  publicExamSummaryCache = null;
}

async function getAllLocalExams(summaryOnly = false): Promise<LocalExamRecord[]> {
  if (isMongoEnabled()) {
    await ensureStoreInitialized();
    return mongoListExams(summaryOnly);
  }
  const custom = await readCustomLocalExams();
  const customIds = new Set(custom.map((e) => e.id));
  const seededMissing = loadAllSeededExams().filter((s) => !customIds.has(s.id));
  const combined = [...custom, ...seededMissing].map((exam) => ({
    ...exam,
    category: exam.category || 'Computer',
  }));
  combined.sort((a, b) => b.createdAtMs - a.createdAtMs);
  if (summaryOnly) {
    return combined.map((exam) => ({
      ...exam,
      questions: [],
    }));
  }
  return combined;
}

async function findLocalExamById(examId: string): Promise<LocalExamRecord | null> {
  if (isMongoEnabled()) {
    await ensureStoreInitialized();
    return mongoFindExamById(examId);
  }
  const custom = await readCustomLocalExams();
  const foundCustom = custom.find((e) => e.id === examId);
  if (foundCustom) return { ...foundCustom, category: foundCustom.category || 'Computer' };
  const def = SEEDED_EXAM_DEFS.find((d) => d.id === examId);
  if (def) {
    return loadSeededExamByDef(def);
  }
  return null;
}

async function readLocalSubmissions(): Promise<LocalSubmissionRecord[]> {
  if (isMongoEnabled()) {
    await ensureStoreInitialized();
    return mongoListSubmissions();
  }
  const parsed = await readRuntimeJson<unknown>(LOCAL_SUBMISSIONS_FILENAME, []);
  return Array.isArray(parsed) ? (parsed as LocalSubmissionRecord[]) : [];
}

async function writeLocalSubmissions(items: LocalSubmissionRecord[]): Promise<void> {
  await writeRuntimeJson(LOCAL_SUBMISSIONS_FILENAME, items, false);
}

function normalizeIdentityPart(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

function buildExamSessionKey(examId: string, studentName: string, studentRollNo: string): string {
  const payload = `${examId}\0${normalizeIdentityPart(studentName)}\0${normalizeIdentityPart(studentRollNo)}`;
  const digest = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24);
  return `sess_${digest}`;
}

async function readLocalSessions(): Promise<LocalExamSessionRecord[]> {
  if (isMongoEnabled()) {
    await ensureStoreInitialized();
    return mongoListSessions();
  }
  const parsed = await readRuntimeJson<unknown>(LOCAL_SESSIONS_FILENAME, []);
  return Array.isArray(parsed) ? (parsed as LocalExamSessionRecord[]) : [];
}

async function writeLocalSessions(items: LocalExamSessionRecord[]): Promise<void> {
  await writeRuntimeJson(LOCAL_SESSIONS_FILENAME, items.slice(0, MAX_ACTIVE_SESSIONS), false);
}

async function deleteSessionByKey(sessionKey: string): Promise<boolean> {
  if (isMongoEnabled()) {
    await ensureStoreInitialized();
    return mongoDeleteSessionByKey(sessionKey);
  }
  const existing = await readLocalSessions();
  const next = existing.filter((s) => s.sessionKey !== sessionKey);
  if (next.length !== existing.length) {
    await writeLocalSessions(next);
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

async function gradeAndSaveLocalSubmission(
  exam: LocalExamRecord,
  studentName: string,
  studentRollNo: string,
  rawAnswers: unknown[],
  timeTakenSeconds: number
): Promise<LocalSubmissionRecord> {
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
  if (isMongoEnabled()) {
    await ensureStoreInitialized();
    await Promise.all([
      mongoDeleteSessionByKey(sessionKey),
      mongoInsertSubmission(record),
    ]);
    return record;
  }
  await deleteSessionByKey(sessionKey);

  const existing = await readLocalSubmissions();
  await writeLocalSubmissions([record, ...existing]);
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

async function getGeminiClient(): Promise<GoogleGenAI> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add GEMINI_API_KEY in your local .env file (or Vercel / AI Studio Environment Variables) and restart/redeploy.'
    );
  }
  const { GoogleGenAI: GenAIClass } = await import('@google/genai');
  return new GenAIClass({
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

  const lower = trimmed.toLowerCase();
  const textMatch = options.findIndex((opt) => opt.trim().toLowerCase() === lower);
  if (textMatch !== -1) return textMatch;

  const letterMatch = trimmed.match(/^(?:option|opt|ans|answer)?[\s:.\-()]*([a-f])[\s).:\]]*$/i);
  if (letterMatch) {
    const idx = letterMatch[1].toUpperCase().charCodeAt(0) - 65;
    if (idx >= 0 && idx < options.length) return idx;
  }

  const numMatch = trimmed.match(/^(?:option|opt|ans|answer)?[\s:.\-()]*([1-6])[\s).:\]]*$/i);
  if (numMatch) {
    const idx = Number(numMatch[1]) - 1;
    if (idx >= 0 && idx < options.length) return idx;
  }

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

  const firstRow = rows.find((r) => r.filter(Boolean).length >= 4);
  if (!firstRow) return null;

  const colCount = firstRow.length;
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
  if (colCount >= 6) {
    return {
      headerRowIndex: -1,
      moduleCol: -1,
      questionCol: 0,
      optionCols: [1, 2, 3, 4],
      answerCol: 5,
    };
  }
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
    const { default: readXlsxFile } = await import('read-excel-file/node');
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

  const { default: writeXlsxFile } = await import('write-excel-file/node');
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
  PDFDocument: typeof PDFDocumentType,
  sourceDoc: PDFDocumentType,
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

  const { ThinkingLevel, Type } = await import('@google/genai');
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

  const [ai, { PDFDocument }] = await Promise.all([getGeminiClient(), import('pdf-lib')]);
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
      const base64 = await createSubPdfBase64(PDFDocument, pdfDoc, chunk.start, chunk.end);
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

export function createApiApp(): express.Express {
  const app = express();

  // Wrap Express 4 async route handlers so rejected promises always return JSON instead of crashing
  for (const method of ['get', 'post', 'put', 'delete', 'patch'] as const) {
    const original = app[method].bind(app);
    (app as unknown as Record<string, (...args: unknown[]) => unknown>)[method] = (
      routePath: unknown,
      ...handlers: unknown[]
    ) => {
      const wrapped = handlers.map((fn) => {
        if (typeof fn !== 'function' || fn.length >= 4) return fn;
        return (req: express.Request, res: express.Response, next: express.NextFunction) => {
          Promise.resolve(
            (fn as (r: express.Request, s: express.Response, n: express.NextFunction) => unknown)(
              req,
              res,
              next
            )
          ).catch(next);
        };
      });
      return (original as (...args: unknown[]) => unknown)(routePath, ...wrapped);
    };
  }

  // Restore original /api/... path when invoked via Vercel rewrite (/api/index?__route=$1)
  app.use((req, _res, next) => {
    const rawUrl = req.url || '/';
    const qIdx = rawUrl.indexOf('?');
    const pathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    const search = qIdx >= 0 ? rawUrl.slice(qIdx + 1) : '';
    const params = new URLSearchParams(search);
    const routeParam = params.get('__route');
    if (routeParam !== null) {
      params.delete('__route');
      const remainingQs = params.toString();
      const normalizedRoute = routeParam.replace(/^\/+/, '');
      req.url = `/api/${normalizedRoute}${remainingQs ? `?${remainingQs}` : ''}`;
    } else if (IS_VERCEL && !pathname.startsWith('/api')) {
      req.url = pathname.startsWith('/') ? `/api${rawUrl}` : `/api/${rawUrl}`;
    }
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PDF_BYTES },
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, serverless: IS_VERCEL, mongo: isMongoEnabled() });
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

  // --- Admin Auth (Admin ID + scrypt hashed passcode + stateless HMAC Bearer token) ---
  app.get('/api/admin/status', async (_req, res) => {
    const envCode = getEnvPasscode();
    const claimed = await readAdminAuthFile();
    res.json({
      configured: Boolean(envCode || claimed),
      envOverride: Boolean(envCode),
      isServerless: IS_VERCEL,
      persistentStore: hasPersistentStore(),
    });
  });

  app.post('/api/admin/claim', async (req, res) => {
    const envCode = getEnvPasscode();
    if (envCode) {
      return res.status(409).json({
        error: 'Admin credentials are already configured via environment variables.',
      });
    }
    if (await readAdminAuthFile()) {
      return res.status(409).json({
        error: 'Admin ID & passcode have already been set. Please sign in.',
      });
    }
    const adminId = String(req.body?.adminId ?? 'admin').trim().slice(0, 64);
    if (!/^[a-zA-Z0-9_@.-]{2,64}$/.test(adminId)) {
      return res.status(400).json({
        error: 'Admin ID must be 2 to 64 characters (letters, numbers, _, ., @, -).',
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
    const authPayload: AdminAuthFile = { adminId, salt, hash, claimedAtMs: Date.now() };
    adminAuthCache = authPayload;
    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      await mongoSetAdminAuth(authPayload);
    } else {
      await writeRuntimeJson(ADMIN_AUTH_FILENAME, authPayload, true);
    }
    const token = issueAdminToken(hash);
    return res.status(201).json({ token, adminId });
  });

  app.post('/api/admin/login', async (req, res) => {
    const adminId = String(req.body?.adminId ?? '').trim();
    const passcode = String(req.body?.passcode ?? '').trim();
    if (!adminId) {
      return res.status(400).json({ error: 'Please enter your Admin ID.' });
    }
    if (!passcode) {
      return res.status(400).json({ error: 'Please enter your Admin Passcode.' });
    }
    const envCode = getEnvPasscode();
    if (envCode) {
      const expectedId = getEnvAdminId();
      if (
        !safeEqualStrings(adminId.toLowerCase(), expectedId.toLowerCase()) ||
        !safeEqualStrings(passcode, envCode)
      ) {
        return res.status(401).json({ error: 'Incorrect Admin ID or Passcode.' });
      }
      return res.json({ token: issueAdminToken(), adminId: expectedId });
    }

    const stored = await readAdminAuthFile();
    if (!stored) {
      return res.status(409).json({
        error: IS_VERCEL
          ? 'Admin passcode not configured on Vercel. Set ADMIN_PASSCODE (and optional ADMIN_ID) in Vercel Environment Variables or refresh and set credentials.'
          : 'Admin ID & passcode not set yet. Please create them first.',
      });
    }
    const storedId = (stored.adminId ?? 'admin').trim() || 'admin';
    const candidateHash = hashPasscode(passcode, stored.salt);
    if (
      !safeEqualStrings(adminId.toLowerCase(), storedId.toLowerCase()) ||
      !safeEqualStrings(candidateHash, stored.hash)
    ) {
      return res.status(401).json({ error: 'Incorrect Admin ID or Passcode.' });
    }
    return res.json({ token: issueAdminToken(stored.hash), adminId: storedId });
  });

  app.post('/api/admin/logout', (req, res) => {
    const authHeader = req.headers.authorization ?? '';
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      const dotIdx = token.indexOf('.');
      if (dotIdx > 0) {
        try {
          const parsed = JSON.parse(
            Buffer.from(token.slice(0, dotIdx), 'base64url').toString('utf8')
          ) as { jti?: string };
          if (typeof parsed.jti === 'string') {
            revokedTokenIds.add(parsed.jti);
          }
        } catch {
          // ignore malformed token
        }
      }
    }
    res.json({ ok: true });
  });

  // --- Public Student Routes ---
  app.get('/api/local/public-exams', async (_req, res) => {
    if (publicExamSummaryCache && Date.now() < publicExamSummaryCache.expiresAtMs) {
      return res.json({ exams: publicExamSummaryCache.exams });
    }
    let published;
    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      published = await mongoListPublishedExamSummaries();
    } else {
      const allExams = await getAllLocalExams(true);
      published = allExams
        .filter((exam) => exam.isPublished)
        .map((exam) => ({
          id: exam.id,
          title: exam.title,
          category: exam.category || 'Computer',
          subject: exam.subject || 'General Module',
          description: exam.description,
          durationMinutes: exam.durationMinutes,
          passingPercent: exam.passingPercent,
          questionCount: exam.questionCount,
          createdAtMs: exam.createdAtMs,
        }));
    }
    publicExamSummaryCache = {
      expiresAtMs: Date.now() + 5_000,
      exams: published,
    };
    return res.json({ exams: published });
  });

  app.get('/api/local/exams/:examId', async (req, res) => {
    const { examId } = req.params;
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const exam = await findLocalExamById(examId);
    if (!exam) {
      return res.status(404).json({ error: 'Exam not found.' });
    }
    if (!exam.isPublished && !(await verifyBearerToken(req))) {
      return res.status(403).json({ error: 'This exam is currently paused.' });
    }
    return res.json(exam);
  });

  app.post('/api/local/exams/:examId/submit', async (req, res) => {
    const { examId } = req.params;
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const exam = await findLocalExamById(examId);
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

    const record = await gradeAndSaveLocalSubmission(
      exam,
      studentName,
      studentRollNo,
      rawAnswers,
      timeTakenSeconds
    );
    return res.status(201).json(record);
  });

  // --- Student Live Exam Session Save & Resume ---
  app.post('/api/local/sessions/start-or-resume', async (req, res) => {
    const examId = String(req.body?.examId ?? '').trim();
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const exam = await findLocalExamById(examId);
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
    const existing = isMongoEnabled()
      ? (await ensureStoreInitialized(), await mongoFindSessionByKey(sessionKey))
      : (await readLocalSessions()).find((s) => s.sessionKey === sessionKey);

    if (existing && existing.totalQuestions === exam.questions.length) {
      const refreshed: LocalExamSessionRecord = {
        ...existing,
        studentName,
        studentRollNo,
        lastUpdatedAtMs: Date.now(),
      };
      if (isMongoEnabled()) {
        await mongoUpsertSession(refreshed);
      } else {
        const sessions = await readLocalSessions();
        await writeLocalSessions([refreshed, ...sessions.filter((s) => s.sessionKey !== sessionKey)]);
      }
      return res.json({ resumed: true, session: refreshed });
    }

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

    if (isMongoEnabled()) {
      await mongoUpsertSession(created);
    } else {
      const sessions = await readLocalSessions();
      await writeLocalSessions([created, ...sessions.filter((s) => s.sessionKey !== sessionKey)]);
    }
    return res.status(201).json({ resumed: false, session: created });
  });

  app.post('/api/local/sessions/save', async (req, res) => {
    const examId = String(req.body?.examId ?? '').trim();
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const exam = await findLocalExamById(examId);
    if (!exam || !exam.isPublished) {
      return res.status(404).json({ error: 'Exam is unavailable.' });
    }

    const studentName = String(req.body?.studentName ?? '').trim().slice(0, 120);
    const studentRollNo = String(req.body?.studentRollNo ?? '').trim().slice(0, 60);
    if (studentName.length < 2 || studentRollNo.length < 1) {
      return res.status(400).json({ error: 'Student name and ID are required.' });
    }

    const sessionKey = buildExamSessionKey(exam.id, studentName, studentRollNo);
    const existing = isMongoEnabled()
      ? (await ensureStoreInitialized(), await mongoFindSessionByKey(sessionKey))
      : (await readLocalSessions()).find((s) => s.sessionKey === sessionKey);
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

    if (isMongoEnabled()) {
      await mongoUpsertSession(updated);
    } else {
      const sessions = await readLocalSessions();
      await writeLocalSessions([updated, ...sessions.filter((s) => s.sessionKey !== sessionKey)]);
    }
    return res.json({ saved: true, session: updated });
  });

  app.post('/api/local/sessions/complete', async (req, res) => {
    const examId = String(req.body?.examId ?? '').trim();
    const studentName = String(req.body?.studentName ?? '').trim().slice(0, 120);
    const studentRollNo = String(req.body?.studentRollNo ?? '').trim().slice(0, 60);
    if (!ID_REGEX.test(examId) || !studentName || !studentRollNo) {
      return res.status(400).json({ error: 'Invalid session cleanup parameters.' });
    }
    const sessionKey = buildExamSessionKey(examId, studentName, studentRollNo);
    const deleted = await deleteSessionByKey(sessionKey);
    return res.json({ deleted });
  });

  // --- Protected Local Admin Routes ---
  app.get('/api/local/exams', requireAdminAuth, async (req, res) => {
    const summaryOnly = req.query.summary === '1' || req.query.summary === 'true';
    res.json({ exams: await getAllLocalExams(summaryOnly) });
  });

  app.post('/api/local/exams', requireAdminAuth, async (req, res) => {
    const questions = sanitizeQuestionsInput(req.body?.questions);
    if (questions.length === 0) {
      return res.status(400).json({ error: 'Exam must include at least 1 question.' });
    }
    const now = Date.now();
    const id = `ex_${crypto.randomBytes(4).toString('hex')}`;
    const record: LocalExamRecord = {
      id,
      title: String(req.body?.title ?? 'Untitled Objective Exam').trim().slice(0, 200) || 'Untitled Objective Exam',
      category: String(req.body?.category ?? 'Computer').trim().slice(0, 80) || 'Computer',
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

    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      await mongoUpsertExam(record);
    } else {
      const custom = await readCustomLocalExams();
      await writeCustomLocalExams([record, ...custom]);
    }
    invalidateExamCaches();
    return res.status(201).json(record);
  });

  app.put('/api/local/exams/:examId', requireAdminAuth, async (req, res) => {
    const { examId } = req.params;
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    const existingExam = await findLocalExamById(examId);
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
      category:
        req.body?.category !== undefined
          ? String(req.body.category).trim().slice(0, 80) || 'Computer'
          : existingExam.category || 'Computer',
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

    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      await mongoUpsertExam(updated);
    } else {
      const custom = (await readCustomLocalExams()).filter((e) => e.id !== examId);
      await writeCustomLocalExams([updated, ...custom]);
    }
    invalidateExamCaches();
    return res.json(updated);
  });

  app.delete('/api/local/exams/:examId', requireAdminAuth, async (req, res) => {
    const { examId } = req.params;
    if (!ID_REGEX.test(examId)) {
      return res.status(400).json({ error: 'Invalid exam ID.' });
    }
    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      await mongoDeleteExamAndSessions(examId);
    } else {
      const custom = (await readCustomLocalExams()).filter((e) => e.id !== examId);
      await writeCustomLocalExams(custom);
      const activeSessions = (await readLocalSessions()).filter((s) => s.examId !== examId);
      await writeLocalSessions(activeSessions);
    }
    invalidateExamCaches();
    return res.json({ deleted: true });
  });

  app.post('/api/local/exams/bulk-delete', requireAdminAuth, async (req, res) => {
    const rawIds: unknown[] = Array.isArray(req.body?.examIds) ? req.body.examIds : [];
    const idSet = new Set(
      rawIds.filter((id: unknown): id is string => typeof id === 'string' && ID_REGEX.test(id))
    );
    if (idSet.size === 0) {
      return res.status(400).json({ error: 'No valid exam IDs selected.' });
    }
    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      const deletedCount = await mongoBulkDeleteExamsAndSessions(Array.from(idSet));
      invalidateExamCaches();
      return res.json({ deletedCount });
    }
    const custom = (await readCustomLocalExams()).filter((e) => !idSet.has(e.id));
    await writeCustomLocalExams(custom);
    const activeSessions = (await readLocalSessions()).filter((s) => !idSet.has(s.examId));
    await writeLocalSessions(activeSessions);
    invalidateExamCaches();
    return res.json({ deletedCount: idSet.size });
  });

  app.post('/api/local/exams/bulk-status', requireAdminAuth, async (req, res) => {
    const rawIds: unknown[] = Array.isArray(req.body?.examIds) ? req.body.examIds : [];
    const idSet = new Set(
      rawIds.filter((id: unknown): id is string => typeof id === 'string' && ID_REGEX.test(id))
    );
    if (idSet.size === 0 || typeof req.body?.isPublished !== 'boolean') {
      return res.status(400).json({ error: 'Provide valid exam IDs and active status.' });
    }
    const isPublished = req.body.isPublished;
    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      const updatedCount = await mongoBulkUpdateExamsPublished(Array.from(idSet), isPublished);
      invalidateExamCaches();
      return res.json({ updatedCount, isPublished });
    }
    const now = Date.now();
    const custom = await readCustomLocalExams();
    const byId = new Map<string, LocalExamRecord>();
    for (const c of custom) byId.set(c.id, c);
    let updatedCount = 0;
    for (const examId of idSet) {
      const existing = byId.get(examId) ?? (await findLocalExamById(examId));
      if (existing) {
        byId.set(examId, { ...existing, isPublished, updatedAtMs: now });
        updatedCount++;
      }
    }
    await writeCustomLocalExams(Array.from(byId.values()));
    invalidateExamCaches();
    return res.json({ updatedCount, isPublished });
  });

  app.get('/api/local/sessions', requireAdminAuth, async (_req, res) => {
    const sessions = (await readLocalSessions()).sort((a, b) => b.lastUpdatedAtMs - a.lastUpdatedAtMs);
    res.json({ sessions });
  });

  app.post('/api/local/sessions/bulk-delete', requireAdminAuth, async (req, res) => {
    const rawKeys: unknown[] = Array.isArray(req.body?.sessionKeys) ? req.body.sessionKeys : [];
    const keySet = new Set(
      rawKeys.filter((k: unknown): k is string => typeof k === 'string' && ID_REGEX.test(k))
    );
    if (keySet.size === 0) {
      return res.status(400).json({ error: 'No valid sessions selected.' });
    }
    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      const deletedCount = await mongoBulkDeleteSessions(Array.from(keySet));
      return res.json({ deletedCount });
    }
    const existing = await readLocalSessions();
    const next = existing.filter((s) => !keySet.has(s.sessionKey));
    await writeLocalSessions(next);
    return res.json({ deletedCount: existing.length - next.length });
  });

  app.delete('/api/local/sessions/:sessionKey', requireAdminAuth, async (req, res) => {
    const { sessionKey } = req.params;
    if (!ID_REGEX.test(sessionKey)) {
      return res.status(400).json({ error: 'Invalid session key.' });
    }
    const deleted = await deleteSessionByKey(sessionKey);
    return res.json({ deleted });
  });

  app.post('/api/local/sessions/:sessionKey/force-submit', requireAdminAuth, async (req, res) => {
    const { sessionKey } = req.params;
    if (!ID_REGEX.test(sessionKey)) {
      return res.status(400).json({ error: 'Invalid session key.' });
    }
    const session = isMongoEnabled()
      ? (await ensureStoreInitialized(), await mongoFindSessionByKey(sessionKey))
      : (await readLocalSessions()).find((s) => s.sessionKey === sessionKey);
    if (!session) {
      return res.status(404).json({ error: 'In-progress exam session not found.' });
    }
    const exam = await findLocalExamById(session.examId);
    if (!exam) {
      await deleteSessionByKey(sessionKey);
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

    const record = await gradeAndSaveLocalSubmission(
      exam,
      session.studentName,
      session.studentRollNo,
      finalAnswers,
      timeTakenSeconds
    );
    return res.status(201).json(record);
  });

  app.get('/api/local/submissions', requireAdminAuth, async (_req, res) => {
    res.json({ submissions: await readLocalSubmissions() });
  });

  app.post('/api/local/submissions/bulk-delete', requireAdminAuth, async (req, res) => {
    const rawIds: unknown[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const idSet = new Set(
      rawIds.filter((id: unknown): id is string => typeof id === 'string' && ID_REGEX.test(id))
    );
    if (idSet.size === 0) {
      return res.status(400).json({ error: 'No valid submissions selected.' });
    }
    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      const deletedCount = await mongoBulkDeleteSubmissions(Array.from(idSet));
      return res.json({ deletedCount });
    }
    const existing = await readLocalSubmissions();
    const next = existing.filter((s) => !idSet.has(s.id));
    await writeLocalSubmissions(next);
    return res.json({ deletedCount: existing.length - next.length });
  });

  app.delete('/api/local/submissions/:submissionId', requireAdminAuth, async (req, res) => {
    const { submissionId } = req.params;
    if (!ID_REGEX.test(submissionId)) {
      return res.status(400).json({ error: 'Invalid submission ID.' });
    }
    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      await mongoDeleteSubmission(submissionId);
      return res.json({ deleted: true });
    }
    const next = (await readLocalSubmissions()).filter((s) => s.id !== submissionId);
    await writeLocalSubmissions(next);
    return res.json({ deleted: true });
  });

  // --- Trainee Directory & Email/Mobile Login APIs ---
  app.post('/api/local/trainees/login', async (req, res) => {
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

    const trainee = await findTraineeByIdentifier(rawId);
    if (!trainee) {
      return res.status(404).json({
        error:
          'This Email or Mobile Number is not found in the registered Trainee list. Please check and try again.',
      });
    }

    const normName = normalizeIdentityPart(trainee.name);
    const normMobile = normalizeIdentityPart(trainee.mobile);
    const normEmail = normalizeIdentityPart(trainee.email);

    let inProgressExamIds: string[];
    let completedExamIds: string[];

    if (isMongoEnabled()) {
      const activity = await mongoFindTraineeStudentActivity(normMobile, normEmail, normName);
      inProgressExamIds = activity.inProgressExamIds;
      completedExamIds = activity.completedExamIds;
    } else {
      const [sessions, submissions] = await Promise.all([
        readLocalSessions(),
        readLocalSubmissions(),
      ]);
      inProgressExamIds = Array.from(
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

      completedExamIds = Array.from(
        new Set(
          submissions
            .filter((sub) => {
              const subRoll = normalizeIdentityPart(sub.studentRollNo);
              return subRoll === normMobile || subRoll === normEmail;
            })
            .map((sub) => sub.examId)
        )
      );
    }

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

  app.get('/api/local/trainees', requireAdminAuth, async (_req, res) => {
    const trainees = await loadAllTrainees();
    return res.json({ trainees });
  });

  app.post('/api/local/trainees', requireAdminAuth, async (req, res) => {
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

    const normEmail = normalizeTraineeEmail(email);
    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      if ((await mongoCountTrainees()) >= MAX_TRAINEES) {
        return res.status(400).json({ error: 'Trainee directory limit reached.' });
      }
      if (await mongoFindTraineeByEmail(normEmail)) {
        return res.status(409).json({ error: 'A trainee with this Email is already registered.' });
      }
      if (await mongoFindTraineeByMobile(mobile)) {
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
      await mongoInsertTrainee(record);
      return res.status(201).json({ trainee: record });
    }

    const all = await loadAllTrainees();
    if (all.length >= MAX_TRAINEES) {
      return res.status(400).json({ error: 'Trainee directory limit reached.' });
    }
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

    const custom = await readCustomTrainees();
    custom.push(record);
    await writeCustomTrainees(custom);
    return res.status(201).json({ trainee: record });
  });

  app.delete('/api/local/trainees/:id', requireAdminAuth, async (req, res) => {
    const id = req.params.id;
    if (!ID_REGEX.test(id)) {
      return res.status(400).json({ error: 'Invalid trainee ID.' });
    }
    const seeded = loadSeededTrainees();
    if (seeded.some((t) => t.id === id)) {
      return res.status(400).json({ error: 'Built-in trainee roster entries cannot be deleted.' });
    }
    if (isMongoEnabled()) {
      await ensureStoreInitialized();
      const deleted = await mongoDeleteTrainee(id);
      if (!deleted) {
        return res.status(404).json({ error: 'Trainee not found.' });
      }
      return res.json({ deleted: true });
    }
    const custom = await readCustomTrainees();
    const next = custom.filter((t) => t.id !== id);
    if (next.length === custom.length) {
      return res.status(404).json({ error: 'Trainee not found.' });
    }
    await writeCustomTrainees(next);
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

  // Ensure unmatched /api/* routes always return JSON (never fall through to HTML)
  app.use('/api', (_req, res) => {
    return res.status(404).json({
      error: 'API route not found. Please restart or redeploy the server with the latest code.',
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

  return app;
}
