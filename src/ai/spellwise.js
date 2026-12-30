// The tactics of the Spellwise, Allen's own Fighter subclass: whom to study, which technique goes with
// a hit, and what to do while an enemy casts a spell. A friend who isn't one answers here too, when a
// Spellwise warns them. The numbers about spells come from effects.js.

import { distance, parseSquare } from '../core/grid.js';
import { dangerAt, getsThrough, harm, hitChance, shareLost, TURNS, worth, worthOn } from './score.js';

/** A Reaction is also good for an Opportunity Attack. */
const REACTION = 0.4;
/** What Advantage or Disadvantage changes about a roll. */
const EDGE = 0.22;
/** Its own priorities don't change what a spell does to a friend. */
const EVEN = { priorities: { kill: 3, control: 3, heal: 3, protect: 3, survive: 3 }, focusFire: 0.5, target: [] };

/** How strong a caster looks: it is worth more to study, because its spells can be answered. */
const casts = (x) => Boolean(x.spells || x.concentrating);
const kept = (scene, x) => worth({ power: Math.max(x.power, 4) }) * (x === scene.me ? 1 : 0.5 + 0.5 * scene.profile.teamwork);

/** What a spell that is being cast would cost someone on its own side. */
function loses(scene, stake, y) {
  if (!stake?.damage || y.down) return 0;
  const judge = { ...scene, profile: { ...scene.profile, ...EVEN } };
  const self = { ...y, friend: false, damage: y.max - y.left, save: 2, saves: undefined, power: Math.max(y.power, 4) };
  return Math.max(0, worthOn(judge, { ...stake, dc: 15, bonus: 7 }, self)) * (y === scene.me ? 1 : 0.5 + 0.5 * scene.profile.teamwork);
}

/** Study Opponent, before the attacks: the enemy whom that helps the most to fight. */
export function spellwiseSteps(scene, { options, acted, reached }) {
  const { me, standing, grid } = scene;
  if (!me.wise) return [];
  const ways = options.filter(({ action }) => action.feature?.endsWith(':study-opponent'));
  if (!ways.length) return [];
  const { studied, most } = me.wise;
  const living = standing.filter(({ id }) => studied.includes(id));
  const spare = living.length < most;
  // What a technique adds to the attacks of a turn, against someone it can get to.
  const strike = me.strikes.filter(({ melee }) => melee).sort((a, b) => b.damage - a.damage)[0] ?? me.strikes[0];
  const helps = (x) => {
    if (!strike || !me.space || distance(grid, me.space, x.space) > (me.speed ?? 30) + 5) return 0;
    const lands = 1 - (1 - hitChance(strike.bonus, x.ac)) ** Math.max(1, me.attacksPerAction);
    return lands * worthOn(scene, { roll: 'none', damage: { dice: 0, flat: me.wise.exploit, types: strike.types ?? [] } }, x);
  };
  const had = Math.max(0, ...living.map(helps));
  // Whoever casts spells, for what it does while they cast. Nobody knows who will before the first one.
  const answers = (x) => (casts(x) ? (me.wise.interrupts ? 0.12 : me.wise.warns ? 0.06 : 0.02) * worth(x) : 0);
  const least = spare ? 0 : Math.min(...living.map(answers));
  // It stays with an opponent it can still get to, unless the other casts spells and that one doesn't.
  const stays = (x) => !spare && living.some((old) => helps(old) > 0 && answers(old) === least && (casts(old) || !casts(x)));
  const best = ways.map((option) => ({ option, x: standing.find(({ id }) => id === option.target) })).filter(({ x }) => x && !stays(x)).map((one) => {
    const gain = helps(one.x) - (spare ? 0 : had);
    return { ...one, gain, value: gain * (acted ? 0.5 : 1) * (0.5 + 0.25 * TURNS) + answers(one.x) - least };
  }).sort((a, b) => b.value - a.value)[0];
  if (!best) return [];
  const why = `to see through ${best.x.name}`;
  if (best.value > 0.02) return [{ first: !acted, value: best.value, option: best.option, why }];
  // With nobody studied yet, it costs nothing to begin with someone.
  if (!living.length && (acted || !reached)) return [{ value: 0.05, option: best.option, why }];
  return [];
}

/**
 * Stagger: the damage that a Reaction of this enemy would have kept away before the Fighter's next turn, by
 * a Shield or a Parry that spoils about a quarter of the hits. It only counts for those who act while the
 * enemy would have a Reaction: one that is used comes back when its own turn starts.
 */
