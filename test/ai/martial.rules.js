// The tactics of the Barbarian, Fighter, Monk and Rogue (P21): whether each uses what its class is
// known for when that is clearly right, and leaves it when it clearly isn't. The fast tactics are
// asked, and so are the ones that look ahead.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, createFight, viewOf, whoDecides } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { attack, changed, content, onTurnOf, withDice } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const barbarian = (level) => hero('barbarian', level, { wanted: ['greataxe'], name: `ai-barbarian-${level}` });
const fighter = (level) => hero('fighter', level, { wanted: ['greatsword', 'defense'], name: `ai-fighter-${level}` });
const monk = (level) => hero('monk', level, { name: `ai-monk-${level}` });
const rogue = (level) => hero('rogue', level, { wanted: ['dagger', 'shortbow', 'shortsword'], name: `ai-rogue-${level}` });

/** A position on this one's turn. `change` gets the state, who it is about, and everyone by id. */
const position = (who, [me, ...friends], foes, change = () => {}, profile = steady) => {
  const made = scene([`${who} ${me}`, ...friends], foes, { profiles: [profile, {}] });
  made.state = onTurnOf(made.state, who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, copy.characters[who].state, get);
  }, made.from);
  return made;
};
/** The same turn with both kinds of tactics. */
const both = (made, look) => {
  for (const tactics of ['fast', 'full']) look(turn(made, tactics), tactics);
};
const uses = ({ ids }, name) => ids.some((id) => id.startsWith(`feature:${name}`));
const raging = (copy, mine) => { mine.active = ['barbarian:rage']; };
const attacks = ({ done }) => done.filter(({ kind }) => kind === 'attack');

test('a Barbarian rages first, then attacks recklessly with its big weapon', () => {
  both(position(barbarian(5), ['C5'], ['ogre E5']), ({ ids }, tactics) => {
    const order = ['feature:barbarian:rage', 'feature:barbarian:reckless-attack', 'attack:Greataxe'].map((name) => ids.findIndex((id) => id.startsWith(name)));
    assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), `${tactics}: ${ids}`);
  });
});

test('a careful Barbarian with a few Hit Points left between four Ogres does not attack recklessly', () => {
  const careful = { aggression: 0.1, cunning: 0.6, priorities: { survive: 3, kill: 2 } };
  const made = position(barbarian(5), ['E5'], ['ogre F5', 'ogre C5', 'ogre E3', 'ogre D7'], (copy, mine) => { mine.hp.current = 9; }, careful);
  both(made, (done, tactics) => assert.ok(!uses(done, 'barbarian:reckless-attack'), `${tactics}: ${done.ids}`));
});

test('a raging Barbarian who can reach nobody spends its Bonus Action to keep raging', () => {
  const made = position(barbarian(5), ['A1'], ['ogre S9'], (copy, mine) => { raging(copy, mine); mine.conditions = ['restrained']; });
  both(made, (done, tactics) => assert.ok(uses(done, 'barbarian:extend-rage'), `${tactics}: ${done.ids}`));
});

test('a reckless Barbarian makes one Brutal Strike a turn, with two effects at level 17', () => {
  for (const [level, count] of [[9, 1], [17, 2]]) {
    both(position(barbarian(level), ['C5'], ['ogre D5'], raging), (done, tactics) => {
      const brutal = attacks(done).filter(({ action }) => action.brutal);
      assert.equal(brutal.length, 1, `${tactics}: ${done.ids}`);
      assert.equal(brutal[0].action.brutal.length, count);
    });
  }
});

test('a Berserker frightens a crowd with Intimidating Presence, all of them at once', () => {
  const made = position(barbarian(14), ['E5'], ['ogre F5', 'ogre C5', 'ogre E3', 'ogre D7'], raging);
  both(made, ({ done, ids }, tactics) => {
    const found = done.find(({ id }) => id === 'feature:barbarian:intimidating-presence');
    assert.equal(found?.action.targets.length, 4, `${tactics}: ${ids}`);
  });
});

test('a Fighter surges to attack again, and saps whoever will strike back', () => {
  both(position(fighter(9), ['C5'], ['stone-giant D5']), (done, tactics) => {
    assert.ok(uses(done, 'fighter:action-surge'), `${tactics}: ${done.ids}`);
    assert.ok(attacks(done).some(({ action }) => action.mastery === 'sap'), tactics);
    assert.ok(attacks(done).length >= 4);
  });
});

