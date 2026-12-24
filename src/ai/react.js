// Choices outside a creature's own turn: Reactions, and what to do after a roll.

import { goalOf, likedRange, placesOf, placeWorth, usesOf, wayHarm } from './options.js';
import { dangerAt, failChance, price, shareLost, wanted, worth, worthOn } from './score.js';

/** @param {object[]} options from legalOptions: ways to say yes, and one to say no */
export function answerFor(scene, options) {
  const no = options.find(({ id }) => id === 'decline') ?? options.at(-1);
  const ways = options.filter((option) => option !== no);
  if (!ways.length) return no;
  const { asked } = scene.view;
  if (ways.every(({ to }) => to)) return stepAside(scene, ways) ?? no;
  const chosen = asked ? afterRoll(scene, asked, ways) : strikeBack(scene, ways);
  return chosen ?? no;
}

/** A free move, such as the Champion's after a Critical Hit: to a better place, if there is one. */
function stepAside(scene, ways) {
  if (!scene.standing.length) return null;
  const goal = goalOf(scene, usesOf(scene));
  const range = likedRange(scene);
  const [here, ...places] = placesOf(scene, ways).map((place) => ({
    move: place.move, value: placeWorth(scene, place.space, goal, range) - (place.move ? wayHarm(scene, place.move, true) : 0),
  }));
  const best = places.reduce((a, b) => (b.value > a.value ? b : a));
  return best.value > here.value + 0.05 ? best.move : null;
}

/** An Opportunity Attack or something like it: the way that does the most. */
function strikeBack(scene, ways) {
  const { me, foes } = scene;
  let best = null;
  for (const option of ways) {
    const target = foes.find(({ id }) => id === option.target);
    const strike = me.strikes.find(({ name, melee }) => (melee || option.id.startsWith('ready')) && option.id.endsWith(`:${name}`));
    // Not an attack with a weapon: a push is worth little, and what isn't known is worth trying.
    const value = target && strike
      ? worthOn(scene, { roll: 'attack', bonus: strike.bonus, melee: strike.melee, damage: { dice: strike.damage, flat: 0, types: [] } }, target)
      : option.id.startsWith('opportunity:') ? 0.01 : 0.5;
    if (value > 0 && (!best || value > best.value)) best = { option, value };
  }
  return best?.option;
}

function afterRoll(scene, { kind, by, target, total, amount, die, moment, feature }, ways) {
  const { me, foes, friends, profile } = scene;
  const [yes] = ways;
  const find = (id) => [...foes, ...friends].find((x) => x.id === id);
  if (kind === 'redirect') {
    // Someone cunning lets another take the blow, and picks whoever can best take it.
    if (profile.cunning < 0.3) return null;
    const able = ways.map((option) => ({ option, x: friends.find(({ id }) => option.id === `use:${id}`) })).filter(({ x }) => x);
    able.sort((a, b) => b.x.left - a.x.left);
    const [first] = able;
    return !first || worth(first.x) * profile.teamwork <= worth(me) ? first?.option ?? yes : null;
  }
  // D18: on the first failed save or missed attack that matters. An attack on someone who is
  // hardly worth anything doesn't.
  if (kind === 'heroic_inspiration') {
    const x = find(target);
    return moment === 'attack_rolled' && x && !x.friend && (x.down || worth(x) * wanted(scene, x) < 6) ? null : yes;
  }
  if (kind === 'roll_reaction') {
    const roller = find(by);
    const aimed = find(target);
    if (total !== undefined && amount !== undefined && moment?.startsWith('attack') && aimed) {
      const swing = die ? (amount + 1) / 2 : amount;
      // A friend's miss is only worth helping when the help could make it a hit, judged by what
      // is known of the enemy's AC. An enemy's hit is judged against our own.
      if (roller?.friend) return total + swing >= aimed.ac && total <= (aimed.acAtMost ?? Infinity) ? yes : null;
      return total - swing < aimed.ac ? yes : null;
    }
    if (aimed?.friend && roller && !roller.friend && moment?.startsWith('attack')) {
      // Not on a scratch, when what it uses is hard to get back.
      const lost = shareLost(roller.power, Math.max(1, aimed.left), aimed.max);
      return lost > 0.25 * (1.2 - profile.spending) ? yes : null;
    }
    return yes;
  }
  if (kind === 'before_roll') return profile.spending >= 0.5 ? yes : null;
  if (kind === 'parry' && feature === 'Shield') return worthShielding(scene, find(by)) ? yes : null;
  // Parry, Uncanny Dodge, Legendary Resistance and the like cost little and are always good.
  return yes;
}

/**
 * Shield costs a spell slot, so it is kept for a hit that matters. Whoever casts it knows that it
 * was hit, but not by how much: the chance that 5 more AC stops the attack is worked out from how
 * well such an enemy usually hits. The AC also counts against everyone else until its next turn.
 */
function worthShielding(scene, attacker) {
  const { me } = scene;
  if (!attacker) return true;
  const lowest = Math.max(2, me.ac - attacker.hit);
  const hitting = Math.max(1, 21 - lowest);
  const stopped = Math.min(5, hitting - 1) / hitting;
  const later = me.space ? 0.25 * dangerAt(scene, me, me.space) : 0;
  const saved = shareLost(stopped * attacker.power + later, Math.max(1, me.left), me.max);
  // A hit may also end what it is concentrating on: about 8, as in price().
  const kept = me.concentrating ? stopped * failChance(10, 2) * 8 : 0;
  return (scene.profile.priorities.survive / 3) * saved * worth({ power: Math.max(me.power, 4) }) + kept > price(scene, { level: 1 });
}
