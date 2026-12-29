// The Wild Night Domain, Allen's own Cleric subclass, from the draft in the outline as revised on 29
// December 2026. Every feature is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction } from '../../engine/dist/index.js';
import { legalOptions } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, has, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const cleric = (level) => hero('cleric', level, { wanted: ['wild-night-domain', 'stealth', 'sacred-flame'], name: `night-${level}` });
const friend = hero('fighter', 5, { name: 'night-friend', wanted: ['defense', 'champion'] });
content.characters.set('night-blaster', caster('Blaster', 'warlock', 5, ['eldritch-blast']));
content.characters.set('night-burner', caster('Burner', 'sorcerer', 9, ['fire-bolt', 'shocking-grasp', 'hold-person']));

content.characters.set('night-rays', caster('Rays', 'sorcerer', 5, ['scorching-ray']));
content.characters.set('night-steel', caster('Steel', 'wizard', 9, ['steel-wind-strike']));

const MASK = "use The Fox's Mask (";
const BACK = "use The Fox's Mask: Backfire";
const NEARLY = 'use Nearly Had Me';
const LEADS = 'use The Youngest Leads';
const SNOW = 'use First Snow';
const PULL = "feature:cleric:the-foxs-mask";
const CLUB = (who) => `attack:Greatclub:${who}`;
const MISS = [[20, 2]];
const FAILS = [[20, 1], [20, 1]];
const GROUND = { [BACK]: 'ground', [MASK]: 'use' };

const asks = (done, text) => done.asked.filter((x) => x.includes(text));
const marks = (state, kind) => state.encounter.marks.filter((m) => m.kind === kind);
const night = (level, leftSide, rightSide, { mask = true, snow = false, change = () => {}, ...setup } = {}) => {
  const me = cleric(level);
  return duel(leftSide.map((x) => x.replace('ME', me)), rightSide, { ...setup, change: (copy, find) => {
    if (mask) copy.characters[me].state.active = ['cleric:the-foxs-mask'];
    if (snow) copy.encounter.marks.push({ kind: 'snowing', label: 'First Snow', by: me, on: me, ends: null, damage: null });
    change(copy, find, me);
  } });
};
/** The ogre's turn, beside the Cleric. */
const beside = (level = 3, setup = {}, foes = ['ogre D5']) => night(level, ['ME C5'], foes, { turn: 'ogre', ...setup });

test('its features come at levels 3, 6 and 17, with one of four skills', () => {
  const at = { foxs_mask: 3, nearly_had_me: 6, first_snow: 17 };
  for (const level of [3, 5, 6, 16, 17, 20]) {
    const { rules, actions, skills } = sheet(night(level, ['ME C5'], ['ogre D5']), cleric(level));
    for (const [rule, from] of Object.entries(at)) assert.equal(rules.includes(rule), level >= from, `${rule} at ${level}`);
    assert.ok(actions.some(({ subclass }) => subclass === 'the_foxs_mask'));
    assert.ok(skills.find(({ skill }) => skill === 'stealth').proficient_from);
  }
});

test('Wild Night Domain Spells, by Cleric level', () => {
  const always = (level) => sheet(night(level, ['ME C5'], ['ogre D5']), cleric(level)).spells.filter((x) => x.always_prepared).map(({ id }) => id);
  const lists = { 3: ['enlarge-reduce', 'faerie-fire', 'hideous-laughter', 'pass-without-trace'], 5: ['conjure-animals', 'slow'], 7: ['freedom-of-movement', 'polymorph'], 9: ['mislead', 'seeming'] };
  for (const [from, spells] of Object.entries(lists)) for (const id of spells) {
    assert.ok(always(Number(from)).includes(id), id);
    if (from > 3) assert.ok(!always(from - 1).includes(id), id);
  }
});

// --- pulling down the mask -----------------------------------------------------------------------

test('the mask is a Bonus Action and a use of Channel Divinity, and lasts ten rounds', () => {
  const me = cleric(3);
  const before = night(3, ['ME C5'], ['ogre N5'], { mask: false });
  const { state } = take(before, PULL);
  assert.equal(get(state, me).used.bonus_action, true);
  assert.equal(get(state, me).used.action, false);
  assert.equal(left(before, me, 'channel-divinity') - left(state, me, 'channel-divinity'), 1);
  assert.deepEqual(state.characters[me].state.active, ['cleric:the-foxs-mask']);
  let now = state;
  let rounds = 0;
  while (now.characters[me].state.active.length && rounds < 15) {
    now = take(take(now, 'end-turn').state, 'end-turn').state;
    rounds += 1;
  }
  assert.equal(rounds, 10);
});

