// The Oath of the Fallen Spire, Allen's own Paladin subclass, from the outline as saved on 29 December
// 2026. Every feature is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, whyNot } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, has, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const guard = (level) => hero('paladin', level, { wanted: ['oath-of-the-fallen-spire', 'longsword', 'defense'], background: 'soldier', bonus: { str: 2, con: 1 }, scores: { str: 15, cha: 14, con: 13, wis: 12, dex: 10, int: 8 }, name: `spire-${level}` });
const friend = hero('fighter', 5, { name: 'spire-friend', wanted: ['defense', 'champion'] });
content.characters.set('hexer', caster('Hexer', 'wizard', 9, ['fire-bolt', 'hold-person', 'fear', 'misty-step', 'fireball', 'banishment', 'mind-spike', 'dissonant-whispers', 'mind-sliver', 'phantasmal-killer', 'charm-person']));
content.characters.set('mocker', caster('Mocker', 'bard', 15, ['vicious-mockery', 'befuddlement']));

const HOLD = 'feature:paladin:hold-the-threshold';
const RING = 'feature:paladin:close-the-ring';
const LAST = 'feature:paladin:last-of-the-guard';
const DOOR = 'feature:paladin:every-door-is-yours';
const BLOW = "use The Guard's Blow";
const BETWEEN = 'use Stand Between';
const spot = (state, id) => { const { x, y } = get(state, id).position; return `${String.fromCharCode(65 + x)}${y + 1}`; };
const line = (x1, y1, x2, y2) => ({ line: { from: { x: x1, y: y1 }, to: { x: x2, y: y2 } } });
const zoneOf = (state) => state.encounter.zones.find(({ threshold }) => threshold);
const asks = (done, text) => done.asked.filter((x) => x.includes(text));
const saves = (done, who) => only(done.events, 'save').filter((x) => x.who === who);
/** Puts a Threshold there before anything else, as if the paladin had drawn it on an earlier turn. */
const drawn = (me, lines, { ring = false, point = null, passed = [], held = [], dc = 15 } = {}) => (copy) => {
  copy.encounter.zones.push({
    id: 'line', spell: 'hold-the-threshold', label: ring ? 'Close the Ring' : 'Hold the Threshold', by: me, area: { shape: 'cube', size: 5, width: 5 }, point, save: null, triggers: [], squares: [],
    damage: [], conditions: [], escape_dc: null, escape_skill: null, until: null, once_per_turn: true, optional: false, space: 1, difficult: false, segments: [], wall_squares: [], cover: null, cost: 1, speed_halved: false, no_save: false, ram: false, on_fail: [], unaffected: [], concentration: false, saved: [],
    threshold: { ring, lines, dc, passed, held }, ends: { at: 'start', of: me, count: 10, skip_current: false },
  });
};
/** The upright line on the west side of column `x`, along rows `from` to `to`, counted from 0. */
const upright = (x, from, to) => Array.from({ length: to - from }, (_, i) => ({ from: { x, y: from + i }, to: { x, y: from + i + 1 } }));
/** An ogre in row 5 on its way west, with the paladin behind a line all across an open field. */
const crossing = (level, setup = {}) => {
  const me = guard(level);
  const { at = 'C5', foe = 'ogre I5', x = 5, change = () => {}, ...more } = setup;
  return duel([`${me} ${at}`], [foe], { turn: 'ogre', map: 'open-field-20x12', change: (copy, find) => { drawn(me, upright(x, 0, 12), more)(copy); change(copy, find); }, ...more });
};
const west = (state, to = 'D5') => legalOptions(state).find((o) => o.kind === 'move' && o.to === to);

/** Straight at the line in front of the paladin at E5, and over it beside them. */
const over = (state) => {
  const move = legalOptions(state).find((o) => o.kind === 'move' && o.to === 'F5');
  return { ...move, action: { ...move.action, path: [{ x: 7, y: 4 }, { x: 6, y: 4 }, { x: 5, y: 4 }, { x: 4, y: 5 }] } };
};

