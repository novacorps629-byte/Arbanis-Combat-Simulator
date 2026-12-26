// The Cleric's and the Paladin's options (Build Plan, P22): what has to be picked with their
// spells, where their areas are put, what their features and their steed can do, the light they
// shed, and what they cast before a fight. Page numbers are from the SRD 5.2.1.

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { placeArea } from '../core/area.js';
import { distance, key, spaceForSize, spaceSquares, squareName, standBlocked } from '../core/grid.js';
import { around, context, engineCheck, isDead, isDown, memberOf, viewOf } from './fight.js';
import { beforeWith } from './highest-options.js';
import { spaceOf } from './movement.js';

const averageOf = (dice) => {
  const { groups, modifier } = parseDice(dice);
  return groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, modifier);
};
/** What an option does, for the tactics. */
const doing = (more) => ({ roll: 'none', damage: { dice: 0, flat: 0, types: [] }, ...more });
const sheetOf = (state, { character }) => {
  if (character === null) return null;
  const { build, state: now } = state.characters[character];
  return engine.computePlaySheet(build, now, around(state).catalog);
};
const present = (state) => state.encounter.combatants.filter((x) => x.position && !isDead(state, x));
const friendsOf = (state, me) => present(state).filter(({ side }) => side === me.side);
const enemiesOf = (state, me) => present(state).filter((x) => x.side !== me.side && x.hidden === null);
const feetTo = (state, a, b) => distance(around(state).map, spaceOf(state, a.id), spaceOf(state, b.id));
const nearestFirst = (state, me, list) => [...list].sort((a, b) => feetTo(state, me, a) - feetTo(state, me, b));

// --- what is picked with a spell ----------------------------------------------------------------------

/**
 * The damage type that its side has been hurt by the most, among those a spell can be cast for. It
 * is what everyone there has felt. Without that, `known` is false and it is a guess.
 */
export function likelyType(state, side, types) {
  const felt = {};
  for (const [id, { deals = {} }] of Object.entries(state.learnt[side] ?? {})) {
    const x = memberOf(state, id);
    if (!x || isDown(state, x)) continue;
    for (const type of types) if (deals[type]) felt[type] = (felt[type] ?? 0) + deals[type];
  }
  const [first] = Object.keys(felt).sort((a, b) => felt[b] - felt[a]);
  const guess = ['fire', 'slashing'].find((type) => types.includes(type)) ?? types[0];
  return { type: first ?? guess, known: first !== undefined };
}

/** Which of these spells has modifiers for a type that is picked, such as Protection from Energy. */
const picksType = (m) => Boolean(m?.damage_types && m.modifiers?.some((x) => x.chosen_type));

/**
 * What is picked with a spell when nobody says otherwise, and so what the computer takes: Contagion
 * against the save that would end it, Bestow Curse for the action it can cost, Blindness.
 */
/**
 * The ability to choose for Hex: with Eldritch Hex (Great Old One, P53) its target saves badly with
 * it too, so the one that most of the caster's own spells ask for.
 */
function hexed(state, me) {
  if (me.character === null || !viewOf(state, me.id).rules.includes('eldritch_hex')) return 'str';
  const { build, state: now } = state.characters[me.character];
  const asked = engine.computePlaySheet(build, now, around(state).catalog).spells
    .flatMap(({ id }) => around(state).catalog.spells[id]?.mechanics?.save?.ability ?? []);
  const often = (ability) => asked.filter((x) => x === ability).length;
  return ['wis', 'con', 'dex', 'int', 'str', 'cha'].reduce((best, x) => (often(x) > often(best) ? x : best));
}
export function usualPicks(state, me, m) {
  if (picksType(m)) return { damage_type: likelyType(state, me.side, m.damage_types).type };
  // Spirit Guardians (page 164): Radiant "if you are good or neutral", and its own side unaffected.
  if (m?.zone?.designate) return { ...(m.damage_types ? { damage_type: m.damage_types[0] } : {}), unaffected: state.encounter.combatants.filter(({ side }) => side === me.side).map(({ id }) => id) };
  // Weird (page 174): "Each creature of your choice" in its area.
  if (m?.save?.spares === 'chosen') return { unaffected: state.encounter.combatants.filter(({ side }) => side === me.side).map(({ id }) => id) };
  if (m?.choose_condition) return { condition: m.conditions[0].condition };
  if (m?.choices?.includes('dodge')) return { choice: 'dodge' };
  if (m?.choose_ability && m.conditions?.some(({ tally }) => tally)) return { ability: 'con' };
  if (m?.choose_ability && m.mark) return { ability: hexed(state, me) };
  return null;
}

