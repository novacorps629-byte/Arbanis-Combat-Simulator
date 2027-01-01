// What the options of a creature do, in numbers: the bonus or DC, the average damage or healing,
// the conditions and how far it reaches. It is what the creature's own sheet or stat block says,
// so nothing here depends on, or gives away, the AC, HP or saves of anyone else.

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { spaceSquares } from '../core/grid.js';
import { lightAt } from '../core/sight.js';
import { around, blockOf, castingFor, context, goesWith, isDead, isDown, memberOf, monsterOf, plain, viewOf } from './fight.js';
import { holdsWeapon, nicksAfter, readyHands } from './hands.js';
import { holyEffect, holyPart, isWorthAUse } from './holy.js';
import { inventoryOf, itemPowers, listedPowers } from './item-options.js';
import { fromDouble } from './double.js';
import { feetBetween, spaceOf } from './movement.js';
import { GRIPPED, attackChoices, beastOf, brewsToThrow, doseOf, heeds, recoverable, waitingFamiliar } from './more-options.js';
import { isCommanded, isSecond, laysAndSends, orderOf, sentAt, servantsOf, serviceOf } from './witch-two.js';
import { formOf } from './shapes.js';
import { isHighest } from './highest-options.js';
import { wieldEffect, wieldsOf } from './arcane-options.js';
import { highest, tricksFor, tricksOf } from './metamagic.js';
import { arbanisPart, stillToCome } from './arbanis-spells.js';
import { abilityEffect, hitEffect, isCase } from './monster-effects.js';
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
export const describesItself = (m) => Boolean(m?.force || m?.imbues || m?.heats_metal || m?.tends_plants || m?.zone?.moves_along || m?.zone?.plants || m?.zone?.bars_except || m?.summon
  || isHighest(m) || m?.zone?.seizes || m?.zone?.bites || m?.zone?.boosts || m?.zone?.passage || m?.compels || m?.unique === 'roots_reclaiming' || m?.modifiers?.some(({ enclosed }) => enclosed));
export const NOTHING = { dice: 0, flat: 0, types: [] };

/** One hit in this many shows a 20 on the d20, when two in three attacks hit. */
const HITS_FOR_A_20 = 13;

/**
 * Parts of damage together. A part that only counts sometimes is given on its own: with Advantage,
 * on someone cursed, or against certain kinds of creatures (`versus`, a Dragon Slayer's). `cases` has
 * what a stat block's attack does more, or less, on someone Grappled, after a charge and so on.
 */
function damageOf(parts = [], thrown = false) {
  const total = { ...NOTHING, types: [] };
  let withAdvantage = 0;
  let onCursed = 0;
  const against = [];
  const cases = {};
  for (const { dice, bonus = 0, type, when, versus = [], not_versus: spares = [], thrown: onlyThrown } of parts ?? []) {
    if (onlyThrown && !thrown) continue;
    const { dice: rolled, flat } = average(dice);
    if (versus.length || spares.length) {
      against.push({ versus, spares, damage: (rolled + flat + bonus) / (when === 'twenty' ? HITS_FOR_A_20 : 1) });
      continue;
    }
    if (when?.startsWith('unless_')) {
      // The usual damage, which the other part takes the place of.
      const name = when.slice(7);
      if (name === 'advantage') withAdvantage -= rolled + flat + bonus;
      else cases[name] = (cases[name] ?? 0) - rolled - flat - bonus;
    } else if (isCase(when)) {
      cases[when] = (cases[when] ?? 0) + rolled + flat + bonus;
      continue;
    }
    if (when === 'twenty') total.flat += (rolled + flat + bonus) / HITS_FOR_A_20;
    else if (when === 'advantage') withAdvantage += rolled + flat + bonus;
    else if (when === 'cursed') onCursed += rolled + flat + bonus;
    else {
      total.dice += rolled;
      total.flat += flat + bonus;
    }
    if (type && !total.types.includes(type)) total.types.push(type);
  }
  return { ...total, ...(withAdvantage ? { withAdvantage } : {}), ...(onCursed ? { onCursed } : {}), ...(against.length ? { against } : {}), ...(Object.keys(cases).length ? { cases } : {}) };
}

const sheetOf = (state, id) => {
  const { build, state: now } = state.characters[id];
  return engine.computePlaySheet(build, now, around(state).catalog);
};

/**
 * What an action does, or null when the rules only have its text.
 * @returns {{ lays?: string, roll: 'attack'|'save'|'none', bonus?: number, critical?: number, melee?: boolean,
 *   reach?: number, range?: number, long?: number, ability?: string, dc?: number, half?: boolean,
 *   damage: { dice: number, flat: number, types: string[], withAdvantage?: number, onCursed?: number },
 *   onMiss?: number, heal?: number, temporary?: number, conditions?: object[], modifiers?: object[], mark?: number,
 *   marks?: string[], count?: number, times?: number, area?: object, zone?: boolean,
 *   concentration?: boolean, level?: number, above?: number, limited?: boolean, creatureTypes?: string[],
 *   extraAction?: boolean, attack?: string, commands?: string[], weaponBonus?: number, removes?: string[],
 *   sleepless?: boolean, boost?: object, cures?: string[], slays?: boolean, summons?: number[],
 *   restores?: number, flies?: boolean, hastens?: boolean, reveals?: boolean, backfires?: number } | null}
 *   distances are in feet. The last line is what magic items do (item-options.js)
 */
/** Psychic Spells (Great Old One, P53): whether this Warlock spell can deal Psychic damage instead. */
export function turnsPsychic(state, me, spell) {
  const m = spell?.mechanics;
  // Hex deals its damage with each hit, and Hunger of Hadar some of it at the start of a turn.
  const dealt = [...(m?.damage ?? []), ...(m?.mark ? [m.mark] : []), ...(m?.zone?.starts ? [m.zone.starts] : [])];
  if (me.character === null || !(m?.damage?.length || m?.mark) || m.damage_types?.includes('psychic') || dealt.every(({ type }) => type === 'psychic')) return false;
  const sheet = sheetOf(state, me.character);
  return sheet.rules.includes('psychic_spells') && engine.isWarlocks(sheet, spell.id);
}
/** The damage types to choose from for a spell that has several. */
export const typesOf = (state, me, spell) => [...spell.mechanics.damage_types, ...(turnsPsychic(state, me, spell) ? ['psychic'] : [])];

export function effectOf(state, action) {
  const who = action.id;
  const me = memberOf(state, who);
  if (action.type === 'attack') {
    const does = attackEffect(viewOf(readyHands(state, action), who), action, () => ({ bitten: me.features_used, ...martialChoices(state, me, action), ...besideFirst(state, me, action) }), around(state).catalog);
    const attack = does && blockOf(state, me)?.actions.find(({ name, attack: strikes }) => strikes && name === action.attack)?.attack;
    return attack ? { ...does, ...hitEffect({ ...attack, name: action.attack }) } : does;
  }
  if (action.power !== undefined) return powerEffect(state, me, action);
  if (action.type === 'cast') return spellEffect(state, me, action);
  if (action.type === 'wield') return wieldEffect(state, me, action);
  if (action.type === 'feature' && me.character !== null) return featureEffect(state, me, action);
  if (action.type === 'use_item') {
    // A thrown brew does what its spell does, with a DC of its own.
    const { throws } = doseOf(state, me, action.item);
    const does = throws && spellEffect(state, me, { spell: throws.spell });
    return does ? { ...does, ...(does.roll === 'save' ? { dc: throws.dc } : {}), level: 0, limited: true } : null;
  }
  if (action.type === 'save_action') {
    const { save_actions: lines, legendary_actions: legendary } = viewOf(state, who);
    const line = (action.legendary && legendary.find(({ name }) => name === action.ability)?.save) || lines.find(({ name }) => name === action.ability);
    if (!line) return null;
    // Failing Breath (P38): Hit Points of its own, after the first use. A character in another form has no stat block here.
    const costs = me.monster !== null && monsterOf(state, me).actions.find(({ name }) => name === action.ability)?.costs_hp;
    const pays = costs && (me.daily_used[`uses:${action.ability}`] ?? 0) >= costs.free ? { pays: costs.hp } : {};
    return { ...abilityEffect(state, me, line, damageOf), ...pays };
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
    ...assassinPart(state, me),
    ...borrowedPart(state, me, action),
  };
}

/** Borrowed Life (half-lamp.json), as long as it can still be used this turn: what a Bite can draw. */
function borrowedPart(state, me, { attack }) {
  const { rules, attacks } = viewOf(state, me.id);
  if (!rules.includes('borrowed_life') || !attacks.some(({ name, unarmed }) => unarmed && name === attack)) return {};
  const { classes, play } = sheetOf(state, me.character);
  const use = play.uses.find(({ key }) => key.endsWith(`:${engine.BORROWED}`));
  if (!use || use.spent >= use.max || me.features_used.includes(engine.BORROWED)) return {};
  return { drains: 3.5 * engine.borrowedDice(classes.reduce((sum, { level }) => sum + level, 0)) };
}

/**
 * What the Assassin adds to a Sneak Attack: its Rogue level and Death Strike in the first round, and
 * the damage of Envenom Weapons (assassin.json).
 */
function assassinPart(state, me) {
  const { rules, proficiency_bonus: bonus, modifiers } = viewOf(state, me.id);
  const first = state.encounter.round === 1;
  return {
    ...(first && rules.includes('surprising_strikes') ? { ambush: sheetOf(state, me.character).classes.find(({ class_id: id }) => id === 'rogue').level } : {}),
    ...(first && rules.includes('death_strike') ? { deathStrike: 8 + bonus + modifiers.dex } : {}),
    ...(rules.includes('envenom_weapons') ? { envenoms: true } : {}),
  };
}

/** Whom a Cleave or Horde Breaker attack may be against: whoever is within 5 feet of the first (pages 61 and 90). */
function besideFirst(state, me, { attack, thrown = false, cleave, horde }) {
  const hits = cleave ? [me.cleave].filter(Boolean) : horde ? (me.horde ?? []).filter((x) => x.attack === attack && x.thrown === thrown) : null;
  if (!hits) return {};
  const firsts = hits.map(({ target }) => target);
  // A summoned creature that disappeared when it dropped still counts where it was.
  const near = hits.flatMap(({ target, at }) => {
    const first = memberOf(state, target);
    return first ? (first.position ? [spaceOf(state, target)] : []) : at ? [{ altitude: 0, ...at }] : [];
  });
  const beside = ({ id, position }) => id !== me.id && !firsts.includes(id) && position && !(horde && me.attacked_ids?.includes(id)) && near.some((space) => feetBetween(state, space, spaceOf(state, id)) <= 5);
  return { only: state.encounter.combatants.filter(beside).map(({ id }) => id) };
}

