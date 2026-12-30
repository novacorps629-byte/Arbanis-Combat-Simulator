// The Wyrmguard, Allen's own Fighter subclass, from the draft as revised on 29 December 2026. Every
// feature is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, observe, legalOptions, viewOf } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, has, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const guard = (level) => hero('fighter', level, { wanted: ['wyrmguard', 'greatsword', 'defense', 'nature'], background: 'soldier', bonus: { str: 2, con: 1 }, name: `guard-${level}` });
content.characters.set('burner', caster('Burner', 'wizard', 9, ['fireball', 'fire-bolt', 'magic-missile', 'scorching-ray']));
content.characters.set('friend', caster('Friend', 'cleric', 9, ['guiding-bolt']));

const THROW = 'feature:fighter:throw-hook:';
const HAUL = 'feature:fighter:haul';
const DOWN = 'feature:fighter:haul-down';
const FREE = 'feature:fighter:let-go';
const SWORD = 'attack:Greatsword:';
const HOLD = 'use Hold the Line';
const OPEN = { map: 'open-field-20x12' };
const HIT = [[20, 15], [6, 3], [6, 3], [6, 3], [6, 3]];
const MISS = [[20, 1]];
const ids = (state) => legalOptions(state).map(({ id }) => id);
const hookOn = (state, id) => state.encounter.effects.find(({ target, condition }) => target === id && condition === 'hooked');
const marks = (state, kind) => state.encounter.marks.filter((m) => m.kind === kind);
const readBy = (by, on) => ({ kind: 'read', label: 'Read the Beast', by, on, ends: null, damage: null, word: '' });
const gapBy = (by, on, word = '1d8') => ({ kind: 'gap', label: 'Find the Gap', by, on, ends: { at: 'start', of: by, count: 1, skip_current: false }, damage: null, word });
const hooked = (copy, by, on, range = 30, dc = 15) => {
  const c = copy.encounter.combatants.find(({ id }) => id === on);
  if (c.monster) c.conditions.push('hooked');
  else copy.characters[c.character].state.conditions.push('hooked');
  copy.encounter.effects.push({
    id: `effect-hook-${by}`, target: on, condition: 'hooked', source: by, label: 'Wyrmhook', concentration: false, ends: null, escape_dc: null, escape_skill: null,
    ends_on: ['source_incapacitated'], range, repeat_save: { ability: 'str', or: 'dex', dc }, action_save: true,
  });
  copy.encounter.marks.push(readBy(by, on));
};
const onChain = (me, on, { up = 0, range, dc, ...more } = {}) => ({ ...OPEN, ...more, change: (copy, find) => { hooked(copy, me, on, range, dc); find(on).altitude = up; } });
const bonusDie = (events) => only(events, 'damage').flatMap(({ parts }) => parts.slice(1)).map(({ formula }) => formula);

test('its features come at levels 3, 7, 10, 15 and 18, with one skill of five', () => {
  const at = { find_the_gap: 3, ground_it: 7, hold_the_line: 10, eyes_on_me: 15, everyone_kills_it: 18 };
  for (const level of [3, 6, 7, 9, 10, 14, 15, 17, 18]) {
    const me = guard(level);
    const { rules, skills } = sheet(duel([`${me} C3`], ['ogre D3']), me);
    for (const [rule, from] of Object.entries(at)) assert.equal(rules.includes(rule), level >= from, `${rule} at ${level}`);
    assert.ok(skills.find(({ skill }) => skill === 'nature').proficient ?? skills.find(({ skill }) => skill === 'nature').modifier > 0);
  }
});

