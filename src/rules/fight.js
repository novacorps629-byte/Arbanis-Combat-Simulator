// The layer between the simulator and the rules engine: five functions, as the Build Plan's
// "How the simulator uses the engine" gives them. Tactics, the map page and the AI tools use
// these and never call the engine themselves.
//
//   createFight(setup, content, seed)  the starting state
//   legalOptions(state)                what the creature whose decision it is can do now
//   applyOption(state, option)         the new state, and what happened
//   isOver(state)                      whether the fight has ended, and who won
//   observe(state, side)               only what that side could know
//
// A state is plain JSON: the engine's fight, the characters, our dice and settings. A state is
// never changed, so an old one can be played on from again. The content it uses isn't part of
// it, so after reading one back from a file, give it to restoreFight.

import * as engine from '../../engine/dist/index.js';
import { engineGrid } from '../core/engine-grid.js';
import { createGrid, key, parseSquare, segmentsMeet, spaceForSize, squareName } from '../core/grid.js';
import { createStreams, rollDie } from '../core/rng.js';
import { causeOf, credit, describeAction } from '../log/events.js';
import { abilitiesOf, castBack, cursersOf, effectOf, failedSave, healReachOf, hitPowers, itemCost, isReckless, kindOf, looksOf, ownPart, turnsPsychic, witheringCost } from './effects.js';
import { feels, isCharmedBy, isHiddenFrom, isSentAway, preyOf } from './senses.js';
import { addTask, answer, answerRefusal, ask, carryOn, doNext, lookAfter, question, wouldAsk } from './moments.js';
import { fromDouble, onlyFromDouble } from './double.js';
import { addFeature, addMore, inAttacks, recoverable, swiftly, attackChoices, castWays, featureRefusal, cubesBeside, forcePoints, heeds, isHelpful, vinePoints, waitingFamiliar } from './more-options.js';
import { inventoryOf, itemPowers, listedPowers } from './item-options.js';
import { addEarworms, plantVerses } from './verses.js';
import { addHigher, boostOn, elementsFor, typeAgainst } from './higher-options.js';
import { addFromAfar, addHighest } from './highest-options.js';
import { BOIL_OVER, isBoilOver } from './cauldron.js';
import { addNature, arrivalRefusal, offerNature, treeRefusal } from './nature.js';
import { songsSeen } from './song.js';
import { addLamps, CLINGS, lampsSeen } from './lamp.js';
import { addImages, imagesSeen } from './mirage.js';
import { servantCan, servantRefusal } from './witch-two.js';
import { addBatters, addLifts, addPlanted, averageOf, landingsBeside, offerSpell } from './spell-options.js';
import { addShapes, shapeOf, shapeRefusal } from './shapes.js';
import { addArcane } from './arcane-options.js';
import { feetBetween, moveOptions, quickActions, spaceOf, specialMoves, startLift, startMove } from './movement.js';
import { carriesShield, dropWeapons, hasInHand, holdsWeapon, readyHands, useWeapon } from './hands.js';
import { doorsBroken, doorsLeft, rootsRefusal } from './arbanis-spells.js';
import { addDoors, hasShutDoors, openDoor, openRefusal, opensDoors } from './doors.js';
import { changesTo, farther, quickened } from './metamagic.js';
import { fitsMultiattack, readMultiattack } from './multiattack.js';
import { bringFamiliars, placeCalled } from './familiars.js';
import { abilityRefusal, addMonster, namedAbilities, partName, withMultiattack } from './monster-options.js';
import { startDeed } from '../handlers/monster-deeds.js';
import { addHoly, castBefore, cursesOn, floodOf, lightsOf, offerHoly, usualPicks, vitalityFrom } from './holy.js';
import { itemsFor, withGear } from './gear.js';
import { fightSettings, listed } from './settings.js';
import { addReadied, describeTrigger, readyRefusal, releasedAction } from './ready.js';
import { endTurn } from './turns.js';
import '../handlers/command.js';
import '../handlers/turn-undead.js';
import '../handlers/lost-control.js';
import '../handlers/knotted-cord.js';
import { afterCritical } from '../handlers/critical-move.js';
import '../handlers/free-moves.js';
import '../handlers/hunters-prey.js';
import '../handlers/cleave.js';
import '../handlers/monk.js';
import '../handlers/retaliation.js';
import '../handlers/hellish-rebuke.js';
import '../handlers/on-hit.js';
import '../handlers/legendary.js';
import '../handlers/no-farther.js';
import '../handlers/answer-for-it.js';
import '../handlers/take-them.js';
import '../handlers/dissonant-whispers.js';
import { atInitiative } from '../handlers/initiative.js';

/** Thrown when an option can't be taken. `reasons` says why, in plain words. */
export class RefusedOption extends Error {
  constructor(reasons) {
    super(reasons.join(' '));
    this.name = 'RefusedOption';
    this.reasons = reasons;
  }
}

const FORMAT = 2;

/** What a state needs and doesn't hold: the content, and the map as the engine reads it. */
const surroundings = new WeakMap();
export function around(state) {
  const found = surroundings.get(state);
  if (!found) throw new Error('This state was read from a file. Give it to restoreFight with the content first.');
  return found;
}
const attach = (state, content, map) => {
  const { map: now, settings } = state;
  const grid = createGrid(map, { ...now, settings: settings.grid });
  const thinner = new Map();
  const without = (zones) => {
    const name = zones.join(' ');
    if (!thinner.has(name)) thinner.set(name, createGrid(map, { ...now, clouds: now.clouds.filter(({ zone }) => !zones.includes(zone)), settings: settings.grid }));
    return thinner.get(name);
  };
  surroundings.set(state, { content, catalog: content.catalog, map: grid, grid: engineGrid(grid, without) });
  return state;
};
export const follow = (state, from) => {
  surroundings.set(state, around(from));
  return state;
};

// --- starting -----------------------------------------------------------------------------------

/**
 * Sets a fight up, rolls Initiative and starts the first turn. The rolls are in the state's
 * `opening`, the first events of the log.
 * @param {object} setup a setup in the Build Plan's format
 * @param {{ catalog, maps: Map, characters: Map }} content from loadContent
 * @param {number|string} seed
 * @param {object} [changes] settings to change, by name (settings.js)
 * @param {object} [carried] how characters come out of an earlier fight of the same day, by id
 *   (rest.js). Anyone who isn't in it starts fresh after a Long Rest, with what the setup gives
 * @param {{ surprised?: string[], byHand?: string[] }} [how] who is surprised, by id (page 13), and who
 *   is played by a person, so that nothing with a limited number of uses is spent for them
 */
export function createFight(setup, content, seed, changes = {}, carried = {}, { surprised = [], byHand = [] } = {}) {
  const { catalog } = content;
  const map = content.maps.get(setup.map);
  if (!map) throw new Error(`There is no map called "${setup.map}".`);
  const settings = fightSettings({
    ...(setup.limits?.maxRounds === undefined ? {} : { 'limits.maxRounds': setup.limits.maxRounds }),
    ...(setup.options?.attackDowned === undefined ? {} : { attackDowned: setup.options.attackDowned }),
    ...changes,
  });
  const state = {
    format: FORMAT,
    setup: setup.id,
    seed,
    rules: rulesOf(content, map),
    settings,
    rng: createStreams(seed),
    map: { id: map.id, doors: {}, clouds: [] },
    encounter: engine.createEncounter(),
    characters: {},
    /** The attacks its creature has made with this turn's Attack action. */
    attacks: [],
    /** What is still to be done or asked before the turn goes on (moments.js). */
    asking: [],
    /** What each side has learnt about the others from its attacks. */
    learnt: {},
    /** Who last hurt each creature. */
    hurtBy: {},
    /** The tactics profile of each creature that has one, by name. */
    profiles: {},
    /** Who attacks creatures at 0 Hit Points, by their profile (D15). */
    ruthless: [],
    /** Who has left the map (D17). */
    fled: [],
    events: 0,
    over: null,
    opening: [],
  };
  attach(state, content, map);

  const uses = setup.sides.flatMap(({ members }) => members.map(({ use }) => use));
  const count = {};
  const keepers = [];
  const members = [];
  for (const side of setup.sides) {
    state.learnt[side.name] = {};
    for (const { use, at, carry = {}, used, profile = side.profile, id: given, familiar, lair, verses, lifted, earworm, kept } of side.members) {
      count[use] = (count[use] ?? 0) + 1;
      const several = uses.filter((x) => x === use).length > 1;
      // In a later fight of a day, everyone keeps the id they had when others aren't there any more.
      const id = given ?? (several ? `${use}-${count[use]}` : use);
      const number = id === use ? '' : ` ${id.slice(use.length + 1)}`;
      const build = content.characters.get(use);
      const known = build ? build.name : catalog.monsters[use]?.name;
      if (known === undefined) throw new Error(`There is no creature or character called "${use}".`);
      const name = `${known || use}${number}`;
      if (build) {
        const character = carried[id] ? structuredClone(carried[id]) : rested(build, catalog, carry);
        // A test can start a day with something of theirs already used up (balance.js).
        if (used && !carried[id]) {
          const has = engine.computePlaySheet(build, character, catalog).limited_uses.map(({ key }) => key);
          const missing = Object.keys(used).find((key) => !has.includes(key));
          if (missing) throw new Error(`${name} doesn't have ${missing}.`);
          character.uses_spent = { ...character.uses_spent, ...used };
        }
        // The engine keeps what it works out from a character only when it can't change.
        state.characters[id] = { build: frozen(structuredClone(build)), state: frozen(character) };
        setUp(state, { type: 'add_character', character: id, id, name, side: side.name });
      } else {
        const items = itemsFor(catalog.monsters[use], catalog, carry);
        setUp(state, { type: 'add_monster', monster: use, id, name, side: side.name, ...(items.length ? { items } : {}), ...(lair ? { in_lair: true } : {}) });
      }
      setUp(state, { type: 'place', id, ...parseSquare(at) });
      if (profile !== undefined) state.profiles[id] = profile;
      if (build) keepers.push({ id, familiar });
      members.push({ id, verses, lifted, earworm, kept });
    }
  }
  // Once everyone has a place, so that a familiar doesn't take someone else's.
  bringFamiliars(state, keepers, (action) => setUp(state, action));
  // A familiar is called back between fights, but its spells only come back after a Long Rest.
  state.encounter = {
    ...state.encounter,
    combatants: state.encounter.combatants.map((c) => (c.summon && carried[c.id] ? { ...c, daily_used: { ...carried[c.id].daily_used } } : c)),
  };
  for (const id in state.profiles) if (content.profiles?.get(state.profiles[id])?.ruthless) state.ruthless.push(id);

  // The foretelling rolls of someone who starts after a Long Rest (Prescience, Omens). Nobody else rolls any.
  const foreseen = keepers.filter(({ id }) => !carried[id] && ['prescience', 'omens', 'threads_in_hand', 'portent'].some((rule) => viewOf(state, id).rules.includes(rule))).flatMap(({ id }) => {
    const rolled = run(state, { type: 'effects', id, actions: [{ type: 'foretell' }] });
    keep(state, rolled);
    return rolled.events;
  });
  // Celestial Resilience (P53): Temporary Hit Points from that Long Rest, for up to five others too.
  foreseen.push(...keepers.filter(({ id }) => !carried[id]).flatMap(({ id }) => {
    const { character, side } = memberOf(state, id);
    const { build, state: now } = state.characters[character];
    const amounts = engine.celestialResilience(engine.computePlaySheet(build, now, catalog));
    if (!amounts) return [];
    const others = state.encounter.combatants.filter((c) => c.side === side && c.id !== id).sort((a, b) => Number(a.character === null) - Number(b.character === null)).slice(0, 5);
    return [{ id, amount: amounts.own }, ...others.map((c) => ({ id: c.id, amount: amounts.others }))]
      .filter((x) => x.amount > viewOf(state, x.id).temp_hp)
      .flatMap((x) => {
        const given = run(state, { type: 'effects', id: x.id, actions: [{ type: 'set_temp_hp', amount: x.amount }] });
        keep(state, given);
        return given.events;
      });
  }));
  const prepared = setup.sides.flatMap(({ name }) => prepare(state, name, byHand));
  prepared.push(...storeSpells(state));
  plantVerses(state, members, byHand, (action) => {
    // Whoever hears an Earworm doesn't know what it is, and spends nothing to resist it.
    for (let next = action; next; next = state.encounter.pending && { type: 'decide', use: false }) {
      const done = run(state, next);
      keep(state, done);
      prepared.push(...done.events);
    }
  });
  const events = [
    {
      type: 'fight',
      setup: setup.id ?? null,
      map: map.id,
      seed,
      rules: state.rules,
      creatures: state.encounter.combatants.map((c) => introduce(state, c)),
    },
    ...foreseen,
    ...prepared,
  ];
  // D16: every creature rolls its own Initiative, where the SRD (page 13) has identical
  // creatures share a roll.
  const rolled = run(state, { type: 'roll_initiative', group: settings['initiative.groups'], ...(surprised.length ? { surprised } : {}) });
  events.push(...rolled.events);
  keep(state, rolled);
  if (state.encounter.pending) {
    // Prescience may come before one of these rolls. The fight begins once that is settled.
    state.asking = [{ queue: [], then: { kind: 'begins' } }];
    state.opening = stamp(state, events, null);
    return state;
  }
  const started = run(state, { type: 'start' });
  keep(state, started);
  const { order, turn } = state.encounter;
  events.push({ type: 'order', order: [...order] }, { type: 'turn', who: order[turn], starts: 1 }, ...started.events);
  state.opening = stamp(state, events, null);
  state.over = outcome(state);
  if (state.over) state.opening.push(...stamp(state, [{ type: 'end', ...state.over }], null));
  return state.over ? state : initiativeRolled(state);
}

/** The first turn, after an Initiative roll that stopped for a choice. */
addTask('begins', (work) => {
  const from = work.events.length;
  work.act({ type: 'start' });
  const { order, turn } = work.state.encounter;
  work.events.splice(from, 0, { type: 'order', order: [...order] }, { type: 'turn', who: order[turn], starts: 1 });
  if (!work.state.over && !work.state.encounter.pending) atInitiative(work);
});

/** What someone does "when you roll Initiative", such as Uncanny Metabolism. */
function initiativeRolled(state) {
  const work = workOn(state);
  if (!atInitiative(work)) return state;
  const { turn } = state.opening.findLast(({ type }) => type === 'turn') ?? {};
  carryOn(work);
  work.state.opening = [...state.opening, ...stamp(work.state, work.events, { round: 1, turn: turn ?? null })];
  return work.state;
}

/** A character after a Long Rest, with its gear and what else it carries. */
function rested(build, catalog, carry) {
  let character = withGear(build, engine.createState(build, catalog), catalog, carry);
  // Everyone starts rested, so a Human has Heroic Inspiration (page 86).
  // The Luck Blade gives it too (page 230).
  const worn = character.inventory.filter(({ equipped }) => equipped).map(({ item }) => catalog.magic_items[item]).filter(Boolean);
  if ([...engine.resolve(build, catalog).sources, ...worn].some(({ grants }) => grants.on_long_rest.includes('heroic_inspiration'))) {
    character = engine.applyAction(build, character, catalog, { type: 'set_inspiration', value: true }).state;
  }
  return character;
}

/**
 * Spells that last for hours, such as Mage Armor, cast before Initiative by whoever has a rule with
 * "before-fight" for them. They take a spell slot. One that is still there from an earlier fight
 * isn't cast again, and neither is one that has no slot left.
 */
