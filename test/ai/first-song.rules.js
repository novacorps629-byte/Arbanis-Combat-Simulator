// The tactics of the Circle of the First Song, Allen's own Druid subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { changed, content } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { duel, get } from '../rules/duel.js';

const singer = (level) => hero('druid', level, { wanted: ['circle-of-the-first-song'], name: `ai-singer-${level}` });
const friend = hero('fighter', 7, { name: 'ai-singer-friend' });
const choosing = (state) => decide(state, new Map(content.profiles));
const songs = (list) => list.filter(({ song }) => song).map(({ song }) => song);

/** What the one whose turn it is does with all of it, and what it answers. */
function turnOf(state) {
  const who = state.encounter.order[state.encounter.turn];
  const taken = [];
  for (let i = 0; i < 25; i++) {
    const option = choosing(state);
    if (option.id === 'end-turn') break;
    if (option.who === who) taken.push(option);
    ({ state } = applyOption(state, option));
  }
  return { state, taken };
}
/** A song that has had so many verses already, at that corner. */
const singing = (state, sung, point) => changed(applyOption(state, legalOptions(state).find(({ song }) => song?.verse === 'roots')).state, (copy) => {
  const zone = copy.encounter.zones.find(({ grove }) => grove);
  Object.assign(zone, { point, area: { ...zone.area, size: 5 * Math.min(3, sung) } });
  zone.grove.sung = sung;
  copy.encounter.combatants.find(({ id }) => id === zone.by).used.bonus_action = false;
});

test('it starts a song for its Bonus Action, on an enemy', () => {
  const { state, taken } = turnOf(duel([`${singer(3)} C5`, `${friend} E5`], ['ogre H5', 'ogre I7'], { map: 'open-field-20x12' }));
  assert.deepEqual(songs(taken).map(({ verse, starts }) => [verse, starts]), [['roots', true]]);
  assert.ok(get(state, 'ogre-1'));
});

test('it lets the wild come in when that catches several enemies', () => {
  const start = duel([`${singer(5)} C5`, `${friend} B9`], ['ogre H5', 'ogre H7', 'guard J6', 'guard I4'], { map: 'open-field-20x12' });
  const { taken } = turnOf(singing(start, 3, { x: 8, y: 5 }));
  assert.equal(songs(taken)[0]?.verse, 'wild');
});

test('an ally joins in when there is a second verse worth singing', () => {
  const me = singer(6);
  const { state } = turnOf(duel([`${me} C5`, `${friend} F5`], ['ogre D5', 'ogre D3'], { map: 'open-field-20x12', change: (copy) => { copy.characters[me].state.hp.current = 9; } }));
  assert.equal(state.encounter.zones.find(({ grove }) => grove).grove.sung, 2);
  assert.equal(get(state, friend).used.reaction, true);
});

test('level 14: the land repeats a verse as its turn starts, and nobody has to choose badly', () => {
  const me = singer(14);
  let state = duel([`${me} C5`, `${friend} E5`], ['ogre H5', 'ogre I7'], { map: 'open-field-20x12' });
  const events = [];
  for (let i = 0; i < 150 && state.encounter.round < 5 && !state.over; i++) {
    const done = applyOption(state, choosing(state));
    ({ state } = done);
    events.push(...done.events);
  }
  assert.ok(events.some(({ type, repeat }) => type === 'song' && repeat));
});

test('it neither walks out of its own thicket nor pays for a verse that the land would repeat', () => {
  const me = singer(14);
  let state = duel([`${me} C4`, `${friend} D7`], ['fire-giant L4', 'fire-giant L8'], { map: 'open-field-20x12' });
  let refused = [];
  let thicket = false;
  const isIn = (now) => {
    const zone = now.encounter.zones.find(({ grove }) => grove);
    const { x, y } = get(now, me).position;
    return Boolean(zone) && Math.max(Math.abs(x + 0.5 - zone.point.x), Math.abs(y + 0.5 - zone.point.y)) < zone.area.size / 5;
  };
  for (let i = 0; i < 200 && state.encounter.round < 6 && !state.over; i++) {
    const mine = state.encounter.order[state.encounter.turn] === me;
    if (!mine) [refused, thicket] = [[], false];
    const ways = legalOptions(state);
    const option = choosing(state);
    if (state.encounter.pending?.about?.feature === 'The Land Sings Back' && option.id === 'decline') refused = ways.map(({ id }) => id.split(':')[1]);
    if (option.song) {
      assert.ok(!refused.includes(option.song.verse), `it pays for ${option.song.verse} in round ${state.encounter.round}`);
      thicket = option.song.verse === 'thicket';
    }
    const before = isIn(state);
    ({ state } = applyOption(state, option));
    assert.ok(!(mine && thicket && option.to && before && !isIn(state)), `it walks out in round ${state.encounter.round}`);
  }
});