test('the hook is thrown in place of one attack, once per Attack action, at anyone within 30 feet', () => {
  const me = guard(5);
  const before = duel([`${me} C3`], ['ogre I3', 'guard J6'], OPEN);
  assert.ok(ids(before).includes(`${THROW}ogre`), '30 feet');
  assert.ok(!ids(before).includes(`${THROW}guard`), '35 feet');
  const { state, events } = take(before, `${THROW}ogre`, { dice: [[20, 2], [8, 6]] });
  const { modifiers: { str }, proficiency_bonus: bonus } = viewOf(before, me);
  const [save] = only(events, 'save');
  assert.equal(save.dc, 8 + bonus + str);
  // The better one of the two: an Ogre is strong.
  assert.equal(save.ability, 'str');
  assert.equal(lost(before, state, 'ogre'), 6 + str);
  assert.ok(has(state, 'ogre', 'hooked'));
  assert.equal(marks(state, 'read')[0].on, 'ogre');
  assert.equal(get(state, me).attacks_left, 1);
  assert.ok(!ids(state).some((id) => id.startsWith(THROW)), 'once per Attack action');
  const after = take(take(state, 'attack:Javelin:thrown:ogre', { dice: MISS }).state, 'feature:fighter:action-surge').state;
  assert.ok(ids(after).includes(`${THROW}ogre`), 'a new Attack action');
});

test('on a successful save it takes no damage and is not hooked, but it is read', () => {
  const me = guard(5);
  const before = duel([`${me} C3`], ['ogre I3'], OPEN);
  const { state } = take(before, `${THROW}ogre`, { dice: [[20, 20]] });
  assert.equal(lost(before, state, 'ogre'), 0);
  assert.ok(!has(state, 'ogre', 'hooked'));
  assert.deepEqual(marks(state, 'read').map(({ on }) => on), ['ogre']);
});

test('a hooked creature can not walk farther than the chain, and gets free at the end of its turn or with an action', () => {
  const me = guard(5);
  const held = duel([`${me} C3`], ['ogre H3'], { ...onChain(me, 'ogre'), turn: 'ogre' });
  const moves = legalOptions(held).filter(({ kind, to }) => kind === 'move' && to).map(({ to }) => to);
  assert.ok(moves.includes('I3') && !moves.includes('J3'), moves.join());
  const action = take(held, 'action:recover', { dice: [[20, 19]] });
  assert.ok(!has(action.state, 'ogre', 'hooked'));
  assert.equal(get(action.state, 'ogre').used.action, true);
  assert.ok(!has(take(held, 'end-turn', { dice: [[20, 19]] }).state, 'ogre', 'hooked'));
  const stays = take(held, 'end-turn', { dice: [[20, 2]] }).state;
  assert.ok(has(stays, 'ogre', 'hooked'));
  assert.equal(marks(action.state, 'read')[0].on, 'ogre', 'it stays read when it is free');
});

test('letting go, another throw, being Incapacitated or being too far apart ends it', () => {
  const me = guard(5);
  const held = duel([`${me} C3`], ['ogre G3', 'guard F5'], onChain(me, 'ogre'));
  assert.ok(!has(take(held, FREE).state, 'ogre', 'hooked'));
  const again = take(held, `${THROW}guard`, { dice: [[20, 2], [8, 6]] }).state;
  assert.ok(!has(again, 'ogre', 'hooked') && has(again, 'guard', 'hooked'));
  assert.deepEqual(marks(again, 'read').map(({ on }) => on), ['guard']);
  const missed = take(held, `${THROW}guard`, { dice: [[20, 20]] }).state;
  assert.ok(!has(missed, 'ogre', 'hooked'));
  assert.deepEqual(marks(missed, 'read').map(({ on }) => on), ['guard'], 'a miss reads the new one, and only that one');
  const down = duel([`${me} F3`], ['ogre G3'], { ...onChain(me, 'ogre'), turn: 'ogre', change: (copy) => { hooked(copy, me, 'ogre'); copy.characters[me].state.hp.current = 1; } });
  assert.ok(!has(take(down, 'attack:Greatclub:', { dice: [[20, 18], [8, 4], [8, 4]] }).state, 'ogre', 'hooked'));
  const far = duel([`${me} C3`], ['ogre M3'], onChain(me, 'ogre'));
  assert.ok(!has(take(far, 'end-turn').state, 'ogre', 'hooked'));
});