test('a hurt Fighter gets its Second Wind, and one who isn’t hurt keeps it', () => {
  for (const [hp, wanted] of [[12, true], [null, false]]) {
    const made = position(fighter(5), ['C5'], ['ogre D5'], (copy, mine) => { if (hp) mine.hp.current = hp; });
    both(made, (done, tactics) => assert.equal(uses(done, 'fighter:second-wind'), wanted, `${tactics}: ${done.ids}`));
  }
});

test('a Monk strikes with its Bonus Action too: with Martial Arts at first, and with a Flurry against someone who takes it', () => {
  both(position(monk(1), ['C5'], ['ogre D5']), (done, tactics) => assert.ok(uses(done, 'monk:martial-arts'), `${tactics}: ${done.ids}`));
  both(position(monk(10), ['C5'], ['stone-giant D5']), (done, tactics) => {
    assert.ok(uses(done, 'monk:flurry-of-blows'), `${tactics}: ${done.ids}`);
    assert.equal(attacks(done).filter(({ action }) => action.granted).length, 3);
  });
});

test('a Monk tries to stun whom it has hit', () => {
  const made = position(monk(5), ['C5', 'guard C4'], ['stone-giant D5']);
  // A hit first, and then its next choices.
  const hit = applyOption(withDice(made.state, [20, 19]), attack(made.state, 'Unarmed Strike', 'stone-giant')).state;
  both({ ...made, state: hit }, (done, tactics) => assert.ok(uses(done, 'monk:stunning-strike:stone-giant'), `${tactics}: ${done.ids}`));
});

test('a level 17 Monk sets the vibrations of Quivering Palm and ends them', () => {
  const made = position(monk(17), ['C5'], ['stone-giant D5']);
  const hit = applyOption(withDice(made.state, [20, 19]), attack(made.state, 'Unarmed Strike', 'stone-giant')).state;
  both({ ...made, state: hit }, ({ ids }, tactics) => {
    const [set, end] = ['feature:monk:quivering-palm:', 'feature:monk:quivering-palm-end'].map((name) => ids.findIndex((id) => id.startsWith(name)));
    assert.ok(set >= 0 && end > set, `${tactics}: ${ids}`);
  });
});

test('a level 18 Monk among giants starts with Superior Defense, and against one Bandit it does not', () => {
  const at = (foes) => position(monk(18), ['E5'], foes);
  both(at(['stone-giant F5', 'stone-giant B4', 'stone-giant E8']), ({ ids }, tactics) => assert.equal(ids[0], 'feature:monk:superior-defense', `${tactics}: ${ids}`));
  both(at(['bandit F5']), (done, tactics) => assert.ok(!uses(done, 'monk:superior-defense'), `${tactics}: ${done.ids}`));
});

test('a Monk regains its Focus Points when half of them are gone, and keeps that chance otherwise', () => {
  const who = monk(8);
  const setup = { id: 'test', map: 'open-field-20x12', sides: [{ name: 'left', members: [{ use: who, at: 'C5' }] }, { name: 'right', members: [{ use: 'ogre', at: 'M9' }] }] };
  const fresh = createFight(setup, content, 1).characters[who].state;
  for (const [spent, wanted] of [[1, false], [6, true]]) {
    const state = createFight(setup, content, 1, {}, { [who]: { ...fresh, uses_spent: { 'monk:focus-points': spent } } });
    assert.equal(whoDecides(state), who);
    assert.equal(decide(state, content.profiles).id !== 'decline', wanted, `${spent} spent`);
  }
});

test('a Rogue alone at a distance aims first, and so has its Sneak Attack', () => {
  both(position(rogue(5), ['C5'], ['ogre K5']), ({ ids, done }, tactics) => {
    const aim = ids.indexOf('feature:rogue:steady-aim');
    const shot = done.findIndex(({ kind, action }) => kind === 'attack' && action.riders?.[0].rider === 'sneak-attack');
    assert.ok(aim >= 0 && shot > aim, `${tactics}: ${ids}`);
  });
});

test('a Rogue beside a friend needs no aim for its Sneak Attack', () => {
  both(position(rogue(5), ['C5', 'guard E4'], ['ogre D5']), ({ done, ids }, tactics) => {
    const [first] = done.filter(({ kind }) => kind === 'attack');
    assert.deepEqual(first.action.riders, [{ rider: 'sneak-attack' }], `${tactics}: ${ids}`);
  });
});