function prepare(state, side, byHand) {
  const { catalog, content } = around(state);
  const events = [];
  for (const { id, character } of state.encounter.combatants.filter((c) => c.side === side && c.character !== null)) {
    const rules = content.profiles?.get(state.profiles[id])?.rules ?? [];
    for (const { do: spell } of rules.filter((rule) => rule.on && rule.if === 'before-fight')) {
      const { level, range, mechanics } = catalog.spells[spell] ?? {};
      if (mechanics && !mechanics.lasts) {
        castBefore(state, memberOf(state, id), catalog.spells[spell], (action) => {
          const done = run(state, action);
          keep(state, done);
          events.push(...done.events);
        });
      }
      if (!mechanics?.lasts) continue;
      const { build, state: now } = state.characters[character];
      const { spells, play, limited_uses: uses } = engine.computePlaySheet(build, now, catalog);
      const slot = spells.some((x) => x.id === spell) && play.spell_slots.find((x) => x.level >= level && x.spent < x.total);
      // Without a slot for it, a feature that casts it: Heroes' Feast with Withering.
      const use = !slot && uses.find(({ key, casts }) => casts?.spells?.includes(spell) && play.uses.some((x) => x.key === key && x.spent < x.max));
      if (!slot && !use) continue;
      const pays = slot ? { slot_level: slot.level } : { free: use.key, slot_level: level };
      const cast = (targets) => ({ type: 'cast', id, spell, targets, ...pays });
      // On the caster when it is for one creature, else on those with the fewest Hit Points.
      const wanted = (range === 'Touch' || range === 'Self') && !(mechanics.targets > 1) ? [id] : state.encounter.combatants
        .filter((c) => c.side === side && c.character !== null)
        .sort((a, b) => viewOf(state, a.id).max_hp - viewOf(state, b.id).max_hp).map((c) => c.id);
      const targets = wanted
        .filter((x) => !state.characters[memberOf(state, x).character].state.lasting.some((y) => y.spell === spell))
        .filter((x) => !engineCheck(state, cast([x])).length)
        .slice(0, mechanics.targets ?? 1);
      if (!targets.length) continue;
      const done = run(state, cast(targets));
      keep(state, done);
      events.push(...done.events);
    }
    const { build, state: now } = state.characters[character];
    const sheet = engine.computePlaySheet(build, now, catalog);
    // Gift of the Protectors (Warlock invocation, SRD p. 73): write up to CHA mod allies into the Book of Shadows before a fight.
    const protects = sheet.actions.find((a) => a.protects);
    if (protects) {
      const cap = Math.max(1, sheet.modifiers.cha);
      const team = state.encounter.combatants
        .filter((c) => c.side === side && c.position)
        .sort((a, b) => (a.id === id ? -1 : b.id === id ? 1 : viewOf(state, a.id).max_hp - viewOf(state, b.id).max_hp))
        .slice(0, cap)
        .map((c) => c.id);
      if (team.length) {
        const done = run(state, { type: 'feature', id, feature: protects.key, targets: team });
        keep(state, done);
        events.push(...done.events);
      }
    }
    // Pact of the Blade (Warlock invocation, SRD p. 74): bond a carried magic melee weapon or conjure a Longsword before a fight.
    const blade = sheet.actions.find((a) => a.binds_blade);
    if (blade && !now.pact_weapon) {
      const magicMelee = sheet.attacks.find((a) => a.item && a.kind === 'melee' && catalog.magic_items[now.inventory.find((i) => i.id === a.item)?.item]);
      const action = magicMelee
        ? { type: 'feature', id, feature: blade.key, item: magicMelee.item }
        : { type: 'feature', id, feature: blade.key, weapon: 'longsword' };
      const done = run(state, action);
      keep(state, done);
      events.push(...done.events);
    }
    // Magical Cunning (Warlock L2, SRD p. 72): 1-minute rite before a fight if Pact slots are spent.
    const cunning = sheet.actions.find((a) => a.magical_cunning);
    if (cunning && !byHand.includes(id) && (sheet.play.pact_magic?.spent ?? 0) > 0) {
      const left = sheet.play.uses.find((u) => u.key === cunning.uses);
      if (!left || left.spent < left.max) {
        const done = run(state, { type: 'feature', id, feature: cunning.key });
        keep(state, done);
        events.push(...done.events);
      }
    }
  }
  return events;
}

/**
 * Spell Storing (page 323): "a spellcaster who wears the guardian's amulet can cause the guardian to
 * store one spell of level 4 or lower". It did on an earlier day, so that takes no spell slot now.
 * Which spell is a ruling of ours (D191): the one that does the most damage in a fight.
 */
function storeSpells(state) {
  if (state.settings['guardian.stores'] === 'nothing' || state.settings['guardian.amulet'] === 'nobody') return [];
  const events = [];
  for (const me of state.encounter.combatants) {
    const most = blockOf(state, me)?.traits.find(({ stores }) => stores !== undefined)?.stores;
    const wearer = most !== undefined && state.encounter.combatants.find((x) => x.side === me.side && !x.summon && !blockOf(state, x)?.traits.some(({ bound }) => bound));
    const best = wearer && strongestSpell(state, wearer, most);
    if (!best) continue;
    const done = run(state, { type: 'store', id: me.id, by: wearer.id, ...best });
    keep(state, done);
    events.push(...done.events);
  }
  return events;
}

/** The spell of someone, up to this level, that does the most damage at once: `{ spell, level }`, or null. */
function strongestSpell(state, caster, most) {
  const { catalog: { spells } } = around(state);
  let best = null;
  for (const { action, slot_levels: levels = [] } of engine.combatantOptions(state.encounter, caster.id, context(state), { check: false }).spells) {
    const { level: own, mechanics, concentration, casting_time: time } = spells[action.spell];
    // A Reaction's trigger is for its own caster.
    if (/^Reaction/.test(time)) continue;
    if (!own || own > most || action.item !== undefined || concentration || mechanics?.after_hit) continue;
    const level = caster.character === null ? action.slot_level ?? own : Math.max(own, ...levels.filter((x) => x <= most));
    if (level > most) continue;
    const does = effectOf(state, { ...action, slot_level: level });
    if (!does?.damage || !['save', 'attack'].includes(does.roll)) continue;
    const value = (does.damage.dice + does.damage.flat) * (does.area ? 2 : 1) * (does.roll === 'save' && does.half ? 0.8 : 0.6);
    if (value > (best?.value ?? 0)) best = { value, spell: action.spell, level };
  }
  return best && { spell: best.spell, level: best.level };
}

/** The version of every rule and number a fight uses, so a result can say what it came from. */
function rulesOf(content, map) {
  const packs = content.catalog.packs.map(({ id, version }) => [id, version ?? null]);
  return { ...Object.fromEntries(packs), [`map:${map.id}`]: map.rulesVersion ?? null };
}

/** Joins a state read from a file to the content it was made with. */
export function restoreFight(saved, content) {
  const state = structuredClone(saved);
  if (state.format !== FORMAT) throw new Error(`This fight was saved in format ${state.format}, and this version reads ${FORMAT}.`);
  const map = content.maps.get(state.map.id);
  if (!map) throw new Error(`There is no map called "${state.map.id}".`);
  const now = rulesOf(content, map);
  for (const name of new Set([...Object.keys(now), ...Object.keys(state.rules)])) {
    if (now[name] !== state.rules[name]) {
      throw new Error(`This fight used version ${state.rules[name]} of the rules "${name}", and the content here has ${now[name]}.`);
    }
  }
  for (const id in state.characters) frozen(state.characters[id]);
  return attach(state, content, map);
}

/**
 * What a character has a limited amount of, by the name the log's "resource" events use: spell
 * slots, features with a number of uses, Hit Dice, and items that are used up.
 */
export function resourcesOf(state, character) {
  const { build, state: now } = state.characters[character];
  const { catalog } = around(state);
  const { play } = engine.computePlaySheet(build, now, catalog);
  const has = {};
  const add = (key, name, max, spent) => {
    if (max > 0) has[key] = { name, max, left: max - spent };
  };
  for (const { level, total, spent } of play.spell_slots) add(`spell_slot:${level}`, `level ${level} spell slots`, total, spent);
  if (play.pact_magic) add('pact_slot', 'Pact Magic slots', play.pact_magic.slots, play.pact_magic.spent);
  for (const { key, name, max, spent } of play.uses) add(`uses:${key}`, name, max, spent);
  for (const { die, total, spent } of play.hit_dice) add(`hit_dice:${die}`, `d${die} Hit Dice`, total, spent);
  return { ...has, ...suppliesOf(now.inventory, catalog) };
}

/**
 * What items have a limited amount of: potions and other things that are used up, charges, and
 * powers that work so many times a day.
 */
function suppliesOf(inventory, catalog) {
  const has = {};
  for (const { id, item, name, magic, qty, charges_left: left } of engine.carriedItems({ inventory }, catalog)) {
    const { item: kind, powers_spent: spent = {} } = inventory.find((x) => x.id === id);
    const powers = magic?.powers ?? [];
    const isUsedUp = magic?.category === 'potion' || magic?.base?.kind === 'ammunition' || powers.some((x) => x.uses_up) || catalog.gear[kind]?.restores;
    if (isUsedUp) {
      const { variant } = inventory.find((x) => x.id === id);
      const key = `item:${kind}${variant ? `:${variant}` : ''}`;
      const had = has[key]?.max ?? 0;
      has[key] = { name, max: had + qty, left: had + qty };
    } else if (left !== null) has[`item:${kind}`] = { name, max: magic.charges, left, charges: true };
    for (const { id: power, name: does, uses, shares, variants } of powers) {
      if (uses === undefined || (variants && !variants.includes(inventory.find((x) => x.id === id).variant))) continue;
      const key = shares ?? power;
      has[`power:${kind}:${key}`] = { name: `${name}: ${does}`, max: uses, left: uses - (spent[key] ?? 0), charges: true };
    }
  }
  return has;
}

/** The spells a familiar can cast only so often in a day. */
function spellsOf(state, c) {
  const { catalog } = around(state);
  const lines = engine.monsterSpells(monsterOf(state, c)).filter((line) => line.per_day !== null);
  return Object.fromEntries(lines.map(({ action, spell, per_day: max }) => {
    const key = `${action}#${spell}`;
    return [`daily:${key}`, { name: catalog.spells[spell].name, max, left: max - (c.daily_used[key] ?? 0) }];
  }));
}

/** Who a creature is, for the log. */
export function introduce(state, c) {
  const { catalog } = around(state);
  const view = viewOf(state, c.id);
  const has = c.character !== null ? { has: resourcesOf(state, c.character) } : c.summon || c.items ? { has: { ...(c.summon ? spellsOf(state, c) : {}), ...suppliesOf(c.items ?? [], catalog) } } : {};
  const owner = c.summon ? { owner: c.summon.by } : {};
  const size = spaceForSize(view.size ?? 'medium');
  return { id: c.id, name: c.name, side: c.side, at: c.position ? squareName(c.position) : null, ...(size > 1 ? { size } : {}), hp: view.hp, max: view.max_hp, ac: view.armor_class, ...owner, ...has };
}

export function frozen(value) {
  if (value === null || typeof value !== 'object') return value;
  Object.values(value).forEach(frozen);
  return Object.freeze(value);
}

// --- the engine ---------------------------------------------------------------------------------

/** What the engine asks for with every call. Without dice, nothing may be rolled. */
export const context = (state, rng) => ({
  catalog: around(state).catalog,
  characters: state.characters,
  grid: around(state).grid,
  // Every choice after a roll, such as a Reaction, goes back to the simulator.
  settings: {
    decisions: 'ask',
    auto_death_saves: true,
    positions: 'required',
    redirect: state.settings['redirect.timing'],
    counterspell: state.settings['counterspell.knows'],
    dispel: state.settings['dispel.ends'],
    fear: state.settings['frightened.sight'],
    blindsight: state.settings['blindsight.blinded'],
    dash: state.settings['dash.special'],
    swimming: state.settings['water.swimmers'],
    landing: state.settings['falling.lands'],
    ...(state.settings['halfDragon.origin'] === 'as_written' ? {} : { origin: state.settings['halfDragon.origin'] }),
    insects: state.settings['insects.speed'],
    amulet: state.settings['guardian.amulet'],
    mimic: state.settings['mimic.form'],
    shapes: state.settings['shapes.start'],
    stake: state.settings['vampire.stake'],
    split_maximum: state.settings['split.maximum'],
    unrated: state.settings['polymorph.unrated'],
    suffocating: state.settings['suffocating.starts'],
    banner: state.settings['company.banner'],
    weak_spot: state.settings['weakSpot.known'],
    home: state.settings['archmage.home'],
    arcane: listed(state.settings['spellwise.arcane']),
    not_arcane: listed(state.settings['spellwise.notArcane']),
    marked: listed(state.settings['vampire.marked']),
    sworn: listed(state.settings['dragon.sworn']),
    undeceived: listed(state.settings['falseFace.immune']),
    champion: state.settings['champion.home'],
    whisperer: { resistance: state.settings['whisperer.fewer'], fed: state.settings['whisperer.fed'], face: state.settings['whisperer.face'] },
    dreaming: ['hum.dreaming', 'hum.humming', 'hum.answering'].flatMap((name) => listed(state.settings[name])),
    humming: ['hum.humming', 'hum.answering'].flatMap((name) => listed(state.settings[name])),
    images: state.settings['images.caster'] === 'knows' ? 'caster_knows' : 'caster_fooled',
    wind: state.settings['wind.turned'],
    raised: state.settings['weirdWords.covers'] === 'all' ? 'all' : 'first',
    charms_hurt: state.settings['charms.hurt'] === 'before_damage' ? 'before' : 'after',
    corn_dolly: state.settings['cornDolly.lasts'] === 'until_her_turn' ? 'turn' : 'damage',
  },
  empty_handed: state.dropped ?? [],
  other_weapons: Object.keys(state.hands ?? {}).filter((id) => state.hands[id].hinders),
  in_hand: (id, item) => hasInHand(state, id, item),
  ...(rng ? { rng } : {}),
});

export const memberOf = (state, id) => state.encounter.combatants.find((c) => c.id === id);

/** The stat block of a creature that isn't a character, a witch's familiar's too. */
export const monsterOf = (state, c) => engine.monsterDef(context(state), c);
/** The stat block a creature goes by now: a character has one while it has the form of a Beast. */
export const blockOf = (state, c) => engine.statBlockOf(context(state), c);

/** The views of an encounter. It never changes: every action makes a new one. */
const views = new WeakMap();

/** A creature as it is now, with its conditions, items and features counted. */
export function viewOf(state, id) {
  const { encounter, characters, hands } = state;
  let known = views.get(encounter);
  if (known?.characters !== characters || known.hands !== hands) views.set(encounter, known = { characters, hands, byId: new Map() });
  if (!known.byId.has(id)) {
    const view = engine.encounterCombatant(encounter, id, context(state));
    known.byId.set(id, { ...view, isMonster: memberOf(state, id).monster !== null });
  }
  return known.byId.get(id);
}

/** The spellcasting a creature casts a spell with: its DC, attack bonus and modifier, or nothing. */
export const castingFor = (state, id, spell) => engine.spellcastingFor(viewOf(state, id).spellcasting, spell) ?? {};

/** Before the fight: an action that rolls nothing. */
function setUp(state, action) {
  state.encounter = engine.applyEncounterAction(state.encounter, action, context(state), { events: false }).encounter;
}

