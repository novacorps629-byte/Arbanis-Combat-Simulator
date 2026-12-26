// What the review of the third group of subclasses (P53) found wrong, each as it should be, and
// where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions } from '../../src/rules/fight.js';
import { changed } from './arena.js';
import { duel, get, has, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const ids = (state) => legalOptions(state).map(({ id }) => id);
const knight = (level, wanted = ['ray-of-frost', 'burning-hands']) => hero('fighter', level, { wanted: ['eldritch-knight', 'fire-bolt', 'longsword', ...wanted], name: `third-knight-${level}` });
const cleric = (level) => hero('cleric', level, { wanted: ['light-domain', 'sacred-flame', 'spirit-guardians'], name: `third-light-${level}` });
const druid = (level, circle, more = []) => hero('druid', level, { wanted: [`circle-of-the-${circle}`, ...more], name: `third-${circle}-${level}` });
const mage = (name = 'third-mage') => hero('sorcerer', 5, { wanted: ['burning-hands', 'darkness', 'fire-bolt'], name });
const dark = () => hero('sorcerer', 5, { wanted: ['darkness'], name: 'third-dark' });
const instead = (state) => legalOptions(state).filter(({ action }) => action.in_attack);

test('War Magic: once in each Attack action, so again after an Action Surge', () => {
  const me = knight(7);
  const start = duel([`${me} C3`], ['ogre D3']);
  const cantrip = (state) => instead(state).find(({ action }) => action.spell === 'fire-bolt');
  const one = take(start, cantrip(start)).state;
  assert.equal(cantrip(one), undefined);
  const swing = (state) => ids(state).find((id) => id.startsWith('attack:') && !id.includes('Unarmed') && id.endsWith(':ogre'));
  const done = take(one, swing(one)).state;
  assert.equal(cantrip(done), undefined);
  const surged = take(done, 'feature:fighter:action-surge').state;
  assert.ok(cantrip(surged));
  assert.equal(get(take(surged, cantrip(surged)).state, me).attacks_left, 1);
});

test('War Magic: only a Wizard cantrip', () => {
  const me = knight(7);
  const start = duel([`${me} C3`], ['ogre D3']);
  const fire = instead(start).find(({ action }) => action.spell === 'fire-bolt');
  const holy = { ...fire, action: { ...fire.action, spell: 'sacred-flame' } };
  assert.throws(() => take(start, holy));
  assert.ok(instead(start).every(({ action }) => action.spell !== 'sacred-flame'));
});

test('Improved War Magic: not with a slot above level 2', () => {
  const me = knight(18);
  const start = duel([`${me} C3`], ['ogre D3']);
  const levels = instead(start).filter(({ action }) => action.spell === 'burning-hands').map(({ action }) => action.slot_level ?? 1);
  assert.ok(levels.length && levels.every((level) => level < 3));
  const low = instead(start).find(({ action }) => action.spell === 'burning-hands');
  assert.throws(() => take(start, { ...low, action: { ...low.action, slot_level: 3 } }));
});

test('Mage Hand: gone once it is more than 30 feet away', () => {
  const me = hero('rogue', 13, { wanted: ['arcane-trickster', 'rapier'], name: 'third-trickster-13' });
  const start = duel([`${me} C3`], ['ogre D3', 'bandit D5']);
  const placed = take(start, 'feature:rogue:mage-hand-legerdemain:bandit').state;
  const hands = (state) => state.encounter.marks.filter(({ kind }) => kind === 'handed').length;
  assert.equal(hands(placed), 1);
  assert.equal(hands(take(placed, 'end-turn').state), 1);
  const far = changed(placed, (copy, find) => { find('bandit').position = { x: 14, y: 4 }; });
  assert.equal(hands(take(far, 'end-turn').state), 0);
});

test('Spell Thief: an Intelligence save, and it is only used up by a stolen spell', () => {
  const me = hero('rogue', 17, { wanted: ['arcane-trickster', 'burning-hands', 'rapier'], name: 'third-trickster-17' });
  const start = duel([`${me} C3`], [`${mage()} D3`], { turn: mage() });
  const answers = { 'Spell Thief': 'yes' };
  const kept = take(start, 'spell:burning-hands', { dice: [[20, 20]], answers });
  assert.equal(only(kept.events, 'save')[0].ability, 'int');
  assert.equal(left(kept.state, me, 'spell-thief'), 1);
  assert.equal(get(kept.state, me).used.reaction, true);
  assert.equal(left(take(start, 'spell:burning-hands', { dice: [[20, 1]], answers }).state, me, 'spell-thief'), 0);
});

test('Radiance of the Dawn: ends Darkness that its light only touches, with no enemy near', () => {
  const start = duel([`${cleric(5)} C3`], [`${dark()} K3`], { turn: dark() });
  const cast = (x) => take(take(start, legalOptions(start).find(({ action }) => action.spell === 'darkness'), { change: { area: { point: { x, y: 3 } } } }).state, 'end-turn').state;
  // The Darkness is 15 feet around a point 40 feet away, and then around one 65 feet away.
  const near = cast(11);
  assert.equal(near.encounter.zones.length, 1);
  assert.equal(take(near, 'feature:cleric:radiance-of-the-dawn').state.encounter.zones.length, 0);
  assert.ok(!ids(cast(16)).some((id) => id.includes('radiance-of-the-dawn')));
});

const shining = (foes, more = []) => {
  const lit = take(duel([`${cleric(17)} C3`, ...more], foes), 'feature:cleric:corona-of-light').state;
  return lit;
};

test('Corona of Light: also for the fire and radiance of its friends', () => {
  const friend = mage('third-friend');
  const dice = (state) => only(take(state, 'spell:burning-hands').events, 'save').map((x) => x.dice.length);
  assert.ok(dice(duel([`${friend} C3`, `${cleric(17)} C6`], ['ogre D3'])).every((n) => n === 1));
  const lit = take(shining(['ogre D3'], [`${friend} C4`]), 'end-turn').state;
  const cast = take(lit, legalOptions(lit).find(({ action }) => action.spell === 'burning-hands'));
  assert.ok(only(cast.events, 'save').some((save) => save.dice.length === 2));
});

test('Corona of Light: sunlight, which ends with it', () => {
  const start = duel([`${cleric(17)} C3`], ['ogre H3']);
  assert.equal(sheet(shining(['ogre H3']), cleric(17)).toggles.some(({ key, active }) => active && key.endsWith(':corona-of-light')), true);
  assert.equal(sheet(start, cleric(17)).toggles.some(({ key, active }) => active && key.endsWith(':corona-of-light')), false);
});

test('Wrath of the Sea: only at a creature it can see', () => {
  const me = druid(6, 'sea');
  for (const unseen of [false, true]) {
    const start = duel([`${me} C3`], ['ogre D3'], { change: (copy, find) => { if (unseen) find('ogre').conditions = ['invisible']; } });
    assert.equal(has(start, 'ogre', 'invisible'), unseen);
    const done = take(start, 'feature:druid:wrath-of-the-sea', { answers: { 'Wrath of the Sea': 'ogre' }, dice: unseen ? [] : [[20, 1]] });
    assert.equal(done.asked.length > 0, !unseen);
    assert.equal(lost(start, done, 'ogre') > 0, !unseen);
  }
});

test('Cosmic Omen: Weal is also for its own rolls', () => {
  const me = druid(6, 'stars', ['starry-wisp']);
  const start = duel([`${me} C3`], ['ogre H3'], { change: (copy) => {
    const omen = copy.encounter.marks.find(({ label }) => label === 'Cosmic Omen');
    if (omen) omen.word = 'weal';
  } });
  const asked = take(start, 'spell:starry-wisp:ogre').asked.join();
  assert.ok(/Cosmic Omen: Weal/.test(asked), asked);
});

test('Fount of Moonlight: more damage with a melee spell attack, and not with a ranged one', () => {
  const me = hero('druid', 7, { wanted: ['circle-of-the-moon', 'starry-wisp', 'thorn-whip'], name: 'third-moon-7' });
  const start = take(take(duel([`${me} C3`], ['ogre D3']), 'spell:fount-of-moonlight').state, 'end-turn').state;
  const mine = take(start, 'end-turn').state;
  const dice = (done) => JSON.stringify(done.events).includes('2d6');
  const roll = { dice: [[20, 18], [20, 18]] };
  assert.equal(dice(take(mine, 'spell:thorn-whip:ogre', roll)), true);
  assert.equal(dice(take(mine, 'spell:starry-wisp:ogre', roll)), false);
});
