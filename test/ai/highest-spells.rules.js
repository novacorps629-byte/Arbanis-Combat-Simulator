// The tactics use the spells of levels 6 to 9 sensibly (Build Plan, P27), and leave them alone when
// they would do nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption, createFight, legalOptions, whyNot } from '../../src/rules/fight.js';
import { content, onTurnOf } from '../rules/arena.js';
import { hero, mage } from '../rules/heroes.js';
import { at, FAIL, find, ids as idsOf, later, scene, take, tough } from '../rules/spell-scenes.js';

const profiles = new Map(content.profiles).set('coward', { retreat: { whenHpBelow: 0.99, whenLeaderFalls: false } });
/** Everything one creature does in its turn. */
const turnOf = (state, who, tactics = 'fast') => {
  const done = [];
  const events = [];
  for (let i = 0; i < 25; i++) {
    const option = decide(state, profiles, tactics);
    assert.deepEqual(whyNot(state, option), []);
    if (option.id === 'end-turn' || (option.who !== who && !state.encounter.pending && !state.asking.length)) break;
    if (option.who === who) done.push(option);
    const next = applyOption(state, option);
    state = next.state;
    events.push(...next.events);
    if (state.over) break;
  }
  return { state, done, events, ids: done.map(({ id }) => id) };
};
/** Only the highest slots are left, so that nothing smaller is in the way. */
const spent = (copy) => { copy.characters.mage.state.spell_slots_spent = [4, 3, 3, 3, 3]; };
const carries = (...items) => (copy) => { for (const item of items) copy.characters.mage.state.inventory.push({ id: item, item, qty: 1, equipped: false, attuned: false, base: null }); };
const all = (...changes) => (copy, get) => { for (const change of changes) change(copy, get); };
const facing = (foes, spells, change = () => {}, friends = ['fighter-12 E5', 'cleric C7']) => {
  mage(17, ...spells, 'fire-bolt');
  hero('fighter', 12);
  return scene(['mage C5', ...friends], foes, 'mage', all(spent, change));
};
const casts = (state, spell, tactics) => {
  const turn = turnOf(state, 'mage', tactics);
  const cast = turn.done.find(({ action }) => action.spell === spell);
  assert.ok(cast, `${spell}: ${turn.ids.join()}`);
  return { ...turn, cast };
};
const GIANTS = ['fire-giant H4', 'fire-giant H8'];
const CROWD = ['ogre H3', 'ogre H5', 'ogre I7', 'ogre K4', 'bandit G9'];
const VETERANS = ['warrior-veteran K4', 'warrior-veteran K8', 'warrior-veteran L6'];

test('spells for a crowd are put where they catch the most, and no friend', () => {
  for (const spell of ['blade-barrier', 'chain-lightning', 'sunbeam', 'wall-of-thorns', 'conjure-celestial', 'delayed-blast-fireball', 'fire-storm', 'prismatic-spray', 'incendiary-cloud', 'meteor-swarm', 'weird', 'reverse-gravity']) {
    const state = facing(CROWD, [spell]);
    const { events } = casts(state, spell);
    assert.ok(!events.some(({ type, who }) => type === 'save' && ['fighter-12', 'cleric'].includes(who)), spell);
  }
});

test('one strong enemy is held, sent off or cut down', () => {
  for (const spell of ['conjure-fey', 'eyebite', 'flesh-to-stone', 'irresistible-dance', 'dominate-monster', 'maze', 'forcecage']) {
    casts(facing(GIANTS, [spell], carries('ruby-dust')), spell);
  }
  casts(facing(GIANTS, ['prismatic-wall']), 'prismatic-wall');
  for (const spell of ['disintegrate', 'harm', 'finger-of-death', 'power-word-stun', 'power-word-kill', 'befuddlement', 'arcane-sword', 'wall-of-ice']) {
    casts(facing(VETERANS, [spell]), spell);
  }
});

test('Divine Word is for those who are nearly beaten', () => {
  casts(facing(CROWD, ['divine-word']), 'divine-word');
  assert.ok(!turnOf(facing(GIANTS, ['divine-word']), 'mage').ids.some((id) => id.startsWith('spell:divine-word')));
});

test('healing comes to whoever needs it', () => {
  const wounded = (copy) => { copy.characters['fighter-12'].state.hp.current = 8; copy.characters.cleric.state.hp.current = 1; };
  for (const spell of ['heal', 'mass-heal', 'power-word-heal']) {
    casts(facing(GIANTS, [spell], wounded), spell);
    assert.ok(!turnOf(facing(GIANTS, [spell]), 'mage').ids.some((id) => id.startsWith(`spell:${spell}`)), `${spell} for nobody`);
  }
});