test('its features come at levels 3, 7, 15 and 20, and its spells with them', () => {
  for (const level of [3, 6, 7, 14, 15, 19, 20]) {
    const { rules, actions } = sheet(duel([`${guard(level)} C3`], ['ogre D3']), guard(level));
    const can = (id) => actions.some(({ key }) => key === `paladin:${id}`);
    assert.ok(can('hold-the-threshold') && rules.includes('guards_blow'));
    assert.equal(rules.includes('stand_between'), level >= 7);
    assert.equal(can('close-the-ring'), level >= 15);
    assert.equal(can('last-of-the-guard'), level >= 20);
  }
  const { spells } = sheet(duel([`${guard(17)} C3`], ['ogre D3']), guard(17));
  for (const id of ['alarm', 'sanctuary', 'calm-emotions', 'silence', 'spirit-guardians', 'wind-wall', 'private-sanctum', 'resilient-sphere', 'hallow', 'wall-of-force'])
    assert.ok(spells.some((x) => x.id === id), id);
});

// --- drawing it ----------------------------------------------------------------------------------

test('Hold the Threshold: a Bonus Action and a use of Channel Divinity, for a minute', () => {
  const me = guard(3);
  const before = duel([`${me} C5`], ['ogre I5'], { map: 'open-field-20x12' });
  const { state } = take(before, HOLD, { change: line(3, 3, 3, 7) });
  assert.equal(left(state, me, 'channel-divinity'), left(before, me, 'channel-divinity') - 1);
  assert.equal(get(state, me).used.bonus_action, true);
  assert.equal(zoneOf(state).threshold.lines.length, 4);
  assert.equal(zoneOf(state).threshold.dc, sheet(before, me).spellcasting[0].save_dc);
  assert.deepEqual([zoneOf(state).ends.of, zoneOf(state).ends.count], [me, 10]);
});

test('Hold the Threshold: up to 40 feet, straight, within 5 feet, and not through anybody', () => {
  const me = guard(3);
  const before = duel([`${me} C5`], ['ogre E5'], { map: 'open-field-20x12' });
  const option = legalOptions(before).find(({ id }) => id.startsWith(HOLD)) ?? legalOptions(duel([`${me} C5`], ['ogre I5'], { map: 'open-field-20x12' })).find(({ id }) => id.startsWith(HOLD));
  const ok = (change) => whyNot(before, { ...option, action: { ...option.action, ...change } }).length === 0;
  assert.ok(ok(line(3, 3, 3, 7)));
  assert.ok(ok(line(3, 4, 3, 5)), 'a short one');
  assert.ok(ok(line(4, 3, 4, 7)), '5 feet away');
  assert.ok(ok(line(3, 0, 3, 8)), '40 feet');
  assert.ok(!ok(line(3, 0, 3, 9)), '45 feet');
  assert.ok(!ok(line(3, 3, 5, 5)), 'slanting');
  assert.ok(!ok(line(8, 3, 8, 7)), 'too far away');
  assert.ok(!ok(line(5, 3, 5, 7)), 'through the ogre, or too far');
  assert.ok(!ok(line(2, 5, 6, 5).line && line(3, 5, 7, 5)), 'through the ogre, who is two squares wide');
});

test('Hold the Threshold: a new one replaces it', () => {
  const me = guard(3);
  const before = duel([`${me} C5`], ['ogre I5'], { map: 'open-field-20x12', change: drawn(me, upright(3, 0, 4)) });
  const { state } = take(before, HOLD, { change: line(4, 3, 4, 7) });
  assert.equal(state.encounter.zones.filter(({ threshold }) => threshold).length, 1);
  assert.equal(zoneOf(state).threshold.lines[0].from.x, 4);
});

// --- Moving the Line -----------------------------------------------------------------------------

const MOVE = 'feature:paladin:move-the-line';
const canMove = (state) => legalOptions(state).some(({ id }) => id.startsWith(MOVE));

