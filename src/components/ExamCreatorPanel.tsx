import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FileUp,
  Layers,
  ListChecks,
  Loader2,
  Plus,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  ExamDoc,
  ExamDraft,
  ImportedModuleGroup,
  LIMITS,
  MCQQuestion,
  PdfExtractionResult,
  QuestionBankEntry,
} from '../types';
import {
  exportExamQuestionsFile,
  getShareableExamUrl,
  importSpreadsheetFile,
  listQuestionBank,
  safeParseJson,
} from '../lib/examService';

interface ExamCreatorPanelProps {
  editingExam: ExamDoc | null;
  focusSection?: 'settings' | 'questions';
  adminToken?: string | null;
  lanBaseUrl?: string | null;
  existingModules?: string[];
  onSave: (draft: ExamDraft, existingExamId?: string) => Promise<ExamDoc>;
  onCancel: () => void;
  onOpenExam: (examId: string) => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const PAGE_SIZE = 20;

export const ExamCreatorPanel: React.FC<ExamCreatorPanelProps> = ({
  editingExam,
  focusSection = 'settings',
  adminToken,
  lanBaseUrl,
  existingModules = [],
  onSave,
  onCancel,
  onOpenExam,
}) => {
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const questionBankRef = useRef<HTMLElement | null>(null);

  const [sourceTab, setSourceTab] = useState<'pdf' | 'excel' | 'bank'>(() =>
    focusSection === 'questions' && adminToken ? 'bank' : 'pdf'
  );

  const [title, setTitle] = useState(editingExam?.title ?? '');
  const [category, setCategory] = useState(editingExam?.category || 'Computer');
  const [subject, setSubject] = useState(editingExam?.subject ?? '');
  const [description, setDescription] = useState(
    editingExam?.description ??
      'Read each question carefully and select the best option. Your test will submit automatically when the timer ends.'
  );
  const [durationMinutes, setDurationMinutes] = useState(editingExam?.durationMinutes ?? 30);
  const [passingPercent, setPassingPercent] = useState(editingExam?.passingPercent ?? 40);
  const [marksPerQuestion, setMarksPerQuestion] = useState(editingExam?.marksPerQuestion ?? 1);
  const [negativeMarking, setNegativeMarking] = useState(editingExam?.negativeMarking ?? 0);
  const [shuffleQuestions, setShuffleQuestions] = useState(editingExam?.shuffleQuestions ?? false);
  const [questionsToServeInput, setQuestionsToServeInput] = useState<string>(() =>
    editingExam?.questionsToServe ? String(editingExam.questionsToServe) : ''
  );
  const [showResultBreakdown, setShowResultBreakdown] = useState(
    editingExam?.showResultBreakdown ?? true
  );
  const [isPublished, setIsPublished] = useState(editingExam?.isPublished ?? true);
  const [questions, setQuestions] = useState<MCQQuestion[]>(editingExam?.questions ?? []);

  // MongoDB Question Bank Selector state
  const [bankLoaded, setBankLoaded] = useState(false);
  const [bankLoading, setBankLoading] = useState(false);
  const [bankError, setBankError] = useState<string | null>(null);
  const [bankQuestions, setBankQuestions] = useState<QuestionBankEntry[]>([]);
  const [bankExams, setBankExams] = useState<
    Array<{ examId: string; examTitle: string; category: string; subject: string; count: number }>
  >([]);
  const [bankExamFilter, setBankExamFilter] = useState<string>('computer-objective-all-845');
  const [bankSearch, setBankSearch] = useState('');
  const [bankPage, setBankPage] = useState(1);
  const [selectedBankKeys, setSelectedBankKeys] = useState<Set<string>>(new Set());
  const [bankRangeFrom, setBankRangeFrom] = useState('1');
  const [bankRangeTo, setBankRangeTo] = useState('100');
  const [bankRandomPickCount, setBankRandomPickCount] = useState('100');
  const [showModuleMix, setShowModuleMix] = useState(false);
  const [moduleMixCounts, setModuleMixCounts] = useState<Record<string, string>>({});

  const [extractMode, setExtractMode] = useState<'auto' | 'extract' | 'generate'>('auto');
  const [targetGenCount, setTargetGenCount] = useState(20);
  const [isDragging, setIsDragging] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extractStatus, setExtractStatus] = useState('');
  const [extractMeta, setExtractMeta] = useState<{
    fileName: string;
    detailText: string;
    count: number;
  } | null>(null);
  const [sampleAvailable, setSampleAvailable] = useState(false);

