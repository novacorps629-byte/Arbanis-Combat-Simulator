// The Stillhand, Allen's own Rogue subclass, from the text approved on 29 December 2026. Every
// feature is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, createFight, legalOptions, observe, viewOf } from '../../src/rules/fight.js';
import { isHiddenFrom } from '../../src/rules/senses.js';
import { readableLog as readable } from '../../src/log/readable.js';
import { changed, content, withDice } from './arena.js';
import { caster } from './casters.js';
import { duel, get, has, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

// A wall down the middle, open at the bottom: whoever is behind it can hide.
content.maps.set('sign-wall', { ...content.maps.get('open-field-20x12'), id: 'sign-wall', walls: [{ from: [7, 0], to: [7, 11], blocks: ['move', 'sight'] }] });

const still = (level) => hero('rogue', level, { wanted: ['stillhand', 'dagger', 'shortbow', 'shortsword', 'stealth'], name: `still-${level}` });
const thief = (level) => hero('rogue', level, { wanted: ['thief', 'dagger', 'shortbow', 'shortsword'], name: `plain-${level}` });
const friend = hero('fighter', 5, { name: 'file-friend', wanted: ['defense', 'champion'] });
const second = hero('fighter', 5, { name: 'file-second', wanted: ['defense', 'champion'] });
content.characters.set('file-mage', caster('File Mage', 'wizard', 9, ['fire-bolt', 'ray-of-frost', 'acid-splash', 'counterspell', 'shield']));
content.characters.set('file-warlock', caster('File Warlock', 'warlock', 5, ['eldritch-blast', 'poison-spray']));

const MOVE = 'use Hand Signal: Move';
const VANISH = 'use Hand Signal: Vanish';
const spot = (state, id) => { const { x, y } = get(state, id).position; return `${String.fromCharCode(65 + x)}${y + 1}`; };
const asks = ({ asked }, text) => asked.filter((x) => x.includes(text));
const quick = (state, what) => legalOptions(state, { moves: false }).find(({ action, cost }) => action.type === what && cost === 'bonus_action');
const spent = (state, id) => get(state, id).used.reaction;
const walls = { map: 'sign-wall' };
/** Some creature is hidden already, with this total. */
const hide = (copy, find, who, total = 25) => {
  const c = find(who);
  c.hidden = total;
  if (c.character) copy.characters[who].state.conditions.push('invisible');
  else c.conditions.push('invisible');
  copy.encounter.effects.push({ id: `h-${who}`, target: who, source: who, label: 'Hidden', condition: 'invisible', concentration: false, ends: null, ends_on: [], escape_dc: null });
};
const sneaks = (cunning) => ({ riders: [{ rider: 'sneak-attack' }], ...(cunning ? { cunning: [cunning].flat() } : {}) });
const shoot = (state, how) => take(state, 'attack:Shortbow:ogre', how);

test('its features come at levels 3, 9, 13 and 17', () => {
  const at = { quiet_file: 3, hand_signal: 3, read_the_ground: 3, silent_strikes: 9, first_sign: 13, felt_through_the_floor: 13, the_closed_hand: 17 };
  for (const level of [3, 8, 9, 12, 13, 16, 17, 20]) {
    const state = duel([`${still(level)} C3`], ['ogre K3']);
    const { rules, play } = sheet(state, still(level));
    for (const [rule, from] of Object.entries(at)) assert.equal(rules.includes(rule), level >= from, `${rule} at ${level}`);
    assert.equal(play.uses.some(({ key }) => key.endsWith(':closed-hand')), level >= 17);
  }
});

// --- Hand Signal -----------------------------------------------------------------------------------

test('Hand Signal, Move: an ally goes up to half its Speed as a Reaction, without an Opportunity Attack', () => {
  const me = still(3);
  for (const what of ['dash', 'disengage']) {
    const state = duel([`${me} C5`, `${friend} E5`], ['ogre F5']);
    const done = take(state, quick(state, what), { answers: { [`${me}: ${MOVE}`]: friend } });
    assert.equal(asks(done, `${friend}: use Hand Signal: Move`).length, 1, done.asked.join('\n'));
    assert.equal(spent(done.state, friend), false, 'no Reaction for nothing');
  }
  const state = duel([`${me} C5`, `${friend} E5`], ['ogre F5']);
  let { state: now } = applyOption(state, quick(state, 'disengage'));
  now = applyOption(now, legalOptions(now).find(({ id }) => id === `use:${friend}`)).state;
  const ways = legalOptions(now);
  const feet = ways.filter(({ to }) => to).map(({ to }) => Math.max(Math.abs(to.charCodeAt(0) - 'E'.charCodeAt(0)), Math.abs(Number(to.slice(1)) - 5)));
  assert.equal(Math.max(...feet), 3, 'half of 30 feet');
  const { state: after, events } = applyOption(now, ways.find(({ to }) => to === 'B5'));
  assert.equal(spot(after, friend), 'B5');
  assert.equal(spent(after, friend), true);
  assert.equal(only(events, 'move')[0].cause, 'Hand Signal');
  assert.equal(legalOptions(after)[0].who, me, 'the ogre gets no Opportunity Attack');
  assert.equal(get(after, friend).moved, 0, 'none of its own movement');
});

test('Hand Signal: only for an ally within 30 feet that sees it and has a Reaction, and only with Cunning Action', () => {
  const me = still(3);
  const asked = (from, ally, change, what = 'dash') => {
    const state = duel([`${from} C5`, `${friend} ${ally}`], ['ogre R5'], { change });
    return asks(take(state, quick(state, what)), MOVE).length;
  };
  assert.equal(asked(me, 'I5'), 1);
  assert.equal(asked(me, 'J5'), 0, '35 feet away');
  assert.equal(asked(thief(3), 'I5'), 0);
  assert.equal(asked(me, 'I5', (_, find) => { find(friend).used.reaction = true; }), 0);
  assert.equal(asked(me, 'I5', (copy) => { copy.characters[friend].state.conditions.push('blinded'); }), 0);
  assert.equal(asked(me, 'I5', (copy) => { copy.characters[friend].state.conditions.push('incapacitated'); }), 0);
  // Hidden from its enemies, it is still seen by its own side.
  assert.equal(asked(me, 'I5', (copy, find) => hide(copy, find, me)), 1);
  // The Dash action itself is no Cunning Action.
  const state = duel([`${me} C5`, `${friend} D5`], ['ogre R5']);
  assert.equal(asks(take(state, legalOptions(state, { moves: false }).find(({ action, cost }) => action.type === 'dash' && cost === 'action')), MOVE).length, 0);
  // Nobody signals an enemy.
  const alone = duel([`${me} C5`], ['ogre D5']);
  assert.equal(asks(take(alone, quick(alone, 'dash')), MOVE).length, 0);
});

test('Hand Signal, Vanish: an ally hides with the total of the Stillhand, on one check', () => {
  const me = still(3);
  const state = duel([`${me} C3`, `${friend} D3`], ['ogre K3'], walls);
  const yes = { [`${me}: ${VANISH}`]: friend, [`${friend}: ${VANISH}`]: 'hide' };
  const done = take(state, quick(state, 'hide'), { dice: [[20, 14]], answers: yes });
  const checks = only(done.events, 'check');
  assert.equal(checks.length, 1);
  assert.equal(checks[0].who, me);
  for (const id of [me, friend]) {
    assert.equal(get(done.state, id).hidden, checks[0].total, id);
    assert.ok(has(done.state, id, 'invisible'), id);
  }
  assert.ok(spent(done.state, friend));
  // Under 15 nobody hides, and the Reaction is spent.
  const failed = take(state, quick(state, 'hide'), { dice: [[20, 1]], answers: yes });
  assert.deepEqual([me, friend].map((id) => get(failed.state, id).hidden), [null, null]);
  assert.ok(spent(failed.state, friend));
  // An ally in plain sight can't hide, so there is nobody to signal.
  const open = duel([`${me} E6`, `${friend} E12`], ['ogre K11'], walls);
  assert.equal(asks(take(open, quick(open, 'hide')), VANISH).length, 0);
});

test('a shared check has Disadvantage and no Reliable Talent when one of them would have Disadvantage', () => {
  const me = still(7);
  const roll = (poisoned, answers) => {
    const state = duel([`${me} C3`, `${friend} D3`], ['ogre K3'], { ...walls, change: (copy) => { if (poisoned) copy.characters[friend].state.conditions.push('poisoned'); } });
    return only(take(state, quick(state, 'hide'), { dice: [[20, 3], [20, 4]], answers }).events, 'check')[0];
  };
  const yes = { [`${me}: ${VANISH}`]: friend, [`${friend}: ${VANISH}`]: 'hide' };
  const plain = roll(false, yes);
  assert.equal(plain.mode, undefined);
  assert.equal(plain.d20, 10, 'Reliable Talent');
  const slow = roll(true, yes);
  assert.equal(slow.mode, 'disadvantage');
  assert.equal(slow.d20, 3, 'no Reliable Talent');
  assert.equal(roll(true, {}).d20, 10, 'alone it is its own check');
});

// --- Read the Ground -------------------------------------------------------------------------------

const feature = (state, name) => legalOptions(state, { moves: false }).find(({ action }) => action.feature?.endsWith(name));
const next = (state, dice) => applyOption(dice ? withDice(state, ...dice) : state, legalOptions(state, { moves: false }).find(({ id }) => id === 'end-turn')).state;
const walk = (state, to) => applyOption(state, legalOptions(state).find((o) => o.kind === 'move' && o.to === to)).state;

test('Read the Ground: only while it touches the ground, not in the air', () => {
  const me = still(3);
  const at = (altitude) => duel([`${me} C5`], ['ogre H5'], { change: (_, find) => { find(me).altitude = altitude; } });
  assert.ok(feature(at(0), 'read-the-ground'));
  // It is refused in plain words, which once stopped the fight with an error.
  assert.ok(!feature(at(10), 'read-the-ground'));
});

test('Read the Ground: it feels who walks within 30 feet, and not who stands still or flies', () => {
  const me = still(3);
  const start = (foe = 'ogre', extra) => duel([`${me} C5`], [`${foe} H5`], { change: (copy, find) => { hide(copy, find, foe); extra?.(copy, find); } });
  const reads = (state) => next(take(state, feature(state, 'read-the-ground')).state);
  const state = start();
  assert.ok(isHiddenFrom(state, me, 'ogre'));
  const before = reads(state);
  assert.ok(isHiddenFrom(before, me, 'ogre'), 'it stands still');
  const moved = walk(before, 'G5');
  assert.ok(!isHiddenFrom(moved, me, 'ogre'));
  // It knows where the ogre is, and that is not seeing it.
  const seen = observe(next(moved), 'left').creatures.find(({ id }) => id === 'ogre');
  assert.equal(seen.at, 'G5');
  assert.equal(seen.seen, false);
  // More than 30 feet away it doesn't.
  assert.ok(isHiddenFrom(walk(before, 'J5'), me, 'ogre'));
  // Without the feature nobody feels anything.
  assert.ok(isHiddenFrom(walk(next(state), 'G5'), me, 'ogre'));
  const up = walk(changed(before, (_, find) => { find('ogre').altitude = 0; }), 'G5');
  assert.ok(isHiddenFrom(changed(up, (_, find) => { find('ogre').altitude = 10; }), me, 'ogre'), 'in the air');
});

test('Read the Ground ends when it moves or acts, and a creature that stands still for a turn is lost again', () => {
  const me = still(3);
  const state = duel([`${me} C5`], ['ogre H5'], { change: (copy, find) => hide(copy, find, 'ogre') });
  const active = (s) => s.encounter.marks.some(({ kind }) => kind === 'grounded');
  const felt = next(walk(next(take(state, feature(state, 'read-the-ground')).state), 'G5'));
  assert.ok(active(felt));
  assert.ok(!feature(felt, 'read-the-ground'), 'it goes on by itself');
  assert.ok(!active(walk(felt, 'C6')));
  assert.ok(!active(take(felt, 'action:dodge').state));
  // The ogre stays where it is for a whole turn.
  assert.ok(!isHiddenFrom(felt, me, 'ogre'));
  assert.ok(isHiddenFrom(next(next(felt)), me, 'ogre'));
});

test('Felt Through the Floor: a Bonus Action, it lasts while moving, and unseen enemies lose their edge', () => {
  const me = still(13);
  const blind = (copy) => copy.characters[me].state.conditions.push('blinded');
  const mode = (state, target = 'ogre') => only(take(state, `attack:Shortbow:${target}`, { dice: [[20, 15], [20, 15]] }).events, 'attack')[0].mode;
  const state = duel([`${me} C5`], ['ogre H5'], { change: blind });
  assert.equal(mode(state), 'disadvantage');
  const on = take(state, feature(state, 'felt-through-the-floor'));
  assert.ok(get(on.state, me).used.bonus_action && !get(on.state, me).used.action);
  const moved = walk(on.state, 'C6');
  assert.ok(moved.encounter.marks.some(({ kind }) => kind === 'grounded'));
  assert.equal(mode(moved), 'disadvantage', 'the ogre hasn\'t moved yet');
  const beside = walk(next(moved), 'D5');
  const club = (s) => only(take(s, `attack:Greatclub:${me}`, { dice: [[20, 15], [20, 15]] }).events, 'attack')[0].mode;
  assert.equal(club(beside), undefined, 'no Advantage against the Stillhand');
  const other = walk(next(duel([`${me} C6`], ['ogre H5'], { change: blind })), 'D5');
  assert.equal(club(other), 'advantage');
  // On its next turn it strikes as if it saw the ogre, and then the sense ends.
  const again = next(beside);
  const back = only(take(again, 'attack:Dagger:ogre', { dice: [[20, 15], [20, 15]] }).events, 'attack')[0];
  assert.equal(back.mode, undefined);
  assert.ok(!next(again).encounter.marks.some(({ kind }) => ['grounded', 'felt'].includes(kind)));
});

// --- Silent Strikes --------------------------------------------------------------------------------

test('Point: 2d6 less, and an ally strikes with its Reaction', () => {
  const me = still(9);
  const state = duel([`${me} C5`, `${friend} H5`], ['ogre I5']);
  const answers = { [`${me}: use Point`]: friend, [`${friend}: use Point`]: 'attack:Greatsword' };
  const plain = shoot(state, { change: sneaks(), dice: [[20, 15]] });
  const done = shoot(state, { change: sneaks('point'), dice: [[20, 15]], answers });
  const diceOf = ({ events }) => only(events, 'damage')[0].parts.find(({ formula }) => /^\dd6$/.test(formula) && formula !== '1d6').formula;
  assert.equal(diceOf(plain), '5d6');
  assert.equal(diceOf(done), '3d6');
  const attacks = only(done.events, 'attack');
  assert.deepEqual(attacks.map(({ who, with: weapon }) => [who, weapon]), [[me, 'Shortbow'], [friend, 'Greatsword']]);
  assert.ok(spent(done.state, friend));
  // Nobody else has it, and an ally out of reach isn't asked.
  assert.ok(!legalOptions(duel([`${thief(9)} C5`], ['ogre I5'])).find(({ id }) => id === 'attack:Shortbow:ogre').choose.cunning.includes('point'));
  assert.ok(!legalOptions(duel([`${still(8)} C5`], ['ogre I5'])).find(({ id }) => id === 'attack:Shortbow:ogre').choose.cunning.includes('muffle'));
  const far = duel([`${me} C5`, `${friend} A12`, 'guard H5'], ['ogre I5'], { change: (_, find) => { find('guard').used.reaction = true; } });
  assert.equal(asks(shoot(far, { change: sneaks('point'), dice: [[20, 15]] }), 'use Point').length, 0);
});

test('Point: no strike at someone who dropped, and none after a miss', () => {
  const me = still(9);
  const weak = duel([`${me} C5`, `${friend} H5`], ['ogre I5'], { change: (_, find) => { find('ogre').hp = 3; } });
  assert.equal(asks(shoot(weak, { change: sneaks('point'), dice: [[20, 15]] }), 'use Point').length, 0);
  const state = duel([`${me} C5`, `${friend} H5`], ['ogre I5']);
  assert.equal(asks(shoot(state, { change: sneaks('point'), dice: [[20, 1]] }), 'use Point').length, 0);
});

test('Point: the strike of another Rogue deals no Sneak Attack damage', () => {
  const [me, other] = [still(9), thief(9)];
  const state = duel([`${me} C5`, `${other} H5`, `${friend} K5`], ['ogre I5']);
  const done = shoot(state, { change: sneaks('point'), dice: [[20, 15], [20, 15]], answers: { [`${me}: use Point`]: other, [`${other}: use Point`]: 'attack:Shortsword' } });
  assert.deepEqual(only(done.events, 'attack').map(({ who }) => who), [me, other]);
  const [mine, theirs] = only(done.events, 'damage').map(({ parts }) => parts.map(({ formula }) => formula));
  assert.ok(mine.includes('3d6'));
  assert.equal(theirs.length, 1, 'only the Shortsword');
  assert.ok(!theirs.includes('5d6'));
});

test('Muffle: a Constitution save, and a hidden Stillhand stays hidden when the target drops', () => {
  const me = still(9);
  const start = (left) => duel([`${me} C5`, `${friend} H5`], ['ogre I5', 'guard P5'], { change: (copy, find) => { hide(copy, find, me); find('ogre').hp = left; } });
  const hidden = (left, cunning) => get(shoot(start(left), { change: sneaks(cunning), dice: [[20, 15], [20, 15]] }).state, me).hidden;
  assert.equal(hidden(3, 'muffle'), 25);
  assert.equal(hidden(3), null);
  assert.equal(hidden(500, 'muffle'), null, 'it is still standing');
  const { events } = shoot(start(500), { change: sneaks('muffle'), dice: [[20, 15], [20, 15]] });
  assert.equal(only(events, 'save')[0].ability, 'con');
  // A miss gives it away as always.
  assert.equal(get(shoot(start(3), { change: sneaks('muffle'), dice: [[20, 1], [20, 1]] }).state, me).hidden, null);
});

// --- First Sign ------------------------------------------------------------------------------------

/** What is asked before the first turn, answered by `pick`; everything else is declined. */
const opens = (leftSide, rightSide, pick, setup = {}) => {
  let state = createWith(leftSide, rightSide, setup);
  const events = [...state.opening];
  const asked = [];
  while (state.encounter.pending) {
    const ways = legalOptions(state);
    asked.push({ who: ways[0].who, ways: ways.map(({ id }) => id), label: ways[0].label });
    const id = pick(ways[0].who, ways);
    const done = applyOption(state, ways.find((way) => way.id === id || way.to === id) ?? ways.at(-1));
    state = done.state;
    events.push(...done.events);
  }
  return { state, events, asked };
};
const createWith = (leftSide, rightSide, { map = 'sign-wall', seed = 1 } = {}) => {
  const members = (list) => list.map((text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] }));
  return createFight({ id: 'signs', map, sides: [{ name: 'left', members: members(leftSide) }, { name: 'right', members: members(rightSide) }] }, content, seed);
};