test('Moving the Line: for nothing, once on each turn, and it is still the same Threshold', () => {
  const me = guard(3);
  const before = duel([`${me} C5`], ['ogre I5'], { map: 'open-field-20x12', change: drawn(me, upright(3, 0, 4), { passed: ['ogre'], dc: 13 }) });
  const old = zoneOf(before);
  // The ogre has passed it, so there is nobody to move it for. By hand it can be moved all the same.
  assert.ok(!canMove(before));
  const free = duel([`${me} C5`], ['ogre I5'], { map: 'open-field-20x12', change: drawn(me, upright(3, 9, 11), { dc: 13 }) });
  const { state, events } = take(free, MOVE, { change: line(4, 0, 4, 8) });
  const now = zoneOf(state);
  assert.equal(now.id, old.id);
  assert.deepEqual([now.threshold.lines.length, now.threshold.lines[0].from.x, now.threshold.dc], [8, 4, 13]);
  assert.deepEqual(now.ends, zoneOf(free).ends);
  assert.equal(left(state, me, 'channel-divinity'), left(free, me, 'channel-divinity'));
  assert.equal(get(state, me).used.bonus_action, false);
  assert.equal(get(state, me).used.action, false);
  const [told] = only(events, 'zone-moved');
  assert.deepEqual([told.label, told.lines.length], ['Hold the Threshold', 8]);
  assert.ok(!canMove(state), 'only once');
  const later = take(take(state, 'end-turn').state, 'end-turn').state;
  assert.equal(get(later, me).line_moved, undefined);
});

test('Moving the Line: whoever has saved against it is still not hindered, and whoever is held still is', () => {
  const me = guard(3);
  const moved = (threshold) => {
    const before = duel([`${me} C5`], ['ogre I5', 'guard I8'], { map: 'open-field-20x12', change: drawn(me, upright(3, 9, 11), threshold) });
    return zoneOf(take(before, MOVE, { change: line(4, 0, 4, 8) }).state).threshold;
  };
  assert.deepEqual(moved({ passed: ['ogre'] }).passed, ['ogre']);
  assert.deepEqual(moved({ held: ['ogre'] }).held, ['ogre']);
});

test('Moving the Line: by the rules for drawing it, and never a ring', () => {
  const me = guard(15);
  const setup = (more) => duel([`${me} C5`], ['ogre I5'], { map: 'open-field-20x12', change: drawn(me, upright(3, 9, 11), more) });
  const before = setup({});
  const option = legalOptions(before).find(({ id }) => id.startsWith(MOVE));
  const ok = (state, change) => whyNot(state, { ...option, action: { ...option.action, ...change } }).length === 0;
  assert.ok(ok(before, line(3, 0, 3, 8)));
  assert.ok(!ok(before, line(3, 0, 3, 9)), '45 feet');
  assert.ok(!ok(before, line(8, 0, 8, 8)), 'too far away');
  const ring = setup({ ring: true, point: { x: 5, y: 5 } });
  assert.ok(!canMove(ring));
  assert.ok(!ok(ring, line(3, 0, 3, 8)));
  assert.ok(!canMove(duel([`${me} C5`], ['ogre I5'], { map: 'open-field-20x12' })), 'none is there');
});

// --- crossing it ---------------------------------------------------------------------------------

test('crossing: on a failure it stops there, and can go anywhere else', () => {
  const before = crossing(3);
  const move = west(before);
  assert.ok(move.crosses.includes('line') && /crosses Hold the Threshold/.test(move.label), move.label);
  const done = take(before, move, { dice: [[20, 1]] });
  assert.equal(spot(done.state, 'ogre'), 'F5');
  assert.equal(saves(done, 'ogre').length, 1);
  assert.equal(saves(done, 'ogre')[0].ability, 'wis');
  assert.deepEqual(zoneOf(done.state).threshold.held, ['ogre']);
  assert.equal(west(done.state), undefined, 'not over it again');
  assert.ok(legalOptions(done.state).some(({ to }) => to === 'G6'), 'the rest of its movement elsewhere');
});

test('crossing: held until the start of its next turn, and then it makes a new save', () => {
  let { state } = take(crossing(3), west(crossing(3)), { dice: [[20, 1]] });
  state = take(state, 'end-turn').state;
  assert.deepEqual(zoneOf(state).threshold.held, ['ogre']);
  state = take(state, 'end-turn').state;
  assert.deepEqual(zoneOf(state).threshold.held, []);
  const again = take(state, west(state), { dice: [[20, 20]] });
  assert.equal(saves(again, 'ogre').length, 1);
  assert.equal(spot(again.state, 'ogre'), 'D5');
});

