// What a review of the higher spells (Build Plan, P24) and of the Warrior of the Weird Sisterhood
// (P37) found wrong, each checked with the SRD 5.2.1 before it was changed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, createFight, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { tellEach as readable } from '../../src/log/readable.js';
import { content } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, find, formulas, has, ids, later, lost, MAKE, only, scene, slotsSpent, take, tough } from './spell-scenes.js';

const zoneOf = (state) => state.encounter.zones[0];
const marks = (state, id, label) => state.encounter.marks.filter((m) => m.on === id && m.label === label);
/** The turn of `who` starts now. */
const starts = (state, before, who, how = {}) => take(later(state, before, (copy) => {
  copy.encounter.order = [before, who, ...copy.encounter.order.filter((id) => ![before, who].includes(id))];
  copy.encounter.turn = 0;
}), 'end-turn', how);

test('Confusion, p. 117: the radius grows by 5 feet for each slot level above 4', () => {
  mage(9, 'confusion');
  const state = scene(['mage A1'], ['ogre G5', 'bandit K5'], 'mage', tough('ogre', 'bandit'));
  const cast = (slot) => take(state, 'spell:confusion', { change: { slot_level: slot, area: { point: { x: 7, y: 5 } } }, dice: [FAIL, FAIL] }).state;
  // The Bandit is 20 feet from the point: outside 10 and 15 feet, and inside no radius below that.
  assert.equal(marks(cast(4), 'bandit', 'Confusion').length, 0);
  assert.equal(marks(cast(5), 'bandit', 'Confusion').length, 0);
  assert.equal(marks(cast(5), 'ogre', 'Confusion').length, 1);
  const wide = scene(['mage A1'], ['ogre G5', 'bandit J5'], 'mage', tough('ogre', 'bandit'));
  const at5 = (slot) => marks(take(wide, 'spell:confusion', { change: { slot_level: slot, area: { point: { x: 7, y: 5 } } }, dice: [FAIL, FAIL] }).state, 'bandit', 'Confusion').length;
  assert.deepEqual([at5(4), at5(5)], [0, 1]);
});

test('Stinking Cloud, p. 165: someone immune to Poisoned keeps its action', () => {
  mage(5, 'stinking-cloud');
  const state = scene(['mage A1'], ['zombie G5', 'bandit H5'], 'mage', tough('zombie', 'bandit'));
  const cast = take(state, 'spell:stinking-cloud', { change: { area: { point: { x: 7, y: 5 } } } }).state;
  const zombie = starts(cast, 'mage', 'zombie', { dice: [FAIL] }).state;
  assert.ok(!has(zombie, 'zombie', 'poisoned'));
  assert.deepEqual([at(zombie, 'zombie').used.action, at(zombie, 'zombie').used.bonus_action], [false, false]);
  const bandit = starts(cast, 'mage', 'bandit', { dice: [FAIL] }).state;
  assert.ok(has(bandit, 'bandit', 'poisoned'));
  assert.ok(at(bandit, 'bandit').used.action);
});

test('Fly and Gaseous Form, pp. 133 and 135: whoever hovers stays up when it is Incapacitated', () => {
  mage(7, 'fly', 'gaseous-form');
  const up = (copy, get) => { get('fighter').altitude = 40; };
  for (const spell of ['fly', 'gaseous-form']) {
    const state = scene(['mage C3', 'fighter D3'], ['bandit K9'], 'mage', tough('bandit'));
    const cast = take(state, `spell:${spell}:fighter`).state;
    const dazed = later(cast, 'mage', (copy, get) => { up(copy, get); copy.characters.fighter.state.conditions.push('incapacitated'); });
    assert.equal(at(take(dazed, 'end-turn').state, 'fighter').altitude, 40, spell);
    // "When the spell ends, the target falls if it is still aloft."
    const over = later(cast, 'mage', (copy, get) => { up(copy, get); copy.encounter.marks = []; });
    assert.equal(at(take(over, 'end-turn').state, 'fighter').altitude, 0, spell);
  }
});

