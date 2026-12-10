import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { GameResultStatus } from '../../components/GameResultStatus';

type Call = {round: string; uid: string; resolve: (receipt: object) => void; reject: (error: Error) => void};
const pending: Call[] = [];
let user: {uid: string} | null = null;
Object.assign(window, {
  useFixtureAuth: () => ({user}),
  claimFixtureResult: (round: string, player: string) => new Promise((resolve, reject) => {
    pending.push({round, uid: player, resolve, reject});
  }),
});
const output = document.getElementById('round')!;
const root = createRoot(output);
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function show(round: string, account: string | null) {
  if (user?.uid !== account) user = account ? {uid: account} : null;
  flushSync(() => root.render(<GameResultStatus gameId={round} />));
}
function request(round: string, player: string) {
  const index = pending.findIndex(call => call.round === round && call.uid === player);
  if (index === -1) throw Error('Missing claim for ' + round + ' and ' + player);
  return pending.splice(index, 1)[0];
}
function check(condition: boolean, message: string) {
  if (!condition) throw Error(message + ' (screen: ' + output.textContent + ')');
}
const receipt = (rating: number) => ({rated: true, counted: true, ratingChange: 4, newRating: rating});

async function verify() {
  show('first', 'owner');
  const first = request('first', 'owner');
  show('second', 'owner');
  const second = request('second', 'owner');
  second.resolve(receipt(204));
  await tick();
  await tick();
  check(output.textContent!.includes('204 total'), 'Current receipt missing');
  first.resolve(receipt(104));
  await tick();
  await tick();
  check(output.textContent!.includes('204 total') && !output.textContent!.includes('104 total'), 'Earlier round replaced the current receipt');

  show('third', 'owner');
  const oldPlayer = request('third', 'owner');
  show('third', 'next');
  const newPlayer = request('third', 'next');
  oldPlayer.reject(Error('Previous player'));
  await tick();
  await tick();
  check(!output.querySelector('[role=alert]'), 'Previous player error reached the current player');

  newPlayer.reject(Error('Current player'));
  await tick();
  await tick();
  check(!!output.querySelector('[role=alert]'), 'Current error missing');
  show('third', null);
  check(!output.querySelector('[role=alert]') && !output.textContent!.includes('Saving'), 'Signed-out screen retained the claim');
  check(pending.length === 0, 'An unexpected claim was sent');
}
verify().then(
  () => fetch('/pass', {method: 'POST'}),
  error => fetch('/fail', {method: 'POST', body: String(error.message).slice(0, 900)}),
);