test('Holy Aura covers friends, and a Globe of Invulnerability comes up against someone seen casting', () => {
  casts(facing(GIANTS, ['holy-aura']), 'holy-aura');
  const wizard = hero('wizard', 13, { name: 'evoker', wanted: ['fire-bolt', 'fireball', 'cone-of-cold'] });
  const start = facing([`${wizard} K5`], ['globe-of-invulnerability']);
  const ball = legalOptions(later(start, 'evoker')).find(({ id }) => id.startsWith('spell:fire-bolt'));
  const seen = later(take(later(start, 'evoker'), ball).state, 'mage', spent);
  const { ids } = turnOf(seen, 'mage');
  assert.ok(ids.some((id) => id.startsWith('spell:globe-of-invulnerability')), ids.join());
});

test('Antimagic Field is for a caster right beside its own', () => {
  const wizard = hero('wizard', 13, { name: 'evoker', wanted: ['fire-bolt', 'fireball', 'cone-of-cold'] });
  const start = facing([`${wizard} D5`], ['antimagic-field']);
  const bolt = legalOptions(later(start, 'evoker')).find(({ id }) => id.startsWith('spell:fire-bolt'));
  const seen = later(take(later(start, 'evoker'), bolt).state, 'mage', spent);
  casts(seen, 'antimagic-field');
  assert.ok(!turnOf(facing(GIANTS, ['antimagic-field']), 'mage').ids.some((id) => id.startsWith('spell:antimagic')));
});

test('True Seeing goes to a fighter when an enemy can’t be seen', () => {
  const powder = carries('mushroom-powder');
  casts(facing(['invisible-stalker H5', 'ogre H8'], ['true-seeing'], powder), 'true-seeing');
  assert.ok(!turnOf(facing(GIANTS, ['true-seeing'], powder), 'mage').ids.some((id) => id.startsWith('spell:true-seeing')));
});

test('shapes: Beasts for friends, and the strongest thing there is for the caster', () => {
  casts(facing(GIANTS, ['animal-shapes'], () => {}, ['fighter D4', 'ranger D6']), 'animal-shapes');
  casts(facing(GIANTS, ['shapechange']), 'shapechange');
  casts(facing(GIANTS, ['true-polymorph']), 'true-polymorph');
});

test('Time Stop: then what helps its caster, and nothing at anyone else until the last of those turns', () => {
  mage(17, 'time-stop', 'mirror-image', 'greater-invisibility', 'false-life', 'fire-bolt', 'mage-armor', 'stoneskin');
  hero('fighter', 12);
  const start = scene(['mage C5', 'fighter-12 E5'], GIANTS, 'mage', all(tough('fire-giant-1', 'fire-giant-2'), (copy) => { copy.characters.mage.state.hp.current = 60; }));
  const { done, state } = casts(start, 'time-stop');
  assert.ok(done.length >= 1);
  let now = take(state, 'end-turn').state;
  const own = [];
  while (at(now, 'mage').time_stop?.left > 0) {
    const turn = turnOf(now, 'mage');
    own.push(...turn.done.filter(({ to }) => !to));
    now = take(turn.state, 'end-turn').state;
  }
  assert.ok(own.some(({ action }) => action.type === 'cast'), own.map(({ id }) => id).join());
  assert.ok(own.every(({ target }) => !target || target === 'mage'), own.map(({ id }) => id).join());
});

test('Wish stands in for whatever helps the most', () => {
  const { cast } = casts(facing(CROWD, ['wish']), 'sunburst');
  assert.equal(cast.action.wish, true);
});

test('whoever wants to leave takes the others along with a Teleport', () => {
  for (const spell of ['teleport', 'word-of-recall', 'plane-shift', 'etherealness', 'gate']) {
    mage(17, spell, 'fire-bolt');
    const state = scene(['mage C5', 'fighter D5', 'ranger H9'], ['fire-giant K5'], 'mage', (copy, get) => { get('mage').profile = 'coward'; copy.profiles = { ...copy.profiles, mage: 'coward' }; copy.characters.mage.state.hp.current = 20; });
    const { ids, state: after } = turnOf(state, 'mage');
    assert.ok(ids.some((id) => id.startsWith(`spell:${spell}`)), `${spell}: ${ids.join()}`);
    assert.ok(after.fled.some(({ id }) => id === 'mage'));
  }
});

test('held by a dance or lost in a Maze, a creature tries to get out', () => {
  mage(17, 'maze', 'irresistible-dance');
  const state = scene(['mage C5', 'fighter E5'], GIANTS, 'mage', tough('fire-giant-1', 'fire-giant-2'));
  const lost = later(take(state, 'spell:maze:fire-giant-1').state, 'fire-giant-1');
  assert.ok(turnOf(lost, 'fire-giant-1').ids.includes('action:recover:fire-giant-1'));
  const far = scene(['mage C5'], ['fire-giant H4', 'fire-giant P8'], 'mage', tough('fire-giant-1', 'fire-giant-2'));
  const dances = later(take(far, 'spell:irresistible-dance:fire-giant-1', { dice: [FAIL] }).state, 'fire-giant-1');
  assert.ok(turnOf(dances, 'fire-giant-1').ids.includes('action:recover:fire-giant-1'));
});

