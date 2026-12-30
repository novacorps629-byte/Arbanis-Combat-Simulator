// P35: the build kit witch at levels 4 to 20 (witch_build_kit_rules.md V4, parts 2 to 6 and 8): her
// table, her spell lists, her curses, her brews, Withering, her familiar and the Seer. Her charms are in
// witch-charms.rules.js. Each test quotes or follows the line of the build kit it checks.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { builder } from '../../engine/dist/node.js';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { content } from './arena.js';
import { hero } from './heroes.js';
import { at, FAIL, find, has, ids, later, lost, MAKE, only, scene, take, tough, until } from './spell-scenes.js';

const { catalog } = content;
const LEVELS = Array.from({ length: 20 }, (_, i) => i + 1);
const sheetAt = (level, options) => {
  const build = content.characters.get(hero('witch', level, options));
  return engine.computePlaySheet(build, engine.createState(build, catalog), catalog);
};
const usesOf = (sheet) => Object.fromEntries(sheet.play.uses.map(({ key, max }) => [key.replace(/^\w+:/, ''), max]));
const chosen = (level, tag) => Object.entries(content.characters.get(hero('witch', level)).choices)
  .filter(([key]) => key.startsWith('class:witch') && new RegExp(`#${tag}`).test(key)).flatMap(([, picks]) => picks);
const leftOf = (state, who, name) => {
  const { build, state: now } = state.characters[who];
  const use = engine.computePlaySheet(build, now, catalog).play.uses.find(({ key }) => key.endsWith(`:${name}`));
  return use.max - use.spent;
};
/** Crann out of the way, so that he neither blocks nor bites. */
const alone = (change = () => {}) => (copy, get) => {
  get('crann').position = { x: 0, y: 11 };
  change(copy, get);
};
const holding = (who, ...items) => (copy) => {
  const { inventory } = copy.characters[who].state;
  for (const written of items) {
    const [item, variant = null] = written.split(':');
    inventory.push({ ...inventory[0], id: `test-${written}`, item, variant, base: null, qty: 1, equipped: false });
  }
};
const both = (...changes) => (copy, get) => changes.forEach((change) => change(copy, get));
/** Curses someone who fails the save. */
const cursed = (state, who, curse, target) => take(later(state, who), `feature:witch:${curse}:${target}`, { dice: [FAIL] }).state;

// --- the table (part 2) -------------------------------------------------------------------------

const TABLE = {
  // level: slots, curse points, charm cap for a Seer, curses, recipes, charms, cantrips
  1: [[2], 2, 0, 2, 3, 0, 2], 2: [[3], 2, 3, 2, 3, 2, 2], 3: [[3, 2], 2, 3, 2, 4, 2, 2], 4: [[3, 2], 2, 3, 2, 4, 2, 3],
  5: [[4, 2], 3, 4, 3, 5, 3, 3], 6: [[4, 2, 2], 3, 4, 3, 5, 3, 3], 7: [[4, 3, 2], 3, 4, 3, 6, 3, 3], 8: [[4, 3, 2], 3, 4, 3, 6, 3, 3],
  9: [[4, 3, 2, 1], 4, 5, 3, 7, 4, 3], 10: [[4, 3, 3, 1], 4, 5, 3, 7, 4, 4], 11: [[4, 3, 3, 2], 4, 5, 3, 8, 4, 4], 12: [[4, 3, 3, 2], 4, 5, 3, 8, 4, 4],
  13: [[4, 3, 3, 2, 1], 5, 5, 4, 9, 4, 4], 14: [[4, 3, 3, 3, 1], 5, 5, 4, 9, 4, 4], 15: [[4, 3, 3, 3, 1, 1], 5, 5, 4, 10, 4, 4],
  16: [[4, 3, 3, 3, 2, 1], 5, 5, 4, 10, 4, 4], 17: [[4, 3, 3, 3, 2, 1], 6, 6, 5, 11, 5, 4], 18: [[4, 3, 3, 3, 2, 1, 1], 6, 6, 5, 11, 5, 4],
  19: [[4, 3, 3, 3, 2, 1, 1], 6, 6, 5, 12, 5, 4], 20: [[4, 3, 3, 3, 2, 1, 1], 6, 6, 5, 12, 5, 4],
};
const BREWS = [2, 2, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6, 7, 7, 7, 7];

test('every level has the slots, points, charges, curses, recipes, charms and cantrips of the table', () => {
  for (const level of LEVELS) {
    const sheet = sheetAt(level);
    const uses = usesOf(sheet);
    const know = (tag) => new Set(chosen(level, tag)).size;
    const cantrips = know('cantrip');
    assert.deepEqual(
      [sheet.spell_slots, uses['curse-points'], uses['charm-charges'] ?? 0, know('curse'), know('recipe'), know('charm'), cantrips],
      TABLE[level], `level ${level}`,
    );
    // "a number of spells equal to WIS modifier + witch level (minimum 1)"
    assert.equal(know('prepared'), sheet.modifiers.wis + level, `prepared at level ${level}`);
  }
  assert.deepEqual(catalog.classes.witch.progression.Brews, BREWS);
});

test('the charm cap without a tradition is 1, 2, 3 and 4, and a charge comes back with a Long Rest', () => {
  const { features } = catalog.classes.witch;
  const caps = Object.entries(features).flatMap(([level, { resources = [] }]) => resources.filter(({ id }) => id === 'charm-charges').map(({ max, long_rest_regain: back }) => [Number(level), max.value, back]));
  assert.deepEqual(caps, [[2, 1, 1], [5, 2, 1], [9, 3, 1], [17, 4, 1]]);
});

