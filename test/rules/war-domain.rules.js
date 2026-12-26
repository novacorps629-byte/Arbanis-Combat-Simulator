// P35: the War Domain at levels 5 to 17 (D177), and the six spells outside the SRD that it and the
// witch have (our own summaries of the 2024 versions, in content/arbanis/spells).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, has, ids, later, lost, MAKE, only, scene, slotsSpent, take, until } from './spell-scenes.js';

const { catalog } = content;
const war = (level) => hero('cleric', level, { wanted: ['war-domain'], name: `war-${level}` });
const sheetAt = (level) => {
  const build = content.characters.get(war(level));
  return engine.computePlaySheet(build, engine.createState(build, catalog), catalog);
};
const sturdy = (...who) => (_, get) => { for (const id of who) get(id).hp = 500; };
const casts = (state, spell, target) => legalOptions(state).filter((o) => o.action.type === 'cast' && o.action.spell === spell && (target === undefined || o.target === target));
const used = (state, who, name) => state.characters[who].state.uses_spent[name] ?? 0;
const HIT = [20, 19];

// --- the War Domain -----------------------------------------------------------------------------

test('the War Domain has its own spells always prepared, at 3, 5, 7 and 9', () => {
  const always = {
    3: ['guiding-bolt', 'magic-weapon', 'shield-of-faith', 'spiritual-weapon'],
    5: ['crusaders-mantle', 'spirit-guardians'],
    7: ['fire-shield', 'freedom-of-movement'],
    9: ['hold-monster', 'steel-wind-strike'],
  };
  for (const level of [3, 4, 5, 6, 7, 8, 9, 17]) {
    const spells = sheetAt(level).spells.filter(({ source }) => source === 'War Domain').map(({ id }) => id);
    assert.deepEqual(spells.sort(), Object.entries(always).filter(([from]) => from <= level).flatMap(([, list]) => list).sort(), `level ${level}`);
  }
});

test("War God's Blessing: Shield of Faith and Spiritual Weapon for a Channel Divinity, no slot, no Concentration, one minute", () => {
  assert.ok(!sheetAt(5).play.uses.some(({ key }) => /war-gods-blessing/.test(key)));
  const who = war(6);
  const start = scene([`${who} C3`, 'fighter C5'], ['tough E3'], who, sturdy('tough'));
  const shield = casts(start, 'shield-of-faith', 'fighter').find(({ id }) => id.includes(':free'));
  // The casting time stays what the SRD gives the spell: a Bonus Action (D177).
  assert.equal(shield.cost, 'bonus_action');
  const { state } = take(start, shield);
  assert.deepEqual(slotsSpent(state, who).filter(Boolean), []);
  assert.equal(used(state, who, 'cleric:channel-divinity'), 1);
  assert.equal(state.characters[who].state.concentration, null);
  assert.equal(viewOf(state, 'fighter').armor_class, viewOf(start, 'fighter').armor_class + 2);
  const mark = state.encounter.marks.find(({ on, label }) => on === 'fighter' && /Shield of Faith/.test(label));
  assert.equal(mark.ends.count, 10, 'a minute, not ten');

  // The other spell too, while the first goes on; and it costs the second use.
  const second = later(state, who);
  const weapon = legalOptions(second).find(({ id, action }) => action.spell === 'spiritual-weapon' && id.includes(':free'));
  const both = take(second, weapon, { dice: [HIT] }).state;
  assert.equal(used(both, who, 'cleric:channel-divinity'), 2);
  assert.equal(viewOf(both, 'fighter').armor_class, viewOf(start, 'fighter').armor_class + 2);
  // A level 6 Cleric has three uses.
  const none = later(both, who, (copy) => { copy.characters[who].state.uses_spent['cleric:channel-divinity'] = 3; });
  assert.ok(legalOptions(later(both, who)).some(({ id }) => id.includes('shield-of-faith:free')));
  assert.ok(!legalOptions(none).some(({ id }) => /(shield-of-faith|spiritual-weapon):free/.test(id)), 'no Channel Divinity left');
});

