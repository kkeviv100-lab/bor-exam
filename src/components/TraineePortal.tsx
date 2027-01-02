import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BadgeCheck,
  BookOpen,
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  Phone,
  Play,
  RotateCcw,
  User as UserIcon,
} from 'lucide-react';
import { PublicExamSummary, TraineeExamStatus, TraineeRecord } from '../types';
import {
  getEffectiveExamQuestionCount,
  listPublicLocalExams,
  loginTraineeByIdentifier,
} from '../lib/examService';
import { StudentExamPortal } from './StudentExamPortal';

interface TraineePortalProps {
  initialExamId?: string | null;
  onNavigateUrl: (nextUrl: string) => void;
}

function PortalEmblem() {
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

export const TraineePortal: React.FC<TraineePortalProps> = ({
  initialExamId = null,
  onNavigateUrl,
}) => {
  const [identifier, setIdentifier] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Kept strictly in React memory (never localStorage) for clean multi-user exam lab PCs
  const [trainee, setTrainee] = useState<TraineeRecord | null>(null);
  const [examStatus, setExamStatus] = useState<TraineeExamStatus>({
    inProgressExamIds: [],
    completedExamIds: [],
  });
  const [exams, setExams] = useState<PublicExamSummary[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [loadingExams, setLoadingExams] = useState(true);
  const [activeExamId, setActiveExamId] = useState<string | null>(null);

  useEffect(() => {
    setActiveExamId(trainee ? initialExamId : null);
  }, [initialExamId, trainee]);

  useEffect(() => {
    let mounted = true;
    setLoadingExams(true);
    listPublicLocalExams()
      .then((list) => {
        if (mounted) setExams(list);
      })
      .finally(() => {
        if (mounted) setLoadingExams(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const refreshTraineeStatus = useCallback(async (mobileOrEmail: string) => {
    try {
      const res = await loginTraineeByIdentifier(mobileOrEmail);
      setExamStatus(res.status);
    } catch {
      // keep existing status on transient error
    }
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loginBusy) return;
    const trimmed = identifier.trim();
    if (trimmed.length < 3) {
      setLoginError('Please enter your registered Office Email or 10-digit Mobile Number.');
      return;
    }

    setLoginBusy(true);
    setLoginError(null);
    try {
      const result = await loginTraineeByIdentifier(trimmed);
      setTrainee(result.trainee);
      setExamStatus(result.status);
      if (initialExamId) {
        setActiveExamId(initialExamId);
      }
    } catch (err) {
      setLoginError(
        err instanceof Error
          ? err.message
          : 'This Email or Mobile Number is not in the registered Trainee list.'
      );
    } finally {
      setLoginBusy(false);
    }
  };

  const handleSignOut = () => {
    setTrainee(null);
    setActiveExamId(null);
    setIdentifier('');
    setLoginError(null);
    setExamStatus({ inProgressExamIds: [], completedExamIds: [] });
    if (window.location.pathname !== '/trainee' || window.location.search) {
      onNavigateUrl('/trainee');
    }
  };

  // If trainee selected an exam, render the full CBT portal pre-linked to their verified identity
  if (trainee && activeExamId) {
    return (
      <StudentExamPortal
        examId={activeExamId}
        trainee={trainee}
        backLabel="Back to Trainee Exams"
        onNavigateHome={() => {
          setActiveExamId(null);
          void refreshTraineeStatus(trainee.mobile);
          if (window.location.pathname !== '/trainee' || window.location.search) {
            onNavigateUrl('/trainee');
          }
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#F2F5F7] flex flex-col">
      {/* Dark Teal CBT Header */}
      <header className="bg-[#064E4B] text-white px-4 sm:px-6 h-16 flex items-center justify-between shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <PortalEmblem />
          <div className="min-w-0">
            <p className="text-sm sm:text-base font-bold tracking-wide leading-tight truncate">
              EXAMDESK TRAINEE PORTAL
            </p>
            <p className="text-[11px] text-teal-100/90 leading-tight truncate">
              MEO CBT Examination · Email / Mobile Login
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {trainee ? (
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-md transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Logout
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigateUrl('/')}
              className="text-xs font-medium text-teal-100 hover:text-white transition-colors cursor-pointer"
            >
              Main Portal
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      {!trainee ? (
        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="bg-[#EBF4F8] border-b border-[#C8DCE6] px-6 py-5">
              <div className="flex items-center gap-2 text-[#064E4B] text-xs font-bold uppercase tracking-wider mb-1">
                <KeyRound className="w-4 h-4" />
                <span>Registered Trainee Login</span>
              </div>
              <h1 className="text-xl font-bold text-slate-900">
                Sign in with Email or Mobile No
              </h1>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Enter your registered Office Email ID or 10-digit Mobile Number to access your CBT
                examinations and auto-saved progress.
              </p>
            </div>

            <form onSubmit={handleLogin} className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="trainee-identifier"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Trainee ID (Office Email or Mobile Number)
                </label>
                <input
                  id="trainee-identifier"
                  type="text"
                  required
                  autoFocus
                  autoComplete="username"
                  placeholder="e.g. name@gmail.com or 9876543210"
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    if (loginError) setLoginError(null);
                  }}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#064E4B]/20 focus:border-[#064E4B]"
                />
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Your exam progress auto-saves live. Even if you close the browser, logging back in
                  with either your Email or Mobile resumes from the exact same question.
                </p>
              </div>

              {loginError && (
                <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loginBusy}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#064E4B] hover:bg-[#053D3A] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {loginBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Verifying Trainee...
                  </>
                ) : (
                  <>
                    Login to Trainee Portal
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          </div>
        </main>
      ) : (
        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
          {/* Verified Trainee Identity Card */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="w-12 h-12 rounded-xl bg-teal-50 border border-teal-200 text-[#064E4B] flex items-center justify-center shrink-0">
                  <UserIcon className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-lg sm:text-xl font-bold text-slate-900">{trainee.name}</h1>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-teal-50 text-[#064E4B] border border-teal-200 rounded">
                      <BadgeCheck className="w-3.5 h-3.5" />
                      {trainee.designation}
                    </span>
                  </div>
                  {trainee.fatherName && (
                    <p className="text-xs text-slate-600 mt-0.5">
                      Father&apos;s Name: <span className="font-medium text-slate-800">{trainee.fatherName}</span>
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-slate-400" />
                      {trainee.email}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      {trainee.mobile}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs shrink-0">
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-center">
                  <p className="font-bold text-base text-[#064E4B] tabular-nums">{exams.length}</p>
                  <p className="text-[11px] text-slate-500">Total Exams</p>
                </div>
                <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-center">
                  <p className="font-bold text-base text-amber-800 tabular-nums">
                    {examStatus.inProgressExamIds.length}
                  </p>
                  <p className="text-[11px] text-amber-700">In Process</p>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-center">
                  <p className="font-bold text-base text-emerald-800 tabular-nums">
                    {examStatus.completedExamIds.length}
                  </p>
                  <p className="text-[11px] text-emerald-700">Completed</p>
                </div>
              </div>
            </div>
          </section>

          {/* Available Module Exams */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#064E4B]" />
                <h2 className="text-base font-bold text-slate-900">
                  Available CBT Examinations
                </h2>
              </div>
              <span className="text-xs text-slate-500">
                Select any module below to start or resume
              </span>
            </div>

            {exams.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={`px-3 py-1 text-xs font-semibold rounded-full border transition-colors cursor-pointer ${
                    categoryFilter === 'all'
                      ? 'bg-[#064E4B] text-white border-[#064E4B]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  All ({exams.length})
                </button>
                {Array.from(
                  new Set(exams.map((e) => (e.category || 'Computer').trim()).filter(Boolean))
                )
                  .sort((a, b) => a.localeCompare(b))
                  .map((cat) => {
                    const count = exams.filter(
                      (e) => (e.category || 'Computer').trim() === cat
                    ).length;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategoryFilter(cat)}
                        className={`px-3 py-1 text-xs font-semibold rounded-full border transition-colors cursor-pointer ${
                          categoryFilter === cat
                            ? 'bg-[#064E4B] text-white border-[#064E4B]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {cat} ({count})
                      </button>
                    );
                  })}
              </div>
            )}

            {loadingExams ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                <Loader2 className="w-6 h-6 text-[#064E4B] animate-spin mx-auto mb-2" />
                <p className="text-sm text-slate-600">Loading available examinations...</p>
              </div>
            ) : exams.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
                No published examinations are available right now.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {exams
                  .filter(
                    (exam) =>
                      categoryFilter === 'all' ||
                      (exam.category || 'Computer').trim() === categoryFilter
                  )
                  .map((exam) => {
                  const isInProgress = examStatus.inProgressExamIds.includes(exam.id);
                  const isCompleted = examStatus.completedExamIds.includes(exam.id);

                  return (
                    <div
                      key={exam.id}
                      className="bg-white border border-slate-200 hover:border-[#064E4B]/40 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-xs transition-colors"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="text-[10px] font-bold uppercase tracking-wide text-white bg-slate-900 px-2 py-0.5 rounded shrink-0">
                              {exam.category || 'Computer'}
                            </span>
                            <span className="text-[11px] font-semibold text-[#064E4B] bg-teal-50 border border-teal-200/80 px-2 py-0.5 rounded truncate">
                              {exam.subject || 'General Module'}
                            </span>
                          </div>
                          {isInProgress ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded shrink-0">
                              <RotateCcw className="w-3 h-3" />
                              In Progress · Saved
                            </span>
                          ) : isCompleted ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded shrink-0">
                              <CheckCircle2 className="w-3 h-3" />
                              Submitted
                            </span>
                          ) : null}
                        </div>

                        <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
                          {exam.title}
                        </h3>
                        <p className="text-xs text-slate-600 mt-1.5 line-clamp-2 leading-relaxed">
                          {exam.description}
                        </p>
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 text-xs text-slate-600 tabular-nums">
                          <span className="font-semibold text-slate-800">
                            {getEffectiveExamQuestionCount(exam)} MCQs
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-slate-400" />
                            {exam.durationMinutes} min
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveExamId(exam.id);
                            onNavigateUrl(`/trainee/exam/${encodeURIComponent(exam.id)}`);
                          }}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer shrink-0 ${
                            isInProgress
                              ? 'bg-amber-600 hover:bg-amber-700'
                              : 'bg-[#064E4B] hover:bg-[#053D3A]'
                          }`}
                        >
                          {isInProgress ? (
                            <>
                              <RotateCcw className="w-3.5 h-3.5" />
                              Resume Exam
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" />
                              {isCompleted ? 'Retake Exam' : 'Start Exam'}
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      )}
    </div>
  );
};
