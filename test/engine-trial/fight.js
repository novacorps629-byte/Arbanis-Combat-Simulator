// P02 engine trial: Fight 1 (3 Toughs and 6 Bandits) played on srd-rules-engine.
//
// Stand-ins only: an SRD Fighter, Cleric, Ranger and Wizard at level 3, and tactics that
// attack the nearest enemy. Positions come from playtest_fights.md in Drive.

import { fileURLToPath } from 'node:url';
import {
  applyEncounterAction,
  builder,
  createBuild,
  createCatalog,
  createEncounter,
  createState,
  currentCombatant,
  findPath,
  gridDistance,
  loadContentPack,
  reachableSquares,
  resolve,
} from '../../engine/dist/node.js';
import { srdPack } from '../../engine/dist/srd.js';
import { createStreams, rollDie } from '../../src/core/rng.js';

export const catalog = createCatalog(
  srdPack,
  loadContentPack(fileURLToPath(new URL('./pack', import.meta.url))),
);

/** The engine's dice, rolled by our own seeded generator (src/core/rng.js). */
export function engineRng(seed) {
  const { fight } = createStreams(seed);
  return { int: (min, max) => min - 1 + rollDie(fight, max - min + 1) };
}

// --- characters -------------------------------------------------------------------------------

/** Answers every open choice: a wanted option first, else the first legal one. */
function complete(build, wanted) {
  for (let i = 0; i < 500; i++) {
    const found = resolve(build, catalog);
    const open = found.choices.find(
      (c) => c.fixed === null && found.selected(c).length < found.required(c),
    );
    if (!open) return build;
    const picked = found.selected(open);
    const free = found.options(open).filter((o) => !o.unavailable && !picked.includes(o.id));
    const next = free.find((o) => wanted.includes(o.id)) ?? free[0];
    build = builder.setChoice(build, catalog, open.key, [...picked, next.id]).build;
  }
  throw new Error('The character has more choices than expected.');
}

/** A level 3 Human of an SRD class, with the class's standard scores unless given others. */
export function character(name, classId, background, bonus, wanted, scores = null) {
  let b = builder.setClass(createBuild(), catalog, classId).build;
  b = builder.setSpecies(b, catalog, 'human').build;
  b = builder.setBackground(b, catalog, background).build;
  b = (scores
    ? builder.setAbilityMethod(b, catalog, 'roll', Object.values(scores))
    : builder.setAbilityMethod(b, catalog, 'standard_array')).build;
  b = builder.setBaseScores(b, catalog, scores ?? { ...catalog.classes[classId].standard_array }).build;
  b = builder.setBackgroundBonus(b, catalog, bonus).build;
  b = builder.setName(b, catalog, name).build;
  b = complete(b, wanted);
  for (let level = 2; level <= 3; level++) {
    b = complete(builder.levelUp(b, catalog, classId).build, wanted);
  }
  return b;
}

export const PARTY = {
  fighter: character('Fighter', 'fighter', 'soldier', { str: 2, con: 1 }, ['defense', 'greatsword']),
  cleric: character('Cleric', 'cleric', 'acolyte', { wis: 2, cha: 1 }, ['hold-person']),
  ranger: character('Ranger', 'ranger', 'criminal', { dex: 2, con: 1 }, ['archery', 'longbow']),
  wizard: character('Wizard', 'wizard', 'sage', { int: 2, con: 1 }, ['fire-bolt', 'hagstone-trial']),
};

// --- the fight --------------------------------------------------------------------------------

/** "E6" as a square: columns A to T, rows from 1. */
export const square = (name) => ({ x: name.charCodeAt(0) - 65, y: Number(name.slice(1)) - 1 });

const PARTY_AT = { fighter: 'E6', cleric: 'E8', ranger: 'C9', wizard: 'C7' };
const ENEMIES_AT = [
  ['tough', ['O4', 'O6', 'O8']],
  ['bandit', ['P3', 'P4', 'P5', 'P7', 'P8', 'P9']],
];
const ATTACKS = { fighter: 'Greatsword', cleric: 'Mace', ranger: 'Longbow', tough: 'Mace', bandit: 'Scimitar' };
const MAX_ROUNDS = 30;

/** One fight on the engine: the encounter, the characters' states and the log. */
export class Fight {
  encounter = createEncounter();
  log = [];
  actions = 0;

  constructor(builds, rng, settings = {}) {
    this.builds = builds;
    this.rng = rng;
    this.settings = settings;
    this.states = Object.fromEntries(
      Object.entries(builds).map(([key, build]) => [key, createState(build, catalog)]),
    );
  }

  context() {
    const characters = {};
    for (const key in this.builds) characters[key] = { build: this.builds[key], state: this.states[key] };
    return { catalog, characters, rng: this.rng, settings: this.settings };
  }

  /** Applies one action and keeps everything the engine says about it. */
  act(action) {
    const r = applyEncounterAction(this.encounter, action, this.context());
    this.encounter = r.encounter;
    Object.assign(this.states, r.states);
    this.actions++;
    this.log.push({
      n: this.actions,
      round: r.encounter.round,
      turn: currentCombatant(r.encounter)?.id ?? null,
      action,
      dice: r.rolls,
      result: r.result,
      events: r.events,
      text: r.notes,
    });
    return r;
  }

