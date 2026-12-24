// P19: the Ready action (src/rules/ready.js). Page numbers are from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builder, encounterCombatant } from '../../engine/dist/index.js';
import { squareName } from '../../src/core/grid.js';
import { readableLog } from '../../src/log/readable.js';
import { applyOption, legalOptions, restoreFight, whoDecides, whyNot } from '../../src/rules/fight.js';
import { calmly, changed, content, endTurn, fight, frozen, onTurnOf, withDice, withDiceIn } from './arena.js';

const get = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const at = (state, id) => squareName(get(state, id).position);
const only = (events, type) => events.filter((e) => e.type === type);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const pick = (state, id) => {
  const found = legalOptions(state).find((o) => o.id === id);
  if (!found) throw new Error(`"${id}" isn't an option. The options are: ${ids(state).join(', ')}`);
  return found;
};
const take = (state, id) => applyOption(state, pick(state, id));
/** An option to Ready, with another trigger. */
const ready = (state, id, trigger) => {
  const option = structuredClone(pick(state, `ready:${id}`));
  if (trigger) option.action.trigger = trigger;
  return applyOption(state, option);
};
/** The first creature readies something, and then it is the other one's turn. */
const waiting = (left, right, id, trigger, set) => {
  const [who, next] = [left[0], right[0]].map((text) => text.split(' ')[0]);
  const readied = ready(onTurnOf(fight(left, right), who, set), id, trigger).state;
  return onTurnOf(readied, next);
};
const slots = (state, id) => state.characters[id].state.spell_slots_spent;

// --- an attack --------------------------------------------------------------------------------------

test('a readied attack goes off on its trigger and uses the Reaction (p. 186)', () => {
  const state = waiting(['fighter C3'], ['berserker H3'], 'Greatsword');
  assert.equal(get(state, 'fighter').used.action, true);
  const asked = take(frozen(state), 'move:D3').state;
  assert.equal(whoDecides(asked), 'fighter');
  assert.equal(at(asked, 'berserker'), 'D3', 'right after the trigger finishes');
  assert.deepEqual(ids(asked), ['ready:berserker:Greatsword', 'decline']);
  const hp = get(asked, 'berserker').hp;
  const { state: after, events } = take(withDice(asked, [20, 15], [6, 1], [6, 1]), 'ready:berserker:Greatsword');
  assert.deepEqual(only(events, 'attack').map(({ who, target, hit }) => [who, target, hit]), [['fighter', 'berserker', true]]);
  assert.ok(get(after, 'berserker').hp < hp);
  assert.equal(get(after, 'fighter').used.reaction, true);
  assert.equal(get(after, 'fighter').readied, null);
  assert.equal(whoDecides(after), 'berserker');
});

test('the trigger can be ignored, and what is readied stays for later', () => {
  const asked = take(waiting(['fighter C3'], ['bandit H3'], 'Greatsword'), 'move:D3').state;
  const no = take(asked, 'decline').state;
  assert.equal(get(no, 'fighter').used.reaction, false);
  assert.ok(get(no, 'fighter').readied);
  // Moving out of reach and back in sets it off again. Leaving also provokes.
  const back = calmly(no, pick(no, 'move:E3')).state;
  assert.equal(whoDecides(take(back, 'move:D3').state), 'fighter');
});

test('without the trigger nothing is asked, and it is lost at the start of its next turn', () => {
  const state = waiting(['fighter C3'], ['bandit H3'], 'Greatsword');
  const near = take(state, 'move:E3').state;
  assert.equal(whoDecides(near), 'bandit', 'E3 is out of reach');
  const next = endTurn(near).state;
  assert.equal(whoDecides(next), 'fighter');
  assert.equal(get(next, 'fighter').readied, null);
});

