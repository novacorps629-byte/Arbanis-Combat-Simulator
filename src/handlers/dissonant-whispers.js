// Dissonant Whispers (SRD 5.2.1 page 124): on a failed save the target "must immediately use its
// Reaction, if available, to move as far away from you as it can, using the safest route". The engine
// spends the Reaction and leaves a "bolting" mark. This makes the move. It is made with a Reaction, so
// it can provoke Opportunity Attacks (page 15).

import { memberOf } from '../rules/fight.js';
import { feetBetween, moveOptions, spaceOf, startMove } from '../rules/movement.js';
import { addAfter } from '../rules/moments.js';

/** The way to the place furthest from `by`. Of those as far, the one that provokes and crosses the least. */
function farthest(state, who, by) {
  const feet = (at) => feetBetween(state, spaceOf(state, who, at), spaceOf(state, by));
  const now = feet(memberOf(state, who).position);
  const dangers = ({ provokes = [], crosses = [] }) => provokes.length + crosses.length;
  return moveOptions(state, memberOf(state, who), null, { apart: true })
    .map((option) => ({ option, away: feet(option.action.path.at(-1)) }))
    .filter(({ away }) => away > now)
    .sort((a, b) => b.away - a.away || dangers(a.option) - dangers(b.option) || a.option.feet - b.option.feet)[0]?.option;
}

addAfter((work) => {
  const { state } = work;
  const bolting = state.encounter.marks.filter(({ kind }) => kind === 'bolting');
  if (!bolting.length || state.encounter.pending) return;
  state.encounter = { ...state.encounter, marks: state.encounter.marks.filter(({ kind }) => kind !== 'bolting') };
  for (const { on: who, by, label } of bolting) {
    if (!memberOf(state, who)?.position || !memberOf(state, by)?.position) continue;
    const way = farthest(state, who, by);
    work.events.push({ type: 'action', who, does: way ? 'runs away with its Reaction' : 'has nowhere to run', cause: label, by });
    if (way) startMove(work, way.action, 0);
  }
});
