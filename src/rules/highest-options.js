// The options of the spells of levels 6 to 9 that need more than a target, and what they let their
// caster do on later turns (Build Plan, P27). Page numbers are from the SRD 5.2.1.

import { placeArea } from '../core/area.js';
import { parseDice } from '../core/dice.js';
import { distance, key, spaceSquares, squareName } from '../core/grid.js';
import * as engine from '../../engine/dist/index.js';
import { around, castingFor, context, isDead, isDown, memberOf, viewOf } from './fight.js';
import { spaceOf } from './movement.js';
import { isHiddenFrom } from './senses.js';

const nothing = { dice: 0, flat: 0, types: [] };
const averageOf = (dice) => {
  const { groups, modifier } = parseDice(dice);
  return groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, modifier);
};
const sumOf = (parts = []) => parts.reduce((sum, { dice, bonus = 0 }) => sum + averageOf(dice) + bonus, 0);
const feetOf = ({ range }) => (/^1 mile/.test(range) ? 5280 : Number.parseInt(range, 10) || 5);
const feetTo = (state, one, two) => distance(around(state).map, spaceOf(state, one), spaceOf(state, two));

const present = (state) => state.encounter.combatants.filter((x) => x.position && !isDead(state, x));
/** Its own side, itself too. */
const friendsOf = (state, me) => present(state).filter(({ side }) => side === me.side);
/** Enemies whose place is known, nearest first. */
const enemiesOf = (state, me) => present(state)
  .filter((x) => x.side !== me.side && !isHiddenFrom(state, me.id, x.id))
  .sort((a, b) => feetTo(state, me.id, a.id) - feetTo(state, me.id, b.id));
const middleOf = (state, { id }) => {
  const { position: { x, y }, size } = spaceOf(state, id);
  return { x: x + size / 2, y: y + size / 2 };
};
/** Whether a creature is in an area, in part, or with all of its space. */
const squaresOf = (state, { id }) => spaceSquares(spaceOf(state, id)).map(({ x, y }) => key(x, y));
const isIn = (state, squares) => (x) => squaresOf(state, x).some((at) => squares.has(at));
const isWithin = (state, squares) => (x) => squaresOf(state, x).every((at) => squares.has(at));

/** What the damage of a spell comes to with this slot, for a save or an attack. */
function harmOf(state, me, spell, slot) {
  const m = spell.mechanics;
  const dice = sumOf(m.damage) + (slot - spell.level) * sumOf(m.upcast?.damage);
  return {
    roll: 'save', ability: m.save.ability, dc: castingFor(state, me.id, spell).save_dc ?? 10, half: m.save.on_success === 'half',
    damage: { dice, flat: 0, types: m.damage.map(({ type }) => type) },
  };
}

// --- places ---------------------------------------------------------------------------------------

/** Meteor Swarm (page 149) and Fire Storm (page 132): as many areas as catch another enemy, and no friends. */
function manyAreas(state, me, { spell, slot }, offer) {
  const { map } = around(state);
  const { area, areas } = spell.mechanics;
  const range = feetOf(spell);
  const enemies = enemiesOf(state, me).filter((x) => !isDown(state, x));
  const friends = friendsOf(state, me);
  const cube = area.shape === 'cube';
  const wide = area.size / 5;
  const from = spaceOf(state, me.id);
  const fits = ({ x, y }) => x >= 0 && y >= 0 && x <= map.width && y <= map.height
    && distance(map, from, { position: { x: Math.floor(x), y: Math.floor(y) }, size: 1, altitude: 0 }) <= range;
  const spots = [];
  const seen = new Set();
  for (const enemy of enemies) {
    const at = middleOf(state, enemy);
    const reach = cube ? 1 : Math.min(wide, 8);
    for (let dx = -reach; dx <= reach; dx += cube ? 1 : 2) {
      for (let dy = -reach; dy <= reach; dy += cube ? 1 : 2) {
        const point = cube ? { x: Math.floor(at.x) + dx, y: Math.floor(at.y) + dy } : { x: at.x + dx, y: at.y + dy };
        if (seen.has(key(point.x, point.y)) || !fits(point)) continue;
        seen.add(key(point.x, point.y));
        const { squares } = placeArea(map, area, from, { point });
        const inside = isIn(state, squares);
        const caught = enemies.filter(inside);
        if (caught.length && !friends.some(inside)) spots.push({ point, caught });
      }
    }
  }
  const points = [];
  const struck = new Set();
  const isJoined = ({ point: a }) => !areas.joined || !points.length || points.some((b) => {
    const [dx, dy] = [Math.abs(a.x - b.x), Math.abs(a.y - b.y)];
    return (dx === wide && dy < wide) || (dy === wide && dx < wide);
  });
  while (points.length < areas.count) {
    const more = ({ caught }) => caught.filter(({ id }) => !struck.has(id)).length;
    const [best] = spots.filter(isJoined).sort((a, b) => more(b) - more(a));
    if (!best || !more(best)) break;
    points.push(best.point);
    for (const { id } of best.caught) struck.add(id);
  }
  // By hand it can be put anywhere, also where a friend stands.
  if (!points.length) {
    if (enemies.length) offer(undefined, { targets: [], area: { points: [cube ? { ...enemies[0].position } : middleOf(state, enemies[0])] } }, { choose: { area: { ...area, range, points: areas.count } } });
    return;
  }
  const does = harmOf(state, me, spell, slot);
  offer(undefined, { targets: [], area: { points } }, {
    way: [...struck].map((id) => memberOf(state, id).name).join(', '), choose: { area: { ...area, range, points: areas.count } },
    does: { ...does, range, level: slot, concentration: false, parts: [...struck].map((target) => ({ target, does })) },
  });
}

