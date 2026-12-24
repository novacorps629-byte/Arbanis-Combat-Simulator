// The proofs behind the coverage list (content/srd/coverage.json): one test for each spell that
// is marked as working and isn't proved elsewhere. Every number is from the spell's own entry in
// the SRD 5.2.1 (pages 107 to 175), and every spell is cast through the options of a fight.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe, viewOf, whyNot } from '../../src/rules/fight.js';
import { attack, changed, content, endTurn, fight, onTurnOf, withDice } from './arena.js';
import { hero, mage } from './heroes.js';

const only = (events, type) => events.filter((event) => event.type === type);
const spellOf = (id) => content.catalog.spells[id];
const conditions = (state, id) => viewOf(state, id).conditions;

/** A fight on this creature's turn: no Heroic Inspiration, and no Cutting Words from the mage. */
const scene = (left, right, who, change = () => {}) =>
  onTurnOf(fight(left, right), who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    if (copy.characters.mage) copy.characters.mage.state.uses_spent['bard:bardic-inspiration'] = 2;
    change(copy, get);
  });
/** The same fight on someone's next turn, with everything ready again. */
const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, cast_this_turn: { slot: false, quickened: false, leveled: false } });
    change(copy, get);
  });
const listed = (state, spell) => {
  const found = legalOptions(state, { moves: false }).find((o) => o.kind === 'spell' && o.action.spell === spell);
  assert.ok(found, `${spell} is an option`);
  return found;
};
/** Casts a spell from the options, with some of its action changed. */
const cast = (state, spell, change = {}, ...dice) => {
  const option = structuredClone(listed(state, spell));
  Object.assign(option.action, change);
  const done = applyOption(dice.length ? withDice(state, ...dice) : state, option);
  assert.deepEqual(only(done.events, 'unexplained-dice'), [], spell);
  return done;
};
const refused = (state, spell, change) => {
  const option = structuredClone(listed(state, spell));
  Object.assign(option.action, change);
  return whyNot(state, option).join();
};

/** The damage someone took, before their Hit Points ran out. */
const taken = (events, who) => only(events, 'hp').filter((x) => x.who === who && x.change === 'damage').flatMap(({ parts }) => parts).reduce((sum, part) => sum + part.taken, 0);
/** What a "damage" event rolled, such as ["8d6 fire"]. */
const rolled = (events) => only(events, 'damage')[0]?.parts.map(({ formula, mods, type }) => `${formula}${mods.map(({ value }) => `+${value}`).join('')} ${type}`) ?? [];
/** "8d6 fire" and "1d6 fire" three times more are "11d6 fire". */
const plus = (parts, more, times) =>
  parts.map((part) => {
    const extra = more.find((x) => x.split(' ')[1] === part.split(' ')[1]);
    if (!extra) return part;
    const [, count, rest] = /^(\d+)(.*)$/.exec(part);
    return `${Number(count) + times * parseInt(extra, 10)}${rest}`;
  });

// --- spells that do damage ------------------------------------------------------------------------

/**
 * A spell with an attack roll or a save, and damage.
 *   attack   true when it needs an attack roll
 *   save     the ability, and `half` when a success still takes half
 *   damage   what it rolls, and `more` for each slot level above its own, or as a cantrip at
 *            levels 5, 11 and 17
 *   after    what else has to be true when the attack hits or the save fails
 */
function does(title, id, { attack: attacks, save, half = false, damage, more = [], after, at = 'F5' }) {
  test(title, () => {
    const { level, range } = spellOf(id);
    const start = scene([`${mage(20, id)} E5`], [`ogre ${at}`], 'mage');
    const bad = [20, 1];
    const good = [20, 20];
    // A spell attack at someone within 5 feet has Disadvantage (page 15), so the d20 is rolled twice.
    const near = attacks && range !== 'Touch' && at === 'F5';
    const dice = attacks ? [[20, 15], ...(near ? [[20, 15]] : [])] : [bad];
    const base = level === 0 ? plus(damage, more, 3) : damage;
    const done = cast(start, id, {}, ...dice);
    assert.deepEqual(rolled(done.events), base);
    const { total } = only(done.events, 'damage')[0];
    assert.equal(taken(done.events, 'ogre'), total);
    if (save) assert.deepEqual(only(done.events, 'save').map((x) => [x.who, x.ability, x.dc]), [['ogre', save, viewOf(start, 'mage').spellcasting[0].save_dc]]);
    after?.(done.state, done.events);

    const saved = cast(start, id, {}, ...(attacks ? [[20, 1], ...(near ? [[20, 1]] : [])] : [good]));
    const { total: again = 0 } = only(saved.events, 'damage')[0] ?? {};
    assert.equal(taken(saved.events, 'ogre'), half ? Math.floor(again / 2) : 0);
    assert.deepEqual(conditions(saved.state, 'ogre'), []);

    if (level === 0) {
      [1, 5, 11].forEach((of, steps) => {
        const young = scene([`${mage(of, id)} E5`], [`ogre ${at}`], 'mage');
        assert.deepEqual(rolled(cast(young, id, {}, ...dice).events), plus(damage, more, steps), `at level ${of}`);
      });
    } else if (more.length) {
      assert.deepEqual(rolled(cast(start, id, { slot_level: 9 }, ...dice).events), plus(damage, more, 9 - level));
    }
  });
}

