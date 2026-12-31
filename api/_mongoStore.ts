import { MongoClient, type Db, type Collection, type Document } from 'mongodb';

export interface MongoMcqQuestion {
  id: string;
  text: string;
  options: string[];
  correctIndex: number;
}

export interface MongoExamRecord {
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
  questions: MongoMcqQuestion[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface MongoSubmissionRecord {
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

export interface MongoSessionRecord {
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

export interface MongoTraineeRecord {
  id: string;
  name: string;
  fatherName: string;
  email: string;
  designation: string;
  mobile: string;
  isSeeded?: boolean;
}

export interface MongoAdminAuthRecord {
  adminId?: string;
  salt: string;
  hash: string;
  claimedAtMs: number;
}

export interface MongoSeedPayload {
  exams: MongoExamRecord[];
  trainees: MongoTraineeRecord[];
  sessions: MongoSessionRecord[];
  submissions: MongoSubmissionRecord[];
  adminAuth: MongoAdminAuthRecord | null;
}

interface TraineeDoc extends MongoTraineeRecord {
  emailLower?: string;
}

interface AppConfigDoc {
  key: string;
  value: MongoAdminAuthRecord;
  updatedAtMs: number;
}

interface MongoQuestionDoc {
  id: string;
  examId: string;
  examTitle: string;
  category: string;
  subject: string;
  order: number;
  text: string;
  options: string[];
  correctIndex: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __examdeskMongoClientPromise: Promise<MongoClient> | undefined;
  // eslint-disable-next-line no-var
  var __examdeskMongoReadyPromise: Promise<void> | undefined;
}

export function getMongoUri(): string {
  return (process.env.MONGODB_URI ?? '').trim();
}

export function isMongoEnabled(): boolean {
  return Boolean(getMongoUri());
}

function getDbNameFromUri(uri: string): string {
  try {
    const afterHost = uri.split('@').pop() ?? uri;
    const pathPart = afterHost.split('?')[0] ?? '';
    const slashIdx = pathPart.indexOf('/');
    if (slashIdx >= 0) {
      const db = pathPart.slice(slashIdx + 1).trim();
      if (db) return db;
    }
  } catch {
    // ignore parse error
  }
  return (process.env.MONGODB_DB_NAME ?? 'examdesk').trim() || 'examdesk';
}

export async function getMongoDb(): Promise<Db> {
  const uri = getMongoUri();
  if (!uri) {
    throw new Error('MONGODB_URI is not configured.');
  }

  if (!globalThis.__examdeskMongoClientPromise) {
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      minPoolSize: 1,
      serverSelectionTimeoutMS: 6000,
      socketTimeoutMS: 20000,
    });
    globalThis.__examdeskMongoClientPromise = client.connect().catch((err) => {
      globalThis.__examdeskMongoClientPromise = undefined;
      throw err;
    });
  }

  const client = await globalThis.__examdeskMongoClientPromise;
  return client.db(getDbNameFromUri(uri));
}

function collections(db: Db): {
  exams: Collection<MongoExamRecord & Document>;
  questions: Collection<MongoQuestionDoc & Document>;
  trainees: Collection<TraineeDoc & Document>;
  sessions: Collection<MongoSessionRecord & Document>;
  submissions: Collection<MongoSubmissionRecord & Document>;
  config: Collection<AppConfigDoc & Document>;
} {
  return {
    exams: db.collection('exams'),
    questions: db.collection('questions'),
    trainees: db.collection('trainees'),
    sessions: db.collection('sessions'),
    submissions: db.collection('submissions'),
    config: db.collection('app_config'),
  };
}

/**
 * Ensures indexes exist and seeds built-in datasets + existing local files once per runtime.
 * Uses $setOnInsert so existing edits in MongoDB are preserved.
 */
export async function ensureMongoReady(getSeedPayload: () => MongoSeedPayload): Promise<void> {
  if (!isMongoEnabled()) return;

  if (!globalThis.__examdeskMongoReadyPromise) {
    globalThis.__examdeskMongoReadyPromise = (async () => {
      const db = await getMongoDb();
      const cols = collections(db);

      await Promise.all([
        cols.exams.createIndex({ id: 1 }, { unique: true }),
        cols.exams.createIndex({ isPublished: 1, createdAtMs: -1 }),
        cols.questions.createIndex({ examId: 1, id: 1 }, { unique: true }),
        cols.questions.createIndex({ examId: 1, order: 1 }),
        cols.questions.createIndex({ category: 1 }),
        cols.trainees.createIndex({ id: 1 }, { unique: true }),
        cols.trainees.createIndex({ emailLower: 1 }),
        cols.trainees.createIndex({ mobile: 1 }),
        cols.sessions.createIndex({ sessionKey: 1 }, { unique: true }),
        cols.sessions.createIndex({ examId: 1 }),
        cols.sessions.createIndex({ lastUpdatedAtMs: -1 }),
        cols.sessions.createIndex({ studentRollNo: 1 }),
        cols.submissions.createIndex({ id: 1 }, { unique: true }),
        cols.submissions.createIndex({ examId: 1, submittedAtMs: -1 }),
        cols.submissions.createIndex({ studentRollNo: 1 }),
        cols.submissions.createIndex({ submittedAtMs: -1 }),
        cols.config.createIndex({ key: 1 }, { unique: true }),
      ]);

      const seed = getSeedPayload();

      if (seed.exams.length > 0) {
        await cols.exams.bulkWrite(
          seed.exams.map((exam) => ({
            updateOne: {
              filter: { id: exam.id },
              update: {
                $setOnInsert: {
                  ...exam,
                  category: exam.category || 'Computer',
                  questions: exam.questions.map((q) => ({ ...q })),
                },
              },
              upsert: true,
            },
          })),
          { ordered: false }
        );
        await cols.exams.updateMany(
          { $or: [{ category: { $exists: false } }, { category: '' }] },
          { $set: { category: 'Computer' } }
        );

        const questionOps = seed.exams.flatMap((exam) =>
          exam.questions.map((q, idx) => ({
            updateOne: {
              filter: { examId: exam.id, id: q.id },
              update: {
                $setOnInsert: {
                  id: q.id,
                  examId: exam.id,
                  examTitle: exam.title,
                  category: exam.category || 'Computer',
                  subject: exam.subject || 'General Module',
                  order: idx + 1,
                  text: q.text,
                  options: [...q.options],
                  correctIndex: q.correctIndex,
                },
              },
              upsert: true,
            },
          }))
        );
        if (questionOps.length > 0) {
          await cols.questions.bulkWrite(questionOps, { ordered: false });
        }
      }

      if (seed.trainees.length > 0) {
        await cols.trainees.bulkWrite(
          seed.trainees.map((t) => ({
            updateOne: {
              filter: { id: t.id },
              update: {
                $setOnInsert: {
                  ...t,
                  emailLower: t.email.trim().toLowerCase(),
                },
              },
              upsert: true,
            },
          })),
          { ordered: false }
        );
      }

      if (seed.submissions.length > 0) {
        await cols.submissions.bulkWrite(
          seed.submissions.map((sub) => ({
            updateOne: {
              filter: { id: sub.id },
              update: { $setOnInsert: { ...sub } },
              upsert: true,
            },
          })),
          { ordered: false }
        );
      }

      if (seed.sessions.length > 0) {
        await cols.sessions.bulkWrite(
          seed.sessions.map((sess) => ({
            updateOne: {
              filter: { sessionKey: sess.sessionKey },
              update: { $setOnInsert: { ...sess } },
              upsert: true,
            },
          })),
          { ordered: false }
        );
      }

      if (seed.adminAuth) {
        await cols.config.updateOne(
          { key: 'admin_auth' },
          {
            $setOnInsert: {
              key: 'admin_auth',
              value: { ...seed.adminAuth },
              updatedAtMs: seed.adminAuth.claimedAtMs || Date.now(),
            },
          },
          { upsert: true }
        );
      }
    })().catch((err) => {
      globalThis.__examdeskMongoReadyPromise = undefined;
      throw err;
    });
  }

  return globalThis.__examdeskMongoReadyPromise;
}

// --- Exams ---
export async function mongoListExams(summaryOnly: boolean): Promise<MongoExamRecord[]> {
  const db = await getMongoDb();
  const cols = collections(db);
  const docs = await cols.exams
    .find(
      {},
      {
        projection: summaryOnly ? { _id: 0, questions: 0 } : { _id: 0 },
      }
    )
    .sort({ createdAtMs: -1 })
    .toArray();

  if (summaryOnly) {
    return docs.map((d) => ({
      ...d,
      category: d.category || 'Computer',
      questions: [],
    })) as MongoExamRecord[];
  }
  return docs.map((d) => ({
    ...d,
    category: d.category || 'Computer',
  })) as MongoExamRecord[];
}

export async function mongoListPublishedExamSummaries(): Promise<
  Array<{
    id: string;
    title: string;
    category: string;
    subject: string;
    description: string;
    durationMinutes: number;
    passingPercent: number;
    questionCount: number;
    createdAtMs: number;
  }>
> {
  const db = await getMongoDb();
  const cols = collections(db);
  const docs = await cols.exams
    .find(
      { isPublished: true },
      {
        projection: {
          _id: 0,
          id: 1,
          title: 1,
          category: 1,
          subject: 1,
          description: 1,
          durationMinutes: 1,
          passingPercent: 1,
          questionCount: 1,
          createdAtMs: 1,
        },
      }
    )
    .sort({ createdAtMs: -1 })
    .toArray();

  return docs.map((exam) => ({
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

export async function mongoFindExamById(examId: string): Promise<MongoExamRecord | null> {
  const db = await getMongoDb();
  const doc = await collections(db).exams.findOne({ id: examId }, { projection: { _id: 0 } });
  if (!doc) return null;
  return { ...(doc as MongoExamRecord), category: doc.category || 'Computer' };
}

export async function mongoUpsertExam(exam: MongoExamRecord): Promise<void> {
  const db = await getMongoDb();
  const cols = collections(db);
  const normalizedCategory = exam.category || 'Computer';
  await cols.exams.replaceOne(
    { id: exam.id },
    { ...exam, category: normalizedCategory, questions: exam.questions.map((q) => ({ ...q })) },
    { upsert: true }
  );
  await cols.questions.deleteMany({ examId: exam.id });
  if (exam.questions.length > 0) {
    await cols.questions.insertMany(
      exam.questions.map((q, idx) => ({
        id: q.id,
        examId: exam.id,
        examTitle: exam.title,
        category: normalizedCategory,
        subject: exam.subject || 'General Module',
        order: idx + 1,
        text: q.text,
        options: [...q.options],
        correctIndex: q.correctIndex,
      })),
      { ordered: false }
    );
  }
}

export async function mongoDeleteExamAndSessions(examId: string): Promise<void> {
  const db = await getMongoDb();
  const cols = collections(db);
  await Promise.all([
    cols.exams.deleteOne({ id: examId }),
    cols.questions.deleteMany({ examId }),
    cols.sessions.deleteMany({ examId }),
  ]);
}

export async function mongoBulkDeleteExamsAndSessions(examIds: string[]): Promise<number> {
  if (examIds.length === 0) return 0;
  const db = await getMongoDb();
  const cols = collections(db);
  const [examRes] = await Promise.all([
    cols.exams.deleteMany({ id: { $in: examIds } }),
    cols.questions.deleteMany({ examId: { $in: examIds } }),
    cols.sessions.deleteMany({ examId: { $in: examIds } }),
  ]);
  return examRes.deletedCount;
}

export async function mongoBulkUpdateExamsPublished(
  examIds: string[],
  isPublished: boolean
): Promise<number> {
  if (examIds.length === 0) return 0;
  const db = await getMongoDb();
  const res = await collections(db).exams.updateMany(
    { id: { $in: examIds } },
    { $set: { isPublished, updatedAtMs: Date.now() } }
  );
  return res.modifiedCount;
}

// --- Sessions ---
export async function mongoListSessions(): Promise<MongoSessionRecord[]> {
  const db = await getMongoDb();
  const docs = await collections(db)
    .sessions.find({}, { projection: { _id: 0 } })
    .sort({ lastUpdatedAtMs: -1 })
    .limit(1000)
    .toArray();
  return docs as MongoSessionRecord[];
}

export async function mongoFindSessionByKey(
  sessionKey: string
): Promise<MongoSessionRecord | null> {
  const db = await getMongoDb();
  const doc = await collections(db).sessions.findOne(
    { sessionKey },
    { projection: { _id: 0 } }
  );
  return (doc as MongoSessionRecord | null) ?? null;
}

export async function mongoUpsertSession(session: MongoSessionRecord): Promise<void> {
  const db = await getMongoDb();
  await collections(db).sessions.replaceOne(
    { sessionKey: session.sessionKey },
    { ...session },
    { upsert: true }
  );
}

export async function mongoDeleteSessionByKey(sessionKey: string): Promise<boolean> {
  const db = await getMongoDb();
  const res = await collections(db).sessions.deleteOne({ sessionKey });
  return res.deletedCount > 0;
}

export async function mongoBulkDeleteSessions(sessionKeys: string[]): Promise<number> {
  if (sessionKeys.length === 0) return 0;
  const db = await getMongoDb();
  const res = await collections(db).sessions.deleteMany({ sessionKey: { $in: sessionKeys } });
  return res.deletedCount;
}

// --- Submissions ---
export async function mongoListSubmissions(): Promise<MongoSubmissionRecord[]> {
  const db = await getMongoDb();
  const docs = await collections(db)
    .submissions.find({}, { projection: { _id: 0 } })
    .sort({ submittedAtMs: -1 })
    .toArray();
  return docs as MongoSubmissionRecord[];
}

export async function mongoInsertSubmission(sub: MongoSubmissionRecord): Promise<void> {
  const db = await getMongoDb();
  await collections(db).submissions.insertOne({ ...sub });
}

export async function mongoDeleteSubmission(submissionId: string): Promise<boolean> {
  const db = await getMongoDb();
  const res = await collections(db).submissions.deleteOne({ id: submissionId });
  return res.deletedCount > 0;
}

export async function mongoBulkDeleteSubmissions(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const db = await getMongoDb();
  const res = await collections(db).submissions.deleteMany({ id: { $in: ids } });
  return res.deletedCount;
}

// --- Trainees ---
export async function mongoListTrainees(): Promise<MongoTraineeRecord[]> {
  const db = await getMongoDb();
  const docs = await collections(db)
    .trainees.find({}, { projection: { _id: 0, emailLower: 0 } })
    .toArray();
  return docs as MongoTraineeRecord[];
}

export async function mongoCountTrainees(): Promise<number> {
  const db = await getMongoDb();
  return collections(db).trainees.countDocuments();
}

export async function mongoFindTraineeByEmail(emailLower: string): Promise<MongoTraineeRecord | null> {
  const db = await getMongoDb();
  const doc = await collections(db).trainees.findOne(
    { emailLower },
    { projection: { _id: 0, emailLower: 0 } }
  );
  return (doc as MongoTraineeRecord | null) ?? null;
}

export async function mongoFindTraineeByMobile(mobile: string): Promise<MongoTraineeRecord | null> {
  const db = await getMongoDb();
  const doc = await collections(db).trainees.findOne(
    { mobile },
    { projection: { _id: 0, emailLower: 0 } }
  );
  return (doc as MongoTraineeRecord | null) ?? null;
}

export async function mongoFindTraineeStudentActivity(
  normMobile: string,
  normEmail: string,
  normName: string
): Promise<{ inProgressExamIds: string[]; completedExamIds: string[] }> {
  const db = await getMongoDb();
  const cols = collections(db);
  const candidates = Array.from(new Set([normMobile, normEmail].filter(Boolean)));
  const regexList = candidates.map(
    (c) => new RegExp(`^${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
  );

  const [sessionDocs, subDocs] = await Promise.all([
    cols.sessions
      .find(
        regexList.length > 0 ? { studentRollNo: { $in: regexList } } : {},
        { projection: { _id: 0, examId: 1, studentName: 1, studentRollNo: 1 } }
      )
      .toArray(),
    cols.submissions
      .find(
        regexList.length > 0 ? { studentRollNo: { $in: regexList } } : {},
        { projection: { _id: 0, examId: 1, studentRollNo: 1 } }
      )
      .toArray(),
  ]);

  const norm = (v: string) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const inProgressExamIds = Array.from(
    new Set(
      sessionDocs
        .filter((s) => {
          const sRoll = norm(s.studentRollNo);
          const sName = norm(s.studentName);
          return (
            sRoll === normMobile ||
            sRoll === normEmail ||
            (sName === normName && sRoll === normMobile)
          );
        })
        .map((s) => s.examId)
    )
  );

  const completedExamIds = Array.from(
    new Set(
      subDocs
        .filter((sub) => {
          const subRoll = norm(sub.studentRollNo);
          return subRoll === normMobile || subRoll === normEmail;
        })
        .map((sub) => sub.examId)
    )
  );

  return { inProgressExamIds, completedExamIds };
}

export async function mongoInsertTrainee(record: MongoTraineeRecord): Promise<void> {
  const db = await getMongoDb();
  await collections(db).trainees.insertOne({
    ...record,
    emailLower: record.email.trim().toLowerCase(),
  });
}

export async function mongoDeleteTrainee(id: string): Promise<boolean> {
  const db = await getMongoDb();
  const res = await collections(db).trainees.deleteOne({ id });
  return res.deletedCount > 0;
}

// --- Admin Auth ---
export async function mongoGetAdminAuth(): Promise<MongoAdminAuthRecord | null> {
  const db = await getMongoDb();
  const doc = await collections(db).config.findOne(
    { key: 'admin_auth' },
    { projection: { _id: 0, value: 1 } }
  );
  return doc?.value ?? null;
}

export async function mongoSetAdminAuth(auth: MongoAdminAuthRecord): Promise<void> {
  const db = await getMongoDb();
  await collections(db).config.updateOne(
    { key: 'admin_auth' },
    { $set: { key: 'admin_auth', value: { ...auth }, updatedAtMs: Date.now() } },
    { upsert: true }
  );
}
