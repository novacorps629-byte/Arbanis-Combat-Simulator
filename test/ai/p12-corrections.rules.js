// The corrections to the tactics (P09 and P12) after Antigravity's review: positions that were
// played badly. Each is asked of both kinds of tactics.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe, viewOf, whoDecides } from '../../src/rules/fight.js';
import { parseSquare } from '../../src/core/grid.js';
import { decide } from '../../src/ai/decide.js';
import { character } from '../engine-trial/fight.js';
import { content, fight, onTurnOf, withDice, withDiceIn } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { turn } from './tactics.js';

const { profiles } = content;
const KINDS = ['fast', 'full'];
const wizard = 'comparison-wizard';
const both = (check) => { for (const tactics of KINDS) check(tactics); };
const play = (state, tactics) => turn({ state, profiles }, tactics);
const sheet = (copy, id) => copy.characters[id].state;
const saved = ({ events }) => events.filter(({ type }) => type === 'save').map(({ who }) => who);
const careful = (...ids) => (copy) => { for (const id of ids) copy.profiles[id] = `careful-${id}`; };
const fresh = (find, id) => {
  find(id).used = { action: false, bonus_action: false, reaction: false };
  find(id).cast_this_turn = { slot: false, quickened: false, leveled: false };
};

// --- areas and friends -------------------------------------------------------------------------------

test('a Wizard who wakes Halvard with a potion leaves both of them out of the blast', () => {
  const state = onTurnOf(fight([`${wizard} C5`, 'halvard H5'], ['bandit H4', 'bandit H6']), wizard, (copy) => {
    careful(wizard)(copy);
    sheet(copy, 'halvard').hp.current = 0;
    sheet(copy, 'halvard').conditions = ['unconscious', 'prone'];
    for (const id of ['halvard', wizard]) sheet(copy, id).heroic_inspiration = false;
  });
  both((tactics) => {
    const done = play(state, tactics);
    assert.ok(done.ids.includes('feature:potion-of-healing:halvard'), tactics);
    assert.deepEqual(saved(done).filter((id) => !id.startsWith('bandit')), [], tactics);
  });
});

test('someone at 0 Hit Points who can\'t be healed is left out of a blast too', () => {
  const state = onTurnOf(fight([`${wizard} C5`, 'halvard H5'], ['bandit H4', 'bandit H6']), wizard, (copy) => {
    careful(wizard)(copy);
    sheet(copy, 'halvard').hp.current = 0;
    sheet(copy, 'halvard').conditions = ['unconscious', 'prone'];
    sheet(copy, wizard).inventory = [];
  });
  both((tactics) => assert.ok(!saved(play(state, tactics)).includes('halvard'), tactics));
});

test('a blast is moved away from a friend, to a corner or the middle of a square (D25)', () => {
  const state = onTurnOf(fight([`${wizard} C5`, 'halvard G5'], ['bandit H4', 'bandit H5', 'bandit H6']), wizard, careful(wizard));
  both((tactics) => {
    const done = play(state, tactics);
    const blast = done.done.find(({ action }) => action.area);
    assert.ok(blast, `${tactics}: ${done.ids}`);
    const { x, y } = blast.action.area.point;
    assert.equal(x % 1, y % 1);
    assert.ok([0, 0.5].includes(x % 1));
    assert.ok(!saved(done).includes('halvard'), tactics);
    assert.ok(new Set(saved(done)).size >= 2, `${tactics}: ${saved(done)}`);
  });
});

// --- Concentration ------------------------------------------------------------------------------------

const holdPerson = (state, target) => legalOptions(state).find(({ id }) => id === `spell:hold-person:${target}`);

test('Karzith keeps the Veteran he holds instead of trying for the other one', () => {
  const start = onTurnOf(fight(['karzith C5', 'halvard D5', 'thalion C6'], ['warrior-veteran E5', 'warrior-veteran E6']), 'karzith', careful('karzith'));
  const held = applyOption(withDice(start, [20, 1]), holdPerson(start, 'warrior-veteran-1')).state;
  assert.ok(viewOf(held, 'warrior-veteran-1').conditions.includes('paralyzed'));
  const state = onTurnOf(held, 'karzith', (_, find) => fresh(find, 'karzith'));
  both((tactics) => {
    const { ids, state: after } = play(state, tactics);
    assert.ok(!ids.some((id) => id.startsWith('spell:hold-person')), `${tactics}: ${ids}`);
    assert.equal(after.characters.karzith.state.concentration, 'Hold Person', tactics);
  });
});