/** Forcecage (page 134): a cage of 20 feet, or a box of 10, around enemies and nobody else. */
function cages(state, me, { spell, slot }, offer) {
  const range = feetOf(spell);
  const { map } = around(state);
  const from = spaceOf(state, me.id);
  const others = present(state);
  for (const [word, wide] of [['box', 2], ['cage', 4]]) {
    const found = new Map();
    for (const x of enemiesOf(state, me)) {
      const { position, size } = spaceOf(state, x.id);
      if (size > wide) continue;
      for (let a = position.x - wide + size; a <= position.x; a++) {
        for (let b = position.y - wide + size; b <= position.y; b++) {
          if (a < 0 || b < 0 || a + wide > map.width || b + wide > map.height) continue;
          if (distance(map, from, { position: { x: a, y: b }, size: 1, altitude: 0 }) > range) continue;
          const squares = new Set(spaceSquares({ position: { x: a, y: b }, size: wide }).map((at) => key(at.x, at.y)));
          const touched = others.filter(isIn(state, squares));
          const caught = touched.filter(isWithin(state, squares));
          if (!caught.length || touched.some(({ side }) => side === me.side)) continue;
          const names = caught.map(({ id }) => id).join();
          if (!found.has(names)) found.set(names, { point: { x: a, y: b }, caught });
        }
      }
    }
    const best = [...found.values()].sort((a, b) => b.caught.length - a.caught.length).slice(0, 4);
    for (const { point, caught } of best) {
      const does = { roll: 'none', damage: nothing, conditions: [{ condition: word === 'box' ? 'enclosed' : 'caged' }] };
      offer(undefined, { targets: [], area: { point }, word }, {
        way: `${word} around ${caught.map(({ name }) => name).join(', ')}`, choose: { area: { shape: 'cube', size: wide * 5, range }, word: ['cage', 'box'] },
        does: { ...does, range, level: slot, concentration: true, parts: caught.map(({ id }) => ({ target: id, does })) },
      });
    }
  }
}

/** Conjure Celestial (page 118): the pillar that burns the most enemies and heals the most friends. */
function lightDoes(state, me, spell, slot, squares, except = []) {
  const harm = harmOf(state, me, spell, slot);
  const { heals } = spell.mechanics.zone;
  const heal = averageOf(heals.dice) + (slot - spell.level) * averageOf(heals.upcast) + Math.max(0, castingFor(state, me.id, spell).modifier ?? 0);
  const inside = present(state).filter(isIn(state, squares)).filter(({ id }) => !except.includes(id));
  const parts = [];
  for (const x of inside) {
    if (x.side === me.side) {
      const { hp, max_hp: max } = viewOf(state, x.id);
      if (hp < max) parts.push({ target: x.id, does: { roll: 'none', damage: nothing, heal } });
    } else if (!isHiddenFrom(state, me.id, x.id)) parts.push({ target: x.id, does: harm });
  }
  return { harm, parts };
}
function lightSpots(state, me, spell, slot, near, except) {
  const { map } = around(state);
  const { area } = spell.mechanics;
  const spots = [];
  const seen = new Set();
  for (const x of present(state)) {
    const at = middleOf(state, x);
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const point = { x: at.x + dx, y: at.y + dy };
      if (seen.has(key(point.x, point.y)) || point.x < 0 || point.y < 0 || point.x > map.width || point.y > map.height || !near(point)) continue;
      seen.add(key(point.x, point.y));
      const { squares } = placeArea(map, area, null, { point });
      const { harm, parts } = lightDoes(state, me, spell, slot, squares, except);
      if (parts.length) spots.push({ point, harm, parts });
    }
  }
  return spots.sort((a, b) => b.parts.length - a.parts.length).slice(0, 3);
}
function pillars(state, me, { spell, slot }, offer) {
  const range = feetOf(spell);
  const from = spaceOf(state, me.id);
  const { map } = around(state);
  const near = ({ x, y }) => distance(map, from, { position: { x: Math.floor(x), y: Math.floor(y) }, size: 1, altitude: 0 }) <= range;
  for (const { point, harm, parts } of lightSpots(state, me, spell, slot, near, [])) {
    offer(undefined, { targets: [], area: { point } }, {
      way: parts.map(({ target }) => memberOf(state, target).name).join(', '), choose: { area: { ...spell.mechanics.area, range } },
      does: { ...harm, range, level: slot, concentration: true, keeps: 'free', parts: parts.map(({ target, does }) => ({ target, does: { ...does, ...(does.heal ? {} : { keeps: 'free' }) } })) },
    });
  }
}

