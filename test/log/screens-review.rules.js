// What the review of the screens asked for: the log says what a feature did, and the replay can
// show lamps and marks from the log alone.

import assert from 'node:assert/strict';
import test from 'node:test';
import { meaningOf } from '../../src/log/meaning.js';
import { readableLog, tellEach } from '../../src/log/readable.js';
import { loadContent } from '../../src/run/content.js';
import { changeCharacter, newCharacter } from '../../src/run/character-screen.js';
import { playFight } from '../../src/run/fight.js';
import { makeFight, withCharacters } from '../../src/run/quick.js';
import { framesOf } from '../../web/frames.js';

const content = await loadContent();
const fight = (said) => {
  const { setup } = makeFight(said, content);
  const played = playFight(setup, withCharacters(content, [setup]) ?? content, '101');
  return Array.isArray(played) ? played : played.events;
};
const creatures = ['a', 'b'].map((id) => ({ id, name: id.toUpperCase(), side: id, at: 'A1', hp: 20, max: 20, ac: 10 }));
const tell = (...events) => tellEach([{ type: 'fight', map: 'x', seed: 1, creatures }, ...events]).slice(1);

test('the log says what a lasting effect does', () => {
  assert.equal(meaningOf({ speed_zero: true, no_reactions: true }), 'Speed 0, no Reactions');
  assert.equal(meaningOf({ rolls: ['attack'], mode: 'disadvantage', once: true }), 'Disadvantage on its next attack roll');
  assert.equal(meaningOf({ rolls: ['save'], abilities: ['dex'], bonus: -2 }), '-2 on Dexterity saving throws');
  assert.equal(meaningOf({}), undefined);
});

test('the log names what dice, choices, moves and areas belong to', () => {
  const part = (more) => ({ type: 'slashing', formula: '1d8', dice: [5], mods: [], total: 5, ...more });
  assert.deepEqual(tell(
    { type: 'damage', who: 'a', parts: [part({}), part({ formula: '3d6', dice: [1, 2, 3], total: 6, from: 'Blood' })], total: 11 },
    { type: 'damage', who: 'a', parts: [part({ type: 'healing' })], total: 5 },
    { type: 'damage', who: 'a', parts: [part({})], total: 5, spared: true },
    { type: 'choice', who: 'b', question: 'B: use Parry?', during: { who: 'a', does: 'Spear', how: 'attack', target: 'b' } },
    { type: 'marks', who: 'a', gained: -3, marks: 1, most: 6, cause: 'Blood' },
    { type: 'roll', who: 'a', cause: 'Into the Wind', dice: [5], total: 14, parts: [{ value: 5 }, { source: 'Wisdom', value: 2 }, { source: 'Monk level', value: 7 }] },
    { type: 'reaction', who: 'a', moment: 'free_move', used: 'B2', label: 'Move to B2 (5 feet)', feature: 'Tactical Shift' },
    { type: 'zone-added', zone: 'z', label: 'Entangle' },
    { type: 'zone-ended', zone: 'z' },
    { type: 'action', who: 'a', does: 'Abjure Foes', target: 'b', targets: ['b', 'b'] },
  ), [
    '1d8 (5) = 5 slashing plus 3d6 (1, 2, 3) = 6 slashing from Blood, 11 damage',
    '1d8 (5) = 5 Hit Points',
    '1d8 (5) = 5 slashing damage, and nobody takes it',
    'as A attacks B with Spear, B has a choice: use Parry?',
    'A spends 3 marks on Blood, 1 of 6 left',
    'Into the Wind, rolls 5, 14 (5 + 2 from Wisdom + 7 from Monk level)',
    'A uses Tactical Shift: Move to B2 (5 feet)',
    'Entangle appears',
    'Entangle ends',
    'A: Abjure Foes at B',
  ]);
});

test('nothing is said about what ends on somebody because it died', () => {
  const ends = { type: 'effect', who: 'b', effect: 'Slow', gained: false };
  assert.deepEqual(tell({ type: 'hp', who: 'b', from: 5, to: 0, max: 20 }, ends, { type: 'status', who: 'b', status: 'dead' }).slice(1), [null, 'B is dead']);
  assert.deepEqual(tell(ends), ['Slow no longer affects B']);
});

test('a replay shows the lamp, its light and where it goes', () => {
  const events = fight('a level 7 ranger (Lampbearer), a level 7 fighter and a level 7 wizard against 3 ogres and archmage');
  const lights = events.filter(({ type }) => type === 'lights');
  assert.ok(lights.some(({ lamps }) => lamps[0]?.feet === 20 && lamps[0].squares.includes(lamps[0].at)));
  const shown = framesOf(events).map(({ frame }) => frame.lamps);
  assert.ok(shown.some((lamps) => lamps.length));
  // Whoever carries it has it in its own square at every step.
  for (const { frame } of framesOf(events)) for (const { bearer, at } of frame.lamps) if (bearer) assert.equal(at, frame.creatures[bearer].at);
  assert.match(readableLog(events), /kindles the lamp, which lights 20 feet around it/);
});

test('every Arbanis subclass has its features on the sheet', () => {
  for (const { id, class: cls } of Object.values(content.catalog.subclasses).filter(({ source }) => source === 'arbanis')) {
    const from = content.catalog.classes[cls].subclass_level;
    let now = changeCharacter(newCharacter(), {}, null, content);
    for (const step of [{ do: 'class', value: cls }, { do: 'level', value: 17 }, { do: 'choice', key: `class:${cls}:${from}#subclass`, values: [id] }]) now = changeCharacter(now.build, now.carry, step, content);
    const [first] = now.sheet.features;
    assert.equal(first.kind, 'subclass', id);
    assert.equal(first.source, content.catalog.subclasses[id].name);
    assert.ok(!now.unfinished.unlisted.some(({ what }) => what === `the ${first.source}`), id);
  }
  const rogue = ['class', 'level'].reduce((now, what) => changeCharacter(now.build, now.carry, { do: what, value: what === 'class' ? 'rogue' : 17 }, content), changeCharacter(newCharacter(), {}, null, content));
  assert.equal(rogue.sheet.features.flatMap(({ features }) => features).find(({ name }) => name === 'Sneak Attack').dice, '9d6');
  assert.equal(rogue.sheet.skills.length, 18);
});
