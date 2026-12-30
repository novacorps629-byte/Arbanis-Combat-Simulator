// Choices outside a creature's own turn: Reactions, and what to do after a roll.

import { distance, parseSquare } from '../core/grid.js';
import { goalOf, likedRange, placesOf, placeWorth, usesOf, wayHarm } from './options.js';
import { playFrom } from './ahead.js';
import { foresees } from './foresight.js';
import { arcaneAnswer } from './arcane.js';
import { worthResisting } from './boss.js';
import { arbanisAnswer } from './arbanis.js';
import { bardWarlockAnswer } from './bard-warlock.js';
import { bloodHawkAnswer } from './blood-hawk.js';
import { cantAnswer } from './cant.js';
import { fallenSpireAnswer } from './fallen-spire.js';
import { firstSongAnswer } from './first-song.js';
import { holyAnswer } from './holy.js';
import { inkedDebtAnswer } from './inked-debt.js';
import { inquisitorAnswer } from './inquisitor.js';
import { lampAnswer } from './lampbearer.js';
import { ledgerAnswer } from './ledger-keeper.js';
import { legendaryAnswer, putsBack } from './legendary.js';
import { martialAnswer } from './martial.js';
import { mirageAnswer } from './mirage.js';
import { spellwiseAnswer } from './spellwise.js';
import { wyrmguardAnswer } from './wyrmguard.js';
import { stillhandAnswer } from './stillhand.js';
import { wildAnswer } from './wild.js';
import { wildNightAnswer } from './wild-night.js';
import { dangerAt, failChance, hitChance, price, shareLost, wanted, worth, worthOn, returns } from './score.js';

const HELPLESS = ['paralyzed', 'stunned', 'unconscious', 'petrified', 'incapacitated'];

/** @param {object[]} options from legalOptions: ways to say yes, and one to say no */
export function answerFor(scene, options, ahead = false) {
  if (scene.view.asked?.kind === 'returns') return comeBack(scene, options);
  const no = options.find(({ id }) => id === 'decline') ?? options.at(-1);
  const ways = options.filter((option) => option !== no);
  if (!ways.length) return no;
  if (scene.view.asked?.kind === 'puts_back') return putsBack(scene, options);
  if (['turn_over', 'legendary_goes_on'].includes(scene.view.choice)) return legendaryAnswer(scene, ways) ?? no;
  const { asked } = scene.view;
  const debt = inkedDebtAnswer(scene, ways);
  if (debt !== undefined) return debt ?? no;
  const lamp = lampAnswer(scene, ways);
  if (lamp !== undefined) return lamp ?? no;
  const song = firstSongAnswer(scene, ways);
  if (song !== undefined) return song ?? no;
  const mirage = mirageAnswer(scene, ways);
  if (mirage !== undefined) return mirage ?? no;
  if (ways.every(({ to }) => to)) return stepAside(scene, ways) ?? no;
  for (const answer of [arbanisAnswer, holyAnswer, wildAnswer, martialAnswer, spellwiseAnswer, wyrmguardAnswer, stillhandAnswer, inquisitorAnswer, bloodHawkAnswer, ledgerAnswer, cantAnswer, wildNightAnswer, fallenSpireAnswer, arcaneAnswer, bardWarlockAnswer]) {
    const own = answer(scene, ways);
    if (own !== undefined) return own ?? no;
  }
  if (asked?.kind === 'feature_choice' && ['Next of Kin', 'Catchy Tune'].includes(asked.feature)) return nextFoe(scene, ways) ?? no;
  const chosen = asked ? afterRoll(scene, asked, ways, no, ahead) : strikeBack(scene, ways);
  return chosen ?? no;
}

/** Chromatic Orb, a debt of Compound Interest and a Catchy Tune go on to the enemy it wants most, and never to a friend. */
function nextFoe(scene, ways) {
  const next = ways.map((option) => ({ option, x: scene.foes.find(({ id }) => option.id === `use:${id}`) })).filter(({ x }) => x && !x.down);
  next.sort((a, b) => wanted(scene, b.x) * worth(b.x) - wanted(scene, a.x) * worth(a.x));
  return next[0]?.option;
}

/** A free move, such as the Champion's after a Critical Hit: to a better place, if there is one.
 * The list says which of them provoke: only Instinctive Pounce's do. */
function stepAside(scene, ways) {
  return stepGain(scene, ways).move;
}