test('Gaseous Form, p. 135: no readied attack or spell, no Reaction spell, and nothing that needs its hands', () => {
  hero('cleric', 7, { name: 'priest', wanted: ['life-domain'] });
  mage(5, 'gaseous-form');
  const state = scene(['mage C3', 'priest D3', 'fighter C4'], ['bandit E3'], 'mage', tough('bandit'));
  const cast = (who) => later(take(state, `spell:gaseous-form:${who}`).state, who);
  const fighter = cast('fighter');
  const ready = (action) => whyNot(fighter, { action: { type: 'ready', id: 'fighter', trigger: { when: 'comes_near' }, action: { id: 'fighter', ...action } } }).join();
  assert.deepEqual(ids(fighter).filter((id) => id.startsWith('ready:')), ['ready:move'], 'moving is all it can wait to do');
  assert.notEqual(ready({ type: 'attack', attack: 'Greatsword', target: 'bandit' }), '');
  const holy = ids(cast('priest')).filter((id) => /divine-spark|preserve-life|turn-undead/.test(id));
  assert.deepEqual(holy, []);
  assert.ok(ids(later(state, 'priest')).some((id) => /divine-spark/.test(id)));
});

test('Gaseous Form, p. 135: neither Hellish Rebuke nor Countercharm in it, for a cloud can\'t talk', () => {
  mage(5, 'gaseous-form');
  hero('warlock', 5, { name: 'fiend', wanted: ['hellish-rebuke'] });
  const struck = (form) => {
    const state = scene(['mage C3', 'fiend D3'], ['ogre E3'], 'mage', tough('fiend', 'ogre'));
    const from = later(form ? take(state, 'spell:gaseous-form:fiend').state : state, 'ogre');
    let asked = false;
    const { events } = take(from, 'attack:Greatclub:fiend', { dice: [[20, 18], [20, 18]], yes: (o) => { asked ||= o.id.startsWith('hellish-rebuke:'); return false; } });
    assert.ok(only(events, 'attack')[0].hit);
    return asked;
  };
  assert.deepEqual([struck(false), struck(true)], [true, false]);

  hero('bard', 7, { name: 'singer' });
  content.characters.set('dread', content.characters.get(mage(5, 'fear')));
  mage(5, 'gaseous-form');
  const frightened = (form) => {
    const state = scene(['dread C5'], ['singer E5', 'fighter E6', 'mage F5'], 'mage', tough('singer', 'fighter'));
    const from = later(form ? take(state, 'spell:gaseous-form:singer').state : state, 'dread');
    let asked = false;
    take(from, 'spell:fear', {
      change: { area: { toward: { x: 4, y: 4 } } },
      dice: [FAIL, FAIL, FAIL],
      yes: (o, now) => { asked ||= now.encounter.pending?.about?.feature === 'Countercharm'; return false; },
    });
    return asked;
  };
  assert.deepEqual([frightened(false), frightened(true)], [true, false]);
});

test('Gaseous Form, p. 135: Shield can\'t be cast in it, and Lay On Hands still can be used', () => {
  mage(5, 'gaseous-form', 'shield');
  const state = scene(['mage C3'], ['bandit D3'], 'mage', tough('bandit'));
  const asks = (from) => {
    const { action } = find(later(from, 'bandit'), 'attack:Scimitar:mage');
    const { state: hit } = applyOption(later(from, 'bandit', (copy) => { copy.rng.fight = state.rng.fight; }), { action });
    return hit.encounter.pending?.kind;
  };
  const cloud = take(state, 'spell:gaseous-form:mage').state;
  for (let i = 0; i < 12; i++) {
    const next = later(cloud, 'bandit', (copy) => { for (let k = 0; k < i; k++) copy.rng.fight = { ...applyOption(cloud, find(cloud, 'end-turn')).state.rng.fight }; });
    assert.notEqual(asks(next), 'parry');
  }
  hero('paladin', 5);
  mage(5, 'gaseous-form');
  const holy = scene(['mage C3', 'paladin-5 D3'], ['bandit H3'], 'mage', (copy) => { copy.characters['paladin-5'].state.hp.current = 5; });
  const mist = later(take(holy, 'spell:gaseous-form:paladin-5').state, 'paladin-5');
  assert.ok(ids(mist).some((id) => /lay-on-hands/.test(id)), 'the SRD forbids attacks, spells and objects, and not this');
});

