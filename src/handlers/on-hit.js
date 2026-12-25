// What a Warlock can add "once per turn when you hit", on a turn that isn't theirs: Eldritch Smite
// (SRD 5.2.1 page 72), Lifedrinker (page 73) and Hurl Through Hell (page 76), after an Opportunity
// Attack or a readied attack. On their own turn these are ordinary options.

import * as engine from '../../engine/dist/index.js';
import { featureEffect } from '../rules/effects.js';
import { around, engineCheck, isDown, memberOf } from '../rules/fight.js';
import { addAfter, addReaction, addTask, ask, wouldAsk } from '../rules/moments.js';

function answers(state, who, { target }) {
  const [me, them] = [memberOf(state, who), memberOf(state, target)];
  if (!me || me.character === null || !them?.position || isDown(state, me) || isDown(state, them)) return [];
  const { build, state: now } = state.characters[me.character];
  return engine.computePlaySheet(build, now, around(state).catalog).actions
    .filter((f) => f.eldritch_smite || f.lifedrinker || f.hurls_through_hell)
    .map((f) => {
      const action = { type: 'feature', id: who, feature: f.key, target };
      return { id: f.key, label: `${f.name} on ${them.name}`, action, does: featureEffect(state, me, action) };
    })
    .filter(({ action }) => !engineCheck(state, action).length);
}

addReaction({
  id: 'on-hit',
  moment: 'hit_off_turn',
  choices: (state, who, moment) => (who !== moment.who ? [] : answers(state, who, moment).map(({ id, label, does }) => ({ id, label, target: moment.target, cost: 'free', does }))),
  take(work, who, moment, choice) {
    work.act(answers(work.state, who, moment).find(({ id }) => id === choice).action);
  },
});

addTask('added-to-hit', () => {});

addAfter((work, { events }) => {
  const { state } = work;
  const turn = engine.currentCombatant(state.encounter)?.id;
  const hits = new Map(events.filter(({ type, who, hit }) => type === 'attack' && hit && who !== turn).map(({ who, target }) => [`${who} ${target}`, { who, target }]));
  for (const hit of hits.values()) {
    const moment = { kind: 'hit_off_turn', ...hit };
    if (wouldAsk(state, moment)) ask(work, moment, { kind: 'added-to-hit' });
  }
});