test('the mask ends when the Cleric is Incapacitated', () => {
  const me = cleric(3);
  const before = night(3, ['ME C5'], ['night-burner G5'], { turn: 'night-burner' });
  const { state } = take(before, `spell:hold-person:${me}`, { dice: [[20, 1]] });
  assert.ok(has(state, me, 'paralyzed'));
  assert.deepEqual(state.characters[me].state.active, []);
});

test('the youngest leads: an ally within 30 feet moves for its Reaction, and provokes nothing', () => {
  const before = (at, setup = {}) => night(3, ['ME C5', `${friend} ${at}`], ['ogre H6'], { mask: false, ...setup });
  const go = { 'use:go:': 'go:3,2', [LEADS]: `use:${friend}` };
  const start = before('G5');
  const done = take(start, PULL, { answers: go });
  const { x, y } = get(done.state, friend).position;
  assert.notDeepEqual({ x, y }, get(start, friend).position);
  assert.equal(get(done.state, friend).used.reaction, true);
  assert.equal(get(done.state, 'ogre').used.reaction, false);
  assert.equal(asks(done, 'Opportunity').length, 0);
  assert.equal(asks(take(before('I5'), PULL), LEADS).length, 1, '30 feet');
  assert.equal(asks(take(before('J5'), PULL), LEADS).length, 0, '35 feet');
  assert.equal(asks(take(before('E5', { change: (_, find) => { find(friend).used.reaction = true; } }), PULL), LEADS).length, 0, 'no Reaction left');
  const stays = take(start, PULL);
  assert.equal(get(stays.state, friend).used.reaction, false, 'it can say no');
});

// --- It backfires --------------------------------------------------------------------------------

test('Into the Ground: the attacker takes the damage of its own miss, and is Prone', () => {
  const before = beside();
  const done = take(before, CLUB(cleric(3)), { dice: [...MISS, ...FAILS, [8, 5], [8, 6]], answers: GROUND });
  assert.equal(lost(before, done, 'ogre'), 15);
  assert.equal(lost(before, done, cleric(3)), 0);
  assert.ok(has(done.state, 'ogre', 'prone'));
  assert.equal(marks(done.state, 'backfired').length, 1);
  assert.match(readableLog([...before.opening, ...done.events]), /Into the Ground/);
});

test('without the mask, on a hit or on a successful save nothing backfires', () => {
  const me = cleric(3);
  assert.equal(asks(take(beside(3, { mask: false }), CLUB(me), { dice: MISS }), MASK).length, 0);
  assert.equal(asks(take(beside(), CLUB(me), { dice: [[20, 19], [8, 1], [8, 1]] }), MASK).length, 0);
  const before = beside();
  const saved = take(before, CLUB(me), { dice: [...MISS, [20, 20], [20, 20]], answers: GROUND });
  assert.equal(lost(before, saved, 'ogre'), 0);
  assert.ok(!has(saved.state, 'ogre', 'prone'));
  assert.equal(marks(saved.state, 'backfired').length, 0, 'it can try again with a later miss');
});

test('a larger attacker saves with Disadvantage, against the spell save DC', () => {
  const me = cleric(3);
  const saveOf = (id, strike) => only(take(night(3, ['ME C5'], [`${id} D5`], { turn: id }), strike, { dice: MISS, answers: GROUND }).events, 'save')[0];
  const big = saveOf('ogre', CLUB(me));
  assert.equal(big.dice.length, 2);
  assert.equal(big.dc, sheet(beside(), me).spellcasting[0].save_dc);
  assert.equal(big.ability, 'dex');
  assert.equal(saveOf('bandit', `attack:Scimitar:${me}`).dice.length, 1);
});

test('once an attack backfires, no other can until the start of its next turn', () => {
  const me = cleric(3);
  const before = night(3, ['ME C5'], ['ogre D5', 'bandit C4'], { turn: 'ogre' });
  const one = take(before, CLUB(me), { dice: [...MISS, ...FAILS], answers: GROUND }).state;
  const next = take(one, 'end-turn').state;
  assert.equal(asks(take(next, `attack:Scimitar:${me}`, { dice: MISS }), MASK).length, 0);
  // Its own turn starts, and is over again.
  const again = take(take(next, 'end-turn').state, 'end-turn').state;
  assert.equal(marks(again, 'backfired').length, 0);
  assert.equal(get(again, 'ogre').id, again.encounter.order[again.encounter.turn]);
  assert.equal(asks(take(take(again, 'move:stand').state, CLUB(me), { dice: [[20, 2]] }), MASK).length, 1);
});

