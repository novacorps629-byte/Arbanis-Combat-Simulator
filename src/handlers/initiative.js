// What a character does "when you roll Initiative" (SRD 5.2.1): the Barbarian's Persistent Rage (page
// 29) and the Monk's Uncanny Metabolism (page 50) are choices, asked as the moment `initiative`.
// Perfect Focus (page 52) comes by itself for whoever didn't choose the latter, and so does the use
// of the Boon of Fate (page 88). Nothing is asked of someone who has nothing to regain.

import * as engine from '../../engine/dist/index.js';
import { around, engineCheck, memberOf } from '../rules/fight.js';
import { addReaction, addTask, ask, wouldAsk } from '../rules/moments.js';

/** What a character could regain now: those that spend a use, or those that don't. */
function regains(state, who, { chosen }) {
  const { character } = memberOf(state, who);
  if (character === null) return [];
  const { build, state: now } = state.characters[character];
  return engine.computePlaySheet(build, now, around(state).catalog).actions
    .filter(({ economy, uses }) => economy === 'initiative' && (uses !== null) === chosen)
    .map(({ key, name, restores }) => {
      // A spell slot of some level or higher for it, the lowest there is (Drawn from the Day, Witch 2.0).
      const slots = restores?.for_slot ? engine.computePlaySheet(build, now, around(state).catalog).play.spell_slots : [];
      const level = Math.min(...slots.filter((x) => x.level >= (restores.slot_from ?? 1) && x.max > x.spent).map((x) => x.level));
      return { id: key, label: name, action: { type: 'feature', id: who, feature: key, ...(Number.isFinite(level) ? { level } : {}) } };
    })
    .filter(({ action }) => !engineCheck(state, action).length);
}

addReaction({
  id: 'at-initiative',
  moment: 'initiative',
  choices: (state, who) => regains(state, who, { chosen: true }).map(({ id, label }) => ({ id, label, cost: 'free' })),
  take: (work, who, moment, choice) => work.act(regains(work.state, who, { chosen: true }).find(({ id }) => id === choice).action),
});

addTask('initiative-goes-on', (work) => {
  for (const { id } of work.state.encounter.combatants) {
    for (const { action } of regains(work.state, id, { chosen: false })) work.act(action);
  }
});

/** Asks everyone, right after Initiative is rolled. Returns whether there was anything to do. */
export function atInitiative(work) {
  const { state } = work;
  const moment = { kind: 'initiative' };
  const any = wouldAsk(state, moment) || state.encounter.combatants.some(({ id }) => regains(state, id, { chosen: false }).length);
  if (any) ask(work, moment, { kind: 'initiative-goes-on' });
  return any;
}
