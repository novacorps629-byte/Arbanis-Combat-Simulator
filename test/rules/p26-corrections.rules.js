// The faults found when the Bard and the Warlock (P26) were checked against the SRD 5.2.1 a second
// time. Page numbers are from the SRD.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions, viewOf } from '../../src/rules/fight.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, find, ids, later, MAKE, only, scene, take, tough, until } from './spell-scenes.js';

const lock = (level, ...wanted) => hero('warlock', level, {
  name: `lock-${level}-${wanted.join('-')}`, wanted: ['fiend-patron', 'eldritch-blast', 'hex', ...wanted],
});
const bard = (level, ...wanted) => hero('bard', level, {
  name: `lore-${level}-${wanted.join('-')}`, wanted: ['college-of-lore', ...wanted],
});
const inspired = (me) => (copy) => { copy.characters[me].state.uses_spent['bard:bardic-inspiration'] = 0; };
const spentBy = (state, me) => state.characters[me].state.uses_spent['bard:bardic-inspiration'] ?? 0;
const bladeOf = (state, me) => viewOf(state, me).attacks.find((a) => a.pact_weapon).name;

test("Thirsting Blade's second attack is with the pact weapon only (page 74)", () => {
  const me = lock(5, 'pact-of-the-blade', 'thirsting-blade');
  const state = scene([`${me} E5`], ['ogre F5'], me, tough('ogre', me));
  const blade = bladeOf(state, me);
  const attacks = (now) => ids(now).filter((id) => id.startsWith('attack:'));
  const first = take(state, `attack:${blade}:ogre`, { dice: [MAKE] }).state;
  assert.ok(attacks(first).length > 0);
  assert.deepEqual(attacks(first).filter((id) => !id.includes(blade)), []);
  // Someone who starts with another weapon has made their one attack.
  const other = take(state, 'attack:Unarmed Strike:ogre', { dice: [MAKE] }).state;
  assert.deepEqual(attacks(other), []);
});

test('Death Ward also stops a blow that would kill outright (page 122)', () => {
  mage(7, 'death-ward');
  const state = scene(['mage C5', 'bandit D5'], ['ogre E5'], 'mage');
  const warded = take(state, 'spell:death-ward:bandit').state;
  const hit = take(later(warded, 'ogre'), 'attack:Greatclub:bandit', { dice: [MAKE, [8, 8], [8, 8], [8, 8], [8, 8]] });
  assert.equal(at(hit.state, 'bandit').hp, 1);
});

test('Gift of the Protectors saves nobody who is killed outright, or whose Warlock is dead (page 73)', () => {
  const me = lock(9, 'pact-of-the-tome', 'gift-of-the-protectors');
  const state = scene([`${me} C9`, 'bandit D5'], ['ogre E5'], 'ogre');
  const blow = (now, ...dice) => at(take(now, 'attack:Greatclub:bandit', { dice }).state, 'bandit');
  // 2d8 + 4 on a Bandit with 11 Hit Points: 11 to 21 drops it, and 22 more than it has left kills it.
  assert.equal(blow(state, [20, 15], [8, 5], [8, 5]).hp, 1);
  assert.equal(blow(state, MAKE, [8, 8], [8, 8], [8, 8], [8, 8]).defeated, true);
  const alone = later(state, 'ogre', (copy) => { copy.characters[me].state.dead = true; });
  assert.equal(blow(alone, [20, 15], [8, 5], [8, 5]).defeated, true);
});

test('Compulsion: as far as it can go first, and only then the safest route (page 117)', () => {
  const me = bard(7, 'compulsion');
  // The fighter stands where the straight way east passes, so going the whole way provokes.
  const state = scene([`${me} C5`, 'fighter I6'], ['ogre F5'], me, tough('ogre', 'fighter', me));
  const cast = legalOptions(state).find((o) => o.action.spell === 'compulsion');
  const charmed = take(state, cast, { dice: [FAIL] }).state;
  const told = take(charmed, 'spell:again:compulsion:east').state;
  const from = at(told, 'ogre').position;
  const moved = until(told, 'ogre', { dice: [FAIL] });
  assert.equal(at(moved.state, 'ogre').position.x, from.x + 8);
  assert.equal(only(moved.events, 'save').find((e) => e.who === 'ogre').cause, 'Compulsion');
  // Any horizontal direction will do.
  const slanted = until(take(charmed, 'spell:again:compulsion:southeast').state, 'ogre', { dice: [FAIL] });
  const to = at(slanted.state, 'ogre').position;
  assert.ok(to.x > from.x && to.y > from.y, JSON.stringify(to));
});

test("a hit counts for \"once per turn when you hit\" on that turn only, and an Opportunity Attack counts too (pages 72, 73 and 76)", () => {
  const me = lock(14, 'pact-of-the-blade', 'eldritch-smite', 'lifedrinker');
  const state = scene([`${me} E5`], ['ogre F5'], 'ogre', tough('ogre', me));
  const away = legalOptions(state).find((o) => o.kind === 'move' && o.provokes?.length);
  const asked = new Set();
  const answer = (smite) => (o) => {
    if (o.id.startsWith('on-hit:')) asked.add(o.id.split(':').at(-1));
    return o.id.includes('Pact Weapon') || (smite && o.id.endsWith('eldritch-smite'));
  };
  const smitten = take(state, away, { dice: [MAKE], yes: answer(true) });
  assert.deepEqual([...asked].sort(), ['eldritch-smite', 'hurl-through-hell', 'lifedrinker']);
  assert.equal(smitten.state.characters[me].state.pact_slots_spent, 1);
  assert.equal(at(smitten.state, 'ogre').conditions.includes('prone'), true);
  // On the Warlock's own turn that hit is over.
  const mine = until(take(state, away, { dice: [MAKE], yes: answer(false) }).state, me).state;
  assert.deepEqual(ids(mine).filter((id) => /eldritch-smite:ogre|lifedrinker:ogre|hurl-through-hell:ogre/.test(id)), []);
});

