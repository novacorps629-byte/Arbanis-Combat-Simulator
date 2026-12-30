// The tactics of the Lampbearer, Allen's own Ranger subclass, and what its enemies do about the lamp.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content, withDice } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { parseSquare } from '../../src/core/grid.js';
import { heldWorth, lookAt } from '../../src/ai/score.js';
import { fullProfile } from '../../src/ai/profile.js';
import { lightFrom } from '../../src/ai/lampbearer.js';
import { applyOption, around, legalOptions, observe } from '../../src/rules/fight.js';
import { duel } from '../rules/duel.js';

const bearer = (level) => hero('ranger', level, { wanted: ['lampbearer', 'longbow', 'archery'], background: 'criminal', bonus: { dex: 2, con: 1 }, scores: { dex: 15, wis: 14, con: 13, str: 12, int: 10, cha: 8 }, name: `ai-bearer-${level}` });
const friend = hero('fighter', 5, { name: 'ai-friend', wanted: ['defense', 'champion'] });
const weak = hero('wizard', 3, { name: 'ai-weak', wanted: ['evoker'] });
const choosing = (state) => decide(state, new Map(content.profiles));
const spot = (name) => ({ x: name.charCodeAt(0) - 65, y: Number(name.slice(1)) - 1 });

function lit(level, leftSide, rightSide, { at, change = () => {}, ...setup } = {}) {
  const me = bearer(level);
  return duel(leftSide.map((x) => x.replace('ME', me)), rightSide, { ...setup, turn: setup.turn ?? me, change: (copy, find) => {
    copy.encounter.lamps = [{ id: `${me}:lamp`, by: me, bearer: me, second: false, at: at ? spot(at) : null, shut: false, kindled: { left: 10, rested: [], called: false } }];
    change(copy, find, me);
  } });
}
const hurt = (who, now) => (copy) => { copy.characters[who].state.hp.current = now; };
/** All it does until its turn ends, and what it answers on the way. */
function turnOf(state, who) {
  const did = [];
  for (let i = 0; i < 40; i++) {
    const option = choosing(state);
    if (option.id === 'end-turn') break;
    did.push(option);
    ({ state } = applyOption(state, option));
    if (state.encounter.order[state.encounter.turn] !== who) break;
  }
  return { did, state };
}
/** What it answers to each question after an option was taken. */
function answers(before, id, dice = [], change = {}) {
  const option = legalOptions(before).find((x) => x.id.startsWith(id));
  assert.ok(option, id);
  let { state } = applyOption(dice.length ? withDice(before, ...dice) : before, { ...option, action: { ...option.action, ...change } });
  const given = {};
  for (let i = 0; i < 20 && ['choice', 'reaction'].includes(legalOptions(state)[0]?.kind); i++) {
    const { feature } = state.encounter.pending?.about ?? {};
    const way = choosing(state);
    given[feature ?? way.label] = way;
    ({ state } = applyOption(state, way));
  }
  return { given, state };
}

test('it kindles the lamp early in a fight, with Hunter\'s Mark or by itself', () => {
  const me = bearer(5);
  const { state } = turnOf(duel([`${me} C5`, `${friend} D5`], ['ogre H5', 'ogre H8']), me);
  assert.ok(state.encounter.lamps?.[0].kindled);
});

test('it doesn\'t kindle the lamp with no enemy near enough for it', () => {
  const me = bearer(3);
  const { given } = answers(duel([`${me} A1`], ['ogre R9'], { map: 'open-field-20x12' }), 'spell:hunters-mark');
  assert.equal(given.Kindling?.id, 'decline');
});

test('it sets the lamp where a hurt friend stands in its light', () => {
  const me = bearer(5);
  const { did } = turnOf(lit(5, ['ME C5', `${friend} F5`], ['ogre G5'], { change: hurt(friend, 12) }), me);
  const set = did.find(({ action }) => action.type === 'lamp' && action.does === 'set');
  assert.ok(set, did.map(({ id }) => id).join());
  const { x, y } = set.action.to;
  assert.ok(Math.max(Math.abs(x - 5), Math.abs(y - 4)) <= 4, `${x},${y}`);
});

test('a hurt friend rests on Safe Ground, and one that is hardly hurt keeps its dice', () => {
  const after = (now) => answers(lit(3, ['ME C5', `${friend} E5`], ['ogre J5'], { at: 'D5', change: hurt(friend, now) }), 'end-turn').given['Safe Ground'];
  assert.equal(after(12).id, 'use:dice-1');
  assert.equal(after(43).id, 'decline');
});