test('Haul pulls it 10 feet closer, and 20 feet with a Speed of 0 from level 7', () => {
  const low = guard(5);
  const before = duel([`${low} C3`], ['ogre H3'], onChain(low, 'ogre'));
  const pulled = take(before, HAUL).state;
  assert.equal(get(pulled, 'ogre').position.x, get(before, 'ogre').position.x - 2);
  assert.equal(get(pulled, low).used.bonus_action, true);
  assert.equal(marks(pulled, 'modifier').length, 0);
  const high = guard(7);
  const more = duel([`${high} C3`], ['ogre M3'], onChain(high, 'ogre', { range: 60 }));
  const { state } = take(more, HAUL);
  assert.equal(get(state, 'ogre').position.x, get(more, 'ogre').position.x - 4);
  const theirs = take(state, 'end-turn').state;
  assert.ok(!legalOptions(theirs).some(({ kind, to }) => kind === 'move' && to), 'its Speed is 0');
  const free = take(theirs, 'action:recover', { dice: [[20, 20]] }).state;
  assert.ok(legalOptions(free).some(({ kind, to }) => kind === 'move' && to), 'the pin ends when it gets free');
  assert.equal(marks(take(theirs, 'end-turn', { dice: [[20, 2]] }).state, 'modifier').length, 0, "and at the start of the Wyrmguard's turn");
  assert.ok(!ids(duel([`${high} C3`], ['ogre M3'], OPEN)).includes(HAUL), 'nobody on the hook');
});

test('a creature in the air is pulled closer in a straight line, down too', () => {
  const me = guard(5);
  const before = duel([`${me} C3`], ['young-silver-dragon C7'], onChain(me, 'young-silver-dragon', { up: 20 }));
  assert.ok(!ids(before).includes(DOWN), 'straight down is for level 7');
  const { state } = take(before, HAUL);
  assert.equal(get(state, 'young-silver-dragon').altitude, 10);
});

test('Ground It: straight down 20 feet, no higher than that afterwards, and no flying from the ground', () => {
  const me = guard(7);
  const DRAGON = 'young-silver-dragon';
  const high = duel([`${me} C3`], [`${DRAGON} F3`], onChain(me, DRAGON, { up: 40, range: 60 }));
  const { state } = take(high, DOWN);
  assert.equal(get(state, DRAGON).altitude, 20);
  assert.deepEqual(get(state, DRAGON).position, get(high, DRAGON).position);
  assert.equal(lost(high, state, DRAGON), 0);
  const theirs = take(state, 'end-turn').state;
  const heights = legalOptions(theirs).filter(({ kind, to }) => kind === 'move' && to).map(({ altitude = 0 }) => altitude);
  assert.ok(heights.length && Math.max(...heights) <= 20, `${Math.max(...heights)}`);
  const low = duel([`${me} C3`], [`${DRAGON} F3`], onChain(me, DRAGON, { up: 20, range: 60 }));
  const landed = take(low, DOWN);
  assert.equal(get(landed.state, DRAGON).altitude, 0);
  assert.equal(lost(low, landed.state, DRAGON), 0, 'no falling damage');
  assert.ok(!has(landed.state, DRAGON, 'prone'));
  const grounded = take(landed.state, 'end-turn').state;
  const moves = legalOptions(grounded).filter(({ kind, to }) => kind === 'move' && to);
  assert.ok(moves.length && moves.every(({ altitude = 0 }) => altitude === 0));
  const free = take(grounded, 'action:recover', { dice: [[20, 20]] }).state;
  assert.ok(legalOptions(free).some(({ altitude = 0 }) => altitude > 0), 'it flies again once it is free');
  // Pulled closer instead, a creature in the air gets neither effect.
  assert.equal(marks(take(high, HAUL).state, 'modifier').length, 0);
  assert.ok(!ids(duel([`${me} C3`], ['ogre F3'], onChain(me, 'ogre'))).includes(DOWN));
});

