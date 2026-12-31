// What a creature has in its hands (SRD 5.2.1).
//
// A character has two hands. A Shield takes one, and so does each creature it is grappling (page
// 190). What else it holds is followed by the names of its weapons, in the state's `hands`:
//
//   - a Two-Handed weapon needs both hands when it attacks (page 90), and so does a Versatile one
//     used that way. Between attacks one hand can hold it
//   - a one-handed weapon that fires ammunition needs the other hand free to load it (page 89)
//   - drawing a weapon, or putting one away, is an interaction. One is free on its own turn, as
//     part of its move or action (pages 12 and 14), and each attack of the Attack action brings
//     one more, before or after the attack (page 177)
//   - a Thrown weapon is drawn as part of the attack (page 90)
//   - a weapon with the Loading property fires once in an action, a Bonus Action or a Reaction,
//     whatever number of attacks that has (page 90)
//
// What it has to put away is worked out when it is needed, oldest first. Interactions that are left
// over count until its next turn, because it could have ended its turn with the other weapon in
// hand: that matters for Opportunity Attacks. The first weapon a character uses in a fight counts
// as in hand already (D58, the setting "hands.start").
//
// Martial Arts works for a Monk that is "unarmed or wielding only Monk weapons" (page 50). While it
// holds another one, `hinders` is set, and the engine is told. It puts that weapon away as part of
// the Attack action, before an Unarmed Strike or an attack with a Monk weapon, if it still can.
//
// A stat block's creature isn't limited: it "might ignore" the rules for its equipment (page 255),
// and D32 has it follow the words of its Multiattack. Only after it has dropped its weapons is it
// followed too. Then it picks one up with its free interaction, because Multiattack is another
// action than the Attack action (D41). `state.dropped` lists who has empty hands. From the start of
// its next turn a stat block's creature is in `state.regained` instead, with the weapons it has got
// back and whether its free interaction is left. That lasts until the turn after, so that it
// counts for Opportunity Attacks too.

import * as engine from '../../engine/dist/index.js';
import { around, follow, memberOf, viewOf } from './fight.js';
import { shapeOf } from './shapes.js';

const isCharacter = (state, who) => memberOf(state, who).monster === null;

/** Empties someone's hands. What it holds is on the ground until its next turn. */
export function dropWeapons(state, who) {
  forget(state, who);
  state.dropped = [...(state.dropped ?? []), who];
  // Shillelagh ends "if you let go of the weapon" (page 162).
  const { encounter } = state;
  const lets = ({ on, modifier }) => on === who && modifier?.weapon?.imbued;
  if (encounter.marks.some(lets)) state.encounter = { ...encounter, marks: encounter.marks.filter((mark) => !lets(mark)) };
  if (isCharacter(state, who)) setHands(state, who, { ...handsOf(state, who), held: [], left: 0 });
}

/** At the start of its turn. Without a move or an action (`acts`), it draws and picks up nothing. */
export function reachForWeapons(state, who, acts) {
  if (state.handled) delete state.handled;
  const empty = state.dropped?.includes(who);
  if (isCharacter(state, who)) {
    if (empty && acts) forget(state, who);
    const { held } = handsOf(state, who);
    setHands(state, who, { held: empty ? [] : held, left: acts ? 1 : 0, fired: [] });
    return;
  }
  if (state.regained?.[who]) forget(state, who);
  if (!empty || !acts) return;
  forget(state, who);
  state.regained = { ...state.regained, [who]: { weapons: [], free: true } };
}

function forget(state, who) {
  if (state.dropped) state.dropped = state.dropped.filter((id) => id !== who);
  if (state.regained) state.regained = Object.fromEntries(Object.entries(state.regained).filter(([id]) => id !== who));
}

/**
 * Whether a creature still has the free interaction of its turn for something else than a weapon,
 * such as a door (page 13). `state.handled` is who has used it so. What an attack brings on top is
 * for weapons only (page 177).
 */
export function freeHand(state, who) {
  if (state.handled === who) return false;
  return isCharacter(state, who) ? handsOf(state, who).left > 0 : state.regained?.[who]?.free ?? true;
}

/** Uses it. Then it can't draw a weapon with it any more. */
export function useFreeHand(state, who) {
  state.handled = who;
  if (isCharacter(state, who)) {
    const now = handsOf(state, who);
    setHands(state, who, { ...now, left: now.left - 1 });
  } else if (state.regained?.[who]) state.regained = { ...state.regained, [who]: { ...state.regained[who], free: false } };
}

/**
 * Whether a creature can make this attack or Grapple with what it has in hand, or can still take
 * up for it.
 */