/** Runs one action on the engine with our dice. Changes nothing. */
function run(state, action, settings = {}) {
  const dice = { ...state.rng.fight };
  const notes = [];
  const rng = {
    int: (min, max) => min - 1 + rollDie(dice, max - min + 1),
    note: (note) => notes.push(note),
  };
  const { pending } = state.encounter;
  const hands = readyHands(state, action.type === 'decide' ? pending.action : action);
  const asked = context(hands, rng);
  const result = engine.applyEncounterAction(state.encounter, action, { ...asked, settings: { ...asked.settings, ...settings } });
  // Whoever only joins during the action, such as a Troll's severed limb, isn't there before it.
  const joined = follow({ ...state, encounter: result.encounter }, state);
  const view = (id) => viewOf(memberOf(state, id) ? state : joined, id);
  // An action that stops for a choice starts again once it is answered, with the same dice. So
  // only the last time, when it goes through, says what happened.
  const named = (kind, id) => (kind === 'item' ? itemNamed(state, action, id) : nameOf(state, kind, id, action.id));
  const events = result.pending
    ? [{ type: 'choice', who: result.pending.combatant, kind: result.pending.kind, question: result.pending.question, ...duringOf(action, named) }]
    : describeAction({
        action: releasedAction(state, action.type === 'decide' ? pending.action : action),
        notes,
        changes: result.events,
        dice: [...(pending?.rolls ?? []), ...result.rolls],
        view,
        nameOf: named,
        startsWith: startsWithTurn(state.encounter),
        ending: engine.currentCombatant(state.encounter)?.id ?? null,
        owed: memberOf(state, action.id)?.legendary_owed ?? null,
      });
  credit(events, state.encounter, result.encounter);
  if (!result.pending) events.push(...suppliesSpent(state, result, events));
  sayWhere(events, state, result.encounter);
  if (!result.pending) events.push(...shownOnMap(state, joined, result.states));
  return { result, events, dice };
}

/**
 * In the middle of what somebody has to choose, for the log. Only the first choice of an action
 * says so: the ones after it belong to the same action.
 */
function duringOf(action, named) {
  if (action.type === 'roll_initiative') return { during: { does: 'Initiative', how: 'initiative' } };
  if (!action.id || ['decide', 'effects', 'next_turn', 'react', 'move', 'place'].includes(action.type)) return {};
  const does = causeOf(action, named);
  if (!does) return {};
  const target = action.target ?? (action.targets?.length === 1 ? action.targets[0] : undefined);
  return { during: { who: action.id, does, how: action.type, ...(target && target !== action.id ? { target } : {}) } };
}

/** Whether an effect that has ended was to last until the start of a turn, and not until the end of one. */
const startsWithTurn = ({ effects, marks }) => (change) =>
  (change.type === 'modifier_ended' ? marks.filter((x) => x.on === change.target && x.label === change.label)
    : effects.filter((x) => (change.type === 'condition_removed' ? x.target === change.id && x.condition === change.condition : x.target === change.target && x.label === change.label)))
    .some(({ ends }) => ends?.at === 'start');

/** What the replay shows on a creature besides its conditions and effects: the marks that features leave. */
const BADGES = ['anticipated', 'answers', 'backfired', 'felt', 'gap', 'grounded', 'ironed', 'read', 'snowing', 'unstable', 'weakened'];
function badgesOf({ encounter: { combatants, marks, zones }, characters }, states = {}) {
  const inkedOf = ({ character }) => (character === null ? 0 : (states[character] ?? characters[character]?.state)?.inked ?? 0);
  const nameIs = (id) => combatants.find((c) => c.id === id)?.name ?? id;
  return new Map(combatants.map((c) => [c.id, [...new Set([
    ...(c.inspiration ? [`Bardic Inspiration (d${c.inspiration.die})`] : []),
    ...(inkedOf(c) ? [`Inked Marks: ${inkedOf(c)}`] : []),
    ...(c.verse ? ['Planted Verse'] : []),
    ...marks.filter(({ kind, on }) => kind === 'studied' && on === c.id).map(({ by }) => `studied by ${nameIs(by)}`),
    ...marks.filter(({ kind, on }) => BADGES.includes(kind) && on === c.id).map(({ label }) => label),
    ...zones.filter(({ by, threshold }) => threshold && by === c.id).map(({ label }) => label),
  ])]]));
}

/** Lit lamps, with the squares of their light. */
function lampsLit(state) {
  if (!state.encounter.lamps?.length) return [];
  const { map } = around(state);
  const all = engine.lampsOf(state.encounter, context(state));
  return all.filter((lamp) => !lamp.shut && all.find(({ by, second }) => by === lamp.by && !second)?.kindled).flatMap((lamp) => {
    const space = engine.lampSpace(state.encounter, context(state), lamp);
    if (!space) return [];
    const squares = [...engine.lampSquares(state.encounter, context(state), lamp) ?? []]
      .map((at) => at.split(',').map(Number)).filter(([x, y]) => x >= 0 && y >= 0 && x < map.width && y < map.height)
      .map(([x, y]) => squareName({ x, y }));
    return [{ by: lamp.by, ...(lamp.second ? { second: true } : {}), at: squareName(space.position), ...(lamp.at ? {} : { bearer: lamp.bearer }), feet: lamp.second ? 10 : 20, squares }];
  });
}

/** Events without words of their own, so that a replay can show the lamps and the marks from the log alone. */
function shownOnMap(before, after, states) {
  const events = [];
  const [had, has] = [lampsLit(before), lampsLit(after)];
  if (JSON.stringify(had) !== JSON.stringify(has)) events.push({ type: 'lights', lamps: has });
  const [were, are] = [badgesOf(before), badgesOf(after, states)];
  for (const [who, badges] of are) {
    if (JSON.stringify(were.get(who) ?? []) !== JSON.stringify(badges)) events.push({ type: 'badges', who, badges });
  }
  return events;
}

/** What an action took from the things somebody carries, as events. */
function suppliesSpent(state, result, events) {
  const { catalog } = around(state);
  const told = events.filter(({ type }) => type === 'action').map(({ who, does }) => `${who} ${plain(does)}`);
  return state.encounter.combatants.flatMap((c) => {
    const [before, after] = c.character === null
      ? [c.items, result.encounter.combatants.find(({ id }) => id === c.id)?.items]
      : [state.characters[c.character].state.inventory, result.states[c.character]?.inventory];
    if (!before || !after || before === after || JSON.stringify(before) === JSON.stringify(after)) return [];
    const now = suppliesOf(after, catalog);
    return Object.entries(suppliesOf(before, catalog))
      // Using up a potion is told already.
      .filter(([, { name, charges }]) => charges || !told.includes(`${c.id} ${plain(name)}`))
      .map(([resource, { max, left }]) => ({ type: 'resource', who: c.id, resource, from: max - left, to: max - (now[resource]?.left ?? 0) }))
      .filter(({ from, to }) => from !== to);
  });
}

/** Adds the squares of an area to the events about it, so that a replay can show it from the log alone. */
function sayWhere(events, state, encounter) {
  const broken = [];
  for (const event of events) {
    const zone = ['zone-added', 'zone-moved'].includes(event.type) && encounter.zones.find(({ id }) => id === event.zone);
    if (!zone) continue;
    event.squares = (engine.zoneSquares(encounter, zone.id, context(state)) ?? []).map(squareName);
    // An Emanation goes along with whoever it surrounds.
    if (zone.area.shape === 'emanation' && !zone.point) event.around = zone.by;
    if (event.type === 'zone-added') broken.push(...doorsBroken(state, zone));
  }
  events.push(...broken);
}

/** Whom a Simulacrum was made after: it is built the same way (page 162). */
function likeness(state, id) {
  const { simulacrum } = state.encounter.combatants.find(({ character }) => character === id);
  const { build } = state.characters[memberOf(state, simulacrum.of).character];
  return { build };
}

function keep(state, { result, dice }) {
  state.encounter = result.encounter;
  state.rng = { ...state.rng, fight: dice };
  state.characters = { ...state.characters };
  for (const id in result.states) state.characters[id] = { ...(state.characters[id] ?? likeness(state, id)), state: frozen(result.states[id]) };
  spreadClouds(state);
}

/**
 * The Dim Light that spells give (page 151 for Moonbeam). Faerie Fire and Starry Wisp make creatures
 * shed it 10 feet around them (pages 129 and 165). It only matters where the map is dark.
 */
function glowsOf(state) {
  const { encounter } = state;
  if (around(state).map.light !== 'dark') return [];
  const lit = encounter.zones.filter(({ light }) => light === 'dim')
    .map(({ id }) => ({ squares: engine.zoneSquares(encounter, id, context(state)).map(({ x, y }) => key(x, y)) }));
  const shining = new Set(encounter.marks.filter(({ kind, label }) => kind === 'revealed' && label !== CLINGS).map((mark) => mark.on));
  for (const id of shining) {
    if (!memberOf(state, id)?.position) continue;
    const { position: { x, y }, size } = spaceOf(state, id);
    lit.push({ at: { x: x + size / 2, y: y + size / 2 }, dim: 10 + (size - 1) * 2.5 });
  }
  return lit;
}

/** Puts the smoke, fog, Darkness and light of lasting spells on the map, and takes away what has ended. */
function spreadClouds(state) {
  const clouds = state.encounter.zones.filter(({ obscures }) => obscures).map(({ id, obscures, clear_to_caster: clear }) => ({
    squares: engine.zoneSquares(state.encounter, id, context(state)).map(({ x, y }) => key(x, y)),
    level: obscures === 'light' ? 'light' : 'heavy',
    magical: obscures === 'darkness',
    // Whoever it is clear to looks through this one alone: Hallow, and a Warrior of Shadow's Darkness.
    ...(clear || obscures === 'darkness' ? { zone: id } : {}),
  }));
  const { id, doors: shut, clouds: were, ...rest } = state.map;
  const doors = doorsLeft(state, shut);
  const glows = glowsOf(state);
  // Passwall's ways through the walls (page 151).
  const openings = state.encounter.zones.filter(({ passage }) => passage).map(({ squares }) => squares);
  const now = { ...lightsOf(state), ...floodOf(state), ...(glows.length ? { glows } : {}), ...(openings.length ? { openings } : {}) };
  if (doors === shut && JSON.stringify([clouds, now]) === JSON.stringify([were, rest])) return;
  state.map = { id, doors, clouds, ...now };
  const { content } = around(state);
  attach(state, content, content.maps.get(state.map.id));
}

/** Reads the map again after a door has opened. Smoke and light then go through it. */
function redraw(state) {
  const { content } = around(state);
  attach(state, content, content.maps.get(state.map.id));
  spreadClouds(state);
}

/** An item somebody uses: "Flame Tongue", or with one of its powers "Flame Tongue (Flames on)". */
function itemNamed(state, { id: who, power }, id) {
  const { catalog } = around(state);
  const item = who && memberOf(state, who) && inventoryOf(state, who).find((x) => x.id === id)?.item;
  if (id === 'planted-verse') return 'Planted Verse';
  const name = (catalog.magic_items[item ?? id] ?? catalog.gear[item ?? id])?.name ?? id;
  const used = power && itemPowers(state, who).find((x) => x.instance.id === id && x.power.id === power);
  return used?.toggle ? `${name} (${used.power.name} ${used.on ? 'off' : 'on'})` : name;
}

/** `who` acts: two characters can have the same feature with a different spell, such as Magic Initiate. */
function nameOf(state, kind, id, who) {
  const { catalog } = around(state);
  if (kind === 'spell') return catalog.spells[id]?.name ?? id;
  if (kind === 'condition') return catalog.conditions[id]?.name ?? id;
  if (kind === 'zone') return state.encounter.zones.find((zone) => zone.id === id)?.label ?? id;
  const own = state.characters[state.encounter.combatants.find((c) => c.id === who)?.character];
  for (const c of [...(own ? [own] : []), ...Object.values(state.characters)]) {
    const found = engine.computePlaySheet(c.build, c.state, catalog).actions.find(({ key }) => key === id);
    if (found) return found.name;
  }
  return id;
}

/** Numbers events and says whose turn they are part of. */
function stamp(state, events, before) {
  let turn = before?.turn ?? null;
  let round = before?.round ?? 0;
  return events.map(({ type, ...details }) => {
    if (type === 'turn') {
      turn = details.who;
      round = details.starts;
      delete details.starts;
    }
    state.events += 1;
    return { n: state.events, round, turn, type, ...details };
  });
}

// --- whose decision -----------------------------------------------------------------------------

const pendingOf = (state) => state.encounter.pending;

/** The id of the creature whose decision it is, or null when the fight is over. */
export function whoDecides(state) {
  if (state.over) return null;
  return pendingOf(state)?.combatant ?? question(state)?.who ?? engine.currentCombatant(state.encounter)?.id ?? null;
}

export const isDown = (state, c) => {
  if (c.character === null) return c.defeated || c.hp === 0;
  const { hp, dead } = state.characters[c.character].state;
  return dead || hp.current === 0;
};
/** A Troll at 0 Hit Points gets up again unless something stops it, so it can still be struck (P28). */
export const comesBack = (c) => c.character === null && c.hp === 0 && !c.defeated;
export const isDead = (state, c) => (c.character === null ? c.defeated : state.characters[c.character].state.dead);
// One whom Banishment has sent home for good is neither dead nor in the fight any more (page 112).
const isConscious = (state, c) => !isDown(state, c) && !(c.away && c.defeated) && !c.departed && !viewOf(state, c.id).conditions.includes('unconscious');

// --- what is allowed ----------------------------------------------------------------------------

// The settings an option may carry, by type. The engine takes more, such as an attack's own
// "mode", "cover" or "force", which would let a creature overrule the dice or the map.
const ALLOWED = {
  attack: ['target', 'attack', 'two_handed', 'riders', 'light_extra', 'cleave', 'granted', 'thrown', 'bonus', 'mastery', 'cunning', 'brutal', 'technique', 'force_damage', 'horde', 'radiant', 'element', 'damage_type', 'from_image'],
  unarmed: ['target', 'option', 'shove', 'granted'],
  cast: ['spell', 'door', 'via', 'targets', 'area', 'slot_level', 'pact', 'loan', 'wall', 'damage_type', 'condition', 'sculpt', 'metamagic', 'metamagic_more', 'overchannel', 'unbound', 'unaffected', 'summon', 'weapon', 'word', 'to', 'zone', 'ability', 'choice', 'creature_types', 'free', 'vitality', 'form', 'except', 'recovery', 'through', 'two_handed', 'item', 'power', 'spoken_by', 'charges', 'bonus_action', 'passage', 'element', 'push', 'wish', 'multiattack', 'replaces', 'in_attack', 'from_double'],
  again: ['spell', 'area', 'target', 'word', 'condition', 'form'],
  recover: [],
  end_zone: ['zone'],
  compulsion_save: [],
  take_shape: [],
  stride: ['tree', 'to'],
  shift: ['form'],
  wield: ['spell', 'targets', 'area', 'word'],
  study: ['zone', 'phantasm'],
  lift: ['spell', 'target', 'to'],
  batter: ['zone', 'section', 'attack'],
  pull_up: ['zone'],
  lamp: ['lamp', 'does', 'to'],
  feature: null,
  save_action: ['ability', 'targets', 'area', 'multiattack', 'replaces', 'path'],
  deed: ['regains', 'ability', 'to', 'target', 'multiattack', 'form', 'targets', 'trees', 'ally', 'attack', 'item'],
  undo: ['target', 'effect'],
  weak_spot: ['target'],
  sever: ['effect', 'attack'],
  let_go: ['effect'],
  move: ['path', 'drags'],
  land: [],
  open: ['door', 'free', 'bonus_action'],
  help: ['target', 'stabilize', 'bonus_action'],
  escape: ['effect', 'target', 'slip'],
  invoke: ['spell', 'use', 'target'],
  steed: ['does', 'target', 'to'],
  wake: ['target'],
  use_item: ['item', 'power', 'target', 'area', 'bonus_action', 'condition'],
  strike: ['zone', 'target', 'point', 'word', 'element'],
  move_mark: ['target', 'spell'],
  move_zone: ['zone', 'point'],
  dash: ['bonus_action', 'speed'],
  disengage: ['bonus_action'],
  dodge: ['bonus_action'],
  hide: ['bonus_action'],
  search: [],
  stand: [],
  lie: [],
  end_concentration: [],
  leave: [],
  ready: ['trigger', 'action'],
};
/** What someone may do whom a Suggestion has told to leave. */
const GOING = ['move', 'open', 'land', 'dash', 'disengage', 'dodge', 'stand', 'leave'];
const FEATURE_REFUSED = ['force', 'cover', 'mode'];