test("War God's Blessing ends early if the cleric casts that spell again, is Incapacitated or dies", () => {
  const who = war(6);
  const start = scene([`${who} C3`, 'fighter C5'], ['tough D3'], who, sturdy('tough'));
  const { state } = take(start, casts(start, 'shield-of-faith', 'fighter').find(({ id }) => id.includes(':free')));
  const armor = (now) => viewOf(now, 'fighter').armor_class - viewOf(start, 'fighter').armor_class;
  assert.equal(armor(state), 2);
  const again = later(state, who);
  const slot = casts(again, 'shield-of-faith', who).find(({ id }) => !id.includes(':free'));
  assert.equal(armor(take(again, slot).state), 0, 'cast again');
  const hit = later(state, 'tough', (copy) => { copy.characters[who].state.hp.current = 1; });
  const down = take(hit, `attack:Mace:${who}`, { dice: [HIT] }).state;
  assert.equal(viewOf(down, who).hp, 0);
  assert.equal(armor(down), 0, 'Incapacitated');
});

test('Avatar of Battle: half the damage of any weapon from level 17', () => {
  const taken = (level) => {
    const who = war(level);
    const { events } = take(scene([`${who} C3`], ['tough D3'], 'tough'), `attack:Mace:${who}`, { dice: [HIT, HIT, [6, 6]] });
    return lost(events, who);
  };
  for (const level of [16, 17]) assert.deepEqual(['bludgeoning', 'piercing', 'slashing'].map((type) => viewOf(scene([`${war(level)} C3`], ['tough H3'], 'tough'), war(level)).defenses.resistances.includes(type)), Array(3).fill(level === 17));
  assert.ok(taken(17) < taken(16));
});

// --- the six spells -----------------------------------------------------------------------------

const casting = (spell, foes, { friends = [], change = () => {}, level = 17, place = 'C3' } = {}) => {
  const who = mage(level, spell);
  return scene([`${who} ${place}`, ...friends], foes, who, change);
};

test("Crusader's Mantle: 1d4 more Radiant damage on a hit with a weapon or an Unarmed Strike, for the caster and allies within 30 feet", () => {
  const start = casting('crusaders-mantle', ['tough H3'], { friends: ['fighter G3'], change: sturdy('tough') });
  const option = casts(start, 'crusaders-mantle')[0];
  assert.equal(option.cost, 'action');
  const { state } = take(start, option);
  assert.equal(state.characters.mage.state.concentration, "Crusader's Mantle");
  const radiant = (from, attack = 'Greatsword') => only(take(from, `attack:${attack}:tough`, { dice: [HIT] }).events, 'damage').flatMap(({ parts }) => parts).filter(({ type }) => type === 'radiant').map(({ formula }) => formula);
  assert.deepEqual(radiant(later(state, 'fighter')), ['1d4']);
  assert.deepEqual(radiant(later(state, 'fighter'), 'Unarmed Strike'), ['1d4']);
  assert.deepEqual(radiant(later(start, 'fighter')), []);
  const far = casting('crusaders-mantle', ['tough L3'], { friends: ['fighter K3'], change: sturdy('tough') });
  assert.deepEqual(radiant(later(take(far, casts(far, 'crusaders-mantle')[0]).state, 'fighter')), [], '40 feet away');
});

test('Steel Wind Strike: a melee spell attack for 6d10 Force damage against up to five creatures, and then beside one of them', () => {
  const foes = ['tough G3', 'tough G6', 'tough I3', 'tough I6', 'tough H8'];
  const start = casting('steel-wind-strike', foes, { change: sturdy('tough-1', 'tough-2', 'tough-3', 'tough-4', 'tough-5') });
  const [option] = casts(start, 'steel-wind-strike', 'tough-1');
  assert.equal(option.choose.count, 5);
  assert.ok(option.choose.to.squares.includes('I2'));
  const { state, events } = take(start, option, { change: { targets: [1, 2, 3, 4, 5].map((n) => `tough-${n}`), to: { x: 8, y: 1 } } });
  const attacks = only(events, 'attack');
  assert.equal(attacks.length, 5);
  const hits = attacks.filter(({ hit }) => hit).length;
  assert.equal(only(events, 'damage').filter(({ parts }) => parts.some(({ formula, type }) => /^(6|12)d10$/.test(formula) && type === 'force')).length, hits);
  assert.deepEqual(at(state, 'mage').position, { x: 8, y: 1 }, 'beside the third');
  assert.equal(slotsSpent(state)[4], 1);
});