function attackEffect(view, { attack, thrown, light_extra: light, cleave, bonus, two_handed: twoHanded, from_image: image, riders = [] }, choices, catalog) {
  const line = view.attacks.find(({ name }) => name === attack);
  if (!line) return null;
  const parts = (light && line.light_extra_damage_parts) || (cleave && line.cleave_damage_parts)
    || (twoHanded && line.two_handed_damage_parts) || line.damage_parts;
  // A Blow from Elsewhere goes without a positive ability modifier.
  const less = image && line.ability ? Math.max(0, view.modifiers[line.ability]) : 0;
  const melee = line.kind === 'melee' && !thrown;
  const { used = [], ambush = 0, bitten = [], ...chosen } = choices();
  const bites = (line.on_hit ?? []).filter(({ name, sunders }) => sunders && !bitten.includes(`hit:${name}`));
  const usable = line.riders.filter(({ id }) => !used.includes(id));
  const damage = damageOf([...parts.map((part, i) => (less && !i && part.dice !== null ? { ...part, bonus: part.bonus - less } : part)), ...line.riders.filter(({ id }) => riders.some(({ rider }) => rider === id)).map(({ dice, bonus: flat }) => ({ dice, bonus: flat }))], thrown);
  return {
    roll: 'attack', attack, bonus: line.attack_bonus, critical: view.critical_hit_on, melee, damage,
    ...(melee ? { reach: (bonus && line.bonus_attack) || (line.reach ?? 5) } : { range: line.range?.normal ?? 0, long: line.range?.long ?? 0 }),
    ...(line.mastery === 'Graze' && line.ability ? { onMiss: Math.max(0, view.modifiers[line.ability]) } : {}),
    // Its own gear gives it Disadvantage: too heavy a weapon, or armor it isn't trained with.
    ...(line.too_heavy || (view.untrained_armor && ['str', 'dex'].includes(line.ability)) ? { tooHeavy: true } : {}),
    // What water does to it (page 16).
    ...(engine.isWeaponAttack(catalog, line) ? { weapon: line.damage_type === 'piercing' ? 'piercing' : 'other' } : {}),
    // Extra damage it may ask for, such as Colossus Slayer or Sneak Attack.
    ability: line.ability,
    ...(line.pact_weapon ? { pact: true } : {}),
    ...chosen,
    ...(usable.length ? {
      riders: usable.map((r) => ({
        id: r.id, damage: average(r.dice).dice + average(r.dice).flat + r.bonus, needs: r.requires, types: typeof r.type === 'string' ? [] : r.type,
        ...(ambush && r.id === 'sneak-attack' ? { ambush } : {}),
      })),
    } : {}),
    ...(line.two_handed_damage_parts && melee && !twoHanded ? { twoHanded: damageOf(line.two_handed_damage_parts) } : {}),
    ...(line.mastery ? { mastery: line.mastery.toLowerCase() } : {}),
    // Bite Through: once on each of its turns, and best on someone who will be attacked again.
    ...(bites.length ? { also: bites.map(({ name }) => ({ id: name, modifiers: [{ ac: -1 }] })) } : {}),
  };
}

/**
 * What a spell does. Cast from an item, `from` has the item's numbers: the attack bonus, the save
 * DC and the level it is cast at.
 */
function spellEffect(state, me, { spell: id, slot_level: slot, pact, loan, via, free, metamagic, wish, choice }, from = null) {
  const { catalog } = around(state);
  const spell = catalog.spells[id];
  // Wish casts it at its own level, for a level 9 slot.
  if (wish) {
    const does = spellEffect(state, me, { spell: id, slot_level: spell.level, via });
    return does && { ...does, level: 9, above: 0 };
  }
  const m = spell?.mechanics;
  if (!m) return null;
  const view = viewOf(state, me.id);
  const casting = from?.casting ?? view.spellcasting.find((line) => line.source === via) ?? castingFor(state, me.id, spell);
  const level = from?.level ?? slot ?? spell.level;
  const above = Math.max(0, level - spell.level);
  // What needs a place, or a spell to end, comes with its options (spell-options.js).
  if (m.wall || m.teleports || m.dispels || m.revives || m.shapes || isHighest(m) || m.unique === 'roots_reclaiming' || m.forms || m.weapon_attack || m.zone?.image || m.zone?.ram) return null;
  // A smite is cast "immediately after hitting a target with a Melee weapon", so only for that hit.
  const hit = m.after_hit ? me.last_hit : null;
  // Whoever was called is gone at once when that hit takes it to 0 Hit Points.
  if (m.after_hit && !(hit?.melee && memberOf(state, hit.target))) return null;
  // Nor what needs a place that holy.js finds.
  const holy = holyEffect(state, me, spell, { free, above, casting });
  if (!holy) return null;
  const casts = free && me.character !== null ? sheetOf(state, me.character)?.limited_uses.find(({ key }) => key === free)?.casts : null;
  const cantrip = spell.level === 0 && m.cantrip_scaling ? 1 + [5, 11, 17].filter((at) => (casting.casterLevel ?? view.level) >= at).length : 1;

  // Potent Cantrip: a cantrip that misses, or is saved against, still does half its damage.
  const potent = spell.level === 0 && view.rules.includes('potent_cantrip');
  const damage = damageOf(m.damage.map((part) => ({ ...part, bonus: part.bonus + (part.add_modifier ? casting.modifier ?? 0 : 0) })));
  if (m.cantrip_scaling === 'dice') damage.dice *= cantrip;
  // Agonizing Blast, Potent Spellcasting, Empowered Evocation: more damage from the caster's own spells (P28).
  const more = from || !m.damage.length ? [] : (view.spell_damage ?? []).filter((x) => (!x.cantrip || spell.level === 0) && (x.list === null || spell.lists.includes(x.list) || x.also?.includes(id))
    && (x.school === null || spell.school.toLowerCase() === x.school) && (x.damage_type === null || damage.types.includes(x.damage_type)) && (x.spell == null || x.spell === id));
  // What only one of the damage rolls gets is shared out over the rays.
  const rolls = m.projectiles ? m.projectiles.count + above * m.projectiles.upcast : m.cantrip_scaling === 'beams' ? cantrip : 1;
  for (const { bonus, dice, one_roll: once } of more) {
    damage.flat += (bonus ?? 0) / (once ? rolls : 1);
    if (dice) damage.dice += average(dice).dice / (once ? rolls : 1);
  }
  for (const part of m.upcast?.damage ?? []) damage.dice += above * average(part.dice).dice;
  // Witchfire: the first higher slot level adds more than each one after it.
  const first = above ? m.upcast?.first : undefined;
  for (const part of first?.damage ?? []) damage.dice += average(part.dice).dice;
  const tricks = from ? {} : tricksFor(state, me, spell, level, metamagic);
  if (tricks.overchannel) damage.dice *= highest(m.damage);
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
  // Prismatic Spray: 12d6 of five of its eight rays, and the eighth is two others (page 154).
  if (m.unique === 'prismatic_spray') Object.assign(damage, { dice: 42 * (5 / 8 + (2 / 8) * (5 / 7)), types: ['fire', 'acid', 'lightning', 'poison', 'cold'] });
  // Storm of Vengeance: thunder now, then acid, lightning and hail, if it lasts that long (page 165).
  if (m.unique === 'storm') damage.dice = 7 + 0.7 * (14 + 25 + 7);
  // Power Word Heal gives back everything.
  const heal = (m.restores && 1000) || m.heal && average(m.heal.dice).dice + (m.heal.bonus ?? 0) + above * (average(m.upcast?.heal).dice + (m.heal.upcast ?? 0)) + (m.heal.add_modifier ? casting.modifier ?? 0 : 0) + disciple;
  const mark = m.mark && average(m.mark.dice).dice;
  const temporary = m.temp_hp
    ? (free && me.character !== null && sheetOf(state, me.character)?.limited_uses.find((u) => u.key === free)?.casts?.max_dice
      ? parseDice(m.temp_hp.dice).groups.reduce((sum, { count, sides }) => sum + count * sides, 0) + (m.temp_hp.bonus ?? 0)
      : average(m.temp_hp.dice).dice + (m.temp_hp.bonus ?? 0) + above * (m.temp_hp.upcast ?? 0))
    : 0;
  const works = damage.dice + damage.flat > 0 || heal || temporary || m.pushes || mark || m.conditions.length || m.modifiers?.length || m.zone || m.on_hit.length || m.on_failed_save.length || m.projectiles
    || m.commands || m.weapon_bonus || m.removes || m.grants || m.lasts?.wards || m.carries || holy.removes
    || m.drags || m.crowns || m.power_word || m.unique || m.cures || m.rests || m.slays || m.restores_slot || m.makes_slot || (from && m.summon);
  if (!works) return null;
  // "Choose a Humanoid that you can see within range."
  const only = /^(?:Choose|You attempt to \w+) (?:a|one) (Humanoid|Beast|Undead|Construct)\b/.exec(spell.description)?.[1];
  const feet = m.again?.around ?? m.within ?? (Number(/^(\d+)/.exec(spell.range)?.[1]) || (spell.range === 'Touch' || m.attack === 'melee' ? 5 : 0)) + (m.force?.reach ?? 0);
  // Improved Elemental Fury (page 43) and Eldritch Spear (page 73).
  const farther = (feet >= 10 && engine.reachesFar(view, spell) ? 300 : 0) + engine.spellRangeBonus(context(state), me, spell);
  return {
    roll: m.attack ? 'attack' : m.save ? 'save' : 'none',
    ...(m.modifiers?.length || m.weapon_bonus ? { lays: spell.name } : {}),
    // Magic Weapon "ends early if you cast it again": who has it from this caster already (P28).
    ...(m.weapon_bonus ? { endsOn: state.encounter.marks.filter(({ by, label, modifier }) => modifier && by === me.id && label === spell.name).map(({ on }) => on) } : {}),
    // "ends early if the dryad casts the spell again": whom it would let go of.
    ...(via && me.monster !== null && castsOf(state, me.id, via)?.spells.some((x) => x.spell === id && x.note.includes('casts the spell again'))
      ? { letsGo: state.encounter.marks.filter(({ by, label }) => by === me.id && label === spell.name).map(({ on }) => on) } : {}),
    ...(m.attack ? { bonus: casting.attack_bonus ?? 0, critical: 20, melee: m.attack === 'melee', ...(potent ? { onMiss: (damage.dice + damage.flat) / 2 } : {}) } : {}),
    ...(m.save ? { ability: m.save.ability, dc: casting.save_dc ?? 10, half: potent || m.save.on_success === 'half', ...(m.save.grounded ? { grounded: true } : {}) } : {}),
    range: hit ? 10_000 : (feet + farther) * (metamagic?.option === 'distant' ? 2 : 1),
    damage,
    ...tricks,
    level,
    ...(above ? { above } : {}),
    // What the Ledger-Keeper lends costs no slot, and Hit Points later on: a turn's interest comes first.
    ...(loan ? { points: true, pays: (engine.LOANS.spell.opens + 1) * view.proficiency_bonus } : pact ? { pactSlot: true } : {}),
    // The first Command of a Mantle of Majesty is what it concentrates on from then on.
    concentration: (spell.concentration && !casts?.blessed) || Boolean(free?.endsWith(':mantle-command') && state.characters[me.character].state.concentration !== 'Mantle of Majesty'),
    ...witheringCost(state, me, free),
    // It has one already: a second only ends the first, which can still move and strike (P35).
    ...((casts?.blessed || m.force?.moves) && isUp(state, me, spell) ? { useless: true } : {}),
    ...(m.again || m.zone?.moves_along || m.quick || (m.force && m.attack && spell.concentration && !m.acts) ? { keeps: m.again?.economy === 'action' ? 'action' : 'free' } : {}),
    sight: /you can see/.test(spell.description),
    ...(heal ? { heal } : {}),
    ...(temporary ? { temporary } : {}),
    ...(m.half_on_miss ? { onMiss: splash } : {}),
    ...(m.damage_types?.length ? { choices: typesOf(state, me, spell) } : turnsPsychic(state, me, spell) ? { minds: true } : {}),
    ...(m.pushes ? { pushes: m.pushes } : {}),
    ...(m.drags ? { drags: m.drags } : {}),
    ...(m.grips ? { conditions: [GRIPPED] } : {}),
    ...(m.crowns ? { crowns: true } : {}),
    // Charm Person: "It does so with Advantage if you or your allies are fighting it."
    ...(m.save?.advantage_in_fight ? { wary: true } : {}),
    ...(mark ? { mark } : {}),
    // Stinking Cloud takes the action too, and does it again for whoever stays in it (page 165).
    ...(m.conditions.length ? { conditions: m.zone?.on_fail.includes('no_actions') ? m.conditions.map((x) => ({ ...x, until: null, repeat_save: true, idles: true })) : m.zone?.on_fail.length ? m.conditions.map((x) => ({ ...x, repeat_save: true })) : m.conditions } : {}),
    ...(m.zone?.on_fail.includes('lose_concentration') ? { breaks: true } : {}),
    ...(m.dominates ? { dominates: true } : {}),
    // Ascendant Step lifts nobody but the Warlock (page 72), so it takes no enemy off its feet (P28).
    ...(m.levitates ? casts?.self_only ? { useless: true } : { conditions: [{ condition: 'aloft' }] } : {}),
    ...(m.carries ? { conditions: [{ condition: 'restrained', until: true }] } : {}),
    // Feign Death: nobody who still has a turn to take wants to be Incapacitated (P35).
    ...(m.grants?.condition === 'feigned-death' ? { useless: true } : {}),
    ...(m.grants?.condition === 'invisible' ? { hides: true, ...(m.grants.ends_on_acting ? {} : { unseen: true }) } : {}),
    ...(m.lasts?.wards ? { wards: true } : {}),
    ...(m.modifiers?.length ? { modifiers: m.modifiers } : {}),
    ...(m.on_hit.length || m.on_failed_save.length ? { marks: [...m.on_hit, ...m.on_failed_save] } : {}),
    ...(m.targets ? { count: m.targets + above * (m.upcast?.targets ?? 0) } : {}),
    ...(m.projectiles ? { times: m.projectiles.count + above * m.projectiles.upcast } : m.cantrip_scaling === 'beams' ? { times: cantrip } : {}),
    ...(m.area && !m.force ? { area: { ...m.area, size: m.area.size + above * (m.upcast?.area ?? 0) + (first?.area ?? 0) } } : {}),
    ...(m.includes_self ? { onSelf: true } : {}),
    ...uniquePart(m),
    ...arbanisPart(m, { above, dc: casting.save_dc ?? 10, choice }),
    ...(m.zone ? { zone: true, ...(m.zone.halts ? { halts: true } : {}) } : {}),
    // Hunger of Hadar hurts whoever starts a turn in it, without a save.
    ...(m.zone?.starts ? { starts: average(m.zone.starts.dice).dice } : {}),
    // A smite comes right after the hit it is for.
    ...(hit ? { smites: true, only: [hit.target] } : {}),
    // Command, Magic Weapon, and the conditions that Lesser Restoration ends.
    ...(m.commands ? { commands: m.commands } : {}),
    ...(m.bolts ? { bolts: true } : {}),
    ...(m.weapon_bonus ? { weaponBonus: m.weapon_bonus.filter((step) => step.level <= level).at(-1)?.bonus ?? 0 } : {}),
    ...(m.removes ? { removes: m.removes } : {}),
    // Those who never sleep, or are immune to Exhaustion, always save against it.
    ...(m.save?.sleepless_succeed ? { sleepless: true } : {}),
    ...(only ? { creatureTypes: [only.toLowerCase()] } : m.only_types?.length ? { creatureTypes: m.only_types.map((type) => type.toLowerCase()) } : {}),
    ...holy,
    ...pointsFor(state, me, spell, free, level),
    ...(from ? itemPart(state, me, m, above) : {}),
  };
}

