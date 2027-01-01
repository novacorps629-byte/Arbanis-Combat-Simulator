// The options of the Wizard's and Sorcerer's spells of levels 0 to 2 that need more than a target
// (Build Plan, P23): a damage type, a weapon for True Strike, larger or smaller, an image to put in
// the enemy's sight, what a spell has given someone to use (Flame Blade, Dragon's Breath, Alter
// Self), illusions to examine, and touch spells that a familiar delivers.

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { distance, key } from '../core/grid.js';
import { effectOf, typesOf } from './effects.js';
import { around, castingFor, comesBack, context, isDead, isDown, memberOf, viewOf } from './fight.js';
import { castWays, isHelpful } from './more-options.js';
import { spaceOf } from './movement.js';
import { canReact, isHiddenFrom } from './senses.js';
import { offerHigher } from './higher-options.js';

const averageOf = (dice) => {
  const { groups, modifier } = parseDice(dice);
  return groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, modifier);
};
const nothing = { dice: 0, flat: 0, types: [] };
const feetTo = (state, one, two) => distance(around(state).map, spaceOf(state, one), spaceOf(state, two));

/** Enemies whose place is known, nearest first. */
const enemiesOf = (state, me) => state.encounter.combatants
  .filter((x) => x.side !== me.side && x.position && !isDead(state, x) && !isHiddenFrom(state, me.id, x.id))
  .sort((a, b) => feetTo(state, me.id, a.id) - feetTo(state, me.id, b.id));

/** The damage type to offer first: one that this side hasn't seen the target shrug off. */
function typeFor(state, me, types, target) {
  const { shrugs = [] } = state.learnt[me.side]?.[target] ?? {};
  return types.find((type) => !shrugs.includes(type)) ?? types[0];
}

/**
 * True Strike: an attack with a weapon in hand, "using your spellcasting ability", that does Radiant
 * damage or the weapon's own, and more of it from level 5.
 */
function trueStrikes(state, me, spell, offer) {
  const view = viewOf(state, me.id);
  const known = engine.spellcastingFor(view.spellcasting, spell);
  if (!known) return;
  const { type, extra } = spell.mechanics.weapon_attack;
  const more = [5, 11, 17].filter((level) => view.level >= level).length * averageOf(extra);
  for (const x of enemiesOf(state, me)) {
    const feet = feetTo(state, me.id, x.id);
    for (const line of view.attacks.filter(({ weapon }) => weapon)) {
      const reach = line.kind === 'melee' ? line.reach ?? 5 : 0;
      const far = Math.max(reach, line.range?.long ?? line.range?.normal ?? 0);
      if (feet > far) continue;
      const melee = line.kind === 'melee' && feet <= reach;
      const change = known.modifier - (line.ability ? view.modifiers[line.ability] : 0);
      const dice = line.damage_parts.reduce((sum, part) => sum + (part.dice ? averageOf(part.dice) : 0), 0) + more;
      const flat = line.damage_parts.reduce((sum, part) => sum + part.bonus, 0) + change;
      const does = {
        roll: 'attack', bonus: line.attack_bonus + change, critical: view.critical_hit_on, melee, level: 0,
        weapon: line.damage_type === 'piercing' ? 'piercing' : 'other', damage: { dice, flat, types: [type] }, ...(melee ? { reach, range: reach } : { range: line.range?.normal ?? far, long: far }),
      };
      const change2 = { targets: [x.id], weapon: line.name, damage_type: type };
      const choose = { damage_type: [...new Set([type, line.damage_type])] };
      offer(x.id, change2, { way: line.name, does, choose });
      if (melee && line.two_handed_damage_parts) {
        const both = line.two_handed_damage_parts.reduce((sum, part) => sum + (part.dice ? averageOf(part.dice) : 0), 0) + more;
        offer(x.id, { ...change2, two_handed: true }, { way: `${line.name}, two hands`, does: { ...does, damage: { ...does.damage, dice: both } }, choose });
      }
    }
  }
}

