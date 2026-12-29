// The tactics of the Stillhand, Allen's own Rogue subclass: which ally to signal, when a strike of
// theirs is worth more than its own Sneak Attack dice, and when to close the hand. Whoever is
// signalled answers here too: it does what is worth the most to it.

import { distance } from '../core/grid.js';
import { stepGain } from './react.js';
import { dangerAt, harm, shareLost, worth, worthOn } from './score.js';

const D6 = 3.5;
/** A Reaction is also good for an Opportunity Attack, or a Shield. */
const REACTION = 0.4;
/** What Advantage or Disadvantage changes about a roll. */
const EDGE = 0.22;

const best = (list, valueOf) => list.map((one) => ({ one, value: valueOf(one) })).sort((a, b) => b.value - a.value)[0] ?? { one: null, value: 0 };
const asDoes = ({ bonus, melee, damage, types }) => ({ roll: 'attack', bonus, melee, damage: { dice: damage, flat: 0, types: types ?? [] } });

/** Its weapon attacks that get to `x` from where it stands. */
const strikesAt = ({ grid }, y, x) => (!y.space || !x.space || y.down ? [] : (y.strikes ?? []).filter((s) =>
  !s.unarmed && distance(grid, y.space, x.space) <= (s.melee ? Math.max(s.reach, s.weapon ? s.range : 0) : s.range)));
/** Whether a Sneak Attack of `y` would fit: a friend beside the target, and nothing that gives it Disadvantage. */
const canSneak = ({ grid, friends, standing }, y, x, { melee }) =>
  Boolean(y.space && x.space) && friends.some((z) => z.id !== y.id && !z.down && z.space && distance(grid, z.space, x.space) <= 5)
  && !y.conditions.some((id) => ['poisoned', 'prone', 'blinded', 'frightened', 'restrained'].includes(id))
  && (melee || !standing.some((z) => z.space && distance(grid, y.space, z.space) <= 5));
/** A strike for The Closed Hand, with the Sneak Attack that Point leaves out (D273). */
const closing = (scene, y, x) => (s) => asDoes(s.sneak && canSneak(scene, y, x, s) ? { ...s, damage: s.damage + s.sneak } : s);
/** What the best strike of `y` for The Closed Hand is worth. */
export const closedStrike = (scene, y, x) => best(strikesAt(scene, y, x), (s) => worthOn(scene, closing(scene, y, x)(s), x)).value;
const strikeWorth = (scene, y, x) => best(strikesAt(scene, y, x), (s) => worthOn(scene, asDoes(s), x)).value;
/** Whoever can still act on a sign. */
const ready = (scene) => scene.friends.filter((y) => y !== scene.me && !y.down && y.space && !y.summoned && !y.reactionUsed
  && !y.conditions.some((id) => ['incapacitated', 'stunned', 'paralyzed', 'unconscious', 'petrified', 'blinded'].includes(id)));

/** Point, for the strike of an ally, and Muffle, to stay hidden after a blow that should be enough. */
export function silentForms(scene, cunning, x, does, mode) {
  const { me } = scene;
  const forms = [];
  if (cunning.includes('point')) {
    const strikes = ready(scene).map((y) => strikeWorth(scene, y, x)).filter((value) => value > 0).sort((a, b) => b - a);
    // The Closed Hand on the same attack is worth more, and Point would rule it out.
    if (strikes.length && !(me.file?.closes && strikes.length > 1)) forms.push({ id: 'point', dice: 2, gains: strikes[0] - 0.5 * REACTION });
  }
  const { dice, flat } = does.damage;
  if (cunning.includes('muffle') && me.isHidden && mode >= 0 && 0.8 * (dice - D6) + flat >= x.left && scene.standing.length > 1) {
    forms.push({ id: 'muffle', dice: 1, gains: 0.1 * worth(me) + 0.3 * harm(scene, dangerAt(scene, me, me.space)) });
  }
  return forms;
}

/** How much a short move without Opportunity Attacks would help an ally. */
function needsMove(scene, y) {
  const { standing, grid, profile } = scene;
  if (!standing.length || !y.space) return 0;
  const most = (melee) => Math.max(0, ...(y.strikes ?? []).filter((s) => s.melee === melee).map((s) => s.damage));
  const near = Math.min(...standing.map((x) => distance(grid, y.space, x.space)));
  const care = 0.5 + 0.5 * profile.teamwork;
  const fights = most(true) >= most(false) && !(y.bolt?.damage > most(true));
  // On its way to an enemy that it couldn't get to on its next turn.
  if (fights && near > 5) return care * (near > (y.speed ?? 30) + 5 ? 0.5 : 0.05) * y.power;
  // Someone who shoots or casts, or is badly hurt, with an enemy at its throat.
  if (near <= 5 && (!fights || y.left < 0.35 * y.max)) return care * 0.5 * shareLost(dangerAt(scene, y, y.space), Math.max(1, y.left), y.max) * worth({ power: Math.max(y.power, 4) });
  return 0;
}