/** The ways to cast one of these spells on one target, or null when castWays knows it. */
export function holyWays(state, m, target) {
  if (!m) return null;
  const { catalog } = around(state);
  if (picksType(m)) {
    const { type } = likelyType(state, memberOf(state, target).side, m.damage_types);
    return [{ name: type, change: { damage_type: type }, choose: { damage_type: m.damage_types } }];
  }
  if (m.choose_condition) return m.conditions.map(({ condition }) => ({ name: catalog.conditions[condition].name, change: { condition } }));
  if (m.choices && m.targets) {
    return m.choices.map((choice) => (choice === 'ability'
      ? { name: 'ability: wis', change: { choice, ability: 'wis' }, choose: { ability: m.choose_ability } }
      : { name: choice, change: { choice } }));
  }
  if (m.choose_ability) {
    const ability = m.conditions?.some(({ tally }) => tally) ? 'con' : m.mark ? hexed(state, memberOf(state, state.encounter.order[state.encounter.turn])) : 'str';
    return [{ name: ability, change: { ability }, choose: { ability: m.choose_ability } }];
  }
  if (m.lifts_curses) return isCursed(state, target) ? [{ change: {} }] : [];
  if (m.removes?.includes('curse')) {
    const { conditions } = viewOf(state, target);
    const { character } = memberOf(state, target);
    const lost = character === null ? memberOf(state, target) : state.characters[character].state;
    const ends = m.removes.filter((id) =>
      id === 'curse' ? isCursed(state, target)
        : id === 'max_hp' ? lost.max_hp_lost > 0
          : id === 'ability_score' ? Object.values(lost.ability_lost ?? {}).some((points) => points > 0)
        : id === 'exhaustion' ? character !== null && state.characters[character].state.exhaustion > 0
          : conditions.includes(id));
    return ends.map((condition) => ({ name: catalog.conditions[condition]?.name ?? REDUCED[condition] ?? 'curse', change: { condition } }));
  }
  return null;
}

/** What else Greater Restoration gives back. */
const REDUCED = { max_hp: 'Hit Point maximum', ability_score: 'ability score' };

/** The cursed magic items that a creature is attuned to, by name: Remove Curse ends the Attunement. */
function cursedItems(state, id) {
  const { catalog } = around(state);
  return engine.carrierOf(context(state), memberOf(state, id)).inventory
    .filter(({ item, attuned }) => attuned && catalog.magic_items[item]?.cursed)
    .map(({ item }) => catalog.magic_items[item].name);
}

/** The curses that spells put on a creature, by name. Everyone can see that they are there. */
export function cursesOn(state, id) {
  const { conditions } = around(state).catalog;
  return [
    ...state.encounter.effects.filter((x) => x.target === id && conditions[x.condition]?.curse),
    ...state.encounter.marks.filter((x) => x.on === id && (x.modifier?.curse || (x.kind === 'quarry' && x.label === 'Hex'))),
  ].map(({ label }) => label);
}

const isCursed = (state, id) => cursesOn(state, id).length + cursedItems(state, id).length > 0;

// --- where an area goes -----------------------------------------------------------------------------------

/** The spells whose options say themselves what they do, so that effects.js leaves them out. */
export const isPlaced = (m) => Boolean(m.picks || m.clears_fog || m.zone?.flat_damage || m.zone?.aura?.modifier?.revives || typeof m.zone?.light === 'object' || m.zone?.water || m.zone?.bursts || m.zone?.keeps_out);

const inSquares = (state, squares) => (x) => spaceSquares(spaceOf(state, x.id)).some(({ x: a, y: b }) => squares.has(key(a, b)));
const castingOf = (state, me, spell) => {
  const { spellcasting } = viewOf(state, me.id);
  const source = sheetOf(state, me)?.spells.find(({ id }) => id === spell.id)?.source;
  return spellcasting.find((line) => line.source === source) ?? spellcasting[0] ?? {};
};

/** Mass Cure Wounds (page 147): the Sphere that helps the most, and the six who need it most. */
function massHealing(state, me, spell, { level, limited, ...cost }, range, offer) {
  const m = spell.mechanics;
  const hurt = friendsOf(state, me).filter((x) => viewOf(state, x.id).hp < viewOf(state, x.id).max_hp);
  const disciple = viewOf(state, me.id).rules.includes('disciple_of_life') ? 2 + level : 0;
  const heal = averageOf(m.heal.dice) + (level - spell.level) * averageOf(m.upcast?.heal ?? '0') + (castingOf(state, me, spell).modifier ?? 0) + disciple;
  const part = (x) => viewOf(state, x.id).hp / viewOf(state, x.id).max_hp;
  let best = null;
  for (const x of hurt) {
    const point = { x: x.position.x + 0.5, y: x.position.y + 0.5 };
    if (feetTo(state, me, x) > range) continue;
    const { squares } = placeArea(around(state).map, m.area, null, { point });
    const helped = hurt.filter(inSquares(state, squares)).sort((a, b) => part(a) - part(b)).slice(0, m.targets);
    const gives = helped.reduce((sum, y) => sum + Math.min(heal, viewOf(state, y.id).max_hp - viewOf(state, y.id).hp), 0);
    if (!best || gives > best.gives) best = { point, helped, gives, squares };
  }
  if (!best) return;
  const ids = best.helped.map(({ id }) => id);
  const unaffected = present(state).filter(inSquares(state, best.squares)).map(({ id }) => id).filter((id) => !ids.includes(id));
  offer(undefined, { targets: [], area: { point: best.point }, unaffected }, {
    way: best.helped.map(({ name }) => name).join(', '), choose: { area: m.area, unaffected: 'whom it leaves out' },
    does: doing({ heal, ...cost, limited, parts: ids.map((target) => ({ target, does: doing({ heal }) })) }),
  });
}

