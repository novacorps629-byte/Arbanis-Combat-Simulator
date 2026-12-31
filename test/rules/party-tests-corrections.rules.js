// Mistakes that stopped a fight in the comparisons of parties and subclasses (30 and 31 December 2026).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, whyNot } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, hp, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const wise = hero('fighter', 10, { wanted: ['spellwise', 'greatsword', 'defense'], background: 'soldier', bonus: { str: 2, con: 1 }, scores: { str: 15, int: 14, con: 13, dex: 12, wis: 10, cha: 8 }, name: 'wise-10' });
const barbarian = hero('barbarian', 11, { wanted: ['berserker', 'greataxe'] });
content.characters.set('wizard', caster('Wizard', 'wizard', 9, ['slow', 'haste', 'hold-person', 'counterspell', 'fireball', 'shocking-grasp']));
content.characters.set('leaver', caster('Leaver', 'wizard', 13, ['plane-shift']));
hero('rogue', 5, { wanted: ['thief', 'dagger', 'shortbow', 'shortsword'], name: 'rogue-5' });

const modifier = (label, by, on, how) => ({
  kind: 'modifier', label, by, on, ends: null, damage: null, concentration: false,
  modifier: { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0, ...how },
});

test('Relentless Rage has no limit: the eleventh use since a rest is asked for and rolled as well', () => {
  const before = duel([`${barbarian} C3`], ['ogre D3'], {
    turn: 'ogre',
    change: (copy) => {
      const { state } = copy.characters[barbarian];
      state.active = ['barbarian:rage'];
      state.hp.current = 2;
      state.uses_spent = { 'barbarian:relentless-rage': 10 };
    },
  });
  const { state, asked } = take(before, `attack:Greatclub:${barbarian}`, { dice: [[20, 19]], answers: { 'Relentless Rage': 'use' } });
  assert.ok(asked.some((text) => /DC 60.*Relentless Rage/.test(text)));
  assert.equal(hp(state, barbarian), 0, 'nobody makes that save');
  assert.equal(sheet(state, barbarian).play.uses.find(({ key }) => key.endsWith(':relentless-rage')).spent, 10);
});

test('whoever falls while a spell is cast at them is no target any more, and the slot is spent', () => {
  // The wizard casts Slow at both. The mage answers with Counterspell, and falls to an Interrupting Strike.
  const slow = (more) => {
    const before = duel(['wizard C6', `${wise} C3`], ['mage D3', ...more], {
      turn: 'wizard',
      change: (copy, find) => {
        copy.encounter.marks.push({ kind: 'studied', label: 'Study Opponent', by: wise, on: 'mage', ends: null, damage: null });
        find('mage').hp = 3;
      },
    });
    return { before, ...take(before, 'spell:slow', {
      change: { area: { point: { x: 2, y: 2 } }, unaffected: ['wizard', wise] },
      dice: [[20, 15], [6, 3], [6, 3], [6, 3], [6, 3], ...more.map(() => [20, 2])],
      answers: { Counterspell: 'use', 'use Reaction': 'strike:Greatsword' },
    }) };
  };
  for (const more of [['ogre E3'], []]) {
    const { state, events } = slow(more);
    assert.equal(get(state, 'mage').defeated, true);
    assert.deepEqual(only(events, 'save').map(({ who, cause }) => [who, cause]), more.map(() => ['ogre', 'Slow']));
    assert.equal(sheet(state, 'wizard').play.spell_slots.find(({ level }) => level === 3).spent, 1);
    assert.equal(get(state, 'wizard').used.action, true);
  }
});

test("Sanctuary doesn't hide that a target has Total Cover", () => {
  const around = modifier('Resilient Sphere', 'ogre', 'ogre', { enclosed: true });
  // A DC that is never made, and one that always is.
  for (const sanctuary of [40, 1]) {
    const ward = modifier('Sanctuary', 'wizard', 'wizard', { sanctuary });
    const at = (...marks) => duel(['wizard C3'], ['ogre D3'], { turn: 'ogre', change: (copy) => copy.encounter.marks.push(...marks) });
    const hit = { action: { type: 'attack', id: 'ogre', attack: 'Greatclub', target: 'wizard' } };
    assert.match(whyNot(at(ward, around), hit).join(), /Total Cover/, `DC ${sanctuary}`);
    assert.deepEqual(whyNot(at(ward), hit), [], `DC ${sanctuary}`);
  }
});