/** The best of these moves, and how much better than here that is. No move when it is no better. */
export function stepGain(scene, ways) {
  if (!scene.standing.length || !ways.length) return { move: null, gain: 0 };
  const goal = goalOf(scene, usesOf(scene));
  const range = likedRange(scene);
  const [here, ...places] = placesOf(scene, ways).map((place) => ({
    move: place.move, value: placeWorth(scene, place.space, goal, range) - (place.move ? wayHarm(scene, place.move) : 0),
  }));
  const best = places.reduce((a, b) => (b.value > a.value ? b : a));
  const gain = best.value - here.value;
  return gain > 0.05 ? { move: best.move, gain } : { move: null, gain: 0 };
}

/** Where to come back from the Ethereal Plane (Blink): the best place to stand, or else the nearest. */
function comeBack(scene, ways) {
  const spaceOf = ({ to }) => ({ position: parseSquare(to), size: scene.me.size, altitude: 0 });
  const nearest = ways.at(-1);
  const back = { ...scene, me: { ...scene.me, space: spaceOf(nearest) } };
  if (!back.standing.length) return nearest;
  const goal = goalOf(back, []);
  const range = likedRange(back);
  const valued = [nearest, ...ways.slice(0, -1)].map((way) => ({ way, value: placeWorth(back, spaceOf(way), goal, range) }));
  return valued.reduce((a, b) => (b.value > a.value + 0.05 ? b : a)).way;
}

/** An Opportunity Attack or something like it: the way that does the most. */
function strikeBack(scene, ways) {
  const { me, foes } = scene;
  let best = null;
  for (const option of ways) {
    const target = foes.find(({ id }) => id === option.target);
    // Someone who died of another Opportunity Attack on the same step is still listed.
    if (option.target && !target) continue;
    const strike = me.strikes.find(({ name, melee }) => (melee || option.id.startsWith('ready')) && option.id.endsWith(`:${name}`));
    const nail = option.id.startsWith('iron-nail');
    const cord = (nail || option.id.startsWith('knotted-cord')) && target
      ? holdStill(scene, target, option.id.endsWith(':fate'), nail) : null;
    if (cord !== null) {
      if (cord > 0 && (!best || cord > best.value)) best = { option, value: cord };
      continue;
    }
    // Not an attack with a weapon: a push is worth little, and what isn't known is worth trying.
    const value = target && strike
      ? worthOn(scene, { roll: 'attack', bonus: strike.bonus, melee: strike.melee, damage: { dice: strike.damage, flat: 0, types: strike.types ?? [] } }, target)
      : option.id.startsWith('opportunity:') ? 0.01 : 0.5;
    if (value > 0 && (!best || value > best.value)) best = { option, value };
  }
  return best?.option;
}

/** What someone's hit does on average, judged by how dangerous it is. */
export const hitOf = ({ power, tiny, looks }) => (power / 0.6 / (power >= 7 ? 2 : 1)) * (tiny && !looks ? 0.35 : 1);

/**
 * Whether a Reaction that spoils one hit, such as Parry, Uncanny Dodge or Superior
 * Hunter's Defense, is better kept for someone worse who is still to act before this creature's next
 * turn. Never when this hit could drop it.
 */
function worseToCome(scene, roller) {
  const { me, standing, view, profile } = scene;
  if (!roller || profile.cunning < 0.25) return false;
  const now = hitOf(roller);
  if (me.left <= 1.5 * now) return false;
  const { order, turn } = view;
  const at = Math.max(0, order.indexOf(turn));
  const next = [...order.slice(at + 1), ...order.slice(0, at)];
  const before = next.slice(0, Math.max(0, next.indexOf(me.id)));
  return standing.some((x) => {
    if (x.id === roller.id || !before.includes(x.id) || x.near > 5 || x.conditions.some((id) => HELPLESS.includes(id))) return false;
    const attacks = x.power >= 7 ? 2 : 1;
    return (1 - (1 - hitChance(x.hit, me.ac)) ** attacks) * hitOf(x) > now;
  });
}

/**
 * Whether a hit is worth a charm charge, as with Hagstone: a reroll that keeps the lower die. How
 * well the first roll hit makes no difference to the second. What counts is how likely the new
 * one misses, and how much the hit would hurt. So a scratch is let through, and a hit that drops a
 * friend, or takes it below half, is not.
 * @returns {{ gain: number, cost: number }} it is worth it when the gain is more than the cost
 */
export function weighCharge(scene, roller, aimed, ahead) {
  const { profile } = scene;
  const misses = 1 - hitChance(roller.hit, aimed.ac);
  const damage = hitOf(roller);
  // There are three charges at most until a long rest, and a fight has many more hits than that.
  // So even someone who spends freely keeps them for the worse ones.
  const cost = 1.2 + 2.5 * (1.1 - profile.spending);
  // Nobody is quite indifferent: a friend who falls is a loss to a killer too.
  const care = 0.5 + 0.5 * ((profile.priorities.protect + profile.priorities.heal) / 6) * (0.5 + profile.teamwork) * returns(scene.me, aimed);
  const lost = shareLost(damage, Math.max(1, aimed.left), aimed.max) * worth({ power: Math.max(aimed.power, 4) }) * care;
  if (!ahead || !aimed.space) return { gain: misses * lost, cost };
  const letIt = playFrom(scene, ({ hurt, dice }) => hurt(aimed.id, dice.about(damage)));
  const stopped = playFrom(scene, ({ hurt, dice }) => {
    if (dice.d20() > 20 * misses) hurt(aimed.id, dice.about(damage));
  });
  return { gain: stopped - letIt, cost };
}

