// The tactics of the Mirage Walker, Allen's own Ranger subclass, and what its enemies make of the images.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content, withDice } from '../rules/arena.js';
import { caster } from '../rules/casters.js';
import { duel, take } from '../rules/duel.js';
import { decide } from '../../src/ai/decide.js';
import { mirageSteps } from '../../src/ai/mirage.js';
import { fullProfile } from '../../src/ai/profile.js';
import { lookAt } from '../../src/ai/score.js';
import { applyOption, legalOptions, observe } from '../../src/rules/fight.js';

const walker = (level) => hero('ranger', level, { wanted: ['mirage-walker', 'longbow', 'archery'], background: 'criminal', bonus: { dex: 2, con: 1 }, scores: { dex: 15, wis: 14, con: 13, str: 12, int: 10, cha: 8 }, name: `ai-walker-${level}` });
content.characters.set('ai-scorcher', caster('Scorcher', 'wizard', 9, ['fire-bolt', 'fireball', 'hold-person']));
content.maps.set('ai-mirage-wall', { ...content.maps.get('open-field-20x12'), id: 'ai-mirage-wall', walls: [{ from: [0, 7], to: [20, 7], blocks: ['move', 'sight'] }] });
content.profiles.set('clever', { ...[...content.profiles.values()][0], id: 'clever', cunning: 0.8 });
const choosing = (state, tactics) => decide(state, new Map(content.profiles), tactics);
const spot = (name) => ({ x: name.charCodeAt(0) - 65, y: Number(name.slice(1)) - 1 });
const images = (state) => state.encounter.zones.filter(({ after }) => after);
const pattern = structuredClone(images(take(duel([`${walker(3)} C5`], ['ogre J5']), 'feature:ranger:leave-image').state)[0]);

function mirage(level, leftSide, rightSide, { images: there = [], seen = [], change = () => {}, ...setup } = {}) {
  const me = walker(level);
  return duel(leftSide.map((x) => x.replace('ME', me)), rightSide, { ...setup, turn: setup.turn ?? me, change: (copy, find) => {
    there.forEach((square, i) => copy.encounter.zones.push({ ...structuredClone(pattern), id: `zone-${91 + i}`, by: me, point: spot(square), unaffected: copy.encounter.combatants.filter(({ side }) => side === find(me).side).map(({ id }) => id), ends: { ...pattern.ends, of: me } }));
    if (seen.length) find(me).mirage = { seen, reached: [] };
    change(copy, find, me);
  } });
}
/** All it does until its turn ends, and what it answers on the way. */
function turnOf(state, who, tactics) {
  const did = [];
  for (let i = 0; i < 60; i++) {
    const option = choosing(state, tactics);
    if (option.id === 'end-turn') break;
    did.push(option);
    ({ state } = applyOption(state, option));
    if (state.encounter.order[state.encounter.turn] !== who) break;
  }
  assert.ok(did.length < 60, 'it goes on forever');
  return { did, ids: did.map(({ id }) => id), state };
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
    given[feature ?? way.label] = way.id;
    ({ state } = applyOption(state, way));
  }
  return given;
}

test('it leaves an image in its first turn, with Hunter\'s Mark or by itself', () => {
  for (const level of [3, 7, 11, 15]) {
    const me = walker(level);
    const { ids } = turnOf(duel([`${me} C5`], ['ogre J5', 'ogre J8']), me);
    assert.ok(ids.some((id) => id.includes('image:') || id.endsWith(':leave-image')), `${level}: ${ids}`);
  }
});

test('with nobody to fight it leaves none', () => {
  const me = walker(3);
  const state = duel([`${me} C5`], ['ogre J5'], { change: (_, find) => { Object.assign(find('ogre'), { hp: 0, defeated: true }); } });
  assert.notEqual(choosing(state).id, 'feature:ranger:leave-image');
});

test('it gets away from beside an ogre with a Step', () => {
  const me = walker(7);
  const { ids, state } = turnOf(mirage(7, ['ME I5'], ['ogre J5'], { images: ['C5'] }), me);
  assert.ok(ids.some((id) => id.includes(':image-step:')), ids.join());
  assert.ok(state);
});

test('a Step that fails is not tried again and again', () => {
  const me = walker(7);
  const { ids } = turnOf(mirage(7, ['ME C7'], ['ogre C9', 'ogre D6'], { map: 'ai-mirage-wall', images: ['C9'] }), me);
  assert.ok(ids.filter((id) => id.includes(':image-step:')).length <= 1, ids.join());
});

test('it strikes A Blow from Elsewhere once its own attacks are done', () => {
  const me = walker(11);
  const { ids } = turnOf(mirage(11, ['ME C5'], ['ogre J5'], { images: ['I5', 'E9'] }), me);
  const blow = ids.findIndex((id) => id.startsWith('attack:from-image'));
  assert.ok(blow > 0, ids.join());
  assert.equal(ids.slice(0, blow).filter((id) => id.startsWith('attack:')).length, 2);
});