/** A straight wall through as many enemies as it can, and no friends: Blade Barrier, Wall of Thorns. */
export function cuts(state, me, spell, slot, offer) {
  const { map } = around(state);
  const { wall } = spell.mechanics;
  const range = feetOf(spell);
  const most = wall.length / 5;
  const from = spaceOf(state, me.id);
  const enemies = enemiesOf(state, me).filter((x) => !isDown(state, x));
  const friends = friendsOf(state, me);
  const harm = harmOf(state, me, spell, slot);
  const found = new Map();
  for (const x of enemies) {
    const { position } = spaceOf(state, x.id);
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const line = [position];
      const isFree = (at) => at.x >= 0 && at.y >= 0 && at.x < map.width && at.y < map.height && !map.wallSquares.has(key(at.x, at.y))
        && !friends.some((y) => squaresOf(state, y).includes(key(at.x, at.y)))
        && distance(map, from, { position: at, size: 1, altitude: 0 }) <= range;
      if (!isFree(position)) continue;
      // Both ways at once, until something is in the way or it is long enough.
      const open = [true, true];
      for (let i = 1; line.length < most && open.some(Boolean); i++) {
        for (const [j, sign] of [1, -1].entries()) {
          const at = { x: position.x + sign * i * dx, y: position.y + sign * i * dy };
          open[j] &&= line.length < most && isFree(at);
          if (open[j]) line[j ? 'unshift' : 'push'](at);
        }
      }
      if (line.length < 2) continue;
      const squares = new Set(line.map((at) => key(at.x, at.y)));
      const caught = enemies.filter(isIn(state, squares));
      const name = `${line[0].x},${line[0].y},${line.at(-1).x},${line.at(-1).y}`;
      if (!found.has(name)) found.set(name, { from: line[0], to: line.at(-1), caught });
    }
  }
  const best = [...found.values()].sort((a, b) => b.caught.length - a.caught.length).slice(0, 2);
  for (const { from: start, to: end, caught } of best) {
    offer(undefined, { targets: [], wall: { from: start, to: end } }, {
      way: `through ${caught.map(({ name }) => name).join(', ')}`,
      choose: { wall: { length: wall.length, ...(wall.round ? { round: wall.round } : {}), between: false, sides: false } },
      does: { ...harm, range, level: slot, concentration: true, parts: caught.map(({ id }) => ({ target: id, does: harm })) },
    });
  }
}