export function holdsWeapon(state, who, action) {
  if (isCharacter(state, who)) return grip(state, who, action) !== null;
  const empty = state.dropped?.includes(who);
  const regained = state.regained?.[who];
  if (action.option || !(empty || regained) || !isWeapon(state, action.attack)) return true;
  if (empty) return false;
  return regained.free || regained.weapons.includes(action.attack);
}

/**
 * Whether a creature has the weapon that is this item in hand. As for an Opportunity Attack, one that it
 * can still draw this turn counts, because it could have ended its turn with that one.
 */
export function hasInHand(state, who, item) {
  // Before the fight, while everybody is still being put on the map.
  if (!memberOf(state, who)) return true;
  const line = viewOf(state, who).attacks.find((x) => x.item === item);
  return Boolean(line) && holdsWeapon(state, who, { attack: line.name, opportunity: true });
}

/**
 * Remembers what an attack was made with. `before` is the state it was made in, since it may have
 * changed what is asked here.
 */
export function useWeapon(state, action, before) {
  if (!['attack', 'unarmed', 'batter'].includes(action.type)) return;
  if (isCharacter(before, action.id)) {
    const after = grip(before, action.id, action);
    if (after) setHands(state, action.id, after);
    return;
  }
  const regained = action.type !== 'unarmed' && state.regained?.[action.id];
  if (!regained || regained.weapons.includes(action.attack) || !isWeapon(state, action.attack)) return;
  state.regained = { ...state.regained, [action.id]: { weapons: [...regained.weapons, action.attack], free: false } };
}

// --- a character's hands ----------------------------------------------------------------------------

/**
 * `held` is the weapons in hand, oldest first, or null while nothing says yet. `left` is how many
 * more times it can draw a weapon or put one away, and `fired` the Loading weapons it has fired in
 * this Attack action.
 */
const handsOf = (state, who) =>
  state.hands?.[who] ?? { held: state.settings['hands.start'] === 'empty' ? [] : null, left: 1, fired: [] };
const setHands = (state, who, { held, left, fired }) => {
  const hinders = isMonk(state, who) && otherWeapons(state, who, held).length > 0;
  state.hands = { ...state.hands, [who]: { held, left, fired, ...(hinders ? { hinders } : {}) } };
};

const isMonk = (state, who) => {
  const { build, state: now } = state.characters[memberOf(state, who).character];
  return engine.computePlaySheet(build, now, around(state).catalog).classes.some(({ class_id: id }) => id === 'monk');
};

/** Which of the weapons it holds aren't Monk weapons. */
export function otherWeapons(state, who, held = handsOf(state, who).held) {
  if (!held?.length) return [];
  const { attacks } = viewOf(state, who);
  return held.filter((name) => attacks.some((line) => line.name === name && line.weapon && !line.monk_weapon));
}

/** The state an attack is made in: a Monk has put away what hinders its Martial Arts, if it can. */
export function readyHands(state, action) {
  const hands = action.type === 'attack' && state.hands?.[action.id]?.hinders ? grip(state, action.id, action) : null;
  if (!hands) return state;
  const after = follow({ ...state }, state);
  setHands(after, action.id, hands);
  return after;
}

/** Whether an attack is part of the Attack action, on its turn or readied. */
function inAttackAction(state, who, { opportunity, granted, bonus, cleave, horde, light_extra: light }, line) {
  if (light) return line?.mastery === 'Nick' && !memberOf(state, who).nick_used;
  return !opportunity && !granted && !bonus && !cleave && !horde;
}

/** The hands that don't hold a weapon: a Shield's, and one for each creature it has Grappled. */
function handsTaken(state, who) {
  const grappled = state.encounter.effects.filter(({ condition, source }) => condition === 'grappled' && source === who);
  return (carriesShield(state, who) ? 1 : 0) + grappled.length;
}

/** Whether a character wears a Shield. */
export function carriesShield(state, who) {
  const { character } = memberOf(state, who);
  // In the form of a Beast its gear is part of the form.
  if (character === null || shapeOf(state, who)) return false;
  const { armor, magic_items: magic } = around(state).catalog;
  const { inventory, active } = state.characters[character].state;
  // An Animated Shield hovers beside whoever has let go of it (page 209).
  return inventory.some(({ id, item, base, equipped }) => equipped && (armor[item] ?? armor[base])?.category === 'shield'
    && !(magic[item]?.grants.toggles.some((toggle) => active.includes(`item:${id}:${toggle.id}`))));
}

const count = (list, name) => list.filter((x) => x === name).length;

/**
 * The attacks with a Light weapon after which Nick gives one more with another weapon that this
 * character has, or can still draw (pages 89 and 90): the name of the first, and of the one with Nick.
 * Once that extra attack is there to take, it is an option like any other, and isn't in here.
 */
