import readXlsxFile from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';
import { ImportedModuleGroup, LIMITS, MCQQuestion, SpreadsheetImportResult } from '../types';

const MAX_SHEETS = 30;
const MAX_ROWS = 2000;

function normalizeHeaderKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function cleanQuestionText(text: string): string {
  return text
    .replace(/^\s*(?:Q\.?\s*)?\d+\s*[.):-]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanOptionText(text: string): string {
  return text
    .replace(/^\s*(?:\(?[a-fA-F]\)|\(?[a-fA-F]\.|[a-fA-F]\s*[-:)]|\(?[1-6]\)|\(?[1-6]\.)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  if (value instanceof Date) return value.toISOString().slice(0, 10);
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
      if (rows.length >= MAX_ROWS) break;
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

export async function parseSpreadsheetInBrowser(file: File): Promise<SpreadsheetImportResult> {
  const lowerName = file.name.toLowerCase();
  if (!lowerName.endsWith('.xlsx') && !lowerName.endsWith('.csv')) {
    throw new Error('Please upload an Excel (.xlsx) or CSV (.csv) file.');
  }

  const baseFileName =
    file.name
      .replace(/\.(xlsx|xls|csv)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim()
      .slice(0, 100) || 'General Module';

  const sheetDataList: Array<{ sheetName: string; rows: string[][] }> = [];

  if (lowerName.endsWith('.csv')) {
    const text = await file.text();
    sheetDataList.push({ sheetName: baseFileName, rows: parseCsvRows(text) });
  } else {
    const worksheets = (await readXlsxFile(file)).slice(0, MAX_SHEETS);
    for (const ws of worksheets) {
      const rows: string[][] = [];
      for (const rawRow of ws.data) {
        if (rows.length >= MAX_ROWS) break;
        const cells = rawRow.slice(0, 20).map((cell) => extractCellText(cell));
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

      const rawModule = colMap.moduleCol >= 0 ? (row[colMap.moduleCol] ?? '').trim() : '';
      const moduleName = (rawModule || defaultModuleName).slice(0, 120) || 'General Module';

      const bucket = moduleBuckets.get(moduleName) ?? [];
      if (bucket.length < LIMITS.MAX_QUESTIONS) {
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

  const modules: ImportedModuleGroup[] = Array.from(moduleBuckets.entries()).map(
    ([moduleName, questions]) => ({
      moduleName,
      questions,
    })
  );

  const totalQuestions = modules.reduce((sum, m) => sum + m.questions.length, 0);
  if (totalQuestions === 0) {
    throw new Error(
      'No valid MCQ rows found. Include columns: Module (optional), Question, Option A, Option B, Option C, Option D, Correct Answer.'
    );
  }

  return {
    fileName: file.name,
    totalQuestions,
    skippedRows,
    modules,
  };
}

export async function downloadSampleExcelTemplate(): Promise<void> {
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

  await writeXlsxFile([headerRow, ...dataRows], {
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
  }).toFile('examdesk-question-template.xlsx');
}

export async function exportExamQuestionsToXlsx(exam: {
  id: string;
  title: string;
  subject: string;
  questions: Array<{ text: string; options: string[]; correctIndex: number }>;
}): Promise<void> {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
  const headerRow = [
    { value: 'Module', fontWeight: 'bold' as const },
    { value: 'Question', fontWeight: 'bold' as const },
    { value: 'Option A', fontWeight: 'bold' as const },
    { value: 'Option B', fontWeight: 'bold' as const },
    { value: 'Option C', fontWeight: 'bold' as const },
    { value: 'Option D', fontWeight: 'bold' as const },
    { value: 'Correct Answer', fontWeight: 'bold' as const },
  ];

  const dataRows = exam.questions.map((q) => {
    const opts = Array.isArray(q.options) ? q.options : [];
    const correctLetter = letters[q.correctIndex] ?? 'A';
    return [
      { type: String, value: exam.subject || 'Computer Module' },
      { type: String, value: q.text || '' },
      { type: String, value: opts[0] || '' },
      { type: String, value: opts[1] || '' },
      { type: String, value: opts[2] || '' },
      { type: String, value: opts[3] || '' },
      { type: String, value: correctLetter },
    ];
  });

  const safeName = (exam.id || exam.title || 'exam')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

  await writeXlsxFile([headerRow, ...dataRows], {
    sheet: 'Questions',
    columns: [
      { width: 26 },
      { width: 52 },
      { width: 22 },
      { width: 22 },
      { width: 22 },
      { width: 22 },
      { width: 16 },
    ],
  }).toFile(`${safeName || 'exam'}-questions.xlsx`);
}