const isUp = ({ encounter: { zones, marks } }, me, { name }) => [...zones, ...marks].some(({ by, label }) => by === me.id && label === name);

/** Withering takes twice her witch level off her Hit Points, for three Long Rests or from level 20 one (P35). */
export function witheringCost(state, me, free) {
  if (!free || me.character === null || !sheetOf(state, me.character)?.limited_uses.find(({ key }) => key === free)?.casts?.withers) return null;
  const level = witchLevelOf(state, me);
  return { level: 0, backfires: 2 * level, withers: level >= 20 ? 1 : 3 };
}
const witchLevelOf = (state, me) => engine.computePlaySheet(state.characters[me.character].build, state.characters[me.character].state, around(state).catalog).classes.find(({ class_id: id }) => id === 'witch' || id === 'witch-2')?.level ?? 0;

/** What the spells of levels 6 to 9 do that no other spell does (highest-spells.ts in the engine). */
function uniquePart(m) {
  const { most, effect, dice } = { ...m.power_word };
  return {
    ...(m.power_word ? { heeds: { word: effect, most, damage: average(dice).dice } } : {}),
    ...(m.chains ? { chains: m.chains } : {}),
    ...(m.unique === 'maze' ? { conditions: [{ condition: 'gone' }] } : {}),
    ...(m.unique === 'earthquake' ? { conditions: [{ condition: 'prone', repeat_save: true }], breaks: true } : {}),
    ...(m.unique === 'reverse_gravity' ? { roll: 'none', conditions: [{ condition: 'aloft' }] } : {}),
    ...(m.unique === 'prismatic_spray' ? { half: true, conditions: [{ condition: 'restrained' }] } : {}),
    // The bead explodes a turn later at the soonest, when they may be somewhere else.
    ...(m.unique === 'delayed_blast' ? { waits: true } : {}),
  };
}

/** A spell that is cast with points instead of a slot (Weird Words): how much of them it takes. */
function pointsFor(state, me, spell, free, level) {
  const use = free && sheetOf(state, me.character).limited_uses.find(({ key }) => key === free);
  if (use?.casts?.points) {
    // Sorcery Points, as many as the spell's level (Psionic Sorcery).
    const pool = sheetOf(state, me.character).play.uses.find(({ key }) => key.endsWith(`:${use.casts.points}`));
    return { points: true, limited: true, share: level / Math.max(1, pool.max - pool.spent) };
  }
  if (!use?.casts?.costs) return {};
  return { points: true, limited: true, ...(free.endsWith(':focus-points') ? { words: true } : {}), share: engine.usesFor(use.casts, spell, level) / Math.max(1, poolOf(state, me, free).left) };
}

/** What only the powers of magic items do. */
function itemPart(state, me, m, above) {
  const strong = Math.max(0, ...(m.modifiers ?? []).map(({ strength = 0 }) => strength));
  // A Potion of Giant Strength adds to the attack rolls and the damage of whoever drinks it.
  const stronger = Math.max(0, Math.floor((strong - 10) / 2) - viewOf(state, me.id).modifiers.str);
  const { slots = [] } = m.restores_slot ? { slots: sheetOf(state, me.character)?.play.spell_slots } : {};
  const spent = m.makes_slot ? 1 + above : Math.max(0, ...slots.filter((slot) => slot.spent > (slot.committed ?? 0) && slot.level <= m.restores_slot).map(({ level }) => level));
  return {
    ...(m.cures || m.rests ? { cures: [...(m.cures ?? []), ...(m.rests ? ['exhaustion'] : [])] } : {}),
    ...(m.slays ? { slays: true, damage: { ...NOTHING, dice: average(m.slays.dice).dice } } : {}),
    ...(m.summon ? { summons: summoned(state, m.summon, above) } : {}),
    ...(spent ? { restores: spent } : {}),
    ...(strong ? { boost: { hit: stronger, damage: stronger, melee: true, own: true } } : {}),
    ...(m.modifiers?.some(({ speeds }) => speeds?.fly) ? { flies: true } : {}),
  };
}

/** How dangerous what is called looks, one number for each creature that comes. */
function summoned(state, { forms = [], count = 1, count_per_level: each = 0, random }, above) {
  const { monsters } = around(state).catalog;
  const looks = forms.filter(({ monster }) => monsters[monster]).map(({ monster }) => looksOfRating(monsters[monster].cr));
  if (!looks.length) return [];
  const usual = random ? Math.round(looks.reduce((sum, x) => sum + x, 0) / looks.length) : looks[0];
  return Array(count + above * each).fill(usual);
}

/**
 * What a magic item's power does (SRD pages 204 to 253). One that switches something on, such as a
 * Flame Tongue's flames, does nothing by itself, so what it adds to the attacks after it counts.
 */
function powerEffect(state, me, action) {
  const found = itemPowers(state, me.id).find(({ instance, power }) => instance.id === action.item && power.id === action.power);
  if (!found) return null;
  const { power, spell } = found;
  if (power.recalls) return recalled(state, me, found);
  if (!spell) return found.on ? null : switchEffect(state, me, found);
  // Its table is mostly small surprises, some of them unpleasant (page 251).
  if (power.wonders) return { ...itemCost(state, me, action, {}), name: spell.name, roll: 'save', ability: 'dex', dc: power.dc, half: true, range: 120, area: { ...spell.mechanics.area }, damage: { dice: 6, flat: 0, types: ['fire'] } };
  const extra = Math.max(0, (action.charges ?? power.cost) - power.cost);
  const casting = itemCasting(state, me.id, power, found.item.magic.category === 'scroll');
  const { aura, clear_to_caster: isClear } = spell.mechanics.zone ?? {};
  if (aura || isClear) {
    const does = aroundItself(state, me, spell);
    return does && { ...itemCost(state, me, action, does), name: spell.name };
  }
  const does = spellEffect(state, me, { spell: spell.id }, { casting, level: Math.max(spell.level, power.level ?? 0) + extra });
  if (!does) return null;
  return { ...itemCost(state, me, action, does), name: spell.name };
}

/** Staff of the Python (page 247): the snake that turns back into the staff, before it dies and breaks it. */
function recalled(state, me, { instance, power }) {
  const snake = state.encounter.combatants.find(({ summon }) => summon?.by === me.id && summon.source === `${instance.item}--${power.recalls}`);
  return snake ? { roll: 'none', range: 0, damage: { ...NOTHING }, recalls: snake.id } : null;
}

/** What an item puts around its holder: a planted Rod of Alertness, or a Staff of Swarming Insects' cloud. */
function aroundItself(state, me, { mechanics: { area, zone } }) {
  const { encounter } = state;
  const friends = encounter.combatants.filter((x) => x.side === me.side && x.position && !isDown(state, x));
  const within = (feet) => friends.filter(({ id }) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, id)) <= feet);
  const plain = { roll: 'none', range: 0, damage: { ...NOTHING } };
  if (zone.aura) return { ...plain, parts: within(area.size).map(({ id }) => ({ target: id, does: { ...plain, modifiers: [zone.aura.modifier] } })) };
  // Friends beside it couldn't see a thing, and one cloud is enough.
  const isClear = within(area.size + 5).every((x) => x === me) && !encounter.zones.some((z) => z.clear_to_caster && z.by === me.id);
  return isClear ? { ...plain, parts: [{ target: me.id, does: { ...plain, unseen: true } }] } : null;
}