/** Wall of Ice (page 172) and Prismatic Wall (page 155), closed around enemies while others are outside. */
export function shutsIn(state, me, spell, slot, offer) {
  const { round } = spell.mechanics.wall;
  const range = feetOf(spell);
  const all = present(state);
  // A dome of ice is broken before long. Nobody who isn't its caster's friend gets through the other.
  const condition = { condition: 'enclosed', ...(spell.mechanics.wall.breaks ? { until: 'end_of_its_next_turn' } : {}) };
  const does = { roll: 'none', damage: nothing, conditions: [condition] };
  for (const x of enemiesOf(state, me).slice(0, 4)) {
    for (const radius of [round, ...(round > 10 ? [10] : []), 5]) {
      const center = { x: Math.round(middleOf(state, x).x), y: Math.round(middleOf(state, x).y) };
      const squares = new Set();
      const wide = radius / 5;
      for (let a = center.x - wide; a < center.x + wide; a++) for (let b = center.y - wide; b < center.y + wide; b++) if (Math.hypot(a + 0.5 - center.x, b + 0.5 - center.y) <= wide) squares.add(key(a, b));
      const touched = all.filter(isIn(state, squares));
      const caught = touched.filter(isWithin(state, squares));
      if (!caught.includes(x) || touched.length > caught.length || touched.some(({ side }) => side === me.side)) continue;
      if (feetTo(state, me.id, x.id) > range) continue;
      const taken = offer(undefined, { targets: [], wall: { center, radius } }, {
        way: `shutting in ${caught.map(({ name }) => name).join(', ')}`,
        choose: { wall: { length: spell.mechanics.wall.length, round, between: true, sides: false } },
        does: { ...does, range, level: slot, concentration: spell.concentration, parts: caught.map(({ id }) => ({ target: id, does })) },
      });
      if (taken) break;
    }
  }
}

/** What Divine Word (page 125), Mass Heal (page 147) and the like do for everyone they reach at once. */
function words(state, me, { spell, slot }, offer) {
  const m = spell.mechanics;
  const caught = enemiesOf(state, me).filter((x) => feetTo(state, me.id, x.id) <= m.within);
  if (!caught.length) return;
  const does = { roll: 'save', ability: m.save.ability, dc: castingFor(state, me.id, spell).save_dc ?? 10, half: false, damage: nothing, heeds: { word: 'divine' } };
  const targets = caught.map(({ id }) => id);
  offer(undefined, { targets }, {
    way: caught.map(({ name }) => name).join(', '), choose: { targets },
    does: { ...does, range: m.within, level: slot, parts: targets.map((target) => ({ target, does })) },
  });
}
function restoresAll(state, me, { spell, slot }, offer) {
  const m = spell.mechanics;
  const range = feetOf(spell);
  const part = (x) => viewOf(state, x.id).hp / viewOf(state, x.id).max_hp;
  // Mass Heal only cures whom it heals; Power Word Heal anyone.
  const cures = m.cures ?? [];
  const cured = (x) => cures.some((id) => viewOf(state, x.id).conditions.includes(id));
  const hurt = friendsOf(state, me).filter((x) => (part(x) < 1 || cured(x)) && feetTo(state, me.id, x.id) <= range && engine.canSee(state.encounter, context(state), me, x)).sort((a, b) => part(a) - part(b));
  if (!hurt.length) return;
  const targets = hurt.map(({ id }) => id);
  let { pool } = m.restores;
  const parts = hurt.map((x) => {
    const heal = Math.min(pool, viewOf(state, x.id).max_hp - viewOf(state, x.id).hp);
    pool -= heal;
    return { target: x.id, does: { roll: 'none', damage: nothing, heal, removes: m.cures ?? m.restores.cures } };
  });
  offer(undefined, { targets }, {
    way: hurt.map(({ name }) => name).join(', '), choose: { targets },
    does: { roll: 'none', damage: nothing, heal: 1, range, level: slot, parts },
  });
}

/** How many come along with a spell that takes its caster away (Etherealness: page 128). */
const companions = (spell, slot) => (spell.id === 'etherealness' ? Math.max(0, 3 * (slot - spell.level) - 1) : spell.mechanics.targets ?? 20);

/** Word of Recall, Etherealness, Plane Shift, Teleport and Gate: out of the fight, with those beside it. */
function leaves(state, me, { spell, slot, targets }, offer) {
  // "Plane Shift (self only)", in a stat block.
  const near = targets.kind === 'self' && spell.range !== 'Self' ? [] : friendsOf(state, me).filter((x) => x.id !== me.id && feetTo(state, me.id, x.id) <= spell.mechanics.within && engine.canSee(state.encounter, context(state), me, x));
  const along = near.slice(0, companions(spell, slot));
  for (const list of along.length ? [along, []] : [[]]) {
    offer(undefined, { targets: list.map(({ id }) => id) }, {
      way: list.length ? `with ${list.map(({ name }) => name).join(', ')}` : 'alone', ...(near.length ? { choose: { targets: near.map(({ id }) => id), count: companions(spell, slot) } } : {}),
      does: { roll: 'none', damage: nothing, range: 0, level: slot, leaves: { with: list.length, left: friendsOf(state, me).filter((x) => x.id !== me.id && !isDown(state, x)).length - list.filter((x) => !isDown(state, x)).length } },
    });
  }
}