test('a Seer regains 2 charm charges with a Long Rest', () => {
  for (const level of [5, 9, 17]) {
    const build = content.characters.get(hero('witch', level));
    const state = { ...engine.createState(build, catalog), uses_spent: { 'witch:charm-charges': 3 } };
    const rested = engine.applyAction(build, state, catalog, { type: 'long_rest' }).state;
    assert.equal(rested.uses_spent['witch:charm-charges'], 1, `level ${level}`);
  }
});

test('Ability Score Improvements come at 4, 8, 12 and 16, and an Epic Boon or another feat at 19', () => {
  const feats = Object.entries(catalog.classes.witch.features).flatMap(([level, { choices = [] }]) => choices.filter(({ kind }) => kind === 'feat').map(({ category }) => [Number(level), category?.[0] ?? null]));
  assert.deepEqual(feats, [[4, null], [8, null], [12, null], [16, null], [19, 'epic_boon']]);
});

test('beside another spellcasting class her levels count as two-thirds, rounded down', () => {
  let build = content.characters.get(hero('witch', 8));
  build = { ...build, levels: [...build.levels, ...['cleric', 'cleric'].map((class_id) => ({ ...build.levels.at(-1), class_id }))] };
  // 8 witch levels count as 5, with 2 of a Cleric: the slots of a level 7 caster.
  assert.deepEqual(engine.computeSheet(build, catalog).spell_slots, [4, 3, 3, 1]);
});

test('no curse, recipe or charm can be learned twice', () => {
  const build = content.characters.get(hero('witch', 17));
  for (const [choice, id] of [['curse_17', 'evil-eye'], ['recipe_17', 'smoke-pot'], ['charm_17', 'hagstone']]) {
    assert.throws(() => builder.setChoice(build, catalog, `class:witch:17#${choice}`, [id]), /you already have this/, id);
  }
});

test('curses, recipes and charms open at the levels and tiers of the build kit', () => {
  const options = (level, id) => catalog.classes.witch.features[level].choices.find((c) => c.id === id).options.map((o) => o.id);
  const basic = ['evil-eye', 'heavy-limbs', 'witchs-brand', 'stolen-voice', 'ill-omen'];
  assert.deepEqual(options(5, 'curse_5'), basic);
  assert.deepEqual(options(13, 'curse_13'), [...basic, 'hag-ridden', 'wasting']);
  assert.deepEqual(options(17, 'curse_17'), [...basic, 'hag-ridden', 'wasting', 'death-knock']);
  const one = ['hagstone', 'blackthorn', 'knotted-cord', 'evil-eye-bead'];
  const two = ['witch-bottle', 'iron-nail', 'corn-dolly'];
  const three = ['poppet', 'hand-of-glory', 'witchs-ladder', 'puppet-thread', 'rekindling'];
  const four = ['wishbone', 'broken-mirror', 'coffin-nail', 'straw-double'];
  assert.deepEqual(options(2, 'charms'), one);
  assert.deepEqual(options(5, 'charm_5'), [...one, ...two]);
  assert.deepEqual(options(9, 'charm_9'), [...one, ...two, ...three]);
  assert.deepEqual(options(17, 'charm_17'), [...one, ...two, ...three, ...four]);
  const common = ['smoke-pot', 'witchfire-flask', 'sleep-dust', 'sour-milk', 'healing-draught', 'vigor-broth', 'fleetfoot-tonic', 'calming-tea'];
  const potent = ['spider-silk-flask', 'retching-draught', 'darkness-phial', 'glimmer-phial', 'restoring-draught', 'ironbark-tonic', 'bulls-brew', 'warding-tonic'];
  assert.deepEqual(options(3, 'recipe_3'), common);
  for (const level of [5, 7, 9, 11, 13, 15, 17, 19]) assert.deepEqual(options(level, `recipe_${level}`), [...common, ...potent]);
  for (const id of [...common, ...potent]) assert.ok(catalog.magic_items[id]?.brew, id);
});

// --- her spells (part 3) ------------------------------------------------------------------------

test('her spell list is the one of the build kit, at every level', () => {
  // Pins and Needles and Witchfire are Allen's own, added on 29 and 30 December 2026.
  const LIST = [
    'chill-touch poison-spray spare-the-dying thorn-whip vicious-mockery',
    'animal-friendship bane charm-person command disguise-self dissonant-whispers entangle expeditious-retreat faerie-fire fog-cloud grease hideous-laughter inflict-wounds sleep speak-with-animals',
    'blindness-deafness calm-emotions crown-of-madness darkness detect-thoughts enthrall hold-person invisibility moonbeam pass-without-trace phantasmal-force pins-and-needles ray-of-enfeeblement spike-growth web witchfire',
    'fear feign-death gaseous-form hunger-of-hadar hypnotic-pattern plant-growth remove-curse sleet-storm slow speak-with-dead stinking-cloud',
    'banishment black-tentacles confusion dominate-beast grasping-vine greater-invisibility phantasmal-killer polymorph',
    'cloudkill contagion dominate-person dream geas hold-monster modify-memory scrying',
    'eyebite flesh-to-stone irresistible-dance magic-jar mass-suggestion',
    'etherealness mirage-arcane project-image symbol',
  ];
  const spells = Object.values(catalog.spells).filter(({ lists }) => lists.includes('witch'));
  LIST.forEach((words, level) => assert.deepEqual(spells.filter((s) => s.level === level).map(({ id }) => id).sort(), words.split(' ').sort(), `level ${level}`));
  assert.ok(!spells.some(({ level }) => level > 7));
  const { max_spell_level: most } = catalog.classes.witch.features[1].choices.find(({ id }) => id === 'prepared').scaling;
  assert.deepEqual(most, [1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 5, 5, 6, 6, 6, 7, 7, 7]);
});

