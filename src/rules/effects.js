// What the options of a creature do, in numbers: the bonus or DC, the average damage or healing,
// the conditions and how far it reaches. It is what the creature's own sheet or stat block says,
// so nothing here depends on, or gives away, the AC, HP or saves of anyone else.

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { around, blockOf, context, memberOf, monsterOf, viewOf } from './fight.js';
import { holyEffect, holyPart, isWorthAUse } from './holy.js';
import { holdsWeapon } from './hands.js';
import { attackChoices, brewsToThrow, recoverable } from './more-options.js';
import { formOf } from './shapes.js';
import { wieldEffect, wieldsOf } from './arcane-options.js';
import { isSentAway } from './senses.js';

/** The average of dice text such as "2d6+3": the dice alone, and what is added to them. */
function average(text) {
  if (!text) return { dice: 0, flat: 0 };
  const { groups, modifier } = parseDice(text);
  return { dice: groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, 0), flat: modifier };
}
/**
 * Spells whose options say themselves what they do, because it depends on where they are put or on
 * what somebody holds (spell-options.js and nature.js).
 */
export const describesItself = (m) => Boolean(m?.force || m?.imbues || m?.heats_metal || m?.tends_plants || m?.zone?.moves_along || m?.zone?.plants || m?.zone?.bars_except || m?.summon);
const NOTHING = { dice: 0, flat: 0, types: [] };

/** Parts of damage together. A part that only counts sometimes is given on its own. */
function damageOf(parts = []) {
  const total = { ...NOTHING, types: [] };
  let withAdvantage = 0;
  let onCursed = 0;
  for (const { dice, bonus = 0, type, when } of parts ?? []) {
    const { dice: rolled, flat } = average(dice);
    if (when === 'advantage') withAdvantage += rolled + flat + bonus;
    else if (when === 'cursed') onCursed += rolled + flat + bonus;
    else {
      total.dice += rolled;
      total.flat += flat + bonus;
    }
    if (type && !total.types.includes(type)) total.types.push(type);
  }
  return { ...total, ...(withAdvantage ? { withAdvantage } : {}), ...(onCursed ? { onCursed } : {}) };
}

const sheetOf = (state, id) => {
  const { build, state: now } = state.characters[id];
  return engine.computePlaySheet(build, now, around(state).catalog);
};

/**
 * What an action does, or null when the rules only have its text.
 * @returns {{ roll: 'attack'|'save'|'none', bonus?: number, critical?: number, melee?: boolean,
 *   reach?: number, range?: number, long?: number, ability?: string, dc?: number, half?: boolean,
 *   damage: { dice: number, flat: number, types: string[], withAdvantage?: number, onCursed?: number },
 *   onMiss?: number, heal?: number, temporary?: number, conditions?: object[], modifiers?: object[], mark?: number,
 *   marks?: string[], count?: number, times?: number, area?: object, zone?: boolean,
 *   concentration?: boolean, level?: number, above?: number, limited?: boolean, creatureTypes?: string[],
 *   extraAction?: boolean, attack?: string, commands?: string[], weaponBonus?: number, removes?: string[],
 *   sleepless?: boolean } | null} distances are in feet
 */
export function effectOf(state, action) {
  const who = action.id;
  const me = memberOf(state, who);
  if (action.type === 'attack') return attackEffect(viewOf(state, who), action, () => martialChoices(state, me, action));
  if (action.type === 'cast') return spellEffect(state, me, action);
  if (action.type === 'wield') return wieldEffect(state, me, action);
  if (action.type === 'feature' && me.character !== null) return featureEffect(state, me, action);
  if (action.type === 'use_item') {
    // A thrown brew does what its spell does, with a DC of its own.
    const { throws } = around(state).catalog.magic_items[action.item] ?? {};
    const does = throws && spellEffect(state, me, { spell: throws.spell });
    return does ? { ...does, ...(does.roll === 'save' ? { dc: throws.dc } : {}), level: 0, limited: true } : null;
  }
  if (action.type === 'save_action') {
    const line = viewOf(state, who).save_actions.find(({ name }) => name === action.ability);
    if (!line) return null;
    return {
      roll: 'save', ability: line.ability, dc: line.dc, half: line.on_success === 'half', damage: damageOf(line.damage_parts),
      conditions: line.conditions.map((condition) => ({ condition })),
      range: line.range ?? line.area?.size ?? 5, limited: Boolean(line.recharge),
      ...(line.area ? { area: line.area } : {}),
    };
  }
  return null;
}