const speed = (state, id) => observe(state, 'right').creatures.find((x) => x.id === id).speed;

does('Fire Bolt: 1d10 Fire', 'fire-bolt', { attack: true, damage: ['1d10 fire'], more: ['1d10 fire'], at: 'H5' });
does('Poison Spray: 1d12 Poison', 'poison-spray', { attack: true, damage: ['1d12 poison'], more: ['1d12 poison'], at: 'H5' });
does('Ray of Frost: 1d8 Cold, and 10 feet slower until your next turn', 'ray-of-frost', {
  attack: true, damage: ['1d8 cold'], more: ['1d8 cold'], at: 'H5',
  after: (state) => assert.equal(speed(state, 'ogre'), 30),
});
does('Starry Wisp: 1d8 Radiant', 'starry-wisp', { attack: true, damage: ['1d8 radiant'], more: ['1d8 radiant'], at: 'H5' });
does('Chill Touch: 1d10 Necrotic', 'chill-touch', { attack: true, damage: ['1d10 necrotic'], more: ['1d10 necrotic'] });
does('Shocking Grasp: 1d8 Lightning', 'shocking-grasp', { attack: true, damage: ['1d8 lightning'], more: ['1d8 lightning'] });
does('Guiding Bolt: 4d6 Radiant', 'guiding-bolt', { attack: true, damage: ['4d6 radiant'], more: ['1d6 radiant'], at: 'H5' });
does('Ray of Sickness: 2d8 Poison and Poisoned', 'ray-of-sickness', {
  attack: true, damage: ['2d8 poison'], more: ['1d8 poison'], at: 'H5',
  after: (state) => assert.deepEqual(conditions(state, 'ogre'), ['poisoned']),
});
does('Acid Splash: 1d6 Acid, Dexterity saves', 'acid-splash', { save: 'dex', damage: ['1d6 acid'], more: ['1d6 acid'], at: 'H5' });
does('Sacred Flame: 1d8 Radiant, Dexterity saves', 'sacred-flame', { save: 'dex', damage: ['1d8 radiant'], more: ['1d8 radiant'], at: 'H5' });
does('Vicious Mockery: 1d6 Psychic, Wisdom saves', 'vicious-mockery', { save: 'wis', damage: ['1d6 psychic'], more: ['1d6 psychic'], at: 'H5' });
does('Burning Hands: 3d6 Fire, Dexterity for half', 'burning-hands', { save: 'dex', half: true, damage: ['3d6 fire'], more: ['1d6 fire'] });
does('Inflict Wounds: 2d10 Necrotic, Constitution for half', 'inflict-wounds', { save: 'con', half: true, damage: ['2d10 necrotic'], more: ['1d10 necrotic'] });
does('Thunderwave: 2d8 Thunder, Constitution for half', 'thunderwave', { save: 'con', half: true, damage: ['2d8 thunder'], more: ['1d8 thunder'] });
does('Shatter: 3d8 Thunder, Constitution for half', 'shatter', { save: 'con', half: true, damage: ['3d8 thunder'], more: ['1d8 thunder'], at: 'J5' });
does('Fireball: 8d6 Fire, Dexterity for half', 'fireball', { save: 'dex', half: true, damage: ['8d6 fire'], more: ['1d6 fire'], at: 'N5' });
does('Lightning Bolt: 8d6 Lightning, Dexterity for half', 'lightning-bolt', { save: 'dex', half: true, damage: ['8d6 lightning'], more: ['1d6 lightning'] });
does('Cone of Cold: 8d8 Cold, Constitution for half', 'cone-of-cold', { save: 'con', half: true, damage: ['8d8 cold'], more: ['1d8 cold'] });
does('Flame Strike: 5d6 Fire and 5d6 Radiant, Dexterity for half', 'flame-strike', {
  save: 'dex', half: true, damage: ['5d6 fire', '5d6 radiant'], more: ['1d6 fire', '1d6 radiant'], at: 'J5',
});
does('Chain Lightning: 10d8 Lightning, Dexterity for half', 'chain-lightning', { save: 'dex', half: true, damage: ['10d8 lightning'], at: 'H5' });
does('Circle of Death: 8d8 Necrotic, Constitution for half', 'circle-of-death', { save: 'con', half: true, damage: ['8d8 necrotic'], more: ['2d8 necrotic'], at: 'S5' });
does('Freezing Sphere: 10d6 Cold, Constitution for half', 'freezing-sphere', { save: 'con', half: true, damage: ['10d6 cold'], more: ['1d6 cold'], at: 'S5' });
does('Disintegrate: 10d6 + 40 Force, Dexterity saves', 'disintegrate', { save: 'dex', damage: ['10d6+40 force'], more: ['3d6 force'], at: 'H5' });
does('Sunburst: 12d6 Radiant and Blinded, Constitution for half', 'sunburst', {
  save: 'con', half: true, damage: ['12d6 radiant'], at: 'S5',
  after: (state) => assert.deepEqual(conditions(state, 'ogre'), ['blinded']),
});