test('crossing: on a success it goes on, and never saves against this one again', () => {
  const before = crossing(3);
  const done = take(before, west(before), { dice: [[20, 20]] });
  assert.equal(spot(done.state, 'ogre'), 'D5');
  assert.deepEqual(zoneOf(done.state).threshold.passed, ['ogre']);
  const back = take(done.state, 'move:F7');
  assert.equal(saves(back, 'ogre').length, 0);
});

test('crossing: neither its own side, nor a creature 10 feet up, nor one that teleports', () => {
  const me = guard(3);
  const ally = duel([`${friend} F5`, `${me} C5`], ['ogre N5'], { map: 'open-field-20x12', change: drawn(me, upright(5, 0, 12)) });
  assert.equal(saves(take(ally, 'move:D5'), friend).length, 0);
  const high = duel([`${me} C5`], ['harpy I5'], { turn: 'harpy', map: 'open-field-20x12', change: (copy, find) => { drawn(me, upright(5, 0, 12))(copy); find('harpy').altitude = 10; } });
  const up = legalOptions(high).find((o) => o.to === 'D5' && o.altitude === 10);
  assert.equal(saves(take(high, up), 'harpy').length, 0);
  const low = duel([`${me} C5`], ['harpy I5'], { turn: 'harpy', map: 'open-field-20x12', change: (copy, find) => { drawn(me, upright(5, 0, 12))(copy); find('harpy').altitude = 5; } });
  assert.equal(saves(take(low, { ...up, action: { ...up.action, path: [7, 6, 5, 4, 3].map((x) => ({ x, y: 4, altitude: 5 })) } }, { dice: [[20, 1]] }), 'harpy').length, 1);
  const step = duel([`${me} C5`], ['hexer G5'], { turn: 'hexer', map: 'open-field-20x12', change: drawn(me, upright(5, 0, 12)) });
  const hop = take(step, 'spell:misty-step', { change: { to: { x: 3, y: 6 } } });
  assert.equal(spot(hop.state, 'hexer'), 'D7');
  assert.equal(saves(hop, 'hexer').length, 0);
});

test('crossing: whoever is stopped has not left anybody\'s reach', () => {
  const me = guard(3);
  // The friend stands beside the ogre, which would leave its reach with the very step over the line.
  const before = duel([`${me} B5`, `${friend} F4`], ['guard F5'], { turn: 'guard', map: 'open-field-20x12', change: drawn(me, upright(5, 0, 12)) });
  const to = legalOptions(before).find((o) => o.to === 'D6' && o.provokes);
  assert.ok(to, 'it provokes on the way');
  const done = take(before, to, { dice: [[20, 1]], answers: { 'opportunity:': 'Longsword' } });
  assert.equal(asks(done, 'Opportunity Attack').length, 0);
});

test('it ends with its paladin Incapacitated, or more than 30 feet away at the end of the turn', () => {
  const me = guard(3);
  const end = (at, change = () => {}) => take(duel([`${me} ${at}`], ['ogre R9'], { map: 'open-field-20x12', change: (copy, find) => { drawn(me, upright(5, 0, 4))(copy); change(copy, find); } }), 'end-turn').state;
  assert.ok(zoneOf(end('L2')), '30 feet');
  assert.ok(!zoneOf(end('M2')), '35 feet');
  assert.ok(!zoneOf(end('F2', (copy) => { copy.characters[me].state.conditions = ['stunned']; })));
});

// --- the Guard's Blow ----------------------------------------------------------------------------

test("the Guard's Blow: a Reaction after the save, whatever came of it, before it moves on", () => {
  for (const [d20, at] of [[1, 'F5'], [20, 'E6']]) {
    const before = crossing(3, { at: 'E5' });
    const done = take(before, over(before), { dice: [[20, d20], [20, 15], [8, 5]], answers: { [BLOW]: 'Longsword' } });
    assert.equal(asks(done, BLOW).length, 1);
    assert.ok(lost(before, done, 'ogre') > 0);
    assert.equal(get(done.state, guard(3)).used.reaction, true);
    assert.equal(spot(done.state, 'ogre'), at);
  }
});

