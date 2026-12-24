// The tactics of the Cleric and the Paladin (P22): whether each uses its main spells and features
// when that is clearly right, and leaves them when it clearly isn't. The fast tactics are asked, and
// so are the ones that look ahead.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { attack, onTurnOf, withDice } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const cleric = (level) => hero('cleric', level, { name: `ai-cleric-${level}` });
const paladin = (level) => hero('paladin', level, { wanted: ['longsword', 'defense'], name: `ai-paladin-${level}` });

/** Prepares exactly these spells, besides what the class and subclass always give. */
const prepare = (copy, who, spells) => {
  const { choices } = copy.characters[who].build;
  for (const key in choices) if (key.startsWith('class') && key.endsWith('#prepared')) choices[key] = spells;
};
/** A position on this one's turn. `change` gets the state, who it is about, and everyone by id. */
const position = (who, [me, ...friends], foes, { spells, change = () => {}, profile = steady } = {}) => {
  const made = scene([`${who} ${me}`, ...friends], foes, { profiles: [profile, {}] });
  made.state = onTurnOf(made.state, who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    if (spells) prepare(copy, who, spells);
    change(copy, copy.characters[who].state, get);
  }, made.from);
  return made;
};
/** The same position a round later, where it holds on to one of its own spells already. */
const holding = (made, who, spell, targets) => {
  const { state } = applyOption(made.state, { who, action: { type: 'cast', id: who, spell, targets, slot_level: 1 } });
  return { ...made, state: onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who).used, { action: false, bonus_action: false });
    get(who).cast_this_turn = { slot: false, quickened: false, leveled: false };
  }, made.from) };
};
/** The same turn with both kinds of tactics. */
const both = (made, look) => {
  for (const tactics of ['fast', 'full']) look(turn(made, tactics), tactics);
};
const uses = ({ ids }, name) => ids.some((id) => id.startsWith(name));
const wants = (made, name, wanted = true) => both(made, (done, tactics) => assert.equal(uses(done, name), wanted, `${tactics}: ${done.ids}`));
const hurt = (copy, id, now) => { copy.characters[id].state.hp.current = now; if (!now) copy.characters[id].state.conditions = ['unconscious']; };
const spent = (...slots) => (copy, mine) => { mine.spell_slots_spent = slots; };

// --- the Cleric ---------------------------------------------------------------------------------------

test('a Cleric with enemies all around it calls Spirit Guardians', () => {
  wants(position(cleric(5), ['E5', 'fighter E6'], ['ogre F5', 'ogre C4', 'ogre F7'], { spells: ['spirit-guardians', 'cure-wounds'] }), 'spell:spirit-guardians');
});

test('a Cleric turns a crowd of Undead', () => {
  wants(position(cleric(5), ['E5'], ['zombie F5', 'zombie D5', 'zombie E7', 'zombie G6', 'zombie E3'], { spells: ['cure-wounds'] }), 'feature:cleric:turn-undead');
});

test('a Cleric heals several friends at once with Mass Cure Wounds', () => {
  const change = (copy) => { hurt(copy, 'fighter', 0); hurt(copy, 'ranger', 0); };
  wants(position(cleric(9), ['E5', 'fighter G5', 'ranger G7'], ['ogre K5'], { spells: ['mass-cure-wounds', 'cure-wounds', 'bless'], change }), 'spell:mass-cure-wounds');
});

test('a Cleric banishes the worse of two enemies, and not the only one there is', () => {
  const spells = ['banishment'];
  both(position(cleric(7), ['C5', 'fighter D5', 'ranger C7'], ['stone-giant I5', 'bandit I8'], { spells }), (done, tactics) =>
    assert.ok(uses(done, 'spell:banishment:stone-giant'), `${tactics}: ${done.ids}`));
  wants(position(cleric(7), ['C5'], ['bandit I5'], { spells }), 'spell:banishment', false);
});

test('a Cleric ends a curse on a friend, and casts nothing without one', () => {
  const spells = ['remove-curse'];
  const curse = (copy) => {
    copy.encounter.marks.push({ kind: 'modifier', label: 'Bestow Curse', by: 'ogre', on: 'fighter', ends: null, damage: null, modifier: { rolls: ['attack'], abilities: [], dice: null, bonus: 0, sign: 'add', mode: 'disadvantage', against: false, ac: 0, ac_min: null, speed: 0, curse: true } });
  };
  const blessed = (change) => holding(position(cleric(5), ['E5', 'fighter E6'], ['ogre H6'], { spells, change, profile: { ...steady, spending: 0.9 } }), cleric(5), 'bless', ['fighter', cleric(5)]);
  wants(blessed(curse), 'spell:remove-curse:fighter');
  wants(blessed(), 'spell:remove-curse', false);
});

test('a Cleric does not cast Silence on enemies who cast nothing', () => {
  wants(position(cleric(5), ['E5', 'fighter E6'], ['ogre K5', 'ogre K7'], { spells: ['silence'] }), 'spell:silence', false);
});

test('a level 10 Cleric spends Divine Intervention on a strong spell when it matters', () => {
  both(position(cleric(10), ['C5', 'fighter D6'], ['ogre I5', 'ogre I7', 'ogre K6', 'ogre K4']), ({ done, ids }, tactics) => {
    const free = done.find(({ action }) => action.free);
    assert.ok(free, `${tactics}: ${ids}`);
  });
});