test('Withering opens its lists at 9, 11, 13, 15 and 17', () => {
  const lists = {
    9: ['cloudkill', 'contagion', 'greater-restoration', 'mass-cure-wounds', 'death-ward'],
    11: ['eyebite', 'flesh-to-stone', 'irresistible-dance', 'heroes-feast'],
    13: ['etherealness', 'regenerate', 'symbol'],
    15: ['antipathy-sympathy', 'befuddlement', 'control-weather', 'dominate-monster'],
    17: ['foresight', 'shapechange', 'true-polymorph', 'weird'],
  };
  const known = [];
  for (const level of LEVELS) {
    known.push(...(lists[level] ?? []));
    const use = sheetAt(level).limited_uses.find(({ key }) => key === 'witch:withering');
    if (level < 9) assert.equal(use, undefined, `level ${level}`);
    else assert.deepEqual([...use.casts.spells].sort(), [...known].sort(), `level ${level}`);
  }
});

test('Withering: no spell slot, twice her level off her Hit Point maximum, and once until three Long Rests are over', () => {
  const who = hero('witch', 9);
  const start = scene([`${who} C3`], ['tough H3'], who, alone(tough('tough')));
  const { max_hp: max } = viewOf(start, who);
  const { state } = take(start, 'spell:cloudkill:free');
  assert.equal(viewOf(state, who).max_hp, max - 18);
  assert.ok(viewOf(state, who).hp <= max - 18);
  assert.deepEqual(state.characters[who].state.spell_slots_spent.filter(Boolean), []);
  assert.ok(!ids(later(state, who)).some((id) => id.startsWith('spell:cloudkill')));
  let { build, state: now } = state.characters[who];
  for (const [rests, back] of [[1, false], [2, false], [3, true]]) {
    now = engine.applyAction(build, now, catalog, { type: 'long_rest' }).state;
    const sheet = engine.computePlaySheet(build, now, catalog);
    assert.equal(sheet.max_hp.total === max && usesOf(sheet) && sheet.play.uses.find(({ key }) => key === 'witch:withering').spent === 0, back, `after ${rests} Long Rests`);
  }
});

test('The Old Magic Remembers: at level 20 one Long Rest is enough', () => {
  const who = hero('witch', 20);
  const { state } = take(scene([`${who} C3`], ['tough H3'], who, alone(tough('tough'))), 'spell:cloudkill:free');
  assert.equal(viewOf(state, who).max_hp, viewOf(scene([`${who} C3`], ['tough H3'], who), who).max_hp - 40);
  const { build, state: now } = state.characters[who];
  const sheet = engine.computePlaySheet(build, engine.applyAction(build, now, catalog, { type: 'long_rest' }).state, catalog);
  assert.equal(sheet.play.uses.find(({ key }) => key === 'witch:withering').spent, 0);
  assert.equal(sheet.play.hp.current ?? sheet.max_hp.total, sheet.max_hp.total);
});

test('Never Without a Curse: Initiative at level 20 brings her Curse Points up to 3', () => {
  const action = (level) => sheetAt(level).actions.find(({ key }) => key === 'witch:never-without-a-curse');
  assert.equal(action(19), undefined);
  assert.deepEqual([action(20).economy, action(20).restores.up_to], ['initiative', 3]);
});

// --- curses (part 4) ----------------------------------------------------------------------------

const CURSES = ['evil-eye', 'heavy-limbs', 'witchs-brand', 'stolen-voice', 'ill-omen', 'hag-ridden', 'wasting', 'death-knock'];
const curser = (curse) => hero('witch', 17, { wanted: [curse], name: `curser-${curse}` });

test('every curse: a Bonus Action, 60 feet, a Charisma save against her spell save DC, and the point back on a success', () => {
  for (const curse of CURSES) {
    const who = curser(curse);
    const start = scene([`${who} C3`], ['tough O3'], who, alone(tough('tough')));
    const option = find(start, `feature:witch:${curse}:tough`);
    assert.equal(option.cost, 'bonus_action', curse);
    const failed = take(start, option, { dice: [FAIL] });
    const [save] = only(failed.events, 'save');
    const { save_dc: dc } = viewOf(start, who).spellcasting[0];
    assert.deepEqual([save.ability, save.dc, save.success], ['cha', dc, false], curse);
    assert.ok(has(failed.state, 'tough', curse) || viewOf(failed.state, 'tough').conditions.length > 0, curse);
    assert.equal(leftOf(failed.state, who, 'curse-points'), 5, curse);
    const made = take(start, option, { dice: [MAKE] }).state;
    assert.equal(leftOf(made, who, 'curse-points'), 6, curse);
    assert.ok(!ids(later(made, who)).includes(`feature:witch:${curse}:tough`), `${curse} again before a rest`);
    const far = scene([`${who} A1`], ['tough O1'], who, alone());
    assert.ok(!ids(far).includes(`feature:witch:${curse}:tough`), `${curse} at 70 feet`);
  }
});