/**
 * What a use of an item's power costs, instead of the slot that its spell would take. Charges that come
 * back every day are cheaper than slots of the same level, but not when few are left (`charge`), and a
 * scroll is gone for good.
 */
export function itemCost(state, me, action, { level: _level, above: _above, limited: _limited, ...does }) {
  const { power, spell, item, charges: [least] } = itemPowers(state, me.id).find(({ instance, power: { id } }) => instance.id === action.item && id === action.power);
  const paid = action.charges ?? power.cost;
  const extra = Math.max(0, paid - (least ?? power.cost));
  // A planted verse has its spell slot behind it already, but it does wait for a good moment.
  if (item.magic.category === 'verse') return { ...does, level: 0, above: 0, limited: false, charge: { level: power.level, share: 0.5 } };
  const { charges_left: left, magic } = item;
  const { backfires, breaks } = power;
  const isSpent = power.cost > 0 || power.uses !== undefined || power.uses_up || magic.consumable;
  const written = magic.category === 'scroll' && spell.level > 0;
  // An effect of its own counts as a spell of level 2, or of the charges it takes.
  const cast = power.spell ? Math.max(spell.level, power.level ?? 0) + extra : Math.max(2, paid);
  const charge = magic.regains && paid > 0 && left ? { level: cast, share: paid / left, ...(magic.last_charge && paid >= left ? { last: true } : {}) } : written ? { level: spell.level, gone: true } : null;
  return {
    ...does, level: 0, above: extra && !charge ? extra * 0.3 : 0, limited: Boolean(isSpent && !charge),
    ...(charge ? { charge } : {}),
    ...(written ? { works: readsWell(state, me, spell) } : {}),
    ...(backfires ? { backfires: (backfires.chance / 100) * average(backfires.dice).dice } : {}),
    // Retributive Strike (page 245): half the time its user takes 16 Force damage for each charge.
    ...(breaks ? { backfires: 8 * left, damage: { dice: 0, flat: breaks * left, types: ['force'] } } : {}),
  };
}

/**
 * How likely a creature is to get a spell off a scroll: surely, or with a check of DC 10 plus the
 * spell's level when that is higher than it can cast (page 245; Use Magic Device, page 64).
 */
function readsWell(state, me, { level, lists }) {
  const view = viewOf(state, me.id);
  const [own] = [...view.spellcasting].sort((a, b) => b.save_dc - a.save_dc);
  const { classes } = engine.carrierOf(context(state), me);
  const thief = view.rules.includes('use_magic_device') && !(own && lists.some((list) => classes.includes(list)));
  const { spells } = around(state).catalog;
  let most = 1;
  if (!thief && me.character !== null) {
    const { play } = sheetOf(state, me.character);
    most = Math.max(0, ...play.spell_slots.map((slot) => slot.level), play.pact_magic?.slot_level ?? 0);
  } else if (!thief) most = Math.max(0, ...engine.monsterSpells(monsterOf(state, me)).map((line) => spells[line.spell]?.level ?? 0));
  if (level <= most) return 1;
  const bonus = thief ? view.skills.arcana ?? view.modifiers.int : view.ability_checks[own?.ability ?? 'int'];
  return Math.min(1, Math.max(0, (21 - (10 + level - bonus)) / 20));
}

/** Reflect Enchantment (Staff of Charming, page 245): what the spell would do to whoever cast it. */
export function castBack(state, who, { spell, level }) {
  const me = memberOf(state, who);
  const found = itemPowers(state, who).find(({ power, blocked }) => power.reacts === 'reflect_enchantment' && !blocked);
  const does = found && spellEffect(state, me, { spell }, { casting: { ...itemCasting(state, who, found.power), casterLevel: undefined }, level });
  if (!does) return null;
  const { charges_left: left } = found.item;
  return { ...does, level: 0, above: 0, charge: { level: 1, share: 1 / left, ...(left === 1 ? { last: true } : {}) } };
}

/**
 * What the powers of a weapon would do more for a hit that has just been made (Staff of Striking), by
 * the id of each answer, with what it costs.
 */
export function hitPowers(state, who, target) {
  const me = memberOf(state, who);
  const isCritical = me.last_hit?.target === target && me.last_hit.critical;
  const { altitude = 0 } = memberOf(state, target);
  const found = {};
  for (const { power, item, charges } of itemPowers(state, who).filter((x) => x.power.reacts === 'hit' && !x.blocked)) {
    for (const n of charges) {
      const effects = item.magic.on_hit.filter((hit) => hit.power === power.id).flatMap(({ dice, bonus, type, save, flying }) => [
        ...(dice ? [{ roll: 'none', range: 10_000, damage: { dice: average(dice).dice * Math.max(1, n) * (isCritical ? 2 : 1), flat: bonus, types: [type] } }] : []),
        ...(save ? [{
          roll: 'save', ability: save.ability, dc: save.dc, range: 10_000, half: Boolean(save.damage?.half),
          damage: save.damage ? { dice: average(save.damage.dice).dice, flat: 0, types: [save.damage.type] } : { ...NOTHING },
          // Whoever is brought down takes 1d6 for each 10 feet, and lands Prone (Bring It Down).
          ...(flying && altitude >= 10 ? { damage: { dice: 3.5 * Math.min(20, Math.floor(altitude / 10)), flat: 0, types: ['bludgeoning'] }, conditions: [{ condition: 'prone' }] } : {}),
          ...(save.conditions.length ? { conditions: save.conditions.map((condition) => ({ condition, repeat_save: save.repeats, ...(save.rounds ? {} : { until: 'end_of_your_next_turn' }) })) } : {}),
        }] : []),
      ]);
      const cost = n > 0 && item.magic.regains ? { charge: { level: n, share: n / item.charges_left } } : power.uses === undefined && power.cost === 0 && power.economy === 'free' ? { free: true } : { limited: true };
      found[power.cost ? `${power.id}:${n}` : power.id] = { effects, cost };
    }
  }
  return found;
}

/** The attack bonus and save DC of an item's power: the item's own, or its holder's (page 205). */
export function itemCasting(state, id, power, scroll = false) {
  const view = viewOf(state, id);
  const [own] = [...view.spellcasting].sort((a, b) => b.save_dc - a.save_dc);
  const plain = view.proficiency_bonus;
  return {
    save_dc: power.dc ?? own?.save_dc ?? 8 + plain,
    attack_bonus: power.attack_bonus ?? (power.attack_ability ? view.modifiers[power.attack_ability] + plain : own?.attack_bonus ?? plain),
    // Use Magic Device reads any scroll with Intelligence (page 64).
    modifier: scroll && view.rules.includes('use_magic_device') ? view.modifiers.int : power.modifier ?? own?.modifier ?? 0,
    // A cantrip from an item is "cast at the lowest possible … caster level" (page 206).
    casterLevel: 1,
  };
}

/** What switching on one of an item's powers changes, or null when the tactics can't use it. */
function switchEffect(state, me, { item, power, toggle }) {
  const { magic } = item;
  const { attacks } = viewOf(state, me.id);
  const kind = magic.variants.find(({ id }) => id === item.variant);
  const { grants = {}, ends_at_turn_start: brief } = [magic.grants, kind?.grants].flatMap((x) => x?.toggles ?? []).find(({ id }) => id === power.toggles) ?? {};
  const does = { roll: 'none', range: 0, damage: { ...NOTHING }, limited: power.cost > 0 || power.uses !== undefined };
  const hits = magic.on_hit?.filter((hit) => hit.while_active === power.toggles) ?? [];
  const names = attacks.filter((line) => line.item === item.id).map(({ name }) => name);
  const [bestOf, value] = [(list) => Math.max(0, ...list), (line, parts) => { const { dice, flat } = damageOf(parts ?? line.damage_parts); return dice + flat; }];
  if (hits.length && names.length) {
    const sum = (key) => hits.reduce((total, hit) => total + hit[key], 0);
    // The Dagger of Venom's poison is gone after one hit, and a save may stop it.
    const once = hits.some((hit) => hit.ends_toggle);
    const saved = hits.reduce((total, { save }) => total + (save?.damage ? average(save.damage.dice).dice / 2 : 0), 0);
    does.boost = { weapons: names, hit: sum('attack'), damage: sum('bonus') + hits.reduce((total, hit) => total + average(hit.dice).dice, 0) + saved, ...(once ? { once } : brief ? { brief } : {}) };
  }
  const riders = (grants.damage_riders ?? []).reduce((sum, { damage }) => sum + average(damage).dice + average(damage).flat, 0);
  if (riders) does.boost = { hit: 0, damage: riders };
  // What is only fire does less to those who shrug that off.
  const typed = typeOf(hits);
  if (does.boost && typed) does.boost.typed = typed;
  if (magic.shifts?.[power.toggles]) does.boost = shiftedTo(state, me, item, power.toggles, names);
  const effect = (target) => (grants.effects ?? []).find((x) => x.target === target)?.value ?? 0;
  if (effect('ac')) does.modifiers = [{ ac: effect('ac'), ...(brief ? { until: 'start_of_your_next_turn' } : {}) }];
  if (effect('speed.fly')) does.flies = true;
  if (effect('truesight')) does.reveals = true;
  if (grants.rules?.includes('quick_heels')) does.hastens = true;
  // An Animated Shield leaves both hands free for a heavier weapon.
  if (magic.base?.kind === 'shield' && toggle) {
    const both = bestOf(attacks.filter((x) => x.weapon && (x.two_handed_damage_parts || x.properties.includes('two-handed'))).map((x) => value(x, x.two_handed_damage_parts ?? x.damage_parts)));
    const one = bestOf(attacks.filter((x) => x.weapon && !x.properties.includes('two-handed')).map((x) => value(x)));
    if (both > one) does.boost = { hit: 0, damage: both - one };
  }
  return does.boost || does.modifiers || does.flies || does.reveals || does.hastens ? does : null;
}

/** The extra dice of a weapon that is switched on, when they are all of one damage type. */
function typeOf(hits) {
  const [first, ...others] = hits.filter(({ dice }) => dice);
  if (!first || others.some(({ type }) => type !== first.type)) return null;
  return { type: first.type, damage: [first, ...others].reduce((total, { dice }) => total + average(dice).dice, 0) };
}