/** The auras around their caster: Globe of Invulnerability, Holy Aura, Antimagic Field, and Time Stop. */
function surrounds(state, me, { spell, slot }, offer) {
  const m = spell.mechanics;
  const base = { roll: 'none', damage: nothing, range: 0, level: slot, concentration: spell.concentration };
  const near = (list) => list.filter((x) => feetTo(state, me.id, x.id) <= (m.area?.size ?? 0));
  const change = { targets: [], ...(m.area ? { area: {} } : {}) };
  let does = base;
  if (m.unique === 'time_stop') does = { ...base, stops: true };
  else if (m.zone.antimagic) {
    const caught = near(enemiesOf(state, me));
    const silent = { roll: 'none', damage: nothing, conditions: [{ condition: 'silenced' }] };
    does = { ...base, parts: caught.map(({ id }) => ({ target: id, does: silent })), ...(caught.length ? {} : { useless: true }) };
  } else {
    const modifiers = m.zone.shields_from ? [{ shields_from: m.zone.shields_from + slot - spell.level }]
      : [{ rolls: ['save'], mode: 'advantage' }, { rolls: ['attack'], against: true, mode: 'disadvantage' }];
    const helps = { roll: 'none', damage: nothing, lays: spell.name, modifiers };
    does = { ...base, lays: spell.name, parts: near(friendsOf(state, me)).map(({ id }) => ({ target: id, does: helps })) };
  }
  offer(undefined, change, { does });
}

/** The creations of force that Disintegrate can end (page 124), beside the creatures it can be aimed at. */
function dusts(state, me, { spell, slot }, offer) {
  const range = feetOf(spell);
  for (const zone of state.encounter.zones.filter((z) => engine.FORCE_SPELLS.has(z.spell) && !z.breached)) {
    const side = state.encounter.combatants.find(({ id }) => id === zone.by)?.side ?? null;
    offer(undefined, { targets: [], zone: zone.id }, { way: zone.label, does: { roll: 'none', damage: nothing, range, level: slot, dispels: [{ label: zone.label, level: 0, side, area: true }] } });
  }
}

/** Whether effects.js has to leave what a spell does to this file. */
export const isHighest = (m) => Boolean(m?.areas || m?.leaves || m?.zone?.heals || m?.zone?.shields_from || m?.zone?.antimagic || m?.zone?.aura?.modifier?.radiates || m?.restores?.pool
  || ['forcecage', 'divine_word', 'time_stop'].includes(m?.unique));

/** The options of a spell that this file knows, like offerSpell. Returns false for any other spell. */
export function offerHighest(state, me, { spell, slot, targets }, offer) {
  const m = spell.mechanics;
  // By itself Wish does nothing: what it duplicates is offered as options of their own.
  if (spell.id === 'wish') return true;
  const about = { spell, slot, targets };
  if (m.dusts) dusts(state, me, about, offer);
  if (m.wall && m.damage.length && !m.wall.side && !m.wall.between) cuts(state, me, spell, slot, offer);
  if (m.wall && (m.unique === 'prismatic_wall' || (m.wall.between && m.wall.breaks && m.damage.length))) shutsIn(state, me, spell, slot, offer);
  if (!isHighest(m)) return false;
  if (m.before_fight) return true;
  if (m.areas) manyAreas(state, me, about, offer);
  else if (m.leaves) leaves(state, me, about, offer);
  else if (m.unique === 'forcecage') cages(state, me, about, offer);
  else if (m.unique === 'divine_word') words(state, me, about, offer);
  else if (m.restores) restoresAll(state, me, about, offer);
  else if (m.zone?.heals) pillars(state, me, about, offer);
  else surrounds(state, me, about, offer);
  return true;
}

// --- later turns ------------------------------------------------------------------------------------

/** What holds a creature so that only an action of its own can end it: a dance, or a maze (pages 143 and 148). */
export function heldBy(state, { id }) {
  const { encounter } = state;
  const danced = encounter.effects.find((x) => x.target === id && x.action_save);
  if (danced?.repeat_save?.or) {
    // The wyrmhook: a creature knows its own saves, and takes the better one.
    const { saving_throws: saves } = viewOf(state, id);
    const { ability, or, dc } = danced.repeat_save;
    return { label: danced.label, chance: Math.max(0, Math.min(1, (21 + Math.max(saves[ability], saves[or]) - dc) / 20)) };
  }
  if (danced) return { label: danced.label, chance: 0.4 };
  const maze = encounter.marks.find((x) => x.on === id && x.label === 'Maze');
  if (!maze) return null;
  const { skills, ability_checks: checks } = viewOf(state, id);
  return { label: maze.label, chance: Math.max(0.05, Math.min(1, (1 + (skills.investigation ?? checks.int)) / 20)) };
}