test('it needs the Reaction, and a creature that can take one', () => {
  const state = waiting(['fighter C3'], ['bandit H3'], 'Greatsword');
  for (const change of [(c) => { c.used.reaction = true; }, (c) => { c.conditions.push('incapacitated'); }]) {
    const stopped = changed(state, (copy, find) => change(find('fighter')));
    // The characters' conditions are kept with the character.
    if (change.toString().includes('incapacitated')) stopped.characters.fighter = { ...stopped.characters.fighter, state: { ...stopped.characters.fighter.state, conditions: ['incapacitated'] } };
    assert.equal(whoDecides(take(stopped, 'move:D3').state), 'bandit');
  }
});

test('Ready takes the action, and only an action', () => {
  const state = onTurnOf(fight(['fighter C3'], ['bandit H3']), 'fighter');
  const { state: after, events } = ready(state, 'Greatsword');
  assert.ok(!ids(after).some((id) => id.startsWith('ready:') || id.startsWith('attack:')));
  assert.match(readableLog([...state.opening, ...events]), /Ready: Greatsword, when an enemy comes where it can be reached/);
  // Ours to refuse: another's action, a target chosen too early, a trigger that isn't one.
  const option = pick(state, 'ready:Greatsword');
  const refused = (change) => {
    const copy = structuredClone(option);
    change(copy.action);
    return whyNot(state, copy)[0] ?? 'nothing';
  };
  assert.match(refused((a) => { a.action.id = 'bandit'; }), /its own action/);
  assert.match(refused((a) => { a.action.target = 'bandit'; }), /can't set "target"/);
  assert.match(refused((a) => { a.trigger = { on: 'boredom' }; }), /A trigger is one of/);
  assert.match(refused((a) => { a.trigger = { on: 'near' }; }), /needs "feet"/);
  assert.match(refused((a) => { a.action.attack = 'Excalibur'; }), /no attack called/);
});

test('a character with Extra Attack readies one attack, because that is for its own turn (p. 48)', () => {
  let build = content.characters.get('fighter');
  for (let level = 4; level <= 5; level++) build = builder.levelUp(build, content.catalog, 'fighter').build;
  const from = { ...content, characters: new Map([...content.characters, ['veteran', build]]) };
  const start = onTurnOf(fight(['veteran C3'], ['bandit H3'], { from }), 'veteran', () => {}, from);
  assert.equal(encounterCombatant(start.encounter, 'veteran', { catalog: content.catalog, characters: start.characters }).attacks_per_action, 2);
  const readied = onTurnOf(ready(start, 'Greatsword').state, 'bandit', () => {}, from);
  // It misses, and keeps its Heroic Inspiration.
  const missed = take(withDiceIn(from, take(readied, 'move:D3').state, [20, 2]), 'ready:bandit:Greatsword').state;
  const after = take(missed, 'decline').state;
  assert.equal(whoDecides(after), 'bandit');
});

const captain = (more = [], set) => {
  const [who, ...rest] = ['bandit-captain C3', 'fighter D3', ...more];
  const readied = ready(onTurnOf(fight([who], [...rest, 'berserker H3']), 'bandit-captain', set), 'Scimitar', { on: 'near', feet: 5 }).state;
  return take(onTurnOf(readied, 'berserker'), 'move:D4').state;
};

test('a stat block\'s creature makes its whole Multiattack with one Reaction (D59)', () => {
  const option = pick(onTurnOf(fight(['bandit-captain C3'], ['fighter D3']), 'bandit-captain'), 'ready:Scimitar');
  assert.match(option.label, /^Ready: Multiattack, starting with Scimitar/);
  const asked = captain();
  assert.equal(whoDecides(asked), 'bandit-captain');
  const one = take(withDice(asked, [20, 2]), 'ready:berserker:Scimitar').state;
  assert.equal(get(one, 'bandit-captain').used.reaction, true);
  assert.equal(whoDecides(one), 'bandit-captain');
  // It can choose another target and another of its attacks, as on its own turn.
  assert.deepEqual(ids(one).toSorted(), ['decline', 'ready-again:berserker:Pistol', 'ready-again:berserker:Scimitar', 'ready-again:fighter:Pistol', 'ready-again:fighter:Scimitar']);
  const two = take(withDice(restoreFight(JSON.parse(JSON.stringify(one)), content), [20, 2]), 'ready-again:fighter:Scimitar');
  assert.deepEqual(only(two.events, 'attack').map(({ target }) => target), ['fighter']);
  assert.equal(whoDecides(two.state), 'berserker', 'two attacks are all it has');
});

test('it can stop halfway, and then nothing is left of it', () => {
  const one = take(withDice(captain(), [20, 2]), 'ready:berserker:Scimitar').state;
  const stopped = take(one, 'decline').state;
  assert.equal(whoDecides(stopped), 'berserker');
  // Not even with another Reaction.
  const fresh = changed(stopped, (_, c) => { c('berserker').moved = 0; c('bandit-captain').used.reaction = false; });
  const away = calmly(fresh, pick(fresh, 'move:F4')).state;
  assert.equal(whoDecides(take(away, 'move:D4').state), 'berserker');
});

test('the setting ready.attacks can keep it at one attack', () => {
  const one = take(withDice(captain([], (copy) => { copy.settings['ready.attacks'] = 'one'; }), [20, 2]), 'ready:berserker:Scimitar').state;
  assert.equal(whoDecides(one), 'berserker');
});

test('a bow waits for someone to come into range or into sight', () => {
  // The Light Crossbow reaches 320 feet, so in the open the trigger is another one.
  const near = waiting(['bandit C3'], ['fighter K3'], 'Light Crossbow', { on: 'near', feet: 30 });
  assert.equal(whoDecides(take(near, 'move:J3').state), 'fighter');
  assert.deepEqual(ids(take(near, 'move:I3').state), ['ready:fighter:Light Crossbow', 'decline']);
});

// --- other triggers ---------------------------------------------------------------------------------

test('it can wait for an enemy to attack, for one creature, or for a turn to end', () => {
  const attacked = (trigger) => {
    const state = waiting(['fighter C3', 'cleric E3'], ['bandit D3'], 'Greatsword', trigger);
    return applyOption(withDice(state, [20, 2]), legalOptions(state).find((o) => o.kind === 'attack' && o.action.attack === 'Scimitar' && o.target === 'cleric'));
  };
  const { state, events } = attacked({ on: 'attacks' });
  assert.equal(only(events, 'attack').length, 1, 'the attack is finished first');
  assert.deepEqual(ids(state), ['ready-acted:bandit:Greatsword', 'decline']);
  assert.equal(whoDecides(attacked({ on: 'attacks', of: 'cleric' }).state), 'bandit');
  assert.equal(whoDecides(attacked({ on: 'casts' }).state), 'bandit');

  const ending = waiting(['fighter C3'], ['bandit D3'], 'Greatsword', { on: 'turn_ends', of: 'bandit' });
  assert.deepEqual(ids(endTurn(ending).state), ['ready-turn_ends:bandit:Greatsword', 'decline']);
});

test('a readied attack can end the fight', () => {
  const state = waiting(['fighter C3'], ['bandit H3'], 'Greatsword');
  const weak = changed(state, (copy, find) => { find('bandit').hp = 1; });
  const asked = take(weak, 'move:D3').state;
  const { state: over, events } = take(withDice(asked, [20, 19], [6, 3], [6, 3]), 'ready:bandit:Greatsword');
  assert.equal(over.over.winner, 'left');
  assert.equal(events.at(-1).type, 'end');
});

// --- a spell ----------------------------------------------------------------------------------------

test('a readied spell uses its slot at once and needs Concentration (p. 186)', () => {
  const before = onTurnOf(fight(['comparison-cleric C3'], ['berserker M3']), 'comparison-cleric');
  const { state } = ready(before, 'guiding-bolt', { on: 'near', feet: 30 });
  assert.notDeepEqual(slots(state, 'comparison-cleric'), slots(before, 'comparison-cleric'));
  assert.equal(state.characters['comparison-cleric'].state.concentration, 'Guiding Bolt');
  const asked = take(onTurnOf(state, 'berserker'), 'move:I3').state;
  const { state: after, events } = take(withDice(asked, [20, 15], [6, 1], [6, 1], [6, 1], [6, 1]), 'ready:berserker:Guiding Bolt');
  assert.equal(only(events, 'attack')[0].hit, true);
  assert.deepEqual(slots(after, 'comparison-cleric'), slots(state, 'comparison-cleric'), 'the slot was spent before');
  assert.equal(after.characters['comparison-cleric'].state.concentration, null);
  assert.equal(get(after, 'comparison-cleric').used.reaction, true);
});

test('when the Concentration breaks, the readied spell is gone and so is the slot', () => {
  const before = onTurnOf(fight(['comparison-cleric C3'], ['bandit D3']), 'comparison-cleric');
  const { state } = ready(before, 'guiding-bolt', { on: 'turn_ends', of: 'bandit' });
  const hurt = onTurnOf(state, 'bandit');
  const scimitar = legalOptions(hurt).find((o) => o.kind === 'attack' && o.action.attack === 'Scimitar');
  // It hits, and the Constitution save rolls a 1.
  let { state: after } = applyOption(withDice(hurt, [20, 19], [6, 3], [20, 1]), scimitar);
  // A Human could roll it again with Heroic Inspiration.
  while (after.encounter.pending) after = take(after, 'decline').state;
  assert.equal(after.characters['comparison-cleric'].state.concentration, null);
  assert.equal(get(after, 'comparison-cleric').readied, null);
  assert.equal(whoDecides(endTurn(after).state), 'comparison-cleric');
  assert.notDeepEqual(slots(after, 'comparison-cleric'), slots(before, 'comparison-cleric'));
});

test('a spell with a longer or shorter casting time can\'t be readied', () => {
  const state = onTurnOf(fight(['cleric C3'], ['bandit D3']), 'cleric');
  assert.ok(!ids(state).includes('ready:healing-word'));
  assert.match(whyNot(state, { action: { type: 'ready', id: 'cleric', trigger: { on: 'attacks' }, action: { type: 'cast', id: 'cleric', spell: 'healing-word' } } })[0], /./);
});

// --- a move -----------------------------------------------------------------------------------------

test('a readied move goes up to its Speed, and can provoke (p. 186)', () => {
  const state = waiting(['bandit C3'], ['fighter H3'], 'move');
  const asked = take(state, 'move:D3').state;
  assert.equal(whoDecides(asked), 'bandit');
  const places = legalOptions(asked);
  assert.ok(places.some(({ id }) => id === 'ready:C9'), '30 feet');
  assert.ok(!places.some(({ id }) => id === 'ready:C10'));
  const away = take(asked, 'ready:C9').state;
  assert.equal(whoDecides(away), 'fighter', 'it leaves the reach of someone who can react');
  const { state: after, events } = take(away, 'decline');
  assert.equal(at(after, 'bandit'), 'C9');
  const steps = [...take(asked, 'ready:C9').events, ...events];
  assert.equal(only(steps, 'move').reduce((sum, { feet }) => sum + feet, 0), 30);
  assert.equal(get(after, 'bandit').used.reaction, true);
  assert.equal(get(after, 'bandit').moved, 0, 'not part of its own turn\'s movement');
  assert.equal(whoDecides(after), 'fighter');
});

test('an option to Ready survives a save, and the same seed gives the same fight', () => {
  const state = waiting(['fighter C3'], ['bandit H3'], 'Greatsword');
  const saved = restoreFight(JSON.parse(JSON.stringify(state)), content);
  const [one, two] = [state, saved].map((s) => take(take(s, 'move:D3').state, 'ready:bandit:Greatsword'));
  assert.deepEqual(one.events, two.events);
});