/** What a martial class can choose with an attack, and the DC of the saves that go with it. */
function martialChoices(state, me, action) {
  if (me.character === null) return {};
  const { choose: { choose } = {}, usual } = attackChoices(state, me, action);
  const { modifiers, proficiency_bonus: bonus } = viewOf(state, me.id);
  const kit = state.characters[me.character].state.inventory.some(({ item, qty }) => item === 'poisoners-kit' && qty > 0);
  return {
    ...(usual && Object.keys(usual).length ? { usual } : {}),
    // Poison needs a Poisoner's Kit (page 62).
    ...(choose ? { choose: { ...choose, ...(choose.cunning ? { cunning: choose.cunning.filter((id) => id !== 'poison' || kit) } : {}), dc: 8 + bonus + (choose.technique ? modifiers.wis : modifiers.dex) } } : {}),
    used: me.riders_used,
  };
}

function attackEffect(view, { attack, thrown, light_extra: light, cleave, two_handed: twoHanded, riders = [] }, choices) {
  const line = view.attacks.find(({ name }) => name === attack);
  if (!line) return null;
  const parts = (light && line.light_extra_damage_parts) || (cleave && line.cleave_damage_parts)
    || (twoHanded && line.two_handed_damage_parts) || line.damage_parts;
  const melee = line.kind === 'melee' && !thrown;
  const { used = [], ...chosen } = choices();
  const usable = line.riders.filter(({ id }) => !used.includes(id));
  const damage = damageOf([...parts, ...line.riders.filter(({ id }) => riders.some(({ rider }) => rider === id)).map(({ dice, bonus }) => ({ dice, bonus }))]);
  return {
    roll: 'attack', attack, bonus: line.attack_bonus, critical: view.critical_hit_on, melee, damage,
    ...(melee ? { reach: line.reach ?? 5 } : { range: line.range?.normal ?? 0, long: line.range?.long ?? 0 }),
    ...(line.mastery === 'Graze' && line.ability ? { onMiss: Math.max(0, view.modifiers[line.ability]) } : {}),
    // Its own gear gives it Disadvantage: too heavy a weapon, or armor it isn't trained with.
    ...(line.too_heavy || (view.untrained_armor && ['str', 'dex'].includes(line.ability)) ? { tooHeavy: true } : {}),
    // Extra damage it may ask for, such as Colossus Slayer or Sneak Attack.
    ability: line.ability,
    ...chosen,
    ...(usable.length ? {
      riders: usable.map((r) => ({
        id: r.id, damage: average(r.dice).dice + average(r.dice).flat + r.bonus, needs: r.requires, type: typeof r.type === 'string' ? null : r.type[0],
      })),
    } : {}),
    ...(line.two_handed_damage_parts && melee && !twoHanded ? { twoHanded: damageOf(line.two_handed_damage_parts) } : {}),
    ...(line.mastery ? { mastery: line.mastery.toLowerCase() } : {}),
  };
}