/** Guardian of Faith (page 137): a free place within 10 feet of an enemy, out of its reach if it can. */
function guardians(state, me, spell, cost, range, offer) {
  const { zone, save } = spell.mechanics;
  const { map } = around(state);
  const size = zone.space;
  const taken = new Set(present(state).flatMap((x) => spaceSquares(spaceOf(state, x.id)).map(({ x: a, y: b }) => key(a, b))));
  const does = doing({
    roll: 'save', ability: save.ability, dc: castingOf(state, me, spell).save_dc, half: true, ...cost,
    damage: { dice: 0, flat: zone.flat_damage.amount, types: [zone.flat_damage.type] },
  });
  const enemies = nearestFirst(state, me, enemiesOf(state, me));
  const spots = [];
  for (const x of enemies) {
    for (let a = x.position.x - 3; a <= x.position.x + 3; a++) {
      for (let b = x.position.y - 3; b <= x.position.y + 3; b++) {
        const at = { position: { x: a, y: b }, size };
        if (a < 0 || b < 0 || a + size > map.width || b + size > map.height || standBlocked(map, at.position, size)) continue;
        if (spaceSquares(at).some((s) => taken.has(key(s.x, s.y))) || distance(map, spaceOf(state, me.id), at) > range) continue;
        const { squares } = placeArea(map, { shape: 'emanation', size: 10 }, at);
        const caught = enemies.filter(inSquares(state, squares));
        if (caught.includes(x)) spots.push({ x, at, caught });
      }
    }
  }
  for (const x of enemies) {
    const own = spots.filter((spot) => spot.x === x).sort((a, b) => b.caught.length - a.caught.length);
    own.slice(0, 4).some(({ at, caught }) => offer(x.id, { targets: [], area: { point: at.position } }, {
      choose: { area: { point: true } }, does: { ...does, parts: caught.map(({ id }) => ({ target: id, does })) },
    }));
  }
}

/** Control Water (page 119), on a map that has any: over the water nearest to an enemy. */
function waters(state, me, spell, cost, range, offer) {
  const { map } = around(state);
  if (!map.water.size) return;
  const m = spell.mechanics;
  const enemies = nearestFirst(state, me, enemiesOf(state, me));
  const does = doing({
    roll: 'save', ability: m.save.ability, dc: castingOf(state, me, spell).save_dc, half: true, ...cost,
    damage: { dice: averageOf(m.damage[0].dice), flat: 0, types: [m.damage[0].type] },
  });
  const [aim = me] = enemies.filter((x) => spaceSquares(spaceOf(state, x.id)).some(({ x: a, y: b }) => map.water.has(key(a, b))));
  const point = { x: Math.max(0, aim.position.x - 10), y: Math.max(0, aim.position.y - 10) };
  for (const choice of m.choices) {
    offer(aim === me ? undefined : aim.id, { targets: [], choice, area: { point } }, {
      way: choice, choose: { area: { point: true } }, ...(choice === 'whirlpool' && aim !== me ? { does: { ...does, parts: [{ target: aim.id, does }] } } : {}),
    });
  }
}

/**
 * The options of a spell that this file places. `offer` is the same as offerSpell's (spell-options.js).
 * Returns false for any other spell.
 */