export function nicksAfter(state, who) {
  const me = memberOf(state, who);
  if (me.character === null || me.light_extra_used) return [];
  const { attacks } = viewOf(state, who);
  const light = attacks.filter((line) => line.weapon && line.kind === 'melee' && !line.granted_only && line.properties.includes('light'));
  const copies = (name) => light.filter((line) => line.name === name).length;
  const isThere = (name) => me.light_attacks.some((one) => one !== name || copies(name) > 1);
  const nicks = [...new Set(light.filter(({ mastery }) => mastery === 'Nick').map(({ name }) => name))].filter((name) => !isThere(name));
  if (!nicks.length) return [];
  return [...new Set(light.map(({ name }) => name))].flatMap((first) => {
    const now = grip(state, who, { type: 'attack', id: who, attack: first });
    if (!now) return [];
    const made = [...me.light_attacks, first];
    return nicks.filter((nick) => (nick !== first || copies(nick) > 1) && grip(state, who, { type: 'attack', id: who, attack: nick, light_extra: true }, now, made))
      .map((nick) => ({ first, nick }));
  });
}

/**
 * A character's hands after an attack or a Grapple, or null when it can't be done. `now` is what it
 * holds before that, and `made` the attacks with Light weapons that it has made this turn.
 */
function grip(state, who, action, now = handsOf(state, who), made = memberOf(state, who).light_attacks) {
  const lines = action.attack === undefined ? [] : viewOf(state, who).attacks.filter(({ name, weapon }) => weapon && name === action.attack);
  const [line] = lines;
  const part = inAttackAction(state, who, action, line);
  const left = now.left + (part ? 1 : 0);
  const taken = handsTaken(state, who);
  /** Puts away the oldest of `others` until there is room for them. */
  const fit = (others, room) => others.slice(Math.max(0, others.length - Math.max(0, room)));

  if (action.option === 'grapple') {
    if (taken > 1) return null;
    const held = now.held && fit(now.held, 1 - taken);
    const cost = held ? now.held.length - held.length : 0;
    return cost > left ? null : { ...now, held, left: left - cost };
  }
  if (!line) {
    const others = now.hinders && part ? otherWeapons(state, who) : [];
    return others.length && others.length <= left ? { ...now, held: now.held.filter((name) => !others.includes(name)), left: left - others.length } : { ...now, left };
  }
  if (state.dropped?.includes(who)) return null;

  const has = (property) => line.properties.includes(property);
  // Another attack of the same Attack action, with a weapon that has to be loaded again.
  const goesOn = part && !action.reaction && memberOf(state, who).attacks_left > 0;
  if (has('loading') && goesOn && now.fired.includes(line.name)) return null;
  const both = action.two_handed || has('two-handed');
  const loads = has('ammunition') && !both;
  const room = (both ? 1 : 2) - (both && taken ? 2 : taken) - (loads ? 1 : 0);
  // The extra attack of the Light property needs a second weapon, which can have the same name.
  const alike = action.light_extra && made.every((name) => name === line.name) ? 2 : 1;
  if (room < alike) return null;

  const start = now.held ?? [line.name];
  const drawn = Math.max(0, alike - count(start, line.name));
  const others = [...start];
  for (let i = 0; i < alike - drawn; i++) others.splice(others.indexOf(line.name), 1);
  const thrown = action.thrown || (line.kind === 'ranged' && has('thrown'));
  const costOf = (rest) => (thrown ? 0 : drawn) + others.length - rest.length;
  let kept = fit(others, room - alike);
  if (now.hinders && part && line.monk_weapon) {
    const hindering = otherWeapons(state, who);
    const free = kept.filter((name) => !hindering.includes(name));
    if (costOf(free) <= left) kept = free;
  }
  const cost = costOf(kept);
  if (cost > left) return null;
  return {
    held: [...kept, ...Array(thrown && !line.returns ? alike - 1 : alike).fill(line.name)],
    left: left - cost,
    fired: part && !action.reaction ? [...(goesOn ? now.fired : []), ...(has('loading') ? [line.name] : [])] : now.fired,
  };
}

/**
 * A stat block names a weapon it holds after one in the weapons table ("Ritual Sickle"), or after
 * another kind, such as a Sword, a Bow or a Harpoon (the Cultist Fanatic's Pact Blade). Claws and teeth are neither. The Gear entry can't
 * tell, because it leaves out equipment that is supernatural or highly specialized (page 255).
 */
function isWeapon(state, attack) {
  return engine.namesWeapon(around(state).catalog, attack);
}