test('Hurl Through Hell: the target comes back even when the Warlock has died (page 76)', () => {
  const me = lock(14);
  const state = scene([`${me} C5`, 'fighter C9'], ['ogre G5'], me, tough('ogre', me));
  const hit = take(state, 'spell:eldritch-blast:ogre', { dice: [MAKE] }).state;
  const hurl = legalOptions(hit).find((o) => o.action.feature === 'warlock:hurl-through-hell');
  let now = take(take(hit, hurl, { dice: [FAIL] }).state, 'end-turn').state;
  assert.equal(at(now, 'ogre').position, null);
  now = later(now, 'fighter', (copy) => { copy.characters[me].state.dead = true; });
  for (let i = 0; i < 4; i++) now = take(now, 'end-turn').state;
  assert.ok(at(now, 'ogre').position);
});

test('Peerless Skill can turn more than one attack of a spell, each for a use (page 35)', () => {
  const me = bard(14, 'scorching-ray');
  const state = scene([`${me} C5`], ['warrior-veteran G5'], me, (copy, get) => {
    tough('warrior-veteran')(copy, get);
    inspired(me)(copy);
  });
  const ray = legalOptions(state).find((o) => o.action.spell === 'scorching-ray');
  let helped = 0;
  const { state: after, events } = take(state, ray, {
    dice: [[20, 7], [10, 10], [20, 7], [10, 10]],
    yes: (o, now) => now.encounter.pending?.kind === 'peerless_skill' && o.id === 'use' && ++helped,
  });
  assert.ok(helped >= 2 && only(events, 'attack').filter((e) => e.hit).length >= 2);
  assert.equal(spentBy(after, me), helped);
});

test("Peerless Skill on Dispel Magic's ability check costs a use when it helps (pages 35 and 124)", () => {
  const me = bard(14, 'dispel-magic');
  mage(9, 'hold-monster');
  const state = scene([`${me} C5`, 'fighter D5'], ['mage G5'], 'mage', (copy, get) => { tough('mage')(copy, get); inspired(me)(copy); });
  const held = take(state, 'spell:hold-monster:fighter', { dice: [FAIL] }).state;
  const dispel = legalOptions(later(held, me, inspired(me))).find((o) => o.action.spell === 'dispel-magic' && o.action.slot_level === 3 && o.target === 'fighter');
  assert.ok(dispel);
  const { state: after } = take(later(held, me, inspired(me)), dispel, {
    dice: [[20, 5], [10, 10]],
    yes: (o, now) => now.encounter.pending?.kind === 'peerless_skill' && o.id === 'use',
  });
  assert.equal(viewOf(after, 'fighter').conditions.includes('paralyzed'), false);
  assert.equal(spentBy(after, me), 1);
});

test('Hex keeps the ability that was chosen when it was cast (page 140)', () => {
  const me = lock(3);
  const state = scene([`${me} C5`], ['bandit E5', 'ogre G5'], me, tough('ogre', me));
  const hexed = take(state, 'spell:hex:str:bandit').state;
  const free = later(hexed, me, (copy, get) => { get('bandit').hp = 0; get('bandit').defeated = true; });
  const move = legalOptions(free).find((o) => o.action.type === 'move_mark' && o.target === 'ogre');
  assert.equal(move.choose?.ability, undefined);
  const { encounter } = engine.applyEncounterAction(free.encounter, { ...move.action, ability: 'wis' }, context(free));
  const kept = encounter.marks.filter((m) => m.on === 'ogre' && m.modifier).map((m) => m.modifier.abilities);
  assert.deepEqual(kept, [['str']]);
});

test("Lifedrinker spends no Hit Point Die while Chill Touch keeps the Warlock from regaining Hit Points (pages 73 and 115)", () => {
  const me = lock(9, 'pact-of-the-blade', 'lifedrinker');
  const state = scene([`${me} E5`], ['ogre F5'], me, (copy, get) => {
    get('ogre').hp = 500;
    copy.characters[me].state.hp.current = 20;
    copy.encounter.marks.push({ kind: 'no_healing', label: 'Chill Touch', by: 'ogre', on: me, ends: { at: 'end', of: 'ogre', count: 1, skip_current: false }, damage: null });
  });
  const hit = take(state, `attack:${bladeOf(state, me)}:ogre`, { dice: [MAKE, [8, 4]] });
  const drink = legalOptions(hit.state).find((o) => o.action.feature?.endsWith(':lifedrinker'));
  const { state: after } = take(hit.state, drink, { change: { heal: true }, dice: [[6, 5]] });
  assert.equal(viewOf(after, me).hp, 20);
  assert.equal(after.characters[me].state.hit_dice_spent['8'] ?? 0, 0);
});
