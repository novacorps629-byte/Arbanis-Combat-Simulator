// The Hunter's Superior Hunter's Prey (SRD 5.2.1 page 61): "Once per turn when you deal damage to a
// creature marked by your Hunter's Mark, you can also deal that spell's extra damage to a different
// creature that you can see within 30 feet of the first creature."
//
// It is asked as a moment, `prey { who, from }`, right after the attack that did the damage.

import { engineCheck, isDead, memberOf } from '../rules/fight.js';
import { addAfter, addReaction, addTask, ask, wouldAsk } from '../rules/moments.js';

const FEATURE = 'ranger:superior-hunters-prey';

function others(state, who, { from }) {
  const me = memberOf(state, who);
  if (me?.prey !== from || me.riders_used.includes(FEATURE)) return [];
  return state.encounter.combatants
    .filter((x) => x.side !== me.side && x.id !== from && x.position && x.hidden === null && !isDead(state, x))
    .map((x) => ({ id: x.id, label: `Superior Hunter's Prey: ${x.name}`, action: { type: 'feature', id: who, feature: FEATURE, target: x.id } }))
    .filter(({ action }) => !engineCheck(state, action).length);
}

addReaction({
  id: 'hunters-prey',
  moment: 'prey',
  choices: (state, who, moment) => (who !== moment.who ? [] : others(state, who, moment).map(({ id, label }) => ({ id, label, target: id, cost: 'free' }))),
  take: (work, who, moment, choice) => work.act(others(work.state, who, moment).find(({ id }) => id === choice).action),
});

addTask('preyed', () => {});

addAfter((work, { action }) => {
  const { state } = work;
  if (action.type !== 'attack') return;
  const { prey } = memberOf(state, action.id) ?? {};
  if (!prey) return;
  const moment = { kind: 'prey', who: action.id, from: prey };
  if (wouldAsk(state, moment)) ask(work, moment, { kind: 'preyed' });
});