test('nobody casts Shield of Faith on someone who has it from another Cleric', () => {
  const start = onTurnOf(fight(['karzith C5', 'comparison-cleric C6', 'halvard G5'], ['ogre H4', 'ogre H6']), 'karzith', careful('karzith', 'comparison-cleric'));
  const cast = applyOption(start, legalOptions(start).find(({ id }) => id === 'spell:shield-of-faith:halvard')).state;
  const alone = (state) => onTurnOf(state, 'comparison-cleric', (copy, find) => {
    sheet(copy, 'comparison-cleric').spell_slots_spent = [0, 2];
    find('comparison-cleric').used.action = true;
  });
  both((tactics) => {
    // It is worth casting, but not twice.
    assert.equal(decide(alone(start), profiles, tactics).id, 'spell:shield-of-faith:halvard', tactics);
    assert.notEqual(decide(alone(cast), profiles, tactics).id, 'spell:shield-of-faith:halvard', tactics);
  });
});

test('a side knows which of its spells an enemy is under, and not what the enemy cast on itself', () => {
  const start = onTurnOf(fight(['karzith C5', 'halvard D5'], ['ogre H5']), 'karzith');
  const { state } = applyOption(start, legalOptions(start).find(({ id }) => id === 'spell:shield-of-faith:halvard'));
  const under = (side) => observe(state, side).creatures.find(({ id }) => id === 'halvard').under;
  assert.deepEqual(under('left'), ['Shield of Faith']);
  assert.deepEqual(under('right'), []);
});

// --- walls ---------------------------------------------------------------------------------------------

test('Thalion walks round the end of a wall to shoot', () => {
  const map = {
    id: 'wall-corner', name: 'Wall Corner', type: 'map', size: [12, 10], light: 'bright', squares: {},
    walls: [{ from: [6, 3], to: [6, 10], blocks: ['move', 'sight', 'cover'], tall: true }],
  };
  const from = { ...content, maps: new Map([...content.maps, [map.id, map]]) };
  const state = onTurnOf(fight(['thalion D6'], ['ogre H6'], { map: map.id, from }), 'thalion', careful('thalion'), from);
  both((tactics) => {
    const { done, ids } = play(state, tactics);
    assert.ok(done.some(({ kind }) => kind === 'attack'), `${tactics}: ${ids}`);
  });
});

// --- slots ---------------------------------------------------------------------------------------------

test('Karzith doesn\'t walk up to an Ogre for a Spiritual Weapon he can\'t cast', () => {
  const start = (change) => onTurnOf(fight(['karzith C5'], ['ogre H5']), 'karzith', (copy, find) => {
    careful('karzith')(copy);
    sheet(copy, 'karzith').uses_spent = { 'feat:magic-initiate@background:acolyte:spell': 1, 'cleric:channel-divinity': 2, 'cleric:war-priest': 3 };
    find('karzith').used.action = true;
    change(copy, find);
  });
  const noSlots = start((copy) => { sheet(copy, 'karzith').spell_slots_spent = [4, 2]; });
  // Only one spell a turn can take a slot (page 186).
  const oneCast = start((_, find) => { find('karzith').cast_this_turn = { slot: true, quickened: false, leveled: true }; });
  for (const state of [noSlots, oneCast]) {
    assert.ok(!legalOptions(state, { tried: false }).some(({ id }) => id.startsWith('spell:spiritual-weapon')));
    both((tactics) => {
      for (const { thinking } of play(state, tactics).done) assert.doesNotMatch(thinking?.why ?? '', /Spiritual Weapon/, tactics);
    });
  }
});

test('Hold Person isn\'t spent on a Bandit that a cantrip can finish, and still is on a Veteran', () => {
  const first = (enemy, hp, lost) => {
    const state = onTurnOf(fight([`${wizard} C5`], [`${enemy} H5`]), wizard, (copy, find) => {
      careful(wizard)(copy);
      find(enemy).hp = hp;
      copy.learnt.left[enemy] = { damage: lost, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: lost ? 6 : null, dealt: 0, spells: false, shrugs: [] };
    });
    return KINDS.map((tactics) => decide(state, profiles, tactics).id);
  };
  assert.deepEqual(first('bandit', 1, 10), ['spell:fire-bolt:bandit', 'spell:fire-bolt:bandit']);
  assert.equal(first('warrior-veteran', 65, 0)[0], 'spell:hold-person:warrior-veteran');
});

// --- Reactions ----------------------------------------------------------------------------------------

