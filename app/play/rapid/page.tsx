'use client';
import { ContentAttribution } from '@/components/ContentAttribution';
import type { GameQuestion, GameSession } from '@/lib/game-progress';
import { FreeResponseQuestionPanel } from '@/components/FreeResponseRound';
import { QuestionSkipControl } from '@/components/QuestionSkipControl';
import { RoundQuestionConfig, type QuestionMix } from '@/components/RoundQuestionConfig';
import { LastAnswerReview, recordedAnswerReview } from '@/components/LastAnswerReview';
import { ROUND_TOPIC_OPTIONS } from '@/lib/topic-labels.mjs';
import { ProblemStatement } from '@/components/ProblemStatement';

import {useReplayCapture,ReplayCaptureStatus,observeReplay,useRoundUrl,capturedView} from '@/components/ReplayCapture';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { ProblemReference } from '@/components/ProblemReference';
import { MathDisplay } from '@/components/MathDisplay';
import { ArrowRight, Zap, RefreshCw, Home, Timer, Info } from 'lucide-react';
import { OperationType, handleFirestoreError } from '@/lib/firestore-errors';
import { RankIcon, getRankInfo } from '@/components/RankDisplay';
import {PendingRoundStart,usePendingRoundStart} from '@/components/PendingRoundStart';
import {CancelledRound} from '@/components/CancelledRound';
import { playSound } from '@/lib/sounds';
import { apiRequest, gameProgress } from '@/lib/game-session';
import {answerSubmissionError} from '@/lib/api-request.mjs';
import { nextUnanswered, roundAnswerActionsSupported } from '@/lib/game-progress';
import { rapidQuestionAdvance } from '@/lib/game-snapshots';
import { GameResultStatus, GameSaveError } from '@/components/GameResultStatus';
import { auth, db } from '@/firebase';
import { doc, onSnapshot } from 'firebase/firestore';

type Question = GameQuestion;

export default function RapidMode() {
  const {user}=useAuth();
  return <RapidPractice key={user?.uid??'signed-out'}/>;
}