/** Rod of Lordly Might (page 241): the difference between the weapon it is now and the one it would be. */
function shiftedTo(state, me, { id, magic }, toggle, weapons) {
  const { active } = engine.carrierOf(context(state), me);
  const { weapons: known } = around(state).catalog;
  const form = (name) => {
    const weapon = known[name ? magic.shifts[name] : magic.base.ids[0]];
    const hits = magic.on_hit.filter((hit) => name && hit.while_active === name);
    const typed = typeOf(hits);
    const more = typed?.damage ?? 0;
    return { hit: hits.reduce((total, { attack }) => total + attack, 0), more, type: typed?.type, damage: average(weapon.damage).dice + more + hits.reduce((total, { bonus }) => total + bonus, 0), far: weapon.properties.includes('thrown') };
  };
  const now = form(Object.keys(magic.shifts).find((name) => active.includes(`item:${id}:${name}`)));
  const then = form(toggle);
  const type = then.type ?? now.type;
  return {
    weapons, hit: then.hit - now.hit, damage: then.damage - now.damage,
    ...(type ? { typed: { type, damage: then.more - now.more } } : {}),
    ...(then.far && !now.far ? { thrown: true } : {}),
  };
}

export function featureEffect(state, me, { feature, familiar, attack: famAttack }) {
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
  const sheet = sheetOf(state, me.character);
  if (f.subclass && f.subclass !== 'radiance_of_the_dawn') return subclassEffect(state, me, f, sheet);
  if (f.eldritch_smite) {
    const slot = sheet.play.pact_magic?.slot_level ?? 1;
    return {
      roll: 'none', range: 10_000, limited: true,
      damage: { dice: (1 + slot) * 4.5, flat: 0, types: ['force'] },
      conditions: [{ condition: 'prone' }],
      only: (me.pact_hits ?? []).map(({ on }) => on),
    };
  }
  if (f.lifedrinker) {
    return {
      roll: 'none', range: 10_000, limited: false,
      damage: { dice: 3.5, flat: 0, types: ['necrotic'] },
      only: (me.pact_hits ?? []).map(({ on }) => on),
    };
  }
  if (f.hurls_through_hell) {
    const dc = viewOf(state, me.id).spellcasting[0]?.save_dc ?? 8 + sheet.proficiency_bonus + sheet.modifiers.cha;
    return {
      roll: 'save', ability: 'cha', dc, half: false, range: 10_000, limited: true,
      damage: { dice: 44, flat: 0, types: ['psychic'] },
      conditions: [{ condition: 'incapacitated', rounds: 1 }],
      only: [...(me.hits ?? [])],
    };
  }
  if (f.commands_familiar && familiar) {
    const fam = memberOf(state, familiar);
    const line = fam && viewOf(state, fam.id).attacks.find((a) => !famAttack || a.name === famAttack);
    if (!line) return null;
    return {
      roll: 'attack', bonus: line.attack_bonus, critical: 20, melee: line.kind === 'melee',
      range: line.kind === 'melee' ? (line.reach ?? 5) : (line.range?.normal ?? 5),
      damage: damageOf(line.damage_parts),
    };
  }
  if (f.save?.curse) return curseEffect(state, me, f, sheet);
  const heal = f.heal && !f.heal.pooled ? average(f.heal.dice).dice + f.heal.bonus : 0;
  const { save } = f;
  // Tireless and Nature's Veil (page 59).
  if (f.veils || (f.temp_hp && f.economy === 'action')) {
    return { roll: 'none', damage: { ...NOTHING }, range: 0, limited: true, ...(f.veils ? { hides: true } : { temporary: average(f.temp_hp.dice).dice + f.temp_hp.bonus }) };
  }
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
    ...(save?.conditions.length ? { conditions: save.conditions.map((condition) => ({ condition, rounds: save.rounds, ends_on_damage: save.ends_on.includes('damage'), ...(save.dazes ? { dazes: true } : {}), ...(save.repeats ? { repeat_save: true } : {}) })) } : {}),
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

/** What a Festering Hex does on later turns: its die grows, and each failed save is needed for the next. */
const FESTERS = [2.5, 3.5, 4.5, 5.5, 6.5];

/** What comes with every curse of this witch that lands (P36): Malign Bite, and Ripening on one cursed before. */
const biteOf = (sheet) => {
  const level = sheet.classes.find(({ class_id: id }) => id === 'witch' || id === 'witch-2')?.level ?? 0;
  const ability = sheet.actions.find(({ save }) => save?.curse)?.save.ability ?? 'cha';
  // Witch 2.0: "2d8 Necrotic damage plus your Proficiency Bonus", and 3d8 from level 14.
  if (isSecond(sheet)) return { curse_save: ability, bites: sheet.rules.includes('malign_bite') ? (level >= 14 ? 13.5 : 9) + sheet.proficiency_bonus : 0, ripens: 0 };
  return {
    // What her curses are saved against.
    curse_save: ability,
    bites: sheet.rules.includes('malign_bite') ? (level >= 14 ? 3 : level >= 6 ? 2 : 1) * 4.5 : 0,
    ripens: sheet.rules.includes('ripening') ? 4.5 + sheet.proficiency_bonus : 0,
  };
};

/** A witch's curse, for the tactics: on whom it can go, and what a Malefic Witch adds to it (P36). */
function curseEffect(state, me, f, sheet) {
  if (isSecond(sheet)) return secondCurse(state, me, f, sheet);
  const { conditions } = around(state).catalog;
  const { encounter } = state;
  const { save } = f;
  const layered = sheet.rules.includes('layered_hex');
  const mine = (id) => encounter.effects.filter((x) => x.target === id && x.source === me.id && conditions[x.condition]?.curse);
  const resisted = (id) => encounter.marks.some((x) => x.kind === 'curse_resisted' && x.on === id && x.label === f.name);
  const free = encounter.combatants.filter(({ id }) => !resisted(id) && (layered ? !mine(id).some(({ label }) => label === f.name) : !mine(id).length)).map(({ id }) => id);
  const festers = save.conditions.some((id) => conditions[id]?.festers);
  const { bites, ripens } = biteOf(sheet);
  const pb = sheet.proficiency_bonus;
  const dice = bites + (festers ? FESTERS[0] : 0);
  return {
    roll: 'save', ability: save.ability, dc: save.dc, half: false, range: f.range, limited: true, only: free,
    damage: dice ? { dice, flat: festers ? pb : 0, types: ['necrotic'] } : { ...NOTHING },
    conditions: save.conditions.map((condition) => ({ condition, rounds: save.rounds, ends_on_damage: false, repeat_save: true, curse: true })),
    ...holdsCurse(sheet, save),
    ...(festers ? { festers: FESTERS.slice(1, 4).map((n) => n + pb) } : {}),
    ...(ripens ? { ripens } : {}),
    ...(sheet.rules.includes('baleful') ? { dire: true } : {}),
  };
}

/** What a Festering Hex of Witch 2.0 does at the end of each turn: a die by her level, and her Proficiency Bonus. */
const hexOf = (sheet) => (witchOf(sheet) >= 17 ? 6.5 : witchOf(sheet) >= 11 ? 5.5 : witchOf(sheet) >= 5 ? 4.5 : 3.5) + sheet.proficiency_bonus;
const witchOf = (sheet) => sheet.classes.find(({ class_id: id }) => id === 'witch-2')?.level ?? 0;

/** What a Festering Hex that has hurt `times` already does with the next failed save. */
const hexNow = (sheet, times) => (isSecond(sheet) ? hexOf(sheet) : FESTERS[Math.min(times, FESTERS.length - 1)] + sheet.proficiency_bonus);
/** In a test, ongoing curses need Concentration. Ill Omen has no save to repeat, and doesn't. */
const holdsCurse = (sheet, save) => (sheet.rules.includes('curses_concentrate') && save.rounds ? { holdsCurse: true } : {});

/**
 * A curse of Witch 2.0, for the tactics. A new curse takes the place of an old one, which is only worth it
 * for a Malign Bite: then `full` says who can't carry another. `sends` is whom she sends at each of them.
 */
function secondCurse(state, me, f, sheet) {
  const { conditions } = around(state).catalog;
  const { encounter } = state;
  const { save } = f;
  const most = sheet.rules.includes('layered_hex') ? (witchOf(sheet) >= 10 ? 3 : 2) : 1;
  const on = (id) => [...new Set(encounter.effects.filter((x) => x.target === id && x.source === me.id && conditions[x.condition]?.curse).map(({ label }) => label))];
  const { bites } = biteOf(sheet);
  const able = encounter.combatants.filter((x) => x.side !== me.side && x.position && !isDead(state, x) && !on(x.id).includes(f.name));
  const full = able.filter(({ id }) => on(id).length >= most).map(({ id }) => id);
  const festers = save.conditions.some((id) => conditions[id]?.festers);
  const sends = laysAndSends(sheet, f) ? Object.fromEntries(able.flatMap(({ id }) => {
    const sent = sentAt(state, me, id);
    return sent ? [[id, sent]] : [];
  })) : null;
  return {
    roll: 'save', ability: save.ability, dc: save.dc, half: false, range: f.range, limited: true,
    only: able.map(({ id }) => id).filter((id) => bites || !full.includes(id)),
    damage: bites ? { dice: bites, flat: 0, types: ['necrotic'] } : { ...NOTHING },
    conditions: save.conditions.map((condition) => ({ condition, rounds: save.rounds, ends_on_damage: false, repeat_save: true, curse: true })),
    ...holdsCurse(sheet, save),
    // The first time without another save, and then with each that fails.
    ...(festers ? { festers: Array(4).fill(hexOf(sheet)), sooner: true } : {}),
    ...(full.length ? { full } : {}),
    ...(sends ? { sends } : {}),
    ...(sheet.rules.includes('baleful') ? { dire: true } : {}),
  };
}

/** What a subclass outside the SRD does in its turn. The rest is weighed in ai/martial.js. */
function subclassEffect(state, me, f, sheet) {
  // The hook goes in place of one attack, which ai/wyrmguard.js weighs against that attack.
  if (['throw_hook', 'haul', 'haul_down', 'let_go'].includes(f.subclass)) return null;
  if (f.subclass === 'battle_magic') return { roll: 'none', damage: { ...NOTHING }, range: 0, grants: { attack: '*', count: 1 } };
  if (f.subclass === 'hand_of_healing') {
    return { roll: 'none', damage: { ...NOTHING }, range: 5, limited: true, share: 1 / Math.max(1, focusLeft(state, me)), heal: average(f.heal.dice).dice + f.heal.bonus };
  }
  if (f.subclass === 'inspiring_smite') {
    const { spent, max } = sheet.play.uses.find(({ key }) => key === f.uses);
    // Shared with someone else, as a rule.
    return { roll: 'none', damage: { ...NOTHING }, range: 0, limited: true, share: 1 / Math.max(1, max - spent), temporary: (9 + sheet.classes.find(({ class_id: id }) => id === 'paladin').level) / 2 };
  }
  const dice = superiority(sheet, me);
  if (!dice.left) return null;
  const does = { roll: 'none', damage: { ...NOTHING }, limited: true, share: 1 / dice.left };
  const half = (dice.die + 1) / 2;
  if (f.subclass === 'rally') return { ...does, range: 30, temporary: half + Math.floor(sheet.classes.find(({ class_id: id }) => id === 'fighter').level / 2) };
  if (f.subclass === 'evasive_footwork') return { ...does, range: 0, modifiers: [{ ac: half, until: 'start_of_your_next_turn' }] };
  return null;
}
/** The Superiority Dice someone has left, with the free one of Relentless, and how big the next is. */
function superiority(sheet, me) {
  const next = engine.superiorityOf(sheet, me.features_used);
  if (!next) return { left: 0, die: 0 };
  const { spent, max } = sheet.play.uses.find(({ key }) => key === next.key);
  return { left: max - spent + (next.free ? 1 : 0), die: next.die };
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

/** What the Circles of the Moon, the Sea and the Stars go by (P53), for a Druid of one of them. */
function druidPart(state, c) {
  const sheet = sheetOf(state, c.character);
  const druid = sheet.classes.find(({ class_id: id }) => id === 'druid');
  if (!druid || !['Circle of the Moon', 'Circle of the Sea', 'Circle of the Stars'].includes(druid.subclass)) return {};
  const wis = Math.max(1, sheet.modifiers.wis);
  const { save_dc: dc, attack_bonus: bonus } = sheet.spellcasting.find(({ list }) => list === 'druid');
  return {
    circle: {
      moon: druid.subclass === 'Circle of the Moon',
      uses: poolOf(state, c, 'druid:wild-shape'),
      steps: poolOf(state, c, 'druid:moonlight-step'),
      arrow: { roll: 'attack', bonus, critical: 20, range: 60, damage: { dice: druid.level >= 10 ? 9 : 4.5, flat: sheet.modifiers.wis, types: ['radiant'] } },
      waves: { feet: druid.level >= 6 ? 10 : 5, does: { roll: 'save', ability: 'con', dc, half: false, range: 60, damage: { dice: 3.5 * wis, flat: 0, types: ['cold'] } } },
      sea: state.encounter.marks.filter(({ label, by }) => label === 'Wrath of the Sea' && by === c.id).map(({ on }) => on),
      starry: sheet.toggles.some(({ key, active }) => active && key.includes(':starry-')),
    },
  };
}
/** How many Misty Steps an Archfey Warlock has left without a slot, and more than 0 when each brings something (P53). */
function feyPart(state, c) {
  const use = c.character === null ? undefined : sheetOf(state, c.character).play.uses.find(({ key }) => key.endsWith(':steps-of-the-fey'));
  if (!use) return {};
  const { rules, spellcasting } = viewOf(state, c.id);
  const dc = spellcasting.find(({ list }) => list === 'warlock')?.save_dc ?? 10;
  const dread = { roll: 'save', ability: 'wis', dc, half: false, range: 30, damage: { dice: 11, flat: 0, types: ['psychic'] } };
  return { feySteps: Math.max(1, use.max - use.spent), ...(rules.includes('misty_escape') ? { dreadful: dread } : {}) };
}
/** What an Aberrant Sorcerer goes by (P53): wings, and what Warping Implosion does to everyone within 30 feet. */
function sorcererPart(state, c) {
  const { actions, spellcasting } = sheetOf(state, c.character);
  // Its own wings, which `flies` doesn't tell of once it has used all its movement.
  const winged = state.encounter.marks.some(({ on, label }) => on === c.id && label === 'Revelation in Flesh: Fly');
  if (!actions.some(({ key }) => key.endsWith(':warping-implosion'))) return { winged };
  const { save_dc: dc } = spellcasting.find(({ list }) => list === 'sorcerer');
  return { winged, implosion: { roll: 'save', ability: 'str', dc, half: true, range: 30, damage: { dice: 16.5, flat: 0, types: ['force'] } } };
}
/** What a Spellwise goes by: whom it has studied, how many it can, and what it can still do. */
function wisePart(state, c) {
  const { rules, modifiers } = viewOf(state, c.id);
  if (!rules.includes('spellwise_techniques')) return {};
  const uses = poolOf(state, c, 'fighter:interrupting-strike');
  return {
    wise: {
      studied: state.encounter.marks.filter(({ kind, by }) => kind === 'studied' && by === c.id).map(({ on }) => on),
      most: rules.includes('complete_mastery') ? 2 : 1,
      int: Math.max(1, modifiers.int),
      // What Exploit adds on average.
      exploit: Math.max(1, modifiers.int) + (rules.includes('complete_mastery') ? 4.5 : rules.includes('interrupting_strike') ? 3.5 : 2.5),
      used: c.features_used.includes('spellwise-technique'),
      warns: rules.includes('forewarning'),
      interrupts: (uses?.left ?? 0) > 0,
      left: uses?.left ?? 0,
      evades: poolOf(state, c, 'fighter:evade')?.left ?? 0,
    },
  };
}
/** What a Stillhand goes by: whom it feels by their steps, and whether it can still close the hand. */
function filePart(state, c) {
  const { rules } = viewOf(state, c.id);
  if (!rules.includes('hand_signal')) return {};
  return {
    file: {
      feels: state.encounter.combatants.filter((x) => engine.feelsThroughGround(state.encounter, context(state), c, x, true)).map(({ id }) => id),
      senses: state.encounter.marks.some(({ kind, by }) => kind === 'grounded' && by === c.id),
      closes: (poolOf(state, c, 'rogue:closed-hand')?.left ?? 0) > 0,
    },
  };
}
/** The marks of a Barbarian of the Inked Debt, and whether one of them can still be spent on more than Blood this turn. */
function debtPart(state, c) {
  const { rules, proficiency_bonus: most, modifiers } = viewOf(state, c.id);
  if (!rules.includes('inked_debts')) return {};
  const { play, classes } = sheetOf(state, c.character);
  return {
    debts: {
      marks: play.inked,
      most,
      level: classes.find(({ class_id: id }) => id === 'barbarian').level,
      // The save DC of Service.
      dc: 8 + modifiers.str + most,
      collects: rules.includes('goats_iron_service') && !c.features_used.includes('Goats, Iron and Service'),
    },
  };
}
/** Whose verse it carries, when that deals damage or heals: Strong Delivery is for those (College of the Cant). */
function versePart(state, { verse }) {
  const m = verse && !verse.earworm ? around(state).catalog.spells[verse.spell]?.mechanics : null;
  return m && (m.heal || m.damage?.length) ? { carries: verse.by } : {};
}

/** What a Wyrmguard goes by: who is on its hook, whom it has read, and what it can still do. */
function wyrmPart(state, c) {
  const { rules, modifiers, proficiency_bonus: bonus, level } = viewOf(state, c.id);
  if (!rules.includes('find_the_gap')) return {};
  const mod = Math.max(modifiers.str, modifiers.dex);
  return {
    wyrm: {
      hooked: state.encounter.effects.find(({ source, condition }) => source === c.id && condition === 'hooked')?.target ?? null,
      read: state.encounter.marks.find(({ kind, by }) => kind === 'read' && by === c.id)?.on ?? null,
      found: c.features_used.includes('find-the-gap'),
      // On average.
      die: rules.includes('everyone_kills_it') ? 6.5 : rules.includes('hold_the_line') ? 5.5 : 4.5,
      dc: 8 + bonus + mod,
      mod,
      grounds: rules.includes('ground_it'),
      eyes: rules.includes('eyes_on_me'),
      less: 5.5 + (sheetOf(state, c.character).classes.find(({ class_id: id }) => id === 'fighter')?.level ?? level),
      left: poolOf(state, c, 'fighter:hold-the-line')?.left ?? 0,
    },
  };
}
/**
 * The mask of a Cleric of the Wild Night: its save DC, whether the snow would come with it,
 * how many attacks can still backfire, and what is left of Channel Divinity.
 */
function nightPart(state, c) {
  const { rules } = viewOf(state, c.id);
  if (!rules.includes('foxs_mask')) return {};
  const { spellcasting } = sheetOf(state, c.character);
  return {
    night: {
      dc: spellcasting.find(({ list }) => list === 'cleric').save_dc,
      snow: (poolOf(state, c, 'cleric:first-snow')?.left ?? 0) > 0,
      // How many more attacks can backfire before its next turn.
      spare: (state.encounter.marks.some(({ kind, by }) => kind === 'snowing' && by === c.id) ? 2 : 1)
        - state.encounter.marks.filter(({ kind, by }) => kind === 'backfired' && by === c.id).length,
      left: poolOf(state, c, 'cleric:channel-divinity')?.left ?? 0,
    },
  };
}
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
    // The Assassin: who hasn't started a turn yet in the first round, and aiming on the move.
    ambushes: state.encounter.round === 1 && viewOf(state, c.id).rules.includes('surprising_strikes')
      ? state.encounter.order.filter((id, i, all) => i > state.encounter.turn && all.indexOf(id) === i) : [],
    aimsMoving: viewOf(state, c.id).rules.includes('roving_aim'),
    // Vex and Studied Attacks: Advantage on the next attack against these.
    // So has a Vow of Enmity, for a minute, and a Feinting Attack.
    sureOf: [...marks('vex', 'studied'), ...state.encounter.marks.filter(({ kind, by }) => ['vowed', 'feinted', 'linked', 'answers'].includes(kind) && by === c.id).map(({ on }) => on)],
    dice: superiority(sheetOf(state, c.character), c),
    sapped: marks('sap'),
    isHidden: c.hidden !== null,
    focus: poolOf(state, c, FOCUS),
    sorcery: poolOf(state, c, 'sorcerer:sorcery-points'),
    rages: poolOf(state, c, 'barbarian:rage'),
    martialDie: average(viewOf(state, c.id).attacks.find(({ name }) => name === 'Unarmed Strike')?.damage_parts[0]?.dice).dice,
    vibrates: vibrating(state, c.id),
    ...druidPart(state, c),
    ...sorcererPart(state, c),
    ...feyPart(state, c),
    ...wisePart(state, c),
    ...wyrmPart(state, c),
    ...debtPart(state, c),
    ...versePart(state, c),
    ...filePart(state, c),
    ...nightPart(state, c),
    // A Warrior of the Elements, whose strikes can be of any element.
    attuned: viewOf(state, c.id).rules.includes('elemental_attunement'),
  };
}

