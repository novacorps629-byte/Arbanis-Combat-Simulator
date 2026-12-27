// What monsters can do besides attacks, saves and spells (P31): leaps, charges, teleports and the
// like (`deed` in the data), sweeping through others, and the ways to get free of what monsters
// leave on a creature. Page numbers are from the SRD 5.2.1.

import { distance, inWater, squareName } from '../core/grid.js';
import * as engine from '../../engine/dist/index.js';
import { dropping, effectOf, NOTHING, ownPart } from './effects.js';
import { around, blockOf, context, engineCheck, follow, isDead, isDown, memberOf, multiattackOf, plain, viewOf } from './fight.js';
import { attacksOpen } from './multiattack.js';
import { feetBetween, moveOptions, speedsOf, spaceOf } from './movement.js';
import { canReact, isHiddenFrom } from './senses.js';
import { averageOf, squaresToAppear } from './spell-options.js';

/** The action, Bonus Action, Reaction or Legendary Action of a creature's stat block with this name. */
export const abilityOf = (state, me, name) => {
  const def = blockOf(state, me);
  return def && [...def.actions, ...def.bonus_actions, ...def.reactions, ...def.legendary_actions, ...def.traits].find((line) => line.name === name);
};

// --- abilities inside a Multiattack ---------------------------------------------------------------

/**
 * The names a Multiattack's text can use for a creature's other abilities, each with the ones it can
 * be. A sphinx's "Roar" is whichever of its three comes next, and "Spellcasting" any spell of it (P32).
 * @param {object} spells the catalog's
 */
export function namedAbilities(def, spells) {
  const names = new Map();
  for (const { name, save, deed, attack, sequence, casts } of def.actions) {
    if (casts && !attack) {
      const known = casts.spells.map(({ spell }) => spells[spell]?.name).filter(Boolean);
      names.set(plain(name), known);
      // "a use of Spellcasting to cast Shatter" names one of them.
      if (name === 'Spellcasting') for (const spell of known) if (!names.has(spell)) names.set(spell, [spell]);
      continue;
    }
    if (attack || (!save && !deed)) continue;
    const said = plain(sequence?.of ?? name);
    names.set(said, [...(names.get(said) ?? []), plain(name)]);
  }
  return names;
}

/** What an action counts as in a Multiattack: the ability's name, or the spell's. */
export const partName = (state, { type, spell, ability }) => plain(type === 'cast' ? around(state).catalog.spells[spell]?.name ?? spell : ability);

/**
 * How many of its Multiattack's attacks an ability or a spell takes the place of now, or null when it
 * isn't part of the Multiattack, or doesn't go with what the creature has done of it already.
 */
export function multiattackUse(state, me, action) {
  const def = blockOf(state, me);
  const line = action.type === 'cast' ? action.via : action.ability;
  if (!def?.actions.some(({ name }) => name === line)) return null;
  const ways = multiattackOf(state, me);
  if (!ways || (me.used.action && !state.attacks.length)) return null;
  const before = me.used.action ? me.attacks_left : viewOf(state, me.id).attacks_per_action;
  const open = attacksOpen(ways, [...(me.used.action ? state.attacks : []), `*${partName(state, action)}`]);
  return open === null ? null : Math.max(0, before - Math.min(before, open));
}

/** What an ability costs now: nothing more when it goes on with a Multiattack. */
export function withMultiattack(state, me, entry) {
  if (entry.cost !== 'action') return entry;
  const replaces = multiattackUse(state, me, entry.action);
  if (replaces === null) return entry;
  // A stat block's other actions, such as Reel, never take an attack's place.
  if (entry.action.type === 'deed' && replaces) return entry;
  const part = { multiattack: true, ...(replaces ? { replaces } : {}) };
  return { ...entry, cost: me.used.action ? 'free' : 'action', action: { ...entry.action, ...part } };
}

/** Why an ability can't be used as part of the Multiattack as the option says, or null. */
export function abilityRefusal(state, me, action) {
  if (action.type === 'deed' && action.to && !action.ally && !placesFor(state, me, action).some(({ to }) => to === squareName(action.to))) {
    return `${me.name} can't get to ${squareName(action.to)} with ${plain(action.ability)}.`;
  }
  // "touches another creature with its horn" (Unicorn's Blessing).
  if (action.type === 'cast' && action.targets?.includes(me.id) && noteOf(state, me, action)?.startsWith('another creature')) return `${me.name} can't cast this on itself.`;
  if (action.trees?.some((at) => !treesNear(state, me, action).some((tree) => tree.x === at.x && tree.y === at.y))) return `${me.name} needs trees that it can see.`;
  if (!action.multiattack && !action.replaces) return null;
  const replaces = multiattackUse(state, me, action);
  return action.multiattack && replaces === (action.replaces ?? 0) ? null : `${partName(state, action)} isn't part of ${me.name}'s Multiattack like that now.`;
}