// --- areas ----------------------------------------------------------------------------------------

/**
 * Who a spell's area catches: someone in its last square, and nobody in the second one after it.
 * From a point, the point is a corner of squares; from the caster, it goes out to the right.
 */
const AREAS = {
  'acid-splash': ['sphere', 5, 60], 'burning-hands': ['cone', 15], 'color-spray': ['cone', 15], entangle: ['cube', 20, 90],
  shatter: ['sphere', 10, 60], fireball: ['sphere', 20], 'lightning-bolt': ['line', 100], 'cone-of-cold': ['cone', 60],
  'flame-strike': ['sphere', 10, 60], 'circle-of-death': ['sphere', 60], 'freezing-sphere': ['sphere', 60], sunburst: ['sphere', 60],
  'faerie-fire': ['cube', 20, 60], grease: ['cube', 10, 60], 'black-tentacles': ['cube', 20, 90], 'insect-plague': ['sphere', 20],
};
const column = (x) => String.fromCharCode(65 + x);
for (const [id, [shape, size, range]] of Object.entries(AREAS)) {
  test(`${id}: its area is a ${shape} of ${size} feet`, () => {
    const squares = size / 5;
    const own = shape === 'cone' || shape === 'line';
    const from = own ? 0 : 5;
    const last = from + squares - (own ? 0 : 1);
    const wide = own ? { toward: { x: 19, y: 5 } } : { point: { x: 5, y: 5 } };
    const enemies = [`tough ${column(Math.min(from + 1, last))}6`];
    if (last < 20 && last > from + 1) enemies.push(`tough ${column(last)}6`);
    if (last + 2 < 20) enemies.push(`bandit ${column(last + 2)}6`);
    if (own) enemies.push(shape === 'line' ? 'bandit E8' : 'bandit A9');
    const state = scene([`${mage(20, id)} A6`], enemies, 'mage');
    const { events } = cast(state, id, { area: wide });
    const caught = only(events, 'save').map(({ who }) => who).filter((who) => who !== 'mage').sort();
    assert.deepEqual(caught, state.encounter.combatants.filter((c) => c.monster === 'tough').map((c) => c.id).sort());
    if (range) assert.match(refused(state, id, { area: { point: { x: range / 5 + 3, y: 5 } } }), /range|away|feet|ft/);
  });
}

// --- how many targets -----------------------------------------------------------------------------