/**
 * Knotted Cord: what it is worth that an enemy can't get any further. It still attacks whoever is
 * beside it, so it only helps when friends can strike it there, or when it was on its way to
 * someone weaker than the witch.
 */
function holdStill(scene, target, byFate, nail = false) {
  const { me, friends, grid } = scene;
  const near = friends.filter((y) => y !== me && !y.down && y.space && distance(grid, y.space, target.space) <= 35 && y.strikes.some(({ melee, damage }) => melee && damage >= 5));
  const passing = scene.view.choice === 'enters_reach' && friends.some((y) => y !== me && !y.down && y.space && y.left < me.left && y.power >= 4);
  // The Iron Nail needs no save, and hurts besides.
  const hurt = nail ? worthOn(scene, { roll: 'none', damage: { dice: 13.5, flat: 0, types: ['piercing'] } }, target) : 0;
  const gain = hurt + (nail ? 1 : 0.6) * worth(target) * (0.25 * Math.min(2, near.length) + (passing ? 0.2 : 0));
  // A use of Marked Fate leaves the Reaction for something else, such as Hagstone.
  return gain - 1.5 * price(scene, { limited: true }) + (byFate ? 0.5 : 0);
}

function afterRoll(scene, asked, ways, no, ahead) {
  const { kind, by, target, total, amount, die, moment, feature, level, expects } = asked;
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
  // Into the Wind (P38): the hit is better taken by whoever has more left to lose.
  if (kind === 'monster_reaction' && target && target !== me.id && find(target)?.friend) {
    const [aimed, damage] = [find(target), hitOf(find(by) ?? { power: 4 })];
    const care = 0.5 + 0.5 * profile.teamwork;
    return shareLost(damage, Math.max(1, aimed.left), aimed.max) * worth(aimed) * care > shareLost(damage, Math.max(1, me.left), me.max) * worth(me) ? yes : null;
  }
  if (kind === 'roll_reaction') {
    const roller = find(by);
    if (moment === 'damage_rolled') {
      // Worth it when all of it is likely to count, or when it keeps a friend up.
      const swing = die ? (amount + 1) / 2 : amount;
      return total >= swing || friends.some((x) => !x.down && x.left <= total) ? yes : null;
    }
    const aimed = find(target);
    if (total !== undefined && amount !== undefined && moment?.startsWith('attack') && aimed) {
      const swing = die ? (amount + 1) / 2 : amount;
      // A friend's miss is only worth helping when the help could make it a hit, judged by what
      // is known of the enemy's AC. An enemy's hit is judged against our own.
      if (roller?.friend) return total + swing >= aimed.ac && total <= (aimed.acAtMost ?? Infinity) ? yes : null;
      return total - swing < aimed.ac ? yes : null;
    }
    if (aimed?.friend && roller && !roller.friend && moment?.startsWith('attack')) {
      const { gain, cost } = weighCharge(scene, roller, aimed, ahead);
      const uses = gain > cost;
      // Kept for the log, as for a choice on its own turn.
      const thinking = {
        chosen: uses ? `React to ${roller.name}'s attack on ${aimed.name}` : `Let ${roller.name}'s attack on ${aimed.name} through`,
        score: Math.round((uses ? gain : cost) * 100) / 100,
        why: `stopping it is worth ${gain.toFixed(1)}, and what it takes is worth ${cost.toFixed(1)}`,
        next: [],
      };
      return { ...(uses ? yes : no), thinking };
    }
    return yes;
  }
  if (kind === 'leap') {
    return nextFoe(scene, ways) ?? null;
  }
  // Magic Missile always hits: three darts, and Shield stops them all.
  if (kind === 'parry' && moment === 'missiles') {
    const saved = shareLost(10.5, Math.max(1, me.left), me.max) * worth({ power: Math.max(me.power, 4) });
    return (profile.priorities.survive / 3) * saved > price(scene, { level: 1 }) ? yes : null;
  }
  if (kind === 'item_hit') return hitWith(scene, ways, find(target));
  // The Staff of the Magi explodes when it takes in more than it holds (page 246).
  if (kind === 'absorb_spell') return moment !== 'absorb_too_much' && (level > 0 || isDire(me, find(by))) ? yes : null;
  // Resist Enchantment works once a day, so it isn't for a cantrip.
  if (kind === 'resist_enchantment') return level === 0 && !isDire(me, find(by)) ? null : yes;
  if (kind === 'reflect_enchantment') return worthCastingBack(scene, find(by), asked) ? yes : null;
  // A borrowed slot costs Hit Points: not when that would leave few.
  if (kind === 'counterspell' && asked.loan && me.left <= 8 * me.ledger.each) return null;
  if (kind === 'counterspell') return worthCountering(scene, find(by), level) ? yes : null;
  if (kind === 'before_roll' && asked.d20 !== undefined) return foresees(scene, asked) ? yes : null;
  // Tides of Chaos comes back with the next spell, and brings a surge (Wild Magic Sorcery, P53).
  if (kind === 'before_roll') return profile.spending >= 0.5 || feature === 'Tides of Chaos' ? yes : null;
  if (kind === 'parry' && feature === 'Shield') return worthShielding(scene, find(by)) ? yes : null;
  if ((kind === 'parry' || kind === 'uncanny_dodge' || kind === 'hunters_defense') && worseToCome(scene, find(by ?? scene.view.turn))) return null;
  // A feature of a subclass outside the SRD: the engine puts the best way first. Precision Attack is
  // judged by what is known of the enemy's AC, like a friend's help above.
  if (kind === 'feature_choice') {
    const aimed = find(target);
    if (total !== undefined && aimed) return total + (amount + 1) / 2 >= aimed.ac && total <= (aimed.acAtMost ?? Infinity) ? yes : null;
    if (expects !== undefined && aimed && !aimed.friend) {
      // Nothing more on a blow that should be enough, unless it goes to someone else.
      // Borrowed Life heals too, whether the blow is enough or not.
      if (feature === 'Borrowed Life' && asked.recommended && aimed.kind.startsWith('humanoid') && me.left <= me.max / 2) return yes;
      if (expects >= aimed.left) return ways.find(({ id }) => id === 'use:sweeping_attack') ?? null;
      // The Bard's die is good for a save or a miss too: here for a Critical Hit, or to finish someone.
      if (feature === 'Combat Inspiration') return asked.recommended || expects + (amount + 1) / 2 >= aimed.left ? yes : null;
    }
    return asked.recommended ? yes : null;
  }
  if (kind === 'legendary_resistance') return profile.cunning < 0.25 || worthResisting(scene, asked) ? yes : null;
  // Everything else costs little and is always good.
  return yes;
}