export function offerHoly(state, me, { action, targets }, offer) {
  const spell = around(state).catalog.spells[action.spell];
  const m = spell?.mechanics;
  if (!m) return false;
  // These take a minute or more: before the fight, or with Divine Intervention.
  if (m.before_fight && !action.free) return true;
  if (!isPlaced(m)) return false;
  const level = action.slot_level ?? spell.level;
  const cost = { level: action.free ? 0 : level, limited: Boolean(action.free), concentration: spell.concentration };
  const range = Number.parseInt(spell.range, 10) || 5;
  const { map } = around(state);
  const middle = ({ position: { x, y } }) => ({ x: x + 0.5, y: y + 0.5 });
  if (m.picks) massHealing(state, me, spell, { ...cost, level }, range, offer);
  else if (m.zone?.flat_damage) guardians(state, me, spell, cost, range, offer);
  else if (m.zone?.water) waters(state, me, spell, cost, range, offer);
  else if (m.zone?.aura?.modifier?.revives) {
    // Aura of Life (page 111): someone at 0 Hit Points in it is up again at the start of its turn.
    const { squares } = placeArea(map, m.area, spaceOf(state, me.id));
    const fallen = friendsOf(state, me).filter((x) => x.character !== null && isDown(state, x)).filter(inSquares(state, squares));
    offer(undefined, { targets: [], area: {} }, { ...(fallen.length ? { does: doing({ heal: 1, ...cost, parts: fallen.map(({ id }) => ({ target: id, does: doing({ heal: 1 }) })) }) } : {}) });
  } else if (typeof m.zone?.light === 'object') {
    // Daylight (page 122) over the magical Darkness it ends, or else where its caster is.
    const dark = state.encounter.zones.filter((z) => z.obscures === 'darkness' && z.point && (z.level ?? 0) <= m.zone.ends_darkness);
    for (const z of dark) {
      const side = state.encounter.combatants.find(({ id }) => id === z.by)?.side ?? null;
      offer(undefined, { targets: [], area: { point: z.point } }, { way: `on ${z.label}`, does: doing({ range, ...cost, dispels: [{ label: z.label, level: 0, side, area: true }] }) });
    }
    if (!dark.length) offer(undefined, { targets: [], area: { point: middle(me) } }, { choose: { area: { ...m.area, range } } });
  } else if (m.clears_fog) {
    // Create or Destroy Water (page 121): a Cube over the fog, from its middle outwards.
    const side = (m.area.size + (m.upcast?.area ?? 0) * (level - spell.level)) / 5;
    for (const z of state.encounter.zones.filter(({ gas }) => gas)) {
      const squares = engine.zoneSquares(state.encounter, z.id, context(state)) ?? [];
      if (!squares.length) continue;
      const mean = (axis) => squares.reduce((sum, at) => sum + at[axis], 0) / squares.length;
      const point = { x: Math.max(0, Math.round(mean('x') - side / 2)), y: Math.max(0, Math.round(mean('y') - side / 2)) };
      const owner = state.encounter.combatants.find(({ id }) => id === z.by)?.side ?? null;
      offer(undefined, { targets: [], area: { point } }, {
        way: `on ${z.label}`, choose: { area: { shape: 'cube', size: side * 5, range } }, does: doing({ range, ...cost, dispels: [{ label: z.label, level: 0, side: owner, area: true }] }),
      });
    }
  } else if (m.zone?.keeps_out) {
    for (const choice of m.choices) offer(undefined, { targets: [], choice, creature_types: m.zone.keeps_out, area: { point: middle(me) } }, { way: choice });
  } else if (m.zone?.bursts) {
    for (const x of nearestFirst(state, me, enemiesOf(state, me)).slice(0, 1)) offer(x.id, { targets: [], area: { point: middle(me) } }, {});
  }
  return true;
}

// --- features, the steed and what a spell goes on doing ---------------------------------------------------

/** Who can have the Temporary Hit Points of Improved Blessed Strikes (page 38): the Cleric, unless another is named. */
export function vitalityFrom(state, me, action) {
  const { level, lists } = around(state).catalog.spells[action.spell];
  if (level !== 0 || !lists.includes('cleric') || !viewOf(state, me.id).rules.includes('sustaining_cantrips')) return {};
  const near = friendsOf(state, me).filter((x) => feetTo(state, me, x) <= 60).map(({ id }) => id);
  return near.length > 1 ? { vitality: near } : {};
}

/** What Lay On Hands can do for each ally (pages 53 and 56), or false for any other feature. */
export function offerLayOnHands(state, me, feature, entry, { offer, canAimAt }) {
  if (!feature.heal?.pooled || !feature.uses) return false;
  const pool = sheetOf(state, me).play.uses.find(({ key: name }) => name === feature.uses);
  const left = pool.max - pool.spent;
  const restores = viewOf(state, me.id).rules.includes('restoring_touch');
  for (const x of friendsOf(state, me).filter(({ id }) => canAimAt(id))) {
    const { hp, max_hp: max, conditions } = viewOf(state, x.id);
    const missing = max - hp;
    if (missing > 0) {
      const amount = Math.min(left, missing);
      offer({ target: x.id, amount }, { label: `${feature.name} on ${x.name}`, target: x.id, choose: { amount: Math.min(left, missing) }, does: doing({ heal: amount, range: 5, limited: true, share: amount / Math.max(1, left) }) });
    }
    if (left < 5) continue;
    const ends = TOUCHED.filter((id) => (restores || id === 'poisoned') && conditions.includes(id)).slice(0, Math.floor(left / 5));
    // Poisoned alone has an option of its own, unless some healing comes with it.
    const only = ends.join() === 'poisoned';
    const spare = left - 5 * ends.length;
    if (only) {
      const amount = Math.min(spare, missing);
      if (amount > 0) offer({ target: x.id, amount, cures: ends }, { label: `${feature.name} on ${x.name}, ending Poisoned too`, target: x.id, choose: { cures: ends, amount }, does: doing({ heal: amount, removes: ends, range: 5, limited: true, share: (amount + 5) / left }) });
    } else if (ends.length) {
      const names = ends.map((id) => around(state).catalog.conditions[id].name).join(', ');
      offer({ target: x.id, amount: undefined, cures: ends }, { label: `${feature.name} on ${x.name}, ending ${names}`, target: x.id, choose: { cures: ends, amount: left - 5 * ends.length }, does: doing({ removes: ends, range: 5, limited: true, share: (5 * ends.length) / left }) });
    }
  }
  return true;
}
/** What Lay On Hands ends (Poisoned, page 54) and Restoring Touch (page 55), the worst first. */
const TOUCHED = ['paralyzed', 'stunned', 'blinded', 'poisoned', 'frightened', 'charmed', 'deafened'];