/** The places for an image: right in front of its caster, or of an ally, on the side of the enemy. */
function images(state, me, spell, slot, offer) {
  const { size } = spell.mechanics.area;
  const side = size / 5;
  const enemies = enemiesOf(state, me);
  const choose = { area: { ...spell.mechanics.area, range: Number.parseInt(spell.range, 10) + engine.spellRangeBonus(context(state), me, spell) } };
  const { width, height } = around(state).map;
  for (const x of enemies) {
    const { position: from, size: own } = spaceOf(state, me.id);
    const { position: to, size: theirs } = spaceOf(state, x.id);
    const way = { x: Math.sign(to.x + theirs / 2 - from.x - own / 2), y: Math.sign(to.y + theirs / 2 - from.y - own / 2) };
    if (feetTo(state, me.id, x.id) <= 5) continue;
    const start = (at, dir) => (dir > 0 ? at + own : dir < 0 ? at - side : at + Math.floor((own - side) / 2));
    const point = { x: start(from.x, way.x), y: start(from.y, way.y) };
    if (point.x < 0 || point.y < 0 || point.x + side > width || point.y + side > height) continue;
    // What it is worth to be out of sight, unless it is hidden from them already.
    const again = state.encounter.zones.some(({ image, by }) => image && by === me.id);
    const does = { roll: 'none', damage: nothing, range: 0, level: slot, concentration: spell.concentration, ...(again ? {} : { veils: veiled(state, me, point, side) }) };
    if (offer(undefined, { targets: [], area: { point } }, { way: `in front of ${x.name}`, choose, does })) return;
  }
  offer(undefined, { targets: [], area: { point: { ...me.position } } }, { choose, does: { roll: 'none', damage: nothing, range: 0, level: slot } });
}

/** The share of the enemies further than a step away whose straight line to a creature an image crosses. */
function veiled(state, me, point, side) {
  const { x, y } = me.position;
  const far = enemiesOf(state, me).filter((e) => !isDown(state, e) && feetTo(state, me.id, e.id) > 5);
  const crossed = far.filter(({ position: at }) => {
    for (let i = 1; i < 40; i++) {
      const [a, b] = [x + 0.5 + ((at.x - x) * i) / 40, y + 0.5 + ((at.y - y) * i) / 40];
      if (a >= point.x && a <= point.x + side && b >= point.y && b <= point.y + side) return true;
    }
    return false;
  });
  const all = enemiesOf(state, me).filter((e) => !isDown(state, e)).length;
  return all ? crossed.length / all : 0;
}

/** Flaming Sphere: in a free space beside each enemy, and not beside one's own side when there is a choice. */
function spheres(state, me, spell, slot, offer) {
  const { mechanics: m, range, level } = spell;
  const { save_dc: dc } = castingFor(state, me.id, spell);
  const each = m.damage.reduce((sum, part) => sum + averageOf(part.dice), 0) + (slot - level) * (m.upcast?.damage ?? []).reduce((sum, part) => sum + averageOf(part.dice), 0);
  // It burns whoever stays beside it, and can be rolled at someone on every later turn.
  const does = {
    roll: 'save', ability: m.save.ability, dc, half: m.save.on_success === 'half', range: Number.parseInt(range, 10), level: slot, concentration: true,
    damage: { dice: 2.5 * each, flat: 0, types: m.damage.map(({ type }) => type) }, ...(slot > level ? { above: slot - level } : {}),
  };
  const standing = state.encounter.combatants.filter((x) => x.position && !isDead(state, x)).map((x) => ({ x, space: spaceOf(state, x.id) }));
  const { map } = around(state);
  const feet = (at, space) => distance(map, { position: at, size: 1, altitude: 0 }, space);
  const choose = { area: { ...m.area, point: true, range: does.range } };
  for (const enemy of enemiesOf(state, me)) {
    const { position: { x, y }, size } = spaceOf(state, enemy.id);
    const spots = [];
    for (let dx = -1; dx <= size; dx++) for (let dy = -1; dy <= size; dy++) {
      const at = { x: x + dx, y: y + dy };
      if (at.x < 0 || at.y < 0 || at.x >= map.width || at.y >= map.height || map.wallSquares.has(key(at.x, at.y))) continue;
      const near = standing.map((one) => ({ ...one, feet: feet(at, one.space) }));
      if (near.some((one) => one.feet === 0)) continue;
      const beside = near.filter((one) => one.feet <= 5);
      const score = beside.reduce((sum, one) => sum + (one.x.side === me.side ? -2 : 1), 0);
      spots.push({ at, score });
    }
    spots.sort((a, b) => b.score - a.score);
    spots.some(({ at }) => offer(enemy.id, { targets: [], area: { point: at } }, { does, choose }));
  }
}

