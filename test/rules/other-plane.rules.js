// Mistakes that Antigravity found in its review of pull requests 105 to 112 (29 December 2026): a creature
// on another plane is in nobody's range (SRD 5.2.1 pages 112, 114 and 146), and one that is gone from
// the fight doesn't stop it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { changed, content, withDice } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, find, has, ids, later, only, scene, take } from './spell-scenes.js';

const FIELD = content.maps.get('open-field-20x12');
const water = 'ABCDEFGH'.split('').flatMap((column) => Array.from({ length: 12 }, (_, i) => `${column}${i + 1}`));
content.maps.set('pond', { ...FIELD, id: 'pond', squares: { water } });

/** Sends a creature away with a Maze, which leaves it able to act. */
const mazed = (state, by, who) => take(later(state, by), `spell:maze:${who}`).state;
const magic = (id, item, base = null) => ({ id, item, base, variant: null, qty: 1, equipped: true, attuned: true, charges_spent: 0, notes: '' });
const gone = (state, id) => changed(state, (copy) => {
  const { encounter } = copy;
  const turn = encounter.order[encounter.turn];
  encounter.combatants = encounter.combatants.filter((c) => c.id !== id);
  encounter.order = encounter.order.filter((x) => x !== id);
  encounter.turn = encounter.order.indexOf(turn);
});
/** Somebody in a Maze already, whoever cast it. */
const sentAway = (state, id) => changed(state, (_, get) => {
  const c = get(id);
  c.away = { ...c.position, altitude: 0, spell: 'Maze', by: 'nobody' };
  c.position = null;
});
/** Ends the turn, without answering what comes up. */
const endTurn = (state) => applyOption(state, find(state, 'end-turn'));

test('A summoned creature that dies of its own Critical Hit takes no step after it, and the fight goes on', () => {
  const witch = hero('witch', 6, { wanted: ['cauldron-witch'], name: 'cauldron-crit' });
  const start = scene([`${witch} D5`], ['magma-mephit I5', 'ogre R9'], witch, (copy) => {
    const { inventory } = copy.characters[witch].state;
    inventory.push({ ...inventory[0], id: 'brew', item: 'healing-draught', variant: null, base: null, qty: 1, equipped: false });
  });
  const { state } = take(start, legalOptions(start).find(({ action }) => action.feature === 'witch:boil-over' && action.summon.forms[0] === 'ice-mephit'));
  const { id } = state.encounter.combatants.find(({ summon }) => summon?.source === 'witch:boil-over');
  // Whoever kills a Magma Mephit stands in its Death Burst.
  const beside = later(state, id, (_, get) => {
    Object.assign(get(id), { position: { x: 7, y: 4 }, hp: 1 });
    get('magma-mephit').hp = 1;
  });
  const { state: after, events } = take(beside, legalOptions(beside).find(({ action }) => action.id === id && action.type === 'attack'), { dice: [[20, 20]] });
  assert.ok(only(events, 'attack')[0].critical);
  assert.equal(at(after, id), undefined);
});

test('Command: with its caster gone or on another plane there is nobody to approach or flee from', () => {
  for (const word of ['approach', 'flee']) {
    const start = scene(['mage E5', 'guard D5'], ['bandit H5', 'priest K9'], mage(15, 'command', 'maze'));
    const option = legalOptions(start).find(({ action }) => action.spell === 'command' && action.targets?.[0] === 'bandit');
    const told = take(start, option, { change: { word }, dice: [FAIL] }).state;
    const marked = later(told, 'guard', (copy) => { copy.encounter.order = ['mage', 'guard', 'bandit', 'priest']; copy.encounter.turn = 1; });
    assert.ok(marked.encounter.marks.some(({ kind, on }) => kind === 'commanded' && on === 'bandit'));
    const away = sentAway(marked, 'mage');
    for (const state of [gone(marked, 'mage'), away]) {
      const { state: after, events } = endTurn(state);
      assert.equal(after.encounter.order[after.encounter.turn], 'bandit');
      assert.ok(!events.some(({ cause }) => cause === 'Command'));
      assert.deepEqual(at(after, 'bandit').position, at(state, 'bandit').position);
    }
    assert.ok(endTurn(marked).events.some(({ cause }) => cause === 'Command'), 'with its caster there it obeys');
  }
});

test('Burst of Ingenuity: a sphinx in a Maze helps nobody on the map', () => {
  const asked = (away) => {
    let start = scene(['mage B6'], ['sphinx-of-wonder G6', 'bandit H6'], mage(15, 'maze', 'dissonant-whispers'));
    if (away) start = mazed(start, 'mage', 'sphinx-of-wonder');
    let done = applyOption(withDice(later(start, 'mage'), [20, 9]), find(later(start, 'mage'), 'spell:dissonant-whispers:bandit'));
    const by = [];
    while (done.state.encounter.pending) {
      by.push(done.state.encounter.pending.combatant);
      done = applyOption(done.state, legalOptions(done.state).at(-1));
    }
    return by;
  };
  assert.ok(asked(false).includes('sphinx-of-wonder'));
  assert.ok(!asked(true).includes('sphinx-of-wonder'));
});