test('Crown of Madness: a Humanoid that fails a Wisdom save attacks whoever the caster chooses, before it moves', () => {
  const start = casting('crown-of-madness', ['tough G3', 'bandit H3', 'zombie J8'], { change: sturdy('tough', 'bandit') });
  assert.ok(casts(start, 'crown-of-madness', 'tough').length);
  assert.ok(!casts(start, 'crown-of-madness', 'zombie').length, 'only Humanoids');
  const crowned = take(start, casts(start, 'crown-of-madness', 'tough')[0], { dice: [FAIL] }).state;
  assert.ok(has(crowned, 'tough', 'charmed'));
  const asked = [];
  let state = crowned;
  const swings = [];
  for (let i = 0; i < 4 && state.encounter.order[state.encounter.turn] !== 'tough' || i === 0; i++) {
    const done = take(state, 'end-turn', { yes: (o, s) => { if (s.encounter.pending?.kind !== 'crown') return false; asked.push(o.id); return o.id === 'use:bandit'; } });
    state = done.state;
    swings.push(...only(done.events, 'attack'));
  }
  assert.ok(asked.includes('use:bandit'));
  assert.deepEqual(swings.map(({ who, target }) => [who, target])[0], ['tough', 'bandit']);
  assert.equal(at(state, 'tough').used.action, true);
  // Nobody chosen: it acts as it likes.
  const free = until(crowned, 'tough').state;
  assert.equal(at(free, 'tough').used.action, false);
});

test('Crown of Madness ends unless the caster uses an action on it each turn, and with a save at the end of its turn', () => {
  const start = casting('crown-of-madness', ['tough G3', 'bandit H3'], { change: sturdy('tough', 'bandit') });
  const crowned = take(start, casts(start, 'crown-of-madness', 'tough')[0], { dice: [FAIL] }).state;
  // The turn it is cast on needs no more; the next one does.
  const next = until(crowned, 'mage', { dice: [FAIL] }).state;
  assert.ok(has(next, 'tough', 'charmed'));
  const kept = take(next, 'spell:again:crown-of-madness');
  assert.equal(at(kept.state, 'mage').used.action, true);
  assert.ok(has(take(kept.state, 'end-turn').state, 'tough', 'charmed'));
  const lapsed = take(next, 'end-turn').state;
  assert.ok(!has(lapsed, 'tough', 'charmed'));
  assert.equal(lapsed.characters.mage.state.concentration, null);
  const saved = take(later(crowned, 'tough'), 'end-turn', { dice: [MAKE] }).state;
  assert.ok(!has(saved, 'tough', 'charmed'));
});

test('Feign Death: a willing creature is Blinded and Incapacitated, can\'t move or be Poisoned, and resists all but Psychic damage', () => {
  const start = casting('feign-death', ['tough E3'], { friends: ['fighter D3'] });
  assert.ok(!casts(start, 'feign-death', 'tough').length);
  const { state } = take(start, casts(start, 'feign-death', 'fighter')[0]);
  for (const condition of ['blinded', 'incapacitated']) assert.ok(has(state, 'fighter', condition));
  const view = viewOf(state, 'fighter');
  assert.deepEqual([...view.defenses.resistances].sort(), ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'radiant', 'slashing', 'thunder']);
  assert.ok(view.condition_immunities.includes('poisoned'));
  const left = later(state, 'tough', (_, get) => { get('tough').position = { x: 4, y: 2 }; });
  const away = legalOptions(left).find(({ kind, id }) => kind === 'move' && id === 'move:J3');
  assert.deepEqual(only(take(left, away, { yes: ({ id }) => /^opportunity/.test(id) }).events, 'attack'), [], 'no Reactions either');
  assert.ok(!ids(later(state, 'fighter')).some((id) => id.startsWith('move:') && !/lie|stand/.test(id)));
  assert.equal(state.characters.mage.state.concentration, null);
});

