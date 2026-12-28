// A witch's familiar, such as Crann: a creature of its own on the map, there before the fight
// starts. The class feature that gives it has the economy "before_fight" and says what it is; its
// numbers come from the witch's level and Wisdom. A setup says which form it has, such as "cat", and
// what it is "called". Without a form it is Crann, Ailsa's raven.
//
// It acts on its own turn, right after hers (D22), unless the setting "familiar.initiative" gives
// it an Initiative of its own. At 0 Hit Points it is out of the fight, like any other creature.
//
// Whoever has the Find Familiar spell can start a fight with one too, when the setup says which form
// it has. It was cast as a Ritual on an earlier day, so it takes no spell slot. It rolls its own
// Initiative and can't attack (page 130). So can a Druid of level 2 or higher, with Wild Companion.

import * as engine from '../../engine/dist/index.js';
import { distance, key, offMap, parseSquare, spaceSquares, squareName, standBlocked, stepBlocked } from '../core/grid.js';
import { around, context, isDead, memberOf, viewOf } from './fight.js';
import { spaceOf } from './movement.js';

const listing = (words, last) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}` : words[0]);

/**
 * Brings the familiar of everyone who has one.
 * @param {{ id: string, familiar?: { form?: string, called?: string, type?: string, at?: string, profile?: string } }[]} keepers the characters,
 *   with what the setup says about the familiar of each. Without a square it starts beside them,
 *   and without a profile it has the one with its own name, such as "crann", if there is one. Every
 *   form of a witch's familiar fights like Crann
 * @param {(action: object) => void} act runs an action that rolls nothing
 */
export function bringFamiliars(state, keepers, act) {
  const { catalog, content } = around(state);
  const turn = state.settings['familiar.initiative'] === 'own' ? 'own' : 'after_caster';
  for (const { id, familiar = {} } of keepers) {
    const { build, state: now } = state.characters[id];
    const own = bondsOf(build, now, catalog);
    // A Beast Master says which of the three beasts it has, and a witch which animal hers is.
    const wanted = ({ id }) => id === familiar.form;
    if (familiar.form !== undefined && !own.some(({ summon }) => summon.spec.forms.some(wanted))) {
      callFamiliar(state, id, familiar, act);
      nameLast(state, familiar.called);
      continue;
    }
    for (const { key, summon } of own) {
      const { id: form, summon: template } = summon.spec.forms.find(wanted) ?? summon.spec.forms[0];
      act({ type: 'feature', id, feature: key, summon: { forms: [form], turn } });
      nameLast(state, familiar.called);
      const { id: who } = state.encounter.combatants.at(-1);
      act({ type: 'place', id: who, ...(familiar.at ? parseSquare(familiar.at) : beside(state, id)) });
      const usual = key.endsWith(':familiar-bond') ? 'crann' : template;
      const profile = familiar.profile ?? (content.profiles?.has(usual) ? usual : undefined);
      if (profile !== undefined) state.profiles[who] = profile;
    }
  }
}

/** The features that give a character a companion before the fight, each with the forms it can have. */
const bondsOf = (build, now, catalog) => engine.computePlaySheet(build, now, catalog).actions.filter(({ economy, summon }) => economy === 'before_fight' && summon);

/** The forms that the companion of a character can have: `{ id, name }` for each. None with only the Find Familiar spell. */
export const companionForms = (build, now, catalog) => bondsOf(build, now, catalog).flatMap(({ summon }) => summon.spec.forms.map(({ id, name }) => ({ id, name })));

/** Gives the creature that came last its own name, if it has one. */
function nameLast(state, called) {
  if (called === undefined) return;
  const { combatants } = state.encounter;
  state.encounter = { ...state.encounter, combatants: combatants.with(-1, { ...combatants.at(-1), name: called }) };
}

/**
 * Gives a place to every creature that a magic item has just called, such as an Elemental Gem's:
 * the nearest free one to whoever called it. The SRD lets the caller choose any within range.
 * One that is banished has no place either, but it comes back by itself (page 112).
 * @returns {object[]} an event for each, for the log
 */
export function placeCalled(state, act) {
  const { map } = around(state);
  const events = [];
  for (const { id, name, side, summon } of state.encounter.combatants.filter((c) => c.summon && !c.position && !c.away)) {
    const from = spaceOf(state, summon.by);
    const { size } = spaceOf(state, id);
    const taken = new Set(state.encounter.combatants.filter((x) => x.position && !isDead(state, x))
      .flatMap((x) => spaceSquares(spaceOf(state, x.id)).map(({ x: a, y: b }) => key(a, b))));
    let best = null;
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const at = { position: { x, y }, size };
        const feet = distance(map, from, at);
        if (best && feet >= best.feet) continue;
        if (standBlocked(map, { x, y }, size) || spaceSquares(at).some((s) => taken.has(key(s.x, s.y)))) continue;
        best = { feet, x, y };
      }
    }
    // On a map without any room left, nothing appears.
    if (!best) {
      act({ type: 'remove', id });
      continue;
    }
    act({ type: 'place', id, x: best.x, y: best.y });
    const { hp, max_hp: max, armor_class: ac } = viewOf(state, id);
    events.push({ type: 'joins', who: id, name, side, owner: summon.by, at: squareName(best), hp, max, ac });
  }
  return events;
}

const CHAIN_FORMS = ['imp', 'pseudodragon', 'quasit', 'skeleton', 'sphinx-of-wonder', 'sprite', 'venomous-snake'];

/** The familiar of someone who knows Find Familiar, Wild Companion, or Pact of the Chain. */
function callFamiliar(state, id, { form, at, type = 'fey', speed, profile }, act) {
  const { catalog } = around(state);
  const { build, state: now } = state.characters[id];
  const { name } = memberOf(state, id);
  const sheet = engine.computePlaySheet(build, now, catalog);
  const spell = sheet.spells.find((line) => catalog.spells[line.id].mechanics?.summon?.delivers);
  const companion = 'druid:wild-companion';
  const druid = !spell && sheet.actions.some(({ key }) => key === companion);
  const chain = sheet.rules.includes('pact_of_the_chain');
  const chainFree = sheet.limited_uses.find((u) => u.key.endsWith(':pact-of-the-chain'))?.key ?? null;
  const forms = companionForms(build, now, catalog);
  if (!spell && !druid && !chain && forms.length) throw new Error(`The familiar of ${name} can't be a "${form}". It can be ${listing(forms.map((x) => x.id), 'or')}.`);
  if (!spell && !druid && !chain) throw new Error(`${name} doesn't know Find Familiar, so it can't start with a familiar.`);
  const baseForms = catalog.spells['find-familiar'].mechanics.summon.forms.map((x) => x.id);
  const allowed = chain ? [...baseForms, ...CHAIN_FORMS] : baseForms;
  if (!allowed.includes(form)) throw new Error(`A familiar can't be a "${form}". It can be a ${allowed.join(', ')}.`);
  const summon = {
    forms: [form],
    creature_type: type,
    ...(speed ? { chain_speed: speed } : {}),
  };
  if (chain && chainFree) {
    act({ type: 'cast', id, spell: 'find-familiar', targets: [], free: chainFree, summon });
  } else if (druid) {
    // Wild Companion (page 42): always Fey. It was called before the last Short Rest, which gave the
    // use of Wild Shape back.
    act({ type: 'feature', id, feature: companion, summon: { forms: [form] } });
    state.characters[id] = { build, state: { ...state.characters[id].state, uses_spent: now.uses_spent } };
  } else act({ type: 'cast', id, spell: spell.id, targets: [], summon });
  const { id: who } = state.encounter.combatants.at(-1);
  act({ type: 'place', id: who, ...(at ? parseSquare(at) : beside(state, id)) });
  if (profile !== undefined) state.profiles[who] = profile;
}