/** How many creatures a spell takes at its own level, and how many more for each level above. */
const TARGETS = {
  bane: [3, 1], bless: [3, 1], command: [1, 1], 'hideous-laughter': [1, 1], 'hold-person': [1, 1], 'hold-monster': [1, 1],
  longstrider: [1, 1], 'mass-healing-word': [6, 0], 'chain-lightning': [4, 1], 'shield-of-faith': [1, 0],
  'inflict-wounds': [1, 0], 'cure-wounds': [1, 0], 'healing-word': [1, 0], 'guiding-bolt': [1, 0], disintegrate: [1, 0],
};
for (const [id, [count, more]] of Object.entries(TARGETS)) {
  test(`${id}: ${count === 1 ? 'one creature' : `up to ${count} creatures`}${more ? ', and one more a slot level' : ''}`, () => {
    const helps = !['bane', 'command', 'hideous-laughter', 'hold-person', 'hold-monster', 'chain-lightning', 'inflict-wounds', 'guiding-bolt', 'disintegrate'].includes(id);
    const places = ['D4', 'E4', 'F4', 'D5', 'F5', 'D6', 'E6', 'F6'];
    const others = places.map((at) => `guard ${at}`);
    const state = scene([`${mage(20, id)} E5`, ...(helps ? others : [])], helps ? ['ogre R11'] : others, 'mage', (copy) => {
      copy.characters.mage.state.hp.current = 5;
    });
    const all = state.encounter.combatants.filter((c) => c.monster === 'guard').map((c) => c.id);
    const { level } = spellOf(id);
    for (const above of more ? [0, 1, 2] : [0]) {
      const most = count + above * more;
      const change = { slot_level: level + above };
      assert.equal(refused(state, id, { ...change, targets: all.slice(0, most) }), '');
      assert.notEqual(refused(state, id, { ...change, targets: all.slice(0, most + 1) }), '', `${most + 1} are too many`);
    }
  });
}

// --- healing --------------------------------------------------------------------------------------

/** What a healing spell rolls: its dice at its own level and two levels higher, plus the modifier. */
function heals(title, id, dice, higher) {
  test(title, () => {
    const state = scene([`${mage(20, id)} E5`, `${hero('fighter', 20)} E6`], ['ogre F5'], 'mage', (copy) => {
      copy.characters['fighter-20'].state.hp.current = 0;
      copy.characters['fighter-20'].state.conditions = ['unconscious', 'prone'];
    });
    const { modifier } = viewOf(state, 'mage').spellcasting[0];
    const { level } = spellOf(id);
    for (const [slot, wanted] of [[level, dice], [level + 2, higher]]) {
      const { state: healed, events } = cast(state, id, { targets: ['fighter-20'], slot_level: slot });
      const [{ parts, total }] = only(events, 'damage');
      assert.deepEqual([parts.map(({ formula }) => formula).join(' + '), parts[0].mods.reduce((sum, { value }) => sum + value, 0)], [wanted, modifier]);
      assert.equal(viewOf(healed, 'fighter-20').hp, total);
      assert.deepEqual(conditions(healed, 'fighter-20'), ['prone']);
      assert.equal(viewOf(healed, 'ogre').hp, viewOf(state, 'ogre').hp);
    }
  });
}
heals('Cure Wounds: 2d8 plus the spellcasting modifier', 'cure-wounds', '2d8', '2d8 + 4d8');
heals('Healing Word: 2d4 plus the spellcasting modifier', 'healing-word', '2d4', '2d4 + 4d4');
heals('Mass Healing Word: 2d4 plus the spellcasting modifier', 'mass-healing-word', '2d4', '2d4 + 2d4');

// --- what else they do ----------------------------------------------------------------------------

const facing = (id, left = 'E5', right = 'ogre F5', level = 20) => scene([`${mage(level, id)} ${left}`], [right], 'mage');
const endTurnOf = (state) => applyOption(state, legalOptions(state, { moves: false }).find((o) => o.id === 'end-turn')).state;
const strikeRoll = (state, name, target) => ({ mode: 'normal', ...only(applyOption(state, attack(state, name, target)).events, 'attack')[0] });