/** Sacred Weapon (page 56): one option for each Melee weapon held that isn't blessed yet. */
export function offerSacredWeapon(state, me, entry, offer) {
  const { attacks, modifiers } = viewOf(state, me.id);
  const blessed = state.encounter.marks.filter(({ on, modifier }) => on === me.id && modifier?.hallowed).map(({ modifier }) => modifier.hallowed.attack);
  const bonus = Math.max(1, modifiers.cha);
  for (const { name, kind, weapon } of attacks) {
    if (!weapon || kind !== 'melee' || blessed.length) continue;
    offer({ weapon: name }, { label: `${entry.label} on the ${name}`, does: doing({ modifiers: [{ rolls: ['attack'], bonus }], limited: true, attacking: true }) });
  }
}

/** With Sacred Weapon on it, a weapon can deal Radiant damage instead of its own (page 56). */
export const canShine = (state, id, attack) => state.encounter.marks.some(({ on, modifier }) => on === id && modifier?.hallowed?.attack === attack);

const STEED = { dash: 'dashes', disengage: 'disengages', dodge: 'dodges' };

/** What else there is to do for them: breaking free, a steed's part, ending Dispel Evil and Good. */
export function addHoly(state, me, { add, canPay }) {
  const { encounter } = state;
  const { catalog } = around(state);
  const marks = encounter.marks.filter(({ on }) => on === me.id);
  // Freedom of Movement (page 134): 5 feet of movement gets it out of a grapple or a bond.
  if (marks.some(({ modifier }) => modifier?.slips_free)) {
    for (const hold of encounter.effects.filter((x) => x.target === me.id && x.escape_dc != null)) {
      add({ kind: 'action', cost: 'movement', label: `Slip out of ${hold.label}`, action: { type: 'escape', id: me.id, effect: hold.id, slip: true } });
    }
  }

  // Dispel Evil and Good (page 124): "you can end the spell early" with a Magic action.
  const held = me.character === null ? me.concentration : state.characters[me.character].state.concentration;
  const spell = held && canPay.action && Object.values(catalog.spells).find(({ name, mechanics }) => name === held && mechanics?.invokes);
  if (spell) {
    const { types } = spell.mechanics.invokes;
    const kin = (id) => types.some((type) => type.toLowerCase() === engine.creatureTypeOf(context(state), memberOf(state, id)).toLowerCase());
    const { save_dc: dc } = castingOf(state, me, spell);
    for (const x of friendsOf(state, me)) {
      const ends = [...new Set(encounter.effects.filter((y) => y.target === x.id && ['charmed', 'frightened'].includes(y.condition) && y.source && kin(y.source)).map(({ condition }) => condition))];
      if (ends.length) add({ kind: 'spell', cost: 'action', label: `${held}: free ${x.name}`, target: x.id, does: doing({ removes: ends, range: 5 }), action: { type: 'invoke', id: me.id, spell: spell.id, use: 'break_enchantment', target: x.id } });
    }
    for (const x of enemiesOf(state, me).filter(({ id }) => kin(id))) {
      add({ kind: 'spell', cost: 'action', label: `${held}: send ${x.name} away`, target: x.id, does: doing({ roll: 'save', ability: 'cha', dc, range: 5, conditions: [{ condition: 'gone' }] }), action: { type: 'invoke', id: me.id, spell: spell.id, use: 'dismissal', target: x.id } });
    }
  }

  const steed = me.rides && memberOf(state, me.rides);
  if (steed && !steed.defeated) addSteed(state, me, steed, add);
}

/**
 * The steed under a rider: "it has only three action options during that turn: Dash, Disengage, and
 * Dodge" (page 16), and the Bonus Action of its own kind (page 130).
 */
function addSteed(state, me, steed, add) {
  const order = (does, label, more = {}, extra = {}) => add({ kind: 'action', cost: 'free', label: `${steed.name} ${label}`, ...more, action: { type: 'steed', id: me.id, does, ...extra } });
  if (!steed.used.action) for (const does in STEED) order(does, STEED[does]);
  if (steed.used.bonus_action) return;
  const kind = engine.creatureTypeOf(context(state), steed).toLowerCase();
  const vars = steed.summon?.vars ?? {};
  if (kind === 'celestial') {
    for (const x of friendsOf(state, me).filter(({ id }) => viewOf(state, id).hp < viewOf(state, id).max_hp)) {
      order('healing_touch', `heals ${x.name}`, { target: x.id, does: doing({ heal: 9 + vars.spell_level, range: 5, limited: true }) }, { target: x.id });
    }
  } else if (kind === 'fiend') {
    for (const x of enemiesOf(state, me)) {
      order('fell_glare', `glares at ${x.name}`, { target: x.id, does: doing({ roll: 'save', ability: 'wis', dc: vars.spell_dc, range: 60, limited: true, conditions: [{ condition: 'frightened', rounds: 1 }] }) }, { target: x.id });
    }
  } else if (kind === 'fey') {
    const squares = landingsFor(state, me, 60);
    const enemies = enemiesOf(state, me);
    const away = ({ x, y }) => Math.min(...enemies.map(({ position: p }) => Math.max(Math.abs(p.x - x), Math.abs(p.y - y))));
    squares.sort((a, b) => away(b) - away(a));
    squares.slice(0, 5).some((to) => order('fey_step', 'steps through the Feywild', { choose: { to: { feet: 60, squares: squares.map(squareName) } } }, { to }));
  }
}

