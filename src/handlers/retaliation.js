// The Berserker's Retaliation (SRD 5.2.1 page 30): "When you take damage from a creature that is
// within 5 feet of you, you can take a Reaction to make one melee attack against that creature,
// using a weapon or an Unarmed Strike."
//
// It is asked as a moment, `hurt { who, by }`, after the action that did the damage. Both have to be
// up and still within 5 feet of each other then.

import { engineCheck, isDown, memberOf, viewOf } from '../rules/fight.js';
import { holdsWeapon } from '../rules/hands.js';
import { addAfter, addReaction, addTask, ask, wouldAsk } from '../rules/moments.js';
import { feetBetween, spaceOf } from '../rules/movement.js';
import { canReact, isCharmedBy } from '../rules/senses.js';

function answers(state, who, { by }) {
  const [me, them] = [memberOf(state, who), memberOf(state, by)];
  if (me.character === null || !them?.position || !me.position || isDown(state, me) || isDown(state, them)) return [];
  if (isCharmedBy(state, who, by) || !canReact(state, who) || !viewOf(state, who).rules.includes('retaliation')) return [];
  if (feetBetween(state, spaceOf(state, who), spaceOf(state, by)) > 5) return [];
  const names = viewOf(state, who).attacks
    .filter(({ name, kind }) => kind === 'melee' && holdsWeapon(state, who, { attack: name, opportunity: true }))
    .map(({ name }) => name);
  return [...new Set(names)]
    .map((attack) => ({ id: attack, label: `Retaliation: ${attack} at ${them.name}`, action: { type: 'attack', id: who, attack, target: by, reaction: true } }))
    .filter(({ action }) => !engineCheck(state, action).length);
}

addReaction({
  id: 'retaliation',
  moment: 'hurt',
  choices: (state, who, moment) => (who !== moment.who ? [] : answers(state, who, moment).map(({ id, label }) => ({ id, label, target: moment.by }))),
  take: (work, who, moment, choice) => work.act(answers(work.state, who, moment).find(({ id }) => id === choice).action),
});

addTask('struck-back', () => {});

addAfter((work, { events }) => {
  const { state } = work;
  const pairs = new Map();
  let dealer = null;
  for (const event of events) {
    if (event.type === 'damage') dealer = event.who ?? null;
    // Damage that Temporary Hit Points take is taken all the same (page 18, D37).
    const isHurt = event.type === 'hp' && (event.from > event.to || event.temporary > 0);
    if (!isHurt || dealer === null || dealer === event.who) continue;
    if (memberOf(state, dealer) && memberOf(state, dealer).side !== memberOf(state, event.who)?.side) pairs.set(`${event.who} ${dealer}`, { who: event.who, by: dealer });
  }
  for (const pair of pairs.values()) {
    const moment = { kind: 'hurt', ...pair };
    if (wouldAsk(state, moment)) ask(work, moment, { kind: 'struck-back' });
  }
});