test('an ally within 30 feet is protected, one further away is not', () => {
  const swing = (at, setup) => asks(take(night(3, [`ME ${at}`, `${friend} J5`], ['ogre K5'], { turn: 'ogre', ...setup }), CLUB(friend), { dice: MISS }), MASK).length;
  assert.equal(swing('D5'), 1, '30 feet');
  assert.equal(swing('C5'), 0, '35 feet');
  assert.equal(swing('D5', { change: (copy, _, me) => { copy.characters[me].state.conditions = ['blinded']; } }), 0, 'it can\'t see the ogre');
});

test('Into a Friend: another enemy within the reach of the attack, and nobody falls', () => {
  const me = cleric(3);
  const before = night(3, ['ME C5'], ['ogre D5', 'bandit F5', 'guard I5'], { turn: 'ogre' });
  const done = take(before, CLUB(me), { dice: [...MISS, ...FAILS, [8, 5], [8, 6]], answers: { [BACK]: 'friend:bandit', [MASK]: 'use' } });
  assert.equal(lost(before, done, 'bandit'), 15);
  assert.equal(lost(before, done, 'ogre'), 0);
  assert.ok(!has(done.state, 'ogre', 'prone') && !has(done.state, 'bandit', 'prone'));
  const [ways] = asks(done, BACK);
  assert.ok(ways.includes('friend:bandit') && !ways.includes('friend:guard') && !ways.includes('friend:ogre'), ways);
});

test('Resistance counts, and none of the other effects of the attack come with it', () => {
  const me = cleric(3);
  const resists = beside(3, { change: (_, find) => { find('ogre').temp_hp = 4; } });
  const soaked = take(resists, CLUB(me), { dice: [...MISS, ...FAILS, [8, 5], [8, 6]], answers: GROUND });
  assert.equal(lost(resists, soaked, 'ogre'), 11, 'Temporary Hit Points go first');
  // A ghoul's Claw paralyzes whoever fails a save.
  const before = night(3, ['ME C5'], ['ghoul D5', 'bandit D4'], { turn: 'ghoul' });
  const done = take(before, `attack:Claw:${me}`, { dice: [...MISS, [20, 1]], answers: { [BACK]: 'friend:bandit', [MASK]: 'use' } });
  assert.ok(lost(before, done, 'bandit') > 0);
  assert.equal(only(done.events, 'save').length, 1);
  assert.ok(!has(done.state, 'bandit', 'paralyzed'));
  // A skeleton is Vulnerable to Bludgeoning damage.
  const brittle = night(3, ['ME C5'], ['ogre D5', 'skeleton F5'], { turn: 'ogre' });
  const broken = take(brittle, CLUB(me), { dice: [...MISS, ...FAILS, [8, 5], [8, 6]], answers: { [BACK]: 'friend:skeleton', [MASK]: 'use' } });
  assert.equal(lost(brittle, broken, 'skeleton'), 30);
});

test('any attack roll can backfire: spells and ranged attacks too, and only a melee attack ends Prone', () => {
  const me = cleric(3);
  const grasp = night(3, ['ME C5'], ['night-burner D5'], { turn: 'night-burner' });
  const done = take(grasp, `spell:shocking-grasp:${me}`, { dice: [...MISS, [20, 1], [8, 3], [8, 4]], answers: GROUND });
  assert.equal(lost(grasp, done, 'night-burner'), 7);
  assert.ok(has(done.state, 'night-burner', 'prone'));
  const far = night(3, ['ME C5'], ['night-burner H5', 'bandit J6'], { turn: 'night-burner' });
  const own = take(far, `spell:fire-bolt:${me}`, { dice: [...MISS, [20, 1], [10, 3], [10, 4]], answers: GROUND });
  assert.equal(lost(far, own, 'night-burner'), 7);
  assert.ok(!has(own.state, 'night-burner', 'prone'));
  const other = take(far, `spell:fire-bolt:${me}`, { dice: [...MISS, [20, 1], [10, 3], [10, 4]], answers: { [BACK]: 'friend:bandit', [MASK]: 'use' } });
  assert.equal(lost(far, other, 'bandit'), 7);
  const thrown = night(3, ['ME C5'], ['ogre G5', 'bandit J6'], { turn: 'ogre' });
  const javelin = legalOptions(thrown).find(({ kind, id }) => kind === 'attack' && id.includes('Javelin'));
  const back = take(thrown, javelin, { dice: [...MISS, ...FAILS], answers: GROUND });
  assert.ok(lost(thrown, back, 'ogre') > 0);
  assert.ok(!has(back.state, 'ogre', 'prone'));
});