test('a success by Legendary Resistance costs the Curse Point', () => {
  const who = curser('evil-eye');
  const boss = Object.values(catalog.monsters).find(({ legendary_resistance: r, size }) => r && /Medium|Large/.test(size)).id;
  const start = scene([`${who} C3`], [`${boss} H3`], who, alone());
  const { state, events } = take(start, `feature:witch:evil-eye:${boss}`, { dice: [FAIL], yes: ({ action, label }) => action.use === true && /Legendary/i.test(label) });
  assert.equal(only(events, 'save')[0].legendaryResistance, true);
  assert.equal(leftOf(state, who, 'curse-points'), 5);
});

test('ongoing curses last a minute, and the save at the end of the first turn cannot end them', () => {
  for (const curse of CURSES.filter((id) => id !== 'ill-omen')) {
    const who = curser(curse);
    const state = cursed(scene([`${who} C3`], ['tough O3'], who, alone(tough('tough'))), who, curse, 'tough');
    const first = take(later(state, 'tough'), 'end-turn', { dice: [MAKE] }).state;
    assert.ok(has(first, 'tough', curse), `${curse} after its first turn`);
    const again = take(later(first, 'tough'), 'end-turn', { dice: [MAKE] }).state;
    assert.ok(!has(again, 'tough', curse), `${curse} after its second turn`);
    const effect = state.encounter.effects.find(({ condition }) => condition === curse);
    assert.equal(effect.concentration, false);
  }
});

test("Witch's Brand: the first damage on each turn brings her Proficiency Bonus in Necrotic damage", () => {
  const who = curser('witchs-brand');
  let state = cursed(scene([`${who} C3`, 'fighter G3'], ['tough H3'], who, alone(tough('tough'))), who, 'witchs-brand', 'tough');
  state = later(state, 'fighter', (copy, get) => { get('fighter').attacks_left = 0; });
  const strike = (from) => take(from, 'attack:Greatsword:tough', { dice: [[20, 15]] });
  const first = strike(state);
  const parts = (events) => only(events, 'hp').filter((e) => e.who === 'tough' && e.change === 'damage').flatMap(({ parts: p }) => p);
  assert.deepEqual(parts(first.events).filter(({ type }) => type === 'necrotic').map(({ amount }) => amount), [6]);
  const second = strike(later({ ...first.state }, 'fighter', (copy, get) => { get('tough').branded_on = `${copy.encounter.round}:${copy.encounter.turn}`; }));
  assert.deepEqual(parts(second.events).filter(({ type }) => type === 'necrotic'), []);
});

test('Stolen Voice: no spells with a Verbal component', () => {
  const who = curser('stolen-voice');
  const start = scene([`${who} C3`], ['priest H3'], who, alone(tough('priest')));
  const spells = (state) => ids(later(state, 'priest')).filter((id) => id.startsWith('spell:') || id.startsWith('ability:'));
  assert.ok(spells(start).length > 0);
  const state = cursed(start, who, 'stolen-voice', 'priest');
  const verbal = spells(state).filter((id) => /V/.test(catalog.spells[id.split(':')[1]]?.components ?? ''));
  assert.deepEqual(verbal, []);
});

test('Ill Omen: Disadvantage on every saving throw until the end of its next turn, and no longer', () => {
  const who = curser('ill-omen');
  const state = cursed(scene([`${who} C3`], ['tough H3'], who, alone(tough('tough'))), who, 'ill-omen', 'tough');
  assert.deepEqual(Object.values(viewOf(state, 'tough').saving_throws).map((s) => s?.mode ?? null).filter((m) => m && m !== 'disadvantage'), []);
  const { events } = take(later(state, who), 'spell:command:halt:tough', { dice: [[20, 9], [20, 12]] });
  assert.equal(only(events, 'save')[0].mode, 'disadvantage');
  assert.ok(!has(take(later(state, 'tough'), 'end-turn').state, 'tough', 'ill-omen'));
});

test('Hag-Ridden: one attack fewer with a Multiattack or the Attack action, and never none', () => {
  const who = curser('hag-ridden');
  const cut = (use) => {
    const start = scene([`${who} C3`], [`${use} H3`], who, alone());
    const before = viewOf(start, use).attacks_per_action;
    return [before, viewOf(cursed(start, who, 'hag-ridden', use), use).attacks_per_action];
  };
  const many = Object.values(catalog.monsters).find((m) => /makes three (?!.*with)/.test(m.actions.find(({ name }) => name === 'Multiattack')?.text ?? '') && /Medium|Large/.test(m.size) && !m.legendary_resistance).id;
  assert.deepEqual(cut(many), [3, 2]);
  assert.deepEqual(cut('thug' in catalog.monsters ? 'thug' : 'tough'), [cut('tough')[0], Math.max(1, cut('tough')[0] - 1)]);
  assert.deepEqual(cut('commoner'), [1, 1]);
});