test("the Guard's Blow: not out of reach, nor without a Reaction", () => {
  const far = crossing(3);
  assert.equal(asks(take(far, west(far), { dice: [[20, 1]] }), BLOW).length, 0);
  const spent = crossing(3, { at: 'E5', change: (_, find) => { find(guard(3)).used.reaction = true; } });
  assert.equal(asks(take(spent, over(spent), { dice: [[20, 1]] }), BLOW).length, 0);
});

// --- Stand Between -------------------------------------------------------------------------------

const held = (level, at, { targets = [friend], change } = {}) => take(
  duel([`${guard(level)} ${at}`, `${friend} H5`], ['hexer L5'], { turn: 'hexer', map: 'open-field-20x12', change }),
  `spell:hold-person:${friend}`, { change: { targets, ...(targets.length > 1 ? { slot_level: 3 } : {}) }, dice: [[20, 1], [20, 1]], answers: { [BETWEEN]: 'yes' } },
);

test('Stand Between: the paladin makes the save instead, and suffers what comes of it', () => {
  const me = guard(7);
  const done = held(7, 'G5');
  assert.equal(asks(done, BETWEEN).length, 1);
  assert.deepEqual(only(done.events, 'save').map(({ who }) => who), [friend, me]);
  assert.equal(only(done.events, 'save')[0].dc, only(done.events, 'save')[1].dc);
  assert.ok(has(done.state, me, 'paralyzed'));
  assert.ok(!has(done.state, friend, 'paralyzed'));
  assert.equal(get(done.state, me).used.reaction, true);
  // The later saves are the paladin's too.
  assert.ok(done.state.encounter.effects.some(({ target, label, repeat_save: again }) => target === me && label === 'Hold Person' && again));
});

test('Stand Between: only in the aura, from level 7, and with a Reaction', () => {
  assert.equal(asks(held(7, 'E5'), BETWEEN).length, 0, '15 feet');
  assert.equal(asks(held(7, 'F5'), BETWEEN).length, 1, '10 feet');
  assert.equal(asks(held(6, 'G5'), BETWEEN).length, 0, 'level 6');
  assert.equal(asks(held(7, 'G5', { change: (_, find) => { find(guard(7)).used.reaction = true; } }), BETWEEN).length, 0);
});

test('Stand Between: when it targets the paladin as well, only after its own save has succeeded', () => {
  const me = guard(7);
  const both = (targets, mine) => take(
    duel([`${me} G5`, `${friend} H5`], ['hexer L5'], { turn: 'hexer', map: 'open-field-20x12' }),
    `spell:hold-person:${friend}`,
    { change: { targets, slot_level: 3 }, dice: [...targets.map((x) => [20, x === me ? mine : 1]), [20, 2]], answers: { [BETWEEN]: 'yes' } },
  );
  // Its own save comes first, whoever the spell names first.
  for (const targets of [[me, friend], [friend, me]]) {
    const done = both(targets, 20);
    assert.equal(asks(done, BETWEEN).length, 1);
    assert.equal(saves(done, me).length, 2, 'a second save');
    assert.ok(has(done.state, me, 'paralyzed') && !has(done.state, friend, 'paralyzed'));
    const failed = both(targets, 1);
    assert.equal(asks(failed, BETWEEN).length, 0, 'it has failed its own');
    assert.ok(has(failed.state, me, 'paralyzed') && has(failed.state, friend, 'paralyzed'));
  }
});