test('each ray of a spell is an attack of its own', () => {
  const me = cleric(3);
  const before = night(3, ['ME C5'], ['night-blaster H5'], { turn: 'night-blaster' });
  const rays = legalOptions(before).find(({ id }) => id.startsWith('spell:eldritch-blast'));
  // Both rays miss. The blaster makes the first save, before the second ray, and fails the other.
  const done = take(before, rays, { dice: [[20, 2], [20, 20], [20, 2], [20, 1], [10, 6]], answers: GROUND });
  assert.deepEqual(only(done.events, 'attack').map(({ hit }) => hit), [false, false]);
  assert.deepEqual(only(done.events, 'save').map(({ success }) => success), [true, false]);
  assert.ok(lost(before, done, 'night-blaster') > 0);
  assert.equal(marks(done.state, 'backfired').length, 1);
});

// --- Nearly Had Me -------------------------------------------------------------------------------

test('Nearly Had Me: a Reaction and a use, and the enemy rolls one new d20', () => {
  const me = cleric(6);
  const before = beside(6, { mask: false });
  const done = take(before, CLUB(me), { dice: [[20, 19], [20, 3]], answers: { [NEARLY]: 'use' } });
  assert.equal(lost(before, done, me), 0);
  assert.equal(get(done.state, me).used.reaction, true);
  assert.equal(left(before, me, 'nearly-had-me') - left(done.state, me, 'nearly-had-me'), 1);
  const still = take(before, CLUB(me), { dice: [[20, 15], [20, 19], [8, 1], [8, 1]], answers: { [NEARLY]: 'use' } });
  assert.equal(lost(before, still, me), 6, 'the new roll counts');
  assert.equal(asks(take(beside(5, { mask: false }), CLUB(cleric(5)), { dice: [[20, 19]] }), NEARLY).length, 0, 'from level 6');
  assert.equal(asks(take(before, CLUB(me), { dice: MISS }), NEARLY).length, 0, 'not on a miss');
});

test('Nearly Had Me ignores Advantage, and undoes a Critical Hit', () => {
  const me = cleric(6);
  const before = beside(6, { mask: false, change: (copy) => { copy.characters[me].state.conditions = ['prone']; } });
  const done = take(before, CLUB(me), { dice: [[20, 20], [20, 18], [20, 2]], answers: { [NEARLY]: 'use' } });
  assert.equal(only(done.events, 'attack')[0].mode, 'advantage');
  assert.equal(only(done.events, 'attack')[0].d20, 2);
  assert.equal(lost(before, done, me), 0);
});

test('Nearly Had Me: as often as its Wisdom modifier, for allies within 30 feet, until a Long Rest', () => {
  const me = cleric(6);
  const { play, modifiers } = sheet(beside(6), me);
  assert.equal(play.uses.find(({ key }) => key.endsWith(':nearly-had-me')).max, modifiers.wis);
  const hits = (at, change = () => {}) => asks(take(night(6, [`ME ${at}`, `${friend} J5`], ['ogre K5'], { turn: 'ogre', mask: false, change }), CLUB(friend), { dice: [[20, 19]] }), NEARLY).length;
  assert.equal(hits('D5'), 1);
  assert.equal(hits('C5'), 0);
  assert.equal(hits('D5', (_, find) => { find(me).used.reaction = true; }), 0);
  const spent = beside(6, { change: (copy) => { copy.characters[me].state.uses_spent = { 'cleric:nearly-had-me': modifiers.wis }; } });
  assert.equal(left(spent, me, 'nearly-had-me'), 0);
  assert.equal(asks(take(spent, CLUB(me), { dice: [[20, 19]] }), NEARLY).length, 0);
  const { build, state } = spent.characters[me];
  const rested = applyAction(build, state, content.catalog, { type: 'long_rest' }).state;
  assert.equal(left({ ...spent, characters: { [me]: { build, state: rested } } }, me, 'nearly-had-me'), modifiers.wis);
});