/** What someone who isn't on the map can do: look for the way out of a Maze, or take a body with Magic Jar. */
export function addFromAfar(state, me, { add, canPay }) {
  if (!canPay.action) return;
  const held = heldBy(state, me);
  if (held) add({ id: `action:recover:${me.id}`, kind: 'action', cost: 'action', label: held.label === 'Maze' ? 'Look for the way out of the Maze' : `Fight off ${held.label}`, chance: held.chance, action: { type: 'recover', id: me.id } });
  const jar = state.encounter.marks.find((x) => x.kind === 'kept' && x.on === me.id && x.label === 'Magic Jar' && !x.kept.host);
  if (!jar) return;
  for (const x of present(state).filter((y) => y.side !== me.side && !isDown(state, y) && !jar.kept.saved?.includes(y.id))) {
    add({ id: `spell:again:magic-jar:${x.id}`, kind: 'spell', cost: 'action', label: `Magic Jar: possess ${x.name}`, target: x.id, action: { type: 'again', id: me.id, spell: 'magic-jar', target: x.id } });
  }
}

/** What the spells it keeps up let it do on later turns: Eyebite, Sunbeam, a new form, a bead that waits. */
export function addHighest(state, me, { add, canPay }) {
  const { encounter } = state;
  const { catalog: { spells }, map } = around(state);
  addFromAfar(state, me, { add, canPay });
  for (const { kind, by, label, kept } of encounter.marks) {
    if (kind !== 'kept' || by !== me.id || !canPay.action) continue;
    const spell = Object.values(spells).find(({ name }) => name === label);
    const { again, area, conditions, shapes, save } = spell.mechanics;
    if (!again) continue;
    const slot = kept.slot_level;
    const option = (more, change) => add({ kind: 'spell', cost: 'action', ...more, action: { type: 'again', id: me.id, spell: spell.id, ...change } });
    if (again.another && spell.mechanics.choose_condition) {
      const under = (x) => encounter.effects.some((y) => y.source === me.id && y.label === label && y.target === x.id);
      for (const x of enemiesOf(state, me).filter((y) => !isDown(state, y) && !kept.saved?.includes(y.id) && !under(y) && feetTo(state, me.id, y.id) <= spell.mechanics.within)) {
        for (const one of conditions) {
          const { condition } = one;
          const modifiers = spell.mechanics.modifiers?.filter((x) => x.with_condition === condition) ?? [];
          const does = { roll: 'save', ability: save.ability, dc: castingFor(state, me.id, spell).save_dc ?? 10, half: false, damage: nothing, range: spell.mechanics.within, conditions: [one], ...(modifiers.length ? { modifiers } : {}) };
          option({ id: `spell:again:${spell.id}:${condition}:${x.id}`, label: `${label} (${condition}) at ${x.name}`, target: x.id, does }, { target: x.id, condition });
        }
      }
    } else if (area?.shape === 'line') {
      const own = friendsOf(state, me).filter((x) => x.id !== me.id);
      const harm = { ...harmOf(state, me, spell, slot), conditions };
      for (const x of enemiesOf(state, me)) {
        const toward = middleOf(state, x);
        const { squares } = placeArea(map, area, spaceOf(state, me.id), { toward: { x: Math.floor(toward.x), y: Math.floor(toward.y) } });
        const caught = enemiesOf(state, me).filter(isIn(state, squares));
        if (!caught.length) continue;
        const clear = !own.some(isIn(state, squares));
        const does = { ...harm, range: area.size, parts: caught.map(({ id }) => ({ target: id, does: harm })) };
        option({ id: `spell:again:${spell.id}:${x.id}`, label: `${label} again at ${x.name}`, target: x.id, choose: { area }, ...(clear ? { does } : {}) }, { area: { toward: { ...x.position } } });
      }
    } else if (shapes) {
      const whom = encounter.marks.filter((x) => x.kind === 'shaped' && x.by === me.id && x.label === label).map(({ on }) => on);
      if (!whom.length) continue;
      const rules = spell.mechanics.form_rules;
      const forms = formsUnder(state, rules, whom[0]);
      const best = [...forms].sort((a, b) => b.hit_points - a.hit_points || (a.id < b.id ? -1 : 1)).slice(0, 3);
      for (const form of best) option({ id: `spell:again:${spell.id}:${form.id}`, label: `${label}: become ${form.name}`, choose: { form: forms.map(({ id }) => id) } }, { form: form.id });
    }
  }
  for (const zone of encounter.zones.filter(({ by }) => by === me.id)) {
    const spell = spells[zone.spell];
    if (zone.unique === 'delayed_blast') blasts(state, me, zone, add);
    if (spell?.mechanics?.zone?.heals && me.moved) shines(state, me, zone, spell, add);
  }
}

