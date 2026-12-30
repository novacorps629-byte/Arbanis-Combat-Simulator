// The options of the Druid's and the Ranger's spells that ask for more than a target, and what those
// spells go on doing on later turns. Trees and plants are where the map says so ("trees" and
// "plants" among its squares). Page numbers are from the SRD 5.2.1.

import * as engine from '../../engine/dist/index.js';
import { placeArea } from '../core/area.js';
import { key, parseSquare, spaceForSize, spaceSquares, squareName, standBlocked } from '../core/grid.js';
import { addPins } from './arbanis-spells.js';
import { effectOf } from './effects.js';
import { BOIL_OVER, BOILS_WITHIN, seesPlace } from './cauldron.js';
import { around, castingFor, context, introduce, isDead, memberOf, viewOf } from './fight.js';
import { addTask, doNext } from './moments.js';
import { feetBetween, spaceOf } from './movement.js';

const nothing = { dice: 0, flat: 0, types: [] };
const isHere = (state) => (x) => x.position && !isDead(state, x);
const enemiesOf = (state, me) => state.encounter.combatants.filter((x) => x.side !== me.side && x.hidden === null && isHere(state)(x));
const alliesOf = (state, me) => state.encounter.combatants.filter((x) => x.side === me.side && isHere(state)(x));
const spellCalled = (state, label) => Object.values(around(state).catalog.spells).find(({ name }) => name === label);
/** The spells it keeps up that can be used again, as the engine remembers them. */
const keptBy = (state, me) => state.encounter.marks.filter(({ kind, by }) => kind === 'kept' && by === me.id);
const nearestFirst = (state, me, list) => {
  const feet = (x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id));
  return [...list].sort((a, b) => feet(a) - feet(b));
};

/** Whether something `size` squares wide could stand here. */
function isFree(state, at, size) {
  const { map } = around(state);
  if (at.x < 0 || at.y < 0 || at.x + size > map.width || at.y + size > map.height || standBlocked(map, at, size)) return false;
  const own = new Set(spaceSquares({ position: at, size }).map(({ x, y }) => key(x, y)));
  return !state.encounter.combatants.some((x) => isHere(state)(x) && (x.altitude ?? 0) < 5 * size && spaceSquares(spaceOf(state, x.id)).some(({ x: a, y: b }) => own.has(key(a, b))));
}

/** Free places for something `size` squares wide, near a creature, the nearest to it first. */
export function placesNear(state, id, size, feet) {
  const space = typeof id === 'string' ? spaceOf(state, id) : id;
  const { x, y } = space.position;
  const far = feet / 5 + size;
  const found = [];
  for (let ax = x - far; ax <= x + far; ax++) {
    for (let ay = y - far; ay <= y + far; ay++) {
      const at = { x: ax, y: ay };
      const away = feetBetween(state, space, { position: at, size, altitude: 0 });
      if (away <= feet && isFree(state, at, size)) found.push({ at, away });
    }
  }
  return found.sort((a, b) => a.away - b.away).map(({ at }) => at);
}

const insideOf = (state, area, origin, point) => {
  const { squares } = placeArea(around(state).map, area, origin, { point });
  return (x) => spaceSquares(spaceOf(state, x.id)).some(({ x: a, y: b }) => squares.has(key(a, b)));
};

// --- creatures that a spell brings ------------------------------------------------------------------

/** How many squares wide a form is, such as 2 for a Giant Insect (page 136): the first asked for. */
function broughtBy(state, { mechanics }, wanted) {
  const { catalog } = around(state);
  const { forms } = mechanics.summon;
  const form = forms.find(({ id }) => id === wanted?.forms?.[0]) ?? forms[0];
  const { size } = form.summon ? catalog.summons[form.summon].stat_block : catalog.monsters[form.monster];
  return spaceForSize(size.replace(/\{(\w+)\}/, (_, name) => form.choices[name]));
}
const COMPANION = 'druid:wild-companion';

