// Cleave on someone else's turn (SRD 5.2.1 page 90): "If you hit a creature with a melee attack roll
// using this weapon, you can make a melee attack roll with the weapon against a second creature within
// 5 feet of the first that is also within your reach. … You can make this extra attack only once per
// turn." It doesn't ask for one's own turn, so it also comes with the hit of an Opportunity Attack or
// of a readied attack.
//
// It is asked as a moment, `cleaves { who }`, right after that attack. On its own turn a creature has
// it in the list of what it can do.

import { currentCombatant } from '../../engine/dist/index.js';
import { engineCheck, isDown, memberOf } from '../rules/fight.js';
import { addAfter, addReaction, addTask, ask, wouldAsk } from '../rules/moments.js';

function seconds(state, who) {
  const me = memberOf(state, who);
  if (!me?.cleave || me.cleave_used || isDown(state, me)) return [];
  const { attack, target: first } = me.cleave;
  return state.encounter.combatants
    .filter((x) => x.side !== me.side && x.id !== first && x.position && !isDown(state, x))
    .map((x) => ({ id: `${x.id}:${attack}`, target: x.id, label: `Cleave: ${attack} at ${x.name}`, action: { type: 'attack', id: who, attack, target: x.id, cleave: true } }))
    .filter(({ action }) => !engineCheck(state, action).length);
}

addReaction({
  id: 'cleave',
  moment: 'cleaves',
  choices: (state, who, moment) => (who !== moment.who ? [] : seconds(state, who).map(({ id, target, label }) => ({ id, target, label, cost: 'free' }))),
  take: (work, who, moment, choice) => work.act(seconds(work.state, who).find(({ id }) => id === choice).action),
});

addTask('cleaved', () => {});

addAfter((work) => {
  const { encounter } = work.state;
  for (const { id, cleave } of encounter.combatants) {
    if (!cleave || id === currentCombatant(encounter)?.id) continue;
    const moment = { kind: 'cleaves', who: id };
    if (wouldAsk(work.state, moment)) ask(work, moment, { kind: 'cleaved' });
  }
});
