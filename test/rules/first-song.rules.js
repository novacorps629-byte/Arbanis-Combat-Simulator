// The Circle of the First Song, Allen's own Druid subclass, from Allen's outline as saved on 29
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions, whyNot } from '../../src/rules/fight.js';
import { changed, content } from './arena.js';
import { duel, get, has, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const START = 'druid:the-first-song';
const MORE = 'druid:sing-on';
const singer = (level) => hero('druid', level, { wanted: ['circle-of-the-first-song'], name: `singer-${level}` });
const field = (level, foes = ['ogre F5'], more = [], setup = {}) => duel([`${singer(level)} C5`, ...more], foes, setup);
/** A verse as it is given by hand. */
const verse = (level, feature, what) => ({ who: singer(level), kind: 'feature', id: 'by-hand', label: 'by hand', action: { type: 'feature', id: singer(level), feature, ...what } });
const at = (x, y) => ({ area: { point: { x, y } } });
const refused = (state, option) => whyNot(state, option).length > 0;
const grove = (state) => state.encounter.zones.find((z) => z.grove);
const marksOn = (state, id) => state.encounter.marks.filter(({ on, kind }) => on === id && kind === 'modifier').map(({ label }) => label);
const speed = (state, id) => engine.moverOf(state.encounter, context(state), get(state, id), { extra: 0 }).budgets.walk;
/** On to the next turn of `id`. `how` answers what is asked as that turn starts. */
const again = (state, id, how = {}) => { let done = { state }; do done = take(done.state, 'end-turn', how); while (done.state.encounter.order[done.state.encounter.turn] !== id); return done; };
const changedZone = (state, change) => changed(state, (copy) => change(copy.encounter.zones.find((z) => z.grove)));
/** A song that has had so many verses already. */
const sungBefore = (state, sung) => changedZone(state, (z) => { z.grove.sung = sung; z.area.size = 5 * Math.min(3, sung); });
const FAILS = [[20, 1]];
const SAVES = [[20, 20]];
const roots = (level) => verse(level, START, { verse: 'roots', target: 'ogre', ...at(6, 5) });

test('The First Song: a Grove for a use of Wild Shape, and The Roots Wake', () => {
  const me = singer(3);
  const start = field(3);
  const failed = take(start, roots(3), { dice: [...FAILS, [6, 3], [6, 4]] });
  assert.equal(lost(start, failed, 'ogre'), 7);
  assert.equal(speed(failed.state, 'ogre'), 0);
  assert.equal(left(failed.state, me, 'wild-shape'), left(start, me, 'wild-shape') - 1);
  assert.equal(get(failed.state, me).used.bonus_action, true);
  assert.deepEqual([grove(failed.state).area.size, grove(failed.state).grove.sung], [5, 1]);
  assert.equal(only(failed.events, 'song')[0].verse, 'The Roots Wake');
  // Until the start of the druid's next turn.
  assert.equal(speed(again(failed.state, me).state, 'ogre'), speed(start, 'ogre'));
  const saved = take(start, roots(3), { dice: SAVES });
  assert.equal(lost(start, saved, 'ogre'), 0);
  assert.equal(speed(saved.state, 'ogre'), speed(start, 'ogre'));
});

test('The Roots Wake holds nobody who is Huge, and reaches nobody outside the Grove', () => {
  const big = field(3, ['hill-giant F5']);
  const done = take(big, verse(3, START, { verse: 'roots', target: 'hill-giant', ...at(6, 5) }), { dice: FAILS });
  assert.ok(lost(big, done, 'hill-giant') > 0);
  assert.ok(speed(done.state, 'hill-giant') > 0);
  assert.ok(refused(field(3, ['ogre J5']), roots(3)));
});

test('the Grove needs ground in sight within 60 feet', () => {
  const start = field(3, ['ogre R5']);
  const from = (x) => refused(start, verse(3, START, { verse: 'bough', target: singer(3), ...at(x, 5) }));
  assert.equal(refused(field(3, ['ogre N5']), verse(3, START, { verse: 'roots', target: 'ogre', ...at(14, 5) })), false);
  assert.equal(refused(field(3, ['ogre P5']), verse(3, START, { verse: 'roots', target: 'ogre', ...at(16, 5) })), true);
  // And between the squares, not in the middle of one.
  assert.equal(from(3), false);
  assert.equal(from(3.5), true);
});

test('dice of 2d6, 3d6 from level 10 and 4d6 from level 14', () => {
  for (const [level, count] of [[9, 2], [10, 3], [13, 3], [14, 4]]) {
    const done = take(field(level), roots(level), { dice: FAILS });
    assert.equal(only(done.events, 'damage')[0].parts[0].formula, `${count}d6`, `level ${level}`);
  }
});

test('it grows with each verse up to 15 feet, and moves up to 15 feet before one', () => {
  const me = singer(3);
  let state = take(field(3), roots(3), { dice: SAVES }).state;
  assert.ok(refused(state, verse(3, MORE, { verse: 'roots', target: 'ogre' })), 'no Bonus Action left');
  for (const size of [10, 15, 15]) {
    state = take(again(state, me).state, verse(3, MORE, { verse: 'roots', target: 'ogre' }), { dice: SAVES }).state;
    assert.equal(grove(state).area.size, size);
  }
  assert.equal(left(state, me, 'wild-shape'), left(field(3), me, 'wild-shape') - 1);
  const next = again(take(field(3), roots(3), { dice: SAVES }).state, me).state;
  assert.equal(refused(next, verse(3, MORE, { verse: 'roots', target: 'ogre', ...at(8, 5) })), false);
  assert.equal(refused(next, verse(3, MORE, { verse: 'bough', target: me, ...at(3, 5) })), false);
  // Not without a song, and not 20 feet, though the ogre would be in it.
  assert.equal(refused(field(3), verse(3, MORE, { verse: 'roots', target: 'ogre' })), true);
  const far = changedZone(next, (z) => { z.point = { x: 10, y: 5 }; });
  assert.equal(refused(far, verse(3, MORE, { verse: 'roots', target: 'ogre', ...at(7, 5) })), false);
  assert.equal(refused(far, verse(3, MORE, { verse: 'roots', target: 'ogre', ...at(6, 5) })), true);
});

test('the Grove goes through no wall', () => {
  const me = singer(3);
  const next = again(take(field(3), roots(3), { dice: SAVES }).state, me).state;
  const shut = changed(next, (copy) => copy.encounter.map.walls.push({ from: { x: 7, y: 0 }, to: { x: 7, y: 12 } }));
  const to = (x) => verse(3, MORE, { verse: 'bough', target: me, ...at(x, 5) });
  assert.equal(refused(next, to(3)), false);
  // The ogre at F5 and G5 is on both sides of it.
  const past = verse(3, MORE, { verse: 'roots', target: 'ogre', ...at(8, 5) });
  assert.equal(refused(next, past), false);
  assert.equal(refused(shut, past), true);
});

test('a living tree near the point counts as one verse', () => {
  const me = singer(3);
  const sung = (x, y) => {
    const start = duel([`${me} C5`], ['ogre O11'], { map: 'light-woodland-16x12' });
    const bough = verse(3, START, { verse: 'bough', target: me, ...at(x, y) });
    // The Grove has to reach the druid to be of use, so it stands where that is.
    const there = changed(start, (copy, find) => { find(me).position = { x, y }; });
    return grove(take(there, bough).state).grove.sung;
  };
  // The tree at F3 is the square from 5,2 to 6,3.
  assert.equal(sung(8, 3), 2);
  assert.equal(sung(3, 8), 1);
});

test('A Tree Bends: 30 feet without an Opportunity Attack, and Half Cover', () => {
  const me = singer(3);
  const start = field(3, ['ogre D5']);
  const bough = (x, y) => verse(3, START, { verse: 'bough', target: me, to: { x, y }, ...at(3, 5) });
  const done = take(start, bough(2, 10));
  assert.deepEqual(get(done.state, me).position, { x: 2, y: 10 });
  assert.equal(only(done.events, 'reaction').length, 0);
  assert.equal(get(done.state, me).moved, 0);
  assert.ok(marksOn(done.state, me).includes('A Tree Bends'));
  assert.ok(!marksOn(again(done.state, me).state, me).includes('A Tree Bends'));
  assert.ok(refused(start, bough(9, 4)), 'too far');
  assert.ok(refused(start, bough(3, 4)), 'the ogre is there');
  // Not somebody who isn't willing.
  assert.ok(refused(start, verse(3, START, { verse: 'bough', target: 'ogre', to: { x: 6, y: 9 }, ...at(4, 5) })));
  // Nothing solid may be in the way.
  const shut = changed(start, (copy) => copy.encounter.map.walls.push({ from: { x: 0, y: 7 }, to: { x: 20, y: 7 } }));
  assert.ok(refused(shut, bough(2, 9)));
});

test('The Wild Comes In: only as the third verse, for everyone chosen, and it ends the song', () => {
  const me = singer(3);
  const start = field(3, ['ogre F5', 'guard F4'], ['bandit E5']);
  const sung = (count) => sungBefore(again(take(start, roots(3), { dice: SAVES }).state, me).state, count);
  const wild = verse(3, MORE, { verse: 'wild', targets: ['ogre', 'guard'], target: 'bandit' });
  assert.ok(refused(sung(1), wild));
  const hurt = changed(sung(2), (copy, find) => { find('bandit').hp = 100; });
  const done = take(hurt, wild, { dice: [[6, 5], [6, 4], [20, 1], [20, 20], [6, 2], [6, 6]] });
  assert.equal(lost(hurt, done, 'ogre'), 9);
  assert.equal(lost(hurt, done, 'guard'), 4);
  assert.deepEqual([has(done.state, 'ogre', 'prone'), has(done.state, 'guard', 'prone')], [true, false]);
  assert.equal(hp(done.state, 'bandit'), 108);
  assert.equal(grove(done.state), undefined);
});

test('the song ends when its druid is Incapacitated or too far away, and a new one replaces it', () => {
  const me = singer(13);
  const on = take(field(13), roots(13), { dice: SAVES }).state;
  const down = changed(on, (copy) => copy.characters[me].state.conditions.push('incapacitated'));
  assert.equal(grove(take(down, 'end-turn').state), undefined);
  const ends = (x) => grove(take(changedZone(on, (z) => { z.point = { x, y: 5 }; }), 'end-turn').state);
  // From C5 to a corner so many squares away, less the 5 feet that the Grove reaches.
  assert.ok(ends(28));
  assert.equal(ends(29), undefined);
  const next = again(on, me).state;
  const twice = take(next, roots(13), { dice: SAVES }).state;
  assert.equal(twice.encounter.zones.filter((z) => z.grove).length, 1);
  assert.equal(grove(twice).grove.sung, 1);
});

test('it sings in a Wild Shape form, and goes on with a spell', () => {
  const me = singer(6);
  content.characters.set(me, { ...content.characters.get(me), forms: ['wolf'] });
  const bear = take(field(6), 'shape:wolf').state;
  const ready = changed(bear, (copy, find) => { find(me).used.bonus_action = false; });
  const done = take(ready, roots(6), { dice: FAILS });
  assert.ok(lost(ready, done, 'ogre') > 0);
  assert.ok(legalOptions(again(done.state, me).state).some(({ id }) => id.startsWith('feature:druid:sing-on')));
});

test('nobody sings without a voice', () => {
  const me = singer(3);
  const mute = changed(field(3), (copy) => copy.characters[me].state.conditions.push('voiceless'));
  assert.ok(refused(mute, roots(3)));
  assert.ok(!legalOptions(mute).some(({ id }) => id.includes('first-song')));
});

test('the Grove is Difficult Terrain for enemies only', () => {
  const me = singer(3);
  // Around C5 to D6.
  const on = take(field(3, ['ogre G8'], ['bandit E8']), verse(3, START, { verse: 'bough', target: me, to: { x: 2, y: 2 }, ...at(3, 5) })).state;
  const cost = (id) => engine.moverOf(on.encounter, context(on), get(on, id)).step({ x: 3, y: 6 }, { x: 3, y: 5 }, 0).cost;
  assert.equal(cost('bandit'), 5);
  assert.equal(cost('ogre'), 10);
});

test('Voices Join In: an ally sings along for its Reaction, and there is a second verse', () => {
  const me = singer(6);
  const start = field(6, ['ogre F5'], ['bandit E5', 'guard E6']);
  const both = { dice: SAVES, answers: { 'Voices Join In: whose': 'guard', 'Voices Join In': 'bough:bandit', 'A Tree Bends': 'go:4,2' } };
  const done = take(start, roots(6), both);
  assert.deepEqual(only(done.events, 'song').map(({ verse: v }) => v), ['The Roots Wake', 'A Tree Bends']);
  assert.deepEqual(get(done.state, 'bandit').position, { x: 4, y: 2 });
  assert.deepEqual([get(done.state, 'guard').used.reaction, get(done.state, 'bandit').used.reaction], [true, false]);
  assert.equal(left(done.state, me, 'voices-join-in'), left(start, me, 'voices-join-in') - 1);
  assert.equal(grove(done.state).grove.sung, 2);
  // It isn't the same verse, nor the last one, and nobody is asked who can't hear, can't speak or has no Reaction left.
  assert.ok(!done.asked.some((text) => /use:(roots|wild)/.test(text)));
  const without = (level, change) => take(changed(field(level, ['ogre F5'], ['bandit E5']), change), roots(level), { dice: SAVES }).asked.filter((text) => text.includes('Voices')).length;
  assert.equal(without(6, () => {}), 1);
  assert.equal(without(5, () => {}), 0);
  assert.equal(without(6, (copy, find) => { find('bandit').used.reaction = true; }), 0);
  for (const condition of ['deafened', 'voiceless']) assert.equal(without(6, (copy, find) => find('bandit').conditions.push(condition)), 0, condition);
});

const thicket = (level) => verse(level, START, { verse: 'thicket', ...at(6, 5) });
test('The Thicket Closes: nobody sees through it, and nobody has Advantage because of it', () => {
  assert.ok(refused(field(9), thicket(9)));
  const me = singer(10);
  const start = field(10, ['ogre F5', 'scout L5']);
  const on = take(start, thicket(10)).state;
  const sees = (state, a, b) => engine.canSee(state.encounter, context(state), get(state, a), get(state, b));
  assert.ok(sees(start, me, 'ogre') && sees(start, 'ogre', me) && sees(start, me, 'scout'));
  assert.ok(!sees(on, me, 'ogre') && !sees(on, 'ogre', me));
  const turn = changed(on, (copy) => { copy.encounter.turn = copy.encounter.order.indexOf('scout'); });
  const shot = take(turn, legalOptions(turn).find(({ kind, target }) => kind === 'attack' && target === me));
  // Disadvantage because the scout doesn't see the druid, and no Advantage to cancel it out.
  assert.equal(only(shot.events, 'attack')[0].mode, 'disadvantage');
  // It stands until the start of the druid's next turn.
  const next = again(on, me).state;
  assert.equal(grove(next).grove.thicket, false);
  assert.ok(sees(next, me, 'ogre'));
});

test('The Thicket Closes: 10 extra feet for an enemy to pass through, once each way', () => {
  const on = take(field(10, ['guard I5'], ['bandit I6']), verse(10, START, { verse: 'thicket', ...at(6, 5) })).state;
  const cost = (id, from, to, altitude = 0) => engine.moverOf(on.encounter, context(on), get(on, id)).step({ x: from, y: 4, altitude }, { x: to, y: 4, altitude }, 0).cost;
  // The Grove is F4 to G6 now: two squares wide.
  assert.equal(cost('guard', 8, 7), 5);
  assert.equal(cost('guard', 7, 6), 20);
  assert.equal(cost('guard', 6, 5), 10);
  assert.equal(cost('guard', 5, 4), 15);
  assert.equal(cost('bandit', 7, 6), 5);
});

test('The Land Sings Back: a verse of the last turn again, but not a repeat of it', () => {
  const me = singer(14);
  const back = { dice: [], answers: { 'The Land Sings Back': 'roots:ogre' } };
  const first = take(field(14), roots(14), { dice: SAVES }).state;
  const once = again(first, me, back);
  assert.deepEqual(only(once.events, 'song').map(({ verse: v, repeat }) => [v, repeat]), [['The Roots Wake', true]]);
  assert.equal(grove(once.state).grove.sung, 2);
  assert.equal(get(once.state, me).used.bonus_action, false);
  // Nothing was sung since, so there is nothing to repeat.
  const twice = again(once.state, me, back);
  assert.equal(only(twice.events, 'song').length, 0);
  const lower = again(take(field(13), roots(13), { dice: SAVES }).state, singer(13), back);
  assert.equal(only(lower.events, 'song').length, 0);
});

test('The Land Sings Back: on a turn when it repeats a verse, you sing neither that verse nor with another voice', () => {
  const me = singer(14);
  const first = take(field(14, ['ogre F5'], ['bandit E5']), roots(14), { dice: SAVES, answers: { 'Voices Join In': 'decline' } }).state;
  const more = (what) => verse(14, MORE, what);
  const bough = more({ verse: 'bough', target: 'bandit' });
  const sung = (state) => legalOptions(state).filter(({ song }) => song).map(({ song }) => song.verse);
  const voices = (done) => done.asked.some((text) => text.includes('Voices Join In'));

  const repeated = again(first, me, { answers: { 'The Land Sings Back': 'roots:ogre' } }).state;
  assert.deepEqual(grove(repeated).grove.now.map(({ repeat }) => repeat), [true]);
  assert.ok(refused(repeated, more({ verse: 'roots', target: 'ogre' })));
  // Nor by starting the song over.
  assert.ok(refused(repeated, roots(14)));
  assert.ok(!sung(repeated).includes('roots') && sung(repeated).includes('bough'));
  assert.ok(!voices(take(repeated, bough)));

  // The land can also stay silent, and then nothing is lost.
  const silent = again(first, me, { answers: { 'The Land Sings Back': 'decline' } }).state;
  assert.equal(grove(silent).grove.now.length, 0);
  assert.ok(!refused(silent, more({ verse: 'roots', target: 'ogre' })) && sung(silent).includes('roots'));
  assert.ok(voices(take(silent, bough)));

  // It is for that turn only.
  const later = again(repeated, me).state;
  assert.ok(!refused(later, more({ verse: 'roots', target: 'ogre' })));
});

test('When your voice fails: the song goes on, and repeats itself on the same target', () => {
  const me = singer(14);
  // The bandit keeps the fight going, and its Reaction is no use to anyone.
  const start = changed(field(14, ['ogre F5'], ['bandit A12']), (copy, find) => find('bandit').conditions.push('deafened'));
  let state = changed(take(start, roots(14), { dice: SAVES }).state, (copy) => copy.characters[me].state.conditions.push('incapacitated'));
  // Incapacitated, it still chooses, and the land can repeat its own repeats.
  for (const sung of [2, 3]) {
    const next = again(state, me, { answers: { 'The Land Sings Back': 'roots:ogre' } });
    ({ state } = next);
    assert.deepEqual(only(next.events, 'song').map(({ repeat }) => repeat), [true]);
    assert.equal(grove(state).grove.sung, sung);
  }
  state = changed(state, (copy) => copy.characters[me].state.conditions.push('unconscious'));
  const next = again(state, me);
  assert.deepEqual(only(next.events, 'song').map(({ target }) => target), ['ogre']);
  assert.ok(!next.asked.some((text) => text.includes('The Land Sings Back')));
  // Death ends it all the same.
  const dead = changed(next.state, (copy) => { copy.encounter.turn = copy.encounter.order.indexOf('ogre'); copy.characters[me].state.dead = true; });
  assert.equal(grove(take(dead, 'end-turn').state), undefined);
});

test('the song lasts a minute', () => {
  const me = singer(3);
  let state = take(field(3), roots(3), { dice: SAVES }).state;
  for (let round = 1; round < 10; round++) ({ state } = again(state, me));
  assert.ok(grove(state));
  assert.equal(grove(again(state, me).state), undefined);
});

test('its spells are always prepared', () => {
  const names = sheet(field(9), singer(9)).spells.map(({ id }) => id);
  for (const id of ['entangle', 'shatter', 'spike-growth', 'plant-growth', 'roots-reclaiming', 'conjure-woodland-beings', 'stone-shape', 'commune-with-nature', 'tree-stride']) assert.ok(names.includes(id), id);
});

test('When your voice fails: the land remembers a target that is out of the Grove for a while', () => {
  const me = singer(14);
  const start = changed(field(14, ['ogre F5'], ['bandit A12']), (copy, find) => find('bandit').conditions.push('deafened'));
  const fallen = changed(take(start, roots(14), { dice: SAVES }).state, (copy, find) => {
    copy.characters[me].state.conditions.push('unconscious');
    find('ogre').position = { x: 15, y: 4 };
  });
  const without = again(fallen, me);
  assert.deepEqual(only(without.events, 'song').map(({ verse: v, target, repeat }) => [v, target, repeat]), [['The Roots Wake', undefined, true]]);
  assert.equal(lost(fallen, without, 'ogre'), 0);
  const back = changed(without.state, (_, find) => { find('ogre').position = { x: 5, y: 4 }; });
  const next = again(back, me);
  assert.deepEqual(only(next.events, 'song').map(({ target }) => target), ['ogre']);
  assert.equal(only(next.events, 'save').filter(({ target, who, by }) => [target, who, by].includes('ogre')).length > 0 || lost(back, next, 'ogre') > 0, true);
});

test('The Wild Comes In is also there to heal, with no enemy in the Grove', () => {
  const me = singer(3);
  const sung = sungBefore(again(take(field(3, ['ogre F5'], ['bandit E5']), roots(3), { dice: SAVES }).state, me).state, 2);
  const wilds = (hurt, ogre) => legalOptions(changed(sung, (_, find) => {
    if (hurt) find('bandit').hp = 10;
    find('ogre').position = ogre;
  })).filter(({ song }) => song?.verse === 'wild');
  const away = { x: 17, y: 4 };
  const [heals, ...more] = wilds(true, away);
  assert.deepEqual([heals.action.targets, heals.action.target, more.length], [[], 'bandit', 0]);
  assert.match(heals.label, /The Wild Comes In healing Bandit/);
  const healed = take(changed(sung, (_, find) => { find('bandit').hp = 10; find('ogre').position = away; }), heals);
  assert.ok(hp(healed.state, 'bandit') >= 12);
  assert.equal(grove(healed.state), undefined);
  assert.deepEqual(wilds(false, away), [], 'nobody needs it');
  assert.ok(wilds(true, { x: 5, y: 4 }).some(({ action }) => action.targets.includes('ogre')));
});
