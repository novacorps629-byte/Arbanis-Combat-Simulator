// P36: the Malefic Witch, against her part of the build kit (witch_build_kit_rules.md V4). Each test
// quotes the line it checks.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { builder } from '../../engine/dist/node.js';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { tellEach } from '../../src/log/readable.js';
import { content } from './arena.js';
import { hero } from './heroes.js';
import { at, FAIL, find, has, ids, later, lost, MAKE, only, scene, take, tough, until } from './spell-scenes.js';

const { catalog } = content;
const malefic = (level, ...wanted) => hero('witch', level, { wanted: ['malefic-witch', 'blackthorn', ...wanted], name: ['malefic', level, ...wanted].join('-') });
const sheetOf = (who) => {
  const build = content.characters.get(who);
  return engine.computePlaySheet(build, engine.createState(build, catalog), catalog);
};
const leftOf = (state, who, key) => {
  const { build, state: now } = state.characters[who];
  const use = engine.computePlaySheet(build, now, catalog).play.uses.find((x) => x.key === key);
  return use.max - use.spent;
};
const POINTS = 'witch:curse-points';
/** A witch at C3 and what she faces, with her familiar out of the way. */
const facing = (who, enemies, change = () => {}, allies = []) => scene([`${who} C3`, ...allies], enemies, who, (copy, get) => {
  get('crann').position = { x: 0, y: 11 };
  tough(...enemies.map((x) => x.split(' ')[0]))(copy, get);
  change(copy, get);
});
const curse = (state, who, name, target, dice = [FAIL, FAIL]) => take(later(state, who), `feature:witch:${name}:${target}`, { dice });
const cursed = (...args) => curse(...args).state;
/** Every damage roll with its bonus, such as "1d4+2 necrotic". */
const formulasOf = (events) => only(events, 'damage').flatMap(({ parts }) => parts.map(({ formula, mods = [], type }) => {
  const bonus = mods.reduce((sum, { value }) => sum + value, 0);
  return `${formula}${bonus ? `+${bonus}` : ''} ${type}`;
}));
const FIVE = ['evil-eye', 'heavy-limbs', 'witchs-brand', 'stolen-voice', 'ill-omen'];

// --- Cursecraft ---------------------------------------------------------------------------------

test('Cursecraft: "2 extra Curse Points"', () => {
  for (const level of [2, 5, 9, 13, 17, 20]) {
    const sheet = sheetOf(malefic(level));
    assert.equal(sheet.play.uses.find(({ key }) => key === POINTS).max, sheet.proficiency_bonus + 2, `level ${level}`);
  }
});

test('Cursecraft: "knows all five basic curses and Festering Hex", which nobody else can learn', () => {
  const known = (who) => sheetOf(who).actions.filter(({ save }) => save?.curse).map(({ key }) => key.replace('witch:', '')).sort();
  assert.deepEqual(known(malefic(2)), [...FIVE, 'festering-hex'].sort());
  assert.ok(!known(hero('witch', 20)).includes('festering-hex'));
  for (const { choices = [] } of Object.values(catalog.classes.witch.features)) {
    assert.ok(!choices.some(({ options = [] }) => options.some(({ id }) => id === 'festering-hex')));
  }
});

test('Cursecraft: "learns one greater curse at 13 and another at 17"', () => {
  const greater = (who) => sheetOf(who).actions.map(({ key }) => key.replace('witch:', '')).filter((id) => ['hag-ridden', 'wasting', 'death-knock'].includes(id));
  assert.equal(greater(malefic(12)).length, 0);
  assert.equal(greater(malefic(13)).length, 1);
  assert.equal(greater(malefic(17)).length, 2);
  const build = content.characters.get(malefic(13));
  assert.throws(() => builder.setChoice(build, catalog, 'class:witch:13#curse_13', ['evil-eye']), /already have this/);
});

test('Cursecraft: the seven spells are always prepared, each from its own level', () => {
  const levels = { 'ray-of-sickness': 2, 'scorching-ray': 3, 'vampiric-touch': 6, blight: 9, 'insect-plague': 13, harm: 15, 'finger-of-death': 18 };
  for (const [spell, level] of Object.entries(levels)) {
    const knows = (n) => sheetOf(malefic(n)).spells.some(({ id }) => id === spell);
    assert.ok(knows(level), `${spell} at level ${level}`);
    assert.ok(!knows(level - 1), `${spell} before level ${level}`);
  }
});

