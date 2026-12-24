// What a Monk does at a moment of its own (SRD 5.2.1):
//
//   deflected  { who }   Deflect Attacks (page 51): "If you reduce the damage to 0, you can expend 1
//                        Focus Point to redirect some of the attack's force", at a creature it can
//                        see within 5 feet after a melee attack, or 60 feet and not behind Total Cover
//                        after a ranged one. The engine keeps that chance until the next action
//   turn_ends  { who }   Self-Restoration (page 51): "you can remove one of the following conditions
//                        from yourself at the end of each of your turns: Charmed, Frightened, or
//                        Poisoned."

import * as engine from '../../engine/dist/index.js';
import { around, context, engineCheck, isDead, memberOf, viewOf } from '../rules/fight.js';
import { addAfter, addReaction, addTask, ask, noteOnMoment, wouldAsk } from '../rules/moments.js';
import { spaceOf } from '../rules/movement.js';
import { isCharmedBy } from '../rules/senses.js';

const sheetOf = (state, { character }) => {
  const { build, state: now } = state.characters[character];
  return engine.computePlaySheet(build, now, around(state).catalog);
};

function redirects(state, who) {
  const me = memberOf(state, who);
  if (!me?.deflected || me.character === null) return [];
  const feature = sheetOf(state, me).actions.find((action) => action.after_damage_reduced);
  if (!feature) return [];
  const { grid } = around(state);
  const hidden = (x) => x.hidden !== null || !engine.canSee(state.encounter, context(state), me, x);
  const covered = (x) => !me.deflected.melee && grid.cover(spaceOf(state, who), spaceOf(state, x.id), [], { walls: [], screens: [] }).degree === 'total';
  return state.encounter.combatants
    .filter((x) => x.side !== me.side && x.position && !isDead(state, x) && !hidden(x) && !covered(x) && !isCharmedBy(state, who, x.id))
    .map((x) => ({ id: x.id, label: `${feature.name} at ${x.name}`, action: { type: 'feature', id: who, feature: feature.key, target: x.id } }))
    .filter(({ action }) => !engineCheck(state, action).length);
}

addReaction({
  id: 'redirect',
  moment: 'deflected',
  choices: (state, who, moment) => (who !== moment.who ? [] : redirects(state, who).map(({ id, label }) => ({ id, label, target: id, cost: 'free' }))),
  take: (work, who, moment, choice) => work.act(redirects(work.state, who).find(({ id }) => id === choice).action),
});

addTask('redirected', () => {});

addAfter((work) => {
  const { state } = work;
  for (const { id: who, deflected } of state.encounter.combatants) {
    const moment = { kind: 'deflected', who };
    if (deflected && wouldAsk(state, moment)) ask(work, moment, { kind: 'redirected' });
  }
});

const ENDED = ['charmed', 'frightened', 'poisoned'];

addReaction({
  id: 'self-restoration',
  moment: 'turn_ends',
  choices(state, who, moment) {
    if (who !== moment.who || moment.restored) return [];
    const { rules, conditions } = viewOf(state, who);
    if (!rules?.includes('self_restoration')) return [];
    const nameOf = (id) => around(state).catalog.conditions[id].name;
    return ENDED.filter((id) => conditions.includes(id)).map((id) => ({ id, label: `Self-Restoration: no longer ${nameOf(id)}`, cost: 'free' }));
  },
  take(work, who, moment, condition) {
    noteOnMoment(work, { restored: true });
    work.act({ type: 'effects', id: who, actions: [{ type: 'remove_condition', condition }] });
  },
});
