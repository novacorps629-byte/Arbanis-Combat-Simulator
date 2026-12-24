// The end of a turn, and the moments around it when someone may react:
//
//   turn_ends     { who, round }   the creature is about to end its turn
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

/** Ends the turn, once everyone who wants to has reacted. */
export function endTurn(work) {
  const { encounter } = work.state;
  const { round } = encounter;
  const who = currentCombatant(encounter).id;
  ask(work, { kind: 'turn_ends', who, round }, { kind: 'after-turn', round });
}

addTask('after-turn', (work, { round }) => {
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
 * once everyone has reacted to the start of the turn.
 * @param {(work, who: string) => void} step
 */
export const addTurnStep = (step) => steps.push(step);

addTask('turn-goes-on', (work) => {
  const who = currentCombatant(work.state.encounter).id;
  for (const step of steps) step(work, who);
});