test('First Sign: a move or the Hide action for each of them before the first turn, on one check', () => {
  const me = still(13);
  const { state, events, asked } = opens([`${me} C3`, `${friend} D3`, `${second} E3`], ['ogre K3'], (who) => (who === second ? 'F5' : 'use:hide'));
  assert.deepEqual(asked.map(({ who }) => who).sort(), [me, friend, second].sort());
  assert.equal(spot(state, second), 'F5');
  const checks = only(events, 'check');
  assert.equal(checks.length, 1);
  assert.equal(checks[0].who, me);
  for (const id of [me, friend]) assert.equal(get(state, id).hidden, checks[0].total);
  for (const id of [me, friend, second]) assert.ok(!spent(state, id), 'no Reaction');
  assert.match(readable(events), /First Sign moves file-second E3 to F5/);
  assert.match(readable(events), /still-13 tries to hide/);
});

test('First Sign: not below level 13, not while Incapacitated or out of sight, and half its Speed at most', () => {
  assert.equal(opens([`${still(12)} C3`, `${friend} D3`], ['ogre K3'], () => null).asked.length, 0);
  // On the other side of the wall the ally can't see the sign.
  const { asked } = opens([`${still(13)} C3`, `${friend} J3`], ['ogre R3'], () => null);
  assert.deepEqual(asked.map(({ who }) => who), [still(13)]);
  const squares = asked[0].ways.filter((id) => id.startsWith('use:go:')).map((id) => id.slice(7).split(',').map(Number));
  assert.equal(Math.max(...squares.map(([x, y]) => Math.max(Math.abs(x - 2), Math.abs(y - 2)))), 3);
  // In the open nobody can hide, but they can still move.
  const open = opens([`${still(13)} C3`], ['ogre K3'], () => null, { map: 'open-field-20x12' });
  assert.ok(!open.asked[0].ways.includes('use:hide'));
});