/** What a stat block says about one of the spells that it casts. */
const noteOf = (state, me, { via, spell }) => abilityOf(state, me, via)?.casts?.spells.find((line) => line.spell === spell)?.note;

// --- moves and teleports --------------------------------------------------------------------------

/** Whether a place lies on the straight way from one creature to another, no further than it. */
export function onTheWay(state, who, target, at) {
  const [me, them] = [spaceOf(state, who), spaceOf(state, target)];
  const middle = ({ position, size }) => ({ x: position.x + size / 2, y: position.y + size / 2 });
  const [a, b, c] = [middle(me), middle(them), middle({ ...me, position: at })];
  const long = Math.hypot(b.x - a.x, b.y - a.y);
  if (!long) return false;
  const along = ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / long;
  const aside = Math.abs((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / long;
  return along > 0 && along <= long && aside <= 0.71;
}

/** Whom a creature could aim at: on their feet or not, but not in hiding. */
const enemiesOf = (state, me) => state.encounter.combatants
  .filter((x) => x.side !== me.side && x.position && !isDead(state, x) && !isHiddenFrom(state, me.id, x.id));

/** What a creature holds with the ability of this name, one effect for each. */
export const holdsNow = (state, id, label) => state.encounter.effects.filter((x) => x.source === id && x.label === label && !x.tied_to);

/** Those it holds with a grapple and takes along when it moves. Those inside it come along anyway. */
export const carriedBy = (state, me) => [...new Set(state.encounter.effects
  .filter(({ condition, source, place }) => condition === 'grappled' && source === me.id && !place).map(({ target }) => target))];

/**
 * Where a deed can take a creature.
 * @returns {{ to: string, at: object, feet: number, path?: object[], drags?: string[], provokes?: string[], crosses?: string[] }[]}
 */
export function placesFor(state, me, { ability, target }) {
  const line = abilityOf(state, me, ability);
  const { deed } = line ?? {};
  if (deed?.do === 'teleport') {
    const who = target ? memberOf(state, target) : me;
    if (!who?.position) return [];
    if (deed.trees) return besideTrees(state, me, deed.feet);
    // It is always "to an unoccupied space it can see", and Blinded it sees none.
    if (viewOf(state, me.id).conditions.includes('blinded')) return [];
    // An ally that is taken along instead goes where the one who sends it can see.
    return squaresToAppear(state, who, deed.feet, false, me).map((at) => ({ to: squareName(at), at, feet: feetFrom(who.position, at) }));
  }
  if (deed?.do !== 'move') return [];
  if (deed.feet) {
    // "jumps up to 30 feet by spending 10 feet of movement"
    const ready = { ...me, leaps: deed.feet, bounded: undefined };
    const combatants = state.encounter.combatants.map((x) => (x.id === me.id ? ready : x));
    const then = follow({ ...state, encounter: { ...state.encounter, combatants } }, state);
    return moveOptions(then, ready, null, { bounds: true }).map(asPlace)
      .map((place) => ({ ...place, feet: feetFrom(me.position, place.at) }));
  }
  if (deed.swims) return swimsTo(state, me, deed);
  const speeds = speedsOf(state, me);
  const most = Math.floor((deed.share * (deed.flies ? speeds.fly : Math.max(...Object.values(speeds)))) / 5) * 5;
  const drags = deed.carrying ? carriedBy(state, me) : [];
  if (deed.carrying && !drags.length) return [];
  const moves = moveOptions(state, me, null, { apart: true, ...(drags.length ? { drags } : {}) })
    .filter(({ feet, id }) => feet <= most && !(deed.safe && id.endsWith(':short')));
  return towardEnemies(state, me, deed, moves).map(asPlace).map(({ provokes, ...place }) => ({ ...place, ...(provokes && !deed.safe ? { provokes } : {}) }));
}

/** The moves that go straight toward an enemy, when a deed asks for that. */
const towardEnemies = (state, me, { toward }, moves) => (!toward ? moves
  : moves.filter(({ action: { path } }) => enemiesOf(state, me).some((x) => path.every((at) => onTheWay(state, me.id, x.id, at)))));

/** Where a creature can swim to, without leaving the water (Bubble Dash, Aquatic Charge, Ink Cloud). */
export function swimsTo(state, me, { share = 1, safe = false, toward = false } = {}) {
  const { map } = around(state);
  const { size } = spaceOf(state, me.id);
  const wet = (at) => !at.altitude && inWater(map, at, size);
  const { swim = 0 } = speedsOf(state, me);
  if (!swim || !wet({ ...me.position, altitude: me.altitude })) return [];
  const most = Math.floor((share * swim) / 5) * 5;
  const moves = moveOptions(state, me, null, { apart: true })
    .filter(({ feet, id, action: { path } }) => feet <= most && !(safe && id.endsWith(':short')) && path.every(wet));
  return towardEnemies(state, me, { toward }, moves).map(asPlace)
    .map(({ provokes, ...place }) => ({ ...place, ...(provokes && !safe ? { provokes } : {}) }));
}

/** Whether a tree stands within 5 feet of a space, and which. The map's trees are big enough. */
const treesBy = ({ map }, position, size) => [...map.trees].map((name) => name.split(',').map(Number))
  .filter(([x, y]) => distance(map, { position, size, altitude: 0 }, { position: { x, y }, size: 1, altitude: 0 }) <= 5);

/** Tree Stride of a dryad: from beside one tree to beside a second within so many feet of it. */
function besideTrees(state, me, feet) {
  const here = around(state);
  const { position, size } = spaceOf(state, me.id);
  const near = me.altitude ? [] : treesBy(here, position, size);
  const apart = ([x, y], [a, b]) => distance(here.map, { position: { x, y }, size: 1, altitude: 0 }, { position: { x: a, y: b }, size: 1, altitude: 0 });
  // Two times 5 feet beside the trees come on top.
  return !near.length ? [] : squaresToAppear(state, me, feet + 15, true)
    .filter((at) => treesBy(here, at, size).some((to) => near.some((from) => (to[0] !== from[0] || to[1] !== from[1]) && apart(from, to) <= feet)))
    .map((at) => ({ to: squareName(at), at, feet: feetFrom(position, at) }));
}

/** How far a creature goes from one place to another, however big it is. */
const feetFrom = (from, to) => 5 * Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));

