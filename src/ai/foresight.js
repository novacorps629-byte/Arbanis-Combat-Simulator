// Prescience, of the Warrior of the Weird Sisterhood: when a foretelling roll goes in the place of a
// d20 that is about to be rolled. What counts is how much the number changes what that roll was likely
// to do, and how much hangs on it. There are two of them a day, so they are kept for what matters.

import { distance } from '../core/grid.js';
import { failChance, hitChance, shareLost, wanted, worth, worthOn } from './score.js';

/** What a side takes an enemy's save DC to be, by how dangerous its creatures look. */
const DC_OF = [11, 12, 13, 15, 16, 18, 20];
/** The average damage of a hit by someone this dangerous, as react.js judges it. */
const hitBy = ({ power }) => power / 0.6 / (power >= 7 ? 2 : 1);

/** How likely the attack hits, whether this number does, and what a hit is worth to its side. */
function attackStake(scene, roller, aimed, d20) {
  const near = roller.space && aimed.space ? distance(scene.grid, roller.space, aimed.space) : 5;
  const strike = [...(roller.strikes ?? [])].sort((a, b) => Number(b.melee === near <= 5) - Number(a.melee === near <= 5) || b.damage - a.damage)[0];
  const bonus = strike?.bonus ?? roller.hit ?? 4;
  const usual = strike?.damage ?? hitBy(roller);
  const lost = (damage) => shareLost(damage, Math.max(1, aimed.left), aimed.max) * worth({ power: Math.max(aimed.power, aimed.friend ? 4 : 0) });
  const hits = d20 === 20 || (d20 > 1 && d20 + bonus >= aimed.ac);
  return { before: hitChance(bonus, aimed.ac) * lost(usual), after: hits ? lost(usual * (d20 === 20 ? 1.6 : 1)) : 0 };
}

/** What foreseeing this roll is worth, in the same measure as price(). Below 0 it does harm. */
export function foreseenWorth(scene, { moment, by, target, d20, dc, does }) {
  const { foes, friends, profile } = scene;
  const find = (id) => [...friends, ...foes].find((x) => x.id === id);
  const roller = find(by);
  if (!roller) return 0;
  const care = (x) => (x.friend ? 0.5 + 0.5 * profile.teamwork : 1);
  if (moment === 'attack_declared') {
    const aimed = find(target);
    if (!aimed || aimed.friend === roller.friend || aimed.down) return 0;
    const { before, after } = attackStake(scene, roller, aimed, d20);
    return roller.friend ? (after - before) * wanted(scene, aimed) : (before - after) * care(aimed);
  }
  if (moment === 'save_declared') {
    if (roller.friend && roller.down) {
      // A Death Saving Throw: a 20 has it up again, and a 1 counts twice.
      const saved = d20 === 20 ? 1 : d20 >= 10 ? 0.3 : d20 === 1 ? -0.6 : -0.3;
      return saved * worth({ power: Math.max(roller.power, 4) }) * care(roller);
    }
    const need = dc ?? DC_OF[Math.max(0, ...foes.map(({ looks }) => looks ?? 2))];
    const save = roller.save ?? (roller.friend ? 3 : 1);
    const fails = failChance(need, save);
    const change = Number(d20 + save < need) - fails;
    if (roller.friend) return -change * 0.35 * worth({ power: Math.max(roller.power, 4) }) * care(roller);
    // Its own side's spell: the difference between a failed save and one that is made.
    if (!does || does.roll !== 'save') return change * 0.35 * worth(roller);
    const failed = worthOn(scene, { ...does, dc: 60, wary: false }, roller);
    const made = worthOn(scene, { ...does, dc: -60, wary: false }, roller);
    const chance = does.wary ? fails ** 2 : fails;
    return (Number(d20 + save < need) - chance) * (failed - made);
  }
  if (moment === 'initiative_declared') {
    // Acting before the others is worth about a third of a turn's fighting, and acting last costs it.
    const early = (d20 - 10.5) / 9.5;
    return (roller.friend ? early * care(roller) : -early) * 0.12 * worth({ power: Math.max(roller.power, roller.friend ? 4 : 0) });
  }
  // An ability check, such as to get out of a grapple.
  return roller.friend && d20 >= 16 ? 0.08 * worth({ power: Math.max(roller.power, 4) }) : 0;
}

/**
 * Whether to use it. A middling number is worth less to keep than a very high or a very low one.
 * @param {{ spending: number }} profile
 */
export const foresees = (scene, asked) => {
  const rare = Math.abs(asked.d20 - 10.5) / 9.5;
  const cost = (1.2 + 2.5 * (1.1 - scene.profile.spending)) * (0.5 + 1.2 * rare);
  return foreseenWorth(scene, asked) > cost;
};
