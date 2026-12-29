// The end of a turn, and the moments around it when someone may react:
//
//   turn_ends     { who, round }   the creature is about to end its turn
//   turn_over     { who, round }   it has ended, and nobody else's has begun: for Legendary Actions
//   round_ends    { round }        that was the last turn of the round
//   round_starts  { round }
//   turn_starts   { who, round }   after what the engine does at the start of a turn, such as a
//                                  Death Saving Throw
//
// The other moments have their own places. A creature falling to 0 Hit Points is `dropped`, in
// fight.js. Attacks, saves and checks stop in the middle of the engine's work, before the roll and
// after it, and come back as its `pending` choices.

import { currentCombatant } from '../../engine/dist/index.js';
import { isDead } from './fight.js';
import { addTask, ask, doNext } from './moments.js';
import { isAwaited } from '../handlers/legendary.js';

/** Ends the turn, once everyone who wants to has reacted. */
export function endTurn(work) {
  const { encounter } = work.state;
  const { round } = encounter;
  const who = currentCombatant(encounter).id;
  // Whatever else was going to take over this turn comes too late.
  work.state.asking = work.state.asking.filter(({ then }) => then.kind !== 'turn-step');
  ask(work, { kind: 'turn_ends', who, round }, { kind: 'after-turn', round });
}

addTask('after-turn', (work, { round }) => {
  const { encounter } = work.state;
  const { id, time_stop: stopped } = currentCombatant(encounter);
  // Time stands still for everyone else between the turns of a Time Stop.
  if (stopped?.left > 0 || !isAwaited(work.state, id)) return void doNext(work, { kind: 'turn-closed', round });
  doNext(work, { kind: 'turn-over', who: id, round });
  work.act({ type: 'next_turn', phase: 'end' });
});

addTask('turn-over', (work, { who, round }) => ask(work, { kind: 'turn_over', who, round }, { kind: 'turn-closed', round }));

addTask('turn-closed', (work, { round }) => {
  const { state } = work;
  const { order, turn } = state.encounter;
  const left = order.slice(turn + 1).some((id) => !isDead(state, state.encounter.combatants.find((c) => c.id === id)));
  if (left) doNext(work, { kind: 'next-turn', round });
  else ask(work, { kind: 'round_ends', round }, { kind: 'next-turn', round });
});

addTask('next-turn', (work, { round }) => {
  // The engine can stop for a choice in the middle, such as Legendary Resistance on a save.
  doNext(work, { kind: 'turn-began', round });
  work.act({ type: 'next_turn' });
});

addTask('turn-began', (work, { round: before }) => {
  const { round } = work.state.encounter;
  if (round === before) doNext(work, { kind: 'turn-opened' });
  else ask(work, { kind: 'round_starts', round }, { kind: 'turn-opened' });
});

addTask('turn-opened', (work) => {
  const { encounter } = work.state;
  ask(work, { kind: 'turn_starts', who: currentCombatant(encounter).id, round: encounter.round }, { kind: 'turn-goes-on' });
});

const steps = [];

/**
 * Adds something that happens as a creature starts to act, such as following a Command. It comes
 * once everyone has reacted to the start of the turn. The next step waits until all of this one is
 * done, with every choice and Reaction on the way, and doesn't come at all if this one ends the turn.
 * @param {(work, who: string) => void} step
 */
export const addTurnStep = (step) => steps.push(step);

addTask('turn-goes-on', (work) => {
  doNext(work, { kind: 'turn-step', who: currentCombatant(work.state.encounter).id, step: 0 });
});

addTask('turn-step', (work, { who, step }) => {
  // A summoned creature that drops on the way is gone at once.
  if (step >= steps.length || currentCombatant(work.state.encounter)?.id !== who) return;
  doNext(work, { kind: 'turn-step', who, step: step + 1 });
  steps[step](work, who);
});