function landingsFor(state, me, feet) {
  const { map } = around(state);
  const own = spaceOf(state, me.id);
  const found = [];
  const taken = new Set(present(state).filter((x) => x.id !== me.id && x.id !== me.rides).flatMap((x) => spaceSquares(spaceOf(state, x.id)).map((s) => key(s.x, s.y))));
  for (let x = 0; x <= map.width - own.size; x++) {
    for (let y = 0; y <= map.height - own.size; y++) {
      const at = { ...own, position: { x, y } };
      if ((x === own.position.x && y === own.position.y) || distance(map, own, at) > feet || standBlocked(map, { x, y }, own.size)) continue;
      if (!spaceSquares(at).some((s) => taken.has(key(s.x, s.y)))) found.push({ x, y });
    }
  }
  return found;
}

// --- light and water on the map -----------------------------------------------------------------------------

/** The light that spells and features shed, in the map's own form. Nothing at all without any. */
export function lightsOf(state) {
  const { encounter } = state;
  const { spells } = around(state).catalog;
  const lights = [];
  const shed = (at, bright, dim, sun) => lights.push({ at, bright, dim: bright + dim, ...(sun ? { sun: true } : {}) });
  const from = (x) => {
    const { position, size } = spaceOf(state, x.id);
    return { x: position.x + size / 2, y: position.y + size / 2 };
  };
  for (const { light, point, segments } of encounter.zones) {
    if (!light || typeof light !== 'object') continue;
    if (point && !segments.length) shed({ x: point.x, y: point.y }, light.bright, light.dim, light.sunlight);
    // Prismatic Wall (page 155): from all along it, on both of its sides, because nobody sees through it.
    segments.forEach(({ from: a, to: b }, i) => {
      if (i % 3 && i < segments.length - 1) return;
      const [x, y] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      const long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const [dx, dy] = [(0.4 * (b.y - a.y)) / long, (0.4 * (b.x - a.x)) / long];
      for (const side of [1, -1]) shed({ x: x + side * dx, y: y - side * dy }, light.bright, light.dim);
    });
  }
  for (const { on, label, kind, modifier } of encounter.marks) {
    const x = memberOf(state, on);
    if (!x?.position) continue;
    // Sacred Weapon: "Bright Light in a 20-foot radius and Dim Light 20 feet beyond that" (page 56).
    if (modifier?.hallowed) shed(from(x), 20, 20);
    if (kind === 'outlined' || kind === 'kept') {
      const { glows } = Object.values(spells).find(({ name }) => name === label)?.mechanics ?? {};
      // What is kept up is above its caster: the mote of Sunbeam, whose "light is sunlight" (page 167).
      if (glows) shed(from(x), glows.bright, glows.dim, glows.sunlight);
    }
  }
  for (const x of encounter.combatants) {
    const aura = auraOf(state, x);
    if (aura?.nimbus && x.position) shed(from(x), aura.feet, 0, true); // "The aura is filled with Bright Light that is sunlight"
    // Corona of Light (light-domain.json): sunlight for 60 feet, and Dim Light for 30 more.
    if (x.position && x.character !== null && state.characters[x.character].state.active.some((name) => name.endsWith(':corona-of-light'))) shed(from(x), 60, 30, true);
  }
  return lights.length ? { lights } : {};
}

/** Control Water's flood: the water on the map in its area comes over the squares around it (page 119). */
export function floodOf(state) {
  const flooded = new Set();
  const { map } = around(state);
  for (const z of state.encounter.zones.filter(({ water }) => water === 'flood')) {
    for (const { x, y } of engine.zoneSquares(state.encounter, z.id, context(state)) ?? []) if (!map.wallSquares.has(key(x, y))) flooded.add(key(x, y));
  }
  return flooded.size ? { flooded: [...flooded] } : {};
}

/** A Paladin's Aura of Protection while it works (page 55): how far, how much, and with Holy Nimbus or not. */
export function auraOf(state, x) {
  if (x.character === null || isDown(state, x)) return null;
  const view = viewOf(state, x.id);
  if (!view.rules.includes('aura_of_protection') || view.conditions.includes('incapacitated')) return null;
  return {
    feet: view.rules.includes('aura_expansion') ? 30 : 10,
    bonus: Math.max(1, view.modifiers.cha),
    // What Holy Nimbus does to an enemy at the start of its turn (page 57).
    burns: Math.max(0, view.modifiers.cha) + view.proficiency_bonus,
    nimbus: state.characters[x.character].state.active.some((name) => name.endsWith(':holy-nimbus')),
  };
}

// --- before a fight -------------------------------------------------------------------------------------------