test('spells that go on are used again: Eyebite, Sunbeam, and the sword', () => {
  for (const [spell, foes, again] of [['eyebite', GIANTS, /^spell:again:eyebite/], ['sunbeam', CROWD, /^spell:again:sunbeam/], ['arcane-sword', VETERANS, /^spell:strike:/]]) {
    const start = facing(foes, [spell], (_, get) => { for (const id of ['fire-giant-1', 'fire-giant-2', 'ogre-1', 'ogre-2', 'ogre-3', 'ogre-4']) if (get(id)) get(id).hp = 400; });
    const { state } = casts(start, spell);
    const next = turnOf(later(state, 'mage', (copy) => { copy.characters.mage.state.spell_slots_spent = [4, 3, 3, 3, 3, 2, 2, 1, 1]; }), 'mage').ids;
    assert.ok(next.some((id) => again.test(id)), `${spell}: ${next.join()}`);
  }
});

test('the bead of a Delayed Blast Fireball goes off while enemies, and no friends, are around it', () => {
  const { ids, events } = casts(facing(CROWD, ['delayed-blast-fireball']), 'delayed-blast-fireball');
  assert.ok(ids.includes('spell:end:zone-1'), ids.join());
  assert.ok(events.filter(({ type }) => type === 'save').length >= 3);
});

test('Conjure Celestial: its light is moved along to more enemies', () => {
  const state = casts(facing(CROWD, ['conjure-celestial'], tough('ogre-1', 'ogre-2', 'ogre-3', 'ogre-4')), 'conjure-celestial').state;
  const next = later(state, 'mage', (copy, get) => {
    copy.characters.mage.state.spell_slots_spent = [4, 3, 3, 3, 3, 2, 2, 1, 1];
    // A new turn, in which nobody has had its save yet.
    copy.encounter.zones[0].saved = [];
    ['ogre-1', 'ogre-2', 'ogre-3', 'ogre-4'].forEach((id, i) => { get(id).position = { x: 11 + (i % 2) * 2, y: 1 + 2 * Math.floor(i / 2) }; });
  });
  const { ids } = turnOf(next, 'mage');
  assert.ok(ids.some((id) => id.startsWith('spell:move:')), ids.join());
});

test('from inside a Magic Jar, its caster takes the body of the most dangerous Humanoid', () => {
  mage(11, 'magic-jar', 'fire-bolt');
  const ready = new Map(profiles).set('ready', { rules: [{ if: 'before-fight', do: 'magic-jar', strength: 'always', on: true }] });
  const from = { ...content, profiles: ready };
  const sides = [
    { name: 'left', members: [{ use: 'mage', at: 'E5', profile: 'ready' }, { use: 'fighter', at: 'F6' }] },
    { name: 'right', members: [{ use: 'warrior-veteran', at: 'K5' }, { use: 'bandit', at: 'K8' }] },
  ];
  const inside = onTurnOf(createFight({ id: 'test', map: 'open-field-20x12', sides }, from, 1), 'mage', () => {}, from);
  assert.equal(at(inside, 'mage').position, null);
  assert.equal(decide(inside, ready, 'fast').id, 'spell:again:magic-jar:warrior-veteran');
});

// --- What a second look at the spells of levels 6 to 9 found -----------------------------------------------

test('a spell of a high level isn’t let go of for a small one', () => {
  for (const [spell, foes, change] of [['shapechange', GIANTS], ['holy-aura', GIANTS], ['forcecage', GIANTS, carries('ruby-dust')], ['maze', GIANTS]]) {
    const start = facing(foes, [spell, 'bless'], change);
    const { state } = casts(start, spell);
    const held = state.characters.mage.state.concentration;
    assert.ok(held, spell);
    // Small slots again, and a new turn.
    const next = later(state, 'mage', (copy) => { copy.characters.mage.state.spell_slots_spent = [0, 0, 0, 0, 0, 2, 2, 1, 1]; });
    assert.ok(idsOf(next).some((id) => id.startsWith('spell:bless')), `${spell}: Bless could be cast`);
    const { ids, state: after } = turnOf(next, 'mage');
    assert.ok(!ids.some((id) => id.startsWith('spell:bless')), `${spell}: ${ids.join()}`);
    assert.equal(after.characters.mage.state.concentration, held);
  }
});