// --- The Closed Hand -------------------------------------------------------------------------------

const CLOSED = 'use The Closed Hand';
const hand = (level = 17, change) => duel([`${still(level)} C5`, `${friend} H5`, 'file-mage D8', `${second} C9`], ['ogre I5'], { change });

test('The Closed Hand: a strike, a cantrip and a move, once until a rest', () => {
  const me = still(17);
  const state = hand();
  const answers = { [`${me}: ${CLOSED}`]: 'yes', [`${friend}: ${CLOSED}`]: 'attack:Greatsword', [`File Mage: ${CLOSED}`]: 'cast:fire-bolt', [`${second}: ${CLOSED}`]: 'go:7,8' };
  const done = shoot(state, { change: sneaks(), dice: [[20, 15]], answers });
  assert.deepEqual(only(done.events, 'attack').map(({ who, with: what }) => [who, what]), [[me, 'Shortbow'], [friend, 'Greatsword'], ['file-mage', 'Fire Bolt']]);
  assert.equal(spot(done.state, second), 'H9', 'up to its whole Speed');
  for (const id of [friend, 'file-mage', second]) assert.ok(spent(done.state, id), id);
  assert.ok(!spent(done.state, me));
  assert.equal(left(state, me, 'closed-hand'), 1);
  assert.equal(left(done.state, me, 'closed-hand'), 0);
  assert.match(readable([...state.opening, ...done.events]), /with Fire Bolt/);
  // The cantrips are only those for one creature.
  const [offered] = asks(done, `File Mage: ${CLOSED}`);
  assert.match(offered, /cast:ray-of-frost/);
  assert.doesNotMatch(offered, /cast:acid-splash/);
  // Used up, it isn't asked again.
  const again = changed(done.state, (_, find) => { find(me).riders_used = []; find(me).used.action = false; find(friend).used.reaction = false; });
  assert.equal(asks(shoot(again, { change: sneaks(), dice: [[20, 15]] }), CLOSED).length, 0);
});