const asPlace = ({ to, feet, altitude = 0, provokes, crosses, action: { path, drags } }) => ({
  to, at: { ...path.at(-1), altitude }, feet, path,
  ...(altitude ? { altitude } : {}), ...(drags ? { drags } : {}), ...(provokes ? { provokes } : {}), ...(crosses ? { crosses } : {}),
});

/** The way of a deed to the place it names: on the ground when there are more. */
export const wayTo = (state, me, action) => placesFor(state, me, action)
  .find(({ to, at }) => to === squareName(action.to) && (at.altitude ?? 0) === (action.to.altitude ?? 0));

// --- the options ----------------------------------------------------------------------------------

/**
 * @param {object} tools
 * @param {(option: object) => boolean} tools.add
 * @param {object} tools.canPay what the creature can still pay for
 */
export function addMonster(state, me, { add, canPay }) {
  const def = blockOf(state, me);
  if (def) {
    for (const [cost, lines] of [['action', def.actions], ['bonus_action', def.bonus_actions]]) {
      for (const { name, deed, save } of lines) {
        const entry = withMultiattack(state, me, { cost, action: { type: 'deed', id: me.id, ability: name } });
        // The second one that "Earn Your Keep" tells to act comes with the same Bonus Action (P38).
        const goesOn = deed?.count && me.orders?.ability === name;
        if (deed && (goesOn || canPay[entry.cost])) addDeed(state, me, deed, goesOn ? { ...entry, cost: 'free' } : entry, add);
        if (save?.sweeps && canPay[cost]) addSweeps(state, me, { cost, name, sweeps: save.sweeps }, add);
      }
    }
    // Prowl: "At the end of this movement, the weretiger can take the Hide action."
    // Drop from Above (P38): a trait that is something to do, once it is up a wall.
    for (const { name, deed, per_day: most } of def.traits) if (deed && !(most && me.daily_used[name] >= most)) addDeed(state, me, deed, { cost: 'free', action: { type: 'deed', id: me.id, ability: name } }, add, canPay);
    if (me.owed === 'Hide') add({ kind: 'action', named: 'hide-after', cost: 'free', label: 'Hide', action: { type: 'hide', id: me.id } });
  }
  addEndings(state, me, { add, canPay });
  addRuns(state, me, add);
  // Weak Spot (P38): whoever knows the secret speaks of it.
  if (canPay.action && state.settings['weakSpot.known'] === 'known') {
    for (const x of enemiesOf(state, me)) {
      const trait = blockOf(state, x)?.traits.find(({ weak_spot: rule }) => rule);
      const action = { type: 'weak_spot', id: me.id, target: x.id };
      if (!trait || engineCheck(state, action).length) continue;
      const { ability, dc } = trait.weak_spot;
      const chance = Math.min(1, Math.max(0, (dc - 1 - viewOf(state, x.id).saving_throws[ability]) / 20));
      add({ kind: 'action', cost: 'action', label: `Speak of ${x.name}'s ${trait.name}`, target: x.id, chance, silences: true, action });
    }
  }
}

/** Stoop (P38): the way straight to each enemy, because the attack that comes with it asks for one. */
function addRuns(state, me, add) {
  const { count = 0, run } = me.granted_attacks ?? {};
  if (!run || !count) return;
  for (const x of enemiesOf(state, me)) {
    const path = straightTo(state, me, x);
    const action = { type: 'move', id: me.id, path };
    if (path.length * 5 < run || engineCheck(state, action).length) continue;
    const to = squareName(path.at(-1));
    add({ id: `move:straight:${x.id}`, kind: 'move', cost: 'movement', label: `Move straight at ${x.name} to ${to} (${path.length * 5} feet)`, to, feet: path.length * 5, straight: x.id, action });
  }
}