/** Enlarge for one's own side, and Reduce for the other. The option can be changed to the other word. */
function sizes(state, me, spell, targets, slot, offer) {
  const { save_dc: dc } = castingFor(state, me.id, spell);
  for (const id of targets.ids) {
    const own = memberOf(state, id).side === me.side;
    if (!own && isHiddenFrom(state, me.id, id)) continue;
    const word = own ? 'enlarge' : 'reduce';
    const does = {
      roll: own ? 'none' : 'save', ...(own ? {} : { ability: 'con', dc }), damage: nothing, range: Number.parseInt(spell.range, 10), level: slot, concentration: true, lays: spell.name,
      modifiers: spell.mechanics.forms[word].map((m) => ({ ...m, on: own ? 'target' : 'failed_save', rolls: [] })),
    };
    offer(id, { targets: [id], word }, { way: word, does, choose: { word: Object.keys(spell.mechanics.forms) } });
  }
}

/**
 * The options of a spell that this file knows, like offerSpell in spell-options.js. Returns false
 * for any other spell.
 */
export function offerArcane(state, me, { action, targets }, offer) {
  const spell = around(state).catalog.spells[action.spell];
  const m = spell.mechanics;
  const slot = action.slot_level ?? spell.level;
  if (m.catches) return true; // only as someone falls
  if (m.weapon_attack) trueStrikes(state, me, spell, offer);
  else if (m.zone?.image) images(state, me, spell, slot, offer);
  else if (m.zone?.ram) spheres(state, me, spell, slot, offer);
  else if (m.forms && m.save) sizes(state, me, spell, targets, slot, offer);
  else if (m.reforms) {
    for (const word of Object.keys(m.forms)) offer(undefined, { targets: [me.id], word }, { way: word });
  }
  // A type that one is protected from is chosen in holy.js.
  else if (m.damage_types?.length && !m.modifiers?.some((x) => x.chosen_type) && (m.wielded || targets?.kind === 'creature')) {
    // Dragon's Breath is listed by the Cone it gives, and not by whom it is for.
    const ids = m.wielded ? state.encounter.combatants.filter((x) => x.position && !isDown(state, x) && feetTo(state, me.id, x.id) <= 5).map(({ id }) => id) : targets.ids;
    for (const id of ids) {
      const own = memberOf(state, id).side === me.side;
      // Dragon's Breath is given to a friend, and the others go at an enemy.
      if (own !== Boolean(m.wielded) || (!own && isHiddenFrom(state, me.id, id))) continue;
      const enemy = own ? enemiesOf(state, me)[0]?.id : id;
      const types = typesOf(state, me, spell);
      const type = typeFor(state, me, types, enemy);
      offer(id, { targets: [id], damage_type: type }, { way: type, choose: { damage_type: types } });
    }
  } else return offerHigher(state, me, { action, targets, spell, slot }, offer);
  return true;
}

// --- what a spell has given ------------------------------------------------------------------------

/** What a creature can do with a spell that is on it, as actions without a target. */
export function wieldsOf(state, me) {
  const { spells } = around(state).catalog;
  return state.encounter.marks.filter(({ on, modifier }) => on === me.id && modifier?.wields).map(({ modifier: { wields } }) => {
    const { name, mechanics } = spells[wields.spell];
    return {
      cost: 'action', label: mechanics.area ? `Breathe with ${name}` : `Strike with ${name}`,
      action: { type: 'wield', id: me.id, spell: wields.spell },
      targets: mechanics.area ? { kind: 'area', area: mechanics.area } : { kind: 'creature' },
    };
  });
}

/** What using it does: the spell's own damage, with the slot it was cast with. */
export function wieldEffect(state, me, { spell: id }) {
  const mark = state.encounter.marks.find(({ on, modifier }) => on === me.id && modifier?.wields?.spell === id);
  if (!mark) return null;
  const { wields } = mark.modifier;
  const { level, mechanics: m } = around(state).catalog.spells[id];
  const casting = castingFor(state, me.id, around(state).catalog.spells[id]);
  const dice = m.damage.reduce((sum, part) => sum + averageOf(part.dice), 0)
    + (wields.slot_level - level) * (m.upcast?.damage ?? []).reduce((sum, part) => sum + averageOf(part.dice), 0);
  const tier = m.cantrip_scaling ? 1 + [5, 11, 17].filter((at) => viewOf(state, me.id).level >= at).length : 1;
  const damage = { dice: dice * tier, flat: m.damage.some((part) => part.add_modifier) ? casting?.modifier ?? 0 : 0, types: [wields.damage_type ?? m.damage[0].type] };
  return m.area
    ? { roll: 'save', ability: m.save.ability, dc: wields.dc, half: m.save.on_success === 'half', damage, area: m.area, range: m.area.size }
    : { roll: 'attack', bonus: casting?.attack_bonus ?? 0, critical: 20, damage, ...(m.hurls ? { melee: false, range: m.hurls } : { melee: true, reach: 5, range: 5 }) };
}

