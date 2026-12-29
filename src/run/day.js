// A day: several fights, with a Short Rest between them. Hit Points, spell slots, Hit Dice, items
// and everything else that was spent carry over, and a Short Rest gives back what it should.

import { afterFight, shortRest } from '../rules/rest.js';
import { ourSide, playFight } from './fight.js';
import { idsIn } from './members.js';

/**
 * Plays a plan once: a fight, or a whole day.
 * @param {object} plan from preparePlan
 * @param {'fast'|'full'} tactics
 * @param {(state: object, part: number) => void} [watch] sees the state before each choice
 * @returns {object[][]} the events of each part that was played, in order
 */
export function playPlan(plan, content, seed, tactics, watch = () => {}) {
  if (plan.kind === 'fight') return [playFight(plan.parts[0].setup, content, seed, plan.settings, {}, tactics, (state) => watch(state, 1), plan.opening).events];
  return playDay(plan, content, seed, tactics, watch);
}

/** Plays a day until its last fight, or until the party doesn't win one. */
function playDay(plan, content, seed, tactics, watch) {
  const parts = [];
  let party = {};
  for (const [i, { setup, rest }] of plan.parts.entries()) {
    const partSeed = `${seed}-${i + 1}`;
    if (rest) {
      const rested = shortRest(party, content.catalog, partSeed, { healers: plan.healers });
      party = rested.party;
      parts.push(rested.events);
      continue;
    }
    const side = ourSide(setup);
    // The dead stay behind.
    const fallen = Object.keys(party).filter((id) => party[id].state.dead);
    const ids = idsIn(setup);
    const sides = setup.sides.map((s) => ({
      ...s,
      members: s.members.map((m) => ({ ...m, id: ids.get(m), ...(party[ids.get(m)]?.kept ? { kept: party[ids.get(m)].kept } : {}) })).filter(({ id }) => s.name !== side || !fallen.includes(id)),
    }));
    const carried = Object.assign({}, ...Object.entries(party).map(([id, { state, familiars }]) => ({ [id]: state, ...familiars })));
    const { state, events } = playFight({ ...setup, sides }, content, partSeed, plan.settings, carried, tactics, (now) => watch(now, i + 1));
    parts.push(events);
    if (state.over.winner !== side) break;
    party = afterFight(state, side);
  }
  return parts;
}