test('Stand Between: not against an area, nor when the paladin is immune', () => {
  const area = duel([`${guard(7)} G5`, `${friend} H5`], ['hexer L5'], { turn: 'hexer', map: 'open-field-20x12' });
  const fear = take(area, 'spell:fear', { change: { area: { toward: { x: 7, y: 4 } } }, dice: [[20, 1], [20, 1]], answers: { [BETWEEN]: 'yes' } });
  assert.equal(asks(fear, BETWEEN).length, 0);
  // A mummy's Dreadful Glare only frightens, which Aura of Courage keeps off from level 10.
  const glare = (level) => {
    const before = duel([`${guard(level)} G5`, `${friend} H5`], ['mummy L5'], { turn: 'mummy', map: 'open-field-20x12' });
    const option = legalOptions(before).find(({ label, target }) => /Dreadful Glare/.test(label) && target === friend);
    return asks(take(before, option, { dice: [[20, 1], [20, 1]], answers: { [BETWEEN]: 'yes' } }), BETWEEN).length;
  };
  assert.equal(glare(7), 1);
  assert.equal(glare(10), 0);
});

test('Stand Between: not when the paladin is immune to all of the damage, and nothing else comes of it', () => {
  const me = guard(7);
  const spiked = (spell, immune, by = 'hexer') => asks(take(
    duel([`${me} G5`, `${friend} H5`], [`${by} L5`], { turn: by, map: 'open-field-20x12', change: (copy) => {
      if (immune) copy.encounter.marks.push({ kind: 'modifier', on: me, by: me, label: 'Mind Blank', ends: null, damage: null, modifier: { rolls: [], abilities: [], immunities: ['psychic'], unaffected_by: ['charmed'] } });
    } }),
    `spell:${spell}:${friend}`, { dice: [[20, 1], [20, 1]], answers: { [BETWEEN]: 'yes' } },
  ), BETWEEN).length;
  assert.equal(spiked('mind-spike', false), 1);
  assert.equal(spiked('mind-spike', true), 0);
  assert.equal(spiked('dissonant-whispers', true), 1, 'it would still have to run');
  // Each of these does something besides its damage.
  for (const spell of ['mind-sliver', 'phantasmal-killer']) assert.equal(spiked(spell, true), 1, spell);
  for (const spell of ['vicious-mockery', 'befuddlement']) assert.equal(spiked(spell, true, 'mocker'), 1, spell);
  // The terms of a charm are only a part of the Charmed condition.
  assert.equal(spiked('charm-person', false), 1);
  assert.equal(spiked('charm-person', true), 0);
});

// --- Close the Ring ------------------------------------------------------------------------------

const ringed = (foes, point, { answers, dice, ...setup } = {}) => {
  const me = guard(15);
  const before = duel([`${me} C5`], foes, { map: 'open-field-20x12', ...setup });
  return { before, done: take(before, RING, { change: { area: { point } }, answers, dice }) };
};

test('Close the Ring: a square of 20 feet, that hinders leaving as well', () => {
  const { before, done } = ringed(['ogre G5'], { x: 7, y: 5 });
  assert.equal(left(done.state, guard(15), 'channel-divinity'), left(before, guard(15), 'channel-divinity') - 1);
  assert.equal(zoneOf(done.state).threshold.lines.length, 16);
  const { state } = take(done.state, 'end-turn');
  const out = take(state, legalOptions(state).find((o) => o.to === 'K5'), { dice: [[20, 1]] });
  assert.equal(saves(out, 'ogre').length, 1);
  assert.ok(get(out.state, 'ogre').position.x <= 7, spot(out.state, 'ogre'));
});

test('Close the Ring: an enemy on its edge goes in or out, and an ally there prevents it', () => {
  for (const [way, inside] of [['inside', true], ['outside', false]]) {
    const { done } = ringed(['ogre I5'], { x: 7, y: 5 }, { answers: { 'use Close the Ring': way } });
    const { x } = get(done.state, 'ogre').position;
    assert.equal(x >= 5 && x + 2 <= 9, inside, `${way}: ${spot(done.state, 'ogre')}`);
    assert.equal(only(done.events, 'save').length, 0, 'not a crossing');
  }
  const me = guard(15);
  const before = duel([`${me} C5`, 'ogre I5'], ['guard G5'], { map: 'open-field-20x12' });
  const option = legalOptions(before).find(({ id }) => id.startsWith(RING));
  assert.ok(whyNot(before, { ...option, action: { ...option.action, area: { point: { x: 7, y: 5 } } } }).length);
  assert.equal(whyNot(before, { ...option, action: { ...option.action, area: { point: { x: 6, y: 5 } } } }).length, 0);
  assert.ok(whyNot(before, { ...option, action: { ...option.action, area: { point: { x: 13, y: 5 } } } }).length, 'more than 30 feet away');
});