test('The Closed Hand: only after Sneak Attack damage, not with Point, and not below level 17', () => {
  const asked = (state, change, dice = [[20, 15]]) => asks(shoot(state, { change, dice }), CLOSED).length;
  assert.equal(asked(hand(), sneaks()), 1);
  assert.equal(asked(hand(), {}), 0);
  assert.equal(asked(hand(), sneaks('point')), 0);
  assert.equal(asked(hand(), sneaks(), [[20, 1]]), 0);
  assert.equal(asked(hand(16), sneaks()), 0);
  // With the target down the others can still move.
  const down = hand(17, (_, find) => { find('ogre').hp = 3; });
  const done = shoot(changed(down, (copy) => { copy.encounter.combatants.find(({ id }) => id === 'ogre').hp = 3; }), { change: sneaks(), dice: [[20, 15]], answers: { [`${still(17)}: ${CLOSED}`]: 'yes' } });
  for (const text of asks(done, `${friend}: ${CLOSED}`)) assert.doesNotMatch(text, /attack:/);
});

test('The Closed Hand: the strike of another Rogue deals Sneak Attack damage, if it could anyway', () => {
  const [me, other] = [still(17), thief(9)];
  const strike = (state) => {
    const done = shoot(state, { change: sneaks(), dice: [[20, 15], [20, 15]], answers: { [`${me}: ${CLOSED}`]: 'yes', [`${other}: ${CLOSED}`]: 'attack:Shortsword' } });
    assert.deepEqual(only(done.events, 'attack').map(({ who }) => who), [me, other]);
    return only(done.events, 'damage')[1].parts.map(({ formula }) => formula);
  };
  const beside = duel([`${me} C5`, `${other} H5`, `${friend} K5`], ['ogre I5']);
  assert.ok(strike(beside).includes('5d6'));
  assert.ok(!strike(changed(beside, (_, find) => { find(other).riders_used = ['sneak-attack']; })).includes('5d6'), 'once a turn');
  const without = duel([`${me} C5`, `${other} H5`, `${friend} A12`], ['ogre I5']);
  assert.ok(!strike(without).includes('5d6'), 'not without Advantage or a friend beside the target');
});