// --- the Paladin -----------------------------------------------------------------------------------------

test('a Paladin blesses its weapon first and attacks with it', () => {
  // Without spell slots, so that no spell is the better choice.
  both(position(paladin(5), ['C5'], ['stone-giant D5'], { change: spent(4, 2) }), ({ ids }, tactics) => {
    const order = ['feature:paladin:sacred-weapon:Longsword', 'attack:Longsword'].map((name) => ids.findIndex((id) => id.startsWith(name)));
    assert.ok(order[0] >= 0 && order[1] > order[0], `${tactics}: ${ids}`);
  });
});

test('a Paladin smites whom it has hit', () => {
  const made = holding(position(paladin(5), ['C5'], ['stone-giant D5']), paladin(5), 'shield-of-faith', [paladin(5)]);
  const struck = applyOption(withDice(made.state, [20, 19]), attack(made.state, 'Longsword', 'stone-giant')).state;
  both({ ...made, state: struck }, (done, tactics) => assert.ok(uses(done, 'spell:divine-smite'), `${tactics}: ${done.ids}`));
});

test('a Paladin lays its hands on a friend who is down, in the same turn', () => {
  const made = position(paladin(5), ['E5', 'fighter E6'], ['ogre F5'], { change: (copy) => hurt(copy, 'fighter', 0) });
  wants(made, 'feature:paladin:lay-on-hands:fighter');
});

test('a Paladin frightens several strong enemies with Abjure Foes, and not a single Bandit', () => {
  wants(position(paladin(11), ['E5', 'fighter E6'], ['stone-giant I5', 'stone-giant H8', 'stone-giant B2'], { change: spent(4, 3, 3) }), 'feature:paladin:abjure-foes');
  wants(position(paladin(11), ['E5'], ['bandit F5']), 'feature:paladin:abjure-foes', false);
});

test('a level 20 Paladin among enemies starts with its Holy Nimbus', () => {
  both(position(paladin(20), ['E5'], ['stone-giant F5', 'stone-giant B4', 'ogre E8']), ({ ids }, tactics) =>
    assert.ok(ids.slice(0, 2).includes('feature:paladin:holy-nimbus'), `${tactics}: ${ids}`));
});

test('against someone Radiant damage does more to, Sacred Weapon does Radiant damage', () => {
  const made = position(paladin(3), ['C5'], ['ogre D5']);
  const blessed = applyOption(made.state, { ...decide(made.state, made.profiles) }).state;
  const state = onTurnOf(blessed, paladin(3), (copy) => {
    copy.learnt.left.ogre = { damage: 5, acAbove: null, acAtMost: null, whole: 5, bloodiedAt: null, dealt: 0, spells: false, shrugs: ['slashing'] };
  }, made.from);
  const [first] = turn({ ...made, state }).done.filter(({ kind }) => kind === 'attack');
  assert.equal(first.action.radiant, true, first.label);
});

test('nobody attacks someone who was banished, and the banished one waits', () => {
  const made = position(cleric(7), ['C5', 'fighter G5'], ['ogre H5', 'bandit K8'], { spells: ['banishment'] });
  const cast = turn(made).done.find(({ id }) => id.startsWith('spell:banishment'));
  const away = applyOption(withDice(made.state, [20, 1]), cast ?? { kind: 'spell', cost: 'action', action: { type: 'cast', id: cleric(7), spell: 'banishment', targets: ['ogre'], slot_level: 4 } }).state;
  assert.equal(away.encounter.combatants.find(({ id }) => id === 'ogre').position, null);
  const fighter = turn({ ...made, state: onTurnOf(away, 'fighter', undefined, made.from) });
  assert.ok(fighter.done.every(({ target }) => target !== 'ogre'), fighter.ids.join());
  assert.deepEqual(turn({ ...made, state: onTurnOf(away, 'ogre', undefined, made.from) }).ids, ['end-turn']);
});

// --- whole fights ------------------------------------------------------------------------------------------

/** Every die told in the log, and a fight that ends. */
const foes = {
  5: ['ogre I5', 'zombie J7'],
  11: ['ogre I5', 'wight J7', 'ogre I9'],
  17: ['stone-giant I5', 'wight J8', 'mage L2'],
  20: ['stone-giant I5', 'stone-giant I9', 'mage L2'],
};
for (const [classId, make] of Object.entries({ cleric, paladin })) {
  for (const level of [5, 11, 17, 20]) {
    test(`a level ${level} ${classId} finishes test fights`, () => {
      for (const seed of [1, 2]) {
        const made = scene([`${make(level)} C5`, 'guard C7'], foes[level], { profiles: [steady, {}], seed });
        const { state, events } = playOut(made);
        assert.ok(state.over.winner, `${classId} ${level}, seed ${seed}`);
        assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
      }
    });
  }
}

test('a Cleric and a Paladin fight side by side, with both kinds of tactics', () => {
  for (const tactics of ['fast', 'full']) {
    const made = scene([`${cleric(11)} B5`, `${paladin(11)} C5`, 'guard C7'], ['stone-giant I5', 'ogre I8', 'mage L3'], { profiles: [steady, {}], seed: 3 });
    assert.ok(playOut(made, undefined, tactics).state.over.winner);
  }
});