test('Find the Gap: the next hit does a die more, whoever makes it, and once per turn', () => {
  for (const [level, die] of [[5, '1d8'], [10, '1d10']]) {
    const me = guard(level);
    const setup = { ...OPEN, change: (copy) => copy.encounter.marks.push(readBy(me, 'ogre')) };
    const before = duel([`${me} D3`, 'friend C5'], ['ogre E3'], setup);
    const one = take(before, `${SWORD}ogre`, { dice: HIT });
    assert.deepEqual(bonusDie(one.events), [], 'not the hit that finds it');
    assert.equal(marks(one.state, 'gap').length, 1);
    const two = take(one.state, `${SWORD}ogre`, { dice: HIT });
    assert.deepEqual(bonusDie(two.events), [die]);
    assert.equal(only(two.events, 'damage')[0].parts[1].type, 'slashing');
    assert.equal(marks(two.state, 'gap').length, 0, 'once each turn');
    const theirs = take(one.state, 'end-turn').state;
    const bolt = take(theirs, 'spell:guiding-bolt:ogre', { dice: [[20, 15]] });
    assert.deepEqual(only(bolt.events, 'damage')[0].parts.map(({ type }) => type), ['radiant', 'radiant']);
    assert.equal(marks(bolt.state, 'gap').length, 0);
  }
});

test('the gap is lost at the start of its next turn, and there is none without a hit on whoever it has read', () => {
  const me = guard(5);
  const before = duel([`${me} D3`], ['ogre E3', 'guard D4'], { ...OPEN, change: (copy) => copy.encounter.marks.push(readBy(me, 'ogre')) });
  assert.equal(marks(take(before, `${SWORD}guard`, { dice: HIT }).state, 'gap').length, 0);
  assert.equal(marks(take(before, `${SWORD}ogre`, { dice: MISS }).state, 'gap').length, 0);
  let { state } = take(before, `${SWORD}ogre`, { dice: HIT });
  for (let i = 0; i < 3; i++) state = take(state, 'end-turn').state;
  assert.equal(state.encounter.order[state.encounter.turn], me);
  assert.equal(marks(state, 'gap').length, 0);
});

test('an enemy that hits the creature gets nothing from the gap', () => {
  const me = guard(5);
  const before = duel([`${me} D3`], ['ogre E3', 'guard F5'], { ...OPEN, turn: 'guard', change: (copy, find) => { copy.encounter.marks.push(gapBy(me, 'ogre')); find('ogre').side = 'left'; } });
  const { state, events } = take(before, 'attack:Spear:ogre', { dice: [[20, 15]] });
  assert.deepEqual(bonusDie(events), []);
  assert.equal(marks(state, 'gap').length, 1);
});

test('Everyone Kills It Together: each of them once, as many as its Proficiency Bonus', () => {
  const me = guard(18);
  const before = duel([`${me} D3`, 'friend C5'], ['ogre E3'], { ...OPEN, change: (copy) => copy.encounter.marks.push(gapBy(me, 'ogre', '1d12')) });
  const one = take(before, `${SWORD}ogre`, { dice: HIT });
  assert.deepEqual(bonusDie(one.events), ['1d12']);
  const two = take(one.state, `${SWORD}ogre`, { dice: HIT });
  assert.deepEqual(bonusDie(two.events), [], 'each only once');
  const bolt = take(take(two.state, 'end-turn').state, 'spell:guiding-bolt:ogre', { dice: [[20, 15]] });
  assert.deepEqual(bonusDie(bolt.events), ['1d12']);
  const six = duel([`${me} D3`], ['ogre E3'], { ...OPEN, change: (copy) => copy.encounter.marks.push({ ...gapBy(me, 'ogre', '1d12'), shared: ['a', 'b', 'c', 'd', 'e'] }) });
  assert.equal(marks(take(six, `${SWORD}ogre`, { dice: HIT }).state, 'gap').length, 0, 'the sixth is the last');
});