// Three more, from sizing the enemy groups of the fairer tests.

test('a Shield Guardian that falls to its share of the damage is no target any more', () => {
  const start = duel(['wizard C9'], ['mage J3', 'shield-guardian L3'], {
    change: (_, find) => { find('shield-guardian').hp = 5; },
  });
  const { state, events } = take(start, 'spell:fireball', { change: { area: { point: { x: 10, y: 2 } } }, dice: [[20, 2], [20, 2]] });
  assert.equal(get(state, 'shield-guardian').defeated, true);
  assert.deepEqual(only(events, 'save').map(({ who }) => who), ['mage', 'shield-guardian']);
});

test('Sanctuary: a Sneak Attack that does not fit the new target is left out', () => {
  const start = duel(['rogue-5 A3', 'guard L3'], ['ogre J3', 'bandit H8'], {
    change: (copy) => { copy.encounter.marks.push(modifier('Sanctuary', 'ogre', 'ogre', { sanctuary: 30 })); },
  });
  const sneaks = { change: { riders: [{ rider: 'sneak-attack' }] } };
  const { events } = take(start, 'attack:Shortbow:ogre', { ...sneaks, dice: [[20, 2], [20, 19]], answers: { 'new target': 'use:bandit' } });
  assert.deepEqual(only(events, 'attack').map(({ target }) => target), ['bandit']);
  assert.ok(only(events, 'damage').length);
  assert.ok(!JSON.stringify(only(events, 'damage')).includes('Sneak Attack'));
  // Without the ward it goes along, for the guard is next to the ogre.
  const open = duel(['rogue-5 A3', 'guard L3'], ['ogre J3', 'bandit H8']);
  assert.ok(JSON.stringify(take(open, 'attack:Shortbow:ogre', { ...sneaks, dice: [[20, 19]] }).events).includes('Sneak Attack'));
});

test('whoever leaves while a legendary creature may act leaves once', () => {
  const start = duel(['leaver C3', 'guard D3', 'fighter L5'], ['sphinx-of-lore L3']);
  const { state, asked } = take(start, 'spell:plane-shift', { answers: { 'Arcane Prowl': 'legendary' } });
  assert.ok(asked.length, 'the sphinx may act after that turn');
  assert.deepEqual(state.fled.map(({ id }) => id).toSorted(), ['guard', 'leaver']);
});

test('Sanctuary: nobody the attack or the spell can\'t reach is offered as a new target', () => {
  const warded = (left, right, more = () => {}) => duel(left, right, {
    change: (copy, find) => { copy.encounter.marks.push(modifier('Sanctuary', 'ogre', 'ogre', { sanctuary: 30 })); more(copy, find); },
  });
  const offered = (state, option) => take(state, option, { dice: [[20, 2]] }).asked.join('\n').match(/use:[\w-]+/g) ?? [];
  // Shocking Grasp has a range of Touch.
  assert.deepEqual(offered(warded(['wizard C3'], ['ogre D3', 'bandit C2', 'guard C6']), 'spell:shocking-grasp:ogre'), ['use:bandit']);
  assert.deepEqual(offered(warded(['rogue-5 C3'], ['ogre D3', 'bandit C2', 'guard C6']), 'attack:Dagger:ogre'), ['use:bandit']);
});

// And three from the fairer tests themselves.

test('Teleport: a second mishap doesn\'t hurt whoever fell to the first one again', () => {
  const start = duel(['archmage C3', 'ogre D3'], ['guard L3'], { change: (_, find) => { find('archmage').hp = 1; } });
  const force = [[10, null], [10, null], [10, null]];
  const { state, events } = take(start, 'spell:teleport', { change: { targets: ['ogre'] }, dice: [[100, 1], ...force, [100, 2]] });
  assert.equal(get(state, 'archmage').defeated, true);
  assert.deepEqual(['archmage', 'ogre'].map((who) => only(events, 'hp').filter((e) => e.who === who).length), [1, 2]);
  assert.deepEqual(state.fled.map(({ id }) => id), ['ogre'], 'the rest arrive');
});

