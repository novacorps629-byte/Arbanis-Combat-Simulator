// The Beast Master (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed, fight } from './arena.js';
import { duel, get, has, hp, lost, take } from './duel.js';
import { hero } from './heroes.js';

const LAND = 'beast-of-the-land';
const ranger = (level) => hero('ranger', level, { wanted: ['beast-master', 'longbow'], name: `beast-master-${level}` });
const wisdom = (state) => viewOf(state, state.encounter.combatants[0].id).modifiers.wis;
const sidesOf = (id, form, foes) => [
  { name: 'left', members: [{ use: id, at: 'C3', familiar: { form } }] },
  { name: 'right', members: foes.map((text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] })) },
];
/** The Ranger's turn, with the companion right after it, on `at`. */
const field = (level, foes = ['ogre H3'], { form = 'land', at = { x: 6, y: 2 }, ...more } = {}) => {
  const id = ranger(level);
  const pet = `beast-of-the-${form}`;
  return duel([`${id} C3`], foes, {
    sides: sidesOf(id, form, foes),
    ...more,
    change: (copy, find) => {
      const { encounter } = copy;
      encounter.order = [id, pet, ...encounter.order.filter((x) => x !== id && x !== pet)];
      encounter.order.forEach((x, i) => { find(x).initiative = 30 - i; });
      encounter.turn = 0;
      find(pet).position = at;
      more.change?.(copy, find);
    },
  });
};
const next = (state) => take(state, 'end-turn').state;
const ids = (state) => legalOptions(state).filter(({ kind }) => kind !== 'move').map(({ id }) => id);
const tell = (state, how = 'command-beast') => take(state, `feature:ranger:${how}`).state;

test('Primal Companion: the three beasts, with numbers from the Ranger', () => {
  for (const [form, most] of [['land', 5 + 5 * 5], ['sea', 5 + 5 * 5], ['sky', 4 + 4 * 5]]) {
    const state = fight([], [], { sides: sidesOf(ranger(5), form, ['ogre H3']) });
    const view = viewOf(state, `beast-of-the-${form}`);
    assert.equal(view.armor_class, 13 + wisdom(state));
    assert.equal(view.attacks[0].attack_bonus, viewOf(state, ranger(5)).spellcasting[0].attack_bonus);
    assert.equal(view.max_hp, most, form);
  }
});

test('without a command it only moves and Dodges; a Bonus Action lets it do anything', () => {
  const start = field(3);
  const alone = ids(next(start));
  assert.ok(alone.includes('action:dodge'));
  assert.ok(!alone.some((id) => /^(attack|action:(dash|disengage|help)|ready)/.test(id)), alone.join());
  const told = tell(start);
  assert.ok(get(told, ranger(3)).used.bonus_action && !get(told, ranger(3)).used.action);
  const all = ids(next(told));
  assert.ok(all.some((id) => id.startsWith('attack:Beast')) && all.includes('action:dash'));
  // Only for that one turn.
  const later = next(next(next(next(told))));
  assert.ok(!ids(later).some((id) => id.startsWith('attack')));
});

test("a Beast's Strike in place of one attack: it may attack, and nothing else", () => {
  const told = tell(field(5), 'beasts-strike');
  const { used, attacks_left: more } = get(told, ranger(5));
  assert.ok(used.action && !used.bonus_action);
  assert.equal(more, 1);
  const all = ids(next(told));
  assert.ok(all.some((id) => id.startsWith('attack:Beast')) && !all.includes('action:dash'));
});

test('it acts on its own while its Ranger is Incapacitated', () => {
  const state = field(3, ['ogre H3'], { change: (copy) => { copy.encounter.turn = 1; copy.characters[ranger(3)].state.conditions.push('incapacitated'); } });
  assert.ok(ids(state).some((id) => id.startsWith('attack:Beast')));
});