test('Wasting: no Hit Points regained, and no Resistance to Necrotic damage', () => {
  const who = curser('wasting');
  const start = scene([`${who} G3`], ['priest H3', 'wight H4'], who, alone(tough('wight', 'priest')));
  const state = cursed(start, who, 'wasting', 'priest');
  const mended = take(later(state, 'priest', (_, get) => { get('priest').hp = 10; }), ids(later(state, 'priest')).find((id) => /healing|cure|heal/i.test(id)) ?? 'end-turn');
  assert.equal(at(mended.state, 'priest').hp, 10);
  // The Wight has Resistance to Necrotic damage.
  if (viewOf(start, 'wight').defenses.resistances.includes('necrotic')) {
    const under = cursed(start, who, 'wasting', 'wight');
    assert.ok(has(under, 'wight', 'wasting'));
    const hurt = take(later(under, 'crann', (_, get) => { get('crann').position = { x: 7, y: 4 }; }), 'attack:Ill-Wishing:wight', { dice: [[20, 15], [20, 15]] });
    for (const { parts = [] } of only(hurt.events, 'hp').filter(({ who: x }) => x === 'wight')) for (const { amount, taken } of parts) assert.equal(taken, amount);
  }
});

test('Death Knock: once a round, the first hit on it while it is Bloodied is a Critical Hit', () => {
  const who = curser('death-knock');
  let state = cursed(scene([`${who} C3`, 'fighter G3'], ['ogre H3'], who, alone()), who, 'death-knock', 'ogre');
  const strike = (from) => take(from, 'attack:Greatsword:ogre', { dice: [[20, 15]] });
  assert.equal(only(strike(later(state, 'fighter')).events, 'attack')[0].critical, undefined, 'not while it is unhurt');
  state = later(state, 'fighter', (_, get) => { get('ogre').hp = 34; });
  const first = strike(state);
  assert.equal(only(first.events, 'attack')[0].critical, true);
  const second = strike(later(first.state, 'fighter', (_, get) => { get('ogre').hp = 30; get('ogre').defeated = false; }));
  assert.equal(only(second.events, 'attack')[0].critical, undefined);
});

// --- the familiar (part 5) ----------------------------------------------------------------------

test('the familiar grows: Hit Points, Proficiency Bonus and Ill-Wishing at 1d6, 2d6, 3d6 and 4d6', () => {
  for (const [level, dice] of [[4, '1d6'], [5, '2d6'], [10, '2d6'], [11, '3d6'], [16, '3d6'], [17, '4d6'], [20, '4d6']]) {
    const who = hero('witch', level);
    const state = scene([`${who} C3`], ['tough H3'], who);
    const view = viewOf(state, 'crann');
    const { modifiers: { wis }, proficiency_bonus: bonus } = viewOf(state, who);
    assert.equal(view.max_hp, 2 + wis + 2 * level, `level ${level}`);
    const line = view.attacks.find(({ name }) => name === 'Ill-Wishing');
    assert.deepEqual([line.damage_parts[0].dice, line.attack_bonus], [dice, bonus + wis], `level ${level}`);
    assert.equal(view.saving_throws.dex.modifier ?? view.saving_throws.dex, 2 + bonus);
  }
});

test("the familiar's own slots: 1st twice, 3rd once at 6 and twice from 9, 5th once from 13", () => {
  for (const [level, third, fifth] of [[5, 0, 0], [6, 1, 0], [8, 1, 0], [9, 2, 0], [12, 2, 0], [13, 2, 1], [20, 2, 1]]) {
    const who = hero('witch', level);
    const block = engine.monsterDef({ catalog, characters: {}, ...{} }, at(scene([`${who} C3`], ['tough H3'], who), 'crann'));
    const of = (name) => block.actions.find((a) => a.name === name);
    assert.equal(of('Conduit Spells').casts.spells.find(({ spell }) => spell === 'inflict-wounds').per_day, 2);
    assert.equal(of('Conduit Spells (level 3 slot)')?.per_day ?? 0, third, `level ${level}`);
    assert.equal(of('Conduit Spells (level 5 slot)')?.per_day ?? 0, fifth, `level ${level}`);
  }
});

test('its level 3 slots are shared by Feign Death, Remove Curse and Inflict Wounds', () => {
  const who = hero('witch', 6);
  const state = scene([`${who} C3`], ['tough H3'], 'crann', both(tough('tough'), (_, get) => { get('crann').position = { x: 6, y: 2 }; }));
  const third = (from) => ids(later(from, 'crann')).filter((id) => id.includes('(level 3 slot)') && !id.startsWith('ready'));
  assert.ok(third(state).length > 0);
  const { state: after, events } = take(state, 'spell:inflict-wounds:Conduit Spells (level 3 slot):tough', { dice: [FAIL] });
  assert.equal(only(events, 'damage')[0].parts[0].formula, '4d10');
  assert.deepEqual(third(after), []);
});

test('One Shadow: the familiar comes back once a Long Rest, as a Bonus Action, with all its Hit Points', () => {
  const who = hero('witch', 18);
  assert.ok(!ids(scene([`${hero('witch', 17)} C3`], ['tough H3'], 'witch-17')).includes('feature:witch:one-shadow'));
  const start = scene([`${who} C3`], ['tough H3'], who, (_, get) => { Object.assign(get('crann'), { hp: 0, defeated: true, position: { x: 15, y: 9 } }); });
  const option = legalOptions(start).find(({ action }) => action.feature === 'witch:one-shadow');
  assert.equal(option.cost, 'bonus_action');
  const { state } = take(start, option);
  const pet = at(state, 'crann');
  assert.deepEqual([pet.defeated, viewOf(state, 'crann').hp], [false, viewOf(state, 'crann').max_hp]);
  assert.ok(Math.max(Math.abs(pet.position.x - 2), Math.abs(pet.position.y - 2)) <= 1);
  assert.ok(!legalOptions(later(state, who)).some(({ action }) => action.feature === 'witch:one-shadow'));
});