test('a hit that misses after all can backfire', () => {
  const me = cleric(6);
  const before = beside(6);
  const done = take(before, CLUB(me), { dice: [[20, 19], [20, 3], ...FAILS, [8, 5], [8, 6]], answers: { [NEARLY]: 'use', ...GROUND } });
  assert.equal(lost(before, done, me), 0);
  assert.equal(lost(before, done, 'ogre'), 15);
});

test('Nearly Had Me works on a spell\'s attack roll', () => {
  const me = cleric(6);
  const before = night(6, ['ME C5'], ['night-burner H5'], { turn: 'night-burner', mask: false });
  const done = take(before, `spell:fire-bolt:${me}`, { dice: [[20, 19], [20, 3]], answers: { [NEARLY]: 'use' } });
  assert.equal(lost(before, done, me), 0);
});

/** An enemy's Hold Person at `who`, with this d20 first. */
const held = (level, sides, who, first, { answers = { [NEARLY]: 'use' }, again = [], ...setup } = {}) => {
  const before = night(level, sides, ['night-burner G5'], { turn: 'night-burner', mask: false, ...setup });
  return { before, ...take(before, `spell:hold-person:${who}`, { dice: [[20, first], ...again], answers }) };
};

test('Nearly Had Me: a failed save against an enemy\'s spell is made again, with one new d20', () => {
  const me = cleric(6);
  const done = held(6, ['ME C5'], me, 1, { again: [[20, 20]], mask: true });
  assert.ok(!has(done.state, me, 'paralyzed'));
  assert.equal(get(done.state, me).used.reaction, true);
  assert.equal(left(done.before, me, 'nearly-had-me') - left(done.state, me, 'nearly-had-me'), 1);
  assert.equal(asks(done, MASK).length, 0, 'the spell doesn\'t backfire');
  assert.match(readableLog([...done.before.opening, ...done.events]), /Nearly Had Me makes it roll again, 1 then 20/);
  assert.ok(has(held(6, ['ME C5'], me, 2, { again: [[20, 1]] }).state, me, 'paralyzed'), 'the new roll counts');
  assert.ok(has(held(6, ['ME C5'], me, 1, { answers: {} }).state, me, 'paralyzed'));
  assert.equal(asks(held(6, ['ME C5'], me, 20), NEARLY).length, 0, 'not after a success');
  assert.equal(asks(held(5, ['ME C5'], cleric(5), 1), NEARLY).length, 0, 'from level 6');
});

test('Nearly Had Me: an ally\'s save too, within 30 feet and in sight', () => {
  const asked = (at, setup) => asks(held(6, [`ME ${at}`, `${friend} J5`], friend, 1, setup), NEARLY).length;
  assert.equal(asked('D5'), 1);
  assert.equal(asked('C5'), 0, '35 feet');
  const blind = { change: (copy, _, me) => { copy.characters[me].state.conditions = ['blinded']; } };
  assert.equal(asked('D5', blind), 0);
  assert.equal(asked('D5', { change: (_, find) => { find(cleric(6)).used.reaction = true; } }), 0);
});

test('Nearly Had Me: not for a save against something that isn\'t a spell, or against a friend\'s spell', () => {
  const me = cleric(6);
  const ghoul = night(6, ['ME C5'], ['ghoul D5'], { turn: 'ghoul', mask: false });
  const claw = take(ghoul, `attack:Claw:${me}`, { dice: [[20, 19], [4, 1], [4, 1], [20, 1]] });
  assert.equal(only(claw.events, 'save').length, 1);
  assert.equal(asks(claw, 'Nearly Had Me').length, 1, 'only for the hit');
  const own = night(6, ['ME C5', 'night-burner G5'], ['ogre N5'], { turn: 'night-burner', mask: false });
  const cast = legalOptions(own).find(({ id }) => id === `spell:hold-person:${me}`);
  if (cast) assert.equal(asks(take(own, cast, { dice: [[20, 1]] }), NEARLY).length, 0);
});