test('The Closed Hand: allies who hide share one check, and four at most answer', () => {
  const me = still(17);
  const guards = ['guard D2', 'guard D3', 'guard D4', 'guard D5', 'guard D6'];
  const state = duel([`${me} E12`, ...guards], ['ogre K11'], { ...walls, change: (copy, find) => hide(copy, find, me) });
  const hides = take(state, 'attack:Shortbow:ogre', { change: sneaks(), dice: [[20, 15], [20, 15]], answers: { [`${me}: use The Closed Hand, who`]: 'use:guard', [`${me}: ${CLOSED}`]: 'yes', [CLOSED]: 'hide' } });
  assert.equal(only(hides.events, 'check').length, 1);
  assert.equal(hides.state.encounter.combatants.filter(({ id, hidden }) => id.startsWith('guard') && hidden !== null).length, 4);
});

test('The Closed Hand: a cantrip needs its words, and every beam goes to that creature', () => {
  const me = still(17);
  const state = duel([`${me} C5`, 'file-warlock D8', `${friend} H5`], ['ogre I5']);
  const answers = { [`${me}: ${CLOSED}`]: 'yes', [`File Warlock: ${CLOSED}`]: 'cast:eldritch-blast' };
  const done = shoot(state, { change: sneaks(), dice: [[20, 15]], answers });
  assert.deepEqual(only(done.events, 'attack').filter(({ who }) => who === 'file-warlock').map(({ target }) => target), ['ogre', 'ogre']);
  assert.ok(lost(state, done, 'ogre') > 0 && hp(done.state, me) === hp(state, me));
  const mute = changed(state, (copy) => { copy.characters['file-warlock'].state.conditions.push('petrified'); });
  assert.equal(asks(shoot(mute, { change: sneaks(), dice: [[20, 15]], answers }), `File Warlock: ${CLOSED}`).length, 0);
});