/** What a Beast Master's companion does on its own, and what it needs a command for (P53). */
const UNTOLD = ['move', 'land', 'dodge', 'stand', 'lie', 'leave', 'escape', 'undo'];
function beastRefusal(state, me, action) {
  if (!me.summon?.source.endsWith(':primal-companion') || UNTOLD.includes(action.type) && !action.bonus_action) return null;
  const ranger = memberOf(state, me.summon.by);
  // "If you have the Incapacitated condition, the beast acts on its own."
  if (!ranger || isDead(state, ranger) || !isConscious(state, ranger) || viewOf(state, ranger.id).conditions.includes('incapacitated')) return null;
  const told = state.encounter.marks.find(({ kind, on }) => kind === 'heeding' && on === me.id)?.word;
  if (told === 'any' || (told === 'strike' && action.type === 'attack')) return null;
  return `${me.name} waits for a command from ${ranger.name}.`;
}

/** What a witch's familiar does only on her command, below level 5. It moves, Dodges and so on by itself. */
function familiarRefusal(state, me, { type }) {
  if (!me.summon?.source.endsWith(':familiar-bond') || !['attack', 'cast', 'ready'].includes(type)) return null;
  const witch = memberOf(state, me.summon.by);
  if (!witch || waitingFamiliar(state, witch)?.id !== me.id || heeds(state, me)) return null;
  return `${me.name} waits for a command from ${witch.name}.`;
}

/** Our own rules on top of the engine's. Returns why not, or null. */
function refusal(state, action) {
  if (state.over) return 'The fight is over.';
  const pending = pendingOf(state);
  if (pending) {
    if (action.type !== 'decide') return `${memberOf(state, pending.combatant).name} has to choose first: ${pending.question}`;
    if (typeof action.use === 'boolean') return null;
    if (!pending.options) return 'The answer should be "use": true or false.';
    return pending.options.some(({ id }) => id === action.use) ? null : `"${action.use}" isn't one of the choices.`;
  }
  const asked = question(state);
  if (asked) {
    if (action.type !== 'react') return `${memberOf(state, asked.who).name} has to say first whether to react.`;
    const { type, with: used, ...how } = action;
    return answerRefusal(state, used, how);
  }
  if (action.type === 'react') return 'There is nothing to react to.';
  if (action.type === 'next_turn') return null;
  if (action.type === 'decide') return 'There is nothing to choose.';
  if (!Object.hasOwn(ALLOWED, action.type)) return `"${action.type}" isn't something a creature can do here.`;
  const turn = whoDecides(state);
  // The line of an Earworm: whose turn it is says it, and the carrier casts.
  const blurts = action.type === 'cast' && action.spoken_by === turn && memberOf(state, action.id)?.verse?.earworm;
  const who = blurts ? action.id : turn;
  if (action.id !== who) return `It's ${memberOf(state, who).name}'s turn.`;
  const allowed = ALLOWED[action.type];
  for (const key of Object.keys(action)) {
    if (key === 'type' || key === 'id') continue;
    if (allowed ? !allowed.includes(key) : FEATURE_REFUSED.includes(key)) return `An option can't set "${key}".`;
  }

  const me = memberOf(state, who);
  if (action.type === 'cast' && action.from_double) {
    const there = fromDouble(state, me);
    if (!there) return `${me.name} has no illusion to cast from.`;
    const { from_double: _, ...cast } = action;
    return refusal(there, cast);
  }
  if (isSentAway(state, who) && !GOING.includes(action.type)) return `${me.name} only wants to leave.`;
  const waits = beastRefusal(state, me, action) ?? familiarRefusal(state, me, action) ?? servantRefusal(state, me, action);
  if (waits) return waits;
  // Fast Hands is the engine's to check, for an item or a door.
  if (action.bonus_action && !['use_item', 'cast', 'open'].includes(action.type) && !quickActions(state, who).includes(action.type)) {
    return `${me.name} can't take the ${capital(action.type)} action as a Bonus Action.`;
  }
  if (action.type === 'move' && !(Array.isArray(action.path) && action.path.length)) return 'A move needs a "path" of squares.';
  if (action.type === 'help' && action.stabilize) {
    // D65: the SRD gives no distance for first aid (page 18).
    const feet = feetBetween(state, spaceOf(state, who), spaceOf(state, action.target));
    if (feet > state.settings['firstAid.feet']) return `${memberOf(state, action.target).name} is ${feet} feet away, too far for first aid.`;
  }
  const merged = shapeRefusal(state, action) ?? arrivalRefusal(state, action) ?? treeRefusal(state, action);
  if (merged) return merged;
  if (action.type === 'feature') {
    const why = featureRefusal(state, me, action);
    if (why) return why;
  }
  if (action.type === 'lie') return lyingRefusal(state, me);
  if (action.type === 'end_concentration') return bringsBack(state, me) ? null : `${me.name} is not keeping its last enemies away with a spell.`;
  if (action.type === 'open') return openRefusal(state, me, action);
  if (action.type === 'leave') return leavingRefusal(state, me);
  if (action.type === 'ready') return readyRefusal(state, who, action);
  const wrong = targetRefusal(state, who, action);
  if (wrong) return wrong;
  if (action.type === 'end_zone' && state.encounter.zones.find(({ id }) => id === action.zone)?.by !== who) return "Only its caster can end that.";
  if (['save_action', 'deed'].includes(action.type) || (action.type === 'cast' && action.via)) {
    const why = abilityRefusal(state, me, action);
    if (why) return why;
  }
  const { mechanics } = (action.type === 'cast' && around(state).catalog.spells[action.spell]) || {};
  const roots = action.type === 'cast' && rootsRefusal(state, me, action);
  if (roots) return roots;
  const { shape } = mechanics?.area ?? {};
  const { point } = action.area ?? {};
  if (shape === 'cube' && point && !(Number.isInteger(point.x) && Number.isInteger(point.y))) return 'A Cube is placed by a square, not by a point inside one.';
  if (action.to && ![action.to.x, action.to.y, action.to.altitude ?? 0].every((n) => Number.isInteger(n))) return 'A place to go to needs whole numbers: "x", "y" and, in the air, "altitude".';
  return ['attack', 'unarmed', 'batter', 'sever'].includes(action.type) ? multiattackRefusal(state, me, action) : null;
}

/** What a stat block's ability or Legendary Action of this name does without an attack, a save or a spell. */
const deedOf = (state, me, name) => ['actions', 'bonus_actions', 'legendary_actions'].flatMap((list) => blockOf(state, me)?.[list] ?? []).find((line) => line.name === name)?.deed?.do;

/** Why a creature can't aim this at whom it is aimed at, or with what it holds, or null. */
export function targetRefusal(state, who, action) {
  const me = memberOf(state, who);
  const attacks = ['attack', 'unarmed', 'batter'].includes(action.type);
  const { mechanics } = (['cast', 'lift', 'again'].includes(action.type) && around(state).catalog.spells[action.spell]) || {};
  const harms = attacks || ['save_action', 'strike', 'again'].includes(action.type) || mechanics?.damage?.length > 0 || Boolean(mechanics?.save || mechanics?.attack || mechanics?.mark || mechanics?.power_word || ['maze', 'compound_interest'].includes(mechanics?.unique));
  for (const id of [action.target, ...(action.targets ?? [])]) {
    if (id === undefined) continue;
    const target = memberOf(state, id);
    if (!target) return `There is no creature called "${id}".`;
    // Charmed (page 178): it can't attack the charmer, or aim damage or magical effects at it.
    if ((harms || (action.type === 'feature' && target.side !== me.side)) && isCharmedBy(state, who, id)) {
      return `${target.name} has charmed ${me.name}.`;
    }
    const prey = attacks ? preyOf(state, who) : null;
    if (prey) {
      if (!prey.includes(id)) return `${me.name} is berserk, and attacks the nearest creature it can see.`;
    } else if (target.side === me.side) {
      if (attacks) return `${target.name} is on ${me.name}'s side.`;
    } else if (isDown(state, target) && !(action.type === 'deed' && (isDead(state, target) || deedOf(state, me, action.ability) === 'stabilize')) && !comesBack(target) && !state.settings.attackDowned && !state.ruthless.includes(who)) {
      // D15: only ruthless enemies attack someone who is down. An area can still catch them. Create Specter wants a corpse, and Mercy someone who is dying.
      return `${target.name} is at 0 Hit Points, and this fight's settings leave the fallen alone.`;
    }
  }
  if (action.two_handed && carriesShield(state, who)) return `${me.name} has a Shield in one hand.`;
  if (action.type === 'cast' && action.weapon && mechanics?.weapon_attack && !holdsWeapon(state, who, strikeOf(action))) {
    return `${me.name} can't use the ${action.weapon} now. It has to be in hand.`;
  }
  if (attacks && !holdsWeapon(state, who, action)) {
    if (action.type === 'unarmed') return `${me.name} has no hand free to grapple with.`;
    if (state.dropped?.includes(who) || me.monster !== null) return `${me.name} dropped its weapons, and can't pick up the ${plain(action.attack)} yet.`;
    return `${me.name} can't use the ${action.attack} now. It has to be in hand, with both hands for a Two-Handed weapon, and one with the Loading property fires once an action.`;
  }
  return null;
}

/** True Strike's attack is made with a weapon in hand, and isn't part of the Attack action. */
const strikeOf = ({ id, weapon, two_handed: twoHanded }) => ({ type: 'attack', id, attack: weapon, granted: true, ...(twoHanded ? { two_handed: true } : {}) });

const capital = (word) => word[0].toUpperCase() + word.slice(1);

/** Dropping Prone is free, but not at Speed 0 (page 14). */
function lyingRefusal(state, me) {
  if (viewOf(state, me.id).conditions.includes('prone')) return `${me.name} is already Prone.`;
  const { budgets } = engine.moverOf(state.encounter, context(state), me, { extra: 0 });
  return Object.values(budgets).some((feet) => feet > 0) ? null : `${me.name}'s Speed is 0.`;
}

/**
 * "You can end Concentration at any time (no action required)" (page 179). It is only an option when
 * every enemy that is left is away by a spell that this side concentrates on, as with Banishment,
 * this one's among them, and comes back when it ends. So is one that is shut in, as in the box of a
 * Forcecage or a Resilient Sphere, because nothing gets through to it. One from another plane stays away once the
 * minute is over, so then it is better to wait. When two casters each hold one, the first to act
 * lets go, and the other holds on.
 */
function bringsBack(state, me) {
  const spellOf = (c) => (c.monster === null ? state.characters[c.character].state.concentration : c.concentration);
  if (!spellOf(me)) return false;
  const left = state.encounter.combatants.filter((c) => c.side !== me.side && !c.defeated && !c.departed && !isDead(state, c) && !(isDown(state, c) && !comesBack(c)));
  const { catalog } = around(state);
  // The boxes of force with none of its own side inside, and who is in each.
  const boxes = state.encounter.zones.filter((z) => z.unique === 'forcecage' && z.choice === 'box' && !z.breached).map((z) => {
    const squares = new Set((engine.zoneSquares(state.encounter, z.id, context(state)) ?? []).map(({ x, y }) => `${x},${y}`));
    const inside = state.encounter.combatants.filter(({ position }) => position && squares.has(`${position.x},${position.y}`));
    return { by: z.by, label: z.label, holds: new Set(inside.some(({ side }) => side === me.side) ? [] : inside.map(({ id }) => id)) };
  });
  // Who keeps it away, and with which spell.
  const keeper = ({ id, away }) => {
    if (away?.by) return away;
    const shut = state.encounter.marks.find(({ on, modifier }) => on === id && modifier?.enclosed) ?? boxes.find(({ holds: inside }) => inside.has(id));
    return shut ? { by: shut.by, spell: shut.label } : null;
  };
  const holds = (c) => {
    const kept = keeper(c);
    const by = kept && memberOf(state, kept.by);
    return by?.side === me.side && spellOf(by) === kept.spell;
  };
  const stays = (c) => (Object.values(catalog.spells).find(({ name }) => name === keeper(c).spell)?.mechanics?.banishes?.forever_types ?? [])
    .some((type) => type.toLowerCase() === engine.creatureTypeOf(context(state), c).toLowerCase());
  return left.some((c) => keeper(c)?.by === me.id) && left.every((c) => holds(c) && !stays(c));
}

/**
 * D17: a fight also ends when a side has fled the map. Leaving takes the 5 feet of a step over the
 * map's edge, from a square beside it where no wall stands. Ours: the SRD has no rule for it.
 */
function leavingRefusal(state, me) {
  const { width, height, moveWalls } = around(state).map;
  const { size, budgets, spent } = engine.moverOf(state.encounter, context(state), me);
  const { x, y } = me.position;
  const out = [];
  for (let i = 0; i < size; i++) out.push([x, y + i, -1, 0], [x + size - 1, y + i, 1, 0], [x + i, y, 0, -1], [x + i, y + size - 1, 0, 1]);
  const isOut = ([ax, ay, dx, dy]) => ax + dx < 0 || ay + dy < 0 || ax + dx >= width || ay + dy >= height;
  const isOpen = ([ax, ay, dx, dy]) => !moveWalls.some((w) =>
    segmentsMeet({ x: ax + 0.5, y: ay + 0.5 }, { x: ax + 0.5 + dx, y: ay + 0.5 + dy }, w.from, w.to));
  const edge = out.filter(isOut);
  if (!edge.length) return `${me.name} isn't at the edge of the map.`;
  if (!edge.some(isOpen)) return `A wall stands between ${me.name} and the way out.`;
  const crawls = viewOf(state, me.id).conditions.includes('prone');
  return Math.max(...Object.values(budgets)) - spent >= (crawls ? 10 : 5) ? null : `${me.name} doesn't have enough movement left.`;
}

/** Multiattack: the attacks after the first must be ones its own text allows. */
function multiattackRefusal(state, me, action) {
  if (!me.attacks_left) return null;
  const next = action.type !== 'unarmed' ? plain(action.attack) : null;
  if (goesWith(state, me, state.attacks, next)) return null;
  return `${me.name}'s Multiattack doesn't allow ${next ?? 'that'} after ${state.attacks.map((x) => x?.replace('*', '') ?? 'an Unarmed Strike').join(' and ')}.`;
}

/** Whether a creature's Multiattack lets this attack follow those it has made. Null is an Unarmed Strike. */
export function goesWith(state, me, made, next) {
  const allowed = multiattackOf(state, me);
  const all = [...made, next];
  return !allowed || (all.every((name) => name !== null) && fitsMultiattack(allowed, all));
}

/** "Bite (Wolf or Hybrid Form Only)" is called "Bite" in a Multiattack. */
export const plain = (name) => name.replace(/ \(.*\)$/, '');