test('Hunger of Hadar: darkness and Difficult Terrain; 2d6 Cold at the start of a turn, a Dexterity save or 2d6 Acid at the end', () => {
  const start = casting('hunger-of-hadar', ['tough K6'], { change: sturdy('tough') });
  const option = casts(start, 'hunger-of-hadar')[0];
  assert.equal(option.choose.area.size, 20);
  option.action.area = option.action.area ?? { origin: { x: 10, y: 5 } };
  const { state, events } = take(start, option);
  assert.equal(lost(events, 'tough'), 0, 'nothing when it is cast');
  assert.ok(has(state, 'tough', 'blinded'));
  const zone = state.encounter.zones.find(({ spell }) => spell === 'hunger-of-hadar');
  assert.ok(zone);
  const starts = until(state, 'tough');
  assert.deepEqual(only(starts.events, 'damage').flatMap(({ parts }) => parts.map(({ formula, type }) => `${formula} ${type}`)), ['2d6 cold']);
  for (const [face, hurt] of [[FAIL, true], [MAKE, false]]) {
    const ends = take(starts.state, 'end-turn', { dice: [face] });
    assert.equal(only(ends.events, 'save')[0].ability, 'dex');
    if (hurt) assert.deepEqual(only(ends.events, 'damage').flatMap(({ parts }) => parts.map(({ formula, type }) => `${formula} ${type}`)), ['2d6 acid']);
    assert.equal(lost(ends.events, 'tough') > 0, hurt);
  }
});

test('Hunger of Hadar with a higher slot: 1d6 more for each level, on the Cold or on the Acid damage', () => {
  const start = casting('hunger-of-hadar', ['tough K6'], { change: sturdy('tough') });
  const option = casts(start, 'hunger-of-hadar')[0];
  assert.deepEqual(option.choose.damage_type, ['cold', 'acid']);
  const rolled = (events) => only(events, 'damage').flatMap(({ parts }) => parts.map(({ formula, type }) => `${formula} ${type}`));
  for (const [change, cold, acid] of [[{}, '4d6', '2d6'], [{ damage_type: 'cold' }, '4d6', '2d6'], [{ damage_type: 'acid' }, '2d6', '4d6']]) {
    const { state } = take(start, option, { change: { slot_level: 5, ...change } });
    const starts = until(state, 'tough');
    assert.deepEqual(rolled(starts.events), [`${cold} cold`]);
    assert.deepEqual(rolled(take(starts.state, 'end-turn', { dice: [FAIL] }).events), [`${acid} acid`]);
  }
});

test('Grasping Vine: a melee spell attack for 4d8 that pulls 30 feet to the vine and holds the target there, now and as a Bonus Action later', () => {
  const start = casting('grasping-vine', ['tough M3'], { change: sturdy('tough') });
  const option = casts(start, 'grasping-vine')[0];
  assert.ok(option, ids(start).join(' ').slice(0, 500));
  assert.equal(option.cost, 'bonus_action');
  const hit = take(start, option, { dice: [HIT] });
  const missed = take(start, option, { dice: [[20, 2]] });
  assert.equal(only(hit.events, 'attack').length, 1);
  assert.deepEqual(only(hit.events, 'damage').flatMap(({ parts }) => parts.map(({ formula, type }) => `${formula} ${type}`)), ['4d8 bludgeoning']);
  assert.deepEqual(at(missed.state, 'tough').position, { x: 12, y: 2 });
  assert.ok(!has(missed.state, 'tough', 'grappled'));
  assert.ok(has(hit.state, 'tough', 'grappled'));
  const { point } = hit.state.encounter.zones[0];
  const gap = ({ position }) => Math.max(Math.abs(position.x - point.x), Math.abs(position.y - point.y));
  assert.equal(gap(at(hit.state, 'tough')), 1, 'right beside the vine');
  const turn = later(missed.state, 'mage');
  const again = legalOptions(turn).find(({ action }) => action.type === 'strike' && action.target === 'tough');
  assert.equal(again.cost, 'bonus_action');
  const spent = slotsSpent(turn).join();
  const pulled = take(turn, again, { dice: [HIT] });
  assert.equal(slotsSpent(pulled.state).join(), spent, 'no slot, for the vine stands');
  assert.ok(has(pulled.state, 'tough', 'grappled'));
  // It gets out with a check against the spell save DC, or when the vine is gone.
  const held = later(hit.state, 'tough');
  const out = legalOptions(held).find(({ action }) => action.type === 'escape');
  assert.equal(held.encounter.effects.find(({ condition }) => condition === 'grappled').escape_dc, viewOf(held, 'mage').spellcasting[0].save_dc);
  assert.ok(!has(take(held, out, { dice: [[20, 20]] }).state, 'tough', 'grappled'));
});