test('The Call brings whoever needs the ground into the light, and nobody else', () => {
  const me = bearer(7);
  const after = (now) => answers(lit(7, ['ME C5', `${friend} K5`], ['ogre P9'], { map: 'open-field-20x12', change: hurt(friend, now) }), `lamp:set:${me}`, [], { to: spot('D5') }).given['The Call'];
  const came = after(12);
  assert.match(came.id, /^use:go:/);
  const { x, y } = parseSquare(came.to);
  assert.ok(Math.max(Math.abs(x - 3), Math.abs(y - 4)) <= 4, came.to);
  assert.equal(after(null).id, 'decline');
});

test('the second flame goes to whoever strikes hardest', () => {
  const me = bearer(11);
  const { given } = answers(duel([`${me} C5`, `${weak} C6`, `${friend} E5`], ['ogre G5']), 'feature:ranger:kindle-lamp');
  assert.equal(given['Light One from Another'].id, `use:${friend}`);
});

test('the lamp goes dark for a friend who would fall', () => {
  const { given, state } = answers(lit(15, ['ME C5', `${friend} E5`], ['ogre F5'], { turn: 'ogre', change: hurt(friend, 5) }), `attack:Greatclub:${friend}`, [[20, 19], [8, 8], [8, 8]]);
  assert.equal(given['The Lamp Goes Dark'].id, 'use:yes');
  assert.match(given['The Lamp Goes Dark: Hit Point Dice'].id, /^use:dice-/);
  assert.ok(state.characters[friend].state.hp.current > 1);
});

test('an enemy puts the lamp out when it can reach nobody, and strikes when it can', () => {
  const first = (enemy, friendAt, held) => choosing(lit(5, ['ME A1', `${friend} ${friendAt}`], [`${enemy} D5`], { at: 'C5', turn: enemy, change: (copy, find) => {
    hurt(friend, 12)(copy);
    if (held) find(enemy).conditions = ['restrained'];
  } }));
  assert.equal(first('zombie', 'B9', true).action.does, 'smother');
  assert.equal(first('ogre', 'D7', false).action.type, 'attack');
});

test('a badly hurt Lampbearer takes back a lamp that it stands outside the light of, so that it can go dark for it', () => {
  // E5 is 20 feet from H1, but outside the round Emanation (D10).
  const me = bearer(17);
  const { state } = turnOf(lit(17, ['ME E5'], ['fire-giant A5'], { at: 'H1', map: 'open-field-20x12', change: (copy, find, who) => hurt(who, 43)(copy) }), me);
  const lamp = observe(state, 'left').lamps.find(({ by }) => by === me);
  const { position: { x, y } } = state.encounter.combatants.find(({ id }) => id === me);
  assert.ok(lamp.squares.includes(`${x},${y}`), `${x},${y} with the lamp at ${lamp.at}`);
});

test('the tactics and the engine agree on which squares are in the light', () => {
  const me = bearer(17);
  const state = lit(17, ['ME E9'], ['fire-giant P9'], { at: 'H5', map: 'open-field-20x12' });
  const [{ squares }] = observe(state, 'left').lamps;
  const lights = lightFrom(around(state).map, { position: spot('H5'), size: 1 }, 20);
  assert.deepEqual([...lights].sort(), [...squares].sort());
  assert.ok(!squares.includes('4,8'), me);
});

test("a Faerie Fire that outlines an enemy counts for something before another spell ends it", () => {
  // It counted for nothing, so the ranger went to and fro between it and Hunter's Mark.
  const me = bearer(11);
  const before = lit(11, ['ME C5', `${friend} E6`], ['storm-giant H5']);
  const cast = legalOptions(before).find(({ id }) => /faerie-fire/.test(id));
  const held = (die) => {
    const { state } = applyOption(withDice(before, [20, die]), { ...cast, action: { ...cast.action, area: { point: spot('I6') } } });
    const scene = lookAt(observe(state, 'left'), me, fullProfile());
    assert.equal(scene.me.concentrating, 'Faerie Fire');
    return heldWorth(scene);
  };
  const [landed, saved] = [held(1), held(20)];
  assert.ok(landed > 3 * saved, `${landed} and ${saved}`);
});
