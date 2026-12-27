// P35: the witch's charms (witch_build_kit_rules.md V4, part 7), each against its own words. A charm
// costs a charge and her Reaction, or a use of a Seer's Marked Fate against a creature she has marked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, context, legalOptions, viewOf } from '../../src/rules/fight.js';
import { content, fight, onTurnOf } from './arena.js';
import { hero } from './heroes.js';
import { at, FAIL, has, ids, later, lost, MAKE, only, scene, take, until } from './spell-scenes.js';

const { catalog } = content;
const keeper = (charm, level = 17) => hero('witch', level, { wanted: [charm, 'evil-eye'], name: `keeper-${charm}-${level}` });
const feet = (a, b) => 5 * Math.max(Math.abs(a.position.x - b.position.x), Math.abs(a.position.y - b.position.y));
/** What is left of her charges, her Reaction and her Marked Fate. */
const paid = (state, who) => {
  const { build, state: now } = state.characters[who];
  const left = (name) => {
    const { max, spent } = engine.computePlaySheet(build, now, catalog).play.uses.find(({ key }) => key === `witch:${name}`);
    return max - spent;
  };
  return { charges: left('charm-charges'), fate: left('marked-fate'), reaction: at(state, who).used.reaction };
};
const FULL = 6;
// Marked Fate has as many uses as her Proficiency Bonus.
const FATE = 6;
/** Says yes to one charm, one way, once; and no to everything else. */
const using = (name, id = 'use:reaction') => {
  let done = false;
  return (option, { encounter: { pending } }) => {
    if (done || !pending?.about?.feature?.startsWith(name) || option.id !== id) return false;
    done = true;
    return true;
  };
};
/** Whether a charm is asked about at all. */
const asks = (state, id, name, options = {}) => {
  let asked = false;
  take(state, id, { ...options, yes: (_, { encounter: { pending } }) => { asked ||= !!pending?.about?.feature?.startsWith(name); return false; } });
  return asked;
};
/** The witch at C3 and her familiar far away, everyone sturdy, on `turn`'s turn. */
const set = (charm, foes, turn, change = () => {}, friends = []) => {
  const who = keeper(charm);
  return [who, scene([`${who} C3`, ...friends], foes, turn ?? who, (copy, get) => {
    get('crann').position = { x: 0, y: 11 };
    for (const c of copy.encounter.combatants) if (c.character === null && c.id !== 'crann') c.hp = 300;
    change(copy, get);
  })];
};
/** Marks someone with Marked Fate and uses up her Reaction, on that creature's turn. */
const marked = (state, who, target) => later(take(later(state, who), `feature:witch:marked-fate:${target}`).state, target, (_, get) => { get(who).used.reaction = true; });
const cursing = (state, who, target, curse = 'evil-eye') => take(later(state, who), `feature:witch:${curse}:${target}`, { dice: [FAIL] }).state;
const mace = (who) => `attack:Mace:${who}`;
const HIT = [20, 19];
const MISS = [20, 2];
const rolled = (events, formula) => only(events, 'damage').some(({ parts }) => parts.some((p) => p.formula === formula));

// --- tier 1 -------------------------------------------------------------------------------------