/** A spell that brings a creature needs a free place for it that its caster can see, within range. */
export function arrivalRefusal(state, action) {
  if (action.feature === BOIL_OVER) {
    const { to } = action;
    if (!to) return 'Say where the mephit appears, with "to".';
    if (!isFree(state, to, 1)) return `There is no room at ${squareName(to)} for a mephit.`;
    if (feetBetween(state, spaceOf(state, action.id), { position: { x: to.x, y: to.y }, size: 1, altitude: 0 }) > BOILS_WITHIN) return `${squareName(to)} is too far away for Boil Over.`;
    const witch = memberOf(state, action.id);
    return seesPlace(state, witch, to) ? null : `${witch.name} can't see ${squareName(to)}, and Boil Over needs that.`;
  }
  const spell = around(state).catalog.spells[action.type === 'cast' ? action.spell : action.feature === COMPANION && 'find-familiar'];
  if (!spell?.mechanics?.summon || action.item || spell.item_power) return null;
  const { to } = action;
  const size = broughtBy(state, spell, action.summon);
  if (!to) return `Say where the creature of ${spell.name} appears, with "to".`;
  const space = { position: { x: to.x, y: to.y }, size, altitude: 0 };
  if (!isFree(state, to, size)) return `There is no room at ${squareName(to)} for the creature of ${spell.name}.`;
  if (feetBetween(state, spaceOf(state, action.id), space) > Number.parseInt(spell.range, 10)) return `${squareName(to)} is out of the range of ${spell.name}.`;
  return null;
}

/**
 * What the spirits of the summoning spells outside the SRD do (P53): the average damage of an attack
 * at the spell's own level, one more for each level of the slot, and Hit Points in the same way.
 */
const SPIRITS = {
  'summon-celestial': { hp: 40, more: 10, avenger: 9, defender: 8.5 },
  'summon-aberration': { hp: 40, more: 10, beholderkin: 7.5, 'mind-flayer': 7.5, slaad: 8.5 },
  'summon-beast': { hp: 30, more: 5, air: 8.5, land: 8.5, water: 8.5 },
  'summon-fey': { hp: 30, more: 10, fuming: 10, mirthful: 10, tricksy: 10 },
  'summon-construct': { hp: 40, more: 15, clay: 8.5, metal: 8.5, stone: 8.5 },
};

/** Puts it on the map, once the spell has gone through. */
addTask('arrives', (work, { by, spell, to }) => {
  for (const { id, position, summon } of work.state.encounter.combatants) {
    if (position || summon?.by !== by || summon.source !== spell) continue;
    // The others of several, such as Animate Objects makes, as near to the first as they fit.
    const { size } = spaceOf(work.state, id);
    const at = isFree(work.state, to, size) ? to : placesNear(work.state, { position: to, size: 1, altitude: 0 }, size, 60)[0] ?? placesNear(work.state, by, size, 60)[0];
    if (!at) continue;
    work.act({ type: 'place', id, x: at.x, y: at.y });
    work.events.push({ type: 'arrives', who: id, creature: introduce(work.state, memberOf(work.state, id)) });
    // A familiar "rolls its own Initiative and acts on its own turn" (page 130).
    if (summon.turn !== 'own') continue;
    work.act({ type: 'roll_initiative', ids: [id] });
    // Prescience may come before that roll, and then the order is told once it is made.
    doNext(work, { kind: 'ordered' });
  }
});

addTask('ordered', (work) => {
  work.events.push({ type: 'order', order: [...work.state.encounter.order] });
});

/** Spells that some subclasses can cast without Concentration, with the rule that lets them. */
const UNBOUND = { 'summon-aberration': 'create_thrall', 'summon-fey': 'fey_reinforcements' };