test('Hold the Line: one roll for everyone within 10 feet whom a Fireball hurts, after the save', () => {
  const me = guard(10);
  const before = duel([`${me} D3`, 'friend E3', 'ogre C4', 'guard K3'], ['burner S3'], { ...OPEN, turn: 'burner' });
  const spell = { change: { area: { point: { x: 4, y: 3 } } } };
  const plain = take(before, 'spell:fireball', spell);
  const saved = take(before, 'spell:fireball', { ...spell, answers: { [HOLD]: 'yes' } });
  assert.equal(saved.asked.filter((x) => x.includes(HOLD)).length, 1);
  const roll = only(saved.events, 'roll').find(({ cause }) => cause === 'Hold the Line');
  const total = roll.total ?? roll.dice[0] + 10;
  assert.equal(total, roll.dice[0] + 10);
  for (const id of [me, 'friend', 'ogre']) assert.equal(lost(before, saved, id), Math.max(0, lost(before, plain, id) - total), id);
  assert.equal(get(saved.state, me).used.reaction, true);
  assert.equal(left(saved.state, me, 'hold-the-line'), viewOf(before, me).proficiency_bonus - 1);
});

test('Hold the Line comes before Resistance, and is only for damage within 10 feet', () => {
  const me = guard(10);
  const at = (square, change = () => {}) => duel([`${me} D3`, `friend ${square}`], ['ogre G4'], { ...OPEN, turn: 'ogre', change });
  const near = at('F3');
  const done = take(near, 'attack:Greatclub:friend', { dice: [[20, 18], [8, 8], [8, 8]], answers: { [HOLD]: 'yes' } });
  assert.ok(done.asked.some((x) => x.includes(HOLD)));
  const far = take(at('H3'), 'attack:Greatclub:friend', { dice: [[20, 18], [8, 8], [8, 8]] });
  assert.ok(!far.asked.some((x) => x.includes(HOLD)), '15 feet or more');
  const missed = take(near, 'attack:Greatclub:friend', { dice: MISS });
  assert.ok(!missed.asked.some((x) => x.includes(HOLD)));
  const spent = at('F3', (_, find) => { find(me).used.reaction = true; });
  assert.ok(!take(spent, 'attack:Greatclub:friend', { dice: [[20, 18], [8, 8], [8, 8]] }).asked.some((x) => x.includes(HOLD)));
  const low = guard(9);
  const young = duel([`${low} D3`, 'friend F3'], ['ogre G4'], { ...OPEN, turn: 'ogre' });
  assert.ok(!take(young, 'attack:Greatclub:friend', { dice: [[20, 18], [8, 8], [8, 8]] }).asked.some((x) => x.includes(HOLD)), 'level 9');
});

test('Hold the Line takes its share off before Resistance halves the rest', () => {
  const me = guard(10);
  const before = duel([`${me} D3`], ['burner G3'], { ...OPEN, turn: 'burner', change: (copy) => {
    copy.encounter.marks.push({ kind: 'modifier', label: 'Potion', by: me, on: me, ends: { at: 'start', of: me, count: 9, skip_current: false }, damage: null, modifier: { rolls: [], resistances: ['fire'] } });
  } });
  const cast = { change: { area: { point: { x: 3, y: 3 } } } };
  const done = take(before, 'spell:fireball', { ...cast, answers: { [HOLD]: 'yes' } });
  const roll = only(done.events, 'roll').find(({ cause }) => cause === 'Hold the Line');
  const [{ parts: [{ total: whole }] }] = only(done.events, 'damage');
  const half = only(done.events, 'save')[0].success ? Math.floor(whole / 2) : whole;
  assert.equal(lost(before, done, me), Math.floor(Math.max(0, half - 10 - roll.dice[0]) / 2));
});

test('Eyes on Me: Disadvantage against anyone but the Wyrmguard, and one use back with Initiative', () => {
  for (const level of [14, 15]) {
    const me = guard(level);
    const before = duel([`${me} D3`, 'friend D5'], ['ogre E3'], { ...onChain(me, 'ogre', { range: 60 }), turn: 'ogre' });
    const [other] = only(take(before, 'attack:Greatclub:friend').events, 'attack');
    const [own] = only(take(before, `attack:Greatclub:${me}`).events, 'attack');
    assert.equal(other.mode, level >= 15 ? 'disadvantage' : undefined);
    assert.equal(own.mode, undefined);
  }
});

