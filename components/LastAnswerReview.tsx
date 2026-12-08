import type { FreeResponseAnswer, FreeResponseQuestion, GameSession } from '@/lib/game-progress';
import { isSkippedMultipleChoiceAnswer } from '@/lib/game-progress';
import { displayVerdict } from '@/lib/math-answer/feedback.mjs';
import { ProblemStatement } from './ProblemStatement';
import { ContentAttribution } from './ContentAttribution';
import { MathDisplay } from './MathDisplay';
import { SolutionSteps } from './SolutionSteps';
import { ProblemReference } from './ProblemReference';
import { QuestionAssumptions } from './QuestionAssumptions';

interface ReviewedChoice {
  responseFormat?: 'multiple-choice';
  contentAttribution?: import('@/lib/bank/contracts').ContentCredit;
  problemId?: string;
  problemRevision?: number;
  legacy?: boolean;
  latexProblem: string;
  options: string[];
  correctIndex: number;
  explanation: string | string[];
}

export type AnsweredQuestion =
  | { question: ReviewedChoice; selectedOption?: number; correct?: boolean; skipped?: boolean; answer?: never }
  | { question: FreeResponseQuestion; answer: FreeResponseAnswer; selectedOption?: never };

/** Use the latest server view so a finished match can include its released review. */
export function recordedAnswerReview(game: GameSession, uid: string, index: number): AnsweredQuestion | null {
  const question = game.questions?.[index];
  const answer = game.answers?.[uid]?.[index];
  if (!question || !answer) return null;
  if (question.responseFormat === 'free-response') {
    return answer.responseFormat === 'free-response' ? { question, answer } : null;
  }
  return answer.responseFormat !== 'free-response' ? { question, selectedOption: answer.selectedOption, correct: answer.correct, skipped: isSkippedMultipleChoiceAnswer(answer) } : null;
}

export function LastAnswerReview({ answer }: { answer: AnsweredQuestion | null }) {
  if (!answer) return null;
  if (answer.answer) {
    const { question, answer: saved } = answer;
    const verdict = displayVerdict(saved, { context: 'replay' });
    const canonical = (question as FreeResponseQuestion & { canonicalAnswer?: string }).canonicalAnswer;
    return <details className="min-w-0 mb-8 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-left">
      <summary className="cursor-pointer font-bold text-white">Review last answer</summary>
      <div className="min-w-0 mt-4 space-y-4">
        <ProblemReference problemId={question.problemId} problemRevision={question.problemRevision} />
        <div><h3 className="text-sm font-semibold text-zinc-400">Question</h3><ProblemStatement math={question.latexProblem} legacy={question.legacy} /><QuestionAssumptions assumptions={question.assumptions} /></div>
        <div>
          <h3 className={saved.finalization === 'skipped' ? 'text-amber-300' : saved.correct === true ? 'text-emerald-400' : saved.correct === false ? 'text-red-400' : 'text-zinc-300'}>Your answer · {verdict.label}</h3>
          {(saved.interpretation || saved.source) && <MathDisplay math={saved.interpretation || saved.source} block />}
          <p className="mt-2 text-sm text-zinc-400">{verdict.feedback}</p>
        </div>
        {canonical && <div><h3 className="text-sm font-semibold text-emerald-400">Reference answer</h3><MathDisplay math={canonical} block /></div>}
        <div className="min-w-0 space-y-4 text-zinc-400"><h3 className="text-sm font-semibold">Explanation</h3><SolutionSteps steps={question.explanation} /><ContentAttribution credit={question.contentAttribution} /></div>
      </div>
    </details>;
  }

  const { question, selectedOption, skipped } = answer;
  const reviewReady = Number.isInteger(question.correctIndex) && question.correctIndex >= 0 && question.correctIndex < question.options.length;
  const correct = skipped ? undefined : answer.correct ?? (reviewReady && selectedOption !== undefined ? selectedOption === question.correctIndex : undefined);
  return <details className="min-w-0 mb-8 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-left">
    <summary className="cursor-pointer font-bold text-white">Review last answer</summary>
    <div className="min-w-0 mt-4 space-y-4">
      <ProblemReference problemId={question.problemId} problemRevision={question.problemRevision} />
      <div><h3 className="text-sm font-semibold text-zinc-400">Question</h3><ProblemStatement math={question.latexProblem} legacy={question.legacy} /></div>
      <div><h3 className={skipped ? 'text-amber-300' : correct === true ? 'text-emerald-400' : correct === false ? 'text-red-400' : 'text-zinc-300'}>Your answer · {skipped ? 'Skipped' : correct === true ? 'Correct' : correct === false ? 'Incorrect' : 'Saved'}</h3>{selectedOption !== undefined && <MathDisplay math={question.options[selectedOption]} block />}{skipped && <p className="mt-2 text-sm text-zinc-400">Skipped without an incorrect-answer penalty or answer XP.</p>}</div>
      {(skipped || correct === false) && reviewReady && <div><h3 className="text-sm font-semibold text-emerald-400">Correct answer</h3><MathDisplay math={question.options[question.correctIndex]} block /></div>}
      <div className="min-w-0 space-y-4 text-zinc-400"><h3 className="text-sm font-semibold">Explanation</h3><SolutionSteps steps={question.explanation} /><ContentAttribution credit={question.contentAttribution} /></div>
    </div>
  </details>;
}