test('Cursecraft: Finger of Death "doesn\'t raise the victim as a zombie"', () => {
  const after = (who) => {
    let state = facing(who, ['bandit G3', 'tough P10'], (_, get) => { get('bandit').hp = 5; });
    state = take(state, legalOptions(state).find(({ action, target }) => action.spell === 'finger-of-death' && target === 'bandit'), { dice: [FAIL] }).state;
    assert.ok(at(state, 'bandit').defeated);
    return until(state, who).state.encounter.combatants.some(({ monster }) => monster === 'zombie');
  };
  assert.equal(after(malefic(18)), false);
});

// --- Festering Hex ------------------------------------------------------------------------------

test('Festering Hex: "on a failed Charisma save 1d4 + PB necrotic", for a Curse Point and a Bonus Action', () => {
  const who = malefic(2);
  const start = facing(who, ['ogre H3']);
  const option = find(start, 'feature:witch:festering-hex:ogre');
  assert.equal(option.cost, 'bonus_action');
  const { state, events } = take(start, option, { dice: [FAIL, [4, 3]] });
  assert.equal(only(events, 'save')[0].ability, 'cha');
  assert.ok(formulasOf(events).includes('1d4+2 necrotic'), formulasOf(events).join());
  assert.ok(has(state, 'ogre', 'festering-hex'));
  assert.equal(leftOf(state, who, POINTS), 3);
  assert.equal(state.characters[who].state.concentration, null);
});

test('Festering Hex: a success costs no point, and it can\'t be tried again', () => {
  const who = malefic(2);
  const { state, events } = curse(facing(who, ['ogre H3']), who, 'festering-hex', 'ogre', [MAKE]);
  assert.equal(lost(events, 'ogre'), 0);
  assert.equal(leftOf(state, who, POINTS), 4);
  assert.ok(!ids(later(state, who)).includes('feature:witch:festering-hex:ogre'));
});

test('Festering Hex: "each failure deals more, die growing 1d6, 1d8, 1d10, 1d12 (each + PB)"', () => {
  const who = malefic(2);
  let state = cursed(facing(who, ['ogre H3']), who, 'festering-hex', 'ogre');
  for (const die of ['1d6', '1d8', '1d10', '1d12', '1d12']) {
    const done = take(later(state, 'ogre'), 'end-turn', { dice: [FAIL] });
    assert.deepEqual(formulasOf(done.events).filter((x) => x.endsWith('necrotic')), [`${die}+2 necrotic`]);
    ({ state } = done);
  }
});

test('Festering Hex: "A success ends it, but not on its first turn"', () => {
  const who = malefic(2);
  let state = cursed(facing(who, ['ogre H3']), who, 'festering-hex', 'ogre');
  let done = take(later(state, 'ogre'), 'end-turn', { dice: [MAKE] });
  assert.equal(only(done.events, 'save').length, 1, 'it does save at the end of its first turn');
  assert.equal(lost(done.events, 'ogre'), 0);
  assert.ok(has(done.state, 'ogre', 'festering-hex'));
  done = take(later(done.state, 'ogre'), 'end-turn', { dice: [MAKE] });
  assert.ok(!has(done.state, 'ogre', 'festering-hex'));
});

test('Festering Hex: "Up to 1 minute"', () => {
  const who = malefic(2);
  const state = cursed(facing(who, ['ogre H3']), who, 'festering-hex', 'ogre');
  const { ends } = state.encounter.effects.find(({ condition }) => condition === 'festering-hex');
  assert.deepEqual([ends.of, ends.count], [who, 10]);
});

// --- Layered Hex --------------------------------------------------------------------------------