test('Close the Ring: whoever teleports out of it saves too, and a slot is lost on a failure', () => {
  const hop = (d20, passed = [], held = []) => {
    const me = guard(15);
    const lines = [...upright(5, 3, 7), ...upright(9, 3, 7)];
    const before = duel([`${me} C5`], ['hexer G5'], { turn: 'hexer', map: 'open-field-20x12', change: drawn(me, lines, { ring: true, point: { x: 7, y: 5 }, passed, held }) });
    return { before, done: take(before, 'spell:misty-step', { change: { to: { x: 11, y: 4 } }, dice: passed.length || held.length ? [] : [[20, d20]] }) };
  };
  const sealed = hop(1);
  assert.equal(spot(sealed.done.state, 'hexer'), 'G5');
  const slots = (state) => sheet(state, 'hexer').play.spell_slots.find(({ level }) => level === 2).spent;
  assert.equal(slots(sealed.done.state), slots(sealed.before) + 1);
  assert.equal(spot(hop(20).done.state, 'hexer'), 'L5');
  assert.equal(saves(hop(1, ['hexer']).done, 'hexer').length, 0);
  // Allen, 29 December 2026: one that failed by walking gets no new save to teleport out that turn.
  const stuck = hop(20, [], ['hexer']).done;
  assert.equal(saves(stuck, 'hexer').length, 0);
  assert.equal(spot(stuck.state, 'hexer'), 'G5');
});

test('Close the Ring: its power ends 10 feet up, and an enemy of any size saves when some of it would leave', () => {
  const me = guard(15);
  const lines = [...upright(5, 3, 7), ...upright(9, 3, 7)];
  const ring = drawn(me, lines, { ring: true, point: { x: 7, y: 5 } });
  const jump = (at, altitude, to, d20 = 1) => {
    const before = duel([`${me} C5`], [`balor ${at}`], { turn: 'balor', map: 'open-field-20x12', change: (copy, find) => { ring(copy); find('balor').altitude = altitude; } });
    const option = legalOptions(before).find(({ label }) => /Teleport/.test(label));
    return take(before, option, { change: { to }, dice: [[20, d20]] });
  };
  // From above, it isn't in the ring at all.
  const above = jump('F4', 20, { x: 12, y: 4, altitude: 20 });
  assert.equal(saves(above, 'balor').length, 0);
  assert.equal(get(above.state, 'balor').position.x, 12);
  // A Huge creature that would stand across the edge.
  const across = jump('F4', 0, { x: 8, y: 3, altitude: 0 });
  assert.equal(saves(across, 'balor').length, 1);
  assert.equal(spot(across.state, 'balor'), 'F4');
  // From the ground to a place above its power is out of it.
  const up = jump('F4', 0, { x: 8, y: 3, altitude: 20 });
  assert.equal(saves(up, 'balor').length, 1);
  assert.equal(get(up.state, 'balor').altitude, 0);
  const free = jump('F4', 0, { x: 8, y: 3, altitude: 0 }, 20);
  assert.equal(get(free.state, 'balor').position.x, 8);
});

test('Hold the Threshold: from 5 feet up in the air, and no higher', () => {
  const me = guard(3);
  const from = (altitude) => {
    const before = duel([`${me} C5`], ['ogre I5'], { map: 'open-field-20x12', change: (_, find) => { find(me).altitude = altitude; } });
    const option = legalOptions(before).find(({ id }) => id.startsWith(HOLD));
    return option ? whyNot(before, option).length === 0 : false;
  };
  assert.equal(from(0), true);
  assert.equal(from(5), true);
  assert.equal(from(10), false);
});