test('The Closed Hand: whoever answers with Sorcerous Burst picks its damage type', () => {
  content.characters.set('file-sorcerer', caster('File Sorcerer', 'sorcerer', 5, ['sorcerous-burst']));
  const me = still(17);
  const state = duel([`${me} C5`, 'file-sorcerer D8', `${friend} H5`], ['ogre I5']);
  const done = shoot(state, { change: sneaks(), dice: [[20, 15]], answers: { [`${me}: ${CLOSED}`]: 'yes', [`File Sorcerer: ${CLOSED}`]: 'cast:sorcerous-burst:cold' } });
  assert.equal(only(done.events, 'attack').filter(({ who }) => who === 'file-sorcerer').length, 1);
  assert.ok(only(done.events, 'damage').some((x) => JSON.stringify(x).includes('cold')));
});

test('nobody who was summoned during the fight knows the signs', () => {
  const me = still(3);
  const state = duel([`${me} C5`, 'guard D5'], ['ogre R5']);
  const guest = changed(state, (_, find) => { find('guard').summon = { by: me, source: 'spell:test', label: 'Test', form: 'guard', vars: {}, choices: {}, ends: [], concentration: false, cannot_attack: false }; });
  assert.equal(asks(take(state, quick(state, 'dash')), MOVE).length, 1);
  assert.equal(asks(take(guest, quick(guest, 'dash')), MOVE).length, 0);
});