/** The squares on the line from one creature to another, up to the first beside it. */
function straightTo(state, me, x) {
  const [own, them] = [spaceOf(state, me.id), spaceOf(state, x.id)];
  const middle = ({ position, size }) => ({ x: position.x + size / 2, y: position.y + size / 2 });
  const [a, b] = [middle(own), middle(them)];
  const steps = Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)));
  const path = [];
  for (let i = 1; i <= steps; i++) {
    const at = { x: Math.round(own.position.x + ((b.x - a.x) * i) / steps), y: Math.round(own.position.y + ((b.y - a.y) * i) / steps) };
    path.push(at);
    if (feetBetween(state, { ...own, position: at }, them) <= 5) break;
  }
  return path;
}

function addDeed(state, me, deed, { cost, action }, add, canPay = {}) {
  const def = blockOf(state, me);
  const label = plain(action.ability);
  const offer = (more = {}, change = {}) => add({ kind: 'ability', cost, label, ...more, action: { ...action, ...change } });
  const enemies = enemiesOf(state, me);
  const feetTo = (x, at) => feetBetween(state, spaceOf(state, me.id, at), spaceOf(state, x.id));
  switch (deed.do) {
    case 'teleport':
    case 'move': {
      if (deed.after_bloodied && !me.bloodlust) return;
      // Rampage without a step is still an attack more, and Prowl a chance to hide.
      if (deed.followed_by && !deed.carrying) offer({ label: `${label} without moving`, attacks: deed.followed_by });
      const goes = (target, extra = {}) => {
        const places = placesFor(state, me, { ...action, target });
        if (!places.length) return;
        // Shown to where most enemies are in reach, or furthest from them when it runs.
        const near = ({ at }) => Math.min(Infinity, ...enemies.map((x) => feetTo(x, at)));
        const first = [...places].sort((a, b) => (deed.do === 'teleport' ? near(b) - near(a) : near(a) - near(b)))[0];
        const ways = places.map(({ path, at, drags, ...place }) => ({ ...place, at }));
        offer({ ...extra, ...(deed.then === 'fuming' ? { steadies: true } : {}), ...(deed.followed_by ? { attacks: deed.followed_by } : {}), choose: { to: { feet: deed.feet ?? null, squares: places.map(({ to }) => to), ways } } }, { ...(target ? { target } : {}), to: { ...plainAt(first.at) } });
      };
      goes(undefined);
      if (deed.or_ally) {
        for (const x of state.encounter.combatants) {
          if (x.id === me.id || x.side !== me.side || !x.position || isDead(state, x) || feetTo(x) > 10) continue;
          goes(x.id, { label: `${label} for ${x.name}`, target: x.id });
        }
      }
      return;
    }
    case 'actions':
      if (deed.actions.includes('hide') && !canHide(state, me)) return;
      offer();
      return;
    case 'reel': {
      const held = holdsNow(state, me.id, deed.label);
      if (deed.all) {
        if (held.length) offer({ label: `${label} those held` });
      } else for (const { target } of held.filter((x) => !deed.range || feetTo(memberOf(state, x.target)) <= deed.range)) offer({ label: `${label} ${memberOf(state, target).name}`, target }, { target });
      return;
    }
    case 'bolster':
      for (const x of state.encounter.combatants) {
        if (x.side !== me.side || !x.position || isDown(state, x) || (deed.feet === 0 && x.id !== me.id)) continue;
        const { dice, bonus } = deed.temp_hp;
        const does = { roll: 'none', damage: { ...NOTHING }, temporary: (dice ? averageOf(dice) : 0) + bonus, modifiers: deed.modifiers, lays: label, range: 1000, limited: true };
        offer({ label: deed.feet === 0 ? label : `${label} for ${x.name}`, target: x.id, does }, { target: x.id });
      }
      return;
    // Lay On Hands (P38): itself or an ally beside it, who is hurt or has what it ends.
    case 'mend':
      for (const x of state.encounter.combatants) {
        if (x.side !== me.side || !x.position || isDead(state, x) || feetTo(x) > 5) continue;
        const { hp, max_hp: most, conditions } = viewOf(state, x.id);
        const left = deed.pool ? deed.hp - (me.daily_used[action.ability] ?? 0) : deed.hp;
        const cures = deed.ends.filter((id) => conditions.includes(id) && (!deed.pool || left >= deed.pool.ends + (hp > 0 ? 0 : 1)));
        if (left <= 0 || (hp >= most && !cures.length)) continue;
        const does = { roll: 'none', damage: { ...NOTHING }, heal: left - (cures.length ? deed.pool?.ends ?? 0 : 0), ...(cures.length ? { cures } : {}), range: 5, limited: true };
        offer({ label: `${label} on ${x.id === me.id ? 'itself' : x.name}`, target: x.id, does }, { target: x.id });
      }
      return;
    // Sacred Weapon (P38): "part of an attack", so only when one is coming.
    case 'hallow':
      if (!canPay.action || state.encounter.marks.some(({ on, modifier }) => on === me.id && modifier?.hallows)) return;
      offer({ target: me.id, does: { roll: 'none', damage: { ...NOTHING }, weaponBonus: deed.bonus, attack: deed.attack, lays: label, range: 0, limited: true } });
      return;
    // A Pinch of Dust (P38): which spell comes back, if one was cast.
    case 'refresh': {
      const { spells } = around(state).catalog;
      const spent = [...def.actions, ...def.bonus_actions].flatMap(({ name, casts }) => (casts?.spells ?? []).filter(({ spell, per_day: most }) => most && me.daily_used[`${name}#${spell}`])
        .map(({ spell }) => ({ key: `${name}#${spell}`, spell: spells[spell] })));
      const does = { roll: 'none', damage: { ...NOTHING }, temporary: deed.temp_hp, range: 0, limited: true };
      if (!spent.length) offer({ target: me.id, does });
      for (const { key, spell } of spent) offer({ named: `${action.ability}:${spell.id}`, label: `${label}: ${spell.name} again`, target: me.id, does: { ...does, restores: spell.level } }, { regains: key });
      return;
    }
    // Manacles: the check it makes, and what a creature that is bound can do about it.
    case 'bind': {
      const view = viewOf(state, me.id);
      const bonus = view.skills[deed.skill] ?? view.ability_checks.dex;
      const chance = Math.min(1, Math.max(0, (21 + bonus - deed.dc) / 20));
      const does = { roll: 'none', damage: { ...NOTHING }, conditions: deed.effect.conditions.map((condition) => ({ condition, repeat_save: true })), range: 5 };
      for (const x of enemies) {
        const change = { target: x.id };
        if (!engineCheck(state, { ...action, ...change }).length) offer({ label: `${label} on ${x.name}`, target: x.id, chance, does }, change);
      }
      return;
    }
    // Drop from Above: whoever is under it, or beside the wall.
    case 'drop': {
      if (me.altitude < deed.from) return;
      for (const x of enemies) {
        const change = { target: x.id };
        if (!engineCheck(state, { ...action, ...change }).length) offer({ label: `${label} on ${x.name}`, target: x.id, does: dropping(deed) }, change);
      }
      return;
    }
    // Command the Pack: each attack that one of its pack could make now, or its way to the nearest enemy.
    case 'command':
      for (const x of state.encounter.combatants) {
        if ((deed.monsters ? !deed.monsters.includes(x.monster) : x.id === me.id || feetTo(x) > deed.feet) || x.side !== me.side || !x.position || isDown(state, x) || !canReact(state, x.id)) continue;
        const strikes = [...new Set(viewOf(state, x.id).attacks.map(({ name }) => name))].flatMap((attack) => enemies.map((y) => ({ attack, y })))
          .filter(({ attack, y }) => !engineCheck(state, { type: 'attack', id: x.id, attack, target: y.id, reaction: true }).length);
        for (const { attack, y } of strikes) {
          offer({ named: `${action.ability}:${x.id}:${attack}`, label: `${label}: ${x.name} attacks ${y.name} with ${attack}`, target: y.id, orders: x.id, does: effectOf(state, { type: 'attack', id: x.id, attack }) }, { ally: x.id, attack, target: y.id });
        }
        const way = strikes.length ? null : wayNearer(state, x, enemies, deed.share);
        if (way) offer({ named: `${action.ability}:${x.id}:move`, label: `${label}: ${x.name} moves to ${way.to}`, orders: x.id, nearer: way.nearer, ...(way.provokes ? { provokes: way.provokes } : {}) }, { ally: x.id, to: way.action.path.at(-1) });
      }
      return;
    // The magic items of whoever stands beside it, or the one that it is in (Nestle, Gnaw, Prank; P38).
    case 'nestle':
    case 'gnaw':
    case 'prank': {
      const nest = nestOf(state, me.id);
      if (deed.do === 'nestle' ? nest : deed.do === 'prank' && !nest) return;
      for (const x of nest ? enemies.filter(({ id }) => id === nest.target) : enemies) {
        for (const item of magicOn(state, x).filter(({ id }) => !nest || id === nest.item)) {
          const change = { target: x.id, item: item.id };
          const isWeapon = Boolean(around(state).catalog.weapons[item.base]);
          // Only an attack is a roll made with an item, so a prank with anything else does nothing.
          if (deed.do === 'prank' && !isWeapon) continue;
          if (engineCheck(state, { ...action, ...change }).length) continue;
          offer({ named: `${action.ability}:${x.id}:${item.id}`, label: `${label}: ${x.name}'s ${item.name}`, target: x.id, trick: { does: deed.do, weapon: isWeapon, charges: Boolean(item.charges_left), dc: deed.dc } }, change);
        }
      }
      return;
    }
    case 'swallow':
      for (const x of enemies) offer({ label: `${label} ${x.name}`, target: x.id, does: swallowing(deed.effect) }, { target: x.id });
      return;
    case 'ethereal': {
      const way = me.ethereal ? `${label}: come back` : label;
      offer({ label: way });
      // "The nightmare and up to three willing creatures within 5 feet of it".
      const { count = 0, feet } = deed.brings ?? {};
      const along = state.encounter.combatants.filter((x) => x.side === me.side && x.id !== me.id && x.position && !isDown(state, x)
        && Boolean(x.ethereal) === Boolean(me.ethereal) && feetTo(x) <= feet).map(({ id }) => id);
      if (count && along.length) offer({ label: `${way} with others`, choose: { targets: along, count } }, { targets: along.slice(0, count) });
      return;
    }
    case 'shift': {
      const now = engine.formOf(context(state), me);
      if (deed.stays && now === deed.forms[0].is) return;
      for (const { is, name } of deed.forms) if (is !== now) offer({ label: `${label}: ${name}`, becomes: inForm(state, me, is), now: inForm(state, me, now) }, { form: is });
      return;
    }
    case 'raise':
      for (const x of state.encounter.combatants) {
        const change = { target: x.id };
        if (x.position && isDead(state, x) && !engineCheck(state, { ...action, ...change }).length) offer({ named: `${action.ability}:${x.id}`, label: `${label} from ${x.name}`, does: coming(around(state).catalog.monsters[deed.monster], 1) }, change);
      }
      return;
    case 'animate': {
      // The trees nearest to an enemy first.
      const near = (at) => Math.min(Infinity, ...enemies.map((x) => feetBetween(state, { position: at, size: 1, altitude: 0 }, spaceOf(state, x.id))));
      const trees = treesNear(state, me, action).sort((a, b) => near(a) - near(b));
      if (trees.length) offer({ does: { ...coming(def, Math.min(deed.count, trees.length)), limited: true }, choose: { trees: trees.map(squareName), count: deed.count } }, { trees: trees.slice(0, deed.count) });
      return;
    }
    default:
      offer();
  }
}