test("One Shadow: a curse's range is measured from the familiar as well", () => {
  const near = (level) => scene([`${hero('witch', level)} A1`], ['tough T1'], `witch-${level}`, (_, get) => { get('crann').position = { x: 12, y: 0 }; });
  const curse = 'feature:witch:evil-eye:tough';
  assert.ok(!ids(near(17)).includes(curse));
  assert.ok(ids(near(18)).includes(curse));
});

// --- brews (part 6) -----------------------------------------------------------------------------

const brewer = (level) => hero('witch', level);
const throwing = (level, item, target = 'tough') => {
  const who = brewer(level);
  const start = scene([`${who} C3`], [`${target} G3`], who, both(alone(tough(target)), holding(who, item)));
  return [who, start, legalOptions(start).find(({ action }) => action.item === item)];
};
const tiers = [[8, 0], [9, 1], [15, 2]];

test('thrown brews: an action, 30 feet, and DC 13 or 15, or 15 and 17 from level 15', () => {
  const COMMON = ['smoke-pot', 'witchfire-flask', 'sleep-dust', 'sour-milk'];
  const POTENT = ['spider-silk-flask', 'retching-draught', 'darkness-phial', 'glimmer-phial'];
  for (const [level, tier] of tiers) {
    for (const item of [...COMMON, ...POTENT]) {
      const [, start, option] = throwing(level, item);
      assert.ok(option, `${item} at level ${level}`);
      assert.equal(option.cost, 'action');
      assert.equal(option.choose.area.range, 30, item);
      const { state, events } = take(start, option);
      const [save] = only(events, 'save');
      if (save) assert.equal(save.dc, (POTENT.includes(item) ? 15 : 13) + (tier === 2 ? 2 : 0), `${item} at level ${level}`);
      for (const who in state.characters) assert.equal(state.characters[who].state.concentration, null, `${item} takes no Concentration`);
    }
  }
});

test('Witchfire Flask: 2d6, 4d6 and 8d6 Fire damage, and none on a success', () => {
  for (const [level, dice] of [[1, '2d6'], [9, '4d6'], [15, '8d6']]) {
    const [, start, option] = throwing(level, 'witchfire-flask');
    const burnt = take(start, option, { dice: [FAIL] });
    assert.deepEqual(only(burnt.events, 'save').map(({ ability }) => ability), ['dex']);
    assert.equal(only(burnt.events, 'damage')[0].parts[0].formula, dice);
    assert.equal(only(burnt.events, 'damage')[0].parts[0].type, 'fire');
    assert.equal(option.choose.area.size, 10);
    assert.equal(lost(take(start, option, { dice: [MAKE] }).events, 'tough'), 0);
  }
});

test('Sleep Dust: 2 rounds, 3 when it is strong', () => {
  for (const [level, rounds] of [[1, 2], [9, 3], [15, 3]]) {
    const [, start, option] = throwing(level, 'sleep-dust');
    const { state } = take(start, option, { dice: [FAIL] });
    assert.ok(has(state, 'tough', 'unconscious'));
    assert.equal(state.encounter.effects.find(({ condition }) => condition === 'unconscious').ends.count, rounds, `level ${level}`);
  }
});

test('Sour Milk: 1d4 less on attacks and saves, 1d6 when deep-steeped', () => {
  for (const [level, dice] of [[1, '1d4'], [9, '1d4'], [15, '1d6']]) {
    const [, start, option] = throwing(level, 'sour-milk');
    const { state, events } = take(start, option, { dice: [FAIL] });
    assert.equal(only(events, 'save')[0].ability, 'cha');
    const { modifier } = state.encounter.marks.find(({ on, modifier: m }) => on === 'tough' && m);
    assert.deepEqual([modifier.dice, modifier.sign, [...modifier.rolls].sort()], [dice, 'subtract', ['attack', 'save']]);
  }
});

test('the bottled spells keep their own areas, without Concentration', () => {
  for (const [item, spell, shape, size] of [['smoke-pot', 'fog-cloud', 'sphere', 20], ['spider-silk-flask', 'web', 'cube', 20], ['retching-draught', 'stinking-cloud', 'sphere', 20], ['darkness-phial', 'darkness', 'sphere', 15], ['glimmer-phial', 'faerie-fire', 'cube', 20]]) {
    const brew = catalog.spells[catalog.magic_items[item].throws.spell];
    const like = catalog.spells[spell];
    assert.deepEqual([brew.mechanics.area.shape, brew.mechanics.area.size, brew.concentration, brew.brew], [shape, size, false, true], item);
    assert.deepEqual([like.mechanics.area.shape, like.mechanics.area.size], [shape, size], spell);
    assert.deepEqual(brew.mechanics.save, like.mechanics.save, item);
    assert.deepEqual(brew.mechanics.conditions, like.mechanics.conditions, item);
    assert.equal(brew.mechanics.zone?.obscures, like.mechanics.zone?.obscures, item);
    assert.equal(brew.mechanics.zone?.difficult, like.mechanics.zone?.difficult, item);
    assert.deepEqual(brew.mechanics.on_failed_save, like.mechanics.on_failed_save, item);
  }
});

const drinking = (level, item, change = () => {}) => {
  const who = brewer(level);
  return [who, scene([`${who} C3`, 'fighter D3'], ['tough H3'], who, both(alone(), holding(who, item), change))];
};

