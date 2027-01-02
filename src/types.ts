export interface MCQQuestion {
  id: string;
  text: string;
  options: string[];
  correctIndex: number;
}

export interface ExamDoc {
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
  questionsToServe?: number | null;
  showResultBreakdown: boolean;
  isPublished: boolean;
  questionCount: number;
  questions: MCQQuestion[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ExamDraft {
  title: string;
  category?: string;
  subject: string;
  description: string;
  durationMinutes: number;
  passingPercent: number;
  marksPerQuestion: number;
  negativeMarking: number;
  shuffleQuestions: boolean;
  questionsToServe?: number | null;
  showResultBreakdown: boolean;
  isPublished: boolean;
  questions: MCQQuestion[];
}

export interface SubmissionDoc {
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
  answers: number[]; // index selected per served question, -1 if skipped
  questionIndices?: number[]; // original pool indices served in order
  submittedAtMs: number;
}

export interface ExamSessionDoc {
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

export interface ExamSessionSavePayload {
  examId: string;
  studentName: string;
  studentRollNo: string;
  questionOrder: number[];
  savedAnswers: number[];
  visitedIndices: number[];
  markedIndices: number[];
  currentSlot: number;
  pendingOption: number;
  remainingSeconds: number;
}

export interface PdfExtractionResult {
  title: string;
  subject: string;
  pageCount: number;
  processedPages: number;
  detectedMode: string;
  questions: MCQQuestion[];
}

export interface PublicExamSummary {
  id: string;
  title: string;
  category?: string;
  subject: string;
  description: string;
  durationMinutes: number;
  passingPercent: number;
  questionCount: number;
  questionsToServe?: number | null;
  createdAtMs: number;
}

export interface QuestionBankEntry {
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

export interface ImportedModuleGroup {
  moduleName: string;
  questions: MCQQuestion[];
}

export interface SpreadsheetImportResult {
  fileName: string;
  totalQuestions: number;
  skippedRows: number;
  modules: ImportedModuleGroup[];
}

export interface TraineeRecord {
  id: string;
  name: string;
  fatherName: string;
  email: string;
  designation: string;
  mobile: string;
  isSeeded?: boolean;
}

export interface TraineeExamStatus {
  inProgressExamIds: string[];
  completedExamIds: string[];
}

// Validation limits synchronized verbatim with firebase-blueprint.json & firestore.rules
export const LIMITS = {
  TITLE_MAX: 200,
  SUBJECT_MAX: 120,
  DESCRIPTION_MAX: 500,
  OWNER_NAME_MAX: 120,
  STUDENT_NAME_MAX: 120,
  STUDENT_ROLL_MAX: 60,
  MIN_DURATION: 1,
  MAX_DURATION: 360,
  MIN_PASS_PERCENT: 0,
  MAX_PASS_PERCENT: 100,
  MIN_MARKS: 1,
  MAX_MARKS: 100,
  MIN_NEGATIVE: 0,
  MAX_NEGATIVE: 10,
  MAX_QUESTIONS: 2000,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
} as const;