/** The Lore Bard is asked about the damage of a hit on Halvard, having let the attack roll pass. */
function cuttingWords(enemy, attack, dice, halvard) {
  const bard = structuredClone(character('Bard', 'bard', 'acolyte', { wis: 1, cha: 2 }, ['lore']));
  const from = { ...content, characters: new Map([...content.characters, ['bard', bard]]) };
  const state = onTurnOf(fight(['halvard D5', 'bard C5'], ['raven E5', 'ogre E3'], { from }), enemy, (copy) => {
    copy.profiles.bard = 'careful-healer';
    sheet(copy, 'bard').heroic_inspiration = false;
    if (halvard) sheet(copy, 'halvard').hp.current = halvard;
  }, from);
  const option = legalOptions(state).find(({ id }) => id === `attack:${attack}:halvard`);
  let asked = applyOption(withDiceIn(from, state, ...dice), option).state;
  if (legalOptions(asked)[0].about?.moment === 'attack_rolled') asked = applyOption(asked, legalOptions(asked).at(-1)).state;
  assert.equal(whoDecides(asked), 'bard');
  assert.equal(legalOptions(asked)[0].about.moment, 'damage_rolled');
  return KINDS.map((tactics) => decide(asked, profiles, tactics).id);
}

test('Cutting Words isn\'t spent on 1 damage, unless that would drop a friend', () => {
  assert.deepEqual(cuttingWords('raven', 'Beak', [[20, 18]]), ['decline', 'decline']);
  assert.deepEqual(cuttingWords('raven', 'Beak', [[20, 18]], 1), ['use', 'use']);
  assert.deepEqual(cuttingWords('ogre', 'Greatclub', [[20, 18]]), ['use', 'use']);
});

test('a Bandit Captain keeps Parry for Halvard\'s Greatsword when Crann pecks at him', () => {
  // Below level 5 Crann attacks only after a command.
  const hers = onTurnOf(fight(['halvard D5', 'ailsa-kit C5'], ['bandit-captain E5']), 'ailsa-kit');
  const { state: told } = applyOption(hers, legalOptions(hers).find(({ id }) => id === 'feature:witch:command-familiar:crann'));
  const start = (who, change = () => {}) => onTurnOf(told, who, (copy, find) => {
    find('crann').position = parseSquare('F5');
    sheet(copy, 'halvard').heroic_inspiration = false;
    change(copy, find);
  });
  const asked = (state, attack) => {
    const next = applyOption(withDice(state, [20, 12]), legalOptions(state).find(({ id }) => id === `attack:${attack}:bandit-captain`)).state;
    assert.equal(whoDecides(next), 'bandit-captain');
    return KINDS.map((tactics) => decide(next, profiles, tactics).id);
  };
  assert.deepEqual(asked(start('crann'), 'Beak'), ['decline', 'decline']);
  assert.deepEqual(asked(start('halvard'), 'Greatsword'), ['use', 'use']);
  // With Halvard far away there is nothing to keep it for, and at 1 Hit Point every hit counts.
  assert.deepEqual(asked(start('crann', (_, find) => { find('halvard').position = parseSquare('A12'); }), 'Beak'), ['use', 'use']);
  assert.deepEqual(asked(start('crann', (_, find) => { find('bandit-captain').hp = 1; }), 'Beak'), ['use', 'use']);
});

test('Uncanny Dodge is kept for the Ogre when a Raven hits', () => {
  const rogue = hero('rogue', 5);
  // Only someone who still acts before the Rogue's next turn is worth waiting for.
  const asked = (enemy, attack, order) => {
    const state = onTurnOf(fight([`${rogue} D5`], ['raven E5', 'ogre E3']), enemy, (copy) => {
      sheet(copy, rogue).heroic_inspiration = false;
      Object.assign(copy.encounter, { order, turn: order.indexOf(enemy) });
    });
    const next = applyOption(withDice(state, [20, 18]), legalOptions(state).find(({ id }) => id === `attack:${attack}:${rogue}`)).state;
    assert.equal(observe(next, 'left').asked.kind, 'uncanny_dodge');
    return KINDS.map((tactics) => decide(next, profiles, tactics).id);
  };
  assert.deepEqual(asked('raven', 'Beak', ['raven', 'ogre', rogue]), ['decline', 'decline']);
  assert.deepEqual(asked('raven', 'Beak', ['ogre', 'raven', rogue]), ['use', 'use']);
  assert.deepEqual(asked('ogre', 'Greatclub', ['ogre', 'raven', rogue]), ['use', 'use']);
});

test('whoever would counter a spell can\'t tell a cantrip from another one (D78), and lets it pass when told', () => {
  const answer = (knows) => {
    const state = onTurnOf(fight([`${wizard} C5`], ['mage H5']), wizard, (copy) => {
      copy.profiles.mage = 'cunning-mastermind';
      copy.settings['counterspell.knows'] = knows;
    });
    const asked = applyOption(state, legalOptions(state).find(({ id }) => id === 'spell:fire-bolt:mage')).state;
    return KINDS.map((tactics) => decide(asked, profiles, tactics).id);
  };
  assert.deepEqual(answer('unknown'), ['use', 'use']);
  assert.deepEqual(answer('known'), ['decline', 'decline']);
});