function summons(state, me, { spell, slot, range, phantasm }, offer) {
  const { mechanics } = spell;
  const [enemy] = nearestFirst(state, me, enemiesOf(state, me));
  const { rules } = viewOf(state, me.id);
  const { attack_bonus: bonus = 0, modifier = 0 } = castingFor(state, me.id, spell);
  // Beside the nearest enemy, or else beside its caster.
  const placed = (form) => {
    const size = broughtBy(state, spell, { forms: [form.id] });
    const near = placesNear(state, me.id, size, range);
    const beside = enemy && placesNear(state, enemy.id, size, 5).find((at) => near.some(({ x, y }) => x === at.x && y === at.y));
    return { at: beside ?? near[0], squares: near };
  };
  if (mechanics.summon.count_ability) {
    animates(state, me, { spell, slot, range, bonus, modifier, placed }, offer);
    return;
  }
  if (mechanics.summon.shares) {
    dragons(state, me, { spell, slot, range, bonus, placed }, offer);
    return;
  }
  // Another spirit would end the one it keeps up now. That is a waste while that one is still healthy.
  const kept = state.encounter.combatants.some((x) => x.summon?.by === me.id && x.summon.concentration && !isDead(state, x) && viewOf(state, x.id).hp > viewOf(state, x.id).max_hp / 2);
  for (const form of mechanics.summon.forms) {
    // Poison Jab (page 136): 1d6 + 3 and the spell's level, and 1d4, half the spell's level of times.
    const spirit = SPIRITS[spell.id];
    const damage = (spirit ? spirit[form.id] : 9) + slot;
    // A phantasm of an Illusionist's has half the Hit Points, and a spirit of the air has fewer.
    const less = (phantasm ? 0.5 : 1) * (form.id === 'air' ? 2 / 3 : 1);
    const hp = less * (spirit ? spirit.hp + spirit.more * (slot - spell.level) : 30 + 10 * (slot - 4));
    const does = { roll: 'none', damage: nothing, range, level: slot, concentration: true, summons: { bonus, damage, attacks: Math.floor(slot / 2), hp } };
    const { at, squares } = placed(form);
    if (!at) continue;
    // Create Thrall: without Concentration, for a minute (P53). A fight is over by then, so the computer
    // has no use for the other way.
    const freely = Boolean(UNBOUND[spell.id]) && rules.includes(UNBOUND[spell.id]);
    for (const unbound of freely ? [true, false] : [false]) {
      offer(undefined, { targets: [], summon: { forms: [form.id] }, to: at, ...(unbound ? { unbound } : {}) }, {
        way: unbound ? `${form.name}, without Concentration` : form.name, choose: { to: { feet: range, squares: squares.map(squareName) } }, does: { ...does, concentration: !unbound, ...(!unbound && (freely || kept) ? { useless: true } : {}) },
      });
    }
  }
}

/**
 * Animate Objects (page 108): as many Medium objects as the caster's modifier, or half as many Large
 * ones, or a third as many that are Huge. There are always enough loose objects about.
 */
function animates(state, me, { spell, slot, range, bonus, modifier, placed }, offer) {
  const more = slot - spell.level;
  // The Slam of each size: dice and what they grow by, and whether the caster's modifier counts.
  const slams = { medium: [2.5, 2.5, 3], large: [7, 3.5, 3 + modifier], huge: [13, 6.5, 3 + modifier] };
  const { forms } = spell.mechanics.summon;
  for (const [id, [dice, up, flat]] of Object.entries(slams)) {
    const form = forms.find((x) => x.id === id);
    const count = Math.floor(Math.max(0, modifier) / form.weight);
    if (!count) continue;
    const { at, squares } = placed(form);
    const does = { roll: 'none', damage: nothing, range, level: slot, concentration: true, summons: { bonus, damage: dice + up * more + flat, attacks: count, hp: { medium: 10, large: 20, huge: 40 }[id] * count } };
    if (at) offer(undefined, { targets: [], summon: { forms: Array(count).fill(id) }, to: at }, { way: `${count} ${form.name}${count > 1 ? 's' : ''}`, choose: { to: { feet: range, squares: squares.map(squareName) } }, does });
  }
}

/**
 * Summon Dragon (page 166): half the spell's level of Rends and a Breath Weapon a turn, and its
 * caster shares one Resistance of its. A Draconic Sorcerer of level 18 can do without Concentration.
 */
