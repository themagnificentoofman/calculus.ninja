import type {GameSession} from '../game-progress.ts';
import {gamePlayers, nextUnanswered, roundAnswerActionsSupported} from '../game-progress.ts';
import {calculateRatings, finite} from '../progression.ts';
import {applyRatingChange, clampProfileRatings, ratingBalance} from '../rating-floor.ts';
import type {Data} from './firestore-admin.ts';
import {finishTestWithFreeResponse} from './test-round-results.ts';

/** One settlement path for either answer format and timeout recovery. The
 * caller reads every profile before writing and saves the returned changes
 * in the same transaction as the answer, replay events and game receipt. */
export function finishGameIfReady(game:GameSession, profiles:Record<string,Data>, at:number, acceptedAnswer=false, previousDeadline?:number):string[] {
  // A later answer version may change participation or settlement. Preserve
  // its saved state until a compatible reader can apply those rules.
  if(!roundAnswerActionsSupported(game))return [];
  const target=game.mode==='multiplayer'&&game.settings?.winCondition==='first_to_n'&&Object.values(game.scores).some(score=>score>=game.settings!.targetScore);
  const timedOut=!!game.deadline&&at>=game.deadline;
  if(game.status!=='active'||!(target||timedOut||game.players.every(uid=>nextUnanswered(game,uid)===game.questions!.length)))return [];
  if(game.mode==='test'&&['free-response','mixed'].includes(game.responseFormat||'')){
    const uid=game.players[0];
    finishTestWithFreeResponse(game,uid,profiles[uid],at);
    return [uid];
  }
  game.logicalEndAt=timedOut?(acceptedAnswer&&previousDeadline!>at?at:game.deadline):at;
  game.endReason=timedOut?'timeout':target?'target_reached':'all_answered';
  game.status='finished';game.finishedAt=at;game.pendingClaims=[];
  const players=gamePlayers(game),counted=players.some(player=>player.attempted>0);
  const ranked=['pvp','multiplayer'].includes(game.mode)&&players.length>1;
  const ratings=ranked?calculateRatings(players,game.questions!):{};
  const changed=new Set<string>();
  for(const uid of game.players){
    const result=ratings[uid]||{ratingChange:0,topicChanges:{},rated:false,rank:1,outcome:'completed'};
    const profile=clampProfileRatings(profiles[uid]);profiles[uid]=profile;
    const balance=applyRatingChange(profile.rating,result.ratingChange);
    const topicChanges=Object.fromEntries(Object.entries(result.topicChanges).map(([topic,delta])=>[topic,applyRatingChange(profile.topicRatings?.[topic],delta).ratingChange]));
    game.receipts||={};game.receipts[uid]={...result,...balance,topicChanges,counted,
      ...(game.freeResponseModeVersion===1?{statisticsKind:game.responseFormat==='mixed'?'mixed' as const:'free-response' as const}:{})};
    if(game.freeResponseModeVersion===1){
      profile.freeResponseStats={...profile.freeResponseStats,rounds:finite(profile.freeResponseStats?.rounds)+1};
      changed.add(uid);
    }
    if(!counted)continue;
    const topicRatings={...profile.topicRatings},topicRatedGames={...profile.topicRatedGames};
    for(const [topic,delta] of Object.entries(topicChanges)){topicRatings[topic]=ratingBalance(topicRatings[topic])+delta;topicRatedGames[topic]=finite(topicRatedGames[topic])+1;}
    Object.assign(profile,{gamesPlayed:finite(profile.gamesPlayed)+1,rating:balance.newRating,topicRatings,topicRatedGames,
      wins:finite(profile.wins)+Number(ranked&&result.outcome==='win'),losses:finite(profile.losses)+Number(ranked&&result.outcome==='loss'),draws:finite(profile.draws)+Number(ranked&&result.outcome==='draw'),
      ratedGames:finite(profile.ratedGames,finite(profile.wins)+finite(profile.losses)+finite(profile.draws))+Number(result.rated)});
    changed.add(uid);
  }
  return [...changed];
}