/** Whether one more hit from this enemy could drop it. */
const isDire = (me, roller) => !roller || me.left <= 1.5 * hitOf(roller);

/**
 * Reflect Enchantment takes a charge, and ends what its holder concentrates on if the spell needs that too. The
 * last charge may break the staff, so that is not for a cantrip.
 */
const worthCastingBack = (scene, caster, { does, level }) =>
  Boolean(does && caster && !caster.down) && !(level === 0 && does.charge.last) && worthOn(scene, does, caster) > price(scene, does);

/** The power of a weapon that is worth the most for this hit, and more than it costs (Staff of Striking). One that costs nothing is always used. */
function hitWith(scene, ways, target) {
  if (!target) return null;
  const { powers } = scene.view.asked;
  const valued = ways.map((option) => {
    const { effects, cost } = powers[option.id.slice('use:'.length)];
    return { option, value: effects.reduce((sum, does) => sum + worthOn(scene, does, target), 0) - price(scene, cost) + (cost.free ? 0.01 : 0) };
  });
  const best = valued.reduce((a, b) => (b.value > a.value ? b : a));
  return best.value > 0 ? best.option : null;
}

/**
 * Counterspell costs a slot of level 3 or more and the Reaction, and works on a failed save. Without
 * knowing which spell it is (`level`), what counts is how dangerous its caster has been.
 */
function worthCountering(scene, caster, level) {
  if (!caster || caster.friend) return false;
  const fails = failChance(13, caster.save ?? 1);
  // A turn of its caster is lost, and a high spell does more than its usual turn.
  const lost = level === undefined ? 1.2 * caster.power : level === 0 ? 0.6 * caster.power : (0.7 + 0.25 * level) * caster.power;
  return fails * lost * 1.5 > price(scene, { level: 3 }) * 0.8;
}

/**
 * Shield costs a spell slot, or a use of a monster's Protective Magic, so it is kept for a hit that matters. Whoever casts it knows that it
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
  return (scene.profile.priorities.survive / 3) * saved * worth({ power: Math.max(me.power, 4) }) + kept > price(scene, me.shieldCost ?? { level: 1 });
}
