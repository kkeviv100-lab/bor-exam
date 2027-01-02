import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileWarning,
  Loader2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { ExamDoc, ExamSessionSavePayload, LIMITS, SubmissionDoc, TraineeRecord } from '../types';
import {
  beaconSaveExamSessionProgress,
  clearLocalSessionBackup,
  formatDurationClock,
  getEffectiveExamQuestionCount,
  getExamById,
  saveExamSessionProgress,
  startOrResumeExamSession,
  submitExamAttempt,
} from '../lib/examService';
import { ResultSummaryView } from './ResultSummaryView';

interface StudentExamPortalProps {
  examId: string;
  onNavigateHome: () => void;
  trainee?: TraineeRecord;
  backLabel?: string;
}

function shuffleIndices(length: number): number[] {
  const arr = Array.from({ length }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function formatTodayDate(): string {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function ExamEmblem() {
  return (
    <div className="w-10 h-10 rounded-full border-2 border-white flex items-center justify-center shrink-0">
      <svg
        viewBox="0 0 28 28"
        className="w-6 h-6 text-white"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        aria-hidden="true"
      >
        <circle cx="14" cy="14" r="9.5" />
        <path d="M9.5 14.5l3 3 6-6.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export const StudentExamPortal: React.FC<StudentExamPortalProps> = ({
  examId,
  onNavigateHome,
  trainee,
  backLabel,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exam, setExam] = useState<ExamDoc | null>(null);

  const [stage, setStage] = useState<'entry' | 'testing' | 'result'>('entry');
  const [studentName, setStudentName] = useState(() => trainee?.name ?? '');
  const [studentRollNo, setStudentRollNo] = useState(() => trainee?.mobile ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const [rollError, setRollError] = useState<string | null>(null);
  const [startingExam, setStartingExam] = useState(false);

  // Maps displayed question slot -> original question index
  const [questionOrder, setQuestionOrder] = useState<number[]>([]);
  // Committed saved answers by original question index (-1 = not answered)
  const [savedAnswers, setSavedAnswers] = useState<number[]>([]);
  // Active radio selection on the currently displayed question
  const [pendingOption, setPendingOption] = useState<number>(-1);
  // Original question indices that have been visited (left or acted on)
  const [visitedSet, setVisitedSet] = useState<Set<number>>(new Set());
  // Original question indices marked for review
  const [markedSet, setMarkedSet] = useState<Set<number>>(new Set());
  const [currentSlot, setCurrentSlot] = useState(0);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const [secondsLeft, setSecondsLeft] = useState(0);
  const deadlineAtRef = useRef<number>(0);
  const hasAutoSubmittedRef = useRef(false);
  const hasSubmittedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const latestPayloadRef = useRef<ExamSessionSavePayload | null>(null);

  const [showInstructions, setShowInstructions] = useState(false);
  const [showConfirmSubmit, setShowConfirmSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submission, setSubmission] = useState<SubmissionDoc | null>(null);

  const todayFormatted = useMemo(() => formatTodayDate(), []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);

    getExamById(examId)
      .then((found) => {
        if (!active) return;
        if (!found) {
          setLoadError('This exam link was not found or has been removed.');
        } else if (!found.isPublished) {
          setLoadError('This exam is currently paused by the administrator.');
        } else {
          setExam(found);
        }
      })
      .catch(() => {
        if (!active) return;
        setLoadError(
          'This exam link is unavailable or currently paused by the administrator.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [examId]);

  const showQuickNotice = (msg: string, durationMs = 2200) => {
    setSaveNotice(msg);
    window.setTimeout(() => {
      setSaveNotice((prev) => (prev === msg ? null : prev));
    }, durationMs);
  };

  // Switch to another question slot cleanly
  const goToSlot = useCallback(
    (nextSlot: number, answersSource?: number[]) => {
      if (!exam) return;
      const clamped = Math.max(0, Math.min(questionOrder.length - 1, nextSlot));
      const currOrig = questionOrder[currentSlot];
      const nextOrig = questionOrder[clamped];

      setVisitedSet((prev) => {
        const next = new Set(prev);
        if (typeof currOrig === 'number') next.add(currOrig);
        return next;
      });

      const source = answersSource ?? savedAnswers;
      setCurrentSlot(clamped);
      setPendingOption(source[nextOrig] ?? -1);
    },
    [exam, questionOrder, currentSlot, savedAnswers]
  );

  const handleSaveOnly = () => {
    const origIdx = questionOrder[currentSlot];
    if (typeof origIdx !== 'number') return;

    setVisitedSet((prev) => new Set(prev).add(origIdx));
    if (pendingOption === -1) {
      showQuickNotice('Select an option first to save.');
      return;
    }

    setSavedAnswers((prev) => {
      const next = [...prev];
      next[origIdx] = pendingOption;
      return next;
    });
    setMarkedSet((prev) => {
      if (!prev.has(origIdx)) return prev;
      const next = new Set(prev);
      next.delete(origIdx);
      return next;
    });
    showQuickNotice('Answer saved.');
  };

  const handleSaveAndNext = () => {
    const origIdx = questionOrder[currentSlot];
    if (typeof origIdx !== 'number') return;

    const nextAnswers = [...savedAnswers];
    if (pendingOption !== -1) {
      nextAnswers[origIdx] = pendingOption;
      setSavedAnswers(nextAnswers);
      setMarkedSet((prev) => {
        if (!prev.has(origIdx)) return prev;
        const next = new Set(prev);
        next.delete(origIdx);
        return next;
      });
    }

    setVisitedSet((prev) => new Set(prev).add(origIdx));
    if (currentSlot < questionOrder.length - 1) {
      goToSlot(currentSlot + 1, nextAnswers);
    } else {
      showQuickNotice('Saved last question. Click Finish Exam when ready.');
    }
  };

  const handleSaveAndMarkReview = () => {
    const origIdx = questionOrder[currentSlot];
    if (typeof origIdx !== 'number') return;

    const nextAnswers = [...savedAnswers];
    if (pendingOption !== -1) {
      nextAnswers[origIdx] = pendingOption;
      setSavedAnswers(nextAnswers);
    }

    setVisitedSet((prev) => new Set(prev).add(origIdx));
    setMarkedSet((prev) => new Set(prev).add(origIdx));

    if (currentSlot < questionOrder.length - 1) {
      goToSlot(currentSlot + 1, nextAnswers);
    } else {
      showQuickNotice('Marked for review.');
    }
  };

  const handleClearChoice = () => {
    const origIdx = questionOrder[currentSlot];
    if (typeof origIdx !== 'number') return;

    setPendingOption(-1);
    setSavedAnswers((prev) => {
      const next = [...prev];
      next[origIdx] = -1;
      return next;
    });
    setMarkedSet((prev) => {
      if (!prev.has(origIdx)) return prev;
      const next = new Set(prev);
      next.delete(origIdx);
      return next;
    });
    setVisitedSet((prev) => new Set(prev).add(origIdx));
    showQuickNotice('Selection cleared.');
  };

  // Keep a live snapshot ref so tab-close beacons & debounced saves always have exact state
  useEffect(() => {
    if (stage !== 'testing' || !exam || questionOrder.length === 0) {
      latestPayloadRef.current = null;
      return;
    }
    const remainingNow =
      deadlineAtRef.current > 0
        ? Math.max(0, Math.ceil((deadlineAtRef.current - Date.now()) / 1000))
        : secondsLeft;

    latestPayloadRef.current = {
      examId: exam.id,
      studentName: studentName.trim(),
      studentRollNo: studentRollNo.trim(),
      questionOrder,
      savedAnswers,
      visitedIndices: Array.from(visitedSet),
      markedIndices: Array.from(markedSet),
      currentSlot,
      pendingOption,
      remainingSeconds: Math.min(exam.durationMinutes * 60, remainingNow),
    };
  }, [
    stage,
    exam,
    studentName,
    studentRollNo,
    questionOrder,
    savedAnswers,
    visitedSet,
    markedSet,
    currentSlot,
    pendingOption,
    secondsLeft,
  ]);

  // Auto-save whenever answers, navigation, marks, or radio selection change
  useEffect(() => {
    if (stage !== 'testing' || !exam || hasSubmittedRef.current || submitting) return;
    if (questionOrder.length === 0) return;

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }

    saveTimerRef.current = window.setTimeout(() => {
      if (hasSubmittedRef.current || !latestPayloadRef.current) return;
      void saveExamSessionProgress(exam, latestPayloadRef.current).then((res) => {
        if (res.closed && !hasSubmittedRef.current) {
          hasSubmittedRef.current = true;
          clearLocalSessionBackup(exam.id, studentName, studentRollNo);
          setLoadError('Your exam session was finalized or closed by the administrator.');
        }
      });
    }, 900);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [
    stage,
    exam,
    submitting,
    questionOrder,
    savedAnswers,
    visitedSet,
    markedSet,
    currentSlot,
    pendingOption,
  ]);

  // Periodic heartbeat every 15s so remaining time & active status stay fresh in Admin Exam Process
  useEffect(() => {
    if (stage !== 'testing' || !exam) return;
    const heartbeat = window.setInterval(() => {
      if (document.hidden || hasSubmittedRef.current || !latestPayloadRef.current) return;
      const remainingNow = Math.max(
        0,
        Math.ceil((deadlineAtRef.current - Date.now()) / 1000)
      );
      void saveExamSessionProgress(exam, {
        ...latestPayloadRef.current,
        remainingSeconds: Math.min(exam.durationMinutes * 60, remainingNow),
      }).then((res) => {
        if (res.closed && !hasSubmittedRef.current) {
          hasSubmittedRef.current = true;
          clearLocalSessionBackup(exam.id, studentName, studentRollNo);
          setLoadError('Your exam session was finalized or closed by the administrator.');
        }
      });
    }, 15000);
    return () => window.clearInterval(heartbeat);
  }, [stage, exam, studentName, studentRollNo]);

  // Flush exact progress immediately if student closes tab, refreshes, or exits without submitting
  useEffect(() => {
    if (stage !== 'testing' || !exam) return;

    const flushOnExit = () => {
      if (hasSubmittedRef.current || !latestPayloadRef.current) return;
      const remainingNow = Math.max(
        0,
        Math.ceil((deadlineAtRef.current - Date.now()) / 1000)
      );
      beaconSaveExamSessionProgress(exam, {
        ...latestPayloadRef.current,
        remainingSeconds: Math.min(exam.durationMinutes * 60, remainingNow),
      });
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushOnExit();
      }
    };

    window.addEventListener('pagehide', flushOnExit);
    window.addEventListener('beforeunload', flushOnExit);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      flushOnExit();
      window.removeEventListener('pagehide', flushOnExit);
      window.removeEventListener('beforeunload', flushOnExit);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [stage, exam]);

  const handleFinalSubmit = useCallback(async () => {
    if (!exam || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    setShowConfirmSubmit(false);
    hasSubmittedRef.current = true;

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    // Preserve active unsaved selection on the current question so students never lose it
    const finalAnswers = [...savedAnswers];
    const currOrig = questionOrder[currentSlot];
    if (typeof currOrig === 'number' && pendingOption !== -1) {
      finalAnswers[currOrig] = pendingOption;
    }

    const totalSeconds = exam.durationMinutes * 60;
    const remainingNow = Math.max(
      0,
      Math.ceil((deadlineAtRef.current - Date.now()) / 1000)
    );
    const boundedElapsed = Math.max(1, Math.min(totalSeconds, totalSeconds - remainingNow));

    try {
      const orderedAnswers = questionOrder.map((origIdx) => finalAnswers[origIdx] ?? -1);
      const saved = await submitExamAttempt(
        exam,
        studentName,
        studentRollNo,
        orderedAnswers,
        boundedElapsed,
        questionOrder
      );
      clearLocalSessionBackup(exam.id, studentName, studentRollNo);
      latestPayloadRef.current = null;
      setSubmission(saved);
      setStage('result');
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Could not submit your exam. Please try again.'
      );
      hasAutoSubmittedRef.current = false;
      hasSubmittedRef.current = false;
    } finally {
      setSubmitting(false);
    }
  }, [
    exam,
    submitting,
    savedAnswers,
    questionOrder,
    currentSlot,
    pendingOption,
    studentName,
    studentRollNo,
  ]);

  // Countdown timer driven by remaining deadline so resumed sessions continue exact remaining time
  useEffect(() => {
    if (stage !== 'testing' || !exam) return;

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadlineAtRef.current - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0 && !hasAutoSubmittedRef.current) {
        hasAutoSubmittedRef.current = true;
        handleFinalSubmit();
      }
    };

    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [stage, exam, handleFinalSubmit]);

  // Keyboard shortcuts (1-4 select option, Left/Right navigate)
  useEffect(() => {
    if (stage !== 'testing' || !exam || showConfirmSubmit || showInstructions) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      const origIdx = questionOrder[currentSlot];
      const q = exam.questions[origIdx];
      if (!q) return;

      if (e.key === 'ArrowRight' && currentSlot < questionOrder.length - 1) {
        goToSlot(currentSlot + 1);
      } else if (e.key === 'ArrowLeft' && currentSlot > 0) {
        goToSlot(currentSlot - 1);
      } else if (/^[1-6]$/.test(e.key)) {
        const optIdx = Number(e.key) - 1;
        if (optIdx < q.options.length) {
          setPendingOption(optIdx);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, exam, questionOrder, currentSlot, showConfirmSubmit, showInstructions, goToSlot]);

  const handleStartExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exam || startingExam) return;
    const trimmedName = studentName.trim();
    const trimmedRoll = studentRollNo.trim();
    if (trimmedName.length < 2) {
      setNameError('Please enter your full name to begin the exam.');
      return;
    }
    if (trimmedRoll.length < 1) {
      setRollError('Please enter your Student ID / Roll Number so your progress is saved & resumable.');
      return;
    }
    setNameError(null);
    setRollError(null);
    setStartingExam(true);

    try {
      const serveCount = getEffectiveExamQuestionCount(exam);
      const initialOrder = (
        exam.shuffleQuestions
          ? shuffleIndices(exam.questions.length)
          : Array.from({ length: exam.questions.length }, (_, i) => i)
      ).slice(0, serveCount);

      const { resumed, session } = await startOrResumeExamSession(
        exam,
        trimmedName,
        trimmedRoll,
        initialOrder
      );

      const hasValidServerOrder =
        Array.isArray(session.questionOrder) &&
        session.questionOrder.length > 0 &&
        session.questionOrder.length <= exam.questions.length &&
        session.questionOrder.every(
          (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < exam.questions.length
        );
      const safeOrder = hasValidServerOrder ? session.questionOrder : initialOrder;
      const safeAnswers =
        session.savedAnswers.length === exam.questions.length
          ? session.savedAnswers
          : Array(exam.questions.length).fill(-1);
      const safeSlot = Math.max(0, Math.min(safeOrder.length - 1, session.currentSlot || 0));
      const safeOrig = safeOrder[safeSlot] ?? 0;
      const safePending =
        session.pendingOption !== undefined && session.pendingOption !== -1
          ? session.pendingOption
          : safeAnswers[safeOrig] ?? -1;
      const safeRemaining = Math.max(
        1,
        Math.min(exam.durationMinutes * 60, session.remainingSeconds || exam.durationMinutes * 60)
      );

      setStudentName(trimmedName);
      setStudentRollNo(trimmedRoll);
      setQuestionOrder(safeOrder);
      setSavedAnswers(safeAnswers);
      setVisitedSet(new Set(session.visitedIndices ?? []));
      setMarkedSet(new Set(session.markedIndices ?? []));
      setCurrentSlot(safeSlot);
      setPendingOption(safePending);
      setSecondsLeft(safeRemaining);
      deadlineAtRef.current = Date.now() + safeRemaining * 1000;
      hasAutoSubmittedRef.current = false;
      hasSubmittedRef.current = false;
      setSubmitError(null);
      setStage('testing');

      if (resumed) {
        showQuickNotice(
          `Resumed from Question ${String(safeSlot + 1).padStart(3, '0')} (${session.answeredCount} saved)`,
          4500
        );
      } else {
        showQuickNotice('Exam session started & auto-saving live.', 2800);
      }
    } catch (err) {
      setRollError(
        err instanceof Error
          ? err.message
          : 'Could not start exam session. Please try again.'
      );
    } finally {
      setStartingExam(false);
    }
  };

  // Compute the 4 exact CBT status legend counters over the served questions
  const statusCounts = useMemo(() => {
    if (!exam) {
      return { notVisited: 0, answered: 0, marked: 0, visited: 0 };
    }
    const activeIndices =
      questionOrder.length > 0
        ? questionOrder
        : Array.from({ length: getEffectiveExamQuestionCount(exam) }, (_, i) => i);
    let notVisited = 0;
    let answered = 0;
    let marked = 0;
    let visited = 0;

    for (const i of activeIndices) {
      if (markedSet.has(i)) {
        marked++;
      } else if (savedAnswers[i] !== -1) {
        answered++;
      } else if (visitedSet.has(i)) {
        visited++;
      } else {
        notVisited++;
      }
    }
    return { notVisited, answered, marked, visited };
  }, [exam, questionOrder, savedAnswers, visitedSet, markedSet]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F2F5F7] flex flex-col items-center justify-center p-6">
        <Loader2 className="w-7 h-7 text-[#064E4B] animate-spin mb-3" />
        <p className="text-sm font-medium text-slate-600">Loading CBT examination...</p>
      </div>
    );
  }

  if (loadError || !exam) {
    return (
      <div className="min-h-screen bg-[#F2F5F7] flex flex-col">
        <header className="bg-[#064E4B] text-white px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ExamEmblem />
            <span className="font-semibold tracking-wide text-sm">EXAMDESK CBT</span>
          </div>
          <button
            type="button"
            onClick={onNavigateHome}
            className="text-xs font-medium text-teal-100 hover:text-white cursor-pointer"
          >
            {backLabel || 'Admin Dashboard'}
          </button>
        </header>
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center mx-auto mb-4">
              <FileWarning className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-bold text-slate-900 mb-2">Exam Unavailable</h1>
            <p className="text-sm text-slate-600 leading-relaxed mb-6">
              {loadError || 'We could not open this exam link.'}
            </p>
            <button
              type="button"
              onClick={onNavigateHome}
              className="px-4 py-2 text-sm font-medium text-white bg-[#064E4B] hover:bg-[#053D3A] rounded-lg transition-colors cursor-pointer"
            >
              Go to ExamDesk Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  // STAGE 1: CANDIDATE NAME ENTRY GATE (Matched to Dark Teal CBT Theme)
  if (stage === 'entry') {
    const serveCount = getEffectiveExamQuestionCount(exam);
    const maxMarks = Number((serveCount * exam.marksPerQuestion).toFixed(2));
    return (
      <div className="min-h-screen bg-[#F2F5F7] flex flex-col">
        <header className="bg-[#064E4B] text-white px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <ExamEmblem />
            <div className="hidden sm:flex items-center gap-3 text-sm font-medium border-l border-teal-400/50 pl-3 truncate">
              <span className="truncate">{exam.title.toUpperCase()}</span>
              <span className="text-teal-300">|</span>
              <span className="font-mono tabular-nums">{todayFormatted}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onNavigateHome}
            className="px-3 py-1.5 text-xs font-medium text-teal-100 hover:text-white bg-[#136965] hover:bg-[#167A75] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {backLabel || 'Admin Console'}
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="max-w-xl w-full bg-[#D4E1E7] rounded-xl p-4 sm:p-5 shadow-sm">
            <div className="flex items-center justify-between px-1 pb-3">
              <span className="text-sm font-semibold text-slate-800">
                Candidate Verification
              </span>
              <span className="text-xs font-semibold tracking-wide text-slate-700">
                SINGLE CHOICE CBT
              </span>
            </div>

            <div className="bg-white rounded-lg p-6 sm:p-8 shadow-xs">
              <div className="text-xs font-semibold text-[#085E5A] mb-1">
                {exam.subject || 'Objective Assessment'}
              </div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 leading-tight">
                {exam.title}
              </h1>
              {exam.description && (
                <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                  {exam.description}
                </p>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 my-6 py-4 border-y border-slate-200">
                <div>
                  <div className="text-xs text-slate-500">Questions</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {serveCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Duration</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {exam.durationMinutes} min
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Total Marks</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {maxMarks}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Passing</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {exam.passingPercent}%
                  </div>
                </div>
              </div>

              <form onSubmit={handleStartExam} className="space-y-4">
                {trainee ? (
                  <div className="bg-teal-50/70 border border-teal-200 rounded-lg p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wide text-[#064E4B]">
                        Verified Trainee Profile
                      </span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-white border border-teal-200 text-[#064E4B]">
                        {trainee.designation}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700 pt-1">
                      <div>
                        <span className="text-slate-500">Name:</span>{' '}
                        <span className="font-semibold text-slate-900">{trainee.name}</span>
                      </div>
                      {trainee.fatherName && (
                        <div>
                          <span className="text-slate-500">Father&apos;s Name:</span>{' '}
                          <span className="font-semibold text-slate-900">{trainee.fatherName}</span>
                        </div>
                      )}
                      <div>
                        <span className="text-slate-500">Mobile ID:</span>{' '}
                        <span className="font-mono font-semibold text-slate-900">{trainee.mobile}</span>
                      </div>
                      <div className="truncate">
                        <span className="text-slate-500">Email:</span>{' '}
                        <span className="font-medium text-slate-900">{trainee.email}</span>
                      </div>
                    </div>
                    {rollError && (
                      <p className="text-xs text-red-600 pt-1">{rollError}</p>
                    )}
                    <p className="text-[11px] text-slate-600 pt-1 border-t border-teal-200/70">
                      Progress auto-saves live. If you exit before submitting, logging in again with your Email or Mobile resumes right where you left off.
                    </p>
                  </div>
                ) : (
                  <>
                    <div>
                      <label
                        htmlFor="studentName"
                        className="block text-sm font-semibold text-slate-800 mb-1.5"
                      >
                        Enter Candidate Full Name
                      </label>
                      <div className="relative">
                        <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          id="studentName"
                          type="text"
                          required
                          autoFocus
                          maxLength={LIMITS.STUDENT_NAME_MAX}
                          placeholder="Type your full name..."
                          value={studentName}
                          onChange={(e) => {
                            setStudentName(e.target.value);
                            if (nameError) setNameError(null);
                          }}
                          className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                        />
                      </div>
                      {nameError && (
                        <p className="text-xs text-red-600 mt-1.5">{nameError}</p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="studentRollNo"
                        className="block text-sm font-semibold text-slate-800 mb-1.5"
                      >
                        Student ID / Roll Number <span className="text-red-600">*</span>
                      </label>
                      <input
                        id="studentRollNo"
                        type="text"
                        required
                        maxLength={LIMITS.STUDENT_ROLL_MAX}
                        placeholder="e.g. ROLL-104"
                        value={studentRollNo}
                        onChange={(e) => {
                          setStudentRollNo(e.target.value);
                          if (rollError) setRollError(null);
                        }}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                      />
                      {rollError && (
                        <p className="text-xs text-red-600 mt-1.5">{rollError}</p>
                      )}
                      <p className="text-xs text-slate-500 mt-1.5">
                        Your progress auto-saves live after login. If you exit before submitting, re-enter the same Name &amp; ID to resume right where you left off.
                      </p>
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  disabled={startingExam}
                  className="w-full mt-2 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  {startingExam ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Starting / Checking Saved Session...
                    </>
                  ) : (
                    <>
                      Start / Resume CBT Exam
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // STAGE 3: INSTANT RESULT SCREEN
  if (stage === 'result' && submission) {
    return (
      <div className="min-h-screen bg-[#F2F5F7]">
        <header className="bg-[#064E4B] text-white px-6 h-16 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3">
            <ExamEmblem />
            <span className="text-sm font-semibold tracking-wide">
              INSTANT RESULT REPORT
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-teal-100 inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-300" />
              Score Recorded
            </span>
            <button
              type="button"
              onClick={onNavigateHome}
              className="px-3 py-1.5 text-xs font-medium text-white bg-[#136965] hover:bg-[#167A75] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Admin Console
            </button>
          </div>
        </header>

        <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
          <ResultSummaryView
            exam={exam}
            submission={submission}
            allowBreakdown={exam.showResultBreakdown}
            onRetake={() => {
              setSubmission(null);
              setStage('entry');
            }}
          />
        </main>
      </div>
    );
  }

  // STAGE 2: AUTHENTIC CBT EXAM SCREEN (Matched to user reference screenshot)
  const currentOrigIdx = questionOrder[currentSlot] ?? 0;
  const currentQuestion = exam.questions[currentOrigIdx];
  const paddedQuestionNumber = String(currentSlot + 1).padStart(3, '0');
  const isCriticalTime = secondsLeft <= 60;
  const isWarningTime = !isCriticalTime && secondsLeft <= 300;

  return (
    <div className="min-h-screen bg-[#F2F5F7] flex flex-col">
      {/* TOP DARK TEAL CBT HEADER BAR */}
      <header className="sticky top-0 z-20 bg-[#064E4B] text-white px-4 sm:px-6 h-16 flex items-center justify-between gap-3 shadow-sm">
        {/* Left: Emblem */}
        <div className="flex items-center gap-3 shrink-0">
          <ExamEmblem />
        </div>

        {/* Center: | EXAM TITLE | DATE | Remaining Time: HH:MM:SS */}
        <div className="flex items-center gap-2.5 sm:gap-4 text-xs sm:text-sm min-w-0">
          <div className="hidden md:flex items-center gap-3 border-l border-white/40 pl-3 min-w-0">
            <span className="font-medium tracking-wide uppercase truncate max-w-[220px] lg:max-w-[320px]">
              {exam.title}
            </span>
            <span className="text-white/50">|</span>
            <span className="font-mono tabular-nums whitespace-nowrap">
              {todayFormatted}
            </span>
          </div>

          <div
            className={`flex items-center gap-2 px-2.5 py-1 rounded ${
              isCriticalTime
                ? 'bg-red-600/90 text-white'
                : isWarningTime
                ? 'bg-amber-500/25 text-amber-200'
                : 'text-white'
            }`}
          >
            <span className="font-semibold whitespace-nowrap">Remaining Time:</span>
            <span className="font-mono font-bold tabular-nums text-sm sm:text-base">
              {formatDurationClock(secondsLeft)}
            </span>
          </div>
        </div>

        {/* Right: Candidate Profile Block */}
        <div className="flex items-center gap-2.5 bg-[#126A66] rounded-md pl-3.5 pr-2 py-1.5 shrink-0 max-w-[180px] sm:max-w-[220px]">
          <span className="text-xs sm:text-sm font-semibold text-white truncate">
            {studentName}
          </span>
          <div className="w-8 h-8 rounded-full bg-slate-300/90 text-slate-600 flex items-center justify-center shrink-0">
            <UserIcon className="w-5 h-5" />
          </div>
        </div>
      </header>

      {submitError && (
        <div className="max-w-[1440px] mx-auto w-full px-4 sm:px-6 pt-3">
          <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        </div>
      )}

      {/* MAIN CBT TWO-PANEL BODY */}
      <main className="flex-1 max-w-[1440px] mx-auto w-full px-4 sm:px-6 py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT PANEL: Soft Ice-Blue Question Container */}
        <section className="lg:col-span-8 xl:col-span-9 bg-[#D3E0E6] rounded-lg p-4 sm:p-5 shadow-sm">
          {/* Question Container Top Header */}
          <div className="flex items-center justify-between gap-3 pb-3.5 px-1">
            <div className="flex items-center gap-2.5">
              <span className="text-sm sm:text-base font-medium text-slate-900">
                Question
              </span>
              <span className="inline-flex items-center justify-center px-3 py-0.5 rounded-md bg-[#085E5A] text-white font-mono text-sm font-bold tabular-nums">
                {paddedQuestionNumber}
              </span>
              {saveNotice && (
                <span className="text-xs font-medium text-[#064E4B] ml-2">
                  {saveNotice}
                </span>
              )}
            </div>
            <span className="text-xs sm:text-sm font-semibold tracking-wide text-slate-800 uppercase">
              SINGLE CHOICE QUESTIONS
            </span>
          </div>

          {/* Inner White Question & Options Card */}
          <div className="bg-white rounded-md shadow-xs p-5 sm:p-7 min-h-[430px] flex flex-col">
            {/* Question Stem */}
            <div className="flex items-start gap-2.5 text-base sm:text-[17px] leading-relaxed">
              <span className="font-bold text-red-600 shrink-0">Q)</span>
              <p className="text-slate-900 font-medium">{currentQuestion.text}</p>
            </div>

            {/* Teal Accent Divider */}
            <hr className="border-0 border-t-2 border-[#0B716C] my-6" />

            {/* Options Section Header */}
            <div className="pb-2.5 mb-5 border-b border-slate-500">
              <h3 className="text-base font-medium text-slate-900">Options</h3>
            </div>

            {/* Radio Options */}
            <div className="space-y-4">
              {currentQuestion.options.map((opt, optIdx) => {
                const isChecked = pendingOption === optIdx;
                return (
                  <label
                    key={optIdx}
                    className={`flex items-center gap-3.5 px-3 py-2.5 -mx-3 rounded-md cursor-pointer transition-colors ${
                      isChecked ? 'bg-teal-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name={`cbt_q_${currentOrigIdx}`}
                      checked={isChecked}
                      onChange={() => setPendingOption(optIdx)}
                      className="w-4 h-4 accent-[#085E5A] cursor-pointer shrink-0"
                    />
                    <span className="text-[15px] font-medium text-[#08635F] leading-snug break-words">
                      {opt}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </section>

        {/* RIGHT PANEL: 4-State Counter Legend + 6-Column Question Palette */}
        <aside className="lg:col-span-4 xl:col-span-3 bg-white rounded-lg shadow-sm border border-slate-200 flex flex-col overflow-hidden">
          {/* 2x2 Status Legend with exact CBT color counters */}
          <div className="p-4 border-b border-slate-200 grid grid-cols-2 gap-x-3 gap-y-3 text-xs font-medium text-slate-800">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center min-w-[42px] h-7 px-2 rounded bg-[#9B9B9B] text-white font-mono font-bold tabular-nums">
                {statusCounts.notVisited}
              </span>
              <span className="leading-tight">Not Visited</span>
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center min-w-[42px] h-7 px-2 rounded bg-[#008A00] text-white font-mono font-bold tabular-nums">
                {statusCounts.answered}
              </span>
              <span className="leading-tight">Answered</span>
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center min-w-[42px] h-7 px-2 rounded bg-[#0000FF] text-white font-mono font-bold tabular-nums">
                {statusCounts.marked}
              </span>
              <span className="leading-tight">Marked As Review</span>
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center min-w-[42px] h-7 px-2 rounded bg-[#DC2626] text-white font-mono font-bold tabular-nums">
                {statusCounts.visited}
              </span>
              <span className="leading-tight">Visited</span>
            </div>
          </div>

          {/* 6-Column Scrollable Question Palette */}
          <div className="p-4 overflow-y-auto max-h-[430px]">
            <div className="grid grid-cols-6 gap-2.5">
              {questionOrder.map((origIdx, slotIdx) => {
                const isCurrent = slotIdx === currentSlot;
                const isMarked = markedSet.has(origIdx);
                const isAnswered = savedAnswers[origIdx] !== -1;
                const isVisited = visitedSet.has(origIdx);

                let btnStyle =
                  'bg-[#C6C6C6] text-slate-900 hover:bg-[#B4B4B4]';
                if (isCurrent) {
                  btnStyle =
                    'bg-[#FFFF00] text-slate-950 ring-1 ring-amber-400';
                } else if (isMarked) {
                  btnStyle = 'bg-[#0000FF] text-white hover:bg-blue-800';
                } else if (isAnswered) {
                  btnStyle = 'bg-[#008A00] text-white hover:bg-green-800';
                } else if (isVisited) {
                  btnStyle = 'bg-[#DC2626] text-white hover:bg-red-700';
                }

                return (
                  <button
                    key={origIdx}
                    type="button"
                    onClick={() => goToSlot(slotIdx)}
                    className={`h-9 rounded font-mono text-xs font-bold tabular-nums transition-colors cursor-pointer ${btnStyle}`}
                  >
                    {slotIdx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </main>

      {/* BOTTOM CBT ACTION FOOTER BAR */}
      <footer className="sticky bottom-0 z-20 bg-[#E6E8EB] border-t border-slate-300 px-4 py-3">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={handleSaveOnly}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#F5A60A] hover:bg-[#DD9300] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Save
          </button>

          <button
            type="button"
            onClick={handleSaveAndNext}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0EA5E9] hover:bg-[#0284C7] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Save &amp; Next
          </button>

          <button
            type="button"
            onClick={handleSaveAndMarkReview}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0284A8] hover:bg-[#036B8A] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Save &amp; Mark as Review
          </button>

          <button
            type="button"
            onClick={handleClearChoice}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Clear
          </button>

          <span className="hidden sm:inline-block h-7 w-px bg-slate-400 mx-1" aria-hidden="true" />

          <button
            type="button"
            disabled={submitting}
            onClick={() => setShowConfirmSubmit(true)}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Finish Exam
          </button>

          <button
            type="button"
            onClick={() => setShowInstructions(true)}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#65B87B] hover:bg-[#4FA266] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Instruction
          </button>
        </div>
      </footer>

      {/* INSTRUCTIONS MODAL */}
      {showInstructions && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xl">
            <div className="bg-[#064E4B] text-white px-5 py-3.5 flex items-center justify-between">
              <h2 className="text-base font-bold">Exam Instructions</h2>
              <button
                type="button"
                onClick={() => setShowInstructions(false)}
                className="p-1 text-teal-100 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-sm text-slate-700">
              <div className="grid grid-cols-2 gap-3 pb-4 border-b border-slate-200 text-xs tabular-nums">
                <div>
                  <span className="text-slate-500">Total Questions:</span>{' '}
                  <strong className="text-slate-900">{getEffectiveExamQuestionCount(exam)}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Total Time:</span>{' '}
                  <strong className="text-slate-900">{exam.durationMinutes} min</strong>
                </div>
                <div>
                  <span className="text-slate-500">Correct Answer:</span>{' '}
                  <strong className="text-emerald-700">+{exam.marksPerQuestion} mark</strong>
                </div>
                <div>
                  <span className="text-slate-500">Negative Marking:</span>{' '}
                  <strong className="text-slate-900">
                    {exam.negativeMarking > 0 ? `-${exam.negativeMarking}` : 'None'}
                  </strong>
                </div>
              </div>

              <ul className="space-y-2 list-disc pl-5 text-sm leading-relaxed">
                <li>Click an option and press <strong>Save &amp; Next</strong> to save your answer and move ahead.</li>
                <li>Use <strong>Save &amp; Mark as Review</strong> to flag a question in blue so you can revisit it later.</li>
                <li>Click any number in the right-hand palette to jump straight to that question.</li>
                <li>When the countdown timer reaches <strong>00:00:00</strong>, your exam is automatically submitted and graded.</li>
              </ul>

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowInstructions(false)}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] rounded-lg cursor-pointer"
                >
                  Close Instructions
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FINISH EXAM CONFIRMATION MODAL */}
      {showConfirmSubmit && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xl">
            <div className="bg-[#064E4B] text-white px-5 py-3.5">
              <h2 className="text-base font-bold">Finish &amp; Submit Exam?</h2>
            </div>
            <div className="p-6">
              <p className="text-sm text-slate-600 mb-5">
                Confirm submission to calculate your instant score and send your result to the Admin Dashboard.
              </p>

              <div className="grid grid-cols-2 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-lg mb-6 text-xs tabular-nums">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Answered:</span>
                  <strong className="font-mono text-sm text-[#008A00]">
                    {statusCounts.answered}
                  </strong>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Marked Review:</span>
                  <strong className="font-mono text-sm text-[#0000FF]">
                    {statusCounts.marked}
                  </strong>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Visited Unanswered:</span>
                  <strong className="font-mono text-sm text-[#DC2626]">
                    {statusCounts.visited}
                  </strong>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Not Visited:</span>
                  <strong className="font-mono text-sm text-slate-700">
                    {statusCounts.notVisited}
                  </strong>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowConfirmSubmit(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Continue Exam
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleFinalSubmit}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Yes, Finish Exam
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