/** How dangerous a creature looks, from 0 (a Bandit) to 6: roughly its Challenge Rating. */
export function looksOf(state, id) {
  const c = memberOf(state, id);
  const form = formOf(state, id);
  if (c.monster === null && !form) return [3, 6, 11, 17].filter((level) => viewOf(state, id).level >= level).length + 1;
  return looksOfRating((form ?? monsterOf(state, c)).cr);
}
function looksOfRating(cr) {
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
  const me = memberOf(state, who);
  // What its Multiattack doesn't allow after what it has done of it already.
  const goesOn = ({ action, cost }) => cost !== 'attack' || !me.attacks_left || !blockOf(state, me) || goesWith(state, me, state.attacks, plain(action.attack));
  const attacks = listed.attacks.filter((entry) => holdsWeapon(state, who, entry.action) && goesOn(entry));
  const groups = [['item', listedPowers(state, who, listed)], ['attack', attacks], ['spell', [...listed.spells, ...recoverable(state, memberOf(state, who), listed.free)]], ['feature', listed.features], ['ability', listed.save_actions],
    ['spell', wieldsOf(state, memberOf(state, who))],
    ['feature', brewsToThrow(state, memberOf(state, who)).map((brew) => ({ ...brew, targets: { kind: 'area' } }))]];
  return groups.flatMap(([kind, entries]) =>
    entries.filter(({ cost }) => pays[cost]).flatMap(({ action, named, cost, label, targets, slot_levels: levels = [], charges = [], uses }) => {
      if (uses && uses.left < 1) return [];
      // Without its voice it has to plan the turn with something else (Stolen Voice, P28).
      const mute = engine.isVoiceless(context(state), state.encounter, me, action);
      if (mute && (kind !== 'spell' || action.metamagic || !tricksOf(state, me)?.can.includes('subtle'))) return [];
      // A Warlock's own slots are all of one level, and the engine names them apart (`pact`).
      if (kind === 'spell' && action.slot_level && levels.length === 0 && !action.pact && !uses) return [];
      const m = action.spell && around(state).catalog.spells[action.spell].mechanics;
      const casts = action.via && castsOf(state, who, action.via);
      // Phantasms would end with this turn already.
      if (casts?.shuns_light && isBright(state, who)) return [];
      if (m && (m.force || (kind === 'spell' && describesItself(m)))) return [];
      const spell = kind === 'spell' && around(state).catalog.spells[action.spell];
      // One use for many spells is kept for the strong ones. Sorcery Points pay for each by its level (P28).
      const inPoints = action.free && me.character !== null && sheetOf(state, me.character).limited_uses.find(({ key }) => key === action.free)?.casts?.points;
      if (action.free && !inPoints && cost === 'action' && !levels.length && !isWorthAUse(spell, mostOf(entries, action.free))) return [];
      // "On a turn, you can expend only one spell slot to cast a spell" (page 105).
      if (kind === 'spell' && action.slot_level && !action.free && memberOf(state, who).cast_this_turn?.slot) return [];
      // A spell with each slot that makes it stronger, the lowest first.
      const { upcast } = (kind === 'spell' && around(state).catalog.spells[action.spell].mechanics) || {};
      const higher = (!uses || levels.length) && (upcast?.damage.length || upcast?.heal || upcast?.targets || upcast?.projectiles) ? levels.slice(1) : [];
      const more = [...higher.map((level) => ({ slot_level: level })), ...charges.slice(1).map((n) => ({ charges: n }))];
      return [action, ...more.map((change) => ({ ...action, ...change }))].flatMap((way, i) => {
        const found = effectOf(state, way);
        if (!found) return [];
        const does = mute ? { ...found, unspoken: true } : found;
        const { target, targets: aimed, ...rest } = way;
        const id = idOf({ kind, named, action });
        const how = i && (way.charges ? `charges-${way.charges}` : `slot-${way.slot_level}`);
        const title = kind === 'item' ? `${label}${way.charges > 1 ? ` (${way.charges} charges)` : ''}` : label;
        return [{ id: i ? `${id}:${how}` : id, kind, cost, ...(casts?.twice ? { twice: casts.twice } : {}), ...(['feature', 'item'].includes(kind) ? { label: title } : {}), action: kind === 'item' && does.parts ? { ...rest, area: {} } : rest, aim: does.summons || (kind === 'item' && does.parts) ? 'self' : targets?.kind ?? 'self', does }];
      });
    }),
  );
}