function staggers({ me, friends, view: { order, turn } }, x) {
  const now = order.indexOf(turn);
  const after = (id) => (order.indexOf(id) - now + order.length) % order.length;
  const [its, mine] = [after(x.id) || order.length, after(me.id) || order.length];
  const damage = (y, attacks) => Math.max(0, ...y.strikes.map((strike) => 0.65 * strike.damage)) * attacks;
  const has = (at) => (at < its ? !x.reactionUsed : at < mine);
  const own = turn === me.id && !x.reactionUsed ? damage(me, me.attacksLeft ?? 0) : 0;
  const theirs = friends.filter((y) => y !== me && !y.down && y.space && order.includes(y.id) && y.id !== turn && has(after(y.id)))
    .reduce((sum, y) => sum + damage(y, y.attacksPerAction ?? 1), 0);
  // One that has shown such a Reaction has it again. Of others nobody knows, and a caster is likelier.
  return 0.25 * (x.wards ? 1 : casts(x) ? 0.3 : 0.05) * (own + theirs);
}

/** The technique that does the most, now that the attack has hit. */
function technique(scene, { target, expects = 0 }, ways) {
  const { me, foes, friends, grid } = scene;
  const x = foes.find(({ id }) => id === target);
  // Nothing more on a blow that should be enough.
  if (!x || expects >= x.left) return null;
  const strike = me.strikes.filter(({ melee }) => melee).sort((a, b) => b.damage - a.damage)[0] ?? me.strikes[0];
  const types = strike?.types ?? [];
  const more = (flat, kinds = types) => worthOn(scene, { roll: 'none', damage: { dice: 0, flat, types: kinds } }, { ...x, left: Math.max(1, x.left - expects) });
  const gap = me.space && x.space ? distance(grid, me.space, x.space) : Infinity;
  const helpers = friends.filter((y) => y !== me && !y.down && y.space && x.space && distance(grid, y.space, x.space) <= 60 && y.strikes.length);
  const value = {
    exploit: more(me.wise?.exploit ?? 3),
    // Disadvantage, and a DC that is higher by its Intelligence.
    disrupt: x.concentrating ? 0.5 * (EDGE + 0.05 * (me.wise?.int ?? 1)) * worth(x) + 0.5 : 0,
    anticipate: 0.1 * shareLost(x.power, Math.max(1, me.left), me.max) * kept(scene, me) * (gap <= 10 ? 1 : 0.4),
    stagger: more(staggers(scene, x)),
    expose: 2 * Math.max(0, ...helpers.map((y) => EDGE * more(Math.max(...y.strikes.map(({ damage }) => damage))))),
  };
  const valueOf = ({ id }) => {
    const [, what, type] = /^use:(\w+):?(.*)$/.exec(id) ?? [];
    // A weapon that deals two types: the one that gets through.
    return type ? more(me.wise?.exploit ?? 3, [type]) : value[what] ?? 0;
  };
  const valued = ways.map((way) => ({ way, value: valueOf(way) })).sort((a, b) => b.value - a.value);
  return valued[0]?.value > 0 ? valued[0].way : null;
}

/** Guard: whether to call out an attack on a friend. Against a caster it keeps its Reaction for a spell. */
function guards(scene, { by, target }) {
  const { me, foes, friends } = scene;
  const enemy = foes.find(({ id }) => id === by);
  const friend = friends.find(({ id }) => id === target);
  if (!enemy || !friend || friend.down) return false;
  if (!casts(enemy)) return true;
  // About a tenth of what the attack does is what +2 AC is worth.
  const saved = 0.1 * shareLost(enemy.power, Math.max(1, friend.left), friend.max) * kept(scene, friend);
  return !me.wise?.interrupts && saved > REACTION;
}

/** Brace against a breath weapon or the like: for the friend that it would hurt the most. */
function braces({ friends }, ways) {
  const need = ({ id }) => {
    const y = friends.find((one) => id === `use:warn:${one.id}`);
    return !y || y.down ? 0 : (1 + y.max - y.left) / y.max + 4 / Math.max(4, y.left);
  };
  const [best] = [...ways].filter((way) => need(way) > 0).sort((one, other) => need(other) - need(one));
  return best ?? null;
}

/** Whom to study when it rolls Initiative: that is free, so always someone, a caster before others. */
function atOnce(scene, ways) {
  const near = (x) => (scene.me.space && x.space ? distance(scene.grid, scene.me.space, x.space) : 60);
  const worthOf = ({ id }) => scene.standing.filter((x) => id === `use:${x.id}`).reduce((sum, x) => sum + worth(x) * (casts(x) ? 2 : 1) * (near(x) <= 35 ? 1 : 0.6), 0);
  return [...ways].sort((a, b) => worthOf(b) - worthOf(a))[0];
}

