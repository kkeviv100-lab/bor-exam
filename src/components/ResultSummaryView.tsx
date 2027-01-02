import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  MinusCircle,
  Printer,
  XCircle,
} from 'lucide-react';
import { ExamDoc, SubmissionDoc } from '../types';
import { formatDurationHuman } from '../lib/examService';

interface ResultSummaryViewProps {
  exam: ExamDoc | null;
  submission: SubmissionDoc;
  allowBreakdown: boolean;
  isAdminInspector?: boolean;
  onRetake?: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export const ResultSummaryView: React.FC<ResultSummaryViewProps> = ({
  exam,
  submission,
  allowBreakdown,
  isAdminInspector = false,
  onRetake,
}) => {
  const [filter, setFilter] = useState<'all' | 'correct' | 'wrong' | 'skipped'>('all');

  const hasSubsetIndices =
    Array.isArray(submission.questionIndices) &&
    submission.questionIndices.length === submission.answers.length &&
    Boolean(exam);

  const items =
    hasSubsetIndices && exam
      ? submission.questionIndices!
          .map((origIdx, slotIdx) => {
            const q = exam.questions[origIdx];
            if (!q) return null;
            const chosen = submission.answers[slotIdx] ?? -1;
            const status: 'correct' | 'wrong' | 'skipped' =
              chosen === -1 ? 'skipped' : chosen === q.correctIndex ? 'correct' : 'wrong';
            return { q, idx: slotIdx, chosen, status };
          })
          .filter(
            (
              item
            ): item is {
              q: ExamDoc['questions'][number];
              idx: number;
              chosen: number;
              status: 'correct' | 'wrong' | 'skipped';
            } => item !== null
          )
      : (exam?.questions ?? []).map((q, idx) => {
          const chosen = submission.answers[idx] ?? -1;
          const status: 'correct' | 'wrong' | 'skipped' =
            chosen === -1 ? 'skipped' : chosen === q.correctIndex ? 'correct' : 'wrong';
          return { q, idx, chosen, status };
        });

  const filteredItems = items.filter((item) =>
    filter === 'all' ? true : item.status === filter
  );

  const accuracy =
    submission.answeredCount > 0
      ? Math.round((submission.correctCount / submission.answeredCount) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Primary Score Summary Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold mb-1.5">
              {submission.passed ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700">
                  <CheckCircle2 className="w-4 h-4" />
                  Passed{exam ? ` · Threshold ${exam.passingPercent}%` : ''}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-red-700">
                  <XCircle className="w-4 h-4" />
                  Needs Improvement{exam ? ` · Threshold ${exam.passingPercent}%` : ''}
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold text-slate-900">{submission.examTitle}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <span className="font-medium text-slate-900">{submission.studentName}</span>
              {submission.studentRollNo && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-xs">{submission.studentRollNo}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                {formatDurationHuman(submission.timeTakenSeconds)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {new Date(submission.submittedAtMs).toLocaleString()}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 no-print shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Result
            </button>
            {!isAdminInspector && onRetake && (
              <button
                type="button"
                onClick={onRetake}
                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Take Again
              </button>
            )}
          </div>
        </div>

        {/* 4-column flat KPI metrics */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 pt-6">
          <div>
            <div className="text-xs text-slate-500 mb-1">Final Score</div>
            <div className="text-3xl font-bold font-mono tabular-nums text-slate-900">
              {submission.score}
              <span className="text-base font-normal text-slate-400">
                /{submission.maxScore}
              </span>
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 mb-1">Percentage</div>
            <div
              className={`text-3xl font-bold font-mono tabular-nums ${
                submission.passed ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {submission.percentage}%
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 mb-1">Attempt Accuracy</div>
            <div className="text-3xl font-bold font-mono tabular-nums text-slate-900">
              {accuracy}%
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 mb-1">Response Breakdown</div>
            <div className="flex items-center gap-3 text-sm font-mono tabular-nums pt-1.5">
              <span className="text-emerald-700 font-semibold">
                {submission.correctCount} right
              </span>
              <span className="text-red-700 font-semibold">
                {submission.wrongCount} wrong
              </span>
              <span className="text-slate-500">
                {submission.skippedCount} skip
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Question-by-Question Review */}
      {allowBreakdown && exam && (
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Answer Sheet Review
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {submission.totalQuestions} questions · +{exam.marksPerQuestion} per correct
                {exam.negativeMarking > 0 ? ` · -${exam.negativeMarking} per wrong` : ''}
              </p>
            </div>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start no-print">
              {(
                [
                  { id: 'all', label: `All (${submission.totalQuestions})` },
                  { id: 'correct', label: `Correct (${submission.correctCount})` },
                  { id: 'wrong', label: `Wrong (${submission.wrongCount})` },
                  { id: 'skipped', label: `Skipped (${submission.skippedCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    filter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No questions match this filter.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {filteredItems.map(({ q, idx, chosen, status }) => (
                <div key={q.id + '_' + idx} className="py-5 first:pt-4 last:pb-1">
                  <div className="flex items-start justify-between gap-4 mb-3">
                    <div className="flex items-start gap-2.5">
                      <span className="font-mono text-xs font-semibold text-slate-500 pt-0.5 tabular-nums shrink-0">
                        Q{idx + 1}.
                      </span>
                      <p className="text-sm font-medium text-slate-900 leading-relaxed">
                        {q.text}
                      </p>
                    </div>

                    <div className="shrink-0 text-xs font-semibold whitespace-nowrap">
                      {status === 'correct' && (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Correct
                        </span>
                      )}
                      {status === 'wrong' && (
                        <span className="inline-flex items-center gap-1 text-red-700">
                          <XCircle className="w-3.5 h-3.5" />
                          Incorrect
                        </span>
                      )}
                      {status === 'skipped' && (
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <MinusCircle className="w-3.5 h-3.5" />
                          Skipped
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="pl-7 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {q.options.map((opt, optIdx) => {
                      const isCorrectOption = optIdx === q.correctIndex;
                      const isStudentChoice = optIdx === chosen;

                      let rowClass = 'border-slate-200 bg-white text-slate-700';
                      let tagText = '';

                      if (isCorrectOption && isStudentChoice) {
                        rowClass = 'border-emerald-300 bg-emerald-50 text-emerald-950 font-medium';
                        tagText = 'Your Answer · Correct';
                      } else if (isCorrectOption) {
                        rowClass = 'border-emerald-300 bg-emerald-50/70 text-emerald-950 font-medium';
                        tagText = 'Correct Answer';
                      } else if (isStudentChoice) {
                        rowClass = 'border-red-300 bg-red-50 text-red-950 font-medium';
                        tagText = 'Your Answer';
                      }

                      return (
                        <div
                          key={optIdx}
                          className={`flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-lg border ${rowClass}`}
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <span className="font-mono font-semibold opacity-70 shrink-0">
                              {OPTION_LETTERS[optIdx] || optIdx + 1}.
                            </span>
                            <span className="break-words">{opt}</span>
                          </div>
                          {tagText && (
                            <span className="text-[11px] font-semibold whitespace-nowrap shrink-0">
                              {tagText}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