test('Healing Draught: 2d4 + 1, 4d4 + 4 and 8d4 + 8, as a Bonus Action, for herself or someone beside her', () => {
  for (const [level, count, bonus] of [[1, 2, 1], [9, 4, 4], [15, 8, 8]]) {
    const [who, start] = drinking(level, 'healing-draught', (copy) => { copy.characters.fighter.state.hp.current = 1; });
    assert.ok(ids(start).some((id) => id.endsWith(`healing-draught:${who}`)));
    const option = legalOptions(start).find(({ id }) => id.endsWith('healing-draught:fighter'));
    assert.equal(option.cost, 'bonus_action');
    const [rolled] = only(take(start, option).events, 'roll');
    assert.equal(rolled.dice.length, count);
    assert.equal(rolled.total, rolled.dice.reduce((a, b) => a + b, bonus));
  }
});

test("Vigor Broth: Temporary Hit Points equal to 4 plus the witch's level", () => {
  for (const level of [1, 6, 20]) {
    const [, start] = drinking(level, 'vigor-broth');
    assert.equal(viewOf(take(start, 'feature:vigor-broth:fighter').state, 'fighter').temp_hp, 4 + level);
  }
});

test('Vigor Broth: what is left of it is gone after a minute, or ten from level 15, and other Temporary Hit Points stay', () => {
  const temp = (state) => viewOf(state, 'fighter').temp_hp;
  const rounds = (state, count) => {
    for (let i = 0; i < count; i++) state = until(state, 'fighter').state;
    return state;
  };
  for (const [level, count] of [[5, 10], [15, 100]]) {
    const [, start] = drinking(level, 'vigor-broth', (_, get) => { get('tough').hp = 5000; });
    const { state } = take(start, 'feature:vigor-broth:fighter');
    assert.equal(state.encounter.marks.find(({ on }) => on === 'fighter').ends.count, count);
    if (level === 15) continue;
    const late = rounds(state, 9);
    assert.equal(temp(late), 4 + level, 'a round before the end');
    assert.equal(temp(rounds(late, 1)), 0);
    // A larger gift takes its place, and a smaller one changes nothing.
    const gives = (from, amount) => later(from, 'fighter', (copy) => {
      const { encounter, states } = engine.applyEncounterAction(copy.encounter, { type: 'effects', id: 'fighter', actions: [{ type: 'set_temp_hp', amount, replace: false }] }, { catalog, characters: copy.characters });
      copy.encounter = encounter;
      copy.characters.fighter.state = states.fighter ?? copy.characters.fighter.state;
    });
    assert.equal(temp(rounds(gives(state, 30), 10)), 30);
    assert.equal(temp(rounds(gives(state, 2), 10)), 0);
  }
  const [, richer] = drinking(5, 'vigor-broth', (copy) => { copy.characters.fighter.state.hp.temp = 20; });
  assert.equal(temp(rounds(take(richer, 'feature:vigor-broth:fighter').state, 10)), 20);
});

test('she starts with the equipment of the build kit, or 50 GP, and always takes the fixed Hit Points', () => {
  const given = engine.resolve(content.characters.get(hero('witch', 1)), catalog).choices.find(({ key }) => key === 'class:witch#equipment').definition.options;
  const [a, b] = given;
  assert.deepEqual(a.grants.items.map(({ item }) => item), ['leather-armor', 'sickle', 'iron-pot', 'broom', 'explorers-pack']);
  assert.deepEqual([a.grants.gp, b.grants.gp, b.grants.items], [27, 50, []]);
  const rolls = (hp) => {
    const build = structuredClone(content.characters.get(hero('witch', 3)));
    build.levels[0].hp = hp;
    return engine.validateBuild(build, catalog).issues.filter(({ message }) => /fixed Hit Points/.test(message)).length;
  };
  assert.deepEqual([rolls(8), rolls(5), rolls(null)], [1, 0, 0]);
});

test('the other support brews do what they say, and those of a minute last ten from level 15', () => {
  for (const [level, deep] of [[5, false], [9, false], [15, true]]) {
    const marks = (state) => state.encounter.marks.filter(({ on, modifier }) => on === 'fighter' && modifier);
    const given = (item, change) => {
      const [, start] = drinking(level, item, change);
      const option = legalOptions(start).find(({ action }) => action.item === item.split(':')[0] && action.target === 'fighter');
      assert.ok(option, `${item} is offered`);
      assert.equal(option.cost, 'bonus_action', item);
      const { state } = take(start, option);
      for (const { ends } of marks(state)) assert.equal(ends.count, deep ? 100 : 10, `${item} at level ${level}`);
      return [start, state];
    };
    const [slow, fast] = given('fleetfoot-tonic');
    const speed = (state) => engine.moverOf(state.encounter, { catalog, characters: state.characters }, at(state, 'fighter')).budgets.walk;
    assert.equal(speed(fast) - speed(slow), deep ? 20 : 10);
    const [scared, calm] = given('calming-tea', (copy) => { copy.characters.fighter.state.conditions = ['frightened']; });
    assert.ok(has(scared, 'fighter', 'frightened') && !has(calm, 'fighter', 'frightened'));
    assert.deepEqual([marks(calm)[0].modifier.mode, marks(calm)[0].modifier.abilities], ['advantage', ['wis']]);
    const [, barked] = given('ironbark-tonic', (copy) => { for (const item of copy.characters.fighter.state.inventory) item.equipped = false; });
    assert.equal(viewOf(barked, 'fighter').armor_class, deep ? 18 : 17);
    const [, strong] = given('bulls-brew');
    assert.deepEqual([marks(strong)[0].modifier.rolls, marks(strong)[0].modifier.abilities, marks(strong)[0].modifier.mode], [['check', 'save'], ['str'], 'advantage']);
    for (const type of ['acid', 'cold', 'fire', 'lightning', 'necrotic', 'poison', 'thunder']) {
      const [, warded] = given(`warding-tonic:${type}`);
      assert.deepEqual(marks(warded)[0].modifier.resists, [type]);
    }
  }
});