function spellEffect(state, me, { spell: id, slot_level: slot, via, free }) {
  const { catalog } = around(state);
  const spell = catalog.spells[id];
  const m = spell?.mechanics;
  if (!m) return null;
  const view = viewOf(state, me.id);
  const source = me.monster === null ? sheetOf(state, me.character).spells.find((line) => line.id === id)?.source : via;
  const casting = view.spellcasting.find((line) => line.source === source) ?? view.spellcasting[0] ?? {};
  const level = slot ?? spell.level;
  const above = Math.max(0, level - spell.level);
  // What needs a place, or a spell to end, comes with its options (spell-options.js).
  if (m.wall || m.teleports || m.dispels || m.revives || m.shapes || m.forms || m.weapon_attack || m.zone?.image || m.zone?.ram) return null;
  // A smite is cast "immediately after hitting a target with a Melee weapon", so only for that hit.
  const hit = m.after_hit ? me.last_hit : null;
  if (m.after_hit && !hit?.melee) return null;
  // Nor what needs a place that holy.js finds.
  const holy = holyEffect(state, me, spell, { free, above, casting });
  if (!holy) return null;
  const cantrip = spell.level === 0 && m.cantrip_scaling ? 1 + [5, 11, 17].filter((at) => view.level >= at).length : 1;

  // Potent Cantrip: a cantrip that misses, or is saved against, still does half its damage.
  const potent = spell.level === 0 && view.rules.includes('potent_cantrip');
  const damage = damageOf(m.damage.map((part) => ({ ...part, bonus: part.bonus + (part.add_modifier ? casting.modifier ?? 0 : 0) })));
  if (m.cantrip_scaling === 'dice') damage.dice *= cantrip;
  for (const part of m.upcast?.damage ?? []) damage.dice += above * average(part.dice).dice;
  const later = m.later_damage ? average(m.later_damage.dice).dice + above * average(m.later_damage.upcast).dice : 0;
  // Acid Arrow: "On a miss, the arrow splashes the target with acid for half as much of the initial damage only."
  const splash = (damage.dice + damage.flat) / 2;
  damage.dice += later;
  // Phantasmal Force hurts on each of the caster's turns, until the target sees through it.
  if (m.phantasm) Object.assign(damage, { dice: 1.5 * average(m.phantasm.dice).dice, types: [m.phantasm.type] });
  // Flame Blade and Dragon's Breath are for whoever gets them to use, turn after turn.
  if (m.wielded) {
    const usual = m.attack ? 0.65 : m.save?.on_success === 'half' ? 1.2 : 0.6;
    return { roll: 'none', lays: spell.name, damage: { ...NOTHING }, ...(m.damage_types?.length ? { choices: [...m.damage_types] } : {}), arms: usual * (damage.dice + damage.flat), range: spell.range === 'Touch' ? 5 : 0, level, ...(above ? { above } : {}), concentration: spell.concentration };
  }
  const disciple = level > 0 && view.rules.includes('disciple_of_life') ? 2 + level : 0;
  // "The damage increases by 1d8 if the target is a Fiend or an Undead" (page 125).
  if (hit && m.bonus_vs?.creature_types.includes(kindOf(state, hit.target).split(' ')[0])) damage.dice += average(m.bonus_vs.dice).dice;
  // A Critical Hit rolls the smite's dice twice as well.
  if (hit?.critical) damage.dice *= 2;
  if (holy.burns) damage.dice += holy.burns;
  const heal = m.heal && average(m.heal.dice).dice + above * average(m.upcast?.heal).dice + (m.heal.add_modifier ? casting.modifier ?? 0 : 0) + disciple;
  const mark = m.mark && average(m.mark.dice).dice;
  const temporary = m.temp_hp ? average(m.temp_hp.dice).dice + (m.temp_hp.bonus ?? 0) + above * (m.temp_hp.upcast ?? 0) : 0;
  const works = damage.dice + damage.flat > 0 || heal || temporary || m.pushes || mark || m.conditions.length || m.modifiers?.length || m.zone || m.on_hit.length || m.on_failed_save.length || m.projectiles
    || m.commands || m.weapon_bonus || m.removes || m.grants || m.lasts?.wards || m.carries || holy.removes;
  if (!works) return null;
  // "Choose a Humanoid that you can see within range."
  const only = /^(?:Choose|You attempt to \w+) (?:a|one) (Humanoid|Beast|Undead|Construct)\b/.exec(spell.description)?.[1];
  const feet = m.again?.around ?? (Number(/^(\d+)/.exec(spell.range)?.[1]) || (spell.range === 'Touch' ? 5 : 0));
  // Improved Elemental Fury (page 43): "the spell's range increases by 300 feet".
  const farther = feet >= 10 && engine.reachesFar(view, spell) ? 300 : 0;
  return {
    roll: m.attack ? 'attack' : m.save ? 'save' : 'none',
    ...(m.modifiers?.length ? { lays: spell.name } : {}),
    ...(m.attack ? { bonus: casting.attack_bonus ?? 0, critical: 20, melee: m.attack === 'melee', ...(potent ? { onMiss: (damage.dice + damage.flat) / 2 } : {}) } : {}),
    ...(m.save ? { ability: m.save.ability, dc: casting.save_dc ?? 10, half: potent || m.save.on_success === 'half' } : {}),
    range: hit ? 10_000 : feet + farther,
    damage,
    level,
    ...(above ? { above } : {}),
    concentration: spell.concentration,
    ...(m.again || m.zone?.moves_along || m.quick ? { keeps: m.again?.economy === 'action' ? 'action' : 'free' } : {}),
    sight: /you can see/.test(spell.description),
    ...(heal ? { heal } : {}),
    ...(temporary ? { temporary } : {}),
    ...(m.half_on_miss ? { onMiss: splash } : {}),
    ...(m.damage_types?.length ? { choices: [...m.damage_types] } : {}),
    ...(m.pushes ? { pushes: m.pushes } : {}),
    // Charm Person: "It does so with Advantage if you or your allies are fighting it."
    ...(m.save?.advantage_in_fight ? { wary: true } : {}),
    ...(mark ? { mark } : {}),
    ...(m.conditions.length ? { conditions: m.conditions } : {}),
    ...(m.levitates ? { conditions: [{ condition: 'aloft' }] } : {}),
    ...(m.carries ? { conditions: [{ condition: 'restrained', until: true }] } : {}),
    ...(m.grants?.condition === 'invisible' ? { hides: true } : {}),
    ...(m.lasts?.wards ? { wards: true } : {}),
    ...(m.modifiers?.length ? { modifiers: m.modifiers } : {}),
    ...(m.on_hit.length || m.on_failed_save.length ? { marks: [...m.on_hit, ...m.on_failed_save] } : {}),
    ...(m.targets ? { count: m.targets + above * (m.upcast?.targets ?? 0) } : {}),
    ...(m.projectiles ? { times: m.projectiles.count + above * m.projectiles.upcast } : m.cantrip_scaling === 'beams' ? { times: cantrip } : {}),
    ...(m.area && !m.force ? { area: m.area } : {}),
    ...(m.zone ? { zone: true } : {}),
    // A smite comes right after the hit it is for.
    ...(hit ? { smites: true, only: [hit.target] } : {}),
    // Command, Magic Weapon, and the conditions that Lesser Restoration ends.
    ...(m.commands ? { commands: m.commands } : {}),
    ...(m.weapon_bonus ? { weaponBonus: m.weapon_bonus.filter((step) => step.level <= level).at(-1)?.bonus ?? 0 } : {}),
    ...(m.removes ? { removes: m.removes } : {}),
    // Those who never sleep, or are immune to Exhaustion, always save against it.
    ...(m.save?.sleepless_succeed ? { sleepless: true } : {}),
    ...(only ? { creatureTypes: [only.toLowerCase()] } : {}),
    ...holy,
  };
}

