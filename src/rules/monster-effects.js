// What monsters' special abilities do, in numbers for the tactics (P31): the conditions a failed
// save or a hit brings and how long they last, the damage that comes on later turns, and on whom an
// ability works at all. The words of the data are explained at MonsterEffectSchema in the engine.

import { spaceForSize } from '../../engine/dist/index.js';
import { kindOf } from './effects.js';
import { isDead, viewOf } from './fight.js';

/** The turns that something goes on for, on average, when nothing ends it early. */
const TURNS = 3;

const isShort = (until) => ['start_of_mine', 'end_of_mine', 'start_of_its', 'end_of_its', 'end_of_turn'].includes(until);
const averageOf = (parts = []) => parts.reduce((sum, { average }) => sum + average, 0);
const squaresOf = (size) => spaceForSize(size.toLowerCase());

/**
 * Whether a creature is of the kind that an effect or an ability works on, by what everyone can see.
 * @param {{ max_size?: string, types?: string[], not_types?: string[] }} asks
 */
function fits(state, x, { max_size: most, types, not_types: spares }) {
  const { size } = viewOf(state, x.id);
  const sizes = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
  if (most && sizes.indexOf((size ?? 'medium').toLowerCase()) > sizes.indexOf(most.toLowerCase())) return false;
  const kind = kindOf(state, x.id);
  const is = (list) => list.some((one) => kind.startsWith(one));
  return !(types && !is(types)) && !(spares && is(spares));
}

/** The conditions of one effect, for conditionWorth in src/ai/score.js and lay in src/ai/ahead.js. */
function conditionsOf({ conditions, until, repeats, ends_on: ends, second, max_size: most, escape_dc: dc, undo, object }) {
  const lasts = {
    ...(isShort(until) || second ? { until: true } : {}),
    // Getting out of a grapple or a web takes an action that may fail, much like a repeated save.
    ...(repeats?.startsWith('turn') || dc || undo || object ? { repeat_save: true } : {}),
    ...(ends.includes('damage') ? { ends_on_damage: true } : {}),
    ...(most ? { most: squaresOf(most) } : {}),
  };
  return conditions.map((condition) => ({ condition, ...lasts, ...(second ? { worsens_to: second.conditions[0], ...(second.ends_on.includes('damage') ? { ends_on_damage: true } : {}) } : {}) }));
}

/** What a list of effects does to a creature altogether, beside the damage that is written next to it. */
function together(effects) {
  const does = { conditions: [], modifiers: [], marks: [], later: 0 };
  for (const effect of effects) {
    does.conditions.push(...conditionsOf(effect));
    const short = isShort(effect.until) || !effect.until;
    // A Speed of 0 is worth as much as one that is halved.
    does.modifiers.push(...effect.modifiers.map((m) => ({ ...m, ...(m.speed_zero ? { speed_times: 0 } : {}), ...(short ? { until: true } : {}) })));
    // Each Exhaustion level takes 2 from every D20 Test, for as long as a fight lasts (page 181).
    if (effect.exhausts) does.modifiers.push({ rolls: ['attack', 'save', 'check'], bonus: 2 * effect.exhausts, sign: 'subtract' });
    does.marks.push(...effect.marks);
    const { turn_damage: burns, lets_out: once, push, pull } = effect;
    if (burns) does.later += averageOf(burns.damage) * (once ? 1 : effect.repeats || effect.undo || effect.escape_dc ? 1.5 : TURNS - 1);
    does.later += averageOf(effect.damage) * (effect.charge ? 0.5 : 1);
    if (push > (does.pushes ?? 0)) does.pushes = push;
    if (pull) does.pulls = pull;
    if (effect.controls) does.dominates = true;
    if (effect.regains) does.regains = true;
    // Each touch takes 1 from the AC of its armor.
    if (effect.corrodes) does.modifiers.push({ ac: -1 });
    // A maximum that has gone down can't be healed back, and Strength that is gone kills.
    if (effect.drains || effect.weakens) does.later += 2;
  }
  return does;
}

/**
 * What one of a monster's save_actions does.
 * @param {(parts: object[]) => object} damageOf from effects.js
 */