test('Nearly Had Me: the save against an enemy\'s Counterspell', () => {
  const me = cleric(6);
  const before = night(6, ['ME C5'], ['mage9 H5'], { mask: false });
  const done = take(before, 'spell:guiding-bolt:mage9', { dice: [[20, 1], [20, 20]], answers: { Counterspell: 'use', [NEARLY]: 'use' } });
  assert.equal(only(done.events, 'save')[0].success, true);
  assert.equal(left(before, me, 'nearly-had-me') - left(done.state, me, 'nearly-had-me'), 1);
});

test('Nearly Had Me: a save at the end of a later turn is against the spell as well', () => {
  const me = cleric(6);
  const { state } = held(6, [`ME D5`, `${friend} J5`], friend, 1, { answers: {} });
  assert.ok(has(state, friend, 'paralyzed'));
  let now = state;
  let asked = 0;
  for (let i = 0; i < 3 && !asked; i++) {
    const done = take(now, 'end-turn', { dice: [[20, 1]] });
    asked = asks(done, NEARLY).length;
    now = done.state;
  }
  assert.equal(asked, 1);
  assert.equal(get(now, me).used.reaction, false, 'it said no');
});

// --- First Snow ----------------------------------------------------------------------------------

test('First Snow comes with the mask, once per Long Rest, or for a slot of level 7 or higher', () => {
  const me = cleric(17);
  const before = night(17, ['ME C5'], ['ogre N5'], { mask: false });
  const snowed = take(before, PULL, { answers: { [SNOW]: 'snow' } });
  assert.equal(marks(snowed.state, 'snowing').length, 1);
  assert.equal(left(snowed.state, me, 'first-snow'), 0);
  const without = take(before, PULL);
  assert.equal(marks(without.state, 'snowing').length, 0);
  assert.equal(left(without.state, me, 'first-snow'), 1);
  const later = structuredClone(snowed.state);
  const again = night(17, ['ME C5'], ['ogre N5'], { mask: false, change: (copy) => { copy.characters[me].state = { ...later.characters[me].state, active: [] }; } });
  const paid = take(again, PULL, { answers: { [SNOW]: 'slot-7' } });
  assert.equal(marks(paid.state, 'snowing').length, 1);
  const seventh = (state) => sheet(state, me).play.spell_slots.find(({ level }) => level === 7).spent;
  assert.equal(seventh(paid.state) - seventh(again), 1);
  assert.equal(asks(paid, SNOW)[0].includes('slot-6'), false);
  assert.equal(asks(take(night(16, ['ME C5'], ['ogre N5'], { mask: false }), PULL), SNOW).length, 0);
});

test('Lost in the white: Disadvantage on the first attack roll of each turn, within 60 feet', () => {
  const me = cleric(17);
  const modes = (at, snow) => {
    const before = night(17, [`ME ${at}`, `${friend} P5`], ['ogre Q5'], { turn: 'ogre', snow });
    return only(take(before, CLUB(friend)).events, 'attack')[0].mode;
  };
  assert.equal(modes('E5', true), 'disadvantage', '60 feet');
  assert.notEqual(modes('E5', false), 'disadvantage');
  assert.notEqual(modes('D5', true), 'disadvantage', '65 feet');
  // A captain attacks twice.
  const captain = night(17, ['ME C5'], ['bandit-captain D5'], { turn: 'bandit-captain', snow: true });
  const strike = legalOptions(captain).find(({ id }) => id.startsWith('attack:Scimitar') || id.startsWith('multiattack')).id;
  const first = take(captain, strike, { dice: [[20, 2], [20, 2]] });
  const second = take(first.state, `attack:Scimitar:${me}`, { dice: MISS });
  assert.equal(only(first.events, 'attack')[0].mode, 'disadvantage');
  assert.notEqual(only(second.events, 'attack')[0].mode, 'disadvantage');
});

test('an Opportunity Attack on someone else\'s turn is not made on its own turn', () => {
  const before = night(17, ['ME C5', `${friend} F5`], ['ogre G5'], { turn: friend, snow: true });
  const move = legalOptions(before).find(({ kind, provokes }) => kind === 'move' && provokes?.includes('ogre'));
  const done = take(before, move, { answers: { 'Opportunity Attack': 'Greatclub' } });
  assert.notEqual(only(done.events, 'attack')[0].mode, 'disadvantage');
});

test('The whole hunt: every ally in the snow is protected', () => {
  const swing = (snow) => asks(take(night(17, ['ME C5', `${friend} L5`], ['ogre M5'], { turn: 'ogre', snow }), CLUB(friend), { dice: [[20, 2], [20, 2]] }), MASK).length;
  assert.equal(swing(true), 1);
  assert.equal(swing(false), 0);
});