/** Options for what spells have given, for another form, and for illusions to examine. */
export function addArcane(state, me, listed, { add, canPay }) {
  const { encounter } = state;
  const { spells } = around(state).catalog;
  if (canPay.action) {
    const enemies = enemiesOf(state, me).filter((x) => !isDown(state, x) || comesBack(x) || state.settings.attackDowned || state.ruthless.includes(me.id));
    for (const { cost, label, action, targets } of wieldsOf(state, me)) {
      if (targets.kind === 'area') {
        const choose = { area: targets.area };
        enemies.some(({ position: { x, y } }) => add({ kind: 'spell', cost, label, choose, action: { ...action, area: { toward: { x, y } } } }));
      } else {
        for (const x of enemies) {
          add({ kind: 'spell', cost, label: `${label} at ${x.name}`, target: x.id, action: { ...action, targets: [x.id] } });
        }
      }
    }
    // Alter Self: another form for the one it has.
    for (const spell of Object.values(spells).filter(({ mechanics }) => mechanics?.reforms)) {
      const mark = encounter.marks.find(({ on, by, label, modifier }) => on === me.id && by === me.id && label === spell.name && modifier);
      if (!mark) continue;
      for (const word of Object.keys(spell.mechanics.forms)) {
        if (Boolean(mark.modifier.unarmed) === Boolean(spell.mechanics.forms[word][0].unarmed)) continue;
        add({ kind: 'spell', cost: 'action', label: `${spell.name}: change to ${word}`, action: { type: 'wield', id: me.id, spell: spell.id, word } });
      }
    }
    const { skills, ability_checks: checks } = viewOf(state, me.id);
    const chance = (dc) => Math.min(1, Math.max(0, (21 + (skills.investigation ?? checks.int) - dc) / 20));
    for (const { by, label, dc } of encounter.marks.filter(({ kind, on }) => kind === 'phantasm' && on === me.id)) {
      add({ chance: chance(dc), id: `action:study:phantasm:${by}`, kind: 'action', cost: 'action', label: `Study what hurts it (${label})`, action: { type: 'study', id: me.id, phantasm: by } });
    }
    for (const { id, label, image, unaffected } of encounter.zones) {
      if (!image || unaffected.includes(me.id)) continue;
      add({ chance: chance(image.dc), id: `action:study:${id}`, kind: 'action', cost: 'action', label: `Study the image (${label})`, action: { type: 'study', id: me.id, zone: id } });
    }
  }
  addDelivered(state, me, listed, add);
}

/**
 * Find Familiar: "when you cast a spell with a range of touch, your familiar can deliver the touch.
 * Your familiar must be within 100 feet of you, and it must take a Reaction to deliver the touch."
 */
function addDelivered(state, me, listed, add) {
  const { spells } = around(state).catalog;
  const familiar = state.encounter.combatants.find((x) => {
    // Witch 2.0's familiar delivers a touch as well.
    const feet = x.summon?.by === me.id && (x.summon.source === 'witch-2:familiar-bond' ? 100 : spells[x.summon.source]?.mechanics?.summon?.delivers);
    return feet && x.position && !isDown(state, x) && canReact(state, x.id) && feetTo(state, me.id, x.id) <= feet;
  });
  if (!familiar) return;
  for (const { action, cost, label } of listed) {
    const { range, mechanics: m } = spells[action.spell] ?? {};
    if (range !== 'Touch' || !m || m.no_combat_effect) continue;
    const base = effectOf(state, action);
    const helps = isHelpful(m) || m.wielded;
    for (const x of state.encounter.combatants) {
      if (!x.position || isDead(state, x) || (x.side === me.side) !== Boolean(helps) || x.id === familiar.id || x.id === me.id) continue;
      if ((x.side !== me.side && isHiddenFrom(state, me.id, x.id)) || feetTo(state, familiar.id, x.id) > 5) continue;
      for (const { name, change } of m.damage_types?.length ? [{ change: { damage_type: m.damage_types[0] } }] : castWays(state, m, x.id)) {
        add({
          id: ['spell:familiar', action.spell, action.slot_level && `slot-${action.slot_level}`, name, x.id].filter(Boolean).join(':'), kind: 'spell', cost,
          label: `${label}${name ? ` (${name})` : ''} at ${x.name}, through ${familiar.name}`, target: x.id,
          // Its caster can be anywhere within 100 feet of the familiar.
          ...(base ? { does: { ...base, range: 500, reach: 500 } } : {}),
          action: { ...action, targets: [x.id], through: familiar.id, ...change },
        });
      }
    }
  }
}