test('Dispel Magic doesn\'t reach a wickmite in the item of somebody in a Maze', () => {
  const start = scene(['mage B5', 'fighter D5'], ['wickmite E5'], mage(15, 'maze', 'dispel-magic'), (copy) => {
    copy.characters.fighter.state.inventory = [magic('cloak', 'cloak-of-protection')];
  });
  const mite = later(start, 'wickmite');
  const inside = later(take(mite, legalOptions(mite).find(({ action }) => action.ability === 'Nestle')).state, 'mage');
  const way = legalOptions(inside).find(({ action }) => action.spell === 'dispel-magic' && action.zone === 'wickmite');
  assert.ok(way);
  const away = sentAway(inside, 'fighter');
  assert.ok(!legalOptions(away).some(({ action }) => action.spell === 'dispel-magic' && action.zone === 'wickmite'));
  assert.throws(() => applyOption(away, way), /isn't on the map/);
});

test('Ink Cloud isn\'t offered about somebody in a Maze who ends a turn', () => {
  const lake = scene(['octopus C3', 'mage K9'], ['bandit D3'], mage(15, 'maze'), () => {}, { map: 'pond' });
  const isAsked = (state) => {
    const { state: after } = endTurn(later(state, 'bandit'));
    return after.asking.length > 0 && legalOptions(after).some(({ label }) => /Ink Cloud/.test(label));
  };
  assert.ok(isAsked(lake));
  assert.ok(!isAsked(sentAway(lake, 'bandit')));
});

test('Luring Song: somebody in a Maze doesn\'t walk toward the harpy', () => {
  const start = scene(['harpy E5'], ['bandit H5', 'guard K9'], 'harpy');
  const sung = take(start, legalOptions(start).find(({ action }) => action.ability === 'Luring Song'), { dice: [FAIL, FAIL] }).state;
  assert.ok(sung.encounter.effects.some(({ target, lures }) => target === 'bandit' && lures));
  const walks = (state) => {
    const before = changed(state, (copy) => { copy.encounter.order = ['guard', 'bandit', 'harpy']; copy.encounter.turn = 0; });
    return endTurn(before).events.some(({ who, does }) => who === 'bandit' && /walks toward/.test(does ?? ''));
  };
  assert.ok(walks(sung));
  assert.ok(!walks(sentAway(sung, 'bandit')));
});

test('Turn Undead: a turned creature in a Maze doesn\'t run from the cleric', () => {
  const start = scene([`${hero('cleric', 5)} E5`], ['zombie G5', 'guard K9'], 'cleric-5');
  const turned = take(start, legalOptions(start).find(({ action }) => /turn-undead/.test(action.feature ?? '')), { dice: [FAIL] }).state;
  const runs = (state) => {
    const before = changed(state, (copy) => { copy.encounter.order = ['guard', 'zombie', 'cleric-5']; copy.encounter.turn = 0; });
    return endTurn(before).events.some(({ cause, does }) => cause === 'Turn Undead' && does === 'moves away');
  };
  assert.ok(runs(turned));
  assert.ok(!runs(sentAway(turned, 'zombie')));
});

test('Warding Bond ends when one of the two is sent to another plane', () => {
  const start = scene(['mage B5', 'fighter C5'], ['bandit K6'], mage(15, 'warding-bond', 'maze'));
  const bound = take(start, 'spell:warding-bond:fighter').state;
  assert.ok(bound.encounter.marks.some(({ label }) => label === 'Warding Bond'));
  const foe = later(changed(bound, (_, get) => { get('bandit').side = 'left'; get('fighter').side = 'right'; }), 'mage');
  const { state } = take(foe, 'spell:maze:fighter');
  assert.equal(at(state, 'fighter').position, null);
  assert.ok(!state.encounter.marks.some(({ label }) => label === 'Warding Bond'));
});

test('A readied action isn\'t set off by a turn that ends on another plane, nor for somebody there', () => {
  const start = scene(['fighter B5'], ['guard C6', 'bandit C5'], 'fighter');
  const ready = legalOptions(start).find(({ kind, choose }) => kind === 'ready' && choose?.trigger?.some(({ on }) => on === 'turn_ends'));
  assert.ok(ready, ids(start).filter((id) => id.startsWith('ready')).join());
  const readied = take(start, ready, { change: { trigger: { on: 'turn_ends', of: 'bandit' } } }).state;
  const offered = (state) => endTurn(later(state, 'bandit')).state.asking.some(({ queue }) => queue.includes('fighter'));
  assert.ok(offered(readied));
  for (const id of ['fighter', 'bandit']) assert.ok(!offered(sentAway(readied, id)), id);
});
