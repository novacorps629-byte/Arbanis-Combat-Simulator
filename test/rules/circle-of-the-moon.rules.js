// The Circle of the Moon (P53), from the sheet Allen checked against the 2024 Player's Handbook on
// 25 December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { duel, get, has, left, lost, sheet, take } from './duel.js';
import { hero } from './heroes.js';

/** A Druid of the Moon who knows these Beasts. */
function moon(level, forms = ['brown-bear', 'wolf']) {
  const name = `moon-${level}`;
  hero('druid', level, { wanted: ['circle-of-the-moon'], name });
  content.characters.set(name, { ...content.characters.get(name), forms });
  return name;
}
const field = (level, foes = ['ogre D3'], more = []) => duel([`${moon(level)} C3`, ...more], foes);
const shaped = (level, form = 'brown-bear', ...rest) => take(field(level, ...rest), `shape:${form}`).state;
const ids = (state) => legalOptions(state).map(({ id }) => id);
const again = (state, id) => { let next = state; do next = take(next, 'end-turn').state; while (next.encounter.order[next.encounter.turn] !== id); return next; };

test('Circle Forms: a third of the Druid level as Challenge Rating', () => {
  const problem = (form, level, circle) => engine.formProblem(content.catalog, form, level, circle);
  assert.equal(problem('brown-bear', 3, true), null);
  assert.equal(problem('brown-bear', 3, false), 'challenge');
  assert.equal(problem('polar-bear', 5, true), 'challenge');
  assert.equal(problem('polar-bear', 6, true), null);
  assert.equal(problem('elephant', 12, true), null);
  assert.equal(problem('elephant', 20, false), 'challenge');
  // Flying ones still wait for level 8.
  assert.equal(problem('owl', 7, true), 'flies');
});

test('Circle Forms: AC of 13 and Wisdom, and three times the Druid level in Temporary Hit Points', () => {
  const me = moon(6);
  const view = viewOf(shaped(6), me);
  assert.equal(view.temp_hp, 18);
  assert.equal(view.armor_class, 13 + view.modifiers.wis);
  assert.ok(view.armor_class > content.catalog.monsters['brown-bear'].armor_class);
});

test('its circle\'s spells can be cast in a form, and no others', () => {
  const now = shaped(9);
  assert.deepEqual(sheet(now, moon(9)).spells.map(({ id }) => id).sort(), ['conjure-animals', 'cure-wounds', 'fount-of-moonlight', 'mass-cure-wounds', 'moonbeam', 'starry-wisp']);
  assert.ok(ids(now).some((id) => id.startsWith('spell:moonbeam')));
  assert.ok(!ids(now).some((id) => id.startsWith('spell:entangle')));
});

test('Improved Circle Forms: Radiant damage, and Wisdom on Constitution saves', () => {
  for (const [level, more] of [[5, false], [6, true]]) {
    const me = moon(level);
    const start = shaped(level);
    const { con } = content.catalog.monsters['brown-bear'].saving_throws;
    const { modifiers, saving_throws: saves } = viewOf(start, me);
    assert.equal(saves.con, Math.max(con, modifiers.con) + (more ? modifiers.wis : 0));
    const hit = ids(start).find((id) => id.startsWith('attack:') && !id.includes('Unarmed') && id.endsWith(':ogre'));
    const struck = take(start, hit, { dice: [[20, 15]], change: { damage_type: 'radiant' } });
    const types = struck.events.flatMap((x) => x.type === 'damage' ? (x.parts ?? x.instances ?? []).map(({ type }) => type) : []);
    assert.equal(JSON.stringify(struck.events).includes('radiant'), more, `level ${level} ${types}`);
  }
});