test('Close the Ring: it lasts while its paladin ends the turn within 60 feet of its middle', () => {
  const me = guard(15);
  const end = (at) => zoneOf(take(duel([`${me} ${at}`], ['ogre R9'], { map: 'open-field-20x12', change: drawn(me, upright(1, 1, 5), { ring: true, point: { x: 3, y: 3 } }) }), 'end-turn').state);
  assert.ok(end('P3'));
  assert.ok(!end('Q3'));
});

// --- Last of the Guard ---------------------------------------------------------------------------

test('Last of the Guard: a line with it, and more later, without Channel Divinity', () => {
  const me = guard(20);
  const before = duel([`${me} C5`], ['ogre I5'], { map: 'open-field-20x12' });
  assert.ok(!legalOptions(before).some(({ id }) => id.startsWith(DOOR)));
  const first = take(before, LAST, { change: line(3, 3, 3, 7) });
  assert.ok(zoneOf(first.state));
  assert.equal(left(first.state, me, 'last-of-the-guard'), 0);
  assert.equal(left(first.state, me, 'channel-divinity'), left(before, me, 'channel-divinity'));
  let state = take(first.state, 'end-turn').state;
  state = take(state, 'end-turn').state;
  const second = take(state, DOOR, { change: line(4, 3, 4, 7) });
  assert.equal(zoneOf(second.state).threshold.lines[0].from.x, 4);
  assert.equal(left(second.state, me, 'channel-divinity'), left(before, me, 'channel-divinity'));
});

/** The paladin as the Last of the Guard, on an ogre's turn. */
const lastly = (at, change = () => {}) => {
  const me = guard(20);
  return crossing(20, { at, change: (copy, find) => { copy.characters[me].state.active = [...copy.characters[me].state.active, 'paladin:last-of-the-guard']; change(copy, find); } });
};

test('Last of the Guard: the Guard\'s Blow teleports to whoever faces the line, and takes the extra Reaction first', () => {
  const me = guard(20);
  const before = lastly('B9');
  const done = take(before, west(before), { dice: [[20, 1], [20, 15], [8, 5]], answers: { [BLOW]: 'Longsword' } });
  assert.equal(asks(done, BLOW).length, 1);
  assert.ok(lost(before, done, 'ogre') > 0);
  assert.notEqual(spot(done.state, me), 'B9');
  assert.equal(get(done.state, me).guard_spent, true);
  assert.equal(get(done.state, me).used.reaction, false);
  const usual = lastly('B9', (_, find) => { find(me).guard_spent = true; });
  const again = take(usual, west(usual), { dice: [[20, 1], [20, 15], [8, 5]], answers: { [BLOW]: 'Longsword' } });
  assert.equal(get(again.state, me).used.reaction, true);
  const none = lastly('B9', (_, find) => { find(me).guard_spent = true; find(me).used.reaction = true; });
  assert.equal(asks(take(none, west(none), { dice: [[20, 1]] }), BLOW).length, 0);
  // It comes back at the start of the paladin's turn.
  const next = take(done.state, 'end-turn').state;
  assert.equal(get(next, me).guard_spent, undefined);
});

test('Hold the Threshold: a charge that could never go its whole way is refused before anyone saves at the line', () => {
  const me = guard(7);
  content.maps.set('charge-wall', { ...content.maps.get('open-field-20x12'), id: 'charge-wall', walls: [{ from: [4, 0], to: [4, 12], blocks: ['move', 'sight'] }] });
  const start = duel([`${me} N10`, 'guard G5'], ['centaur-trooper I5'], { turn: 'centaur-trooper', map: 'charge-wall', change: drawn(me, upright(8, 0, 12)) });
  const charge = (...columns) => take(start, 'ability:Trampling Charge:guard', { change: { path: columns.map((x) => ({ x, y: 4 })) }, dice: [[20, 1]] });
  assert.throws(() => charge(7, 6, 5, 4, 3), /3,4 is blocked/);
  // One that could go all the way stops at the line on a failed save.
  const done = charge(7, 6, 5, 4);
  assert.equal(saves(done, 'centaur-trooper').length, 1);
  assert.equal(spot(done.state, 'centaur-trooper'), 'I5');
});