/** Delayed Blast Fireball (page 122): its caster can let go of it whenever that is worth it. */
function blasts(state, me, zone, add) {
  const squares = new Set((engine.zoneSquares(state.encounter, zone.id, context(state)) ?? []).map(({ x, y }) => key(x, y)));
  const caught = present(state).filter(isIn(state, squares));
  const enemies = caught.filter((x) => x.side !== me.side && !isHiddenFrom(state, me.id, x.id));
  const dice = zone.damage.reduce((sum, part) => sum + averageOf(part.dice), 0) + 3.5 * (zone.count ?? 0);
  const does = { roll: 'save', ability: zone.save.ability, dc: zone.save.dc, half: true, damage: { dice, flat: 0, types: ['fire'] } };
  // A die more for each turn, as long as nobody can get away from it meanwhile. Otherwise they are
  // about to walk out of it, and what is there now is as much as another spell of that slot does.
  const isStuck = (x) => !engine.canMove(context(state), x, state.encounter);
  const grows = enemies.length && enemies.every(isStuck) && (zone.count ?? 0) < 3;
  const clear = enemies.length && enemies.length === caught.length && !grows;
  add({
    id: `spell:end:${zone.id}`, kind: 'spell', cost: 'free', label: `Let the bead of ${zone.label} explode`,
    ...(clear ? { does: { ...does, range: 0, parts: enemies.map(({ id }) => ({ target: id, does })) } } : {}), action: { type: 'end_zone', id: me.id, zone: zone.id },
  });
}

/** Conjure Celestial: "when you move on your turn, you can also move the Cylinder up to 30 feet" (page 118). */
function shines(state, me, zone, spell, add) {
  const { map } = around(state);
  const feet = spell.mechanics.zone.moves_along;
  const { squares } = placeArea(map, zone.area, null, { point: zone.point });
  const inside = present(state).filter(isIn(state, squares)).map(({ id }) => id);
  const near = (point) => Math.max(Math.abs(point.x - zone.point.x), Math.abs(point.y - zone.point.y)) * 5 <= feet && (point.x !== zone.point.x || point.y !== zone.point.y);
  const except = [...new Set([...inside, ...zone.saved])];
  for (const { point, harm, parts } of lightSpots(state, me, spell, zone.level ?? spell.level, near, except)) {
    add({
      id: `spell:move:${zone.id}:${squareName({ x: Math.floor(point.x), y: Math.floor(point.y) })}`, kind: 'spell', cost: 'free', label: `Move ${zone.label} to ${parts.map(({ target }) => memberOf(state, target).name).join(', ')}`,
      choose: { area: { point: true } }, does: { ...harm, range: 0, parts }, action: { type: 'move_zone', id: me.id, zone: zone.id, point },
    });
  }
}

/** The forms that a spell with `form_rules` allows someone (True Polymorph, Shapechange, Animal Shapes). */
export function formsUnder(state, rules, id) {
  const { catalog } = around(state);
  const c = memberOf(state, id);
  if (engine.keepsShape(context(state), c)) return [];
  const most = rules.most_cr ?? engine.formLimit(context(state), c);
  const sizes = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
  const room = rules.max_size ? sizes.indexOf(rules.max_size) : 5;
  return Object.values(catalog.monsters).filter((form) => (rules.any || engine.isBeast(form)) && engine.challenge(form.cr) <= most
    && !rules.without?.some((type) => form.creature_type.toLowerCase().includes(type)) && sizes.indexOf(form.size.split(' ')[0].toLowerCase()) <= room);
}

// --- before a fight -----------------------------------------------------------------------------------

/**
 * What to try first with a spell of these that takes too long in a fight (castBefore in holy.js), or
 * null for any other. `cast` has what every action needs, `slot` the slot's level.
 * @returns {object[] | null} actions, the best first
 */