test('a Cunning Strike is for whoever fights on, and not for someone the dice would drop', () => {
  const at = (foe, change) => position(rogue(14), ['C5', 'guard C4'], [`${foe} D5`], change);
  both(at('stone-giant'), ({ done, ids }, tactics) => assert.ok(attacks({ done })[0].action.cunning?.length, `${tactics}: ${ids}`));
  const nearlyDown = (copy, mine, get) => {
    get('berserker').hp = 8;
    copy.learnt.left.berserker = { damage: 59, acAbove: null, acAtMost: null, whole: 30, bloodiedAt: 34, dealt: 0, spells: false, shrugs: [] };
  };
  both(at('berserker', nearlyDown), ({ done, ids }, tactics) => assert.ok(!attacks({ done })[0].action.cunning?.includes('knock_out'), `${tactics}: ${ids}`));
});

test('nobody wakes someone who was knocked out while there is another to fight', () => {
  const made = position(rogue(14), ['C5'], ['stone-giant D5', 'bandit B5'], (copy, mine, get) => {
    get('stone-giant').conditions = ['unconscious'];
    copy.encounter.effects.push({ id: 'k', target: 'stone-giant', source: rogue(14), label: 'Cunning Strike', condition: 'unconscious', concentration: false, ends: null, ends_on: ['damage'], escape_dc: null });
  });
  assert.ok(viewOf(made.state, 'stone-giant').conditions.includes('unconscious'));
  const first = decide(changed(made.state, (copy) => { copy.encounter.combatants.find(({ id }) => id === rogue(14)).riders_used = ['sneak-attack']; }), made.profiles);
  assert.notEqual(first.target, 'stone-giant', first.label);
});

const assassin = (level) => hero('rogue', level, { wanted: ['assassin', 'dagger', 'shortbow', 'shortsword'], name: `ai-assassin-${level}` });
/** Everyone in this order in a round, with the Hit Points to live through any hit. */
const ordered = (round, ...order) => (copy, mine, get) => {
  Object.assign(copy.encounter, { round, order, turn: order.findIndex((id) => id.startsWith('ai-')) });
  order.forEach((id, i) => { get(id).initiative = 30 - i; });
};

test('an Assassin goes for whoever has not had a turn yet in the first round, and after that for either', () => {
  const me = assassin(3);
  for (const [had, fresh] of [['ogre-1', 'ogre-2'], ['ogre-2', 'ogre-1']]) {
    const made = position(me, ['E5'], ['ogre F5', 'ogre C5'], ordered(1, had, me, fresh));
    both(made, (done, tactics) => assert.equal(attacks(done)[0].target, fresh, `${tactics}: ${done.ids}`));
  }
});

test('an Assassin of level 9 aims, moves and then shoots, where one of level 8 can not', () => {
  for (const [level, wants] of [[9, true], [8, false]]) {
    const me = assassin(level);
    both(position(me, ['A5'], ['ogre S5'], ordered(2, me, 'ogre')), (done, tactics) => {
      const aim = done.ids.findIndex((id) => id.includes('steady-aim'));
      const move = done.done.findIndex(({ kind }) => kind === 'move');
      const shot = done.done.findIndex(({ kind }) => kind === 'attack');
      assert.equal(aim >= 0 && move > aim && shot > move, wants, `${level}, ${tactics}: ${done.ids}`);
    });
  }
});

test('an Assassin of level 13 poisons someone it can poison, and nobody who is immune', () => {
  const me = assassin(13);
  for (const [foe, wants] of [['stone-giant', true], ['iron-golem', false]]) {
    both(position(me, ['C5', 'guard D4'], [`${foe} D5`], ordered(2, me, 'guard', foe)), (done, tactics) =>
      assert.equal(Boolean(attacks(done)[0].action.cunning?.includes('poison')), wants, `${tactics}: ${done.ids}`));
  }
});

/** Every die told in the log, and a fight that ends. */
const fights = (classId, make, foes) => {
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
};
const foes = {
  5: ['ogre I5', 'bandit J7'],
  11: ['ogre I5', 'bandit-captain J7', 'ogre I9'],
  17: ['stone-giant I5', 'bandit-captain J8', 'mage L2'],
  20: ['stone-giant I5', 'stone-giant I9', 'mage L2'],
};
for (const [classId, make] of Object.entries({ barbarian, fighter, monk, rogue })) fights(classId, make, foes);
fights('assassin', assassin, foes);

test('the four classes fight side by side, with both kinds of tactics', () => {
  for (const tactics of ['fast', 'full']) {
    const made = scene([`${barbarian(11)} C4`, `${fighter(11)} C6`, `${monk(11)} B5`, `${rogue(11)} A6`], ['stone-giant I5', 'ogre I8', 'mage L3'], { profiles: [steady, {}], seed: 3 });
    assert.ok(playOut(made, undefined, tactics).state.over.winner);
  }
});
