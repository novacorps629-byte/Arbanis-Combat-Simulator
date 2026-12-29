// The Champion's Remarkable Athlete (SRD 5.2.1 page 49): "immediately after you score a Critical
// Hit, you can move up to half your Speed without provoking Opportunity Attacks."
//
// It is asked as a moment, `critical_hit { who, from }`, with every place it can go as a choice.
// It costs nothing, and comes on someone else's turn too, after a critical Opportunity Attack.

import * as engine from '../../engine/dist/index.js';
import { context, memberOf } from '../rules/fight.js';
import { moveOptions } from '../rules/movement.js';
import { addReaction, addTask, ask, wouldAsk } from '../rules/moments.js';

function places(state, { who, from }) {
  const me = memberOf(state, who);
  // Someone called who died of its own hit is gone, and someone banished is nowhere on the map.
  if (!me?.position) return [];
  // Once it has moved, there is nothing more to choose.
  if (me.position.x !== from.x || me.position.y !== from.y) return [];
  const view = engine.encounterCombatant(state.encounter, who, context(state));
  if (view.conditions.includes('incapacitated')) return [];
  const { budgets } = engine.moverOf(state.encounter, context(state), me, { extra: 0 });
  const half = Math.floor(budgets.walk / 2);
  // The way to a place that goes through a harmful area isn't offered when a safe one is.
  return half < 5 ? [] : moveOptions(state, me, half).filter(({ id }) => !id.endsWith(':short'));
}

addReaction({
  id: 'critical-move',
  moment: 'critical_hit',
  choices: (state, who, moment) =>
    who !== moment.who ? [] : places(state, moment).map(({ to, feet, label, crosses }) => ({ id: to, label, to, feet, cost: 'free', ...(crosses ? { crosses } : {}) })),
  take(work, who, moment, choice) {
    work.act(places(work.state, moment).find(({ to }) => to === choice).action);
  },
});

addTask('moved-after-critical', () => {});

/** Asks, after an attack that was a Critical Hit, whether its attacker moves. */
export function afterCritical(work, events) {
  const { state } = work;
  for (const { who } of events.filter(({ type, critical }) => type === 'attack' && critical)) {
    const me = memberOf(state, who);
    if (!me?.position || !engine.encounterCombatant(state.encounter, who, context(state)).rules?.includes('critical_move')) continue;
    const moment = { kind: 'critical_hit', who, from: { ...me.position } };
    if (wouldAsk(state, moment)) ask(work, moment, { kind: 'moved-after-critical' });
  }
}