test('Restoring Draught ends one of Blinded, Deafened, Paralyzed and Poisoned', () => {
  const [, start] = drinking(5, 'restoring-draught', (copy) => { copy.characters.fighter.state.conditions = ['blinded', 'poisoned']; });
  const options = legalOptions(start).filter(({ action }) => action.item === 'restoring-draught');
  assert.deepEqual(options.map(({ action }) => action.condition).sort(), ['blinded', 'poisoned']);
  const { state } = take(start, options.find(({ action }) => action.condition === 'poisoned'));
  assert.deepEqual([has(state, 'fighter', 'blinded'), has(state, 'fighter', 'poisoned')], [true, false]);
});

test("anyone can throw her brew, and it is as strong as she makes it", () => {
  const who = brewer(9);
  const start = scene([`${who} C3`, 'fighter D3'], ['tough H3'], 'fighter', both(alone(tough('tough')), holding('fighter', 'witchfire-flask')));
  const { events } = take(start, legalOptions(start).find(({ action }) => action.item === 'witchfire-flask'), { dice: [FAIL] });
  assert.equal(only(events, 'damage')[0].parts[0].formula, '4d6');
});

// --- the Seer (part 8) --------------------------------------------------------------------------

const seers = (level) => scene([`${hero('witch', level)} C3`], ['tough D3', 'bandit E5', 'bandit F5'], `witch-${level}`, alone(tough('tough')));
const mark = (target) => `feature:witch:marked-fate:${target}`;

test('Twice-Marked Fate: twice a round from level 10, on two different enemies', () => {
  const again = (level) => {
    const { state } = take(seers(level), mark('tough'));
    return ids(state).filter((id) => id.startsWith('feature:witch:marked-fate'));
  };
  assert.deepEqual(again(9), []);
  assert.deepEqual(again(10).sort(), [mark('bandit-1'), mark('bandit-2')].sort());
  const { state } = take(take(seers(10), mark('tough')).state, mark('bandit-1'));
  assert.deepEqual(ids(state).filter((id) => id.startsWith('feature:witch:marked-fate')), []);
});

const omens = (state) => state.encounter.marks.filter(({ kind }) => kind === 'foretold').length
  || state.encounter.combatants.flatMap((c) => c.foretold ?? []).length;

test('Omens: two d20s after a Long Rest from level 6, and three from level 14', () => {
  const rolled = (level) => {
    const state = scene([`${hero('witch', level)} C3`], ['tough H3'], 'tough');
    return state.opening ? only(state.opening, 'roll').filter(({ cause }) => /omen/i.test(cause)).flatMap(({ dice }) => dice).length : omens(state);
  };
  assert.equal(rolled(5), 0);
  assert.equal(rolled(6), 2);
  assert.equal(rolled(13), 2);
  assert.equal(rolled(14), 3);
});

const foretold = (who, numbers) => (copy) => {
  copy.characters[who].state.foretold = numbers;
};

test('an Omen takes the place of the d20 of an attack roll, for her Reaction, or for none from level 14', () => {
  for (const [level, reaction] of [[6, true], [14, false]]) {
    const who = hero('witch', level);
    const start = later(seers(level), 'tough', foretold(who, [1, 2]));
    const { state, events } = take(start, `attack:Mace:${who}`, { yes: ({ label, action }) => action.use !== false && /omen/i.test(label) });
    const [attack] = only(events, 'attack');
    assert.ok([1, 2].includes(attack.d20), `level ${level}`);
    assert.match(attack.replaced, /Omen/);
    assert.equal(attack.hit, false);
    assert.equal(at(state, who).used.reaction, reaction, `level ${level}`);
    assert.match(readableLog([...start.opening, ...events]), /Omen/);
  }
});

test('only one omen a turn, also when it costs no Reaction', () => {
  const who = hero('witch', 14);
  const start = later(seers(14), 'tough', foretold(who, [1, 2, 3]));
  const yes = { yes: ({ label, action }) => action.use !== false && /omen/i.test(label) };
  const { state } = take(start, `attack:Mace:${who}`, yes);
  const second = take(later(state, 'tough'), `attack:Mace:${who}`, yes);
  assert.equal(only(second.events, 'attack')[0].replaced, undefined);
  const next = take(until(state, who).state, `spell:command:halt:tough`, yes);
  assert.match(only(next.events, 'save')[0].replaced, /Omen/);
});


test('in the form of a Shapechange she has no class features, so no omens either (SRD page 161)', () => {
  const who = hero('witch', 17);
  const start = scene([`${who} C3`], ['tough H3'], who, alone());
  const worm = take(start, find(start, `spell:shapechange:free:${who}`), { change: { form: 'purple-worm' } }).state;
  const asked = [];
  take(later(worm, 'tough', foretold(who, [1, 2])), `attack:Heavy Crossbow:${who}`, { yes: ({ label }) => { asked.push(label); return false; } });
  assert.deepEqual(asked.filter((label) => /omen|prescience/i.test(label)), []);
});