/** What being hidden is worth to it, here and now. */
const hiding = (scene) => 0.1 * worth(scene.me) + 0.3 * harm(scene, dangerAt(scene, scene.me, scene.me.space));

/** The target, after what this attack has already done to it. */
function struck({ foes }, target, expects = 0) {
  const x = foes.find(({ id }) => id === target);
  return x && { ...x, left: Math.max(1, x.left - expects), spent: x.left - expects <= 5 };
}

/** What an ally, or the Stillhand itself, does on a sign. */
function follows(scene, { feature, target, expects, cantrips = {} }, ways, cost) {
  const { me } = scene;
  const x = struck(scene, target, expects);
  const step = stepGain(scene, ways.filter(({ to }) => to));
  const { one, value } = best(ways.filter((way) => !way.to || way === step.move), (way) => {
    // Before the first turn a step is free. Later it could mostly walk there on its own turn as well.
    if (way === step.move) return feature === 'First Sign' ? step.gain : Math.min(step.gain, needsMove(scene, me));
    if (way.id === 'use:hide') return hiding(scene);
    if (!x) return 0;
    if (cantrips[way.id.slice('use:'.length)]) return worthOn(scene, cantrips[way.id.slice('use:'.length)], x);
    const strike = me.strikes.find(({ name }) => way.id === `use:attack:${name}`);
    return strike ? worthOn(scene, feature === 'The Closed Hand' ? closing(scene, me, x)(strike) : asDoes(strike), x) : 0;
  });
  return value > cost ? one : null;
}

/**
 * What to answer to a question about the subclass.
 * @returns {object | null | undefined} the option, null for none, undefined for another question
 */
export function stillhandAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice' || !/^(Hand Signal: |Point$|First Sign|The Closed Hand)/.test(asked.feature)) return undefined;
  const { feature, target, expects, aims = [] } = asked;
  const { friends } = scene;
  const x = struck(scene, target, expects);
  const whom = (way) => friends.find(({ id }) => way.id === `use:${id}`);
  if (feature === 'The Closed Hand' && ways.length === 1 && ways[0].id === 'use:yes') {
    // Not on someone who is as good as down, and not for a single strike when more could come.
    return asked.recommended && x && !x.down && !x.spent && aims.length ? ways[0] : null;
  }
  if (ways.some(whom)) {
    const valueOf = (way) => {
      const y = whom(way);
      if (!y) return 0;
      if (feature === 'Hand Signal: Move') return needsMove(scene, y);
      if (feature === 'Point') return x ? strikeWorth(scene, y, x) + 0.01 : 0;
      if (feature.startsWith('The Closed Hand')) return x ? closedStrike(scene, y, x) + 0.01 : 0;
      // To hide, or to go first: whoever is in the most danger.
      return 0.1 + shareLost(dangerAt(scene, y, y.space), Math.max(1, y.left), y.max) * Math.max(y.power, 4);
    };
    const { one, value } = best(ways, valueOf);
    return value > 0.02 ? one : null;
  }
  // First Sign costs nothing. Hiding takes the Reaction, but lasts until its next turn.
  return follows(scene, asked, ways, feature === 'First Sign' ? 0 : 0.5 * REACTION);
}

/** With its Bonus Action to spare: a signal for an ally, or its hands on the floor. */
export function stillhandSteps(scene, { options, acted, reached }) {
  const { me, standing } = scene;
  if (!me.file || !standing.length || me.used.bonusAction) return [];
  const steps = [];
  const floor = options.find(({ action }) => action.feature?.endsWith(':felt-through-the-floor'));
  const unseen = standing.filter((x) => x.near <= 60 && (x.seen === false || x.conditions.includes('invisible') || me.conditions.includes('blinded')));
  // It feels only who moves from now on, so this is for its next turn, and for their attacks until then.
  if (floor && !me.file.senses && unseen.length && (acted || !reached)) steps.push({ value: 2 * EDGE * Math.max(me.power, 4), option: floor, why: 'to feel who it can\'t see' });
  if (acted) {
    const near = ready(scene).filter((y) => distance(scene.grid, me.space, y.space) <= 30);
    const { one, value } = best(near, (y) => needsMove(scene, y));
    const slip = options.find(({ action, cost }) => action.type === 'disengage' && cost === 'bonus_action');
    if (one && slip && value > REACTION) steps.push({ value: value - 0.5 * REACTION, option: slip, why: `to signal ${one.name} to move` });
  }
  return steps;
}