/**
 * The nearest free square to someone, on their side of every wall and shut door: as few steps away as
 * can be. Of two as near, the one further up and to the left. Only when there is none that way, it is
 * the nearest one anywhere.
 */
function beside(state, id) {
  const { map } = around(state);
  const { position: from } = memberOf(state, id);
  const isTaken = (at) => map.wallSquares.has(key(at.x, at.y)) || engine.spaceTakenBy(state.encounter, context(state), memberOf(state, id), at);
  const inOrder = (squares) => squares.sort((a, b) => a.y - b.y || a.x - b.x);
  const seen = new Set([key(from.x, from.y)]);
  for (let ring = [{ x: from.x, y: from.y }]; ring.length;) {
    const next = [];
    for (const at of ring) {
      for (const to of ringAround(map, at, 1)) {
        if (seen.has(key(to.x, to.y)) || stepBlocked(map, at, to)) continue;
        seen.add(key(to.x, to.y));
        next.push(to);
      }
    }
    const free = inOrder(next).find((at) => !isTaken(at));
    if (free) return free;
    ring = next;
  }
  for (let far = 1; far < Math.max(map.width, map.height); far++) {
    const free = ringAround(map, from, far).find((at) => !isTaken(at));
    if (free) return free;
  }
  throw new Error(`There is no room on the map for the familiar of ${memberOf(state, id).name}.`);
}

/** The squares of the map that are exactly this many squares from one, row by row. */
function ringAround(map, from, far) {
  const squares = [];
  for (let y = from.y - far; y <= from.y + far; y++) {
    for (let x = from.x - far; x <= from.x + far; x++) {
      const at = { x, y };
      if (Math.max(Math.abs(x - from.x), Math.abs(y - from.y)) === far && !offMap(map, at)) squares.push(at);
    }
  }
  return squares;
}