function dragons(state, me, { spell, slot, range, bonus, placed }, offer) {
  const [form] = spell.mechanics.summon.forms;
  const { at, squares } = placed(form);
  if (!at) return;
  const types = around(state).catalog.summons[form.summon].choices.resistance;
  const enemy = nearestFirst(state, me, enemiesOf(state, me))[0]?.id;
  const deals = new Set(state.encounter.combatants.filter((x) => x.side !== me.side).flatMap(({ id }) => Object.keys(state.learnt[me.side]?.[id]?.deals ?? {})));
  const { shrugs = [] } = state.learnt[me.side]?.[enemy] ?? {};
  // What an enemy has been seen to deal first, and nothing that the nearest one shrugs off.
  const worth = (type) => (deals.has(type) ? 2 : 0) - (shrugs.includes(type) ? 1 : 0) + (type === 'fire' ? 0.5 : 0);
  const resistance = [...types].sort((a, b) => worth(b) - worth(a))[0];
  // Its breath is another choice (page 166): of a type that the enemy isn't known to shrug off.
  const breath = ['fire', ...types].find((type) => !shrugs.includes(type)) ?? resistance;
  const attacks = Math.floor(slot / 2);
  const does = { roll: 'none', damage: nothing, range, level: slot, summons: { bonus, damage: 7.5 + slot + 5 / attacks, attacks, hp: 50 + 10 * (slot - 5) } };
  const free = me.character !== null && viewOf(state, me.id).rules.includes('dragon_companion');
  for (const unbound of free ? [true, false] : [false]) {
    offer(undefined, { targets: [], summon: { forms: [form.id], choices: { resistance, breath } }, to: at, ...(unbound ? { unbound } : {}) }, {
      way: [`${resistance}, breathing ${breath}`, unbound && 'without Concentration'].filter(Boolean).join(', '), choose: { to: { feet: range, squares: squares.map(squareName) }, resistance: types, breath: types },
      does: { ...does, concentration: !unbound },
    });
  }
}

/**
 * Wild Companion (page 42): "you can expend a spell slot or a use of Wild Shape to cast the Find
 * Familiar spell". Here it takes the use, which Wild Resurgence can give back for a slot.
 */
export function offerCompanion(state, me, entry, add) {
  const { combatants } = state.encounter;
  const { mechanics } = around(state).catalog.spells['find-familiar'];
  if (combatants.some(({ summon }) => summon?.by === me.id && summon.source === 'find-familiar')) return;
  const [at] = placesNear(state, me.id, 1, 10);
  if (!at) return;
  for (const { id, name } of mechanics.summon.forms) {
    add({ kind: 'feature', cost: entry.cost, label: `${entry.label}: ${name}`, action: { ...entry.action, summon: { forms: [id] }, to: at } });
  }
}

// --- the spells ---------------------------------------------------------------------------------------

/** Conjure Animals: the pack beside each enemy, with whom it reaches there. */
function packs(state, me, { action, spell, range }, offer) {
  const { area, zone } = spell.mechanics;
  const base = effectOf(state, action);
  const does = { ...base, area: undefined, zone: undefined };
  const enemies = enemiesOf(state, me);
  for (const x of nearestFirst(state, me, enemies)) {
    const at = placesNear(state, x.id, zone.space, area.size).find((point) => feetBetween(state, spaceOf(state, me.id), { position: point, size: zone.space, altitude: 0 }) <= range);
    if (!at) continue;
    const isIn = insideOf(state, area, { position: at, size: zone.space }, at);
    const parts = enemies.filter(isIn).map(({ id }) => ({ target: id, does: { ...does, level: 0, concentration: false } }));
    if (parts.length) offer(x.id, { targets: [], area: { point: at } }, { choose: { area }, does: { ...does, parts } });
  }
}