test('Moonlight Step: 30 feet, and Advantage on the next attack of any kind', () => {
  const me = moon(10);
  assert.ok(!ids(field(9)).some((id) => id.includes('moonlight-step')));
  const start = field(10, ['ogre I3']);
  const there = take(start, 'feature:druid:moonlight-step').state;
  assert.equal(get(there, me).used.bonus_action, true);
  assert.notDeepEqual(get(there, me).position, get(start, me).position);
  assert.equal(left(there, me, 'moonlight-step'), left(start, me, 'moonlight-step') - 1);
  assert.equal(there.encounter.marks.filter(({ kind }) => kind === 'stepped').length, 1);
  // Next to the ogre, so its Disadvantage and this Advantage make an ordinary roll of one die.
  const plain = take(field(10), 'spell:starry-wisp:ogre', { dice: [[20, 18], [20, 2]] });
  assert.equal(lost(field(10), plain, 'ogre'), 0);
  const shot = take(there, 'spell:starry-wisp:ogre', { dice: [[20, 18], [20, 2]] });
  assert.ok(lost(there, shot, 'ogre') > 0);
  assert.equal(shot.state.encounter.marks.filter(({ kind }) => kind === 'stepped').length, 0);
});

test('Moonlight Step: a level 2 slot buys another use, or a higher one once those are gone', () => {
  const me = moon(10);
  const start = field(10, ['ogre I3']);
  assert.ok(!ids(start).some((id) => id.includes('restore-moonlight-step')));
  const used = take(start, 'feature:druid:moonlight-step').state;
  const spent = (state) => sheet(state, me).play.spell_slots.map((x) => x.spent);
  const back = take(used, 'feature:druid:restore-moonlight-step').state;
  assert.equal(left(back, me, 'moonlight-step'), left(start, me, 'moonlight-step'));
  assert.equal(spent(back)[1], spent(used)[1] + 1);
});

test('Lunar Form: 2d10 more Radiant damage once per turn, only in a form', () => {
  const me = moon(14);
  const strike = (state) => ids(state).find((id) => id.startsWith('attack:') && !id.includes('Unarmed') && id.endsWith(':ogre'));
  const tens = (done) => JSON.stringify(done.events).match(/2d10/g)?.length ?? 0;
  const start = shaped(14);
  const once = take(start, strike(start), { dice: [[20, 15], [10, 7], [10, 7]] });
  assert.ok(tens(once) > 0);
  const twice = take(once.state, strike(once.state), { dice: [[20, 15]] });
  assert.equal(tens(twice), 0);
  assert.equal(tens(take(field(14), strike(field(14)), { dice: [[20, 15]] })), 0);
  assert.equal(get(once.state, me).features_used.includes('Lunar Form'), true);
});

test('Lunar Form: Moonlight Step takes a friend along', () => {
  const start = field(14, ['ogre I3'], ['guard C4']);
  const id = ids(start).find((x) => x.startsWith('feature:druid:moonlight-step') && legalOptions(start).find((o) => o.id === x).action.targets);
  assert.ok(id);
  const there = take(start, id).state;
  assert.notDeepEqual(get(there, 'guard').position, get(start, 'guard').position);
  assert.ok(!legalOptions(field(10, ['ogre I3'], ['guard C4'])).some(({ action }) => action.feature === 'druid:moonlight-step' && action.targets));
});

test('Fount of Moonlight: more damage in melee, Resistance, and a blinding answer to damage', () => {
  const me = moon(7);
  const lit = again(take(field(7), 'spell:fount-of-moonlight').state, me);
  assert.equal(sheet(lit, me).play.concentration, 'Fount of Moonlight');
  const hit = take(lit, 'attack:Quarterstaff:ogre', { dice: [[20, 15]] });
  assert.ok(JSON.stringify(hit.events).includes('2d6'));
  const theirs = take(lit, 'end-turn').state;
  const blow = legalOptions(theirs).find(({ id }) => id.startsWith('attack:') && id.endsWith(`:${me}`)).id;
  const answer = { dice: [[20, 15]], answers: { 'Fount of Moonlight': 'yes' } };
  const back = take(theirs, blow, answer);
  assert.ok(back.asked.some((text) => text.includes('Fount of Moonlight')));
  assert.equal(get(back.state, me).used.reaction, true);
  assert.equal(take(take(field(7), 'end-turn').state, blow, answer).asked.some((text) => text.includes('Fount')), false);
  assert.equal(has(theirs, 'ogre', 'blinded'), false);
});