const lastsLong = ({ duration }) => /hour|day/i.test(duration);
/** Whether a profile's "before-fight" rule can name this spell. What only has `lasts` is cast in fight.js. */
export const isForBefore = ({ mechanics: m, ...spell } = {}) => Boolean(m && (m.lasts || isReadied(spell, m)));
const isReadied = (spell, m) => Boolean(m.before_fight || (m.summon && !m.summon.count_ability) || (m.modifiers && lastsLong(spell) && !m.save && !m.unique));

/**
 * Casts a spell of these before Initiative, for a profile's "before-fight" rule: creatures it brings
 * (Animate Dead, Find Steed), what it puts on the ground (a glyph on the enemies' way, a Magic Circle
 * around its caster), or something for an hour (Warding Bond). Our simplification, approved by Allen.
 * @param {(action: object) => void} act runs an action
 */
export function castBefore(state, me, spell, act) {
  const m = spell.mechanics;
  if (!m || !isReadied(spell, m)) return;
  const { encounter } = state;
  const sheet = sheetOf(state, me);
  // Dead raised for an earlier fight, or a steed, are still here.
  if (encounter.combatants.some(({ summon }) => summon?.by === me.id && summon.source === spell.id)) return;
  const use = sheet.limited_uses.find(({ key: name, casts }) => casts?.spells?.includes(spell.id) && sheet.play.uses.find((u) => u.key === name).spent === 0);
  // More creatures with a higher slot, and otherwise the lowest there is.
  const slots = sheet.play.spell_slots.filter((x) => x.level >= spell.level && x.spent < x.total);
  const slot = m.summon ? slots.at(-1) : slots[0];
  if (!use && !slot) return;
  const pays = use ? { free: use.key, slot_level: spell.level } : { slot_level: slot.level };
  const cast = { type: 'cast', id: me.id, spell: spell.id, targets: [], ...pays };
  const works = (action) => engineCheck(state, action).length === 0;
  const tryFirst = (actions) => {
    const action = actions.find(works);
    if (action) act(action);
    return Boolean(action);
  };
  const enemies = nearestFirst(state, me, present(state).filter((x) => x.side !== me.side));

  const known = new Set(encounter.combatants.map(({ id }) => id));
  const own = beforeWith(state, me, spell, cast, pays.slot_level);
  if (own) {
    tryFirst(own);
    for (const x of state.encounter.combatants.filter(({ id, position }) => !known.has(id) && !position)) {
      const at = freePlace(state, x, me);
      if (at) act({ type: 'place', id: x.id, ...at });
    }
  } else if (m.summon) {
    const { forms, count_per_level: more } = m.summon;
    const count = more ? 1 + more * (pays.slot_level - spell.level) : 1;
    const choices = spell.id === 'find-steed' ? { choices: { creature_type: 'Celestial' } } : m.summon.shares ? { choices: { [m.summon.shares]: 'fire' } } : {};
    if (!tryFirst([{ ...cast, summon: { forms: Array(count).fill(forms[0].id), ...choices } }])) return;
    for (const x of state.encounter.combatants.filter(({ id }) => !known.has(id))) {
      if (!x.position) {
        const at = freePlace(state, x, me);
        if (at) act({ type: 'place', id: x.id, ...at });
      }
      if (x.id !== memberOf(state, me.id).rides && m.summon.count_per_level && around(state).content.profiles?.has('mindless-undead')) state.profiles[x.id] = 'mindless-undead';
    }
  } else if (m.zone?.bursts) {
    // Where the nearest enemy will come through: 30 feet ahead, or halfway when they are closer.
    const [x] = enemies;
    if (!x) return;
    const far = feetTo(state, me, x) / 5;
    const part = Math.min(6, far / 2) / Math.max(1, far);
    const at = (axis) => Math.round(me.position[axis] + (x.position[axis] - me.position[axis]) * part) + 0.5;
    const { type } = likelyType(state, me.side, m.damage_types);
    tryFirst([{ ...cast, area: { point: { x: at('x'), y: at('y') } }, damage_type: type }]);
  } else if (m.zone?.bites) {
    // Faithful Hound: beside whoever casts it, on the side of the enemy (page 129).
    const [x] = enemies;
    const near = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => ({ x: me.position.x + dx, y: me.position.y + dy })));
    const far = (at) => (x ? Math.hypot(at.x - x.position.x, at.y - x.position.y) : 0);
    const free = (at) => !standBlocked(around(state).map, at, 1) && !present(state).some(({ position: p }) => p.x === at.x && p.y === at.y);
    tryFirst(near.filter(free).sort((a, b) => far(a) - far(b)).map((point) => ({ ...cast, area: { point } })));
  } else if (m.zone?.keeps_out) {
    const types = new Set(enemies.map(({ id }) => engine.creatureTypeOf(context(state), memberOf(state, id)).toLowerCase()));
    const kept = m.zone.keeps_out.filter((type) => types.has(type.toLowerCase()));
    if (kept.length) tryFirst([{ ...cast, choice: 'outside', creature_types: kept, area: { point: { x: me.position.x + 0.5, y: me.position.y + 0.5 } } }]);
  } else if (m.targets) {
    // For whoever fights in front, when it can't be oneself.
    const picks = usualPicks(state, me, m) ?? (m.choose_ability ? { ability: 'str' } : {});
    const friends = friendsOf(state, me).filter((x) => x.character !== null).sort((a, b) => viewOf(state, b.id).max_hp - viewOf(state, a.id).max_hp);
    const has = (x) => state.encounter.marks.some(({ on, label }) => on === x.id && label === spell.name);
    tryFirst([...friends.filter((x) => x.id !== me.id), me].filter((x) => !has(x)).map((x) => ({ ...cast, ...picks, targets: [x.id] })));
  }
}