/** How a stat block's line of this name casts its spells. */
function castsOf(state, who, name) {
  const def = blockOf(state, memberOf(state, who));
  return def && [...def.actions, ...def.bonus_actions, ...def.legendary_actions].find((line) => line.name === name)?.casts;
}

/** Whether any of it stands in Bright Light. */
const isBright = (state, who) => memberOf(state, who).position && spaceSquares(spaceOf(state, who)).some(({ x, y }) => lightAt(around(state).map, x, y) === 'bright');

/** What its traits make of places, for whoever has any: the damage it takes, and the damage it does. */
function traitPart(state, c) {
  const def = c.monster === null ? null : monsterOf(state, c);
  const has = (field) => engine.traitWith(def, field)?.[field];
  const minds = {
    light: has('light_weakness'),
    runningWater: has('running_water'),
    water: has('harmed_by_water') && average(has('harmed_by_water').dice).dice,
    inside: has('incorporeal') && average(has('incorporeal').dice).dice,
    burns: has('entering') && average(has('entering').dice).dice,
    words: has('worded'),
    snow: has('under_snow') && { under: Boolean(c.snowed) },
    drops: has('deed')?.do === 'drop' && { from: has('deed').from, does: dropping(has('deed')) },
  };
  const known = Object.fromEntries(Object.entries(minds).filter(([, value]) => value));
  return { ...(Object.keys(known).length ? { minds: known } : {}), ...burstOf(def), ...shieldCost(def), ...(def?.legendary_resistance?.hp ? { resistCost: def.legendary_resistance.hp } : {}) };
}

/**
 * What a save that has just failed would do to someone, for whoever may still turn it into a success
 * (P34). The engine tells the damage, after their Immunity and Resistance, and the conditions. A spell
 * or an ability can do more than that, such as a Command, and has no other name for its own save.
 * Null when it isn't known: then it could be anything.
 */
export function failedSave(state, { feature, against = [], deals }, action) {
  const own = !feature && action.type !== 'attack' ? effectOf(state, action) : null;
  const damage = deals === undefined ? null : { dice: deals, flat: 0, types: [] };
  if (own?.roll === 'save') return { ...own, ...(damage ? { damage } : {}) };
  // A new save at the end of a turn comes again a turn later.
  const again = action.type === 'next_turn';
  const conditions = against.filter((x) => x !== 'moved').map((condition) => ({ condition, ...(again ? { rounds: 1 } : {}) }));
  if (damage ? !damage.dice && !against.length : feature || !against.length) return null;
  return { roll: 'save', damage: damage ?? { ...NOTHING, types: [] }, conditions };
}

/** What a creature does to whoever is beside it as it dies, on the average, such as a mephit's Death Burst. */
function burstOf(def) {
  const { save } = def?.traits.find(({ trigger, save: x }) => trigger === 'death' && x?.area && x.damage.length) ?? {};
  return save ? { bursts: { feet: save.area.size, damage: 0.7 * save.damage.reduce((sum, part) => sum + part.average, 0) } } : {};
}

/** The save and the damage of a Drop from Above (P38). */
export const dropping = ({ effect: { save, damage, conditions } }) => ({
  roll: 'save', ability: save.ability, dc: save.dc, half: false, range: 5,
  damage: { dice: damage.reduce((sum, { average: amount }) => sum + amount, 0), flat: 0, types: damage.map(({ type }) => type) },
  conditions: conditions.map((condition) => ({ condition })),
});

/** What Shield costs a stat block that casts it (Protective Magic): one of its uses, or nothing. */
function shieldCost(def) {
  const line = def?.reactions.find(({ casts }) => casts?.spells.some(({ spell }) => spell === 'shield'));
  return line ? { shieldCost: { limited: line.per_day !== null && line.per_day !== undefined } } : {};
}

/**
 * From how far away it can heal a friend on its next turn: the longest range of the healing spells
 * it still has a slot or a use for, 5 feet with a healing potion, and 0 without either.
 */
export function healReachOf(state, who, spells) {
  const { magic_items: items, spells: known } = around(state).catalog;
  const potion = inventoryOf(state, who).some(({ item }) => items[item]?.category === 'potion' && items[item].heal);
  const ranges = spells
    .filter(({ action, slot_levels: levels, uses, targets }) => known[action.spell]?.mechanics?.heal && targets?.kind !== 'self' && (uses ? uses.left > 0 : !action.slot_level || action.pact || levels?.length > 0))
    .map(({ action }) => { const does = effectOf(state, action); return does?.heal ? does.range || does.reach || 5 : 0; });
  return Math.max(potion ? 5 : 0, ...ranges);
}

/** The highest level of the spells that one use casts without a slot. */
const mostOf = (entries, use) => ({ most: Math.max(...entries.filter(({ action }) => action.free === use).map(({ action }) => action.slot_level)) });

/**
 * What a creature's Concentration keeps up: whom it holds, with the save that would end it, and
 * whose rolls and AC it changes.
 */
function keepsUp(state, c) {
  const { marks, effects } = state.encounter;
  const held = c.monster === null ? state.characters[c.character].state.concentration : c.concentration;
  if (!held) return [];
  return [
    ...effects.filter(({ source, label, concentration, held_by: by }) => source === c.id && concentration && (by ?? label) === held)
      .map(({ target, condition, repeat_save: save, held_by: curse, festers = 0 }) => ({
        on: target, condition, dc: save?.dc ?? null,
        // A witch's curse, where those need Concentration (a test rule).
        ...(curse ? { curse: true, ...(around(state).catalog.conditions[condition]?.festers ? { festers: hexNow(sheetOf(state, c.character), festers) } : {}) } : {}),
      })),
    ...marks.filter(({ by, label, modifier }) => by === c.id && label === held && modifier).map(({ on, modifier }) => ({ on, modifier })),
  ];
}

/**
 * What the spell it concentrates on does besides (levels 6 to 9): who is in a Maze or a Forcecage,
 * who has another form, and whom a globe covers. Null without one.
 */
function holdingOf(state, c) {
  const { marks, zones, combatants } = state.encounter;
  const held = c.monster === null ? state.characters[c.character].state.concentration : c.concentration;
  if (!held) return null;
  const { level = 0 } = Object.values(around(state).catalog.spells).find(({ name }) => name === held) ?? {};
  const does = [
    ...combatants.filter(({ away }) => away?.by === c.id && away.spell === held).map(({ id }) => ({ on: id, condition: 'gone' })),
    ...marks.filter(({ kind, by, label }) => kind === 'shaped' && by === c.id && label === held).map(({ on }) => ({ on, condition: 'shaped' })),
    ...stillToCome(state, c.id, held),
  ];
  for (const zone of zones.filter(({ by, label }) => by === c.id && label === held)) {
    if ((zone.unique !== 'forcecage' || zone.breached) && !zone.shields_from) continue;
    const squares = new Set((engine.zoneSquares(state.encounter, zone.id, context(state)) ?? []).map(({ x, y }) => `${x},${y}`));
    for (const { id, side, position } of combatants.filter((x) => x.position && squares.has(`${x.position.x},${x.position.y}`))) {
      if (zone.shields_from && side === c.side) does.push({ on: id, modifier: { shields_from: zone.shields_from } });
      else if (!zone.shields_from && side !== c.side && position) does.push({ on: id, condition: zone.choice === 'box' ? 'enclosed' : 'caged' });
    }
  }
  // The spirits that stay only as long as it does (Summon Beast and the like).
  const spirits = combatants.filter(({ summon }) => summon?.by === c.id && summon.concentration && summon.label === held).map(({ id }) => id);
  return { level, does, spirits };
}

/** What the tactics need to know about a witch: the DC of her charms, and who her familiar is. */
function witchPart(state, c) {
  if (c.character === null) return {};
  const line = viewOf(state, c.id).spellcasting.find(({ list }) => list === 'witch');
  if (!line) return {};
  const pet = state.encounter.combatants.find((x) => x.summon?.by === c.id && x.summon.source.endsWith(':familiar-bond'));
  const sheet = sheetOf(state, c.character);
  const { bites, ripens, curse_save: ability } = biteOf(sheet);
  const holds = sheet.rules.includes('curses_concentrate') ? { holdsCurses: true } : {};
  if (isSecond(sheet)) {
    const servants = servantsOf(state, c).filter((x) => !orderOf(state, x)).map((x) => serviceOf(state, x));
    return { dc: line.save_dc, curse_save: ability, mends: 4 * witchOf(sheet), bites, festers: [0, ...Array(3).fill(hexOf(sheet))], servants, ...holds, ...(pet ? { familiar: pet.id } : {}) };
  }
  return { dc: line.save_dc, ...(ability === 'cha' ? {} : { curse_save: ability }), ...(bites || ripens ? { bites, ripens, festers: FESTERS.map((n) => n + sheet.proficiency_bonus) } : {}), ...holds, ...(pet ? { familiar: pet.id } : {}) };
}