export function multiattackOf(state, me) {
  const def = blockOf(state, me);
  if (!def) return null;
  const { catalog: { spells, monsters } } = around(state);
  const text = def.actions.find(({ name }) => name.startsWith('Multiattack'))?.text;
  if (!text) return null;
  const attacks = ({ actions }) => actions.filter(({ attack }) => attack).map(({ name }) => plain(name));
  // In another form it reads the same sentence, and has only some of the attacks (P32).
  const whole = me.form && !me.shape ? monsters[me.monster] ?? def : def;
  let ways = readMultiattack(text, attacks(whole), state.settings['multiattack.either'], def.multiattack, namedAbilities(def, spells));
  // Battle Surge (P38): "two more Longsword attacks with its Multiattack this turn".
  const surge = me.hastened && def.bonus_actions.map((line) => / more ([A-Z][\w' -]*?) attacks with its Multiattack/.exec(line.text)?.[1]).find(Boolean);
  if (ways && surge) ways = ways.map((way) => [...way, ...Array.from({ length: me.hastened }, () => [surge])]);
  const has = attacks(def);
  if (!ways || has.length === attacks(whole).length) return ways;
  return ways.map((way) => way.map((slot) => slot.filter((name) => name.startsWith('*') || has.includes(name)))).filter((way) => way.every((slot) => slot.length));
}

/** Why the option can't be taken now: an empty list when it can. */
export function whyNot(state, option) {
  const action = actionOf(option);
  const ours = refusal(state, action);
  if (ours) return [ours];
  if (['decide', 'react', 'next_turn', 'lie', 'end_concentration', 'leave', 'open'].includes(action.type)) return [];
  return engineCheck(state, action);
}

export function engineCheck(state, asked) {
  return checked(state, inEngine(state, asked));
}

/** The engine takes a trigger as words. */
const inEngine = (state, action) => (action.type === 'ready' ? { ...action, trigger: describeTrigger(state, action.trigger) } : action);

function checked(state, action) {
  const asked = context(state);
  // The trial answers every choice itself. If it stopped at one, such as a Reaction before a roll,
  // it would miss what is only refused afterwards, such as a spell with no slot left.
  const settings = { ...asked.settings, decisions: 'auto' };
  const { ok, reasons } = engine.checkAction(state.encounter, action, { ...asked, settings });
  return ok ? [] : [...reasons];
}

const actionOf = (option) => {
  const action = option?.action;
  if (action === null || typeof action !== 'object') throw new TypeError('An option needs an "action".');
  return action;
};

// --- options ------------------------------------------------------------------------------------

/**
 * Everything the creature whose decision it is can do now. Every option can be taken as it
 * stands. One with `choose` can also be changed first, by editing its `action`: other `targets`
 * (up to `count`), another `slot_level`, or another place for its `area`. An attack can have a
 * Cunning Strike, a Brutal Strike, an Open Hand Technique or another mastery property: `choose`
 * lists what there is, and how many of the first two go on one attack.
 * @returns {{ id: string, who: string, kind: string, cost: string, label: string, target?: string,
 *   to?: string, feet?: number, altitude?: number, provokes?: string[], crosses?: string[],
 *   choose?: object, action: object }[]} a move that isn't safe says whose reach it leaves
 *   (`provokes`) and which areas it goes through (`crosses`)
 * @param {object} [how] to get a list sooner, for the tactics
 * @param {boolean} [how.tried] false leaves out trying each option on the engine, which takes most
 *   of the time. Some can then be refused after all, so ask whyNot about the one that is chosen
 * @param {boolean} [how.moves] false leaves out where it can move to
 */
export function legalOptions(state, { tried = true, moves = true } = {}) {
  const who = whoDecides(state);
  if (who === null) return [];
  const pending = pendingOf(state);
  if (pending) {
    const { question: asks, options: ways, about } = pending;
    const option = (id, label, use) => ({ id, who, kind: 'choice', cost: 'none', label, ...(about ? { about } : {}), action: { type: 'decide', use } });
    // Someone who blinked away, or whom a dragon banished, comes back somewhere: "no" is the nearest
    // place, which is the first. The dragon chooses for whom it banished (page 292).
    if (['returns', 'puts_back'].includes(pending.kind)) {
      const whom = pending.kind === 'puts_back' ? memberOf(state, about?.target)?.name : null;
      const places = ways.map(({ id }, i) => {
        const [x, y] = id.split(',').map(Number);
        const label = `${whom ? `Bring ${whom} back` : 'Come back'} at ${squareName({ x, y })}`;
        return { ...(i ? option(`use:${id}`, label, id) : option('decline', label, false)), to: squareName({ x, y }) };
      });
      return [...places.slice(1), places[0]];
    }
    return [
      ...(ways ? ways.map((way) => {
        // Evade (Spellwise) and the moves of an Inked Debt: the square to go to.
        const [, x, y] = /^(?:out|to|go):(\d+),(\d+)$/.exec(way.id) ?? [];
        const to = x && squareName({ x: Number(x), y: Number(y) });
        // The Stillhand's signals: a square to go to, a weapon, a cantrip or the Hide action.
        const goes = goesTo(way.id);
        if (goes) return { ...option(`use:${way.id}`, `Yes, move to ${goes}: ${asks}`, way.id), to: goes };
        return { ...option(`use:${way.id}`, `Yes, with ${to ? way.label.replace(/\d+,\d+$/, to) : way.label}: ${asks}`, way.id), ...(to ? { to } : {}) };
      }) : [option('use', `Yes: ${asks}`, true)]),
      option('decline', `No: ${asks}`, false),
    ];
  }

  const asked = question(state);
  if (asked) {
    const about = { who, kind: 'reaction', moment: asked.moment };
    return [
      ...asked.choices.map(({ reaction, choice, ...option }) => ({ cost: 'reaction', ...about, ...option, action: { type: 'react', with: option.id } })),
      { id: 'decline', ...about, cost: 'none', label: "Don't react", action: { type: 'react', with: null } },
    ];
  }

  const me = memberOf(state, who);
  const options = [];
  const times = new Map();
  const add = ({ named, ...option }) => {
    // Conjure Minor Elementals: the type of its extra damage (page 118).
    const elements = elementsFor(state, me, option.action, option.target);
    if (elements) {
      option.action = { ...option.action, element: typeAgainst(state, me, elements, option.target) };
      option.choose = { ...option.choose, element: elements };
    }
    if (tried ? whyNot(state, option).length : refusal(state, option.action)) return false;
    // Two places for one wall, or a Teleport with and without friends: `spell:teleport:2`.
    const id = option.id ?? optionId({ named, ...option });
    times.set(id, (times.get(id) ?? 0) + 1);
    const withers = option.does && witheringCost(state, me, option.action.free);
    if (withers) option.does = { ...option.does, ...withers };
    options.push({ ...option, id: times.get(id) > 1 ? `${id}:${times.get(id)}` : id, who });
    return true;
  };
  // On the demiplane that Banishment sends it to, there is nothing to do but wait (page 112).
  if (isConscious(state, me) && me.position) {
    const listed = listedFor(state, who);
    const { economy } = listed;
    // Haste's own action is for a few things only (page 139).
    const { extra_action: extra } = economy;
    const canPay = {
      action: economy.action,
      bonus_action: economy.bonus_action,
      attack: economy.action || economy.attacks_left > 0 || extra.includes('attack'),
      utilize: economy.action || extra.includes('utilize'),
      free: true,
      movement: true,
    };
    const payable = (entries) => entries.filter(({ cost, action }) => canPay[cost] || (cost === 'action' && extra.includes(action.type)));
    const name = (id) => memberOf(state, id).name;
    const canAimAt = (id) => {
      const x = memberOf(state, id);
      // Someone hidden can't be picked from a list: that would give their place away.
      return x.side === me.side || !isHiddenFrom(state, who, id);
    };
    const enemies = (ids) => ids.filter((id) => memberOf(state, id).side !== me.side && canAimAt(id));
    const prey = preyOf(state, who);

    const twoHanded = new Set(viewOf(state, who).attacks.filter((line) => line.two_handed_damage_parts).map((line) => line.name));
    for (const { action, cost, targets } of payable(listed.attacks)) {
      const how = `${action.attack}${action.thrown ? ' (thrown)' : ''}${action.bonus ? ' (Bonus Action)' : ''}`;
      for (const target of prey ? (targets?.ids ?? []).filter((id) => prey.includes(id)) : enemies(targets?.ids ?? [])) {
        const { choose, usual } = attackChoices(state, me, action);
        const stooped = action.granted && me.granted_attacks?.run ? { stooped: true } : {};
        add({ kind: 'attack', cost, label: `${how} at ${name(target)}`, target, ...choose, ...stooped, action: { ...action, ...usual, target } });
        // A Versatile weapon does more damage in two hands, which leaves none for a Shield (page 90).
        if (twoHanded.has(action.attack) && !action.thrown && !action.light_extra) {
          add({ kind: 'attack', cost, label: `${how} (two hands) at ${name(target)}`, target, ...choose, action: { ...action, ...usual, target, two_handed: true } });
        }
      }
    }
    for (const entry of payable(listed.standard)) {
      const { action, cost, targets } = entry;
      if (!Object.hasOwn(ALLOWED, action.type) || action.type === 'move') continue;
      // Perception finds whoever's hiding it equals or beats (pages 183 and 187). There is nothing else to find.
      if (action.type === 'search' && !state.encounter.combatants.some((x) => x.side !== me.side && !isDead(state, x) && isHiddenFrom(state, who, x.id))) continue;
      if (action.type === 'unarmed' || action.type === 'help') {
        const does = { grapple: 'Grapple', prone: 'Knock down', push: 'Push' }[action.shove ?? action.option] ?? 'Help against';
        for (const target of enemies(targets.ids)) {
          add({ kind: action.type === 'help' ? 'action' : 'attack', cost, label: `${does} ${name(target)}`, target, action: { ...action, target } });
        }
      } else {
        const kind = action.type === 'stand' ? 'move' : 'action';
        add({ kind, cost, label: entry.label, action });
      }
    }
    if (canPay.action || extra.includes('dash')) addDashes({}, 'action', '');
    // Fleet Step: Step of the Wind right after another Bonus Action (page 52).
    const quick = quickActions(state, who).filter((type) => canPay.bonus_action || (me.fleet && type === 'dash'));
    if (quick.length) {
      for (const type of quick) {
        const label = `${capital(type)} as a Bonus Action`;
        if (type === 'help') {
          for (const { action, targets } of listed.standard.filter((x) => x.action.type === 'help')) {
            for (const target of enemies(targets.ids)) {
              add({ kind: 'action', cost: 'bonus_action', label: `Help against ${name(target)} as a Bonus Action`, target, action: { ...action, target, bonus_action: true } });
            }
          }
          continue;
        }
        // Stoop (P38): an attack comes with it, after a run.
        const stoops = blockOf(state, me)?.bonus_actions.find((line) => line.stoops)?.stoops;
        add({ kind: 'action', cost: 'bonus_action', label, ...(stoops && canPay.bonus_action ? { stoops } : {}), action: { type, id: who, bonus_action: true } });
        if (type === 'dash') addDashes({ bonus_action: true }, 'bonus_action', ' as a Bonus Action');
      }
    }
    if (!viewOf(state, who).conditions.includes('prone')) {
      add({ kind: 'move', cost: 'none', label: 'Drop Prone', action: { type: 'lie', id: who } });
    }
    if (bringsBack(state, me)) add({ kind: 'action', cost: 'none', label: 'End Concentration', action: { type: 'end_concentration', id: who } });
    const steps = me.fleet && !canPay.bonus_action ? listed.features.filter(({ action }) => action.feature.endsWith(':step-of-the-wind')) : [];
    for (const entry of [...payable(listed.features), ...steps]) addFeature(state, me, entry, { add, canAimAt });
    addMore(state, me, { add, canPay });
    addEarworms(state, me, { add });
    addDoors(state, me, { add, canPay });
    addLifts(state, me, { add, canPay });
    addBatters(state, me, { add, canPay });
    addPlanted(state, me, { add, canPay });
    addLamps(state, me, { add, canPay });
    addImages(state, me, { add, canPay });
    addHoly(state, me, { add, canPay });
    addShapes(state, me, { add, canPay });
    addNature(state, me, { add, canPay });
    addMonster(state, me, { add, canPay });
    const spells = payable([...listed.spells, ...recoverable(state, me, listed.free)]);
    addArcane(state, me, payable(listed.spells), { add, canPay });
    addHigher(state, me, { add, canPay });
    addHighest(state, me, { add, canPay });
    for (const entry of spells) addAimed(entry, 'spell');
    for (const entry of payable(listed.save_actions)) addAimed(entry, 'ability');
    for (const entry of payable(listedPowers(state, who, listed))) {
      if (entry.action.type === 'cast') addAimed(entry, 'item');
      else {
        const does = effectOf(state, entry.action);
        add({ kind: 'item', named: entry.named, cost: entry.cost, label: entry.label, ...(does ? { does } : {}), action: entry.action });
      }
    }

    /** A Dash with a Climb, Fly, Swim or Burrow Speed, when that is more than its Speed (page 179). */
    function addDashes(how, cost, label) {
      const { budgets } = engine.moverOf(state.encounter, context(state), me, { extra: 0 });
      for (const speed of ['climb', 'fly', 'swim', 'burrow']) {
        if (budgets[speed] <= budgets.walk) continue;
        add({ kind: 'action', cost, label: `Dash with its ${capital(speed)} Speed${label}`, action: { type: 'dash', id: who, speed, ...how } });
      }
    }

    /** A spell, a monster's ability or an item's power: one option for each first target, or one for an area. */
    function addAimed({ action, named, cost, label, targets, slot_levels: levels = [], charges = [] }, kind) {
      const { mechanics } = (kind !== 'ability' && around(state).catalog.spells[action.spell]) || {};
      const harms = kind === 'ability' || mechanics?.attack || mechanics?.save || mechanics?.projectiles || mechanics?.mark || mechanics?.power_word || ['maze', 'compound_interest'].includes(mechanics?.unique);
      const more = { ...(kind === 'spell' && action.pact && !action.loan && lendsFor(state, me, action.spell) ? { loan: [false, true] } : {}), ...(levels.length > 1 ? { slot_level: levels } : {}), ...(charges.length > 1 ? { charges } : {}), ...(kind === 'spell' ? { ...changesTo(state, me, action), ...(turnsPsychic(state, me, around(state).catalog.spells[action.spell]) ? { damage_type: ['psychic'] } : {}), ...vitalityFrom(state, me, action) } : {}) };
      const offer = (target, change, choose, way, does) =>
        add({
          kind,
          named,
          cost,
          label: `${label}${way ? ` (${way})` : ''}${target === undefined ? '' : kind === 'item' && memberOf(state, target).side === me.side ? target === who ? '' : ` for ${name(target)}` : ` at ${name(target)}`}`,
          ...(does ? { does: kind === 'item' ? itemCost(state, me, { ...action, ...change }, does) : does } : {}),
          ...(mechanics?.no_combat_effect ? { noEffect: true } : {}),
          ...(mechanics?.dashes ? { dashes: true } : {}),
          ...(target === undefined ? {} : { target }),
          ...(Object.keys(choose).length ? { choose } : {}),
          action: { ...action, ...change },
        });
      const special = (target, change, { way, choose = {}, does } = {}) => offer(target, change, { ...more, ...choose }, way, does);
      if (kind !== 'ability' && (offerSpell(state, me, { action, targets }, special) || (kind === 'spell' && (offerHoly(state, me, { action, targets }, special) || offerNature(state, me, { action, targets }, special))))) return;
      if (mechanics?.no_combat_effect) offer(undefined, { targets: [] }, {}, 'no combat effect');
      else if (mechanics?.makes_slot) {
        // Rod of Absorption (page 241): any level of its slots that has one spent, for as many charges.
        const { spell_slots: slots } = me.character === null ? { spell_slots: [] } : engine.computePlaySheet(state.characters[me.character].build, state.characters[me.character].state, around(state).catalog).play;
        for (const { level } of slots.filter((slot) => slot.spent > 0 && charges.includes(slot.level))) {
          const change = { targets: [me.id], charges: level };
          offer(undefined, change, {}, `level ${level}`, effectOf(state, { ...action, ...change }));
        }
      } else if (kind === 'item' && mechanics?.summon) offer(undefined, { targets: [] }, more);
      else if (mechanics?.force) {
        // Shown with its force beside each enemy it can attack at once.
        for (const target of enemies(state.encounter.combatants.filter((x) => x.position && !isDead(state, x)).map(({ id }) => id))) {
          const { reach } = mechanics.force;
          (reach ? vinePoints : forcePoints)(state, target, me.position, reach).some((point) => offer(target, { targets: [target], area: { point } }, { ...more, area: targets.area }, undefined, effectOf(state, action)));
        }
      } else if (targets?.kind === 'area') {
        // The caster picks who sleeps, and spares its own side.
        const picked = mechanics?.zone?.designate ? usualPicks(state, me, mechanics) : null;
        // Hunger of Hadar: which of its two kinds of damage a higher slot adds to.
        const { starts } = mechanics?.zone ?? {};
        const types = picked?.damage_type ? { damage_type: mechanics.damage_types }
          : starts?.upcast && levels.length > 1 ? { damage_type: [starts.type, ...mechanics.damage.map(({ type }) => type), ...(more.damage_type ?? [])] } : {};
        const spared = picked ?? (mechanics?.save?.spares === 'chosen' ? { unaffected: state.encounter.combatants.filter(({ side }) => side === me.side).map(({ id }) => id) } : {});
        // Shown aimed at the first enemy it can reach.
        const aims = state.encounter.combatants.filter((x) => x.side !== me.side && x.position && !isDead(state, x) && !isHiddenFrom(state, who, x.id));
        // A Cube is placed by its corner square, a Sphere by the point in its middle.
        const shape = targets.area?.shape;
        const cube = shape === 'cube';
        const pointed = ['sphere', 'cylinder', 'cube'].includes(shape);
        const aimed = ['cone', 'line'].includes(shape);
        const middle = cube ? [] : [{ x: 0.5, y: 0.5 }];
        // One that starts from the caster (Thunderwave) goes beside it, over the one it is aimed at.
        const beside = cube && around(state).catalog.spells[action.spell]?.range === 'Self' ? (at) => cubesBeside(state, me, targets.area.size / 5, at) : () => [];
        aims.some(({ position: { x, y } }) => {
          const spots = pointed
            ? [...middle.map((by) => ({ point: { x: x + by.x, y: y + by.y } })), ...beside({ x, y }), { point: { x, y } }]
            : aimed
              ? [{ toward: { x, y } }]
              : [{}];
          return spots.some((area) =>
            offer(undefined, { targets: [], area, ...spared }, { ...more, ...types, area: targets.area }),
          );
        });
      } else if (targets?.kind === 'creature') {
        const helps = isHelpful(mechanics);
        // Suggestion and Weird Words need whoever they are for to hear them.
        const told = action.type === 'cast' && (mechanics?.heard || action.free);
        const ids = targets.ids.filter((id) => (harms ? enemies([id]).length : canAimAt(id) && (!helps || memberOf(state, id).side === me.side))
          && !(told && viewOf(state, id).conditions.includes('deafened')) && !(mechanics?.heard && isSpeechless(state, id)));
        const several = targets.count === 1 || ids.length < 2 ? {} : { targets: ids, count: targets.count };
        // Steel Wind Strike: where to appear afterwards, beside one of its targets.
        if (mechanics?.arrives) several.to = landingsBeside(state, me, ids, mechanics.arrives, targets.range ?? 30);
        for (const target of ids) {
          for (const way of castWays(state, mechanics, target)) offer(target, { targets: [target], ...way.change }, { ...more, ...several, ...way.choose }, way.name);
        }
        const far = kind === 'spell' && farther(state, me, action);
        if (far) {
          // Distant Spell (page 67), for whoever the spell doesn't reach as it is.
          const beyond = state.encounter.combatants.filter((x) => x.position && !isDead(state, x) && !targets.ids.includes(x.id)
            && (harms || !helps ? x.side !== me.side && canAimAt(x.id) : x.side === me.side) && feetBetween(state, spaceOf(state, who), spaceOf(state, x.id)) <= far);
          for (const { id: target } of beyond) {
            for (const way of castWays(state, mechanics, target)) offer(target, { targets: [target], ...way.change, metamagic: { option: 'distant' } }, { ...more, ...way.choose }, ['Distant Spell', way.name].filter(Boolean).join(', '));
          }
        }
      } else offer(undefined, {}, more);
    }

    // From where its illusion stands (Invoke Duplicity).
    const there = fromDouble(state, me);
    if (there) {
      const more = onlyFromDouble(state, me, options, legalOptions(there, { tried, moves: false }));
      options.push(...more.filter((option) => !tried || !whyNot(state, option).length));
    }

    if (economy.action && !me.readied) addReadied(state, me, listed, add);

    if (moves) options.push(...moveOptions(state, me), ...specialMoves(state, me));
    add({ kind: 'move', cost: 'movement', label: 'Leave the map', action: { type: 'leave', id: who } });
  }
  // In a Maze, or with its soul in a Magic Jar.
  else if (isConscious(state, me)) addFromAfar(state, me, { add, canPay: { action: !me.used.action } });
  options.push({ id: 'end-turn', who, kind: 'end-turn', cost: 'none', label: 'End the turn', action: { type: 'next_turn' } });
  return options;
}

/** Whether a creature has no language at all, so that nobody can suggest anything to it. */
const isSpeechless = (state, id) => /^(none)?$/i.test(blockOf(state, memberOf(state, id))?.languages.trim() ?? 'any');

/** Their other details, such as the spell a mark came from, would read like another option. */
const NAMED_BY_TYPE = ['move_mark', 'move_zone', 'strike', 'wake', 'escape', 'undo', 'let_go'];

/** What the engine lists for a creature. Kept, because the tactics ask twice about each state. */
const lists = new WeakMap();
function listedFor(state, who) {
  const known = lists.get(state.encounter);
  if (known?.who === who && known.characters === state.characters) return known.listed;
  const listed = engine.combatantOptions(state.encounter, who, context(state), { check: false });
  // Nick's extra attack is part of an Attack action already taken (page 90), so it takes nothing
  // more, also when that action has no attacks left.
  listed.attacks = listed.attacks.map((entry) => (entry.action.light_extra && entry.cost === 'attack' ? { ...entry, cost: 'free' } : entry));
  // Those it may cast on a later turn as well, to see how near a hurt friend it has to be by then.
  listed.known = listed.spells;
  // What Natural Recovery casts needs no slot, so it can come from all of them (page 46).
  listed.free = [...listed.spells, ...quickened(state, memberOf(state, who), listed.spells)];
  // A spell without a slot left for it can't be cast, and only one a turn may take a slot (page 186).
  const { slot: slotted } = memberOf(state, who).cast_this_turn;
  listed.spells = listed.spells.filter(({ action, slot_levels: levels, uses, pact_slot: pact }) =>
    !action.slot_level || uses || ((levels?.length || pact || action.loan) && !slotted));
  listed.spells.push(...quickened(state, memberOf(state, who), listed.spells), ...inAttacks(state, memberOf(state, who), listed.spells), ...swiftly(state, memberOf(state, who), listed.spells));
  // Moving through others is an option of its own for each way (monster-options.js).
  const sweeps = new Set(viewOf(state, who).save_actions.filter((line) => line.sweeps).map(({ name }) => name));
  listed.save_actions = listed.save_actions.filter(({ action }) => !sweeps.has(action.ability))
    .map((entry) => withMultiattack(state, memberOf(state, who), entry));
  listed.spells = listed.spells.map((entry) => (entry.action.via ? withMultiattack(state, memberOf(state, who), entry) : entry));
  lists.set(state.encounter, { who, characters: state.characters, listed });
  return listed;
}

/** Whether the Ledger-Keeper lends it the slot for this spell now (A Spell). */
const lendsFor = (state, me, spell) => {
  if (me.character === null) return false;
  const { build, state: now } = state.characters[me.character];
  const { catalog } = around(state);
  return engine.lendsSpell(state.encounter, me, engine.computePlaySheet(build, now, catalog), now.debt, catalog.spells[spell]) !== null;
};

const optionId = ({ kind, named, target, action }) =>
  [kind, action.type === 'wield' && 'wield', named ?? (NAMED_BY_TYPE.includes(action.type) ? action.type : action.attack ?? action.spell ?? action.feature ?? action.ability ?? action.item ?? action.shove ?? action.option ?? action.type),
    ...['thrown', 'two_handed', 'light_extra', 'cleave', 'horde', 'granted', 'bonus', 'recovery', 'in_attack'].filter((key) => action[key]),
    action.wall && (action.wall.center ? `around-${squareName(action.wall.center)}` : ['straight', action.wall.side].filter(Boolean).join('-')), action.word, action.unbound && 'unbound', action.weapon, action.summon?.forms[0], action.condition, action.type === 'cast' && action.choice, action.type === 'cast' && action.ability, action.type === 'cast' && action.metamagic?.option, action.unaffected && action.area ? undefined : action.damage_type, action.type === 'deed' && action.form, action.targets && action.type === 'deed' && 'together', action.use, action.does, action.cures?.join('+'), action.slip && 'slip', action.free && 'free', action.wish && 'wish', action.zone, action.verse, action.effect, action.via, action.level, action.speed, action.bonus_action && 'bonus', target].filter((part) => part !== undefined && part !== false).join(':');

// --- taking an option ---------------------------------------------------------------------------

/** What lets somebody make a move of its own in free-moves.js, for the log. */
const FREE_MOVES = {
  pounce: 'Instinctive Pounce', shift: 'Tactical Shift', withdraw: 'Withdraw', forceful: 'Forceful Blow', avenger: 'Relentless Avenger',
  inspired: 'Inspiring Movement', mantle: 'Mantle of Inspiration', maneuver: 'Maneuvering Attack',
};
/** An answer that is only the engine's own word for it, such as "exploit", and no creature. */
const isWord = (state, use) => typeof use === 'string' && !['yes', 'ground', 'snow'].includes(use) && /^(?:[a-z][a-z_-]*|roots:.+)$/.test(use) && !memberOf(state, use);

/**
 * Takes an option from legalOptions, or one changed as its `choose` allows. The dice come from
 * the state, so the same option on the same state always gives the same result.
 * @returns {{ state: object, events: object[] }}
 */
export function applyOption(state, option) {
  const action = structuredClone(actionOf(option));
  const ours = refusal(state, action);
  if (ours) throw new RefusedOption([ours]);

  const before = { round: state.encounter.round, turn: engine.currentCombatant(state.encounter)?.id ?? null };
  const work = workOn(state);
  if (option.thinking) work.events.push({ type: 'decision', who: whoDecides(state), ...structuredClone(option.thinking) });
  if (action.type === 'react') {
    const { who, moment, choices } = question(state);
    const { label, line } = choices.find(({ id }) => id === action.with) ?? {};
    const feature = moment.kind === 'free_move' ? FREE_MOVES[moment.why] : undefined;
    work.events.push({ type: 'reaction', who, moment: moment.kind, used: action.with, ...(label ? { label } : {}), ...(line ? { line } : {}), ...(feature ? { feature } : {}) });
    const { type, with: used, ...how } = action;
    answer(work, used, how);
  } else if (action.type === 'decide') {
    const { combatant: who, kind, options: ways } = pendingOf(state);
    // A power of an item goes by its name: "Striking (2 charges)".
    // So does what an ally does on a sign of the Stillhand.
    const goes = goesTo(action.use);
    const signed = /^(attack:.+|cast:.+|hide)$/.test(action.use);
    const used = goes ? `a move to ${goes}` : kind === 'item_hit' || signed || isWord(state, action.use) ? ways?.find(({ id }) => id === action.use)?.label : undefined;
    work.events.push({ type: 'answer', who, kind, use: action.use, ...(used ? { with: used } : {}) });
    work.act(action);
  } else if (action.type === 'next_turn') endTurn(work);
  else if (action.type === 'leave') {
    work.events.push({ type: 'left', who: action.id, from: squareName(memberOf(state, action.id).position) });
    // Its turn ends first, so that whoever is next still gets a whole turn.
    doNext(work, { kind: 'gone', id: action.id });
    endTurn(work);
  }
  else if (action.type === 'ready') {
    work.act(inEngine(state, action));
    work.state.readied = { ...state.readied, [action.id]: action.trigger };
  } else if (action.type === 'move') startMove(work, action);
  else if (action.type === 'open') openDoor(work, action, redraw);
  else if (action.type === 'deed') startDeed(work, action);
  else if (action.type === 'lift') startLift(work, action);
  else if (action.type === 'lie') {
    work.events.push({ type: 'action', who: action.id, does: 'Drop Prone' });
    work.act({ type: 'effects', id: action.id, actions: [{ type: 'add_condition', condition: 'prone' }] });
  } else if (action.type === 'end_concentration') {
    work.events.push({ type: 'action', who: action.id, does: 'End Concentration' });
    work.act({ type: 'effects', id: action.id, actions: [{ type: 'set_concentration', spell: null }] });
  } else {
    // A creature that the spell brings gets its place once it is cast.
    if (action.summon && action.to) doNext(work, { kind: 'arrives', by: action.id, spell: action.spell ?? (isBoilOver(action.feature) ? BOIL_OVER : 'find-familiar'), to: action.to });
    work.act(action);
  }
  carryOn(work);
  // Teleport, Plane Shift and the like: gone from this fight, as if they had left the map.
  const whereFrom = (id) => {
    const { position } = memberOf(state, id) ?? {};
    return position ? squareName(position) : undefined;
  };
  const departed = work.state.encounter.combatants.filter((x) => x.departed && !work.state.fled.some(({ id }) => id === x.id));
  if (work.state.over) {
    // Nobody of theirs is left, so the fight ended there and then.
    for (const { id, side } of departed) {
      work.events.push({ type: 'left', who: id, from: whereFrom(id) });
      work.state.fled = [...work.state.fled, { id, side }];
    }
  } else if (departed.length) {
    const now = engine.currentCombatant(work.state.encounter)?.id;
    for (const { id } of departed) {
      work.events.push({ type: 'left', who: id, from: whereFrom(id) });
      doNext(work, { kind: 'gone', id });
    }
    if (departed.some(({ id }) => id === now)) endTurn(work);
    carryOn(work);
  }
  if (work.state.over) work.events.push(...closeBooks(work.state), { type: 'end', ...work.state.over });
  work.state.trail = trailOf(state, action);
  return { state: work.state, events: stamp(work.state, work.events, before) };
}

/**
 * Where a creature has been since it last did something other than move, for the tactics: nobody goes
 * straight back to where it just came from. Null once anyone has done anything else.
 */
function trailOf({ trail, encounter }, action) {
  const me = action.type === 'move' && encounter.combatants.find(({ id }) => id === action.id);
  if (!me?.position) return null;
  const been = trail?.who === me.id ? trail.been : [];
  return { who: me.id, been: [...been, { to: squareName(me.position), altitude: me.altitude ?? 0 }] };
}

/**
 * Something that a dungeon master decides outside the rules, such as a chandelier that falls: it
 * uses nobody's turn. Not while someone has a choice to make, which has to be answered first.
 * @param {object} state
 * @param {object[]} actions for the engine, such as `effects` or `place`
 * @param {string} why in a few words, for the log
 * @returns {{ state: object, events: object[] }}
 */
export function intervene(state, actions, why) {
  if (state.over) throw new RefusedOption(['The fight is over.']);
  if (pendingOf(state) || question(state)) throw new RefusedOption([`${memberOf(state, whoDecides(state)).name} has to choose first.`]);
  const before = { round: state.encounter.round, turn: engine.currentCombatant(state.encounter)?.id ?? null };
  const work = workOn(state);
  work.events.push({ type: 'ruling', why });
  for (const action of actions) if (!work.state.over) work.act(action);
  carryOn(work);
  if (work.state.over) work.events.push(...closeBooks(work.state), { type: 'end', ...work.state.over });
  work.state.trail = null;
  return { state: work.state, events: stamp(work.state, work.events, before) };
}

/**
 * What an option is changing: a copy of the state, and the events so far. act() runs one action
 * on the engine, and throws RefusedOption when it can't be done.
 */
function workOn(from) {
  const state = follow({ ...from, opening: [], encounter: { ...from.encounter } }, from);
  const events = [];
  const act = (action) => {
    let done;
    try {
      done = run(state, action);
    } catch (error) {
      if (error instanceof engine.EncounterError) throw new RefusedOption([...error.messages]);
      throw error;
    }
    const { encounter } = done.result;
    if (encounter.round > state.settings['limits.maxRounds']) {
      // The last round is played out. The next one never starts, so none of it is kept.
      state.over = { winner: null, reason: 'rounds', rounds: state.encounter.round };
      return;
    }
    const started = releasedAction(state, pendingOf(state)?.action ?? action);
    const before = follow({ ...state }, state);
    const made = encounter.pending ? [] : attackMade(state, started);
    keep(state, done);
    // Right after what called them, so that the log knows who they are.
    if (!encounter.pending) {
      const come = welcome(state, before);
      done.events.push(...come);
      // A specter, or the zombie of Finger of Death, has a turn of its own. A tree acts right after its treant.
      const rolls = come.map(({ who }) => who).filter((id) => memberOf(state, id).summon?.turn === 'own' && !state.encounter.order.includes(id));
      if (rolls.length) doNext(work, { kind: 'rolls', ids: rolls });
    }
    if (!encounter.pending && !started.to) done.events.splice(1, 0, ...placeCalled(state, (step) => setUp(state, step)));
    // The size and Armor Class of a new form, for a replay.
    for (const event of done.events.filter(({ type, what }) => type === 'shape' || what === 'splits')) {
      const view = viewOf(state, event.who);
      Object.assign(event, { size: spaceForSize(view.size ?? 'medium'), ac: view.armor_class }, event.type === 'body' ? { hp: view.hp, max: view.max_hp } : {});
    }
    const { weapon_attack: strikes } = around(state).catalog.spells[started.spell]?.mechanics ?? {};
    if (!encounter.pending) useWeapon(state, started.type === 'cast' && strikes ? strikeOf(started) : started, before);
    if (!encounter.pending) emptyHands(state);
    // Heat Metal: what burns its hands falls to the ground.
    if (!encounter.pending) for (const { type, who } of done.events) if (type === 'drops') dropWeapons(state, who);
    state.attacks = started.type === 'next_turn' && !encounter.pending ? [] : [...state.attacks, ...made];
    Object.assign(state, learn(state, done.events, started));
    events.push(...done.events);
    if (encounter.pending) return;
    // And to an attack or a spell, once all of it is done.
    const attacks = ['attack', 'unarmed', 'batter'].includes(started.type) || done.events.some(({ type, who }) => type === 'attack' && who === started.id);
    const acted = { kind: 'acted', who: started.id, attacks, casts: started.type === 'cast' };
    if ((attacks || acted.casts) && wouldAsk(state, acted)) ask(work, acted, { kind: 'after-acting' });
    // Someone may react to a creature falling to 0 Hit Points before the fight is called over.
    for (const { who } of done.events.filter(({ type, from, to }) => type === 'hp' && from > 0 && to === 0)) {
      const moment = { kind: 'dropped', who, by: started.id ?? null };
      const fallen = memberOf(state, who); // Someone who was called is gone already.
      if (fallen && isDown(state, fallen) && wouldAsk(state, moment)) ask(work, moment, { kind: 'settle' });
    }
    if (!state.asking.some(({ then }) => then.kind === 'settle')) state.over = outcome(state);
    if (state.over) return;
    afterCritical(work, done.events);
    lookAfter(work, { action: started, events: done.events, before });
  };
  const work = { state, events, act };
  return work;
}

/**
 * Creatures that came from another one, right after it in the order (P31): half a pudding, a troll's
 * limb, a werewolf that was someone else, a specter or a tree that has just risen. They fight as the one they come from does, or as those
 * they now belong to.
 */
function welcome(state, before) {
  const known = new Set(before.encounter.combatants.map(({ id }) => id));
  return state.encounter.combatants.filter(({ id, position }) => !known.has(id) && position).map((c) => {
    const { order } = state.encounter;
    const from = memberOf(state, c.summon?.by ?? order[order.indexOf(c.id) - 1]);
    const kin = [from, ...state.encounter.combatants].find((x) => x && x.id !== c.id && x.side === c.side && state.profiles[x.id]);
    if (kin && !state.profiles[c.id]) state.profiles = { ...state.profiles, [c.id]: state.profiles[kin.id] };
    return { type: 'arrives', who: c.id, creature: introduce(state, c) };
  });
}

addTask('rolls', (work, { ids }) => {
  work.act({ type: 'roll_initiative', ids });
  doNext(work, { kind: 'ordered' });
});

addTask('gone', (work, { id }) => {
  const { state } = work;
  // A question can come between leaving and this, and then it is noticed twice that somebody left.
  if (!memberOf(state, id)) return;
  state.fled = [...state.fled, { id, side: memberOf(state, id).side }];
  work.act({ type: 'remove', id });
});

addTask('settle', ({ state }) => {
  state.over = outcome(state);
});

/** "While you have the Unconscious condition ... you drop whatever you're holding" (page 191). */
function emptyHands(state) {
  for (const { id } of state.encounter.combatants) {
    if (!state.dropped?.includes(id) && viewOf(state, id).conditions.includes('unconscious')) dropWeapons(state, id);
  }
}

/**
 * What comes due when a fight is over (the Ledger-Keeper Patron): an open account closes, and a loan
 * that is still open is called in. Nobody is asked any more, so it goes as the engine recommends.
 * @param {object} state changed here
 * @returns {object[]} the events of it
 */
export function closeBooks(state) {
  const owes = ({ character, ledger }) => character !== null && (ledger?.account || state.characters[character].state.debt?.loan);
  if (pendingOf(state) || !state.encounter.combatants.some(owes)) return [];
  const done = run(state, { type: 'end_combat' }, { decisions: 'auto' });
  keep(state, done);
  return done.events;
}

/** The attack an action counts as for Multiattack: its name, or null for an Unarmed Strike. */
function attackMade(state, action) {
  const { type, attack, multiattack, id, granted, bonus, cleave, horde, from_image: image, light_extra: light, opportunity, reaction, legendary } = action;
  const me = memberOf(state, id);
  if (!me || !blockOf(state, me) || opportunity || reaction || legendary || granted || bonus || cleave || horde || image || light) return [];
  if (multiattack) return [`*${partName(state, action)}`];
  return ['attack', 'batter', 'sever'].includes(type) ? [plain(attack)] : type === 'unarmed' ? [null] : [];
}

// --- the end ------------------------------------------------------------------------------------

/** D17: a fight ends when only one side, or none, has anyone conscious. */
function outcome(state) {
  const { combatants } = state.encounter;
  // Someone dominated is on its master's side for now, and still belongs to its own (D132).
  const own = ({ side, dominated }) => dominated?.side ?? side;
  const sides = new Set([...combatants, ...state.fled].flatMap((c) => [c.side, own(c)]));
  const fightsOn = state.settings['dominated.alone'] === 'fights_on' ? own : ({ side }) => side;
  const standing = [...sides].filter((side) => combatants.some((c) => fightsOn(c) === side && isConscious(state, c)));
  if (standing.length > 1) return null;
  // Beaten when someone of theirs is still here, at 0 Hit Points, and fled when nobody is.
  const losers = [...sides].filter((side) => side !== standing[0]);
  const stayed = losers.some((side) => combatants.some((c) => c.side === side && !c.departed));
  const obeys = losers.some((side) => combatants.some((c) => c.dominated?.side === side && isConscious(state, c)));
  return { winner: standing[0] ?? null, reason: obeys ? 'dominated' : stayed ? 'beaten' : 'fled', rounds: state.encounter.round };
}

/**
 * @returns {{ over: boolean, winner: string|null, reason?: string, rounds?: number }} `winner`
 *   is a side's name, or null for a draw. `reason` is "beaten", "fled", "dominated" or "rounds".
 */
export function isOver(state) {
  return state.over ? { over: true, ...state.over } : { over: false, winner: null };
}

// --- what a side knows --------------------------------------------------------------------------

/**
 * `damage` is what it has lost, `whole` the most it had lost without being Bloodied and
 * `bloodiedAt` what it had lost when it was. `dealt` is the damage it has done to this side,
 * `deals` how much of each type, `spells` whether it has been seen casting, `shrugs` the damage types it takes less of and
 * `stops` those that do nothing at all to it. `rays` and `blasts` are how many spell attacks and spells with a save
 * it has cast, and `wards` says that it has spoiled an attack or a spell with its Reaction.
 * `regrows`, once it has been seen: what stops its wounds from closing, how many Hit Points come
 * back on each of its turns, whether they are stopped for its next one, and how many it has in
 * all, once it has dropped (P28). `saves` counts what it made of its saves with each ability: up by
 * one for each that it made, and down by one for each that it failed.
 */
const UNKNOWN = { damage: 0, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: null, dealt: 0, deals: {}, spells: false, shrugs: [], stops: [], takes: [], saves: {} };

/** What the attacks in these events teach each side about the creatures they were aimed at. */
function learn(state, events, action) {
  let { learnt, hurtBy } = state;
  const sideOf = (id) => memberOf(state, id).side;
  const update = (side, id, change) => {
    const old = { ...UNKNOWN, ...learnt[side][id] };
    learnt = { ...learnt, [side]: { ...learnt[side], [id]: change(old) } };
  };
  let dealer = null;
  const foes = (id) => Object.keys(learnt).filter((side) => side !== sideOf(id));
  // Somebody who was called and has vanished again has nothing left to be learnt.
  const isHere = (id) => id === undefined || id === null || Boolean(memberOf(state, id));
  if (action.type === 'cast') {
    // Whoever has seen it cast a spell that needs "a creature you can see" knows that smoke would stop the next.
    const aims = /you can see/.test(around(state).catalog.spells[action.spell]?.description ?? '');
    const m = around(state).catalog.spells[action.spell]?.mechanics;
    // How many of its spells were spell attacks, and how many asked for a save.
    // An action that waits for an answer comes by here again.
    const count = (old) => (state.encounter.pending ? {} : m?.attack ? { rays: (old.rays ?? 0) + 1 } : m?.save ? { blasts: (old.blasts ?? 0) + 1 } : {});
    for (const side of foes(action.id)) update(side, action.id, (old) => ({ ...old, spells: true, ...(aims ? { aims: true } : {}), ...count(old) }));
  }
  for (const event of events) {
    if (!isHere(event.who) || !isHere(event.target)) continue;
    if (event.type === 'damage') dealer = event.who ?? null;
    // Everyone sees who can be somewhere else at once: a move of no feet, by its own doing.
    if (event.type === 'move' && event.feet === 0 && event.who === action.id && event.from && event.to && event.from !== event.to) {
      for (const side of foes(event.who)) update(side, event.who, (old) => ({ ...old, hops: true }));
    }
    // It has spoiled an attack or a spell with its Reaction, and could do that again.
    if (event.type === 'answer' && event.use && ['parry', 'counterspell'].includes(event.kind)) {
      for (const side of foes(event.who)) update(side, event.who, (old) => ({ ...old, wards: true, ...(event.kind === 'counterspell' ? { spells: true } : {}) }));
    }
    if (event.type === 'attack' && event.parry?.cause === 'Shield') {
      for (const side of foes(event.target)) update(side, event.target, (old) => ({ ...old, spells: true }));
    }
    if (event.type === 'attack' && sideOf(event.who) !== sideOf(event.target)) {
      // A natural 1 or 20 says nothing about AC. Cover is seen, so it is taken off.
      if (event.d20 === 1 || event.critical || event.parry || event.thwarted || event.decoy || event.late) continue;
      const total = event.total - (event.cover?.ac ?? 0);
      update(sideOf(event.who), event.target, (old) => {
        // When the AC has changed, such as after Shield, the newest attack counts.
        if (event.hit) return { ...old, acAtMost: Math.min(total, old.acAtMost ?? total), acAbove: old.acAbove >= total ? null : old.acAbove };
        return { ...old, acAbove: Math.max(total, old.acAbove ?? total), acAtMost: old.acAtMost !== null && old.acAtMost <= total ? null : old.acAtMost };
      });
    }
    // Who rolled how well is seen by everyone. One made by Legendary Resistance had failed (P28).
    if (event.type === 'save' && event.ability && event.success !== undefined) {
      const by = event.success && !event.legendaryResistance ? 1 : -1;
      for (const side of foes(event.who)) update(side, event.who, (old) => ({ ...old, saves: { ...old.saves, [event.ability]: (old.saves[event.ability] ?? 0) + by } }));
    }
    if (event.type === 'hp') {
      const lost = event.from - event.to;
      const { bloodied } = viewOf(state, event.who);
      // Fire does less to anyone underwater, which says nothing about the creature itself.
      const wet = engine.isUnderwater(context(state), memberOf(state, event.who));
      // A troll that gets Hit Points back, or drops without dying, shows what it is.
      const hurt = memberOf(state, event.who);
      const regrowth = hurt.monster !== null && monsterOf(state, hurt).traits.find((trait) => trait.regeneration)?.regeneration;
      const shows = regrowth && !regrowth.needs_life && ((lost < 0 && !event.cause) || (event.to === 0 && !isDead(state, hurt)));
      const shrugs = (event.parts ?? []).filter(({ amount, taken, type }) => taken < amount && !(wet && type === 'fire')).map(({ type }) => type);
      // Of 1 damage, Resistance leaves nothing either.
      const stops = (event.parts ?? []).filter(({ amount, taken, type }) => type && amount > 1 && taken === 0 && !(wet && type === 'fire')).map(({ type }) => type);
      // What did all of its damage once: then it has no Resistance to it (P28).
      const takes = (event.parts ?? []).filter(({ amount, taken, type }) => type && amount > 0 && taken >= amount).map(({ type }) => type);
      for (const side of foes(event.who)) {
        update(side, event.who, (old) => {
          const damage = Math.max(0, old.damage + lost);
          return {
            ...old,
            damage,
            ...(bloodied ? { bloodiedAt: old.bloodiedAt ?? damage } : { whole: Math.max(old.whole, damage) }),
            ...(shows ? { regrows: { amount: regrowth.amount, stoppedBy: [...regrowth.stopped_by], max: event.to === 0 ? damage : old.regrows?.max ?? null } } : {}),
            ...(shrugs.length ? { shrugs: [...new Set([...old.shrugs, ...shrugs])] } : {}),
            stops: [...new Set([...old.stops, ...stops])].filter((type) => !takes.includes(type)),
            ...(takes.length ? { takes: [...new Set([...old.takes, ...takes])] } : {}),
          };
        });
      }
      if (lost > 0 && dealer !== null && sideOf(dealer) !== sideOf(event.who)) {
        update(sideOf(event.who), dealer, (old) => {
          const deals = { ...old.deals };
          for (const { type, taken } of event.parts ?? []) if (type && taken > 0) deals[type] = (deals[type] ?? 0) + taken;
          return { ...old, dealt: old.dealt + lost, deals };
        });
        hurtBy = { ...hurtBy, [event.who]: dealer };
      }
    }
  }
  return { learnt, hurtBy };
}

/**
 * The fight as one side sees it. Its own creatures are all there. Of the others it gives what
 * anyone could see, and what the side has worked out from its own attacks, but never their HP,
 * AC, features or dice still to come.
 */
/**
 * Hunter's Lore (page 61): "While a creature is marked by your Hunter's Mark, you know whether that
 * creature has any Immunities, Resistances, or Vulnerabilities", and what they are.
 */
function loreOf(state, side, c, learnt = UNKNOWN) {
  const { encounter } = state;
  const knows = (id) => memberOf(state, id)?.side === side && viewOf(state, id).rules?.includes('hunters_lore');
  // Know Your Enemy tells the same of whoever a Battle Master has looked at (battle-master.json).
  const told = encounter.marks.some(({ kind, on, by }) => kind === 'known' && on === c.id && memberOf(state, by)?.side === side);
  // Read the Beast (wyrmguard.json) tells it of the form that was read, with the save that has the lowest bonus.
  const form = shapeOf(state, c.id)?.form ?? c.form ?? '';
  const read = encounter.marks.some(({ kind, on, by, word }) => kind === 'read' && on === c.id && word === form && memberOf(state, by)?.side === side);
  if (!read && !told && !encounter.marks.some(({ kind, on, by, label }) => kind === 'quarry' && on === c.id && label === "Hunter's Mark" && knows(by))) return {};
  const { defenses, condition_immunities: immune, saving_throws: saves } = viewOf(state, c.id);
  const weakest = read && Object.keys(saves).reduce((low, ability) => (saves[ability] < saves[low] ? ability : low));
  const { resistances = [], immunities = [], vulnerabilities = [] } = defenses;
  return { shrugs: [...new Set([...learnt.shrugs, ...resistances, ...immunities])], stops: [...new Set([...learnt.stops, ...immunities])], weakTo: [...vulnerabilities], immuneTo: [...immune], ...(read ? { saves: { ...learnt.saves, [weakest]: Math.min(-1, learnt.saves?.[weakest] ?? 0) } } : {}) };
}

/**
 * What a side has learnt about a creature, with what it has seen of others that are plainly of the
 * same kind (P28): when poison does nothing to one Glabrezu, nobody tries it on the next.
 */
function knownOf(state, side, c) {
  const own = { ...UNKNOWN, ...state.learnt[side][c.id] };
  if (c.monster === null || c.form) return own;
  const alike = state.encounter.combatants.filter((x) => x.id !== c.id && x.side === c.side && x.monster === c.monster && !x.form)
    .map(({ id }) => ({ ...UNKNOWN, ...state.learnt[side][id] }));
  if (!alike.length) return own;
  const seen = alike.find(({ regrows }) => regrows)?.regrows;
  const takes = [...new Set([own, ...alike].flatMap((x) => x.takes))];
  const saves = { ...own.saves };
  for (const other of alike) for (const [ability, count] of Object.entries(other.saves)) saves[ability] = (saves[ability] ?? 0) + count;
  return {
    ...own, saves, shrugs: [...new Set([own, ...alike].flatMap(({ shrugs }) => shrugs))],
    stops: [...new Set([own, ...alike].flatMap(({ stops }) => stops))].filter((type) => !takes.includes(type)), takes,
    ...(own.regrows || !seen ? {} : { regrows: { ...seen, max: null } }),
  };
}

/** The monster that a creature is inside of, if there is one. */
const insideOf = (state, id) => state.encounter.effects.find(({ target, place }) => target === id && place === 'inside')?.source;
/** Whether it is a ghost in someone's body, where nobody can aim at it. */
const isInBody = (state, id) => state.encounter.effects.some(({ source, place }) => source === id && place === 'possessing');

/**
 * What a side is asked in the middle of a roll. It knows the DC of a save that an enemy makes, which
 * is its own side's, and what its own spell would do. It doesn't know an enemy's DC.
 */
function askedOf(state, side, { kind, recommended, about, action, options: ways, combatant: who }) {
  const { dc, ...known } = about ?? {};
  const isOwn = (id) => memberOf(state, id)?.side === side;
  const does = about?.d20 !== undefined && action.type === 'cast' && isOwn(action.id) ? effectOf(state, action)
    : kind === 'reflect_enchantment' ? castBack(state, about.target, about) : null;
  // A charm that turns a save round is told which spell that was against. Everyone saw it cast (P35).
  const against = kind === 'charm' && /^save_/.test(about?.moment ?? '') && action.type === 'cast' ? effectOf(state, action) : null;
  // Nearly Had Me: everyone saw which spell it was, and what it does to a friend.
  const failed = kind === 'legendary_resistance' ? failedSave(state, about, action)
    : about?.feature === 'Nearly Had Me' && about.moment === 'save_rolled' ? failedSave(state, { ...about, feature: about.spell }, action) : null;
  // The Spellwise, and whom one warns, know the spell. It is the one of this action, or an answer to it.
  const read = about?.aims && action.type === 'cast' && action.id === about.by ? effectOf(state, action) : null;
  const { dc: _, bonus: __, ...stake } = against ?? failed ?? read ?? {};
  const powers = kind === 'item_hit' ? hitPowers(state, about.by, about.target) : null;
  // The cantrips that a member of the Stillhand's file could cast on its sign.
  const cantrips = Object.fromEntries((ways ?? []).flatMap(({ id }) => {
    // "cast:sorcerous-burst:fire": some let the caster pick the damage type.
    const [, spell, type] = /^cast:([^:]+)(?::(.+))?$/.exec(id) ?? [];
    const cast = spell && effectOf(state, { type: 'cast', id: who, spell, targets: [about.target], ...(type ? { damage_type: type } : {}) });
    return cast ? [[id, cast]] : [];
  }));
  return { kind, recommended, ...(powers ? { powers } : {}), ...(Object.keys(cantrips).length ? { cantrips } : {}), ...known, ...(dc !== undefined && !isOwn(about.by) ? { dc } : {}), ...(does ? { does } : {}), ...(against ?? failed ?? read ? { stake } : {}) };
}

/** "go:3,4": the square that someone goes to on a sign of the Stillhand, such as "D5". */
function goesTo(id) {
  const [, x, y] = /^go:(\d+),(\d+)$/.exec(id) ?? [];
  return x && squareName({ x: Number(x), y: Number(y) });
}

/** The smoke and fog that stands in this creature's way: not the insects of its own staff (page 246). */
function cloudsFor(state, who) {
  const { clouds } = state.map;
  const own = state.encounter.zones.filter((z) => z.clear_to_caster && z.by === who).map(({ id }) => id);
  return own.length ? clouds.filter(({ zone }) => !own.includes(zone)) : clouds;
}

/** What a Wyrmguard has done to someone: the chain is there to see, and its own side knows of the gap. */
function hookedPart(state, c, side) {
  const { effects, marks, order, turn } = state.encounter;
  const hooks = effects.filter(({ target, condition }) => target === c.id && condition === 'hooked');
  const held = c.side === side ? hooks.filter(({ source }) => viewOf(state, source).rules.includes('eyes_on_me')).map(({ source }) => source) : [];
  // On average, for whoever's turn it is.
  const gaps = c.side === side ? 0 : marks.filter(({ kind, on, by, shared = [] }) => kind === 'gap' && on === c.id && memberOf(state, by)?.side === side && !shared.includes(order[turn]))
    .reduce((sum, { word }) => sum + (Number(word.slice(2)) + 1) / 2, 0);
  return { ...(hooks.length ? { onHook: true } : {}), ...(held.length ? { heldBy: held } : {}), ...(gaps ? { gaps } : {}) };
}

export function observe(state, side) {
  const { encounter } = state;
  if (!encounter.combatants.some((c) => c.side === side)) throw new Error(`There is no side called "${side}".`);
  const own = encounter.combatants.filter((c) => c.side === side);
  const eyes = own.filter((c) => isConscious(state, c));
  // Blindsight and Truesight count too (pages 177 and 190).
  const sees = (target) => eyes.some((c) => engine.canSee(encounter, context(state), c, target));

  const decider = whoDecides(state);
  const shut = hasShutDoors(state);
  const creatures = encounter.combatants.map((c) => {
    const view = viewOf(state, c.id);
    const lost = c.side !== side && c.hidden !== null && !sees(c) && !(eyes.some(({ id }) => id === decider) && feels(state, decider, c.id));
    const shared = {
      id: c.id,
      name: c.name,
      side: c.side,
      size: spaceForSize(view.size ?? 'medium'),
      kind: kindOf(state, c.id),
      cursedBy: cursersOf(state, c.id),
      // The Beast it looks like, when it has changed shape, and through what.
      shape: shapeOf(state, c.id),
      looks: state.settings['tactics.looks'] === 'rough' ? looksOf(state, c.id) : null,
      tiny: view.size === 'tiny',
      dodging: c.dodging,
      // The spells, potions and other lasting magic on it, by name. Of an enemy, a side knows only
      // the spells that it cast itself.
      under: [...new Set(encounter.marks.filter(({ kind, on, by, modifier }) => on === c.id && kind !== 'bound_once' && (c.side === side || (modifier && memberOf(state, by)?.side === side))).map(({ label }) => label))],
      // Magic that everyone can see: the next attack on it has Advantage, as after Guiding Bolt.
      // Distracting Strike's is only for others than whoever made it.
      opened: encounter.marks.some(({ kind, on, by, others, allies }) => on === c.id && ['advantage_against', 'outlined'].includes(kind) && !(others && by === encounter.order[encounter.turn]) && !(allies && memberOf(state, by)?.side !== side)) || isReckless(state, c),
      // Anyone can see that a blow would wake it, as after the Rogue's Knock Out or Sleep.
      wakes: encounter.effects.some(({ target, condition, ends_on: ends }) => target === c.id && condition === 'unconscious' && ends.includes('damage')),
      // And a Hypnotic Pattern ends for whoever is hurt.
      dazed: encounter.effects.some(({ target, condition, ends_on: ends }) => target === c.id && condition === 'incapacitated' && ends.includes('damage')),
      // And that each blow gives it a new save, as with Hideous Laughter.
      rouses: encounter.effects.some(({ target, condition, repeat_on_damage: rouses }) => target === c.id && rouses && ['incapacitated', 'unconscious', 'stunned', 'paralyzed'].includes(condition)),
      // Unseen isn't unknown: only someone who has hidden can't be placed (page 14).
      // Charmed by this side, so that it leaves everyone on it alone, until they hurt it.
      tamed: encounter.marks.some(({ on, by, modifier }) => on === c.id && modifier?.charmed && modifier.charmed !== 'charmer' && memberOf(state, by)?.side === side),
      at: lost || !c.position ? null : squareName(c.position),
      // Banished (page 112): it can't be reached, and may come back.
      ...(c.position ? {} : { away: true }),
      curses: cursesOn(state, c.id).length,
      // Calm Emotions: it is Indifferent about everyone, as they can see (page 114).
      ...(encounter.marks.some(({ on, modifier }) => on === c.id && modifier?.indifferent) || view.conditions.includes('distracted') ? { calm: true } : {}),
      // Inside a Resilient Sphere, where nothing gets at it (page 158).
      ...(encounter.marks.some(({ on, modifier }) => on === c.id && modifier?.enclosed) ? { enclosed: true } : {}),
      ...(c.side !== side && isInBody(state, c.id) ? { enclosed: true } : {}),
      // In somebody's magic item (Nestle; P38).
      ...(encounter.effects.some(({ source, condition }) => source === c.id && condition === 'nestled') ? { nestled: true } : {}),
      // Swallowed: nothing from outside gets at it. And away on the Ethereal Plane (P31).
      ...(insideOf(state, c.id) ? { inside: insideOf(state, c.id) } : {}),
      ...(c.ethereal ? { ethereal: true, ...(c.side === side ? {} : { enclosed: true }) } : {}),
      down: isDown(state, c),
      dead: isDead(state, c),
      bloodied: view.bloodied,
      ...(c.altitude ? { altitude: c.altitude } : {}),
      conditions: [...view.conditions],
      concentrating: c.monster === null ? state.characters[c.character].state.concentration : c.concentration,
      reactionUsed: c.used.reaction,
      ...(c.berserk ? { berserk: preyOf(state, c.id) ?? [] } : {}),
      ...hookedPart(state, c, side),
    };
    if (c.side === side) {
      return { ...shared, own: true, hp: view.hp, max: view.max_hp, temporary: view.temp_hp, ac: view.armor_class, hurtBy: state.hurtBy[c.id] ?? null, been: state.trail?.who === c.id ? state.trail.been : [], ...ownPart(state, c.id), ...(shut && opensDoors(state, c.id) ? { opens: true } : {}) };
    }
    const learnt = knownOf(state, side, c);
    const known = { ...learnt, ...loreOf(state, side, c, learnt) };
    // Anyone can see who is in deep water, where Fire does half.
    if (!lost && engine.isUnderwater(context(state), c)) known.shrugs = [...new Set([...known.shrugs, 'fire'])];
    if (known.regrows) known.regrows = { ...known.regrows, stopped: c.regeneration_blocked === true };
    // Being Invisible from hiding would say more than the side knows.
    if (lost) shared.conditions = [];
    // Once it has hurt someone, anyone can see that it fights better beside its own.
    const packs = known.dealt > 0 && Boolean(engine.statBlockOf(context(state), c)?.traits.some((trait) => trait.pack_tactics));
    return { ...shared, own: false, seen: sees(c), ...known, ...(packs ? { packTactics: true } : {}) };
  });
  const who = decider;
  const mine = who !== null && memberOf(state, who).side === side;
  const pending = mine ? pendingOf(state) : null;
  const onTurn = mine && !pending && !question(state) && isConscious(state, memberOf(state, who)) && memberOf(state, who).position !== null;
  if (onTurn) {
    const me = creatures.find(({ id }) => id === who);
    me.healReach = healReachOf(state, who, listedFor(state, who).known);
  }
  return {
    side,
    round: encounter.round,
    turn: engine.currentCombatant(encounter)?.id ?? null,
    order: [...encounter.order],
    decides: who,
    choice: mine ? (pending?.question ?? question(state)?.moment.kind ?? null) : null,
    ...(pending ? { asked: askedOf(state, side, pending) } : {}),
    can: onTurn ? servantCan(state, memberOf(state, who), abilitiesOf(state, who, listedFor(state, who), optionId)) : [],
    map: state.map.id,
    // The whole map, with its doors and clouds as they are now. createGrid reads it.
    ground: { map: around(state).content.maps.get(state.map.id), doors: state.map.doors, clouds: mine ? cloudsFor(state, who) : state.map.clouds, lights: state.map.lights, flooded: state.map.flooded, glows: state.map.glows, openings: state.map.openings, settings: state.settings.grid },
    zones: encounter.zones.map((z) => ({
      id: z.id,
      label: z.label,
      side: encounter.combatants.find((c) => c.id === z.by)?.side ?? null,
      // To stand in a furrow does nothing: only moving into it can stop someone.
      harms: !z.halts && (z.damage.length > 0 || Boolean(z.save)),
      spares: [...z.unaffected],
      // A Threshold (Fallen Spire) hurts nobody, but can stop whoever would cross it.
      ...(z.threshold ? { bars: true } : {}),
      // Of a spell of its own, a side knows how much it hurts: about three quarters, with a save for half.
      ...(memberOf(state, z.by)?.side === side && z.damage.length ? { hurts: z.damage.map(({ dice, bonus, type }) => ({ type, amount: ((dice ? averageOf(dice) : 0) + bonus) * (z.save?.on_success === 'half' ? 0.75 : z.save ? 0.5 : 1) })) } : {}),
      squares: [...(engine.zoneArea(encounter, context(state), z) ?? [])],
    })),
    ...lampsSeen(state, side),
    ...songsSeen(state, side),
    ...imagesSeen(state, side, who),
    fled: state.fled.map(({ id }) => id),
    creatures,
    over: state.over,
  };
}