  get(id) {
    return this.encounter.combatants.find((c) => c.id === id);
  }

  isDown(c) {
    if (c.character === null) return c.defeated;
    const state = this.states[c.character];
    return state.dead || state.hp.current === 0;
  }

  standing(side) {
    return this.encounter.combatants.filter((c) => c.side === side && !this.isDown(c));
  }

  nearestEnemy(c) {
    let best = null;
    for (const x of this.encounter.combatants) {
      if (x.side === c.side || this.isDown(x)) continue;
      const feet = distance(c, x);
      if (!best || feet < best.feet) best = { foe: x, feet };
    }
    return best;
  }

  winner() {
    if (!this.standing('enemies').length) return 'party';
    if (!this.standing('party').length) return 'enemies';
    return this.encounter.round > MAX_ROUNDS ? 'draw' : null;
  }
}

const distance = (a, b) => gridDistance(a.position, 1, b.position, 1);

/** Fight 1, ready to start its first turn. */
export function setUpFight1(seed) {
  const fight = new Fight(PARTY, engineRng(seed));
  for (const key of Object.keys(PARTY)) {
    fight.act({ type: 'add_character', character: key, side: 'party' });
    fight.act({ type: 'place', id: key, ...square(PARTY_AT[key]) });
  }
  for (const [monster, squares] of ENEMIES_AT) {
    for (const at of squares) {
      fight.act({ type: 'add_monster', monster, side: 'enemies' });
      fight.act({ type: 'place', id: fight.encounter.combatants.at(-1).id, ...square(at) });
    }
  }
  fight.act({ type: 'roll_initiative', group: true });
  fight.act({ type: 'start' });
  return fight;
}

/** One turn: attack the nearest enemy, walking (and dashing) up to it if need be. */
export function takeTurn(fight) {
  const c = currentCombatant(fight.encounter);
  if (fight.isDown(c)) return;
  const kind = c.character ?? c.monster;
  if (kind === 'wizard') {
    const { foe } = fight.nearestEnemy(c);
    fight.act({ type: 'cast', id: c.id, spell: 'fire-bolt', targets: [foe.id] });
    return;
  }
  const attack = ATTACKS[kind];
  const reach = attack === 'Longbow' ? 150 : 5;
  for (const dash of [false, true]) {
    if (dash) fight.act({ type: 'dash', id: c.id });
    approach(fight, c.id, reach);
    const near = fight.nearestEnemy(fight.get(c.id));
    if (!near || fight.isDown(fight.get(c.id))) return;
    if (near.feet <= reach) {
      if (!dash) fight.act({ type: 'attack', id: c.id, target: near.foe.id, attack });
      return;
    }
  }
}

/** Open ground: standing enemies block, the fallen are Difficult Terrain, allies let it pass. */
function terrainFor(fight, c) {
  const creatures = new Map();
  for (const x of fight.encounter.combatants) {
    if (x.id === c.id || x.defeated || x.side === c.side) continue;
    creatures.set(`${x.position.x},${x.position.y}`, fight.isDown(x) ? 'difficult' : 'block');
  }
  return { walls: [], blocked: new Set(), difficult: new Set(), creatures };
}

function approach(fight, id, reach) {
  const c = fight.get(id);
  const { foe, feet } = fight.nearestEnemy(c);
  if (feet <= reach) return;
  let best = null;
  for (const s of reachableSquares(fight.encounter, id, fight.context()).squares) {
    const left = Math.max(reach, gridDistance(s, 1, foe.position, 1));
    if (!best || left < best.left || (left === best.left && s.cost < best.cost)) best = { ...s, left };
  }
  if (!best || best.left >= feet) return;
  // Given only a square, the engine walks straight at it and refuses when crawling over a
  // fallen creature costs too much, even if a way round is short enough. So give it the path.
  const { path } = findPath(terrainFor(fight, c), c.position, { x: best.x, y: best.y });
  const moved = fight.act({ type: 'move', id, path });
  for (const m of moved.messages) {
    if (m.code !== 'move.leaves_reach') continue;
    const enemy = fight.encounter.combatants.find((x) => x.name === m.params.enemy);
    const attack = ATTACKS[enemy.character ?? enemy.monster];
    if (!attack || attack === 'Longbow' || enemy.used.reaction || fight.isDown(enemy)) continue;
    fight.act({ type: 'attack', id: enemy.id, target: id, attack, opportunity: true });
    if (fight.isDown(fight.get(id))) return;
  }
}

/** Plays Fight 1 to the end. The same seed always gives the same log. */
export function runFight1(seed) {
  const fight = setUpFight1(seed);
  while (!fight.winner()) {
    takeTurn(fight);
    if (!fight.winner()) fight.act({ type: 'next_turn' });
  }
  return { winner: fight.winner(), rounds: fight.encounter.round, actions: fight.actions, log: fight.log };
}

/** A fight's log as text, one event per line, with the fight's number on each. */
export const logText = (seed, log) =>
  log.map((entry) => `${JSON.stringify({ fight: seed, ...entry })}\n`).join('');