function RapidPractice() {
  const { user, loading: authLoading } = useAuth();
  const [category, setCategory] = useState('all');
  const [difficulty, setDifficulty] = useState('medium');
  const [timeLimit, setTimeLimit] = useState(60); // seconds
  const [questionMix, setQuestionMix] = useState<QuestionMix>({ multipleChoice: 20, freeResponse: 0, order: 'mcq-first' });
  const count = questionMix.multipleChoice + questionMix.freeResponse;
  
  const [generationError, setGenerationError] = useState('');
  const [reviewedProblems, setReviewedProblems] = useState<Question[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [timeLeft, setTimeLeft] = useState(0);
  const [finished, setFinished] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [xpEarned, setXpEarned] = useState<number | null>(null);
  const { profile } = useAuth();
  const [playerColor, setPlayerColor] = useState(profile?.color || '#eab308');
  const [gameId, setGameId] = useState<string | null>(null);
  const [roundGame,setRoundGame]=useState<import('@/lib/game-progress').GameSession|null>(null);
  const busy = useRef(false);
  const finishedRef = useRef(false);
  const deadlineRef = useRef(0);
  const startTimeRef = useRef(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  
  const colors = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#d946ef', '#f43f5e'];

  const handleColorSelect = async (color: string) => {
    setPlayerColor(color);
    if (user) {
      try {
        await apiRequest('profile', { patch: { color } });
      } catch (error) {
        console.error('Failed to update color', error);
      }
    }
  };

  useEffect(() => {
    if (profile?.color) {
      setPlayerColor(profile.color);
    }
  }, [profile?.color]);
  
  async function loadRound(id:string){
    if(!user)return false;const uid=user.uid;
    const round=await gameProgress.getGame(id);
    if(round.mode!=='rapid'||!['active','finished','cancelled'].includes(round.status))throw Error('This round is unavailable in Rapid practice.');
    if(auth.currentUser?.uid!==uid)return false;
    const savedQuestions=round.questions||[];
    setGameId(id);setRoundGame(round);setQuestions(savedQuestions);setCurrentIndex(nextUnanswered(round,uid));
    if (round.questionMix) setQuestionMix(round.questionMix);
    setSelectedOption(null);setScore(round.scores[uid]||0);setCategory(round.category||'all');setDifficulty(round.difficulty||'medium');
    setReviewedProblems(savedQuestions.filter((_,index)=>Boolean(round.answers?.[uid]?.[index])));
    deadlineRef.current=round.deadline||0;startTimeRef.current=round.startTime||0;
    if(round.originalTimeLimit!==undefined)setTimeLimit(round.originalTimeLimit);
    setCountdown(Math.max(0,Math.ceil((startTimeRef.current-Date.now())/1000))||null);
    setTimeLeft(Math.max(0,Math.ceil((deadlineRef.current-Math.max(Date.now(),startTimeRef.current))/1000)));
    finishedRef.current=['finished','cancelled'].includes(round.status);setFinished(round.status==='finished');setGenerationError('');setSaveError('');return true;
  }
  const roundStart=usePendingRoundStart(user?.uid,'rapid',loadRound,roundGame&&(questions.length||roundGame.status==='cancelled')?gameId:null);
  const changeSettings=()=>{setGameId(null);setRoundGame(null);setQuestions([]);setFinished(false);setCountdown(null);deadlineRef.current=0;startTimeRef.current=0;finishedRef.current=false;};
  const loading=roundStart.loading;
  const startGame=()=>{
    if(!user||busy.current||count<1||count>20)return;setGenerationError('');setSaveError('');
    return roundStart.start({mode:'rapid',category,difficulty,count,questionMix,options:{timeLimit}});
  };

  const finishGame = useCallback(async () => {
    if (!gameId || !user || finishedRef.current) return;
    finishedRef.current = true;
    try {
      const result = await gameProgress.completeGame(gameId, user.uid);
      if (result.game.status === 'finished') { setRoundGame(result.game); setQuestions(result.game.questions||[]); setFinished(true); playSound('end'); }
      else { setRoundGame(result.game);deadlineRef.current = result.game.deadline || 0; finishedRef.current = false; }
    } catch (error) {
      finishedRef.current = false;
      setSaveError('Could not finish the game. Reconnecting…');
    }
  }, [gameId, user]);

  useEffect(() => {
    if (!gameId || !user) return;
    return gameProgress.watchGame(gameId, user.uid, game => {
      setRoundGame(game);deadlineRef.current = game.deadline || 0; startTimeRef.current = game.startTime || 0;
      setScore(game.scores[user.uid] || 0);
      setQuestions(game.questions||[]);
      setReviewedProblems((game.questions||[]).filter((_, index) => Boolean(game.answers?.[user.uid]?.[index])));
      if (game.status === 'finished') { finishedRef.current = true; setFinished(true); }
      if (game.status === 'cancelled') { finishedRef.current = true;deadlineRef.current=0;setCountdown(null); }
    }, () => setSaveError('Game sync failed. Please reconnect.'));
  }, [gameId, user]);

  useEffect(() => {
    if (!gameId || finished || roundGame?.status==='cancelled') return;
    const tick = () => {
      if (!deadlineRef.current) return;
      const untilStart = Math.max(0, Math.ceil((startTimeRef.current - Date.now()) / 1000));
      setCountdown(untilStart || null);
      const remaining = Math.max(0, Math.ceil((deadlineRef.current - Math.max(Date.now(), startTimeRef.current)) / 1000));
      setTimeLeft(remaining);
      if (!untilStart && !remaining) void finishGame();
    };
    tick(); const interval = setInterval(tick, 200);
    return () => clearInterval(interval);
  }, [gameId, finished, finishGame,roundGame?.status]);

  useEffect(() => {
    const next = rapidQuestionAdvance(roundGame, user?.uid, currentIndex, saving);
    if (next === null || !gameId || !user) return;
    observeReplay(gameId, 'automatic_advance', {questionIndex: currentIndex}, user.uid);
    setCurrentIndex(next);
    setSelectedOption(null);
  }, [roundGame, user?.uid, gameId, currentIndex, saving]);

  const handleOptionSelect = (index: number) => {
    if (!saving && !finished && countdown === null && roundGame && roundAnswerActionsSupported(roundGame)) {if(gameId)observeReplay(gameId,'selection_changed',{questionIndex:currentIndex,selectedOption:index},user?.uid);setSelectedOption(index);}
  };

  const checkAnswer = async (action: 'answer' | 'skip' = 'answer') => {
    if (busy.current || finishedRef.current || countdown !== null || !user || !gameId || roundGame?.status !== 'active' || !roundAnswerActionsSupported(roundGame) ||
      (action === 'answer' && selectedOption === null) || (action === 'skip' && roundGame.mcSkipVersion !== 1)) return;
    busy.current = true; setSaving(true); setSaveError('');
    try {
      const result = action === 'skip' ? await gameProgress.skipMultipleChoice(gameId, user.uid, currentIndex)
        : await gameProgress.submitAnswer(gameId, user.uid, currentIndex, selectedOption!);
      if (auth.currentUser?.uid !== user.uid) return;
      const game = gameProgress.reconcileGame(gameId, user.uid, result.game), answer = game.answers?.[user.uid]?.[currentIndex];
      setRoundGame(game);setQuestions(game.questions || []);deadlineRef.current = game.deadline || 0;
      setScore(game.scores[user.uid]);
      if (!answer) { if (game.status === 'finished') { setFinished(true); finishedRef.current = true; } return; }
      if (typeof answer.correct === 'boolean' && !result.duplicate) playSound(answer.correct ? 'correct' : 'incorrect');
      if (answer.xp && !result.duplicate) {
        setXpEarned(answer.xp); setTimeout(() => setXpEarned(null), 2000);
      }
      observeReplay(gameId,'automatic_advance',{questionIndex:currentIndex},user?.uid);
      setSelectedOption(null);
      if (game.status === 'finished') { setFinished(true); finishedRef.current = true; }
      else setCurrentIndex(nextUnanswered(game, user.uid));
    } catch (error) { setSaveError(answerSubmissionError(error)); }
    finally { busy.current = false; setSaving(false); }
  };

  const handleFreeResponseResult = (game: GameSession, finalized: boolean) => {
    if (!user || !gameId) return;
    setRoundGame(game);
    setQuestions(game.questions || []);
    setScore(game.scores[user.uid] || 0);
    deadlineRef.current = game.deadline || 0;
    setReviewedProblems((game.questions || []).filter((_, index) => Boolean(game.answers?.[user.uid]?.[index])));
    if (game.status === 'finished') {
      finishedRef.current = true;
      setFinished(true);
      playSound('end');
    } else if (finalized) {
      observeReplay(gameId, 'automatic_advance', { questionIndex: currentIndex }, user.uid);
      setCurrentIndex(nextUnanswered(game, user.uid));
      setSelectedOption(null);
    }
  };

  useRoundUrl(user?.uid,gameId,id=>{void loadRound(id).catch(()=>setGenerationError('Your round could not be loaded. Please refresh and try again.'));});
  const captureStatus=useReplayCapture(user?.uid,gameId,roundGame?.replayVersion,{index:!loading&&!finished&&countdown===null&&questions.length?currentIndex:null,selectedOption,feedbackIndex:null,finished,settled:!saving});

  if (authLoading) return <main className="p-8 text-center text-zinc-400" role="status">Loading your account…</main>;

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-xl text-zinc-400">Please sign in to play.</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center">
        <RefreshCw className="w-12 h-12 text-yellow-500 animate-spin mb-4" />
        <p className="text-xl text-zinc-400 animate-pulse">Selecting rapid problems...</p>
      </div>
    );
  }

  if(roundGame?.status==='cancelled')return <CancelledRound onSettings={changeSettings} error={roundStart.error}/>;

  if (finished) {
    const lastIndex = Math.max(-1, ...Object.keys(roundGame?.answers?.[user.uid] || {}).map(Number));
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-4">
        <div
          className="bg-zinc-900 border border-zinc-800 p-4 sm:p-8 rounded-3xl max-w-md w-full text-center"
        >
          <Zap className="w-20 h-20 text-yellow-500 mx-auto mb-6" />
          <h2 className="text-3xl font-bold mb-2">Rapid Complete!</h2>
          <p className="text-zinc-400 mb-8">You solved <span className="font-bold font-mono text-xl" style={{ color: playerColor }}>{score}</span> {score === 1 ? 'problem' : 'problems'}. This round allowed {timeLimit} seconds; wrong answers deducted 5 seconds.{(roundGame?.mcSkipVersion === 1 || ['free-response','mixed'].includes(roundGame?.responseFormat || '')) && ' Skips and ungraded answers did not deduct time.'}</p>
          
          <ReplayCaptureStatus status={captureStatus} /><GameResultStatus gameId={gameId} /><GameSaveError error={generationError||roundStart.error} /><PendingRoundStart state={roundStart}/>
          {roundGame && <LastAnswerReview answer={recordedAnswerReview(roundGame,user.uid,lastIndex)} />}
          {reviewedProblems.length > 0 && <details className="my-4 text-left"><summary className="min-h-11 cursor-pointer text-sm text-zinc-400">Report an answered problem</summary>
            {reviewedProblems.map((question, index) => <div key={question.problemId || index} className="my-3 rounded-xl border border-zinc-800 p-3"><ProblemStatement math={question.latexProblem} legacy={question.legacy} /><ContentAttribution credit={question.contentNotice} /><ProblemReference problemId={question.problemId} problemRevision={question.problemRevision} /></div>)}
          </details>}
          <div className="flex flex-col gap-4">
            <button 
              onClick={startGame}
              disabled={!!roundStart.pending||roundStart.loading||count<1||count>20}
              className="disabled:opacity-40 disabled:cursor-not-allowed w-full py-3 bg-yellow-600 hover:bg-yellow-500 rounded-xl font-bold transition-colors"
            >
              Play Again
            </button>
            <button 
              onClick={changeSettings}
              className="w-full py-3 bg-zinc-800 hover:bg-zinc-700 rounded-xl font-bold transition-colors"
            >
              Change Settings
            </button>
            <a data-link-style="control" href="/" className="w-full py-3 bg-zinc-800 hover:bg-zinc-700 rounded-xl font-bold transition-colors block">
              Back to Dashboard
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (countdown !== null) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center relative">
        
          <div
            key={countdown}
            className="text-8xl font-bold text-yellow-500 font-mono"
          >
            {countdown > 0 ? countdown : 'GO!'}
          </div>
        

      </div>
    );
  }

  if (questions.length > 0 && currentIndex >= questions.length) return <main className="mx-auto max-w-2xl px-4 py-24 text-center">
    <h1 className="text-2xl font-bold">All questions are complete</h1>
    <p className="mt-3 text-zinc-400">Your answers are saved. Finishing this round…</p>
    <GameSaveError error={saveError} />
    <button className="mt-5 min-h-11 rounded-xl border border-zinc-700 px-4 py-2" onClick={() => void finishGame()}>Check round status</button>
  </main>;

  if (questions.length > 0) {
    const q = questions[currentIndex];

    return (
      <div className="min-h-screen max-w-4xl mx-auto px-4 py-12 relative overflow-x-clip">
        <ReplayCaptureStatus status={captureStatus} /><GameSaveError error={saveError||roundStart.error} />
        
          {xpEarned !== null && (
             <div
               className="pointer-events-none fixed top-24 right-10 md:right-20 bg-amber-500/20 border border-amber-500/50 text-amber-500 font-bold px-4 py-2 rounded-xl flex items-center gap-2 z-50 shadow-lg"
             >
               <span className="text-xl">+</span>
               <span className="text-2xl">{xpEarned} XP</span>
             </div>
          )}
        

        <div className="flex justify-between items-center gap-3 mb-8">
          <a href="/" className="text-zinc-400 hover:text-white flex items-center gap-2">
            <Home className="w-5 h-5" /> Quit
          </a>
          <div className={`flex items-center gap-2 font-mono text-xl sm:text-2xl font-bold ${timeLeft <= 10 ? 'text-red-500 animate-pulse' : 'text-yellow-500'}`}>
            <Timer className="w-6 h-6" />
            {timeLeft}s
          </div>
          <div className="font-bold font-mono text-xl sm:text-2xl flex items-center gap-2 whitespace-nowrap" style={{ color: playerColor }}>
            Score: 
            <span
              key={score}
              className="inline-block"
            >
              {score}
            </span>
          </div>
        </div>

        {q.responseFormat === 'free-response' ? <FreeResponseQuestionPanel
          key={`${user.uid}:${gameId}:${currentIndex}`}
          game={roundGame!} id={gameId!} uid={user.uid} index={currentIndex}
          disabled={countdown !== null || timeLeft === 0}
          onPendingChange={setSaving} onResult={handleFreeResponseResult}
          onNext={() => setCurrentIndex(nextUnanswered(roundGame!, user.uid))}
          onFinish={() => void finishGame()}
        /> : <div
            key={currentIndex}
            className="bg-zinc-900 border border-zinc-800 rounded-3xl p-4 sm:p-8 mb-8"
          >
            <div className="text-xl sm:text-2xl mb-6 sm:mb-12 w-full overflow-x-auto py-4">
              <ProblemStatement math={q.latexProblem} legacy={q.legacy} /><ContentAttribution credit={q.contentNotice} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {q.options.map((opt, i) => {
                let btnClass = "p-4 sm:p-6 rounded-2xl border text-lg transition-all text-left flex items-center gap-3 sm:gap-4 ";
                if (selectedOption === i) {
                  btnClass += "bg-zinc-800 border-yellow-500/50 text-white";
                } else {
                  btnClass += "bg-zinc-950 border-zinc-800 hover:border-yellow-500/50 hover:bg-zinc-800 cursor-pointer text-zinc-300";
                }

                return (
                  <button
                    key={i}
                    disabled={saving || countdown !== null || timeLeft === 0 || !roundGame || !roundAnswerActionsSupported(roundGame)}
                    onClick={() => handleOptionSelect(i)}
                    className={btnClass}
                  >
                    <span className="w-8 h-8 rounded-full bg-zinc-800 flex items-center justify-center text-sm font-bold shrink-0">
                      {String.fromCharCode(65 + i)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <MathDisplay math={opt} />
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedOption !== null && (
              <div
                className="mt-8 flex justify-center"
              >
                <button
                  onClick={() => void checkAnswer()}
                  disabled={saving || countdown !== null || timeLeft === 0 || !roundGame || !roundAnswerActionsSupported(roundGame)}
                  className="px-8 py-4 bg-yellow-500 hover:bg-yellow-600 text-white rounded-2xl font-bold text-lg transition-colors flex items-center gap-2 disabled:opacity-50"
                >
                  Confirm Answer <Zap className="w-5 h-5" />
                </button>
              </div>
            )}
            <div className="mt-4 flex justify-center"><QuestionSkipControl game={roundGame!} responseFormat="multiple-choice" pending={saving} disabled={countdown !== null || timeLeft === 0 || roundGame?.status !== 'active'} onSkip={() => void checkAnswer('skip')} /></div>
          </div>}
      </div>
    );
  }

  return (
    <div className="min-h-screen max-w-3xl mx-auto px-4 py-12 flex flex-col justify-center">
      <a href="/" className="text-zinc-400 hover:text-white flex items-center gap-2 mb-12 w-fit transition-colors">
        <Home className="w-5 h-5" /> Back to Dashboard
      </a>
      
      <div className="mb-10">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-yellow-500/10 border border-yellow-500/20 text-yellow-400 text-sm font-medium mb-4">
          <Zap className="w-4 h-4" />
          <span>Rapid</span>
        </div>
        <h1 className="text-4xl sm:text-5xl font-bold tracking-tight">Rapid</h1>
        <p className="text-zinc-400 mt-4 text-lg">Race against the clock. How many can you solve?</p>
      </div>
      
      <PendingRoundStart state={roundStart}/>
      {(generationError||roundStart.error) && <p role="alert" className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-red-300">{generationError||roundStart.error}</p>}
      <div className="bg-zinc-900/50 border border-zinc-800/50 rounded-3xl p-6 sm:p-10 space-y-8 backdrop-blur-sm shadow-xl">
        <div className="space-y-6">
          <div>
            <label className="flex items-center gap-2 text-sm font-bold text-zinc-300 mb-3 uppercase tracking-wider group relative w-fit">
              Category
              <Info className="w-4 h-4 text-zinc-500 cursor-help" />
              <div className="absolute left-0 bottom-full mb-2 hidden group-hover:block w-64 p-2 bg-zinc-800 text-xs text-zinc-300 rounded shadow-xl z-10 border border-zinc-700 normal-case font-normal">
                Select the mathematical topic for the questions.
              </div>
            </label>
            <div className="relative">
              <select aria-label="Category"
                value={category} 
                onChange={e => setCategory(e.target.value)}
                className="w-full appearance-none bg-zinc-950 border border-zinc-800 rounded-2xl p-4 text-white focus:outline-none focus:border-yellow-500 focus:ring-1 focus:ring-yellow-500 transition-all"
              >
                {ROUND_TOPIC_OPTIONS.map(({value,label}) => <option key={value} value={value}>{label}</option>)}
              </select>
              <div className="absolute inset-y-0 right-0 flex items-center pr-4 pointer-events-none text-zinc-500">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
              </div>
            </div>
          </div>

          <div>
            <label className="flex items-center gap-2 text-sm font-bold text-zinc-300 mb-3 uppercase tracking-wider group relative w-fit">
              Difficulty
              <Info className="w-4 h-4 text-zinc-500 cursor-help" />
              <div className="absolute left-0 bottom-full mb-2 hidden group-hover:block w-64 p-2 bg-zinc-800 text-xs text-zinc-300 rounded shadow-xl z-10 border border-zinc-700 normal-case font-normal">
                Higher difficulties yield more XP per correct answer.
              </div>
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {['easy', 'medium', 'hard', 'olympiad'].map(diff => (
                <button
                  key={diff}
                  onClick={() => setDifficulty(diff)}
                  className={`py-3 px-4 rounded-xl border text-sm font-bold capitalize transition-all ${
                    difficulty === diff 
                      ? 'bg-yellow-500/20 border-yellow-500 text-yellow-400' 
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:bg-zinc-900'
                  }`}
                >
                  {diff}
                </button>
              ))}
            </div>
          </div>

          <RoundQuestionConfig value={questionMix} onChange={setQuestionMix} />

          <div>
            <label className="flex items-center gap-2 text-sm font-bold text-zinc-300 mb-3 uppercase tracking-wider group relative w-fit">
              Time Limit
              <Info className="w-4 h-4 text-zinc-500 cursor-help" />
              <div className="absolute left-0 bottom-full mb-2 hidden group-hover:block w-64 p-2 bg-zinc-800 text-xs text-zinc-300 rounded shadow-xl z-10 border border-zinc-700 normal-case font-normal">
                The duration of the rapid fire session.
              </div>
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[30, 60, 120, 300].map(time => (
                <button
                  key={time}
                  onClick={() => setTimeLimit(time)}
                  className={`py-3 px-4 rounded-xl border text-sm font-bold transition-all ${
                    timeLimit === time 
                      ? 'bg-yellow-500/20 border-yellow-500 text-yellow-400' 
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:bg-zinc-900'
                  }`}
                >
                  {time}s
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="flex items-center gap-2 text-sm font-bold text-zinc-300 mb-3 uppercase tracking-wider group relative w-fit">
              Display Color
              <svg className="w-4 h-4 text-zinc-500 cursor-help" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              <div className="absolute left-0 bottom-full mb-2 hidden group-hover:block w-64 p-2 bg-zinc-800 text-xs text-zinc-300 rounded shadow-xl z-10 border border-zinc-700 normal-case font-normal">
                Choose your display color for the game.
              </div>
            </label>
            <div className="flex flex-wrap gap-3">
              {colors.map(color => (
                <button
                  key={color}
                  aria-label={`Choose ${color} color`} aria-pressed={playerColor === color}
                  onClick={() => handleColorSelect(color)}
                  className={`w-10 h-10 rounded-full transition-transform ${playerColor === color ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-zinc-900' : 'hover:scale-105'}`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-zinc-800/50">
          <button 
            onClick={startGame}
              disabled={!!roundStart.pending||roundStart.loading||count<1||count>20}
            className="disabled:opacity-40 disabled:cursor-not-allowed w-full py-4 bg-yellow-600 hover:bg-yellow-500 text-white rounded-2xl font-bold text-lg transition-all hover:scale-[1.02] hover:shadow-lg hover:shadow-yellow-500/20 flex items-center justify-center gap-2 group"
          >
            <Zap className="w-5 h-5 fill-current" /> 
            <span>Start Rapid</span>
            <ArrowRight className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