/** What so many creatures that fight for it are worth, for the tactics. */
export function coming(def, count) {
  const strikes = def.actions.filter(({ attack }) => attack).map(({ attack: { bonus, damage } }) => ({ bonus, damage: damage.reduce((sum, { average }) => sum + average, 0) }));
  const best = strikes.reduce((a, b) => (b.damage > a.damage ? b : a), { bonus: 0, damage: 0 });
  return { roll: 'none', damage: { ...NOTHING }, range: 0, summons: { ...best, attacks: (def.multiattack ?? 1) * count, hp: def.hit_points * count } };
}

/** What a creature would be in another of its own forms, for the tactics. */
function inForm(state, me, form) {
  const combatants = state.encounter.combatants.map((x) => (x.id === me.id ? { ...x, form } : x));
  const then = follow({ ...state, encounter: { ...state.encounter, combatants } }, state);
  const { strikes, attacksPerAction, speed, flies } = ownPart(then, me.id);
  // What its Multiattack does in a turn: a werewolf's is one Bite and one Scratch, not two Bites.
  const ways = multiattackOf(then, memberOf(then, me.id));
  const does = (melee) => {
    const each = strikes.filter((s) => s.melee === melee).map(({ name, bonus, damage }) => ({ name: plain(name), value: Math.min(0.95, Math.max(0.05, (8 + bonus) / 20)) * damage }));
    const best = (fits) => Math.max(0, ...each.filter(fits).map(({ value }) => value));
    if (!ways) return best(() => true) * attacksPerAction;
    return Math.max(0, ...ways.map((way) => way.reduce((sum, names) => sum + best(({ name }) => names.includes(name)), 0)));
  };
  return { near: does(true), far: does(false), speed, flies };
}