/** Moving the pack along, up to 30 feet, on a turn its caster moves too. */
function addPacks(state, me, add) {
  const { spells } = around(state).catalog;
  const enemies = enemiesOf(state, me);
  for (const zone of state.encounter.zones.filter(({ by, point }) => by === me.id && point)) {
    const feet = spells[zone.spell]?.mechanics?.zone?.moves_along;
    if (!feet || !me.moved || zone.heals) continue;
    const from = { position: zone.point, size: zone.space, altitude: 0 };
    const already = insideOf(state, zone.area, from, zone.point);
    const average = (dice) => { const [n, sides] = dice.split('d').map(Number); return (n * (sides + 1)) / 2; };
    const damage = { dice: zone.damage.reduce((sum, { dice }) => sum + (dice ? average(dice) : 0), 0), flat: 0, types: zone.damage.map(({ type }) => type) };
    const does = { roll: 'save', ability: zone.save.ability, dc: zone.save.dc, half: false, damage };
    for (const x of enemies.filter((y) => !already(y))) {
      const at = placesNear(state, x.id, zone.space, zone.area.size).find((point) => feetBetween(state, from, { position: point, size: zone.space, altitude: 0 }) <= feet);
      if (!at) continue;
      const isIn = insideOf(state, zone.area, { position: at, size: zone.space }, at);
      const parts = enemies.filter((y) => isIn(y) && !already(y)).map(({ id }) => ({ target: id, does }));
      add({
        id: `spell:move:${zone.id}:${x.id}`, kind: 'spell', cost: 'free', label: `Move ${zone.label} to ${x.name}`, target: x.id, does: { ...does, parts },
        choose: { area: { point: true } }, action: { type: 'move_zone', id: me.id, zone: zone.id, point: at },
      });
    }
  }
}

/**
 * Plant Growth: over all the enemies it can reach. "You can exclude one or more areas of any size":
 * it leaves out every square that is nearer to someone of its own side.
 */