function featureEffect(state, me, { feature }) {
  const f = sheetOf(state, me.character).actions.find(({ key }) => key === feature);
  if (!f) return null;
  // The options for these say what they do themselves, with whom they are for (more-options.js).
  if (f.shares || f.shelters || f.area?.shape === 'sphere' || f.heal?.pooled || f.hallows) return null;
  // Deflect Attacks' redirect is asked about when its chance comes (handlers/monk.js).
  if (f.after_damage_reduced) return null;
  // A spell without its slot, such as the Ranger's free Hunter's Mark.
  if (f.cast) {
    const spell = spellEffect(state, me, { spell: f.cast.spell });
    return spell && { ...spell, level: 0, limited: true };
  }
  const heal = f.heal && !f.heal.pooled ? average(f.heal.dice).dice + f.heal.bonus : 0;
  const { save } = f;
  // Tireless and Nature's Veil (page 59).
  if (f.veils || (f.temp_hp && f.economy === 'action')) {
    return { roll: 'none', damage: { ...NOTHING }, range: 0, limited: true, ...(f.veils ? { hides: true } : { temporary: average(f.temp_hp.dice).dice + f.temp_hp.bonus }) };
  }
  const sheet = sheetOf(state, me.character);
  // Sear Undead: a d8 for each point of Wisdom on every Undead that fails (page 37).
  const sears = feature.endsWith(':turn-undead') && sheet.rules.includes('sear_undead') ? damageOf([{ dice: `${Math.max(1, sheet.modifiers.wis)}d8`, bonus: 0, type: 'radiant' }]) : null;
  if (!heal && !save && !f.extra_action && !f.attacks && !f.marks_fate && !f.removes.length) return null;
  // What needs a hit first (Stunning Strike), or vibrations in someone (Quivering Palm).
  const only = f.vibrations === 'ends' ? vibrating(state, me.id) : f.after_hit_with ? (me.monk_hits ?? []).filter(({ unarmed }) => unarmed || f.after_hit_with === 'monk').map(({ on }) => on) : null;
  return {
    roll: save ? 'save' : 'none',
    ...(save ? { ability: save.ability, dc: save.dc, half: Boolean(save.damage?.half) } : {}),
    range: f.vibrations === 'ends' ? 10_000 : f.range ?? (f.target === 'self' ? 0 : 5),
    damage: save?.damage ? damageOf([{ dice: save.damage.dice, bonus: save.damage.bonus, type: save.damage.types?.[0] }]) : sears ?? { ...NOTHING },
    limited: f.uses !== null,
    ...(f.uses === FOCUS ? { share: f.cost / focusLeft(state, me) } : {}),
    ...(only ? { only } : {}),
    ...(heal ? { heal } : {}),
    ...(save?.conditions.length ? { conditions: save.conditions.map((condition) => ({ condition, rounds: save.rounds, ends_on_damage: save.ends_on.includes('damage'), ...(save.dazes ? { dazes: true } : {}), ...(save.repeats ? { repeat_save: true } : {}), ...(save.curse ? { repeat_save: true, curse: true } : {}) })) } : {}),
    ...(f.marks_fate ? { marks: ['fated'] } : {}),
    ...(f.area ? { area: f.area } : {}),
    ...(f.extra_action ? { extraAction: true } : {}),
    ...(f.attacks ? { grants: f.attacks } : {}),
    ...(f.many ? { everyone: true } : {}),
    ...(f.most ? { count: f.most, sight: true } : {}),
    ...(f.removes.length ? { removes: f.removes } : {}),
    ...(f.creature_types.length ? { creatureTypes: f.creature_types } : {}),
  };
}