test('Nobody is safe: in the snow two attacks can backfire before its next turn, and not three', () => {
  const me = cleric(17);
  const asked = (snow) => {
    const start = night(17, ['ME C5'], ['ogre D5', 'bandit C4', 'guard B5'], { turn: 'ogre', snow });
    let state = start;
    return [CLUB(me), `attack:Scimitar:${me}`, `attack:Spear:${me}`].map((swing) => {
      const done = take(state, swing, { dice: [[20, 2], [20, 2], [20, 1], [20, 1]], answers: GROUND });
      state = take(done.state, 'end-turn').state;
      return asks(done, MASK).length;
    });
  };
  assert.deepEqual(asked(true), [1, 1, 0]);
  assert.deepEqual(asked(false), [1, 0, 0]);
});

test('the snow stops with the mask', () => {
  const me = cleric(17);
  const before = night(17, ['ME C5'], ['night-burner G5'], { turn: 'night-burner', snow: true });
  const { state } = take(before, `spell:hold-person:${me}`, { dice: [[20, 1]] });
  assert.ok(has(state, me, 'paralyzed'));
  assert.equal(marks(state, 'snowing').length, 0);
});

// --- after Antigravity's third review ------------------------------------------------------------

test('a ray that backfires does so before the next one is rolled, which never comes when the caster falls', () => {
  const me = cleric(3);
  const start = (hp) => night(3, ['ME C5'], ['night-rays H5'], { turn: 'night-rays', change: (copy) => { copy.characters['night-rays'].state.hp.current = hp; } });
  const dice = [[20, 1], [20, 1]];
  const weak = start(3);
  const fallen = take(weak, `spell:scorching-ray:${me}`, { dice, answers: GROUND });
  assert.equal(only(fallen.events, 'attack').length, 1, 'the other two rays are never rolled');
  assert.equal(lost(weak, fallen, me), 0);
  assert.equal(lost(weak, fallen, 'night-rays'), 3);
  const slots = (state) => sheet(state, 'night-rays').play.spell_slots.reduce((all, { spent }) => all + spent, 0);
  assert.equal(slots(fallen.state) - slots(weak), 1, 'the slot is spent all the same');
  const well = start(40);
  const goes_on = take(well, `spell:scorching-ray:${me}`, { dice, answers: GROUND });
  assert.deepEqual(goes_on.events.filter(({ type }) => type === 'attack' || type === 'save').map(({ type }) => type), ['attack', 'save', 'attack', 'attack']);
  assert.ok(lost(well, goes_on, 'night-rays') > 0);
});

test('a melee spell\'s next attack is made from the ground, once the first has backfired', () => {
  const me = cleric(3);
  const before = night(3, ['ME C5', `${friend} D4`], ['night-steel E5'], { turn: 'night-steel' });
  const done = take(before, `spell:steel-wind-strike:${friend}`, { dice: [[20, 2], [20, 1]], answers: GROUND, change: { targets: [friend, me] } });
  assert.ok(has(done.state, 'night-steel', 'prone'));
  assert.deepEqual(only(done.events, 'attack').map(({ mode }) => mode), [undefined, 'disadvantage']);
});

test('the mask is gone for a later ray when an earlier one has dropped the Cleric', () => {
  const me = cleric(3);
  const before = night(3, ['ME C5'], ['night-rays H5'], { turn: 'night-rays', change: (copy) => { copy.characters[me].state.hp.current = 4; } });
  const done = take(before, `spell:scorching-ray:${me}`, { dice: [[20, 19], [6, 3], [6, 3], [20, 1], [20, 1]], answers: GROUND });
  assert.equal(lost(before, done, me), 4);
  assert.equal(asks(done, MASK).length, 0);
});

test('Magic Resistance helps against the mask, because Channel Divinity is magic', () => {
  const me = cleric(3);
  const saveOf = (id, strike) => {
    const before = night(3, ['ME C5'], [`${id} D5`], { turn: id });
    return only(take(before, `attack:${strike}:${me}`, { dice: [...MISS, [20, 2], [20, 3]], answers: GROUND }).events, 'save')[0];
  };
  const imp = saveOf('imp', 'Sting');
  assert.deepEqual([imp.mode, imp.dice.length], ['advantage', 2]);
  assert.equal(saveOf('bandit', 'Scimitar').dice.length, 1);
});