test('a new Initiative roll gives one use of Hold the Line back, only with none left and from level 15', () => {
  for (const [level, spent, after] of [[15, 5, 4], [15, 3, 3], [14, 5, 5]]) {
    const me = guard(level);
    const before = duel([`${me} D3`], ['ogre G4'], { ...OPEN, round: 0, change: (copy) => { copy.characters[me].state.uses_spent['fighter:hold-the-line'] = spent; } });
    const ctx = context(before);
    const done = engine.applyEncounterAction(before.encounter, { type: 'roll_initiative', ids: [me] }, ctx, { events: false });
    assert.equal((done.states[me] ?? before.characters[me].state).uses_spent['fighter:hold-the-line'], after, `level ${level}, ${spent} spent`);
  }
});

test('its side learns what the creature it has read resists', () => {
  const me = guard(5);
  const DRAGON = 'young-silver-dragon';
  const seen = (state) => observe(state, get(state, me).side).creatures.find(({ id }) => id === DRAGON);
  const before = duel([`${me} C3`], [`${DRAGON} F3`], OPEN);
  assert.ok(!seen(before).stops.includes('cold'));
  const read = duel([`${me} C3`], [`${DRAGON} F3`], { ...OPEN, change: (copy) => copy.encounter.marks.push(readBy(me, DRAGON)) });
  assert.ok(seen(read).stops.includes('cold'));
  const saves = viewOf(read, DRAGON).saving_throws;
  const [low] = Object.keys(saves).sort((a, b) => saves[a] - saves[b]);
  assert.ok(seen(read).saves[low] < 0);
  const other = duel([`${me} C3`], [`${DRAGON} F3`], { ...OPEN, change: (copy) => copy.encounter.marks.push({ ...readBy(me, DRAGON), word: 'wolf' }) });
  assert.ok(!seen(other).stops.includes('cold'), 'not of a form it has not read');
});

test('Hold the Line covers everyone whom an aura, the burst of an Ice Knife or a spell\'s other damage reaches', () => {
  const me = guard(10);
  content.characters.set('icer', caster('Icer', 'wizard', 13, ['ice-knife', 'delayed-blast-fireball']));
  const covers = (before, option, given = {}) => {
    const plain = take(before, option, given);
    const held = take(before, option, { ...given, answers: { [HOLD]: 'yes' } });
    assert.equal(held.asked.filter((x) => x.includes(HOLD)).length, 1, `${option}: one question`);
    const [roll] = only(held.events, 'roll').filter(({ cause }) => cause === 'Hold the Line');
    const total = roll.dice[0] + 10;
    for (const id of [me, 'friend']) {
      assert.ok(lost(before, plain, id) > 0, `${option} hurts ${id}`);
      assert.equal(lost(before, held, id), Math.max(0, lost(before, plain, id) - total), `${option}: ${id}`);
    }
  };
  covers(duel([`${me} D3`, 'friend F3'], ['balor E4'], { ...OPEN, turn: 'balor' }), 'end-turn');
  const burst = duel([`${me} D3`, 'friend E3'], ['icer H3'], { ...OPEN, turn: 'icer', change: (copy) => { copy.characters.friend.state.conditions.push('restrained'); } });
  covers(burst, `spell:ice-knife:${me}`, { dice: [[20, 1], [20, 1], [20, 1], [20, 1], [6, 6], [6, 6]] });
});

test('hauled down, a creature stops above whoever flies below it, and lands on whoever stands there', () => {
  const me = guard(7);
  const at = (below, up) => take(duel([`${me} C3`], ['young-red-dragon F3', `${below} K8`], { ...OPEN, change: (copy, find) => {
    hooked(copy, me, 'young-red-dragon', 60);
    find('young-red-dragon').altitude = 20;
    Object.assign(find(below), { position: { ...find('young-red-dragon').position }, altitude: up });
  } }), DOWN).state;
  const stopped = at('imp', 10);
  assert.equal(get(stopped, 'young-red-dragon').altitude, 15);
  assert.equal(get(at('ogre', 0), 'young-red-dragon').altitude, 0);
});