const FOCUS = 'monk:focus-points';
/** What a character has left of something with a limit, and how much there is. Null without it. */
const poolOf = (state, me, name) => {
  const pool = sheetOf(state, me.character).play.uses.find(({ key }) => key === name);
  return pool ? { left: pool.max - pool.spent, max: pool.max } : null;
};
const focusLeft = (state, me) => poolOf(state, me, FOCUS)?.left ?? 0;
/** Whom someone has set Quivering Palm's vibrations in. */
const vibrating = (state, id) => state.encounter.marks.filter(({ kind, by }) => kind === 'vibrations' && by === id).map(({ on }) => on);

/** Reckless Attack shows: "Attack rolls against you have Advantage" (page 28). */
export const isReckless = (state, c) => c.character !== null && state.characters[c.character].state.active.includes('barbarian:reckless-attack');

/** What a member of a martial class has going for it on its turn, for the tactics. */
function martialPart(state, c) {
  if (c.character === null) return {};
  const { state: now } = state.characters[c.character];
  const marks = (...kinds) => state.encounter.masteries.filter(({ mastery, by }) => kinds.includes(mastery) && by === c.id).map(({ on }) => on);
  return {
    raging: now.active.includes('barbarian:rage'),
    // Without an attack or a Bonus Action it ends with the turn, until Persistent Rage (pages 28 and 29).
    rageGoesOn: c.extended || c.toggled_on.includes('barbarian:rage')
      || !sheetOf(state, c.character).toggles.some(({ key, extends_each_turn: extend }) => key === 'barbarian:rage' && extend),
    reckless: isReckless(state, c),
    steady: c.steady?.advantage === true,
    // Vex and Studied Attacks: Advantage on the next attack against these.
    sureOf: marks('vex', 'studied'),
    sapped: marks('sap'),
    isHidden: c.hidden !== null,
    focus: poolOf(state, c, FOCUS),
    rages: poolOf(state, c, 'barbarian:rage'),
    martialDie: average(viewOf(state, c.id).attacks.find(({ name }) => name === 'Unarmed Strike')?.damage_parts[0]?.dice).dice,
    vibrates: vibrating(state, c.id),
  };
}