/** The effect that says in whose magic item a creature is (Nestle; P38). */
export const nestOf = (state, id) => state.encounter.effects.find(({ source, condition }) => source === id && condition === 'nestled');
/** The magic items of a creature that work now. */
const magicOn = (state, x) => engine.carriedItems(engine.carrierOf(context(state), x), around(state).catalog).filter(({ magic, active }) => magic && active);

/** The trees that a treant can animate: near enough, in sight, and still rooted. */
function treesNear(state, me, { ability }) {
  const { deed } = abilityOf(state, me, ability) ?? {};
  if (deed?.do !== 'animate' || !me.position) return [];
  const { map } = around(state);
  const own = spaceOf(state, me.id);
  return [...map.trees].filter((name) => !state.uprooted?.includes(name)).map((name) => {
    const [x, y] = name.split(',').map(Number);
    return { x, y };
  }).filter((position) => distance(map, own, { position, size: 1, altitude: 0 }) <= deed.feet
    && engine.seesSpace(state.encounter, context(state), me, { ...me, size: 'medium', position, altitude: 0 }));
}

const plainAt = ({ x, y, altitude }) => ({ x, y, ...(altitude ? { altitude } : {}) });

/** What being swallowed without a save does, for the tactics. */
/** The way of someone who uses its Reaction to move its Speed that ends nearest to one of these. */
export function wayNearer(state, x, them, share = 1) {
  const near = (at) => Math.min(Infinity, ...them.map((y) => feetBetween(state, spaceOf(state, x.id, at), spaceOf(state, y.id))));
  const now = near();
  const most = Math.floor((share * Math.max(...Object.values(speedsOf(state, x)))) / 5) * 5;
  const ways = moveOptions(state, x, null, { apart: true }).filter(({ feet }) => feet <= most).map((way) => ({ ...way, left: near(way.action.path.at(-1)) }))
    .sort((a, b) => a.left - b.left || (a.provokes?.length ?? 0) - (b.provokes?.length ?? 0) || a.feet - b.feet);
  return ways[0]?.left < now ? { ...ways[0], nearer: now - ways[0].left } : null;
}