test('the bead waits and grows while nobody around it can get away', () => {
  const start = facing(CROWD, ['delayed-blast-fireball'], tough('ogre-1', 'ogre-2', 'ogre-3', 'ogre-4', 'bandit'));
  const { state } = casts(start, 'delayed-blast-fireball');
  assert.ok(!state.encounter.zones.length, 'at once, when they could walk out of it');
  const waits = take(start, 'spell:delayed-blast-fireball', { change: { area: { point: { x: 10, y: 4 } } } }).state;
  const stuck = later(waits, 'mage', (copy, get) => { for (const id of ['ogre-1', 'ogre-2', 'ogre-3', 'ogre-4', 'bandit']) get(id).conditions = ['paralyzed']; });
  assert.ok(!turnOf(stuck, 'mage').ids.some((id) => id.startsWith('spell:end:')));
  const grown = later(stuck, 'mage', (copy) => { copy.encounter.zones[0].count = 3; });
  assert.ok(turnOf(grown, 'mage').ids.some((id) => id.startsWith('spell:end:')));
});

test('during Time Stop: a bead, and a globe around its caster alone', () => {
  const stopped = (spell, foes, change = () => {}) => {
    mage(17, 'time-stop', spell, 'fire-bolt');
    const start = scene(['mage C5'], foes, 'mage', all(tough('ogre-1', 'ogre-2', 'ogre-3', 'ogre-4'), change));
    const during = later(take(start, 'spell:time-stop').state, 'mage');
    assert.ok(at(during, 'mage').time_stop, spell);
    return turnOf(during, 'mage');
  };
  const bead = stopped('delayed-blast-fireball', CROWD);
  assert.ok(bead.ids.some((id) => id.startsWith('spell:delayed-blast-fireball')), bead.ids.join());
  assert.ok(!bead.ids.some((id) => id.startsWith('spell:end:')), 'and it goes on growing');
  hero('wizard', 13, { name: 'evoker', wanted: ['fire-bolt', 'fireball', 'cone-of-cold'] });
  mage(17, 'time-stop', 'globe-of-invulnerability', 'fire-bolt');
  const first = scene(['mage C5'], ['evoker K5'], 'evoker');
  const seen = later(take(first, 'spell:fire-bolt:mage').state, 'mage');
  const during = later(take(seen, 'spell:time-stop').state, 'mage');
  const { ids } = turnOf(during, 'mage');
  assert.ok(ids.some((id) => id.startsWith('spell:globe-of-invulnerability')), ids.join());
});

test('Eyebite: the first cast looks for the condition that does the most too', () => {
  const conditionOn = (state) => casts(state, 'eyebite').cast.action.condition;
  assert.equal(conditionOn(facing(['fire-giant H4'], ['eyebite'])), 'frightened', 'it has to run, and nothing wakes it from that');
  // A Hunter knows that a cloaker can't be Frightened.
  const hunter = hero('ranger', 3, { name: 'hunter-3', wanted: ['hunter', 'hunters-mark'] });
  const start = facing(['cloaker H4'], ['eyebite'], () => {}, [`${hunter} E5`]);
  const marked = take(later(start, hunter), "spell:hunters-mark:cloaker").state;
  assert.equal(conditionOn(later(marked, 'mage')), 'unconscious');
});

test('Mind Blank is cast in a fight, and Wish can stand in for more spells', () => {
  mage(17, 'wish', 'fire-bolt');
  const state = scene(['mage C5', 'fighter E5'], GIANTS, 'mage');
  const wished = new Set(legalOptions(state).filter(({ action }) => action.wish).map(({ action }) => action.spell));
  for (const spell of ['forcecage', 'reverse-gravity', 'holy-aura', 'globe-of-invulnerability', 'antimagic-field', 'mind-blank', 'heal', 'maze']) assert.ok(wished.has(spell), `${spell}: ${[...wished].join()}`);
  const stone = scene(['mage C5', 'fighter D5'], GIANTS, 'mage', (copy) => { copy.characters.fighter.state.conditions = ['petrified']; });
  assert.ok(legalOptions(stone).some(({ action }) => action.wish && action.spell === 'greater-restoration'));
  assert.ok(find(facing(GIANTS, ['mind-blank'], () => {}, ['fighter-12 D5']), 'spell:mind-blank:fighter-12'));
});

test('a monster without any character beside it can start with a Tsunami too', () => {
  mage(17, 'tsunami', 'fire-bolt');
  const ready = new Map(profiles).set('ready', { rules: [{ if: 'before-fight', do: 'tsunami', strength: 'always', on: true }] });
  const from = { ...content, profiles: ready };
  const sides = [
    { name: 'left', members: [{ use: 'mage', at: 'B5', profile: 'ready' }] },
    { name: 'right', members: [{ use: 'ogre', at: 'K5' }] },
  ];
  const { encounter } = createFight({ id: 'test', map: 'open-field-20x12', sides }, from, 1);
  const wave = encounter.zones.find(({ spell }) => spell === 'tsunami');
  assert.ok(Number.isFinite(wave.point.x));
});