test('Deadly Leap: whoever has burrowed under the landing place is not hit', () => {
  const start = (altitude) => duel(['bulette C3'], ['guard F3', 'ogre F4'], { change: (_, find) => { find('ogre').altitude = altitude; } });
  const saves = (altitude) => {
    const now = start(altitude);
    const { events } = take(now, 'ability:Deadly Leap', { change: { path: [{ x: 5, y: 2 }] } });
    return only(events, 'save').map(({ who }) => who).toSorted();
  };
  assert.deepEqual(saves(0), ['guard', 'ogre']);
  assert.deepEqual(saves(-5), ['guard']);
});

test('Command, flee: a Hand Signal on the way is answered before the rogue runs on', () => {
  const me = hero('rogue', 5, { wanted: ['stillhand', 'dagger', 'shortbow', 'shortsword'], name: 'still-5' });
  const start = duel(['ogre C5', `${me} E5`, 'guard G8'], ['bandit A12'], {
    change: (copy, find) => {
      find(me).side = 'right';
      find('guard').side = 'right';
      copy.encounter.marks.push({ kind: 'commanded', word: 'flee', label: 'Command', by: 'ogre', on: me, damage: null, ends: { at: 'end', of: me, count: 1, skip_current: false } });
    },
  });
  const { state, events, asked } = take(start, 'end-turn');
  assert.ok(asked.some((text) => text.includes('Hand Signal: Move')), asked.join('\n'));
  assert.equal(only(events, 'move').filter(({ who }) => who === me).length, 1);
  assert.notEqual(state.encounter.order[state.encounter.turn], me);
});

test('Trampling Charge: whoever flies above its end is not in the way, and is not trampled', () => {
  const start = (altitude) => duel(['centaur-trooper C3'], ['guard F3', 'raven H3'], { change: (_, find) => { find('raven').altitude = altitude; } });
  const charge = (altitude) => take(start(altitude), 'ability:Trampling Charge:guard', { change: { path: [3, 4, 5, 6].map((x) => ({ x, y: 2 })) } });
  assert.deepEqual(only(charge(15).events, 'save').map(({ who }) => who), ['guard']);
  assert.throws(() => charge(0), /is in that space/);
});


test('two mephits side by side: the first one that dies can take the other along before its own damage', () => {
  for (const [who, use] of [['planetar C5', 'Holy Burst'], ['wizard C5', 'Fireball']]) {
    // The ice mephit's Death Burst is Cold damage, which kills the other one first.
    const start = duel([who], ['ice-mephit J5', 'magma-mephit K5'], { change: (_, find) => { for (const id of ['ice-mephit', 'magma-mephit']) find(id).hp = 1; } });
    const { action } = legalOptions(start).find(({ label, action }) => label.includes(use) && action.area);
    const { state, events } = applyOption(start, { ...legalOptions(start)[0], action: { ...action, targets: [], area: { ...action.area, point: { x: 10, y: 5 } } } });
    assert.deepEqual(['ice-mephit', 'magma-mephit'].map((id) => get(state, id).defeated), [true, true], use);
    assert.equal(only(events, 'status').filter(({ status, who: x }) => status === 'dead' && x === 'magma-mephit').length, 1, use);
  }
});

test('mephits side by side: the burst of the second one can kill whom the first one has not reached yet', () => {
  content.characters.set('burst-mage', caster('Burst Mage', 'wizard', 1, ['magic-missile']));
  // Magic Missile kills the magma mephit. Its fire kills the ice mephit, whose cold kills the guard before the fire does.
  const row = ['magma-mephit', 'ice-mephit', 'guard'];
  const start = duel(['burst-mage C5'], ['magma-mephit J5', 'ice-mephit K5', 'guard K6'], { change: (_, find) => { for (const id of row) find(id).hp = 1; } });
  const missile = legalOptions(start).find(({ label, target }) => label.includes('Magic Missile') && target === 'magma-mephit');
  const { state, events } = applyOption(start, missile);
  assert.deepEqual(row.map((id) => get(state, id).defeated), [true, true, true]);
  assert.equal(only(events, 'status').filter(({ status, who }) => status === 'dead' && who === 'guard').length, 1);
});
