// The tactics of the Druid and the Ranger (P25): whether each uses what its class is known for when
// that is clearly right, and leaves it when it clearly isn't. The fast tactics are asked, and so are
// the ones that look ahead.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeHero } from '../../src/run/heroes.js';
import { content, onTurnOf } from '../rules/arena.js';
import { mage } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const marks = JSON.parse(readFileSync(new URL('../../content/srd/coverage.json', import.meta.url), 'utf8'));
const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
/** A ready-made character, as "a level 5 druid" gives. */
const made = (id, level, wants = []) => {
  const name = [id, level, ...wants].join('-');
  content.characters.set(name, makeHero({ class: id, level, wants }, content.catalog, marks, name).build);
  return name;
};
const position = (who, [me, ...friends], foes, change = () => {}) => {
  const from = scene([`${who} ${me}`, ...friends], foes, { profiles: [steady, {}] });
  from.state = onTurnOf(from.state, who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, copy.characters[who].state, get);
  }, from.from);
  return from;
};
/** The same turn with both kinds of tactics. */
const both = (from, look) => {
  for (const tactics of ['fast', 'full']) {
    const done = turn(from, tactics);
    look(done.ids, `${tactics}: ${done.ids.join(', ')}`);
  }
};
const has = (ids, start) => ids.some((id) => id.startsWith(start));
const noSlots = (copy, mine) => { mine.spell_slots_spent = [4, 3, 3, 3, 3, 2, 2, 1, 1]; };

test('a Druid without spell slots fights as a Beast, and one with a good spell for a crowd casts it', () => {
  const druid = made('druid', 5);
  both(position(druid, ['C5'], ['ogre D5'], noSlots), (ids, told) => {
    assert.ok(has(ids, 'shape:'), told);
    assert.ok(has(ids, 'attack:'), told);
  });
  both(position(druid, ['C5'], ['bandit J5', 'bandit J6', 'bandit K5', 'bandit K6']), (ids, told) => {
    assert.ok(!has(ids, 'shape:'), told);
    assert.ok(has(ids, 'spell:'), told);
  });
});

test('a ready-made Druid knows forms that its level allows, the ones asked for first', () => {
  const forms = (level, wants) => content.characters.get(made('druid', level, wants)).forms;
  assert.equal(forms(2).length, 4);
  assert.equal(forms(8).length, 8);
  assert.equal(forms(4, ['warhorse'])[0], 'warhorse');
  assert.throws(() => made('druid', 4, ['lion']), /can't have/);
});

test('a Druid of level 20 trades uses of Wild Shape for a strong spell once its slots are gone', () => {
  both(position(made('druid', 20), ['C5'], ['ogre H5', 'ogre J5'], (copy, mine) => {
    noSlots(copy, mine);
    mine.uses_spent['druid:natural-recovery-spell'] = 1;
  }), (ids, told) => assert.ok(has(ids, 'feature:druid:nature-magician:8'), told));
});

test('spells that go on are worth it against strong enemies: Call Lightning, Heat Metal, Conjure Animals', () => {
  for (const [spell, foes] of [['call-lightning', ['ogre I5', 'ogre I7']], ['heat-metal', ['knight I5']], ['conjure-animals', ['ogre G5', 'ogre G7']]]) {
    mage(5, spell);
    both(position('mage', ['C5'], foes), (ids, told) => assert.ok(has(ids, `spell:${spell}`), `${spell}, ${told}`));
  }
});

test('Heat Metal burns again on the next turn, with a Bonus Action', () => {
  mage(5, 'heat-metal');
  let from = position('mage', ['C5'], ['knight I5']);
  const { state } = turn(from, 'fast');
  from = { ...from, state: onTurnOf(state, 'mage', (copy, get) => {
    copy.encounter.round += 1;
    Object.assign(get('mage'), { used: { action: false, bonus_action: false, reaction: false }, moved: 0 });
    copy.dropped = [];
  }, from.from) };
  both(from, (ids, told) => assert.ok(has(ids, 'spell:again:heat-metal'), told));
});

test('Polymorph turns a wounded weak caster into a strong Beast', () => {
  mage(7, 'polymorph');
  both(position('mage', ['C5'], ['ogre I5', 'troll I7'], (copy, mine) => { mine.hp.current = 12; }), (ids, told) => assert.ok(has(ids, 'spell:polymorph:mage'), told));
});

test("a Ranger marks its target first, and uses Horde Breaker and Superior Hunter's Prey", () => {
  both(position(made('ranger', 5, ['horde-breaker']), ['C5'], ['ogre J5', 'ogre J7']), (ids, told) => {
    const [mark, shot, horde] = ['feature:ranger:hunters-mark', 'attack:Longbow', 'attack:Longbow:horde'].map((id) => ids.findIndex((x) => x.startsWith(id)));
    assert.ok(mark >= 0 && mark < shot && shot < horde, told);
  });
  both(position(made('ranger', 11), ['C5'], ['ogre J5', 'ogre J7']), (ids, told) => assert.ok(has(ids, 'hunters-prey:ogre'), told));
});

test("a Ranger in trouble uses Nature's Veil, and one that nobody threatens doesn't", () => {
  const ranger = made('ranger', 14);
  const spent = (copy, mine) => {
    noSlots(copy, mine);
    mine.uses_spent['ranger:favored-enemy'] = 5;
  };
  both(position(ranger, ['C5'], ['ogre D5', 'ogre B6'], (copy, mine) => {
    spent(copy, mine);
    mine.hp.current = 20;
  }), (ids, told) => assert.ok(has(ids, 'feature:ranger:natures-veil'), told));
  both(position(ranger, ['A1'], ['guard S11'], spent), (ids, told) => assert.ok(!has(ids, 'feature:ranger:natures-veil'), told));
});

test('ready-made Druids and Rangers finish fights at levels 5, 11, 17 and 20', () => {
  for (const [level, foes] of [[5, ['ogre N5']], [11, ['ogre N5', 'troll N8']], [17, ['troll N5', 'troll N8']], [20, ['troll N5', 'fire-giant O8']]]) {
    for (const id of ['druid', 'ranger']) {
      for (const tactics of ['fast', 'full']) {
        const { state } = playOut(scene([`${made(id, level)} C5`, 'fighter D6'], foes, { profiles: [steady, {}], seed: level }), () => {}, tactics);
        assert.ok(state.over, `${id} ${level}, ${tactics}`);
      }
    }
  }
});