const swallowing = (effect) => ({
  roll: 'none', range: 5, damage: { ...NOTHING },
  conditions: effect.conditions.map((condition) => ({ condition, until: true })),
  later: (effect.turn_damage?.damage ?? []).reduce((sum, { average }) => sum + average, 0),
});

/** Hiding needs Heavily Obscured ground or enough cover (page 183), whatever pays for it. */
const canHide = (state, me) => {
  const free = { ...me, used: { ...me.used, action: false }, owed: 'Hide' };
  const combatants = state.encounter.combatants.map((x) => (x.id === me.id ? free : x));
  const then = follow({ ...state, encounter: { ...state.encounter, combatants } }, state);
  return !engineCheck(then, { type: 'hide', id: me.id }).length;
};

/** How many ways through others are tried on the engine for each group they catch. */
const TRIES = 6;

/** Engulf, Trampling Charge and Deadly Leap: one option for each group of enemies on a way. */
function addSweeps(state, me, { cost, name, sweeps }, add) {
  const speeds = speedsOf(state, me);
  const { map } = around(state);
  const own = spaceOf(state, me.id);
  const feet = sweeps.leap ?? speeds.walk;
  const far = Math.floor(feet / 5);
  const others = state.encounter.combatants.filter((x) => x.id !== me.id && x.position && !isDead(state, x) && !isHiddenFrom(state, me.id, x.id));
  const isIn = (x, at) => feetBetween(state, spaceOf(state, me.id, at), spaceOf(state, x.id)) === 0;
  const groups = new Map();
  for (let dx = -far; dx <= far; dx++) {
    for (let dy = -far; dy <= far; dy++) {
      const squares = Math.max(Math.abs(dx), Math.abs(dy));
      const to = { x: own.position.x + dx, y: own.position.y + dy };
      if (!squares || to.x < 0 || to.y < 0 || to.x + own.size > map.width || to.y + own.size > map.height) continue;
      const path = Array.from({ length: squares }, (_, i) => ({ x: own.position.x + Math.round((dx * (i + 1)) / squares), y: own.position.y + Math.round((dy * (i + 1)) / squares) }));
      const met = others.filter((x) => (sweeps.leap ? [to] : path).some((at) => isIn(x, at)));
      if (!met.length || met.some((x) => x.side === me.side)) continue;
      if (sweeps.stops && others.some((x) => isIn(x, to))) continue;
      const group = met.map(({ id }) => id).join('+');
      groups.set(group, [...(groups.get(group) ?? []), sweeps.leap ? [to] : path]);
    }
  }
  const does = effectOf(state, { type: 'save_action', id: me.id, ability: name });
  if (sweeps.bursts && does) return addBursts(state, me, { cost, name, feet, others, does, within: sweeps.bursts }, add);
  // Nobody leaps out of the ground.
  if (!does || (sweeps.leap && me.altitude < 0)) return;
  for (const [group, paths] of groups) {
    const ids = group.split('+');
    const names = ids.map((id) => memberOf(state, id).name).join(' and ');
    // The straightest and shortest first.
    paths.sort((a, b) => a.length - b.length);
    paths.slice(0, TRIES).some((path) => add({
      kind: 'ability', named: `${name}:${group}`, cost, label: `${name} through ${names} to ${squareName(path.at(-1))}`,
      does: { roll: 'save', damage: { ...NOTHING }, range: 0, limited: does.limited, far: feet, lands: { ...path.at(-1) }, parts: ids.map((target) => ({ target, does: { ...does, range: 10_000 } })) },
      action: { type: 'save_action', id: me.id, ability: name, path },
    }));
  }
}