  // Multi-module Excel batch import state
  const [detectedModules, setDetectedModules] = useState<ImportedModuleGroup[]>([]);
  const [selectedModuleNames, setSelectedModuleNames] = useState<Set<string>>(new Set());
  const [activeLoadedModule, setActiveLoadedModule] = useState<string | null>(null);
  const [batchPublishing, setBatchPublishing] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedExams, setSavedExams] = useState<ExamDoc[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/sample-pdf-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.available) setSampleAvailable(true);
      })
      .catch(() => {
        // ignore
      });
  }, []);

  useEffect(() => {
    if (focusSection === 'questions' && sourceTab !== 'bank' && questionBankRef.current) {
      window.setTimeout(() => {
        questionBankRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    }
  }, [focusSection, editingExam?.id]);

  const loadStoredQuestionBank = async () => {
    if (!adminToken || bankLoading) return;
    setBankLoading(true);
    setBankError(null);
    try {
      const data = await listQuestionBank(adminToken);
      setBankQuestions(data.questions);
      setBankExams(data.exams);
      setBankLoaded(true);
      if (
        data.exams.length > 0 &&
        !data.exams.some((e) => e.examId === bankExamFilter) &&
        bankExamFilter !== 'all'
      ) {
        setBankExamFilter('all');
      }
    } catch (err) {
      setBankError(err instanceof Error ? err.message : 'Unable to load MongoDB question bank.');
    } finally {
      setBankLoading(false);
    }
  };

  useEffect(() => {
    if (sourceTab === 'bank' && !bankLoaded && !bankLoading && adminToken) {
      void loadStoredQuestionBank();
    }
  }, [sourceTab, bankLoaded, bankLoading, adminToken]);

  const bankFilteredQuestions = (() => {
    const qNeedle = bankSearch.trim().toLowerCase();
    return bankQuestions.filter((item) => {
      if (bankExamFilter !== 'all' && item.examId !== bankExamFilter) return false;
      if (!qNeedle) return true;
      return (
        String(item.order).includes(qNeedle) ||
        item.text.toLowerCase().includes(qNeedle) ||
        item.options.some((o) => o.toLowerCase().includes(qNeedle))
      );
    });
  })();

  const bankKey = (q: QuestionBankEntry) => `${q.examId}::${q.id}`;
  const bankTotalPages = Math.max(1, Math.ceil(bankFilteredQuestions.length / 25));
  const safeBankPage = Math.min(bankPage, bankTotalPages);
  const visibleBankQuestions = bankFilteredQuestions.slice(
    (safeBankPage - 1) * 25,
    safeBankPage * 25
  );

  const toggleBankQuestion = (key: string) => {
    setSelectedBankKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectAllFilteredBank = () => {
    setSelectedBankKeys((prev) => {
      const next = new Set(prev);
      for (const item of bankFilteredQuestions) next.add(bankKey(item));
      return next;
    });
  };

  const clearSelectedBank = () => setSelectedBankKeys(new Set());

  const selectBankRange = () => {
    const from = Math.max(1, Number(bankRangeFrom) || 1);
    const to = Math.max(from, Number(bankRangeTo) || from);
    setSelectedBankKeys((prev) => {
      const next = new Set(prev);
      bankFilteredQuestions.forEach((item, idx) => {
        const pos = bankExamFilter !== 'all' ? item.order : idx + 1;
        if (pos >= from && pos <= to) next.add(bankKey(item));
      });
      return next;
    });
  };

  const pickRandomFromBank = () => {
    const count = Math.max(1, Math.min(bankFilteredQuestions.length, Number(bankRandomPickCount) || 100));
    const pool = [...bankFilteredQuestions];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const next = new Set<string>();
    for (const item of pool.slice(0, count)) {
      next.add(bankKey(item));
    }
    setSelectedBankKeys(next);
  };

  const applyModuleMixCounts = (mode: 'append' | 'replace') => {
    const picked: QuestionBankEntry[] = [];
    for (const ex of bankExams) {
      const raw = (moduleMixCounts[ex.examId] ?? '').trim();
      if (!raw) continue;
      const reqCount = Math.max(0, Math.round(Number(raw) || 0));
      if (reqCount <= 0) continue;
      const pool = bankQuestions.filter((q) => q.examId === ex.examId);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      picked.push(...pool.slice(0, Math.min(pool.length, reqCount)));
    }
    if (picked.length === 0) {
      setError('Enter question count in at least one Module above.');
      return;
    }
    const nextSelected = new Set<string>();
    for (const item of picked) nextSelected.add(bankKey(item));
    setSelectedBankKeys(nextSelected);
    const converted: MCQQuestion[] = picked.map((item, idx) => ({
      id: `q_${idx + 1}`,
      text: item.text,
      options: [...item.options],
      correctIndex: item.correctIndex,
    }));
    if (mode === 'replace') {
      setQuestions(converted.slice(0, LIMITS.MAX_QUESTIONS));
    } else {
      setQuestions((prev) => {
        const existingTexts = new Set(prev.map((q) => q.text.trim().toLowerCase()));
        const uniqueAdds = converted.filter((q) => !existingTexts.has(q.text.trim().toLowerCase()));
        return [...prev, ...uniqueAdds]
          .slice(0, LIMITS.MAX_QUESTIONS)
          .map((q, idx) => ({ ...q, id: `q_${idx + 1}` }));
      });
    }
    setShuffleQuestions(true);
    setCurrentPage(1);
    setError(null);
  };

  const applySelectedFromBank = (mode: 'append' | 'replace') => {
    const chosen = bankQuestions.filter((item) => selectedBankKeys.has(bankKey(item)));
    if (chosen.length === 0) {
      setError('Please select at least one question from the Question Bank.');
      return;
    }
    const converted: MCQQuestion[] = chosen.map((item, idx) => ({
      id: `q_${idx + 1}`,
      text: item.text,
      options: [...item.options],
      correctIndex: item.correctIndex,
    }));

    if (mode === 'replace') {
      const capped = converted.slice(0, LIMITS.MAX_QUESTIONS);
      setQuestions(capped);
      if (!editingExam && !title.trim()) {
        const sourceExam = bankExams.find((e) => e.examId === bankExamFilter);
        if (sourceExam) {
          setTitle(`${sourceExam.examTitle} - Custom (${capped.length} Qs)`.slice(0, LIMITS.TITLE_MAX));
          setSubject(sourceExam.subject.slice(0, LIMITS.SUBJECT_MAX));
        }
      }
      if (!editingExam) {
        setDurationMinutes(suggestDuration(Number(questionsToServeInput) || capped.length));
      }
    } else {
      setQuestions((prev) => {
        const existingTexts = new Set(prev.map((q) => q.text.trim().toLowerCase()));
        const uniqueAdds = converted.filter(
          (q) => !existingTexts.has(q.text.trim().toLowerCase())
        );
        const merged = [...prev, ...uniqueAdds].slice(0, LIMITS.MAX_QUESTIONS);
        return merged.map((q, idx) => ({ ...q, id: `q_${idx + 1}` }));
      });
    }
    setCurrentPage(1);
    setError(null);
  };

  const suggestDuration = (questionCount: number) =>
    Math.min(90, Math.max(10, Math.round(questionCount * 0.6)));

  const applyExtractionResult = (data: PdfExtractionResult, fileName: string) => {
    setDetectedModules([]);
    setSelectedModuleNames(new Set());
    setActiveLoadedModule(null);
    setQuestions(data.questions);
    if (!title.trim() || !editingExam) {
      setTitle(data.title);
    }
    if (!subject.trim() || !editingExam) {
      setSubject(data.subject);
    }
    if (!editingExam) {
      setDurationMinutes(suggestDuration(data.questions.length));
    }
    setExtractMeta({
      fileName,
      detailText: `${data.pageCount} pages · ${data.detectedMode}`,
      count: data.questions.length,
    });
    setCurrentPage(1);
    setSearchQuery('');
  };

  const loadModuleIntoEditor = (mod: ImportedModuleGroup) => {
    setQuestions(mod.questions);
    setSubject(mod.moduleName);
    setTitle(`${mod.moduleName} - Objective Exam`);
    if (!editingExam) {
      setDurationMinutes(suggestDuration(mod.questions.length));
    }
    setActiveLoadedModule(mod.moduleName);
    setCurrentPage(1);
    setSearchQuery('');
  };

  const handleCombineAllModules = () => {
    if (detectedModules.length === 0) return;
    const combined: MCQQuestion[] = [];
    for (const mod of detectedModules) {
      for (const q of mod.questions) {
        if (combined.length >= LIMITS.MAX_QUESTIONS) break;
        combined.push({ ...q, id: `q_${combined.length + 1}` });
      }
    }
    setQuestions(combined);
    setSubject(detectedModules.map((m) => m.moduleName).join(', ').slice(0, LIMITS.SUBJECT_MAX));
    setTitle('Combined Objective Question Bank');
    if (!editingExam) {
      setDurationMinutes(suggestDuration(combined.length));
    }
    setActiveLoadedModule(null);
    setCurrentPage(1);
    setSearchQuery('');
  };

  const handlePdfUpload = async (file: File) => {
    setError(null);
    setSavedExams([]);
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setError('Please select a valid PDF (.pdf) document.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError('PDF exceeds the 25 MB file size limit.');
      return;
    }

    setExtracting(true);
    setExtractStatus(`Reading "${file.name}" and extracting multiple-choice questions...`);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('mode', extractMode);
      if (extractMode === 'generate') {
        formData.append('questionCount', String(targetGenCount));
      }

      const res = await fetch('/api/extract-pdf', {
        method: 'POST',
        body: formData,
      });
      const data = await safeParseJson<PdfExtractionResult & { error?: string }>(res);
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to process PDF.');
      }
      applyExtractionResult(data, file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF extraction failed.');
    } finally {
      setExtracting(false);
      setExtractStatus('');
    }
  };

  const handleExcelUpload = async (file: File) => {
    setError(null);
    setSavedExams([]);
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
      setError('Please select an Excel (.xlsx) or CSV (.csv) spreadsheet file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Spreadsheet exceeds the 10 MB file size limit.');
      return;
    }

    setExtracting(true);
    setExtractStatus(`Reading "${file.name}" and grouping questions by module...`);

    try {
      const result = await importSpreadsheetFile(file);
      setDetectedModules(result.modules);
      setSelectedModuleNames(new Set(result.modules.map((m) => m.moduleName)));

      const firstModule = result.modules[0];
      if (firstModule) {
        loadModuleIntoEditor(firstModule);
      }

      setExtractMeta({
        fileName: result.fileName,
        detailText: `${result.modules.length} module${result.modules.length === 1 ? '' : 's'}${
          result.skippedRows > 0 ? ` · ${result.skippedRows} empty/invalid rows skipped` : ''
        }`,
        count: result.totalQuestions,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel / CSV import failed.');
    } finally {
      setExtracting(false);
      setExtractStatus('');
    }
  };

  const handleLoadSamplePdf = async () => {
    setError(null);
    setSavedExams([]);
    setExtracting(true);
    setExtractStatus(
      'Analyzing all 10 pages of Question Bank PDF and detecting highlighted answers...'
    );

    try {
      const res = await fetch('/api/extract-sample', { method: 'POST' });
      const data = await safeParseJson<PdfExtractionResult & { error?: string }>(res);
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to load sample PDF.');
      }
      applyExtractionResult(data, 'Question Bank - Additional Type Questions.pdf');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sample PDF extraction failed.');
    } finally {
      setExtracting(false);
      setExtractStatus('');
    }
  };

  const handlePublishSelectedModules = async () => {
    const chosen = detectedModules.filter((m) => selectedModuleNames.has(m.moduleName));
    if (chosen.length === 0) {
      setError('Select at least one Question Module to publish.');
      return;
    }
    setError(null);
    setBatchPublishing(true);
    try {
      const createdList: ExamDoc[] = [];
      for (const mod of chosen) {
        const draft: ExamDraft = {
          title: `${mod.moduleName} - Objective Exam`.slice(0, LIMITS.TITLE_MAX),
          category: category.trim() || 'Computer',
          subject: mod.moduleName.slice(0, LIMITS.SUBJECT_MAX),
          description: description.trim(),
          durationMinutes: Number(durationMinutes) || suggestDuration(mod.questions.length),
          passingPercent: Number(passingPercent) || 40,
          marksPerQuestion: Number(marksPerQuestion) || 1,
          negativeMarking: Number(negativeMarking) || 0,
          shuffleQuestions,
          showResultBreakdown,
          isPublished,
          questions: mod.questions,
        };
        const created = await onSave(draft);
        createdList.push(created);
      }
      setSavedExams(createdList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish module exams.');
    } finally {
      setBatchPublishing(false);
    }
  };

  const toggleModuleSelected = (moduleName: string) => {
    setSelectedModuleNames((prev) => {
      const next = new Set(prev);
      if (next.has(moduleName)) next.delete(moduleName);
      else next.add(moduleName);
      return next;
    });
  };

  const updateQuestion = (index: number, patch: Partial<MCQQuestion>) => {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  };

  const updateOption = (qIndex: number, optIndex: number, value: string) => {
    setQuestions((prev) =>
      prev.map((q, i) => {
        if (i !== qIndex) return q;
        const nextOpts = [...q.options];
        nextOpts[optIndex] = value;
        return { ...q, options: nextOpts };
      })
    );
  };

  const addQuestion = () => {
    if (questions.length >= LIMITS.MAX_QUESTIONS) {
      setError(`Maximum ${LIMITS.MAX_QUESTIONS} questions per exam.`);
      return;
    }
    const next: MCQQuestion = {
      id: `q_${Date.now()}`,
      text: '',
      options: ['', '', '', ''],
      correctIndex: 0,
    };
    const nextList = [...questions, next];
    setQuestions(nextList);
    setSearchQuery('');
    setCurrentPage(Math.ceil(nextList.length / PAGE_SIZE));
  };

  const removeQuestion = (index: number) => {
    setQuestions((prev) => prev.filter((_, i) => i !== index));
  };

  const shuffleQuestionsBank = () => {
    if (questions.length < 2) return;
    setQuestions((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [next[i], next[j]] = [next[j], next[i]];
      }
      return next;
    });
    setCurrentPage(1);
  };

  const handleDownloadBank = async () => {
    if (questions.length === 0) return;
    await exportExamQuestionsFile({
      id: editingExam?.id ?? 'draft-exam',
      title: title.trim() || 'exam',
      category: category.trim() || 'Computer',
      subject: subject.trim() || 'Computer Module',
      description,
      ownerId: editingExam?.ownerId ?? 'local_host',
      ownerName: editingExam?.ownerName ?? 'Local Admin',
      durationMinutes: Number(durationMinutes) || 30,
      passingPercent: Number(passingPercent) || 40,
      marksPerQuestion: Number(marksPerQuestion) || 1,
      negativeMarking: Number(negativeMarking) || 0,
      shuffleQuestions,
      showResultBreakdown,
      isPublished,
      questionCount: questions.length,
      questions,
      createdAtMs: editingExam?.createdAtMs ?? Date.now(),
      updatedAtMs: Date.now(),
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Please enter an exam title.');
      return;
    }
    if (questions.length === 0) {
      setError('Upload a PDF/Excel file or add at least one multiple-choice question.');
      return;
    }
    const emptyStemIdx = questions.findIndex((q) => !q.text.trim());
    if (emptyStemIdx !== -1) {
      setError(`Question #${emptyStemIdx + 1} is missing question text.`);
      return;
    }

    setSaving(true);
    const parsedServeRaw = Math.round(Number(questionsToServeInput));
    const parsedQuestionsToServe =
      questionsToServeInput.trim() !== '' &&
      Number.isFinite(parsedServeRaw) &&
      parsedServeRaw > 0 &&
      parsedServeRaw < questions.length
        ? parsedServeRaw
        : null;
    try {
      const saved = await onSave(
        {
          title: title.trim(),
          category: category.trim() || 'Computer',
          subject: subject.trim() || 'General Module',
          description: description.trim(),
          durationMinutes: Number(durationMinutes) || 30,
          passingPercent: Number(passingPercent) || 40,
          marksPerQuestion: Number(marksPerQuestion) || 1,
          negativeMarking: Number(negativeMarking) || 0,
          shuffleQuestions,
          questionsToServe: parsedQuestionsToServe,
          showResultBreakdown,
          isPublished,
          questions,
        },
        editingExam?.id
      );
      setSavedExams([saved]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save exam.');
    } finally {
      setSaving(false);
    }
  };

  const copyDirectLink = async (examId: string) => {
    const url = getShareableExamUrl(examId, lanBaseUrl);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(examId);
      setTimeout(() => setCopiedId((curr) => (curr === examId ? null : curr)), 2000);
    } catch {
      // fallback
    }
  };

  const filteredIndexed = questions
    .map((q, index) => ({ q, index }))
    .filter(({ q, index }) => {
      if (!searchQuery.trim()) return true;
      const needle = searchQuery.toLowerCase();
      return (
        String(index + 1).includes(needle) ||
        q.text.toLowerCase().includes(needle) ||
        q.options.some((o) => o.toLowerCase().includes(needle))
      );
    });

  const totalPages = Math.max(1, Math.ceil(filteredIndexed.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const visibleQuestions = filteredIndexed.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  // Success screen (supports both single published exam AND multiple module exams)
  if (savedExams.length > 0) {
    const isMulti = savedExams.length > 1;
    return (
      <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-xl p-8">
        <div className="flex items-center gap-3 text-emerald-700 mb-3">
          <CheckCircle2 className="w-6 h-6 shrink-0" />
          <h2 className="text-xl font-bold text-slate-900">
            {isMulti
              ? `${savedExams.length} Separate Module Exams Published`
              : editingExam
              ? 'Exam Updated'
              : 'Exam Published & Ready'}
          </h2>
        </div>
        <p className="text-sm text-slate-600 mb-6">
          {isMulti
            ? 'Each Question Module now has its own separate CBT exam and direct URL. Share any individual module link or open the Home page to let students pick their module.'
            : 'Share this direct URL with students. Opening the link immediately prompts for their name and starts the timed objective test.'}
        </p>

        <div className="space-y-3 mb-6">
          {savedExams.map((exam) => {
            const shareUrl = getShareableExamUrl(exam.id, lanBaseUrl);
            return (
              <div
                key={exam.id}
                className="bg-slate-50 border border-slate-200 rounded-lg p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-[#064E4B]">
                      {exam.subject || 'General Module'}
                    </span>
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {exam.title}
                    </div>
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums shrink-0">
                    {exam.questionCount} Qs · {exam.durationMinutes} min · Pass {exam.passingPercent}%
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <code className="flex-1 text-xs sm:text-sm font-mono text-slate-900 bg-white border border-slate-200 rounded-md px-3 py-2 truncate">
                    {shareUrl}
                  </code>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyDirectLink(exam.id)}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#064E4B] hover:bg-[#053D3A] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedId === exam.id ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === exam.id ? 'Copied' : 'Copy Link'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenExam(exam.id)}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Back to All Module Exams
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-8">
      {/* Section 1: Import from PDF or Excel / CSV */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-5">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              1. Import Questions from PDF or Excel / CSV
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Upload a PDF for AI extraction, or upload an Excel (.xlsx) / CSV file with separate sheets or a Module column to create separate exams per module.
            </p>
          </div>

          {/* Source switcher: Question Bank vs PDF vs Excel */}
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start shrink-0">
            {adminToken && (
              <button
                type="button"
                onClick={() => {
                  setSourceTab('bank');
                  setError(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  sourceTab === 'bank'
                    ? 'bg-white text-[#064E4B] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ListChecks className="w-3.5 h-3.5" />
                Question Bank (Select)
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSourceTab('pdf');
                setError(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                sourceTab === 'pdf'
                  ? 'bg-white text-[#064E4B] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              PDF (AI Extract)
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceTab('excel');
                setError(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                sourceTab === 'excel'
                  ? 'bg-white text-[#064E4B] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel / CSV
            </button>
          </div>
        </div>

        {/* PDF Mode Controls */}
        {sourceTab === 'pdf' && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'auto', label: 'Auto-Detect' },
                  { id: 'extract', label: 'Extract Q-Bank' },
                  { id: 'generate', label: 'Generate Notes' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setExtractMode(opt.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    extractMode === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {extractMode === 'generate' && (
              <div className="flex items-center gap-2 text-sm text-slate-700">
                <label htmlFor="targetGenCount" className="text-xs font-medium">
                  Target MCQs:
                </label>
                <input
                  id="targetGenCount"
                  type="number"
                  min={5}
                  max={100}
                  value={targetGenCount}
                  onChange={(e) => setTargetGenCount(Number(e.target.value) || 20)}
                  className="w-20 px-2.5 py-1 border border-slate-300 rounded-md font-mono text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                />
              </div>
            )}
          </div>
        )}

        {/* Excel Helper Bar */}
        {sourceTab === 'excel' && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-600">
            <div>
              <span className="font-semibold text-slate-800">Supported columns: </span>
              <code className="font-mono text-slate-700">
                Module, Question, Option A, Option B, Option C, Option D, Correct Answer
              </code>
              <span className="ml-1.5 text-slate-500">
                (Multiple sheets or a Module column auto-split into separate module exams)
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                import('../lib/spreadsheetParser')
                  .then((m) => m.downloadSampleExcelTemplate())
                  .catch(() => {
                    setError('Unable to generate sample Excel template.');
                  });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#064E4B] bg-white border border-slate-300 hover:bg-teal-50 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Sample Excel (.xlsx)
            </button>
          </div>
        )}

        {/* Question Bank Selector (from MongoDB) */}
        {sourceTab === 'bank' ? (
          <div className="border border-slate-200 rounded-xl bg-slate-50/70 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
                <select
                  value={bankExamFilter}
                  onChange={(e) => {
                    setBankExamFilter(e.target.value);
                    setBankPage(1);
                  }}
                  className="px-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                >
                  <option value="all">
                    All Stored Questions ({bankQuestions.length})
                  </option>
                  {bankExams.map((ex) => (
                    <option key={ex.examId} value={ex.examId}>
                      {ex.examTitle} ({ex.count} Qs)
                    </option>
                  ))}
                </select>

                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search bank questions..."
                    value={bankSearch}
                    onChange={(e) => {
                      setBankSearch(e.target.value);
                      setBankPage(1);
                    }}
                    className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={selectAllFilteredBank}
                  className="px-3 py-1.5 font-semibold text-[#064E4B] bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg cursor-pointer"
                >
                  Select All ({bankFilteredQuestions.length})
                </button>
                <button
                  type="button"
                  onClick={clearSelectedBank}
                  className="px-3 py-1.5 font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Clear ({selectedBankKeys.size})
                </button>
                <button
                  type="button"
                  onClick={loadStoredQuestionBank}
                  disabled={bankLoading}
                  className="px-3 py-1.5 font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
                >
                  {bankLoading ? 'Loading...' : 'Refresh Bank'}
                </button>
              </div>
            </div>

            {/* Range & Random Picker Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-700">Range Select:</span>
                <input
                  type="number"
                  min={1}
                  value={bankRangeFrom}
                  onChange={(e) => setBankRangeFrom(e.target.value)}
                  className="w-16 px-2 py-1 border border-slate-300 rounded font-mono text-xs"
                  aria-label="From question number"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="number"
                  min={1}
                  value={bankRangeTo}
                  onChange={(e) => setBankRangeTo(e.target.value)}
                  className="w-16 px-2 py-1 border border-slate-300 rounded font-mono text-xs"
                  aria-label="To question number"
                />
                <button
                  type="button"
                  onClick={selectBankRange}
                  className="px-2.5 py-1 font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                >
                  Select Range
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-700">Random Pick:</span>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, bankFilteredQuestions.length)}
                  value={bankRandomPickCount}
                  onChange={(e) => setBankRandomPickCount(e.target.value)}
                  className="w-16 px-2 py-1 border border-slate-300 rounded font-mono text-xs"
                  aria-label="Random pick count"
                />
                <button
                  type="button"
                  onClick={pickRandomFromBank}
                  className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded cursor-pointer"
                >
                  <Shuffle className="w-3 h-3" />
                  Pick Random
                </button>
                <button
                  type="button"
                  onClick={() => setShowModuleMix((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 font-semibold rounded border cursor-pointer ${
                    showModuleMix
                      ? 'bg-[#064E4B] text-white border-[#064E4B]'
                      : 'bg-teal-50 text-[#064E4B] border-teal-200 hover:bg-teal-100'
                  }`}
                >
                  <Layers className="w-3 h-3" />
                  Module-Wise Counts
                </button>
              </div>
            </div>

            {showModuleMix && bankExams.length > 0 && (
              <div className="bg-white border border-teal-200 rounded-lg p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#064E4B]">
                      Module-Wise Question Picker (Har Module se Kitne Questions Lene Hain)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Enter how many questions to pick from each module (e.g. 25, 50, 100), then apply.
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => applyModuleMixCounts('append')}
                      className="px-2.5 py-1.5 font-semibold text-[#064E4B] bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md cursor-pointer"
                    >
                      + Add Module Mix
                    </button>
                    <button
                      type="button"
                      onClick={() => applyModuleMixCounts('replace')}
                      className="px-2.5 py-1.5 font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] rounded-md cursor-pointer"
                    >
                      Use Module Mix Only
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                  {bankExams.map((ex) => (
                    <div
                      key={ex.examId}
                      className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800 truncate" title={ex.examTitle}>
                          {ex.subject || ex.examTitle}
                        </div>
                        <div className="text-[10px] text-slate-500">{ex.count} Qs available</div>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={ex.count}
                        placeholder="0"
                        value={moduleMixCounts[ex.examId] ?? ''}
                        onChange={(e) =>
                          setModuleMixCounts((prev) => ({
                            ...prev,
                            [ex.examId]: e.target.value,
                          }))
                        }
                        className="w-16 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 shrink-0"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {bankError && (
              <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2 text-xs">
                {bankError}
              </div>
            )}

            {bankLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-600">
                <Loader2 className="w-4 h-4 animate-spin text-[#064E4B]" />
                Loading questions from MongoDB Question Bank...
              </div>
            ) : bankFilteredQuestions.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 bg-white border border-slate-200 rounded-lg">
                No questions match this filter in MongoDB Question Bank.
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {visibleBankQuestions.map((item) => {
                    const key = bankKey(item);
                    const checked = selectedBankKeys.has(key);
                    return (
                      <label
                        key={key}
                        className={`flex items-start gap-3 px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${
                          checked ? 'bg-teal-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleBankQuestion(key)}
                          className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B] shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                            <span className="font-mono font-bold text-[#064E4B]">
                              #{item.order}
                            </span>
                            <span className="text-slate-900 font-medium">{item.text}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                            {item.options.map((opt, idx) => (
                              <span
                                key={idx}
                                className={
                                  idx === item.correctIndex
                                    ? 'text-emerald-700 font-semibold'
                                    : ''
                                }
                              >
                                {OPTION_LETTERS[idx] ?? idx + 1}. {opt}
                              </span>
                            ))}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>

                {bankTotalPages > 1 && (
                  <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs">
                    <span className="text-slate-500 tabular-nums">
                      Page {safeBankPage} / {bankTotalPages} ({bankFilteredQuestions.length} matching)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeBankPage <= 1}
                        onClick={() => setBankPage((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1 bg-white border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={safeBankPage >= bankTotalPages}
                        onClick={() => setBankPage((p) => Math.min(bankTotalPages, p + 1))}
                        className="px-2.5 py-1 bg-white border border-slate-300 rounded disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-xs text-slate-600">
                Selected:{' '}
                <strong className="font-mono text-slate-900">{selectedBankKeys.size}</strong>{' '}
                question{selectedBankKeys.size === 1 ? '' : 's'}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={selectedBankKeys.size === 0}
                  onClick={() => applySelectedFromBank('append')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#064E4B] bg-white border border-[#064E4B] hover:bg-teal-50 disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add to Current Exam ({selectedBankKeys.size})
                </button>
                <button
                  type="button"
                  disabled={selectedBankKeys.size === 0}
                  onClick={() => applySelectedFromBank('replace')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  <ListChecks className="w-3.5 h-3.5" />
                  Use Selected Only ({selectedBankKeys.size})
                </button>
              </div>
            </div>
          </div>
        ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            if (!dropped) return;
            const lower = dropped.name.toLowerCase();
            if (lower.endsWith('.xlsx') || lower.endsWith('.csv')) {
              setSourceTab('excel');
              handleExcelUpload(dropped);
            } else {
              setSourceTab('pdf');
              handlePdfUpload(dropped);
            }
          }}
          className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
            isDragging
              ? 'border-[#064E4B] bg-teal-50/50'
              : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
          }`}
        >
          <input
            ref={pdfInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const selected = e.target.files?.[0];
              if (selected) handlePdfUpload(selected);
              e.target.value = '';
            }}
          />
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="hidden"
            onChange={(e) => {
              const selected = e.target.files?.[0];
              if (selected) handleExcelUpload(selected);
              e.target.value = '';
            }}
          />

          {extracting ? (
            <div className="py-4 flex flex-col items-center">
              <Loader2 className="w-8 h-8 text-[#064E4B] animate-spin mb-3" />
              <p className="text-sm font-semibold text-slate-900">{extractStatus}</p>
              <p className="text-xs text-slate-500 mt-1">
                {sourceTab === 'pdf'
                  ? 'Multi-page PDFs are processed in parallel chunks to preserve every question and highlighted option.'
                  : 'Reading all sheets and columns and mapping correct answers...'}
              </p>
            </div>
          ) : sourceTab === 'pdf' ? (
            <div className="flex flex-col items-center">
              <div className="w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#064E4B] mb-3">
                <FileUp className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-slate-900">
                Drop your PDF file here, or choose a file from your computer
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Supports highlighted Question Banks, answer-key PDFs, and study material up to 25 MB
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => pdfInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#064E4B] hover:bg-[#053D3A] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileUp className="w-4 h-4" />
                  Select PDF File
                </button>
                {sampleAvailable && (
                  <button
                    type="button"
                    onClick={handleLoadSamplePdf}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-4 h-4 text-[#064E4B]" />
                    Import Question Bank PDF (104 Qs)
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <div className="w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-emerald-700 mb-3">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-slate-900">
                Drop your Excel (.xlsx) or CSV (.csv) file here
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Works offline with zero API calls · Auto-splits multiple modules into separate exams
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => excelInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  Select Excel / CSV File
                </button>
              </div>
            </div>
          )}
        </div>
        )}

        {extractMeta && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-4 border-t border-slate-100">
            <div className="flex items-center gap-2">
              {sourceTab === 'excel' ? (
                <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
              ) : (
                <FileText className="w-4 h-4 text-emerald-700 shrink-0" />
              )}
              <span className="font-medium text-slate-900">{extractMeta.fileName}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{extractMeta.detailText}</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-emerald-700 tabular-nums">
                {extractMeta.count} MCQs imported
              </span>
            </div>
            <span className="text-slate-500">Review questions below or publish module-wise exams</span>
          </div>
        )}

        {/* Detected Multi-Module Split Panel (Excel / CSV with 2+ modules) */}
        {detectedModules.length > 1 && !editingExam && (
          <div className="mt-5 bg-teal-50/50 border border-teal-200 rounded-xl p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-[#064E4B]">
                  <Layers className="w-4 h-4" />
                  <span>
                    {detectedModules.length} Question Modules Detected — Create Separate Exam per Module
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  Each checked module below will be published as its own separate CBT exam with its own direct URL using the Timer & Marking rules from Section 2.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCombineAllModules}
                className="text-xs font-medium text-slate-700 hover:text-slate-900 underline cursor-pointer self-start sm:self-center whitespace-nowrap shrink-0"
              >
                Or combine all into 1 exam
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 mb-4">
              {detectedModules.map((mod) => {
                const isSelected = selectedModuleNames.has(mod.moduleName);
                const isPreviewing = activeLoadedModule === mod.moduleName;
                return (
                  <div
                    key={mod.moduleName}
                    className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border transition-colors ${
                      isSelected
                        ? 'bg-white border-teal-400'
                        : 'bg-slate-50 border-slate-200 opacity-70'
                    }`}
                  >
                    <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleModuleSelected(mod.moduleName)}
                        className="w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B] shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {mod.moduleName}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {mod.questions.length} questions
                        </div>
                      </div>
                    </label>
                    <button
                      type="button"
                      onClick={() => loadModuleIntoEditor(mod)}
                      className={`px-2 py-1 text-[11px] font-medium rounded border cursor-pointer shrink-0 ${
                        isPreviewing
                          ? 'bg-[#064E4B] text-white border-[#064E4B]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {isPreviewing ? 'Viewing' : 'Preview'}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-teal-200/70">
              <span className="text-xs text-slate-700">
                Selected:{' '}
                <strong className="font-mono">{selectedModuleNames.size}</strong> separate module
                exam{selectedModuleNames.size === 1 ? '' : 's'}
              </span>
              <button
                type="button"
                disabled={batchPublishing || selectedModuleNames.size === 0}
                onClick={handlePublishSelectedModules}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {batchPublishing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Publishing Module Exams...
                  </>
                ) : (
                  <>
                    <Layers className="w-4 h-4" />
                    Publish {selectedModuleNames.size} Separate Module Exam
                    {selectedModuleNames.size === 1 ? '' : 's'}
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Section 2: Exam Settings */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-lg font-semibold text-slate-900 mb-5">
          2. Question Module, Exam Title & Timer Rules
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Exam Category
            </label>
            <input
              type="text"
              list="exam-category-suggestions"
              maxLength={80}
              placeholder="e.g. Computer"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
            />
            <datalist id="exam-category-suggestions">
              <option value="Computer" />
              <option value="Office Skills" />
              <option value="General" />
            </datalist>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Question Module / Subject
            </label>
            <input
              type="text"
              list="existing-module-suggestions"
              maxLength={LIMITS.SUBJECT_MAX}
              placeholder="e.g. Module 1 - MS Word, Module 2 - MS Excel"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
            />
            {existingModules.length > 0 && (
              <datalist id="existing-module-suggestions">
                {existingModules.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Exam Title
            </label>
            <input
              type="text"
              required
              maxLength={LIMITS.TITLE_MAX}
              placeholder="e.g. Module 1 - MS Word Objective Test"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Instructions for Students
            </label>
            <textarea
              rows={2}
              maxLength={LIMITS.DESCRIPTION_MAX}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-5 pt-5 border-t border-slate-100">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              Timer (Minutes)
            </label>
            <input
              type="number"
              min={LIMITS.MIN_DURATION}
              max={LIMITS.MAX_DURATION}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              Passing Score (%)
            </label>
            <input
              type="number"
              min={LIMITS.MIN_PASS_PERCENT}
              max={LIMITS.MAX_PASS_PERCENT}
              value={passingPercent}
              onChange={(e) => setPassingPercent(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              Marks / Question
            </label>
            <input
              type="number"
              min={LIMITS.MIN_MARKS}
              max={LIMITS.MAX_MARKS}
              step="0.5"
              value={marksPerQuestion}
              onChange={(e) => setMarksPerQuestion(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              Negative Marking
            </label>
            <input
              type="number"
              min={LIMITS.MIN_NEGATIVE}
              max={LIMITS.MAX_NEGATIVE}
              step="0.25"
              value={negativeMarking}
              onChange={(e) => setNegativeMarking(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
            />
          </div>
        </div>

        <div className="mt-5 pt-5 border-t border-slate-100 space-y-4">
          <div className="bg-teal-50/70 border border-teal-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <label
                htmlFor="questionsToServeInput"
                className="block text-sm font-semibold text-[#064E4B]"
              >
                Questions Shown Per Student Login (Random Set Size)
              </label>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                Pool has <strong className="font-mono">{questions.length}</strong> questions. Leave blank to show all questions, or enter e.g. <strong className="font-mono">100</strong> with <em>Shuffle</em> enabled so every student login receives a different random 100-question set.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                id="questionsToServeInput"
                type="number"
                min={1}
                max={Math.max(1, questions.length || LIMITS.MAX_QUESTIONS)}
                placeholder={questions.length > 0 ? `All (${questions.length})` : 'All'}
                value={questionsToServeInput}
                onChange={(e) => setQuestionsToServeInput(e.target.value)}
                className="w-28 px-3 py-2 text-sm font-mono tabular-nums border border-teal-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
              />
              <button
                type="button"
                onClick={() => setQuestionsToServeInput('')}
                className={`px-2.5 py-1.5 text-xs font-semibold rounded-md border cursor-pointer ${
                  questionsToServeInput.trim() === ''
                    ? 'bg-[#064E4B] text-white border-[#064E4B]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                All
              </button>
              {[50, 100].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setQuestionsToServeInput(String(preset));
                    setShuffleQuestions(true);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md border cursor-pointer ${
                    questionsToServeInput.trim() === String(preset)
                      ? 'bg-[#064E4B] text-white border-[#064E4B]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {preset} Qs
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-sm text-slate-700">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={shuffleQuestions}
                onChange={(e) => setShuffleQuestions(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B]"
              />
              <span>Randomize &amp; serve unique question set per student login</span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={showResultBreakdown}
              onChange={(e) => setShowResultBreakdown(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B]"
            />
            <span>Show correct answers on instant result</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={isPublished}
              onChange={(e) => setIsPublished(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-[#064E4B] focus:ring-[#064E4B]"
            />
            <span>Active Exam (visible to students immediately)</span>
          </label>
          </div>
        </div>
      </section>

      {/* Section 3: Question Bank Review & Editor */}
      <section
        id="question-bank-editor"
        ref={questionBankRef}
        className="bg-white border border-slate-200 rounded-xl p-6"
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-5">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              3. Question Bank ({questions.length})
              {activeLoadedModule ? ` · ${activeLoadedModule}` : ''}
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Add, remove, shuffle, or download questions below, then click Save / Update Exam.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {adminToken && (
              <button
                type="button"
                onClick={() => {
                  setSourceTab('bank');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#064E4B] bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ListChecks className="w-3.5 h-3.5" />
                Select from Bank / Modules
              </button>
            )}
            {questions.length > 0 && (
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Filter questions..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg w-44 sm:w-48 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                />
              </div>
            )}
            {questions.length > 1 && (
              <button
                type="button"
                onClick={shuffleQuestionsBank}
                title="Randomize question order now"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Shuffle className="w-3.5 h-3.5" />
                Randomize Order
              </button>
            )}
            {questions.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadBank}
                title="Download questions as Excel (.xlsx)"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#064E4B] bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download Excel
              </button>
            )}
            <button
              type="button"
              onClick={addQuestion}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add Question
            </button>
          </div>
        </div>

        {questions.length === 0 ? (
          <div className="border border-dashed border-slate-200 rounded-lg py-12 text-center">
            <p className="text-sm text-slate-600 mb-3">
              No questions loaded yet. Upload a PDF or Excel/CSV file above, or add questions manually.
            </p>
            <button
              type="button"
              onClick={addQuestion}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add First Question
            </button>
          </div>
        ) : (
          <>
            <div className="divide-y divide-slate-200">
              {visibleQuestions.map(({ q, index }) => (
                <div key={q.id + '_' + index} className="py-5 first:pt-2 last:pb-2">
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-start gap-3 flex-1">
                      <span className="font-mono text-xs font-semibold text-slate-500 pt-2.5 w-8 shrink-0 tabular-nums">
                        Q{index + 1}.
                      </span>
                      <textarea
                        rows={2}
                        value={q.text}
                        placeholder="Enter question text..."
                        onChange={(e) => updateQuestion(index, { text: e.target.value })}
                        className="flex-1 px-3 py-2 text-sm font-medium text-slate-900 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B] resize-y"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => removeQuestion(index)}
                      title="Delete question"
                      className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="pl-11 grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {q.options.map((opt, optIdx) => {
                      const isCorrect = q.correctIndex === optIdx;
                      return (
                        <div
                          key={optIdx}
                          className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border transition-colors ${
                            isCorrect
                              ? 'border-emerald-300 bg-emerald-50/60'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`correct_${index}`}
                            checked={isCorrect}
                            onChange={() => updateQuestion(index, { correctIndex: optIdx })}
                            aria-label={`Mark option ${OPTION_LETTERS[optIdx] || optIdx + 1} as correct`}
                            className="w-4 h-4 text-emerald-600 focus:ring-emerald-600 cursor-pointer shrink-0"
                          />
                          <span className="font-mono text-xs font-semibold text-slate-500 w-4 shrink-0">
                            {OPTION_LETTERS[optIdx] || optIdx + 1}
                          </span>
                          <input
                            type="text"
                            value={opt}
                            placeholder={`Option ${OPTION_LETTERS[optIdx] || optIdx + 1}`}
                            onChange={(e) => updateOption(index, optIdx, e.target.value)}
                            className="flex-1 text-sm bg-transparent text-slate-900 focus:outline-none min-w-0"
                          />
                          {isCorrect && (
                            <span className="text-xs font-medium text-emerald-700 whitespace-nowrap shrink-0">
                              Correct
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="mt-5 pt-4 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span className="tabular-nums">
                  Showing {(safePage - 1) * PAGE_SIZE + 1}–
                  {Math.min(safePage * PAGE_SIZE, filteredIndexed.length)} of{' '}
                  {filteredIndexed.length} questions
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <span className="font-mono tabular-nums px-1">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1.5 border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {error && (
        <div className="flex items-start gap-2.5 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Footer Save Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          Cancel
        </button>

        <button
          type="submit"
          disabled={saving || batchPublishing || extracting || questions.length === 0}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          {saving ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Saving Exam...
            </>
          ) : editingExam ? (
            'Save Exam Changes'
          ) : (
            'Publish Single Exam & Generate Link'
          )}
        </button>
      </div>
    </form>
  );
};