export function abilityEffect(state, me, line, damageOf) {
  const { targets: asks = {}, effects, always = [] } = line;
  const usual = effects?.filter(({ hp_at_most: at }) => at === undefined);
  const weak = effects?.find(({ hp_at_most: at }) => at !== undefined);
  const { conditions, modifiers, marks, later, ...more } = together([...(usual ?? []), ...always]);
  const damage = damageOf(line.damage_parts);
  const own = (x) => state.encounter.effects.some((y) => y.target === x.id && asks.conditions.includes(y.condition) && y.source === me.id);
  const has = (x) => (asks.mine ? own(x) : asks.conditions.some((id) => viewOf(state, x.id).conditions.includes(id)));
  // Nothing happens to someone of the wrong size, when there is no damage either.
  const bare = !(damage.dice + damage.flat) && usual?.length && !always.length;
  const works = (x) => fits(state, x, asks) && (!asks.conditions || has(x))
    && !(asks.hears && viewOf(state, x.id).conditions.some((id) => ['deafened', 'unconscious'].includes(id)))
    && !(asks.safe && fits(state, x, { types: asks.safe }))
    && !(bare && !usual.some((effect) => fits(state, x, effect)))
    && !(asks.unaffected && state.encounter.effects.some(({ target, source, label }) => target === x.id && source === me.id && label === line.name))
    && !state.encounter.marks.some(({ kind, on, by, label }) => kind === 'immune' && on === x.id && by === me.id && label === line.name);
  const picky = Object.keys(asks).length > 0 || bare || effects?.some(({ immune }) => immune);
  return {
    roll: 'save', ability: line.ability, dc: line.dc, half: line.on_success === 'half', damage,
    conditions: effects ? conditions : line.conditions.map((condition) => ({ condition })),
    range: line.range ?? line.area?.size ?? (asks.mine ? 30 : 5), limited: Boolean(line.recharge) || /\/Day/.test(line.name),
    ...(line.area ? { area: line.area } : {}),
    ...(modifiers.length ? { modifiers, lays: line.name } : {}), ...(marks.length ? { marks } : {}), ...(later ? { later } : {}), ...more,
    ...(weak ? { below: { hp: weak.hp_at_most, conditions: conditionsOf(weak), slays: Boolean(weak.kills) } } : {}),
    ...(asks.enemies ? { sparesFriends: true } : {}),
    ...(asks.down ? { down: true } : {}),
    ...(asks.count ? { count: asks.count } : {}),
    ...(asks.each ? { everyone: true } : {}),
    ...(effects?.some(({ concentrates }) => concentrates) ? { concentration: true } : {}),
    ...(picky ? { only: state.encounter.combatants.filter((x) => x.id !== me.id && x.position && !isDead(state, x) && works(x)).map(({ id }) => id) } : {}),
  };
}

/** What a hit with one of a stat block's attacks brings with it, for alsoWorth in src/ai/score.js. */
export function hitEffect(attack) {
  const also = (attack.on_hit ?? []).filter(({ drops, instead, fails_by: badly }) => !drops && !instead && !badly).map((effect) => {
    const { conditions, modifiers, marks, later } = together([effect]);
    return {
      id: attack.name, ...(effect.save ? { dc: effect.save.dc } : {}),
      ...(conditions.length ? { conditions: conditions.map((one) => (effect.charge ? { ...one, charge: effect.charge } : one)) } : {}),
      ...(modifiers.length ? { modifiers } : {}), ...(marks.length ? { marks } : {}), ...(later ? { later } : {}),
      ...(effect.max_size ? { most: squaresOf(effect.max_size) } : {}),
    };
  });
  return {
    ...(also.length ? { also } : {}),
    ...(attack.advantage ? { favors: attack.advantage } : {}),
    ...(attack.charge ? { charge: attack.charge } : {}),
  };
}

/** The parts of a stat block's damage that depend on how things are, each as what it adds then. */
const CASES = ['grappled', 'charge', 'bloodied', 'target_bloodied'];
export const isCase = (when) => CASES.includes(when?.replace('unless_', ''));