export function beforeWith(state, me, spell, cast, slot) {
  const m = spell.mechanics;
  const { catalog, map } = around(state);
  const enemies = enemiesOf(state, me);
  const [nearest] = enemies;
  const friends = friendsOf(state, me).filter(({ character }) => character !== null).sort((a, b) => viewOf(state, b.id).max_hp - viewOf(state, a.id).max_hp);
  const isThere = state.encounter.zones.some((z) => z.by === me.id && z.spell === spell.id) || state.encounter.marks.some((x) => x.by === me.id && x.label === spell.name);
  if (m.unique && isThere) return [];
  if (m.unique === 'contingency') {
    const sheet = engine.computePlaySheet(state.characters[me.character].build, state.characters[me.character].state, catalog);
    const held = sheet.spells.map(({ id }) => catalog.spells[id]).filter((x) => x.level >= 1 && x.level <= 5 && /^Action/i.test(x.casting_time) && engine.canBeContingent(x));
    // Healing first, then what helps the most, which is what takes the highest slot.
    const rank = (x) => (x.mechanics.heal ? 10 : 0) + x.level - (x.concentration ? 0.5 : 0);
    return held.sort((a, b) => rank(b) - rank(a) || (a.id < b.id ? -1 : 1)).map(({ id }) => ({ ...cast, word: id }));
  }
  if (m.unique === 'magic_jar') return enemies.some(({ id }) => engine.creatureTypeOf(context(state), memberOf(state, id)).toLowerCase() === 'humanoid') ? [cast] : [];
  if (m.unique === 'simulacrum') return friends.map(({ id }) => ({ ...cast, targets: [id] }));
  if (m.unique === 'symbol') {
    // On the way of the nearest enemy, with everyone of its own side outside the 60 feet that it
    // fills. Without the room for that it would strike them too, and is better left alone.
    if (!nearest) return [];
    const far = feetTo(state, me.id, nearest.id) / 5;
    const at = (axis, part) => Math.round(me.position[axis] + (nearest.position[axis] - me.position[axis]) * part) + 0.5;
    const own = friendsOf(state, me).map((x) => spaceOf(state, x.id));
    const points = Array.from({ length: Math.max(0, Math.ceil(far) - 1) }, (_, i) => ({ x: at('x', (i + 1) / far), y: at('y', (i + 1) / far) }));
    const isClear = (point) => own.every((x) => distance(map, x, { position: { x: Math.floor(point.x), y: Math.floor(point.y) }, size: 1, altitude: 0 }) > 60);
    return points.filter(isClear).slice(0, 3).map((point) => ({ ...cast, choice: 'stunning', area: { point } }));
  }
  if (m.unique === 'tsunami') {
    // The wall is 50 feet thick, and rolls away from its caster over the enemies.
    if (!nearest) return [];
    const dx = nearest.position.x - me.position.x;
    const dy = nearest.position.y - me.position.y;
    const upright = Math.abs(dx) >= Math.abs(dy);
    const along = (x) => (upright ? (x.position.x - me.position.x) * Math.sign(dx) : (x.position.y - me.position.y) * Math.sign(dy));
    const front = Math.max(0, ...friendsOf(state, me).map(along)) + 2;
    const point = upright ? { x: me.position.x + Math.sign(dx) * (front + 5), y: me.position.y } : { x: me.position.x, y: me.position.y + Math.sign(dy) * (front + 5) };
    const onMap = point.x >= 0 && point.y >= 0 && point.x < map.width && point.y < map.height;
    return onMap && enemies.some((x) => along(x) >= front) ? [{ ...cast, area: { point } }] : [];
  }
  if (m.zone?.hurts_types) {
    const types = new Set(enemies.map(({ id }) => engine.creatureTypeOf(context(state), memberOf(state, id)).toLowerCase()));
    const kept = m.zone.hurts_types.filter((type) => types.has(type.toLowerCase()));
    // "You can designate a password": nobody of its own side is hurt.
    return kept.length ? [{ ...cast, creature_types: kept, damage_type: 'radiant', area: {}, unaffected: friendsOf(state, me).map(({ id }) => id) }, { ...cast, creature_types: kept, damage_type: 'radiant', area: {} }] : [];
  }
  if (m.summon?.forms.some(({ count_by_level: by }) => by)) {
    // Create Undead (page 121): those who are the most together.
    const looks = ({ monster }) => engine.challenge(catalog.monsters[monster].cr);
    return m.summon.forms.filter(({ count_by_level: by }) => by[slot]).sort((a, b) => looks(b) * b.count_by_level[slot] - looks(a) * a.count_by_level[slot])
      .map(({ id, count_by_level: by }) => ({ ...cast, summon: { forms: Array(by[slot]).fill(id) } }));
  }
  return null;
}