function growth(state, me, { spell, range, slot }, offer) {
  const { map } = around(state);
  const { area } = spell.mechanics;
  const enemies = enemiesOf(state, me).filter((x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= range);
  if (!enemies.length || !map.plants.size) return;
  const middle = (of) => Math.round(enemies.reduce((sum, x) => sum + of(x), 0) / enemies.length);
  const point = { x: middle((x) => x.position.x), y: middle((x) => x.position.y) };
  const { squares } = placeArea(map, area, null, { point });
  const far = (list, at) => Math.min(...list.map((x) => feetBetween(state, spaceOf(state, x.id), { position: at, size: 1, altitude: 0 })));
  const allies = alliesOf(state, me);
  const except = [];
  const grown = new Set();
  for (const name of map.plants) {
    if (!squares.has(name)) continue;
    const [x, y] = name.split(',').map(Number);
    if (far(allies, { x, y }) <= far(enemies, { x, y })) except.push({ x, y });
    else grown.add(name);
  }
  const mired = enemies.filter((x) => !x.altitude && grown.has(key(x.position.x, x.position.y)) && far(allies, x.position) > 5);
  const parts = mired.map(({ id }) => ({ target: id, does: { roll: 'none', damage: nothing, conditions: [{ condition: 'mired' }] } }));
  if (grown.size) offer(undefined, { targets: [], area: { point }, except }, { choose: { area: { ...area, range }, except: true }, does: { roll: 'none', damage: nothing, range, level: slot, parts } });
}

/** Speak with Plants: the way through them, or no way (page 164). */
function tends(state, me, offer) {
  const { map } = around(state);
  if (!map.plants.size) return;
  offer(undefined, { targets: [], area: {}, word: 'clear' }, { way: 'clear the way' });
  offer(undefined, { targets: [], area: {}, word: 'thicken' }, { way: 'close the way' });
}

/** Shillelagh: on each Club or Quarterstaff it holds. */
function imbues(state, me, { spell }, offer) {
  const { catalog } = around(state);
  const { weapons, dice } = spell.mechanics.imbues;
  if (me.character === null) return;
  const { attacks, level, modifiers } = viewOf(state, me.id);
  const casting = castingFor(state, me.id, spell);
  const names = new Set(state.characters[me.character].state.inventory.map(({ item, base }) =>
    weapons.includes(base ?? item) && (catalog.magic_items[item] ?? catalog.weapons[item])?.name));
  const [n, sides] = dice[[5, 11, 17].filter((at) => level >= at).length].split('d').map(Number);
  for (const line of attacks.filter(({ name, kind }) => names.has(name) && kind === 'melee')) {
    const better = Math.max(0, (casting.modifier ?? 0) - modifiers[line.ability]);
    const strike = { bonus: line.attack_bonus + better, damage: (n * (sides + 1)) / 2 + (line.damage_parts[0]?.bonus ?? 0) + better };
    offer(undefined, { targets: [me.id], weapon: line.name }, { way: line.name, does: { roll: 'none', damage: nothing, range: 0, strike } });
  }
}

/** Heat Metal: whoever wears or holds metal. */
function heats(state, me, { action, targets, range }, offer) {
  const does = effectOf(state, action);
  for (const id of targets.ids) {
    const x = memberOf(state, id);
    if (x.side === me.side || x.hidden !== null || !engine.metalOn(context(state), x)) continue;
    offer(id, { targets: [id] }, { does: { ...does, range, ...hinders } });
  }
}
/** What the burnt have until the caster's next turn. */
const hinders = { modifiers: [{ on: 'hit', rolls: ['attack', 'check'], mode: 'disadvantage', until: 'start_of_your_next_turn' }] };

/** The options of a spell that this file knows. Returns false for any other. */
export function offerNature(state, me, { action, targets }, offer) {
  const spell = around(state).catalog.spells[action.spell];
  const m = spell?.mechanics;
  if (!m) return false;
  const about = { action, spell, targets, slot: action.slot_level ?? spell.level, range: (Number.parseInt(spell.range, 10) || 5) + engine.spellRangeBonus(context(state), me, spell), phantasm: /:phantasmal-(beast|fey)$/.test(action.free ?? '') };
  if (m.imbues) imbues(state, me, about, offer);
  else if (m.heats_metal) heats(state, me, about, offer);
  else if (m.zone?.moves_along) packs(state, me, about, offer);
  else if (m.tends_plants) tends(state, me, offer);
  else if (m.zone?.plants) growth(state, me, about, offer);
  else if (m.zone?.bars_except) offer(undefined, { targets: [], area: {} }, { does: { roll: 'none', damage: nothing, range: 0, level: about.slot, concentration: true, shell: { size: m.area.size, except: m.zone.bars_except.map((type) => type.toLowerCase()) } } });
  else if (['giant-insect', 'animate-objects', 'summon-dragon', ...Object.keys(SPIRITS)].includes(spell.id) && m.summon) summons(state, me, about, offer);
  else return false;
  return true;
}

// --- later turns ----------------------------------------------------------------------------------------

/** What the spells it keeps up can do again: Call Lightning, Heat Metal, Conjure Animals, Tree Stride. */
export function addNature(state, me, { add, canPay }) {
  addPacks(state, me, add);
  for (const { label, kept } of keptBy(state, me)) {
    const spell = spellCalled(state, label);
    const { again, strides, heats_metal: metal } = spell.mechanics;
    if (strides) addStrides(state, me, { spell, feet: strides }, add);
    if (!again || !canPay[again.economy]) continue;
    const does = { ...effectOf(state, { type: 'cast', id: me.id, spell: spell.id, slot_level: kept.slot_level }), level: 0, above: 0, concentration: false, keeps: undefined };
    const option = (x, more, change = {}) => ({
      id: `spell:again:${spell.id}:${x.id}`, kind: 'spell', cost: again.economy, label: `${label} again at ${x.name}`, target: x.id, ...more,
      action: { type: 'again', id: me.id, spell: spell.id, ...change },
    });
    if (spell.mechanics.unique === 'pins_and_needles') {
      addPins(state, me, { spell, kept, does }, add);
      continue;
    }
    if (metal) {
      const x = memberOf(state, kept.target);
      // Nobody is burnt by a weapon that lies on the ground.
      if (!x || isDead(state, x) || (kept.metal === 'weapon' && state.dropped?.includes(x.id))) continue;
      add(option(x, { does: { ...does, ...hinders, range: Number.parseInt(spell.range, 10) } }));
      continue;
    }
    if (kept.point) addBolts(state, me, { spell, kept, does, option }, add);
  }
}

/** Call Lightning: a bolt on each enemy under the cloud, where it catches the most and no friends. */
function addBolts(state, me, { spell, kept, does, option }, add) {
  const { mechanics: { area, again } } = spell;
  const enemies = enemiesOf(state, me);
  const allies = alliesOf(state, me);
  const one = { ...does, area: undefined };
  for (const x of enemies) {
    const { position: { x: left, y: top }, size } = spaceOf(state, x.id);
    const spots = [];
    for (let px = left - 0.5; px <= left + size + 0.5; px += 0.5) {
      for (let py = top - 0.5; py <= top + size + 0.5; py += 0.5) {
        if (Number.isInteger(px) !== Number.isInteger(py)) continue;
        const point = { x: px, y: py };
        if (Math.hypot(px - kept.point.x, py - kept.point.y) * 5 > again.around) continue;
        const isIn = insideOf(state, area, null, point);
        if (!isIn(x)) continue;
        spots.push({ point, caught: enemies.filter(isIn), hurt: allies.filter(isIn).length });
      }
    }
    const [best] = spots.sort((a, b) => a.hurt - b.hurt || b.caught.length - a.caught.length);
    if (!best) continue;
    // With a friend beside every point, it is left to whoever plays it by hand.
    const parts = best.caught.map(({ id }) => ({ target: id, does: one }));
    add(option(x, { choose: { area: { ...area, around: again.around } }, ...(best.hurt ? {} : { does: { ...one, parts } }) }, { area: { point: best.point } }));
  }
}

const besideTree = (state, map, at, size) => [...map.trees].filter((name) => {
  const [x, y] = name.split(',').map(Number);
  return feetBetween(state, { position: at, size, altitude: 0 }, { position: { x, y }, size: 1, altitude: 0 }) <= 5;
});

/** Why a creature can't step into this tree, or out of another one there (page 170). */
export function treeRefusal(state, { type, id, tree, to }) {
  if (type !== 'stride') return null;
  const { map } = around(state);
  if (!tree || !to || !map.trees.has(key(tree.x, tree.y))) return 'There is no tree on that square.';
  const { position, size } = spaceOf(state, id);
  if (!besideTree(state, map, position, size).includes(key(tree.x, tree.y))) return 'That tree is more than 5 feet away.';
  return besideTree(state, map, to, size).length ? null : `${squareName(to)} isn't within 5 feet of a tree.`;
}

function addStrides(state, me, { spell }, add) {
  const { map } = around(state);
  const { position, size } = spaceOf(state, me.id);
  const [from] = besideTree(state, map, position, size);
  if (!from) return;
  const [x, y] = from.split(',').map(Number);
  const squares = [];
  for (let ty = 0; ty < map.height; ty++) {
    for (let tx = 0; tx < map.width; tx++) {
      const to = { x: tx, y: ty };
      if (isFree(state, to, size) && besideTree(state, map, to, size).length) squares.push(squareName(to));
    }
  }
  const enemies = enemiesOf(state, me);
  const away = (name) => Math.min(...enemies.map(({ position: p }) => { const at = parseSquare(name); return Math.max(Math.abs(p.x - at.x), Math.abs(p.y - at.y)); }));
  squares.sort((a, b) => away(b) - away(a));
  squares.slice(0, 5).some((name) => add({
    id: `spell:stride:${spell.id}`, kind: 'move', cost: 'movement', label: `${spell.name} from ${squareName({ x, y })} to ${name}`,
    choose: { to: { trees: true, squares } }, action: { type: 'stride', id: me.id, tree: { x, y }, to: parseSquare(name) },
  }));
}