/** From Below (P38): one option for each group that it can burst out among, with no friend in it. */
function addBursts(state, me, { cost, name, feet, others, does, within }, add) {
  const { grid } = around(state);
  const own = spaceOf(state, me.id);
  const far = Math.floor(feet / 5);
  const groups = new Map();
  const ways = engine.waysUnder(state.encounter, context(state), me);
  for (let dx = -far; dx <= far; dx++) {
    for (let dy = -far; dy <= far; dy++) {
      const to = { x: own.position.x + dx, y: own.position.y + dy };
      if (!ways.has(`${to.x},${to.y}`) || to.x < 0 || to.y < 0 || to.x + own.size > grid.width || to.y + own.size > grid.height) continue;
      const near = others.filter((x) => !x.altitude && feetBetween(state, spaceOf(state, me.id, to), spaceOf(state, x.id)) <= within);
      if (!near.length || near.some((x) => x.side === me.side)) continue;
      const group = near.map(({ id }) => id).join('+');
      groups.set(group, [...(groups.get(group) ?? []), { to, away: Math.max(Math.abs(dx), Math.abs(dy)) }]);
    }
  }
  for (const [group, places] of groups) {
    const ids = group.split('+');
    places.sort((a, b) => a.away - b.away);
    places.slice(0, 4 * TRIES).some(({ to }) => add({
      kind: 'ability', named: `${name}:${group}`, cost, label: `${name} at ${squareName(to)}, among ${ids.map((id) => memberOf(state, id).name).join(' and ')}`,
      does: { roll: 'save', damage: { ...NOTHING }, range: 0, limited: does.limited, far: feet, lands: to, parts: ids.map((target) => ({ target, does: { ...does, range: 10_000 } })) },
      action: { type: 'save_action', id: me.id, ability: name, path: [to] },
    }));
  }
}

/** What a creature can do about what monsters' abilities left on it, or on someone beside it. */
function addEndings(state, me, { add, canPay }) {
  const { effects } = state.encounter;
  for (const x of effects) {
    const t = memberOf(state, x.target);
    if (!t || x.tied_to) continue;
    const mine = x.target === me.id;
    // What ends with it: everything that is tied to it, and the damage of each turn.
    const ends = {
      of: x.id, conditions: effects.filter(({ id, tied_to: to }) => id === x.id || to === x.id).map(({ condition }) => condition),
      later: (x.harm?.damage ?? []).reduce((sum, { dice, bonus: flat }) => sum + (dice ? averageOf(dice) : 0) + flat, 0),
    };
    if (x.undo && canPay.action && (t.side === me.side || x.condition === 'upset') && !(mine && x.undo.by === 'others') && !(!mine && x.undo.by === 'target')) {
      const label = mine ? `Get free of ${x.label}` : x.condition === 'upset' ? `Calm ${t.name}` : `Free ${t.name} from ${x.label}`;
      const { skill, dc } = x.undo;
      const view = viewOf(state, me.id);
      const bonus = skill ? view.skills[skill] ?? view.ability_checks[{ medicine: 'wis', persuasion: 'cha' }[skill] ?? 'str'] : 0;
      add({ kind: 'action', cost: 'action', label, target: x.target, frees: { ...ends, chance: skill ? Math.min(1, Math.max(0, (21 + bonus - dc) / 20)) : 1 }, action: { type: 'undo', id: me.id, target: x.target, effect: x.id } });
    }
    if (x.object && canPay.attack && t.side === me.side) {
      for (const line of new Set(viewOf(state, me.id).attacks.map(({ name }) => name))) {
        const { attack_bonus: bonus, damage_parts: parts } = viewOf(state, me.id).attacks.find(({ name }) => name === line);
        const { ac, hp, immune } = x.object;
        const damage = parts.filter(({ type }) => !immune.includes(type)).reduce((sum, { dice, bonus: flat = 0 }) => sum + (dice ? averageOf(dice) : 0) + flat, 0);
        const chance = Math.min(0.95, Math.max(0.05, (21 + bonus - ac) / 20)) * Math.min(1, damage / hp);
        add({ kind: 'attack', cost: 'attack', label: `${line} at the ${x.label} that holds ${mine ? 'it' : t.name}`, target: x.target, frees: { ...ends, chance }, action: { type: 'sever', id: me.id, effect: x.id, attack: line } });
      }
    }
    if (me.monster !== null && x.source === me.id && (x.condition === 'grappled' || x.object || ['attached', 'possessing'].includes(x.place))) {
      const bonus = x.object || x.place === 'possessing';
      if (bonus && !canPay.bonus_action) continue;
      add({ kind: 'action', cost: bonus ? 'bonus_action' : x.place ? 'movement' : 'free', label: x.condition === 'nestled' ? `${x.label}: come out of ${t.name}'s item` : `Let go of ${t.name}${x.place || x.object ? ` (${x.label})` : ''}`, target: x.target, action: { type: 'let_go', id: me.id, effect: x.id } });
    }
  }
}