/** How dangerous a creature looks, from 0 (a Bandit) to 6: roughly its Challenge Rating. */
export function looksOf(state, id) {
  const c = memberOf(state, id);
  const form = formOf(state, id);
  if (c.monster === null && !form) return [3, 6, 11, 17].filter((level) => viewOf(state, id).level >= level).length + 1;
  const { cr } = form ?? monsterOf(state, c);
  const [over, under = 1] = String(cr).split('/').map(Number);
  return [1 / 4, 1, 3, 5, 9, 13].filter((least) => over / under >= least).length;
}

/** Whose curses a creature is under. Everyone can see that. */
export const cursersOf = (state, id) => {
  const { conditions } = around(state).catalog;
  return state.encounter.effects.filter(({ target, condition }) => target === id && conditions[condition]?.curse).map(({ source }) => source);
};

/** The kind of creature it is, as anyone can see: "humanoid", "undead". */
export const kindOf = (state, id) => engine.creatureTypeOf(context(state), memberOf(state, id)).toLowerCase();

/**
 * What a creature could do with the action, Bonus Action and attacks it has left, wherever it
 * stood: one entry for each attack, spell and feature, without a target.
 */
export function abilitiesOf(state, who, listed, idOf) {
  const { economy } = listed;
  const pays = { action: economy.action, bonus_action: economy.bonus_action, attack: economy.action || economy.attacks_left > 0 || economy.extra_action.includes('attack'), free: true };
  const attacks = listed.attacks.filter(({ action }) => holdsWeapon(state, who, action));
  const groups = [['attack', attacks], ['spell', [...listed.spells, ...recoverable(state, memberOf(state, who), listed.spells)]], ['feature', listed.features], ['ability', listed.save_actions],
    ['spell', wieldsOf(state, memberOf(state, who))],
    ['feature', brewsToThrow(state, memberOf(state, who)).map((brew) => ({ ...brew, targets: { kind: 'area' } }))]];
  return groups.flatMap(([kind, entries]) =>
    entries.filter(({ cost }) => pays[cost]).flatMap(({ action, cost, label, targets, slot_levels: levels = [], uses }) => {
      if (uses && uses.left < 1) return [];
      if (kind === 'spell' && action.slot_level && levels.length === 0 && !uses) return [];
      if (kind === 'spell' && describesItself(around(state).catalog.spells[action.spell].mechanics)) return [];
      const spell = kind === 'spell' && around(state).catalog.spells[action.spell];
      if (action.free && cost === 'action' && !isWorthAUse(spell, mostOf(entries, action.free))) return [];
      // "On a turn, you can expend only one spell slot to cast a spell" (page 105).
      if (kind === 'spell' && action.slot_level && !action.free && memberOf(state, who).cast_this_turn?.slot) return [];
      // A spell with each slot that makes it stronger, the lowest first.
      const { upcast } = (kind === 'spell' && around(state).catalog.spells[action.spell].mechanics) || {};
      const higher = !uses && (upcast?.damage.length || upcast?.heal || upcast?.targets || upcast?.projectiles) ? levels.slice(1) : [];
      return [action, ...higher.map((level) => ({ ...action, slot_level: level }))].flatMap((way, i) => {
        const does = effectOf(state, way);
        if (!does) return [];
        const { target, targets: aimed, ...rest } = way;
        const id = idOf({ kind, action });
        return [{ id: i ? `${id}:slot-${way.slot_level}` : id, kind, cost, ...(kind === 'feature' ? { label } : {}), action: rest, aim: targets?.kind ?? 'self', does }];
      });
    }),
  );
}