/** A Reaction while an enemy casts a spell: strike it, warn a friend, or study it. */
function answersSpell(scene, { by, level = 0, aims = [], stake }, ways) {
  const { me, foes, friends, standing } = scene;
  const caster = foes.find(({ id }) => id === by);
  if (!caster) return null;
  const threatened = friends.filter((y) => aims.includes(y.id) && !y.down);
  const cost = threatened.reduce((sum, y) => sum + loses(scene, stake, y), 0);
  const { left = 1, studied = [], exploit = 3 } = me.wise ?? {};
  const valueOf = ({ id }) => {
    const [, what, whom] = /^use:(strike|warn|study):?(.*)$/.exec(id) ?? [];
    if (what === 'strike') {
      // The last use is for a real spell.
      if (level === 0 && left <= 1) return 0;
      const strike = me.strikes.find(({ name }) => name === whom);
      if (!strike) return 0.1;
      const lands = hitChance(strike.bonus, caster.ac);
      const does = { roll: 'attack', bonus: strike.bonus, melee: true, damage: { dice: strike.damage, flat: exploit, types: strike.types ?? [] } };
      return worthOn(scene, does, caster) + lands * 0.5 * Math.max(cost, (0.3 + 0.25 * level) * caster.power);
    }
    if (what === 'warn') {
      const y = threatened.find((one) => one.id === whom);
      const lost = y ? loses(scene, stake, y) : 0;
      // Out of an area altogether, when it can still move, or else Advantage on the save. Nothing helps
      // against a spell attack.
      const dodges = stake?.area && y && !y.reactionUsed && (me.wise?.evades ?? 0) > 0;
      return Math.max(stake?.roll === 'save' ? 0.35 : 0, dodges ? 0.5 : 0) * lost - REACTION;
    }
    const living = standing.filter((x) => studied.includes(x.id));
    if (!living.length || living.length < (me.wise?.most ?? 1)) return 0.1 * worth(caster) + 0.05;
    return living.some(casts) ? 0 : 0.1 * worth(caster) - REACTION;
  };
  const best = ways.map((way) => ({ way, value: valueOf(way) })).sort((a, b) => b.value - a.value)[0];
  return best?.value > 0 ? best.way : null;
}

/** Warned of a spell: out of its way, to the safest place, or else ready for the save. */
function warned(scene, { aims = [], stake }, ways) {
  const { me } = scene;
  if (!aims.includes(me.id)) return null;
  const danger = (way) => harm(scene, dangerAt(scene, me, { ...me.space, position: parseSquare(way.to) }));
  const out = ways.filter(({ id }) => id.startsWith('use:out:')).map((way) => ({ way, danger: danger(way) })).sort((a, b) => a.danger - b.danger)[0];
  const stays = harm(scene, dangerAt(scene, me, me.space));
  if (out && loses(scene, stake, me) > out.danger - stays + 0.1) return out.way;
  return (stake?.roll === 'save' && ways.find(({ id }) => id === 'use:brace')) || null;
}

/**
 * What to answer to a question about the subclass.
 * @returns {object | null | undefined} the option, null for none, undefined for another question
 */
export function spellwiseAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice') return undefined;
  if (asked.feature === 'Spellwise Techniques') return technique(scene, asked, ways);
  if (asked.feature === 'Guard') return guards(scene, asked) ? ways[0] : null;
  if (asked.moment === 'initiative_declared' && asked.feature === 'Study Opponent') return atOnce(scene, ways);
  if (asked.moment === 'save_declared' && asked.feature === 'Forewarning') return braces(scene, ways);
  if (asked.feature === 'Stop studying') {
    const worthOf = ({ id }) => scene.standing.filter((x) => id === `use:${x.id}`).reduce((sum, x) => sum + worth(x) * (casts(x) ? 2 : 1), 0);
    return ways.reduce((least, way) => (worthOf(way) < worthOf(least) ? way : least));
  }
  if (asked.moment !== 'spell_cast') return undefined;
  if (asked.feature === 'Forewarning') return warned(scene, asked, ways);
  return asked.feature === 'Reaction' ? answersSpell(scene, asked, ways) : undefined;
}

/** What Exploit adds to each of its attacks against someone it has studied. */
export function exploits({ me }, does, x, attacks) {
  if (!me.wise || me.wise.used || x.friend || !me.wise.studied.includes(x.id)) return 0;
  if (me.strikes.some(({ name, unarmed }) => unarmed && name === does.attack)) return 0;
  return (me.wise.exploit * getsThrough({ me, profile: { cunning: 1 } }, does, x)) / Math.max(1, attacks ?? 1);
}