/** What a Mirage Walker can still do with its images: how far they reach, and what is left of its trick. */
function miragePart(state, c) {
  if (c.character === null) return {};
  const { rules, play } = sheetOf(state, c.character);
  if (!rules.includes('afterimage')) return {};
  const { max, spent } = play.uses.find(({ key: id }) => id.endsWith(':the-wrong-one'));
  return { mirage: { left: max - spent, reach: rules.includes('nobody_there') ? 60 : 30, most: rules.includes('two_places_at_once') ? 2 : 1, hazed: c.features_used.includes('Strike from the Haze'), blocked: c.features_used.includes('mirage-blocked') } };
}

/** A Beast Master's companion, with what it has been told to do, or where a Cleric's illusion is (P53). */
function companionPart(state, c) {
  if (c.character === null) return {};
  const there = fromDouble(state, c);
  if (there) return { double: spaceOf(there, c.id), clericLevel: sheetOf(state, c.character).classes.find(({ class_id: id }) => id === 'cleric')?.level ?? 0 };
  const mind = sheetOf(state, c.character).limited_uses.find(({ key: id }) => id.endsWith(':clairvoyant-combatant'));
  if (mind) {
    // One link at a time, and after the first it costs a Pact Magic slot.
    const { on = null } = state.encounter.marks.find(({ kind, by }) => kind === 'linked' && by === c.id) ?? {};
    const { uses, pact_magic: pact } = sheetOf(state, c.character).play;
    const spent = uses.some(({ key: id, max, spent: gone }) => id === mind.key && gone >= max);
    return { mind: { on, level: spent ? pact?.slot_level ?? 0 : 0 } };
  }
  const beast = beastOf(state, c);
  return beast ? { companion: { id: beast.id, told: heeds(state, beast) ?? null, trained: Boolean(blockOf(state, beast)?.bonus_actions.length) } } : {};
}

/** A witch's familiar that waits for her command (below level 5), and the spells it still has. */
function waitingPart(state, c) {
  const pet = waitingFamiliar(state, c);
  if (!pet) return {};
  const spells = (blockOf(state, pet)?.actions ?? []).flatMap(({ name, casts, per_day: whole }) => (whole && pet.daily_used[name] >= whole ? [] : (casts?.spells ?? [])
    .filter(({ spell, per_day: most }) => !(most && pet.daily_used[`${name}#${spell}`] >= most))
    .map(({ spell, level }) => effectOf(state, { type: 'cast', id: pet.id, spell, via: name, ...(level ? { slot_level: level } : {}) }))))
    .filter((does) => does?.damage?.dice);
  return { waiting: { id: pet.id, spells } };
}

/** What a Warlock of the Ledger-Keeper owes, and what it could pay with. */
function ledgerPart(state, c) {
  if (c.character === null) return {};
  const sheet = sheetOf(state, c.character);
  if (!sheet.rules.includes('on_credit')) return {};
  const { debt } = state.characters[c.character].state;
  const { pact_magic: pact } = sheet.play;
  return {
    ledger: {
      each: sheet.proficiency_bonus, slots: pact ? pact.slots - pact.spent : 0,
      loan: debt?.loan ?? null, balance: debt?.balance ?? 0, account: c.ledger?.account ?? null,
      dc: sheet.spellcasting.find(({ list }) => list === 'warlock')?.save_dc ?? 10,
    },
  };
}

/** How many more Legendary Actions a creature can take before its next turn. */
export function legendaryLeft(state, me) {
  const { uses = 0, in_lair: inLair = null } = blockOf(state, me)?.legendary_uses ?? {};
  return ((me.in_lair && inLair) || uses) - me.legendary_used;
}

/**
 * The best a character does from afar with a cantrip, turn after turn, and how far that reaches. It
 * tells whoever fights with those to keep a distance, also when the action is spent (P28).
 */
function boltOf(state, c) {
  if (c.monster !== null || c.form) return null;
  const { catalog } = around(state);
  let best = null;
  for (const { id } of sheetOf(state, c.character).spells) {
    const { level, mechanics: m } = catalog.spells[id] ?? {};
    if (level !== 0 || !m?.damage.length || !(m.attack === 'ranged' || m.save)) continue;
    const does = effectOf(state, { type: 'cast', id: c.id, spell: id });
    if (!does || does.range < 20) continue;
    const damage = (does.damage.dice + does.damage.flat) * (does.times ?? 1);
    if (!best || damage > best.damage) best = { damage, range: does.range };
  }
  return best;
}

/** Whether it is a Wizard before anything else, and no Beast now. */
function isWizard(state, c) {
  if (c.character === null || blockOf(state, c)) return false;
  const { classes } = sheetOf(state, c.character);
  return classes.every(({ level }) => level <= (classes.find(({ class_id: id }) => id === 'wizard')?.level ?? 0));
}

/** The attacks that bring the extra one of Nick, each with what that one does (hands.js). */
function nickPart(state, id) {
  const nicks = nicksAfter(state, id).map(({ first, nick }) => {
    // What comes once a turn, such as a Sneak Attack, is counted with the attack before it.
    const { riders, choose, usual, ...does } = effectOf(state, { type: 'attack', id, attack: nick, light_extra: true });
    return { first, does };
  });
  return nicks.length ? { nicks } : {};
}

/** The parts of a creature that only its own side knows. */
export function ownPart(state, id) {
  const view = viewOf(state, id);
  const c = memberOf(state, id);
  const { budgets, spent } = engine.moverOf(state.encounter, context(state), c);
  const traits = blockOf(state, c)?.traits ?? [];
  return {
    attacksPerAction: view.attacks_per_action,
    // The Legendary Actions it can still take before its next turn (P33).
    ...(blockOf(state, c)?.legendary_uses ? { legendaryLeft: legendaryLeft(state, c) } : {}),
    // Thirsting Blade and Devouring Blade (pages 72 and 74): more, but with the pact weapon only.
    pactAttacks: c.character === null ? 0 : sheetOf(state, c.character).pact_attacks ?? 0,
    pactOnly: c.pact_extra ?? 0,
    speed: Math.max(...Object.values(budgets)),
    moved: spent,
    used: { action: c.used.action, bonusAction: c.used.bonus_action, reaction: c.used.reaction },
    // With Haste, one more after the action is spent.
    attacksLeft: c.attacks_left || (c.used.action && engine.extraAction(state.encounter, c).includes('attack') ? 1 : 0),
    // Whether Death Ward still waits for the blow that would drop it.
    warded: c.character !== null && (state.characters[c.character].state.lasting ?? []).some(({ spell }) => around(state).catalog.spells[spell]?.mechanics?.lasts?.wards),
    ...(isWizard(state, c) ? { wizard: true } : {}),
    ...martialPart(state, c),
    ...holyPart(state, c),
    keeps: keepsUp(state, c),
    holding: holdingOf(state, c),
    // The extra damage of its hits on whoever is near enough (Conjure Minor Elementals).
    boosted: state.encounter.zones.filter(({ by, boosts }) => by === id && boosts).map(({ area, boosts }) => ({ feet: area.size, damage: average(boosts.dice).dice })),
    disengaged: c.disengaged,
    // Whether its action went to a Dash or a Dodge, and it has attacked nobody this turn.
    idled: c.used.action && (c.dodging || c.extra_movement > 0) && !c.attacked_ids?.length,
    // Turns that Time Stop still gives it, in which it can do nothing to anyone else.
    ...(c.time_stop ? { stopped: c.time_stop.left } : {}),
    flies: budgets.fly > 0,
    // In deep water it fights underwater (page 16), which matters less with a Swim Speed.
    ...(around(state).map.water.size && state.settings['water.swimmers'] === 'underwater' ? { dives: { swims: engine.hasSwimSpeed(context(state), c, state.encounter) } } : {}),
    // A familiar can't attack, but it can take the Help action (page 130).
    helper: Boolean(c.summon?.cannot_attack),
    // Told by a Suggestion to leave, or its nerve has broken (Desperate, P38).
    sent: isSentAway(state, id) || Boolean(c.routed),
    packTactics: traits.some((trait) => trait.pack_tactics),
    // The Berserker's Bloodied Frenzy and the like.
    // A Blood Hawk's Answer in Kind is for one attack in a turn.
    attackAdvantage: traits.find((trait) => trait.attack_advantage)?.attack_advantage
      ?? (c.character !== null && view.rules?.includes('answer_in_kind') && !c.features_used.includes('Answer in Kind') ? 'avenges' : null),
    // Who has hurt its side since its last turn started (Answer in Kind, P38).
    wronged: [...new Set([...(c.wronged?.now ?? []), ...(c.wronged?.before ?? [])])],
    ...traitPart(state, c),
    immunities: [...view.defenses.immunities],
    resistances: [...view.defenses.resistances],
    summoned: Boolean(c.summon),
    // The witch whose curses it hunts, as Crann does with Ill-Wishing.
    huntsFor: view.attacks.some((line) => line.hunts_cursed) ? c.summon?.by ?? null : null,
    // A witch's save DC, and her familiar (P35).
    ...witchPart(state, c),
    ...(isCommanded(c) ? { commanded: true } : {}),
    ...companionPart(state, c),
    ...waitingPart(state, c),
    ...ledgerPart(state, c),
    ...miragePart(state, c),
    // What Nick adds after an attack with another Light weapon, for the turn it is planning.
    ...(state.encounter.order[state.encounter.turn] === id ? nickPart(state, id) : {}),
    rules: view.rules ?? [],
    // Who its Hunter's Mark or Hex is on, and the damage that adds to each hit.
    quarry: state.encounter.marks.filter(({ kind, by, damage }) => kind === 'quarry' && by === id && damage)
      .map(({ on, damage, item }) => ({ on, damage: average(damage.dice).dice, ...(item ? { attack: view.attacks.find((line) => line.item === item)?.name } : {}) })),
    bolt: boltOf(state, c),
    strikes: c.summon?.cannot_attack ? [] : view.attacks.filter((line) => !line.granted_only).map((line) => {
      const { dice, flat, types } = damageOf(line.damage_parts);
      const sneak = c.riders_used.includes('sneak-attack') ? null : line.riders.find((r) => r.id === 'sneak-attack');
      return {
        ...(sneak ? { sneak: average(sneak.dice).dice + average(sneak.dice).flat + sneak.bonus } : {}),
        name: line.name, weapon: Boolean(line.weapon), ...(engine.isUnarmed(line) ? { unarmed: true } : {}), melee: line.kind === 'melee', bonus: line.attack_bonus, damage: dice + flat, types,
        reach: line.reach ?? 0, range: line.range?.normal ?? 0, ability: line.ability ?? null,
        ...(line.pact_weapon ? { pact: true } : {}),
      };
    }),
  };
}