test('the three strikes: a charge that knocks Prone, a grapple, and no more', () => {
  const start = next(tell(field(3, ['ogre H3'], { at: { x: 1, y: 2 } })));
  const near = next(tell(field(3, ['ogre H3'], { at: { x: 6, y: 2 } })));
  const still = take(near, "attack:Beast's Strike", { dice: [[20, 15], [8, 4]] });
  assert.equal(lost(near, still, 'ogre'), 4 + 2 + wisdom(near));
  assert.ok(!has(still.state, 'ogre', 'prone'));
  const run = legalOptions(start).find(({ to }) => to === 'G3');
  const there = take(start, run).state;
  const hit = take(there, "attack:Beast's Strike", { dice: [[20, 15], [8, 4], [6, 5]] });
  assert.equal(lost(there, hit, 'ogre'), 4 + 2 + wisdom(near) + 5);
  assert.ok(has(hit.state, 'ogre', 'prone'));

  const wet = next(tell(field(3, ['ogre H3'], { form: 'sea', at: { x: 6, y: 2 } })));
  const held = take(wet, "attack:Beast's Strike", { dice: [[20, 15], [6, 4]] });
  assert.equal(lost(wet, held, 'ogre'), 4 + 2 + wisdom(wet));
  assert.ok(has(held.state, 'ogre', 'grappled'));

  const high = next(tell(field(3, ['ogre H3'], { form: 'sky', at: { x: 6, y: 2 } })));
  const cut = take(high, "attack:Beast's Strike", { dice: [[20, 15], [4, 4]] });
  assert.equal(lost(high, cut, 'ogre'), 4 + 3 + wisdom(high));
});

test('Exceptional Training: a Bonus Action of its own, and Force damage, from level 7', () => {
  const at = { x: 6, y: 2 };
  const quick = (level, how) => ids(next(tell(field(level, ['ogre H3'], { at }), how))).filter((id) => /bonus|Force/i.test(id)).join();
  for (const what of ['dash', 'disengage', 'dodge', 'help', 'Force']) {
    assert.match(quick(7), new RegExp(what));
    assert.doesNotMatch(quick(6), new RegExp(what));
  }
  assert.doesNotMatch(quick(7, 'beasts-strike'), /dash|help/);
});

test("Bestial Fury: two attacks, and the damage of Hunter's Mark once per turn, from level 11", () => {
  const at = { x: 6, y: 2 };
  const marked = (level) => {
    const start = field(level, ['ogre H3'], { at });
    const id = ranger(level);
    const quarry = take(start, 'feature:ranger:hunters-mark:ogre').state;
    return next(tell(changed(quarry, (copy, find) => { find(id).used.bonus_action = false; })));
  };
  const state = marked(11);
  const one = take(state, "attack:Beast's Strike", { dice: [[20, 15], [8, 4], [6, 6]] });
  assert.equal(lost(state, one, 'ogre'), 4 + 2 + wisdom(state) + 6);
  const two = take(one.state, "attack:Beast's Strike", { dice: [[20, 15], [8, 4], [6, 6]] });
  assert.equal(lost(one.state, two, 'ogre'), 4 + 2 + wisdom(state));
  assert.ok(!ids(two.state).some((id) => id.startsWith('attack')));
  const low = marked(9);
  const only = take(low, "attack:Beast's Strike", { dice: [[20, 15], [8, 4], [6, 6]] });
  assert.equal(lost(low, only, 'ogre'), 4 + 2 + wisdom(low));
  assert.ok(!ids(only.state).some((id) => id.startsWith('attack')));
});

test('Share Spells: a spell on oneself helps the beast within 30 feet too, from level 15', () => {
  const heal = (level, at) => {
    const start = field(level, ['ogre S3'], { at, change: (copy, find) => { find(LAND).hp = 100; copy.characters[ranger(level)].state.hp.current = 40; } });
    const done = take(start, `spell:cure-wounds:${ranger(level)}`);
    return { me: hp(done.state, ranger(level)) - 40, beast: hp(done.state, LAND) - 100 };
  };
  const near = heal(15, { x: 5, y: 2 });
  assert.ok(near.me > 0 && near.beast === near.me, JSON.stringify(near));
  assert.equal(heal(15, { x: 12, y: 2 }).beast, 0);
  assert.equal(heal(14, { x: 5, y: 2 }).beast, 0);
});

test('a fallen beast takes no commands', () => {
  const state = field(5, ['ogre H3'], { change: (copy, find) => { find(LAND).hp = 0; find(LAND).defeated = true; } });
  assert.ok(!ids(state).some((id) => /command-beast|beasts-strike/.test(id)));
});