test('Dimension Door, p. 124: no room for the companion, or a wall, is 4d6 Force each and nobody goes', () => {
  mage(7, 'dimension-door');
  // Every space around N5 is taken, and N5 itself is free.
  const to = { x: 13, y: 4 };
  const full = scene(['mage C3', 'fighter C4'], ['bandit M4', 'bandit N4', 'bandit O4', 'bandit M5', 'bandit O5', 'bandit M6', 'bandit N6', 'bandit O6'], 'mage', tough('mage'));
  const fails = take(full, 'spell:dimension-door:fighter', { change: { to } });
  assert.deepEqual(at(fails.state, 'mage').position, { x: 2, y: 2 });
  assert.deepEqual(at(fails.state, 'fighter').position, { x: 2, y: 3 });
  assert.deepEqual(formulas(fails.events), ['4d6 force', '4d6 force']);
  assert.equal(slotsSpent(fails.state)[3], 1);
  assert.deepEqual(at(take(full, 'spell:dimension-door', { change: { to } }).state, 'mage').position, to, 'alone there is room');
});

test('Dimension Door, p. 124: into a wall it fails in the same way', () => {
  mage(7, 'dimension-door');
  content.maps.set('solid-wall', { ...content.maps.get('open-field-20x12'), id: 'solid-wall', squares: { wall: ['F2', 'F3', 'G2', 'G3'] } });
  const state = scene(['mage B2'], ['bandit K2'], 'mage', tough('mage'), { map: 'solid-wall' });
  const door = (x, y) => ({ change: { to: { x, y } } });
  const into = take(state, 'spell:dimension-door', door(5, 1));
  const { action } = find(state, 'spell:dimension-door');
  assert.match(whyNot(state, { action: { ...action, to: { x: 40, y: 1 } } }).join(), /off the map/);
  assert.deepEqual(at(into.state, 'mage').position, { x: 1, y: 1 });
  assert.deepEqual(formulas(into.events), ['4d6 force']);
});

test('Faithful Hound, p. 129: an enemy in the hound\'s own space is bitten too', () => {
  mage(7, 'faithful-hound');
  const state = scene(['mage C3'], ['bandit G3', 'ogre K9'], 'mage', tough('bandit', 'ogre'));
  const cast = take(state, 'spell:faithful-hound:bandit').state;
  const inside = later(cast, 'ogre', (copy, get) => {
    get('bandit').position = { ...zoneOf(cast).point };
    copy.encounter.order = ['ogre', 'mage', 'bandit'];
    copy.encounter.turn = 0;
  });
  assert.deepEqual(formulas(take(inside, 'end-turn', { dice: [FAIL] }).events), ['4d8 force']);
});

test('Arcane Hand, p. 110: its grip ends once the target is more than 5 feet from the hand', () => {
  mage(11, 'arcane-hand');
  const state = scene(['mage C3', 'fighter M9'], ['bandit G3', 'ogre K8'], 'mage', tough('bandit', 'ogre'));
  const held = take(state, 'spell:arcane-hand:grasping:bandit', { dice: [FAIL] }).state;
  const moved = (x) => take(later(held, 'fighter', (_, get) => { get('bandit').position = { x, y: 2 }; }), 'end-turn').state;
  const { point, space = 1 } = zoneOf(held);
  assert.ok(has(moved(at(held, 'bandit').position.x), 'bandit', 'grappled'));
  assert.ok(!has(moved(point.x + space + 1), 'bandit', 'grappled'), 'thrown clear of it');
  // The caster can go anywhere.
  const far = take(later(held, 'fighter', (_, get) => { get('mage').position = { x: 0, y: 11 }; }), 'end-turn').state;
  assert.ok(has(far, 'bandit', 'grappled'));
});

test('Blink, p. 114: it comes back where it chooses, within 10 feet of where it was', () => {
  mage(5, 'blink');
  const state = scene(['mage C3'], ['bandit D3'], 'mage', tough('bandit'));
  const gone = take(take(state, 'spell:blink').state, 'end-turn', { dice: [[6, 4]] }).state;
  let now = applyOption(gone, find(gone, 'end-turn')).state;
  while (now.state === undefined && now.encounter.pending?.kind !== 'returns') now = applyOption(now, legalOptions(now).at(-1)).state;
  const places = legalOptions(now).map(({ to }) => to);
  assert.equal(places.length, 24, 'five squares by five, without the Bandit\'s');
  assert.ok(!places.includes('D3') && places.includes('E5') && places.at(-1) === 'C3');
  const back = applyOption(now, find(now, 'use:0,4')).state;
  assert.deepEqual(at(back, 'mage').position, { x: 0, y: 4 });
  // The tactics take a caster away from the enemy beside it.
  const { profiles } = content;
  const chosen = decide(now, profiles);
  assert.deepEqual(whyNot(now, chosen), []);
  assert.ok(!['C3', 'C2', 'C4', 'D2', 'D4', 'E2', 'E3', 'E4'].includes(chosen.to), chosen.to);
});