test('Layered Hex: "can stack curses on one creature", each of them once', () => {
  const who = malefic(2);
  let state = cursed(facing(who, ['ogre H3']), who, 'evil-eye', 'ogre');
  assert.ok(!ids(later(state, who)).includes('feature:witch:evil-eye:ogre'));
  state = cursed(state, who, 'heavy-limbs', 'ogre');
  assert.ok(has(state, 'ogre', 'evil-eye') && has(state, 'ogre', 'heavy-limbs'));
  // A Seer can't.
  const seer = hero('witch', 5, { wanted: ['evil-eye', 'heavy-limbs'], name: 'one-curse-seer' });
  const one = cursed(facing(seer, ['ogre H3']), seer, 'evil-eye', 'ogre');
  assert.ok(!ids(later(one, seer)).includes('feature:witch:heavy-limbs:ogre'));
});

test('Layered Hex: "Each extra curse gives -1 to Charisma saves (up to -4)"', () => {
  const who = malefic(17, 'hag-ridden', 'wasting');
  let state = facing(who, ['ogre H3']);
  const saves = () => viewOf(state, 'ogre').saving_throws;
  const { cha, wis } = saves();
  for (const [name, off] of [['evil-eye', 0], ['heavy-limbs', 1], ['witchs-brand', 2], ['stolen-voice', 3], ['festering-hex', 4], ['hag-ridden', 4]]) {
    state = cursed(state, who, name, 'ogre');
    assert.deepEqual([saves().cha, saves().wis], [cha - off, wis], name);
  }
});

// --- Malign Bite --------------------------------------------------------------------------------

test('Malign Bite: from level 5, "1d8 necrotic (2d8 from 6, 3d8 from 14)" when it fails its save against a curse', () => {
  for (const level of [2, 3, 4]) {
    const who = malefic(level);
    assert.deepEqual(formulasOf(curse(facing(who, ['ogre H3']), who, 'evil-eye', 'ogre').events), [], `level ${level}`);
  }
  for (const [level, dice] of [[5, '1d8'], [6, '2d8'], [13, '2d8'], [14, '3d8'], [20, '3d8']]) {
    const who = malefic(level);
    const { events } = curse(facing(who, ['ogre H3']), who, 'evil-eye', 'ogre');
    assert.deepEqual(formulasOf(events), [`${dice} necrotic`], `level ${level}`);
    assert.equal(lost(curse(facing(who, ['ogre H3']), who, 'evil-eye', 'ogre', [MAKE, MAKE]).events, 'ogre'), 0);
  }
});

test('Malign Bite comes only as the curse lands, not with a later failed save', () => {
  const who = malefic(5);
  let state = cursed(facing(who, ['ogre H3']), who, 'evil-eye', 'ogre');
  for (let i = 0; i < 2; i++) {
    const done = take(later(state, 'ogre'), 'end-turn', { dice: [FAIL] });
    assert.equal(lost(done.events, 'ogre'), 0);
    ({ state } = done);
  }
});

// --- Harsher Curses -----------------------------------------------------------------------------

test("Harsher Curses: Witch's Brand adds \"twice PB the first time it triggers each round, and PB each time after that\"", () => {
  const who = malefic(5);
  let state = facing(who, ['ogre H3'], undefined, ['fighter G3', `${hero('rogue', 5)} G4`]);
  state = cursed(state, who, 'witchs-brand', 'ogre');
  const brands = (events) => only(events, 'hp').filter((e) => e.who === 'ogre').flatMap(({ parts = [] }) => parts).filter(({ type }) => type === 'necrotic').map(({ amount }) => amount);
  // A new round: nothing has triggered it yet.
  state = later(state, 'fighter', (copy) => { copy.encounter.round += 1; });
  const first = take(state, 'attack:Greatsword:ogre', { dice: [[20, 15]] });
  assert.deepEqual(brands(first.events), [6]);
  // Not twice in one turn.
  const same = take(later(first.state, 'fighter'), 'attack:Greatsword:ogre', { dice: [[20, 15]] });
  assert.deepEqual(brands(same.events), []);
  const next = legalOptions(later(first.state, hero('rogue', 5))).find(({ kind, target }) => kind === 'attack' && target === 'ogre');
  assert.deepEqual(brands(take(later(first.state, hero('rogue', 5)), next, { dice: [[20, 18], [20, 18]] }).events), [3]);
});