test('The Wrong One is for a blow that matters', () => {
  const at = (now) => answers(mirage(3, ['ME I5'], ['ogre J5'], { images: ['D5'], turn: 'ogre', change: (copy, _, me) => { copy.characters[me].state.hp.current = now; } }), `attack:Greatclub:${walker(3)}`, [[20, 15]])['The Wrong One'];
  assert.equal(at(28), 'use:zone-91');
  assert.equal(at(6), 'use:zone-91');
  const scratch = answers(mirage(15, ['ME I5'], ['rat J5'], { images: ['D5'], turn: 'rat' }), `attack:Bite:${walker(15)}`, [[20, 19]]);
  assert.equal(scratch['The Wrong One'], 'decline');
});

test('of two images it goes to the one with nobody beside it', () => {
  const me = walker(11);
  const given = answers(mirage(11, ['ME I5'], ['ogre J5', 'ogre D8'], { images: ['C8', 'E3'], turn: 'ogre-1' }), `attack:Greatclub:${me}`, [[20, 19]]);
  assert.equal(given['The Wrong One'], 'use:zone-92');
});

test('No Harm Done is for a Hold Person', () => {
  const me = walker(15);
  const given = answers(mirage(15, ['ME J5'], ['ai-scorcher D5'], { images: ['E11'], turn: 'ai-scorcher' }), `spell:hold-person:${me}`, [[20, 1]]);
  assert.equal(given['No Harm Done'], 'use:zone-91');
});

test('an enemy that suspects nothing goes for the nearer figure', () => {
  const me = walker(3);
  const near = turnOf(mirage(3, ['ME C5'], ['ogre I5'], { images: ['G5'], turn: 'ogre' }), 'ogre').ids;
  assert.ok(near.includes('attack:image:zone-91:Greatclub'), near.join());
  const far = turnOf(mirage(3, ['ME G5'], ['ogre I5'], { images: ['C5'], turn: 'ogre' }), 'ogre').ids;
  assert.ok(far.includes(`attack:Greatclub:${me}`), far.join());
});

test('so does one that looks ahead', () => {
  const state = mirage(3, ['ME B5'], ['ogre I5'], { images: ['G5'], turn: 'ogre' });
  const { ids } = turnOf(state, 'ogre', 'full');
  assert.ok(ids.includes('attack:image:zone-91:Greatclub'), ids.join());
});

test('one that has seen the trick goes for the ranger', () => {
  const me = walker(3);
  const { ids } = turnOf(mirage(3, ['ME F5'], ['ogre I5'], { images: ['G5'], turn: 'ogre', seen: ['ogre'] }), 'ogre');
  assert.ok(ids.includes(`attack:Greatclub:${me}`), ids.join());
  assert.ok(!ids.some((id) => id.startsWith('attack:image')), ids.join());
});

test('and a clever one with attacks to spare strikes the image first', () => {
  const { ids } = turnOf(mirage(11, ['ME G5'], ['assassin H5'], { images: ['G4'], turn: 'assassin', seen: ['assassin'], change: (copy) => { copy.profiles = { ...copy.profiles, assassin: 'clever' }; } }), 'assassin');
  const strikes = ids.filter((id) => id.startsWith('attack:'));
  assert.ok(strikes[0].startsWith('attack:image:zone-91'), ids.join());
  assert.ok(strikes[1].endsWith(walker(11)), ids.join());
});

test('it leaves no image that a Dimension Door is about to take it too far away from', () => {
  const me = walker(17);
  const state = duel([`${me} C5`], ['fire-giant D4']);
  const scene = lookAt(observe(state, 'left'), me, fullProfile());
  const best = { value: 0, place: { space: scene.me.space }, does: {} };
  const leaves = (bound) => mirageSteps(scene, { options: legalOptions(state), uses: [], best, plans: [best], worthOf: () => 0, bonus: null, main: 0, bound: bound && { position: spot(bound), size: 1, altitude: 0 } })
    .filter(({ option }) => option.id.endsWith(':leave-image')).map(({ option }) => option.action.to ?? spot('C5'));
  assert.equal(leaves(null).length, 1);
  assert.ok(leaves(null)[0].x < 7);
  const [near] = leaves('T1');
  assert.ok(near.x >= 7, 'one that it can still trade places with from there');
});

test('it takes a Step rather than walk away under a blow', () => {
  const me = walker(17);
  const { did, ids } = turnOf(mirage(17, ['ME G5', 'fighter A1'], ['fire-giant H5'], { images: ['G1', 'E6'], change: (copy, find) => {
    copy.characters[me].state.hp.current = 60;
    copy.characters.fighter.state.hp.current = 0;
    find('fire-giant').hp = 162;
    find(me).used.bonus_action = true;
  } }), me);
  assert.ok(ids.some((id) => id.includes(':image-step:')), ids.join());
  assert.deepEqual(did.filter(({ provokes }) => provokes?.length).map(({ label }) => label), []);
});