test('Grasping Vine holds one creature, one more with a level 5 slot, and nobody larger than Huge', () => {
  const foes = ['tough M3', 'bandit M5'];
  const cast = (slot_level) => {
    const start = casting('grasping-vine', foes, { change: sturdy('tough', 'bandit') });
    const first = take(start, casts(start, 'grasping-vine', 'tough')[0], { change: { slot_level }, dice: [HIT] }).state;
    assert.ok(has(first, 'tough', 'grappled'));
    const turn = later(first, 'mage');
    return take(turn, legalOptions(turn).find(({ action }) => action.type === 'strike' && action.target === 'bandit'), { dice: [HIT] }).state;
  };
  const one = cast(4);
  assert.deepEqual([has(one, 'tough', 'grappled'), has(one, 'bandit', 'grappled')], [false, true]);
  const two = cast(5);
  assert.deepEqual([has(two, 'tough', 'grappled'), has(two, 'bandit', 'grappled')], [true, true]);
  const big = casting('grasping-vine', ['tarrasque M5']);
  const pulled = take(big, casts(big, 'grasping-vine')[0], { dice: [[20, 20]] });
  assert.ok(lost(pulled.events, 'tarrasque') > 0);
  assert.ok(!has(pulled.state, 'tarrasque', 'grappled'));
});

test('Grasping Vine sprouts in an unoccupied space its caster can see, and nowhere else', () => {
  const start = casting('grasping-vine', ['tough G3', 'bandit F3'], { friends: ['fighter D3'], change: sturdy('tough', 'bandit') });
  const option = casts(start, 'grasping-vine', 'tough')[0];
  const { point } = option.action.area;
  for (const { position: { x, y } } of start.encounter.combatants) assert.notDeepEqual([point.x, point.y], [x, y], 'the option names a free square');
  const at = (x, y) => () => take(start, option, { change: { area: { point: { x, y } } } });
  assert.throws(at(5, 2), /Bandit is in that space/);
  assert.throws(at(2, 2), /is in that space/, 'nor in her own');
  assert.doesNotThrow(at(5, 3));
});

test('Steel Wind Strike needs a melee weapon in the hands or the pack', () => {
  const armed = (item) => (copy, get) => {
    sturdy('tough')(copy, get);
    const { state } = copy.characters.mage;
    state.inventory = state.inventory.filter(({ item: id }) => !content.catalog.weapons[id]);
    if (item) state.inventory.push({ ...copy.characters.mage.state.inventory[0], id: 'test-weapon', item, base: null, qty: 1, equipped: false });
  };
  const offered = (item) => casts(casting('steel-wind-strike', ['tough G3'], { change: armed(item) }), 'steel-wind-strike').length > 0;
  assert.deepEqual([offered(null), offered('shortbow'), offered('dagger')], [false, false, true]);
});

test('whoever had burrowed in a form that ends comes up out of the ground (our addition)', () => {
  mage(17, 'shapechange', 'bless');
  const start = scene(['mage C5'], ['ogre J5'], 'mage');
  const option = casts(start, 'shapechange')[0];
  const worm = take(start, option, { change: { form: 'purple-worm' } }).state;
  const under = later(worm, 'mage', (_, get) => { get('mage').altitude = -20; });
  const { state } = take(under, casts(under, 'bless')[0]);
  assert.equal(state.characters.mage.state.shape, undefined);
  assert.equal(at(state, 'mage').altitude, 0);
});