// --- Baleful and Ripening -----------------------------------------------------------------------

test('Baleful: "Disadvantage on the first save against each of her curses"', () => {
  for (const [level, mode] of [[5, undefined], [6, 'disadvantage']]) {
    const who = malefic(level);
    const { state, events } = curse(facing(who, ['ogre H3']), who, 'evil-eye', 'ogre');
    const [save] = only(events, 'save');
    assert.equal(save.mode === 'normal' ? undefined : save.mode, mode, `level ${level}`);
    // The later ones are plain.
    let done = take(later(state, 'ogre'), 'end-turn');
    done = take(later(done.state, 'ogre'), 'end-turn', { dice: [FAIL] });
    const again = only(done.events, 'save')[0];
    assert.ok(again && again.mode !== 'disadvantage');
  }
});

test('Ripening: "1d8 + PB necrotic" when she curses a creature that already carries one of her curses', () => {
  const who = malefic(6);
  const one = curse(facing(who, ['ogre H3']), who, 'evil-eye', 'ogre');
  assert.deepEqual(formulasOf(one.events), ['2d8 necrotic']);
  const two = curse(one.state, who, 'heavy-limbs', 'ogre');
  assert.deepEqual(formulasOf(two.events), ['2d8 necrotic', '1d8+3 necrotic']);
  const low = malefic(5);
  const before = cursed(facing(low, ['ogre H3']), low, 'evil-eye', 'ogre');
  assert.deepEqual(formulasOf(curse(before, low, 'heavy-limbs', 'ogre').events), ['1d8 necrotic']);
});

test('Blackthorn can stack a curse too, which ripens but has no bite', () => {
  const who = malefic(6);
  let state = facing(who, ['ogre D3']);
  state = cursed(state, who, 'heavy-limbs', 'ogre');
  const swing = legalOptions(later(state, 'ogre')).find(({ kind, target }) => kind === 'attack' && target === who);
  const { state: after, events } = take(later(state, 'ogre', (copy) => { copy.characters[who].state.hp.current = 40; }), swing, {
    dice: [[20, 19], [8, null], [8, null], [8, null], [8, null], FAIL], yes: ({ id }) => id === 'use:reaction:evil-eye',
  });
  assert.ok(has(after, 'ogre', 'evil-eye'));
  const dealt = formulasOf(events);
  assert.ok(dealt.includes('1d8+3 necrotic'), dealt.join());
  assert.ok(!dealt.includes('2d8 necrotic'), dealt.join());
});

// --- Curse Burst --------------------------------------------------------------------------------

/** An ogre with these curses that the fighter is about to kill, and a tough 10 feet from it. */
const dying = (who, names, more = []) => {
  let state = facing(who, ['ogre H3', 'tough J3', 'bandit N3', ...more], undefined, ['fighter G3']);
  for (const name of names) state = cursed(state, who, name, 'ogre');
  return later(state, 'fighter', (_, get) => { get('ogre').hp = 1; });
};
const kill = (state, options = {}) => take(state, 'attack:Greatsword:ogre', { dice: [[20, 15], FAIL], ...options });

test('Curse Burst: "enemies within 10 ft take 1d6 + 4 necrotic per curse (CON save vs her spell save DC for half)"', () => {
  const who = malefic(10);
  const dc = sheetOf(who).spellcasting.find(({ list }) => list === 'witch').save_dc;
  const state = dying(who, ['evil-eye', 'heavy-limbs']);
  const { events } = kill(state);
  assert.deepEqual(only(events, 'save').map((e) => [e.who, e.ability, e.dc]), [['tough', 'con', dc], ['tough', 'con', dc]]);
  assert.equal(formulasOf(events).filter((x) => x === '1d6+4 necrotic').length, 2);
  assert.equal(lost(events, 'bandit'), 0, 'more than 10 feet away');
  assert.equal(lost(events, 'fighter'), 0, 'never an ally');
  assert.equal(lost(events, who), 0);
});