/** The nearest free place to someone for a creature of any size. */
function freePlace(state, x, me) {
  const { map } = around(state);
  const size = spaceForSize(viewOf(state, x.id).size ?? 'medium');
  const from = me.position;
  let best = null;
  for (let a = 0; a <= map.width - size; a++) {
    for (let b = 0; b <= map.height - size; b++) {
      const far = Math.max(Math.abs(a - from.x), Math.abs(b - from.y));
      if (best && far >= best.far) continue;
      if (standBlocked(map, { x: a, y: b }, size) || engine.spaceTakenBy(state.encounter, context(state), x, { x: a, y: b })) continue;
      best = { far, at: { x: a, y: b } };
    }
  }
  return best?.at;
}

// --- for the tactics --------------------------------------------------------------------------------------------

/**
 * What one of these spells does beyond the usual fields of effectOf (effects.js): its numbers filled
 * in, and what the computer picks with it. An empty object for any other spell, and null for one
 * that isn't for a turn in a fight.
 */
export function holyEffect(state, me, spell, { free, above, casting }) {
  const m = spell.mechanics;
  if (m.before_fight || m.short_rest || isPlaced(m)) return null;
  const picks = usualPicks(state, me, m);
  const type = picksType(m) ? likelyType(state, me.side, m.damage_types) : null;
  const fill = (x) => ({
    ...x,
    ...(x.temp_hp ? { temp_hp: Math.max(0, casting.modifier ?? 0) } : {}),
    ...(x.sanctuary ? { sanctuary: casting.save_dc ?? 10 } : {}),
    ...(x.chosen_type ? { known: type.known, ...(x.resists ? { resists: [type.type] } : {}) } : {}),
    ...(x.chosen_ability && picks?.ability ? { abilities: [picks.ability] } : {}),
  });
  const modifiers = m.modifiers?.filter(({ choice }) => !choice || choice === picks?.choice).map(fill);
  const calms = m.modifiers?.some(({ indifferent }) => indifferent);
  return {
    // The one it is cast on can't fight, and can't be fought.
    ...(m.banishes ? { conditions: [{ condition: 'gone' }] } : {}),
    ...(modifiers?.length ? { modifiers: calms ? undefined : modifiers } : {}),
    ...(calms ? { conditions: [{ condition: 'calm', ends_on_damage: true }], sparesFriends: true } : {}),
    ...(m.choose_condition ? { conditions: m.conditions, choosesOne: m.conditions.length > 1 } : {}),
    ...(m.zone?.aura?.modifier?.no_verbal ? { conditions: [{ condition: 'silenced' }] } : {}),
    ...(m.burns ? { burns: 1.5 * averageOf(m.burns.dice) * (1 + above) } : {}),
    ...(m.only_types ? { creatureTypes: m.only_types.map((x) => x.toLowerCase()) } : {}),
    // "Choose any number of creatures within range" (Beacon of Hope, page 112).
    ...(modifiers?.length && !m.targets && !m.area && !m.save && /any number of creatures/i.test(spell.description) ? { count: 20 } : {}),
    // These end all there is, so nothing has to be chosen.
    ...(m.lifts_curses ? { removes: ['curse'], picks: {} } : m.cures ? { removes: m.cures, picks: {} } : {}),
    ...(picks ? { picks } : {}),
    ...(m.zone?.designate || m.save?.spares === 'chosen' ? { sparesFriends: true } : {}),
    ...(free ? { level: 0, limited: true } : {}),
  };
}

/** Of the many spells Divine Intervention can cast, the tactics think about the strong ones only. */
export const isWorthAUse = ({ level, mechanics }, uses) => level >= (uses.most ?? 9) - 1 || Boolean(mechanics.revives);

/** What the tactics know of a creature of their own because of these classes. */
export function holyPart(state, c) {
  const aura = auraOf(state, c);
  const steed = c.rides && memberOf(state, c.rides);
  const on = state.encounter.marks.filter((x) => x.on === c.id);
  return {
    // The spells and features that are on it already.
    under: on.filter(({ kind }) => kind === 'modifier').map(({ label }) => label),
    ...(aura ? { aura } : {}),
    ...(steed ? { steed: { name: steed.name, acted: steed.used.action } } : {}),
    ...(on.some(({ modifier }) => modifier?.sanctuary) ? { inSanctuary: true } : {}),
    ...(on.some(({ modifier }) => modifier?.hallowed) ? { shines: on.find(({ modifier }) => modifier?.hallowed).modifier.hallowed.attack } : {}),
  };
}