test('Blackthorn: a melee hit on her costs 2d8 Piercing damage and a Charisma save, or one of her ongoing curses', () => {
  const [who, start] = set('blackthorn', ['tough D3'], 'tough');
  const hit = take(start, mace(who), { dice: [HIT, [6, 3], [8, 5], [8, 4], FAIL], yes: using('Blackthorn', 'use:reaction:evil-eye') });
  assert.equal(lost(hit.events, 'tough'), 9);
  const [save] = only(hit.events, 'save');
  assert.deepEqual([save.who, save.ability, save.dc], ['tough', 'cha', viewOf(start, who).spellcasting[0].save_dc]);
  assert.ok(has(hit.state, 'tough', 'evil-eye'));
  assert.deepEqual(paid(hit.state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  // The curse takes no Curse Point, and lasts as long as any other.
  const { ends, repeat_save: repeat } = hit.state.encounter.effects.find(({ condition }) => condition === 'evil-eye');
  assert.deepEqual([ends.count, repeat.ability], [10, 'cha']);
  const made = take(start, mace(who), { dice: [HIT, [6, 3], [8, 5], [8, 4], MAKE], yes: using('Blackthorn', 'use:reaction:evil-eye') });
  assert.equal(lost(made.events, 'tough'), 9);
  assert.ok(!has(made.state, 'tough', 'evil-eye'));
});

test('Blackthorn answers a hit on her familiar too, but no miss, no ranged attack and no hit on an ally', () => {
  const beside = (copy, get) => { get('crann').position = { x: 5, y: 2 }; };
  const [who, start] = set('blackthorn', ['tough E3'], 'tough', beside, ['fighter E4']);
  assert.ok(asks(start, mace('crann'), 'Blackthorn', { dice: [HIT] }));
  assert.ok(!asks(start, mace('fighter'), 'Blackthorn', { dice: [HIT, HIT] }));
  const [, close] = set('blackthorn', ['tough D3'], 'tough');
  assert.ok(!asks(close, mace(who), 'Blackthorn', { dice: [MISS] }));
  const [, far] = set('blackthorn', ['tough J3'], 'tough');
  assert.ok(!asks(far, `attack:Heavy Crossbow:${who}`, 'Blackthorn', { dice: [HIT] }));
});

test('Evil-Eye Bead: Disadvantage on the attack roll, and 1d6 Psychic damage to the attacker if it misses', () => {
  const [who, start] = set('evil-eye-bead', ['tough D3'], 'tough');
  const missed = take(start, mace(who), { dice: [HIT, MISS, [6, 4]], yes: using('Evil-Eye Bead', 'use') });
  const [attack] = only(missed.events, 'attack');
  assert.deepEqual([attack.mode, attack.hit], ['disadvantage', false]);
  assert.equal(lost(missed.events, 'tough'), 4);
  assert.ok(rolled(missed.events, '1d6'));
  assert.deepEqual(paid(missed.state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  const hit = take(start, mace(who), { dice: [HIT, HIT], yes: using('Evil-Eye Bead', 'use') });
  assert.equal(only(hit.events, 'attack')[0].hit, true);
  assert.equal(lost(hit.events, 'tough'), 0);
  // Any attack will do, and her familiar counts as well.
  const [, far] = set('evil-eye-bead', ['tough J3'], 'tough', (copy, get) => { get('crann').position = { x: 5, y: 2 }; }, ['fighter C5']);
  assert.ok(asks(far, `attack:Heavy Crossbow:${who}`, 'Evil-Eye Bead'));
  assert.ok(asks(far, 'attack:Heavy Crossbow:crann', 'Evil-Eye Bead'));
  assert.ok(!asks(far, 'attack:Heavy Crossbow:fighter', 'Evil-Eye Bead'));
});

// --- tier 2 -------------------------------------------------------------------------------------

test("Witch Bottle: Advantage on a save against an enemy's spell, and 2d8 Psychic damage to its source if she succeeds", () => {
  const [who, start] = set('witch-bottle', ['mage H3'], 'mage');
  const spell = legalOptions(start).find(({ action }) => action.type === 'cast' && action.spell === 'cone-of-cold');
  assert.ok(spell, ids(start).join(' '));
  const won = take(start, spell, { dice: [[20, 2], [20, 19]], yes: using('Witch Bottle', 'use') });
  const [save] = only(won.events, 'save').filter((s) => s.who === who);
  assert.deepEqual([save.mode, save.success], ['advantage', true]);
  assert.equal(lost(won.events, 'mage') > 0, true);
  assert.ok(rolled(won.events, '2d8'));
  assert.deepEqual(paid(won.state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  const failed = take(start, spell, { dice: [[20, 1], [20, 2]], yes: using('Witch Bottle', 'use') });
  assert.equal(lost(failed.events, 'mage'), 0);
});

test('Iron Nail: a Fey, Fiend or Undead moving into her reach takes 3d8 Piercing damage and has Speed 0', () => {
  const walk = (foe) => {
    const [who, start] = set('iron-nail', [`${foe} G3`], foe);
    return [who, applyOption(start, { action: { type: 'move', id: foe, path: [{ x: 5, y: 2 }, { x: 4, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 3 }] } }).state];
  };
  const [who, asked] = walk('zombie');
  assert.ok(ids(asked).includes('iron-nail:reaction'));
  const { state, events } = take(asked, 'iron-nail:reaction', { dice: [[8, 3], [8, 4], [8, 5]] });
  assert.equal(lost(events, 'zombie'), 12);
  assert.deepEqual(at(state, 'zombie').position, { x: 3, y: 2 }, 'it stops where it came in');
  assert.deepEqual(paid(state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  assert.ok(has(state, 'zombie', 'knotted'));
  assert.ok(!has(until(take(state, 'end-turn').state, 'zombie').state, 'zombie', 'knotted'));
  assert.ok(!ids(walk('tough')[1]).includes('iron-nail:reaction'), 'a Humanoid');
});

const weak = (who, hp) => (copy) => { copy.characters[who].state.hp.current = hp; };

test('Corn Dolly: damage at or below half her Hit Points leaves 1 Hit Point, until the start of her next turn', () => {
  const who = keeper('corn-dolly');
  const [, start] = set('corn-dolly', ['tough D3'], 'tough', weak(who, 2));
  const { state, events } = take(start, mace(who), { dice: [HIT, [6, 6]], yes: using('Corn Dolly') });
  assert.equal(viewOf(state, who).hp, 1);
  assert.ok(lost(events, who) > 0);
  assert.deepEqual(paid(state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  // The rest of the round as well, by the setting's default.
  const again = take(later(state, 'tough'), mace(who), { dice: [HIT, [6, 6]] });
  assert.equal(viewOf(again.state, who).hp, 1);
  const hers = until(again.state, who).state;
  const down = take(later(hers, 'tough'), mace(who), { dice: [HIT, [6, 6]] });
  assert.equal(viewOf(down.state, who).hp, 0);
});

test("Corn Dolly: an ally within 60 feet, and not while it has more than half its Hit Points", () => {
  const [, start] = set('corn-dolly', ['tough F3'], 'tough', weak('fighter', 1), ['fighter E3']);
  const { state } = take(start, mace('fighter'), { dice: [HIT, HIT, [6, 6]], yes: using('Corn Dolly') });
  assert.equal(viewOf(state, 'fighter').hp, 1);
  const [who, well] = set('corn-dolly', ['tough D3'], 'tough');
  assert.ok(!asks(well, mace(who), 'Corn Dolly', { dice: [HIT] }));
});

const withSettings = (charm, changes, change) => {
  const who = keeper(charm);
  const start = fight([`${who} C3`], ['tough D3'], { changes });
  return [who, onTurnOf(start, 'tough', (copy, get) => {
    get('crann').position = { x: 0, y: 11 };
    get('tough').hp = 300;
    copy.characters[who].state.heroic_inspiration = false;
    change(copy);
  })];
};

test("the setting cornDolly.lasts: 'that_damage' makes it a single blow", () => {
  const [who, start] = withSettings('corn-dolly', { 'cornDolly.lasts': 'that_damage' }, weak(keeper('corn-dolly'), 2));
  const { state } = take(start, mace(who), { dice: [HIT, [6, 6]], yes: using('Corn Dolly') });
  assert.equal(viewOf(state, who).hp, 1);
  assert.equal(viewOf(take(later(state, 'tough'), mace(who), { dice: [HIT, [6, 6]] }).state, who).hp, 0);
});

test("the setting charms.hurt: whether 'at or below half' is before the damage or after it", () => {
  const who = keeper('corn-dolly');
  const max = viewOf(set('corn-dolly', ['tough D3'], 'tough')[1], who).max_hp;
  const over = weak(who, Math.floor(max / 2) + 1);
  const before = withSettings('corn-dolly', {}, over)[1];
  const after = withSettings('corn-dolly', { 'charms.hurt': 'after_damage' }, over)[1];
  assert.deepEqual([before, after].map((state) => asks(state, mace(who), 'Corn Dolly', { dice: [HIT, [6, 6]] })), [false, true]);
});

// --- tier 3 -------------------------------------------------------------------------------------

test('Poppet: whoever is under her curse and hits her or an ally takes 4d8 Psychic damage and is Paralyzed on a failed Wisdom save', () => {
  const [who, start] = set('poppet', ['tough E3'], null, undefined, ['fighter E4']);
  assert.ok(!asks(later(start, 'tough'), mace('fighter'), 'Poppet', { dice: [HIT, HIT] }), 'without a curse');
  // Nobody with a Wisdom of 1 makes this save.
  const state = later(cursing(start, who, 'tough'), 'tough', (_, get) => { get('tough').saves = { wis: -20 }; });
  // The save comes after the damage, so these look for dice that make it, and dice that fail it.
  const poppets = [1, 2, 3, 4, 5, 6, 7, 8].map((face) => take(state, mace('fighter'), { dice: [HIT, HIT, [6, 2], [8, face]], yes: using('Poppet') }));
  const saves = (success) => poppets.find(({ events: all }) => only(all, 'save').at(-1).success === success);
  assert.ok(!has(saves(true).state, 'tough', 'paralyzed'));
  const { state: after, events } = saves(false);
  assert.equal(only(events, 'attack')[0].hit, true);
  assert.ok(rolled(events, '4d8'));
  assert.ok(lost(events, 'tough') >= 4);
  assert.equal(only(events, 'save').at(-1).ability, 'wis');
  assert.ok(has(after, 'tough', 'paralyzed'));
  assert.deepEqual(paid(after, who), { charges: FULL - 1, fate: FATE, reaction: true });
  // "Until the end of its next turn": not the turn it is on.
  const next = take(after, 'end-turn').state;
  assert.ok(has(next, 'tough', 'paralyzed'));
  const its = until(next, 'tough').state;
  assert.ok(has(its, 'tough', 'paralyzed'));
  assert.ok(!has(take(its, 'end-turn').state, 'tough', 'paralyzed'));
});

test('Hand of Glory: every enemy within 20 feet of her falls asleep on a failed Wisdom save, for 2 rounds', () => {
  const [who, start] = set('hand-of-glory', ['tough F3', 'bandit E5', 'bandit J3', 'zombie D4'], 'tough');
  const [, second] = Object.keys({}).concat(['bandit-1', 'bandit-2']);
  const { state, events } = take(start, `attack:Heavy Crossbow:${who}`, { dice: [MISS, MISS, FAIL, FAIL, FAIL], yes: using('Hand of Glory') });
  assert.deepEqual(only(events, 'save').map(({ ability }) => ability).filter((a) => a !== 'wis'), []);
  assert.ok(has(state, 'tough', 'unconscious') && has(state, 'bandit-1', 'unconscious'));
  assert.ok(!has(state, second, 'unconscious'), '35 feet from her');
  // A Zombie is immune to Exhaustion: it doesn't sleep.
  assert.ok(!has(state, 'zombie', 'unconscious'));
  assert.ok(!has(state, who, 'unconscious'));
  assert.deepEqual(paid(state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  const effect = state.encounter.effects.find(({ target, condition }) => target === 'tough' && condition === 'unconscious');
  assert.deepEqual([effect.ends.count, effect.ends_on, effect.wakes], [2, ['damage'], true]);
  // Damage wakes it, and so does an action.
  assert.ok(ids(later(state, 'bandit-2', (_, get) => { get('bandit-2').position = { x: 6, y: 2 }; })).some((id) => /wake/.test(id)));
  assert.ok(!has(take(later(state, who), legalOptions(later(state, who)).find(({ kind, target }) => kind === 'attack' && target === 'tough'), { dice: [HIT, HIT] }).state, 'tough', 'unconscious'));
});

test('Hand of Glory answers a spell too, but nothing 35 feet away', () => {
  const [, near] = set('hand-of-glory', ['mage E3'], 'mage');
  const spell = (state) => legalOptions(state).find(({ id, action }) => action.type === 'cast' && /mage-armor|misty-step|invisib|fly/.test(id));
  assert.ok(asks(near, spell(near), 'Hand of Glory'));
  const [who, far] = set('hand-of-glory', ['tough J3', 'bandit D3'], 'tough');
  assert.ok(!asks(far, `attack:Heavy Crossbow:${who}`, 'Hand of Glory'));
});

test("Witch's Ladder: an enemy's success against her curse, spell or brew fails, or is rolled again", () => {
  const [who, start] = set('witchs-ladder', ['tough H3'], null);
  const curse = 'feature:witch:evil-eye:tough';
  const failed = take(start, curse, { dice: [MAKE], yes: using("Witch's Ladder", 'use:reaction:fail') });
  assert.equal(only(failed.events, 'save').at(-1).success, false);
  assert.ok(has(failed.state, 'tough', 'evil-eye'));
  assert.deepEqual(paid(failed.state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  const again = (second) => take(start, curse, { dice: [MAKE, second], yes: using("Witch's Ladder", 'use:reaction:reroll') }).state;
  assert.ok(has(again(FAIL), 'tough', 'evil-eye'));
  assert.ok(!has(again(MAKE), 'tough', 'evil-eye'));
  assert.ok(asks(start, 'spell:command:halt:tough', "Witch's Ladder", { dice: [MAKE] }));
});

test("Witch's Ladder can't undo Legendary Resistance, which can still answer it", () => {
  const boss = 'vampire';
  const [who, start] = set('witchs-ladder', [`${boss} H3`], null);
  const curse = `feature:witch:evil-eye:${boss}`;
  const resist = (option, state) => /Legendary Resistance/i.test(state.encounter.pending?.question?.text ?? JSON.stringify(state.encounter.pending ?? {})) && option.action.use === true;
  const seen = [];
  const after = take(start, curse, { dice: [FAIL], yes: (o, s) => { seen.push(s.encounter.pending?.about?.feature); return resist(o, s); } });
  assert.ok(!seen.includes("Witch's Ladder"));
  assert.ok(!has(after.state, boss, 'evil-eye'));
  const ladder = using("Witch's Ladder", 'use:reaction:fail');
  const both = take(start, curse, { dice: [MAKE], yes: (o, s) => ladder(o, s) || (s.encounter.pending?.about?.feature !== "Witch's Ladder" && resist(o, s)) });
  assert.ok(!has(both.state, boss, 'evil-eye'));
  assert.deepEqual(paid(both.state, who).charges, FULL - 1);
});

test('Puppet Thread: the attack misses, and the attacker takes 3d10 Psychic damage on a failed Wisdom save', () => {
  const [who, start] = set('puppet-thread', ['tough F3'], 'tough', undefined, ['fighter F4']);
  for (const [face, hurt] of [[FAIL, 12], [MAKE, 0]]) {
    const { state, events } = take(start, mace('fighter'), { dice: [HIT, face, [10, 3], [10, 4], [10, 5]], yes: using('Puppet Thread') });
    assert.equal(only(events, 'attack')[0].hit, false);
    assert.equal(lost(events, 'fighter'), 0);
    assert.equal(lost(events, 'tough'), hurt);
    assert.deepEqual(paid(state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  }
});

test('Rekindling: below a quarter of her Hit Points, she and her familiar regain them all', () => {
  const who = keeper('rekindling');
  const low = (copy, get) => {
    copy.characters[who].state.hp.current = 20;
    Object.assign(get('crann'), { position: { x: 5, y: 9 }, hp: 3 });
  };
  const [, start] = set('rekindling', ['tough D3'], 'tough', low);
  const { state } = take(start, mace(who), { dice: [HIT, [6, 1]], yes: using('Rekindling') });
  for (const id of [who, 'crann']) assert.equal(viewOf(state, id).hp, viewOf(state, id).max_hp, id);
  assert.deepEqual(paid(state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  // Damage to her familiar while it is below a quarter counts too; a quarter exactly doesn't.
  const [, pet] = set('rekindling', ['tough D3'], 'tough', (copy, get) => { Object.assign(get('crann'), { position: { x: 4, y: 2 }, hp: 8 }); });
  assert.ok(asks(pet, mace('crann'), 'Rekindling', { dice: [HIT, [6, 1]] }));
  const { max_hp: max } = viewOf(start, who);
  const [, well] = set('rekindling', ['tough D3'], 'tough', weak(who, Math.ceil(max / 4)));
  assert.ok(!asks(well, mace(who), 'Rekindling', { dice: [HIT, [6, 6]] }));
});

// --- tier 4 -------------------------------------------------------------------------------------

test('Wishbone: a failed save of hers or of an ally within 60 feet succeeds', () => {
  const [who, start] = set('wishbone', ['mage H3'], 'mage', undefined, ['fighter C5']);
  const spell = legalOptions(start).find(({ action }) => action.type === 'cast' && action.spell === 'cone-of-cold');
  const asked = [];
  const wish = using('Wishbone');
  const { state, events } = take(start, spell, { dice: [FAIL, FAIL], yes: (o, s) => { asked.push(s.encounter.pending?.about?.target); return wish(o, s); } });
  assert.ok(asked.length > 0);
  assert.ok(only(events, 'save').some(({ success, d20 }) => success && d20 === 1));
  assert.deepEqual(paid(state, who), { charges: FULL - 1, fate: FATE, reaction: true });
});

test("Broken Mirror: a spell aimed only at her or an ally affects its caster instead, with the caster's own DC", () => {
  const [who, start] = set('broken-mirror', ['cultist-fanatic H3'], 'cultist-fanatic', undefined, ['fighter C5']);
  const casts = legalOptions(start).filter(({ action }) => action.type === 'cast');
  const holds = (target) => casts.find((option) => option.action.spell === 'hold-person' && option.target === target);
  for (const target of [who, 'fighter']) {
    const { state, events } = take(start, holds(target), { dice: [FAIL], yes: using('Broken Mirror') });
    assert.ok(!has(state, target, 'paralyzed'));
    // (The caster is freed at once: Paralyzed, it can't keep up its own Concentration.)
    const [save] = only(events, 'save');
    assert.deepEqual([save.who, save.success, save.dc], ['cultist-fanatic', false, catalog.monsters['cultist-fanatic'].actions.find(({ casts: c }) => c).casts.save_dc]);
    assert.deepEqual(paid(state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  }
});

test('Broken Mirror: a spell attack comes back with its own attack bonus, and an area does not', () => {
  const [who, start] = set('broken-mirror', ['mage H3', 'mage H9'], 'mage-1');
  const area = legalOptions(start).find(({ action }) => action.type === 'cast' && action.spell === 'cone-of-cold');
  assert.ok(!asks(start, area, 'Broken Mirror'));
  const rival = hero('witch', 5, { name: 'rival' });
  const duel = scene([`${keeper('broken-mirror')} C3`], [`${rival} H3`], rival);
  const bolt = legalOptions(duel).find(({ action, target }) => action.type === 'cast' && target === who && catalog.spells[action.spell].mechanics.attack);
  if (!bolt) return assert.fail(ids(duel).filter((id) => id.startsWith('spell')).join(' '));
  const { events } = take(duel, bolt, { dice: [HIT], yes: using('Broken Mirror') });
  const [attack] = only(events, 'attack');
  assert.equal(attack.target ?? attack.at, rival);
  assert.ok(lost(events, rival) > 0);
  assert.equal(lost(events, who), 0);
});

test('Coffin Nail: a Legendary Action has no effect, and on a failed Charisma save there are no more and no Reactions', () => {
  const [who, start] = set('coffin-nail', ['vampire D3', 'tough H9'], 'tough');
  const ending = (state, options) => take(state, 'end-turn', options);
  const strike = (o) => o.line === 'Deathless Strike' && o.to === 'D3';
  // Her answer to the vampire's Deathless Strike, after the tough's turn.
  const nailed = (die, nail = true) => {
    const charm = using('Coffin Nail');
    let first = true;
    const isFirst = (o) => { const yes = first && strike(o); if (yes) first = false; return yes; };
    return ending(start, { dice: [die, HIT, HIT], yes: (o, s) => isFirst(o) || (nail && charm(o, s)) || (!nail && o.moment?.kind === 'legendary_goes_on' && o.target === who) });
  };
  const took = nailed(HIT, false);
  assert.ok(lost(took.events, who) > 0, 'without the charm it hurts her');
  const failed = nailed(FAIL);
  assert.equal(lost(failed.events, who), 0);
  assert.equal(only(failed.events, 'attack').length, 0);
  const [save] = only(failed.events, 'save');
  assert.deepEqual([save.who, save.ability, save.dc, save.success], ['vampire', 'cha', viewOf(start, who).spellcasting[0].save_dc, false]);
  assert.deepEqual(paid(failed.state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  assert.equal(only(failed.events, 'reaction').filter(({ moment, used }) => moment === 'turn_over' && used).length, 1);
  // "Until the end of its next turn" it takes no Legendary Actions, and no Reactions.
  const asked = (state, id = 'tough') => {
    let seen = false;
    ending(later(state, id), { yes: (o) => { seen ||= o.moment?.kind === 'turn_over'; return false; } });
    return seen;
  };
  assert.ok(!asked(failed.state));
  assert.ok(asked(ending(until(failed.state, 'vampire').state).state));
  const saved = nailed(MAKE);
  assert.equal(only(saved.events, 'attack').length, 0);
  assert.equal(lost(saved.events, who), 0);
  assert.ok(asked(saved.state), 'after a save it can take the next one');
});

test('Coffin Nail in the engine, where a Legendary Action is one step', () => {
  const [who, start] = set('coffin-nail', ['vampire D3'], null);
  const strike = (face, nail) => {
    // Every die shows this face, or the most that it has.
    const rng = { int: (min, max) => Math.min(max, Math.max(min, face)) };
    const table = { ...context(start, rng), characters: structuredClone(start.characters) };
    let done = engine.applyEncounterAction(start.encounter, { type: 'legendary', id: 'vampire', action: 'Deathless Strike', target: who }, table);
    while (done.encounter.pending) {
      const use = done.encounter.pending.kind === 'charm' && nail ? 'reaction' : false;
      done = engine.applyEncounterAction(done.encounter, { type: 'decide', use }, table);
    }
    for (const [id, now] of Object.entries(done.states)) table.characters[id].state = now;
    return { encounter: done.encounter, characters: table.characters };
  };
  // `null` is all of them.
  const hp = ({ characters }) => characters[who].state.hp.current ?? viewOf(start, who).max_hp;
  assert.ok(hp(strike(19, false)) < hp(start), 'it would have hit');
  const failed = strike(1, true);
  assert.equal(hp(failed), hp(start));
  assert.deepEqual(paid({ ...start, ...failed }, who), { charges: FULL - 1, fate: FATE, reaction: true });
  const held = ({ encounter }) => encounter.marks.filter(({ on, modifier }) => on === 'vampire' && modifier?.no_legendary && modifier.no_reactions);
  const [mark] = held(failed);
  // "Until the end of its next turn".
  assert.deepEqual([mark.ends.at, mark.ends.of, mark.ends.count], ['end', 'vampire', 1]);
  const made = strike(20, true);
  assert.equal(hp(made), hp(start));
  assert.deepEqual(held(made), []);
});

test('Straw Double: no damage, up to 60 feet away, and Invisible until the start of her next turn', () => {
  const [who, start] = set('straw-double', ['tough D3'], 'tough');
  const places = [];
  const straw = using('Straw Double');
  const { state, events } = take(start, mace(who), {
    dice: [HIT],
    yes: (o, s) => {
      if (s.encounter.pending?.kind === 'returns') { places.push(o); return true; }
      return straw(o, s);
    },
  });
  assert.equal(only(events, 'attack')[0].hit, true);
  assert.equal(viewOf(state, who).hp, viewOf(start, who).hp);
  const moved = feet(at(start, who), at(state, who));
  assert.ok(moved > 0 && moved <= 60, `${moved} feet`);
  assert.ok(has(state, who, 'invisible'));
  assert.deepEqual(paid(state, who), { charges: FULL - 1, fate: FATE, reaction: true });
  assert.ok(!has(until(state, who).state, who, 'invisible'));
});

// --- Marked Fate --------------------------------------------------------------------------------

test('Marked Fate pays for a charm against the marked creature instead of her Reaction', () => {
  for (const [charm, name, way, options] of [
    ['blackthorn', 'Blackthorn', 'use:fate:evil-eye', {}],
    ['puppet-thread', 'Puppet Thread', 'use:fate', {}],
    ['straw-double', 'Straw Double', 'use:fate', {}],
    ['hand-of-glory', 'Hand of Glory', 'use:fate', {}],
    ['evil-eye-bead', 'Evil-Eye Bead', 'use', {}],
  ]) {
    const [who, start] = set(charm, ['tough D3', 'bandit E4'], null);
    const state = marked(start, who, 'tough');
    const { state: after } = take(state, mace(who), { dice: [HIT], yes: using(name, way), ...options });
    assert.deepEqual(paid(after, who), { charges: FULL - 1, fate: FATE - 1, reaction: true }, name);
    // Against somebody else it doesn't work, and her Reaction is gone.
    const other = later(state, 'bandit', (_, get) => { get(who).used.reaction = true; get('bandit').position = { x: 3, y: 3 }; });
    assert.ok(!asks(other, legalOptions(other).find(({ kind, target }) => kind === 'attack' && target === who), name, { dice: [HIT] }), name);
  }
});

test('no charge, no charm', () => {
  const [who, start] = set('puppet-thread', ['tough D3'], 'tough', (copy) => { copy.characters[keeper('puppet-thread')].state.uses_spent = { 'witch:charm-charges': FULL }; });
  assert.ok(!asks(start, mace(who), 'Puppet Thread', { dice: [HIT] }));
});

// Allen's second test of the Witch: the Hagstone was paid for once the attack was over, so another charm
// could be offered with a charge or a use of Marked Fate that was already gone, and the fight stopped.
test('a second charm on the same attack is offered only when it can still be paid for after the Hagstone', () => {
  for (const [charm, name] of [
    ['blackthorn', 'Blackthorn'], ['puppet-thread', 'Puppet Thread'], ['straw-double', 'Straw Double'],
    ['hand-of-glory', 'Hand of Glory'], ['corn-dolly', 'Corn Dolly'], ['rekindling', 'Rekindling'],
  ]) {
    const who = hero('witch', 17, { wanted: ['hagstone', charm, 'evil-eye'], name: `keeper-hagstone-${charm}` });
    const near = (copy, get) => {
      get('crann').position = { x: 0, y: 11 };
      for (const c of copy.encounter.combatants) if (c.character === null && c.id !== 'crann') c.hp = 300;
      if (['corn-dolly', 'rekindling'].includes(charm)) copy.characters[who].state.hp.current = 8;
    };
    const start = scene([`${who} C3`], ['tough D3'], null, near);
    /** What the second charm is offered for, with so much left of each when the attack is made. */
    const offered = ({ charges, fate, reaction, first }) => {
      const state = marked(start, who, 'tough');
      const ready = later(state, 'tough', (copy, get) => {
        get(who).used.reaction = !reaction;
        copy.characters[who].state.uses_spent = { ...copy.characters[who].state.uses_spent, 'witch:charm-charges': FULL - charges, 'witch:marked-fate': FATE - fate };
      });
      const seen = new Set();
      let used = 0;
      // Whatever is offered is taken too, which is what stopped the fight.
      const { state: after } = take(ready, mace(who), {
        dice: [HIT, HIT],
        yes: (option, { encounter: { pending } }) => {
          const { feature } = pending?.about ?? {};
          if (feature?.startsWith('Hagstone')) {
            if (used || feature.endsWith('(no Reaction)') !== (first === 'fate') || !option.id.startsWith('use')) return false;
            used++;
            return true;
          }
          if (!feature?.startsWith(name) || !option.id.startsWith('use')) return false;
          seen.add(option.id.split(':')[1]);
          return true;
        },
      });
      assert.equal(used, 1, `${name}: the Hagstone is used`);
      const left = paid(after, who);
      assert.ok(left.charges >= 0 && left.fate >= 0);
      return [...seen];
    };
    assert.deepEqual(offered({ charges: 1, fate: 3, reaction: true, first: 'fate' }), [], `${name}: no charge left`);
    assert.deepEqual(offered({ charges: 1, fate: 3, reaction: true, first: 'reaction' }), [], `${name}: no charge left`);
    assert.deepEqual(offered({ charges: 3, fate: 1, reaction: false, first: 'fate' }), [], `${name}: no use of Marked Fate left`);
    assert.deepEqual(offered({ charges: 3, fate: 2, reaction: false, first: 'fate' }), ['fate'], name);
    // The Hagstone took no Reaction, so that is still hers to use.
    assert.deepEqual(offered({ charges: 3, fate: 1, reaction: true, first: 'fate' }), ['reaction'], name);
    assert.deepEqual(offered({ charges: 3, fate: 1, reaction: true, first: 'reaction' }), ['fate'], name);
  }
});