test('Eldritch Blast: one more beam at levels 5, 11 and 17, each with its own roll and target', () => {
  for (const [level, beams] of [[1, 1], [5, 2], [11, 3], [17, 4]]) {
    const state = scene([`${mage(level, 'eldritch-blast')} E5`], ['ogre J5', 'ogre J8'], 'mage');
    const { events } = cast(state, 'eldritch-blast');
    assert.equal(only(events, 'attack').length, beams);
    for (const { parts } of only(events, 'damage')) assert.match(parts[0].formula, /^[12]d10$/);
    if (beams > 1) {
      const split = cast(state, 'eldritch-blast', { targets: ['ogre-1', 'ogre-2', 'ogre-2', 'ogre-2'].slice(0, beams) });
      assert.deepEqual([...new Set(only(split.events, 'attack').map((x) => x.target))], ['ogre-1', 'ogre-2']);
    }
  }
});
test('Scorching Ray: three rays of 2d6 Fire, one more a slot level, at one target or several', () => {
  const state = scene([`${mage(20, 'scorching-ray')} E5`], ['ogre J5', 'ogre J8'], 'mage');
  for (const [slot, rays] of [[2, 3], [3, 4], [5, 6]]) {
    const { events } = cast(state, 'scorching-ray', { slot_level: slot });
    assert.equal(only(events, 'attack').length, rays);
    for (const { parts } of only(events, 'damage')) assert.match(`${parts[0].formula} ${parts[0].type}`, /^[24]d6 fire$/);
  }
  const { events } = cast(state, 'scorching-ray', { targets: ['ogre-1', 'ogre-2', 'ogre-2'] });
  assert.deepEqual(only(events, 'attack').map((x) => x.target).sort(), ['ogre-1', 'ogre-2', 'ogre-2']);
});
test('Magic Missile: three darts of 1d4 + 1 Force that always hit, and one more a slot level', () => {
  const state = scene([`${mage(20, 'magic-missile')} E5`], ['ogre J5', 'ogre J8'], 'mage');
  for (const [slot, darts] of [[1, 3], [2, 4], [4, 6]]) {
    const { events } = cast(state, 'magic-missile', { slot_level: slot, targets: ['ogre-1'] });
    assert.equal(only(events, 'hp').filter((x) => x.who === 'ogre-1').length, darts);
    assert.equal(only(events, 'attack').length + only(events, 'save').length, 0);
    const amounts = only(events, 'hp').map(({ parts }) => parts[0].taken);
    assert.ok(amounts.every((x) => x >= 2 && x <= 5));
  }
  const split = cast(state, 'magic-missile', { targets: ['ogre-1', 'ogre-2', 'ogre-2'] });
  assert.deepEqual(only(split.events, 'hp').map((x) => x.who).sort(), ['ogre-1', 'ogre-2', 'ogre-2']);
});
test('Ice Knife: 1d10 Piercing on a hit, and hit or miss 2d6 Cold within 5 feet, 1d6 more a slot level', () => {
  const state = scene([`${mage(20, 'ice-knife')} E5`], ['ogre J5', 'bandit L5', 'bandit N5'], 'mage');
  for (const [face, first] of [[15, ['1d10 piercing']], [1, []]]) {
    const { events } = cast(state, 'ice-knife', { targets: ['ogre'], slot_level: 3 }, [20, face]);
    const parts = only(events, 'damage').flatMap((x) => x.parts).map(({ formula, type }) => `${formula} ${type}`);
    assert.deepEqual(parts, [...first, '4d6 cold']);
    assert.deepEqual(only(events, 'save').map((x) => [x.who, x.ability]).sort(), [['bandit-1', 'dex'], ['ogre', 'dex']]);
  }
});
test("Shocking Grasp: no Opportunity Attacks until the start of the target's next turn", () => {
  const leaves = (from) => {
    const { state } = applyOption(from, { action: { type: 'move', id: 'mage', path: [{ x: 3, y: 4 }] } });
    return state.asking.length;
  };
  const state = facing('shocking-grasp');
  assert.equal(leaves(state), 1);
  const hit = cast(state, 'shocking-grasp', {}, [20, 19]).state;
  assert.equal(leaves(hit), 0);
  assert.equal(leaves(later(endTurnOf(endTurnOf(hit)), 'mage')), 1);
});
test("Ray of Frost: the slowness ends at the start of the caster's next turn", () => {
  const hit = cast(facing('ray-of-frost', 'E5', 'ogre H5'), 'ray-of-frost', {}, [20, 19]).state;
  assert.equal(speed(endTurnOf(hit), 'ogre'), 30);
  assert.equal(speed(endTurnOf(endTurnOf(hit)), 'ogre'), 40);
});
const unseen = (copy, get) => get('ogre').conditions.push('invisible');
test('Starry Wisp and Faerie Fire: Invisible does the target no good', () => {
  for (const [id, change, dice] of [['starry-wisp', {}, [[20, 19], [20, 19]]], ['faerie-fire', { area: { point: { x: 9, y: 3 } } }, [[20, 1]]]]) {
    const state = scene([`${mage(20, id)} E5`, 'guard I5'], ['ogre J5'], 'mage', unseen);
    const option = { action: { type: 'cast', id: 'mage', spell: id, targets: id === 'starry-wisp' ? ['ogre'] : [], ...(id === 'starry-wisp' ? {} : { slot_level: 1 }), ...change } };
    assert.equal(strikeRoll(later(state, 'guard'), 'Spear', 'ogre').mode, 'disadvantage');
    const lit = applyOption(withDice(state, ...dice), option).state;
    assert.equal(strikeRoll(later(lit, 'guard'), 'Spear', 'ogre').mode, id === 'starry-wisp' ? 'normal' : 'advantage');
  }
});
test('Faerie Fire: attack rolls against whoever failed have Advantage, while it lasts', () => {
  const state = scene([`${mage(20, 'faerie-fire')} E5`, 'guard I5'], ['ogre J5'], 'mage');
  const at = { area: { point: { x: 9, y: 3 } } };
  const lit = cast(state, 'faerie-fire', at, [20, 1]);
  assert.equal(strikeRoll(later(lit.state, 'guard'), 'Spear', 'ogre').mode, 'advantage');
  assert.equal(only(lit.events, 'concentration').length, 1);
  assert.equal(strikeRoll(later(cast(state, 'faerie-fire', at, [20, 20]).state, 'guard'), 'Spear', 'ogre').mode, 'normal');
});
test('Guiding Bolt: the next attack roll against its target has Advantage, and only that one', () => {
  const state = scene([`${mage(20, 'guiding-bolt')} E5`, 'guard I5'], ['ogre J5'], 'mage');
  const lit = later(cast(state, 'guiding-bolt', {}, [20, 19]).state, 'guard');
  const first = applyOption(lit, attack(lit, 'Spear', 'ogre'));
  assert.equal(only(first.events, 'attack')[0].mode, 'advantage');
  assert.equal(strikeRoll(later(first.state, 'guard'), 'Spear', 'ogre').mode, 'normal');
});
test("Color Spray and Ray of Sickness: the condition ends at the end of the caster's next turn", () => {
  for (const [id, condition, at, face] of [['color-spray', 'blinded', 'ogre F5', 1], ['ray-of-sickness', 'poisoned', 'ogre H5', 19]]) {
    const hit = cast(facing(id, 'E5', at), id, {}, [20, face]).state;
    assert.deepEqual(conditions(hit, 'ogre'), [condition]);
    const next = endTurnOf(endTurnOf(hit));
    assert.deepEqual(conditions(next, 'ogre'), [condition], "on the caster's next turn");
    assert.deepEqual(conditions(endTurnOf(next), 'ogre'), []);
  }
});
test('Sunburst: Blinded until a save at the end of a turn succeeds', () => {
  const hit = cast(facing('sunburst', 'E5', 'ogre S5'), 'sunburst', {}, [20, 1]).state;
  const turn = endTurnOf(hit);
  assert.deepEqual(conditions(endTurnOf(withDice(turn, [20, 1])), 'ogre'), ['blinded']);
  assert.deepEqual(conditions(endTurnOf(withDice(turn, [20, 20])), 'ogre'), []);
});
test('Hold Monster: anyone is Paralyzed until a save at the end of a turn succeeds', () => {
  const hit = cast(facing('hold-monster', 'E5', 'ogre J5'), 'hold-monster', {}, [20, 1]);
  assert.deepEqual(conditions(hit.state, 'ogre'), ['paralyzed', 'incapacitated']);
  assert.equal(only(hit.events, 'concentration').length, 1);
  const turn = endTurnOf(hit.state);
  assert.deepEqual(conditions(endTurnOf(withDice(turn, [20, 1])), 'ogre'), ['paralyzed', 'incapacitated']);
  assert.deepEqual(conditions(endTurnOf(withDice(turn, [20, 20])), 'ogre'), []);
  assert.deepEqual(conditions(cast(facing('hold-monster', 'E5', 'ogre J5'), 'hold-monster', {}, [20, 20]).state, 'ogre'), []);
});
test('Grease: Prone on a failed Dexterity save, when it appears, on entering and at the end of a turn', () => {
  const state = facing('grease', 'E5', 'bandit J5');
  const at = { area: { point: { x: 8, y: 4 } } };
  const slipped = cast(state, 'grease', at, [20, 1]);
  assert.deepEqual(conditions(slipped.state, 'bandit'), ['prone']);
  assert.equal(only(slipped.events, 'concentration').length, 0);
  const dry = cast(state, 'grease', at, [20, 20]).state;
  assert.deepEqual(conditions(dry, 'bandit'), []);
  assert.deepEqual(conditions(endTurnOf(withDice(endTurnOf(dry), [20, 1])), 'bandit'), ['prone']);
  const outside = endTurnOf(cast(facing('grease', 'E5', 'bandit L5'), 'grease', at).state);
  const walk = (dice) => applyOption(withDice(outside, dice), { action: { type: 'move', id: 'bandit', path: [{ x: 10, y: 4 }, { x: 9, y: 4 }] } });
  assert.deepEqual(conditions(walk([20, 1]).state, 'bandit'), ['prone']);
  const [moved] = only(walk([20, 20]).events, 'move');
  assert.equal(moved.feet, 15, 'Difficult Terrain');
});
test('Black Tentacles: 3d6 and Restrained, once a turn, and an action to break free', () => {
  const state = facing('black-tentacles', 'E5', 'bandit-captain J5');
  const at = { area: { point: { x: 8, y: 3 } } };
  const held = cast(state, 'black-tentacles', at, [20, 1]);
  assert.deepEqual(rolled(held.events), ['3d6 bludgeoning']);
  assert.deepEqual(only(held.events, 'save').map((x) => x.ability), ['str']);
  assert.deepEqual(conditions(held.state, 'bandit-captain'), ['restrained']);
  const turn = endTurnOf(held.state);
  const free = legalOptions(turn, { moves: false }).find((o) => o.action.type === 'escape');
  assert.deepEqual(conditions(applyOption(withDice(turn, [20, 20]), free).state, 'bandit-captain'), []);
  assert.deepEqual(rolled(applyOption(withDice(turn, [20, 1]), { action: { type: 'next_turn' } }).events), ['3d6 bludgeoning']);
  assert.equal(taken(cast(state, 'black-tentacles', at, [20, 20]).events, 'bandit-captain'), 0);
});
test('Insect Plague: 4d10 when it appears, on entering and at the end of a turn, on Difficult Terrain', () => {
  const at = { area: { point: { x: 12, y: 5 } } };
  const state = facing('insect-plague', 'A5', 'bandit-captain M5');
  assert.deepEqual(rolled(cast(state, 'insect-plague', at, [20, 1]).events), ['4d10 piercing']);
  assert.deepEqual(rolled(cast(state, 'insect-plague', { ...at, slot_level: 7 }, [20, 1]).events), ['6d10 piercing']);
  const turn = endTurnOf(cast(state, 'insect-plague', at, [20, 20]).state);
  assert.deepEqual(only(applyOption(withDice(turn, [20, 1]), { action: { type: 'next_turn' } }).events, 'save').map((x) => x.ability), ['con']);
});
test('Spike Growth: 2d4 Piercing for every 5 feet moved in it, on Difficult Terrain', () => {
  const state = facing('spike-growth', 'A5', 'ogre M5');
  const grown = endTurnOf(cast(state, 'spike-growth', { area: { point: { x: 12, y: 5 } } }).state);
  const { events } = applyOption(grown, { action: { type: 'move', id: 'ogre', path: [{ x: 11, y: 4 }, { x: 10, y: 4 }] } });
  assert.deepEqual(only(events, 'damage').flatMap((x) => x.parts.map((p) => `${p.formula} ${p.type}`)), ['4d4 piercing']);
  assert.equal(only(events, 'move').reduce((sum, { feet }) => sum + feet, 0), 20);
});
test('Web: Restrained on entering or at the start of a turn, until it breaks free', () => {
  const at = { area: { point: { x: 8, y: 3 } } };
  const webbed = cast(facing('web', 'E5', 'bandit-captain J5'), 'web', at).state;
  const stuck = endTurnOf(withDice(webbed, [20, 1]));
  assert.deepEqual(conditions(stuck, 'bandit-captain'), ['restrained']);
  const free = legalOptions(stuck, { moves: false }).find((o) => o.action.type === 'escape');
  assert.deepEqual(conditions(applyOption(withDice(stuck, [20, 20]), free).state, 'bandit-captain'), []);
  assert.deepEqual(conditions(endTurnOf(withDice(webbed, [20, 20])), 'bandit-captain'), []);
});
test('Fog Cloud: 20 feet more a slot level', () => {
  const state = facing('fog-cloud', 'A5', 'ogre M5');
  for (const [slot, size] of [[1, 20], [2, 40], [3, 60]]) {
    const { state: foggy } = cast(state, 'fog-cloud', { slot_level: slot, area: { point: { x: 12, y: 5 } } });
    assert.equal(foggy.encounter.zones[0].area.size, size);
  }
});
test('Magic Weapon: +2 from a level 3 slot and +3 from a level 6 slot', () => {
  const state = scene([`${mage(20, 'magic-weapon')} E5`, `${hero('fighter', 1)} E6`], ['ogre F6'], 'mage');
  const name = viewOf(state, 'fighter-1').attacks.find((x) => x.kind === 'melee' && x.name !== 'Unarmed Strike').name;
  const plain = strikeRoll(later(state, 'fighter-1'), name, 'ogre');
  const sum = (roll) => roll.mods.reduce((total, { value }) => total + value, 0);
  for (const [slot, bonus] of [[2, 1], [3, 2], [5, 2], [6, 3]]) {
    const option = { action: { type: 'cast', id: 'mage', spell: 'magic-weapon', targets: ['fighter-1'], weapon: name, slot_level: slot } };
    assert.equal(sum(strikeRoll(later(applyOption(state, option).state, 'fighter-1'), name, 'ogre')) - sum(plain), bonus);
  }
});
test('Aid: 5 more Hit Points for each slot level above 2', () => {
  const state = scene([`${mage(20, 'aid')} E5`, 'fighter E6'], ['ogre F5'], 'mage');
  const before = viewOf(state, 'fighter');
  for (const [slot, more] of [[2, 5], [3, 10], [5, 20]]) {
    const after = viewOf(cast(state, 'aid', { targets: ['fighter'], slot_level: slot }).state, 'fighter');
    assert.deepEqual([after.hp - before.hp, after.max_hp - before.max_hp], [more, more]);
  }
});
test('Divine Smite: right after a melee hit, 2d8 Radiant, 1d8 more a slot level and against Fiends and Undead', () => {
  for (const [enemy, slot, dice] of [['ogre', 1, '2d8'], ['ogre', 2, '3d8'], ['ogre-zombie', 1, '2d8 + 1d8']]) {
    const state = scene([`${hero('paladin', 5)} E5`], [`${enemy} F5`], 'paladin-5');
    const melee = viewOf(state, 'paladin-5').attacks.find((x) => x.kind === 'melee' && x.name !== 'Unarmed Strike').name;
    assert.equal(legalOptions(state, { moves: false }).some((o) => o.action.spell === 'divine-smite'), false);
    const hit = applyOption(withDice(state, [20, 19]), attack(state, melee, enemy)).state;
    const { events } = cast(hit, 'divine-smite', { slot_level: slot });
    const parts = only(events, 'damage').flatMap((x) => x.parts);
    assert.equal(parts.map(({ formula }) => formula).join(' + '), dice);
    assert.ok(parts.every(({ type }) => type === 'radiant'));
  }
});
test('Spiritual Weapon, Moonbeam and Ensnaring Strike do more from a higher slot', () => {
  const weapon = cast(facing('spiritual-weapon', 'E5', 'ogre H5'), 'spiritual-weapon', { slot_level: 4 }, [20, 19]);
  assert.deepEqual(only(weapon.events, 'damage')[0].parts.map((x) => x.formula).join(' + '), '3d8');
  const beam = cast(facing('moonbeam', 'E5', 'ogre J5'), 'moonbeam', { slot_level: 4 }, [20, 1]);
  assert.deepEqual(rolled(beam.events), ['4d10 radiant']);
  const vines = scene([`${mage(20, 'ensnaring-strike')} E5`], ['ogre F5'], 'mage');
  const hit = applyOption(withDice(vines, [20, 19]), attack(vines, 'Dagger', 'ogre')).state;
  const held = cast(hit, 'ensnaring-strike', { slot_level: 3 }, [20, 1], [20, 1]).state;
  assert.deepEqual(rolled(applyOption(held, { action: { type: 'next_turn' } }).events), ['3d6 piercing']);
});
test('Protection from Evil and Good: Advantage on a new save against a condition from such a creature', () => {
  const mode = (source, isProtected) => {
    let state = onTurnOf(fight(['karzith C3'], ['zombie J3', 'bandit J4']), 'karzith');
    if (isProtected) state = applyOption(state, legalOptions(state).find(({ id }) => id === 'feature:feat:magic-initiate@background:acolyte:spell:karzith')).state;
    const scared = changed(state, (copy) => {
      copy.characters.karzith.state.conditions.push('frightened');
      copy.encounter.effects.push({
        id: 'effect-99', target: 'karzith', condition: 'frightened', source, label: 'Dread', concentration: false, ends: null,
        escape_dc: null, escape_skill: null, ends_on: [], repeat_save: { ability: 'wis', dc: 15 },
      });
    });
    return only(endTurn(scared).events, 'save')[0].mode;
  };
  assert.deepEqual([mode('zombie', true), mode('zombie', false), mode('bandit', true)], ['advantage', undefined, undefined]);
});