/** The highest level of the spells that one use casts without a slot. */
const mostOf = (entries, use) => ({ most: Math.max(...entries.filter(({ action }) => action.free === use).map(({ action }) => action.slot_level)) });

/** The parts of a creature that only its own side knows. */
export function ownPart(state, id) {
  const view = viewOf(state, id);
  const c = memberOf(state, id);
  const { budgets, spent } = engine.moverOf(state.encounter, context(state), c);
  const traits = blockOf(state, c)?.traits ?? [];
  return {
    attacksPerAction: view.attacks_per_action,
    speed: Math.max(...Object.values(budgets)),
    moved: spent,
    used: { action: c.used.action, bonusAction: c.used.bonus_action, reaction: c.used.reaction },
    // With Haste, one more after the action is spent.
    attacksLeft: c.attacks_left || (c.used.action && engine.extraAction(state.encounter, c).includes('attack') ? 1 : 0),
    // Whether Death Ward still waits for the blow that would drop it.
    warded: c.character !== null && (state.characters[c.character].state.lasting ?? []).some(({ spell }) => around(state).catalog.spells[spell]?.mechanics?.lasts?.wards),
    ...martialPart(state, c),
    ...holyPart(state, c),
    disengaged: c.disengaged,
    // A familiar can't attack, but it can take the Help action (page 130).
    helper: Boolean(c.summon?.cannot_attack),
    // The spells that are on it already.
    under: [...new Set(state.encounter.marks.filter(({ on, modifier }) => on === id && modifier).map(({ label }) => label))],
    // Told by a Suggestion to leave.
    sent: isSentAway(state, id),
    packTactics: traits.some((trait) => trait.pack_tactics),
    // The Berserker's Bloodied Frenzy and the like.
    attackAdvantage: traits.find((trait) => trait.attack_advantage)?.attack_advantage ?? null,
    immunities: [...view.defenses.immunities],
    // The witch whose curses it hunts, as Crann does with Ill-Wishing.
    huntsFor: view.attacks.some((line) => line.hunts_cursed) ? c.summon?.by ?? null : null,
    // Who its Hunter's Mark or Hex is on, and the damage that adds to each hit.
    quarry: state.encounter.marks.filter(({ kind, by, damage }) => kind === 'quarry' && by === id && damage)
      .map(({ on, damage }) => ({ on, damage: average(damage.dice).dice })),
    strikes: c.summon?.cannot_attack ? [] : view.attacks.map((line) => {
      const { dice, flat } = damageOf(line.damage_parts);
      return {
        name: line.name, weapon: Boolean(line.weapon), melee: line.kind === 'melee', bonus: line.attack_bonus, damage: dice + flat,
        reach: line.reach ?? 0, range: line.range?.normal ?? 0, ability: line.ability ?? null,
      };
    }),
  };
}