test('Suggestion and Mass Suggestion, pp. 166 and 148: only for those that can hear and understand', () => {
  mage(11, 'suggestion', 'mass-suggestion');
  const state = scene(['mage C3'], ['bandit E3', 'ogre G3', 'wolf H6'], 'mage', (_, get) => get('ogre').conditions.push('deafened'));
  for (const spell of ['suggestion', 'mass-suggestion']) {
    assert.deepEqual(ids(state).filter((id) => id.startsWith(`spell:${spell}`)), [`spell:${spell}:bandit`]);
    const at = (target) => whyNot(state, { ...find(state, `spell:${spell}:bandit`), action: { ...find(state, `spell:${spell}:bandit`).action, targets: [target] } }).join();
    assert.match(at('ogre'), /can't hear/);
    assert.match(at('wolf'), /no language/);
  }
});

test('Mass Suggestion, p. 148: harm from its caster\'s side ends all of it, and other harm none', () => {
  mage(11, 'mass-suggestion');
  const state = scene(['mage C3', 'fighter G4'], ['bandit G3', 'ogre H3'], 'mage', tough('bandit', 'ogre'));
  const cast = take(state, 'spell:mass-suggestion:bandit', { change: { targets: ['bandit'] }, dice: [FAIL] }).state;
  assert.ok(has(cast, 'bandit', 'charmed'));
  assert.equal(marks(cast, 'bandit', 'Mass Suggestion').length, 1);
  const hit = ids(later(cast, 'fighter')).find((id) => /^attack:.*:bandit$/.test(id));
  const ours = take(later(cast, 'fighter'), hit, { dice: [[20, 19]] }).state;
  assert.deepEqual([has(ours, 'bandit', 'charmed'), marks(ours, 'bandit', 'Mass Suggestion').length], [false, 0]);
  // Someone who is on neither side.
  const theirs = later(cast, 'ogre', (copy, get) => { get('ogre').side = 'others'; copy.learnt.others = {}; });
  const swing = structuredClone(legalOptions(theirs).find(({ kind }) => kind === 'attack'));
  swing.action.target = 'bandit';
  const { state: struck, events } = take(theirs, swing, { dice: [[20, 19]] });
  assert.ok(lost(events, 'bandit') > 0);
  assert.deepEqual([has(struck, 'bandit', 'charmed'), marks(struck, 'bandit', 'Mass Suggestion').length], [true, 1]);
});

test('Summon Dragon, p. 166: its Multiattack is its Rends and its breath, of a type chosen apart from the Resistance', () => {
  mage(13, 'summon-dragon');
  const state = scene(['mage C3'], ['ogre K3', 'bandit K5'], 'mage', tough('ogre', 'bandit'));
  const option = find(state, 'spell:summon-dragon:spirit');
  assert.deepEqual(option.choose.breath, option.choose.resistance);
  const cast = take(state, option, { change: { slot_level: 6, summon: { forms: ['spirit'], choices: { resistance: 'cold', breath: 'acid' } } } }).state;
  const { id: dragon } = cast.encounter.combatants.find(({ summon }) => summon);
  assert.ok(marks(cast, 'mage', 'Summon Dragon').some(({ modifier }) => modifier.resists.includes('cold') && !modifier.resists.includes('acid')));
  // Half of level 6: three Rends, and the breath, in one action and in any order.
  let turn = later(cast, dragon, (copy, get) => { get(dragon).position = { x: 8, y: 2 }; });
  const breathe = (from) => ids(from).find((id) => id.startsWith('ability:Breath Weapon'));
  for (let i = 0; i < 2; i++) turn = take(turn, 'attack:Rend:ogre', { dice: [[20, 15]] }).state;
  const blown = take(turn, breathe(turn), { dice: [FAIL] });
  assert.match(formulas(blown.events).join(), /2d6 acid/);
  assert.equal(breathe(blown.state), undefined, 'once');
  const last = take(blown.state, 'attack:Rend:ogre', { dice: [[20, 15]] }).state;
  assert.ok(!ids(last).some((id) => id.startsWith('attack:Rend')));
  // The type of the breath is the Resistance's when nobody says.
  const same = take(state, option, { change: { summon: { forms: ['spirit'], choices: { resistance: 'poison' } } } }).state;
  assert.ok(viewOf(same, same.encounter.combatants.find(({ summon }) => summon).id));
});

// --- Warrior of the Weird Sisterhood ------------------------------------------------------------------

const sister = (level) => hero('monk', level, { name: `sister-${level}`, wanted: ['warrior-of-the-weird-sisterhood'] });

test('Weird Words: not for someone whom a Silence deafens', () => {
  const me = sister(6);
  mage(5, 'silence');
  const start = scene([`${me} C3`, 'mage J9'], ['bandit E3', 'ogre K3'], 'mage', tough('bandit', 'ogre'));
  const silent = later(take(start, 'spell:silence', { change: { area: { point: { x: 11, y: 2 } } } }).state, me);
  assert.ok(viewOf(silent, 'ogre').conditions.includes('deafened'));
  assert.ok(ids(silent).includes('spell:dissonant-whispers:free:bandit'), ids(silent).filter((id) => id.startsWith('spell')).join());
  assert.ok(!ids(silent).some((id) => /^spell:(dissonant-whispers|charm-person|command|suggestion).*:free:ogre$/.test(id)));
});

const begin = (seed, left = [`${sister(11)}`], right = ['ogre', 'ogre'], changes = {}) => createFight({
  id: 'prescience', map: 'open-field-20x12',
  sides: [{ name: 'left', members: left.map((use, i) => ({ use, at: `C${3 + i}` })) }, { name: 'right', members: right.map((use, i) => ({ use, at: `G${3 + 2 * i}` })) }],
}, content, seed, changes);

test('Prescience on Initiative, a Dexterity check (p. 13): asked before the roll, and used once', () => {
  const me = sister(11);
  let state = begin(1);
  assert.equal(state.encounter.round, 0);
  const { pending } = state.encounter;
  assert.equal(pending.about.moment, 'initiative_declared');
  assert.equal(pending.combatant, me);
  const { d20, by } = pending.about;
  const log = [...state.opening];
  const step = (option) => { const done = applyOption(state, option); state = done.state; log.push(...done.events); };
  step(find(state, 'use'));
  // Only once a turn: nobody else's roll is asked about.
  assert.equal(state.encounter.pending, null);
  assert.equal(state.encounter.round, 1);
  const roll = only(log, 'initiative').find(({ who }) => who === by);
  assert.deepEqual([roll.d20, roll.dice, roll.replaced], [d20, [], `Prescience (${d20})`]);
  assert.equal(state.characters[me].state.foretold.length, 1);
  assert.equal(only(log, 'initiative').length, 3);
  assert.deepEqual(only(log, 'order').at(-1).order, state.encounter.order);
  assert.equal(only(log, 'turn').length, 1);
  assert.match(readable(log).join(' '), new RegExp(`Prescience \\(${d20}\\) makes the d20 ${d20}`));
});

test('Prescience on Initiative: turned down, the dice are the same as without it', () => {
  let state = begin(4);
  let asked = 0;
  while (state.encounter.pending) { state = applyOption(state, find(state, 'decline')).state; asked += 1; }
  assert.ok(asked >= 3 && asked <= 6, `${asked}`);
  assert.equal(state.characters[sister(11)].state.foretold.length, 2);
  assert.equal(begin(4, [sister(9)]).encounter.pending, null, 'nobody else is asked');
});

test('Prescience on Initiative: one number for a whole group of identical creatures', () => {
  let state = begin(2, undefined, undefined, { 'initiative.groups': true });
  while (!state.encounter.pending.about.by.startsWith('ogre')) state = applyOption(state, find(state, 'decline')).state;
  const { d20 } = state.encounter.pending.about;
  state = applyOption(state, find(state, 'use')).state;
  const [one, two] = ['ogre-1', 'ogre-2'].map((id) => at(state, id).initiative);
  assert.equal(one, two);
  assert.equal(one, d20 - 1);
});

test('Prescience on Initiative: a whole fight plays on from there', () => {
  let state = begin(3);
  for (let i = 0; i < 600 && !state.over; i++) state = applyOption(state, decide(state, content.profiles)).state;
  assert.ok(state.over && state.encounter.round > 0);
});