test('Curse Burst: half on a success, and nothing before level 10', () => {
  const who = malefic(10);
  const { events } = kill(dying(who, ['evil-eye']), { dice: [[20, 15], MAKE, [6, 5]] });
  const [burst] = only(events, 'hp').filter((e) => e.who === 'tough');
  assert.ok(burst.parts[0].amount <= 5, 'at most half of 10');
  const low = malefic(9);
  assert.equal(only(kill(dying(low, ['evil-eye'])).events, 'save').length, 0);
});

test('Curse Burst: a curse that kills as it lands bursts, and one burst can set off the next', () => {
  const who = malefic(10);
  let state = facing(who, ['ogre H3', 'tough J3', 'bandit L3'], undefined);
  state = cursed(state, who, 'evil-eye', 'tough');
  state = later(state, who, (_, get) => { get('ogre').hp = 1; get('tough').hp = 1; });
  const { state: after, events } = take(state, 'feature:witch:heavy-limbs:ogre', { dice: [FAIL, FAIL] });
  assert.ok(at(after, 'ogre').defeated && at(after, 'tough').defeated);
  assert.ok(lost(events, 'bandit') > 0);
});

// --- Passed Down --------------------------------------------------------------------------------

const pass = (condition, to) => ({ id }) => id.includes(`pass:${condition}@${to}`);

test('Passed Down: her reaction passes a curse on, for no Curse Point, after the usual save', () => {
  const who = malefic(14);
  const state = dying(who, ['festering-hex']);
  const points = leftOf(state, who, POINTS);
  const done = kill(state, { yes: pass('festering-hex', 'bandit') });
  const [save] = only(done.events, 'save').filter((e) => e.who === 'bandit');
  assert.equal(save.ability, 'cha');
  assert.equal(save.mode, 'disadvantage', 'Baleful counts for it');
  assert.equal(at(done.state, who).used.reaction, true);
  assert.equal(leftOf(done.state, who, POINTS), points);
});

test('Passed Down: a failed save puts the curse there, new, and it bites', () => {
  const who = malefic(14);
  let found = null;
  for (let n = 0; n < 12 && !found; n++) {
    const state = dying(who, ['festering-hex']);
    const done = kill(state, { dice: [[20, 15], ...Array(n).fill(FAIL), FAIL, FAIL], yes: pass('festering-hex', 'bandit') });
    if (has(done.state, 'bandit', 'festering-hex')) found = done;
  }
  assert.ok(found, 'it lands');
  const dealt = formulasOf(found.events);
  assert.ok(dealt.includes('1d4+5 necrotic') && dealt.includes('3d8 necrotic'), dealt.join());
  assert.equal(found.state.encounter.effects.find(({ target }) => target === 'bandit').ends.count, 10);
});

test('Passed Down: only from level 14, with a Reaction left, to someone within 60 feet of the dead', () => {
  const asks = (state) => {
    let asked = false;
    kill(state, { yes: ({ id }) => { asked ||= id.includes('pass:'); return false; } });
    return asked;
  };
  assert.equal(asks(dying(malefic(13), ['evil-eye'])), false);
  const who = malefic(14);
  assert.equal(asks(dying(who, ['evil-eye'])), true);
  assert.equal(asks(later(dying(who, ['evil-eye']), 'fighter', (_, get) => { get(who).used.reaction = true; })), false);
});

test('Passed Down: the log says which curse goes to whom', () => {
  const who = malefic(14);
  const state = dying(who, ['festering-hex']);
  const names = state.encounter.combatants.map(({ id, name }) => ({ id, name }));
  const { events } = kill(state, { yes: pass('festering-hex', 'bandit') });
  const text = tellEach([{ type: 'fight', creatures: names }, ...events]).join('\n');
  assert.match(text, /says yes, with Festering Hex for Bandit/);
});

test('Passed Down: with One Shadow, her familiar can be the one who sees who gets it', () => {
  const asks = (level) => {
    const who = malefic(level);
    let asked = false;
    const state = later(dying(who, ['evil-eye']), 'fighter', (copy, get) => { copy.characters[who].state.conditions.push('blinded'); get('ogre').hp = 1; });
    kill(state, { yes: ({ id }) => { asked ||= id.includes('pass:'); return false; } });
    return asked;
  };
  assert.equal(asks(17), false);
  assert.equal(asks(18), true);
});
