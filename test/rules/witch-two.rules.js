// Witch 2.0, against Allen's draft of 31 December 2026 ("Witch 2.0 (draft rules)"). Each test is about
// something that differs from the witch of Version 4, which has tests of its own.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { blockOf, legalOptions, observe, viewOf, whyNot } from '../../src/rules/fight.js';
import { doseOf } from '../../src/rules/more-options.js';
import { content } from './arena.js';
import { hero } from './heroes.js';
import { at, FAIL, find, has, ids, later, lost, MAKE, only, scene, take, tough, until } from './spell-scenes.js';

const { catalog } = content;
const witch = (tradition, level, ...wanted) => hero('witch-2', level, { wanted: [tradition, 'evil-eye', ...wanted], name: ['two', tradition, level, ...wanted].join('-') });
const seer = (...args) => witch('seer-2', ...args);
const malefic = (...args) => witch('malefic-witch-2', ...args);
const cauldron = (...args) => witch('cauldron-witch-2', ...args);
const sheetOf = (state, who) => engine.computePlaySheet(state.characters[who].build, state.characters[who].state, catalog);
const leftOf = (state, who, key) => {
  const { max, spent } = sheetOf(state, who).play.uses.find((x) => x.key === `witch-2:${key}`);
  return max - spent;
};
const PET = 'witch-2-crann';
/** A witch at C3, with her familiar in the corner unless it is moved. */
const facing = (who, enemies, change = () => {}, allies = []) => scene([`${who} C3`, ...allies], enemies, who, (copy, get) => {
  pet(copy).position = { x: 0, y: 11 };
  tough(...enemies.map((x) => x.split(' ')[0]))(copy, get);
  change(copy, get);
});
const pet = (state) => state.encounter.combatants.find(({ summon }) => summon?.source === 'witch-2:familiar-bond');
const mephitOf = (state) => state.encounter.combatants.find(({ summon, defeated }) => summon?.source === 'witch-2:boil-over' && !defeated);
const curse = (state, who, name, target, options = { dice: [FAIL, FAIL] }) => take(later(state, who), `feature:witch-2:${name}:${target}`, options);
const COMMAND = 'feature:witch-2:command-familiar';
const fights = (state) => legalOptions(state).filter(({ action }) => ['attack', 'cast', 'save_action', 'ready', 'help'].includes(action.type));
const using = (name, id = 'use:reaction') => {
  let done = false;
  return (option, { encounter: { pending } }) => {
    if (done || !pending?.about?.feature?.startsWith(name) || option.id !== id) return false;
    done = true;
    return true;
  };
};
const asks = (state, id, name, options = {}) => {
  let asked = false;
  take(state, id, { ...options, yes: (_, { encounter: { pending } }) => { asked ||= !!pending?.about?.feature?.startsWith(name); return false; } });
  return asked;
};
/** Every damage roll with its bonus, such as "1d6+3 necrotic". */
const formulasOf = (events) => only(events, 'damage').flatMap(({ parts }) => parts.map(({ formula, mods = [], type }) => {
  const bonus = mods.reduce((sum, { value }) => sum + value, 0);
  return `${formula}${bonus ? `+${bonus}` : ''} ${type}`;
}));
const holding = (who, items) => (copy) => {
  const { inventory } = copy.characters[who].state;
  items.forEach((item, n) => inventory.push({ ...inventory[0], id: `brew-${n}`, item, variant: null, base: null, qty: 1, equipped: false }));
};
const mace = (who) => `attack:Mace:${who}`;
const HIT = [20, 19];

// --- Curses ---------------------------------------------------------------------------------------

test('Curse Points: one more than her Proficiency Bonus, and two more for a Malefic Witch', () => {
  for (const level of [2, 5, 9, 13, 17]) {
    const pb = engine.computeSheet(content.characters.get(seer(level)), catalog).proficiency_bonus;
    const most = (who) => leftOf(facing(who, ['tough H3']), who, 'curse-points');
    assert.deepEqual([most(seer(level)), most(malefic(level))], [pb + 1, pb + 3], `level ${level}`);
  }
});

test('a curse point is spent even when the save succeeds, and the curse can be tried again', () => {
  const who = seer(3);
  const start = facing(who, ['tough H3']);
  const before = leftOf(start, who, 'curse-points');
  const { state } = curse(start, who, 'evil-eye', 'tough', { dice: [MAKE] });
  assert.ok(!has(state, 'tough', 'evil-eye'));
  assert.equal(leftOf(state, who, 'curse-points'), before - 1);
  assert.ok(ids(later(state, who)).includes('feature:witch-2:evil-eye:tough'));
});

test('a new curse takes the place of the old one; a Malefic Witch stacks two, and three from level 10', () => {
  for (const [who, most] of [[hero('witch-2', 3, { wanted: ['seer-2', 'evil-eye', 'heavy-limbs'], name: 'two-curses' }), 1], [malefic(4), 2], [malefic(10), 3]]) {
    let state = facing(who, ['tough H3']);
    const on = () => new Set(state.encounter.effects.filter(({ target, source }) => target === 'tough' && source === who).map(({ label }) => label));
    const names = ['evil-eye', 'heavy-limbs', ...(most > 1 ? ['witchs-brand', 'stolen-voice'] : [])];
    for (const [i, name] of names.entries()) {
      ({ state } = curse(state, who, name, 'tough'));
      assert.equal(on().size, Math.min(most, i + 1), `${who}, ${name}`);
      assert.ok(has(state, 'tough', name), `${who}, the new one: ${name}`);
    }
    assert.ok(!has(state, 'tough', 'evil-eye'), 'the oldest is gone');
  }
});

test('Malign Bite: from level 5, 2d8 plus her Proficiency Bonus when the curse lands, 3d8 from level 14', () => {
  const bite = (level) => formulasOf(curse(facing(malefic(level), ['tough H3']), malefic(level), 'evil-eye', 'tough').events);
  assert.deepEqual([4, 5, 14].map((level) => bite(level)), [[], ['2d8+3 necrotic'], ['3d8+5 necrotic']]);
});

test("Festering Hex: at the end of each of its turns, by her level, and the first time without a save", () => {
  for (const [level, formula] of [[3, '1d6+2 necrotic'], [5, '1d8+3 necrotic'], [11, '1d10+4 necrotic'], [17, '1d12+6 necrotic']]) {
    const who = malefic(level);
    const { state } = curse(facing(who, ['tough H9']), who, 'festering-hex', 'tough');
    const first = take(later(state, 'tough'), 'end-turn');
    assert.deepEqual([only(first.events, 'save').length, formulasOf(first.events)], [0, [formula]], `level ${level}`);
    const fails = take(later(first.state, 'tough'), 'end-turn', { dice: [[20, 1], [20, 1]] });
    assert.deepEqual(formulasOf(fails.events), [formula], `level ${level}, the same die again`);
    const saves = take(later(first.state, 'tough'), 'end-turn', { dice: [[20, 20], [20, 20]] });
    assert.deepEqual([formulasOf(saves.events), has(saves.state, 'tough', 'festering-hex')], [[], false], `level ${level}, a save ends it first`);
  }
});

// --- The familiar -----------------------------------------------------------------------------------

test('the familiar only Dodges and moves without a command, at every level, and then only Ill-Wishing', () => {
  for (const level of [1, 4, 5, 11, 17]) {
    const who = seer(level);
    const start = facing(who, ['tough H3'], (copy) => { pet(copy).position = { x: 6, y: 2 }; });
    const { id } = pet(start);
    assert.deepEqual(fights(later(start, id)).map((x) => x.id), [], `level ${level}`);
    assert.ok(legalOptions(later(start, id)).some(({ action }) => action.type === 'dodge'));
    const { state } = take(start, `${COMMAND}:${id}`);
    assert.equal(at(state, who).used.bonus_action, true);
    const told = later(state, id);
    assert.deepEqual([...new Set(fights(told).map(({ action }) => action.attack))], ['Ill-Wishing'], `level ${level}`);
    assert.deepEqual(fights(later(take(told, 'end-turn').state, id)).length, 0, 'for one turn');
  }
});

test('from level 5 a curse sends the familiar at that creature, whether or not it lands', () => {
  for (const level of [4, 5]) for (const dice of [FAIL, MAKE]) {
    const who = seer(level);
    const start = facing(who, ['tough H3', 'ogre H5'], (copy) => { pet(copy).position = { x: 6, y: 3 }; });
    const { state } = curse(start, who, 'evil-eye', 'tough', { dice: [dice] });
    const targets = fights(later(state, pet(state).id)).map((x) => x.target);
    assert.deepEqual(targets, level === 5 ? ['tough'] : [], `level ${level}, ${dice}`);
  }
});

test('Ill-Wishing is 1d6, 2d6, 3d6 and 4d6 Necrotic by her level, and the familiar has no spells', () => {
  const dice = [4, 5, 11, 17].map((level) => {
    const state = facing(seer(level), ['tough H3']);
    const block = blockOf(state, pet(state));
    assert.ok(!block.actions.some(({ casts }) => casts), `level ${level}`);
    return block.actions.find(({ name }) => name === 'Ill-Wishing').attack.damage[0].dice;
  });
  assert.deepEqual(dice, ['1d6', '2d6', '3d6', '4d6']);
});

// --- The Cauldron Witch -----------------------------------------------------------------------------

const boiling = (level, change = () => {}) => {
  const who = cauldron(level);
  const start = facing(who, ['tough H3', 'ogre H5'], (copy, get) => {
    holding(who, ['smoke-pot', 'vigor-broth', 'healing-draught'])(copy);
    change(copy, get);
  }, ['fighter A1']);
  const option = legalOptions(start).find(({ action }) => action.feature === 'witch-2:boil-over');
  const { state, events } = take(start, option);
  return { who, start, state, events };
};

test('Boil Over: one mephit at a time, which has its command for the turn it comes up', () => {
  const { who, state } = boiling(5);
  const mephit = mephitOf(state);
  assert.equal(at(state, who).used.bonus_action, true);
  const fresh = until(state, mephit.id).state;
  assert.ok(fights(fresh).some(({ action }) => action.type === 'save_action'), 'its breath');
  const over = take(fresh, 'end-turn').state;
  assert.equal(fights(later(over, mephit.id)).length, 0, 'then it waits');
  const again = later(over, who);
  assert.deepEqual(legalOptions(again).filter(({ id }) => id.startsWith(COMMAND)).map(({ target }) => target).sort(), [mephit.id, pet(over).id].sort());
  const told = take(again, `${COMMAND}:${mephit.id}`).state;
  assert.ok(fights(later(told, mephit.id, (_, get) => { get(mephit.id).position = { x: 6, y: 3 }; })).some(({ action }) => action.attack === 'Claw'));
  assert.equal(fights(later(told, pet(told).id)).length, 0, 'only the one she commands');
  const next = take(again, legalOptions(again).find(({ action }) => action.feature === 'witch-2:boil-over'));
  assert.equal(next.state.encounter.combatants.filter(({ summon, defeated }) => summon?.source === 'witch-2:boil-over' && !defeated).length, 1);
  assert.ok(!next.events.some((event) => JSON.stringify(event).includes('Death Burst')), 'without its Death Burst');
});

test('a mephit that goes along with a curse attacks only the cursed creature', () => {
  const { who, state } = boiling(5);
  const mephit = mephitOf(state);
  const over = take(until(state, mephit.id).state, 'end-turn').state;
  const near = later(over, who, (_, get) => { get(mephit.id).position = { x: 6, y: 3 }; });
  const { state: laid } = take(near, 'feature:witch-2:evil-eye:tough', { dice: [FAIL], change: { commands: mephit.id } });
  const claws = fights(later(laid, mephit.id)).filter(({ action }) => action.attack === 'Claw');
  assert.deepEqual(claws.map(({ target }) => target), ['tough']);
});

test('the mephit is stronger at levels 6, 10 and 14', () => {
  const seen = [5, 6, 10, 14].map((level) => {
    const { who, state } = boiling(level);
    const mephit = mephitOf(state);
    const { max_hp: hp, attacks, attacks_per_action: claws } = viewOf(state, mephit.id);
    const claw = attacks.find(({ name }) => name === 'Claw');
    return { hp, hers: claw.attack_bonus === viewOf(state, who).spellcasting[0].attack_bonus, bonus: claw.damage_parts[0].bonus, claws };
  });
  const [, , ten, fourteen] = seen;
  assert.deepEqual(seen.map(({ hp }) => hp), [21, 27, 31, 35]);
  assert.deepEqual(seen.map(({ hers }) => hers), [false, true, true, true]);
  assert.deepEqual([ten.bonus, fourteen.bonus], [5, 6]);
  assert.deepEqual(seen.map(({ claws }) => claws), [1, 1, 1, 2]);
});

test('Good Measure: her Wisdom modifier on top of what her support brews give, and the brew save DC is 11 + PB', () => {
  for (const level of [3, 9]) {
    const [mine, hers] = [cauldron(level), seer(level)].map((who) => {
      const state = facing(who, ['tough H3'], holding(who, ['vigor-broth', 'healing-draught', 'sleep-dust']));
      return { state, who };
    });
    const { proficiency_bonus: pb, modifiers: { wis } } = sheetOf(mine.state, mine.who);
    assert.equal(doseOf(mine.state, at(mine.state, mine.who), 'sleep-dust').throws.dc, 11 + pb);
    if (level < 5) assert.equal(doseOf(mine.state, at(mine.state, mine.who), 'vigor-broth').temp_hp - doseOf(hers.state, at(hers.state, hers.who), 'vigor-broth').temp_hp, wis);
    const healed = ({ state, who }) => {
      const low = later(state, who, (copy, get) => { copy.characters[who].state.hp.current = 1; });
      const before = viewOf(low, who).hp;
      return viewOf(take(low, `feature:use_item:healing-draught:${who}`).state, who).hp - before;
    };
    if (ids(mine.state).includes(`feature:use_item:healing-draught:${mine.who}`)) assert.ok(healed(mine) > 0);
  }
});

// --- Charms -----------------------------------------------------------------------------------------

const keeper = (charm, level = 17) => seer(level, charm);
const set = (charm, foes, turn, change = () => {}, friends = []) => {
  const who = keeper(charm);
  return [who, scene([`${who} C3`, ...friends], foes, turn ?? who, (copy, get) => {
    pet(copy).position = { x: 0, y: 11 };
    for (const c of copy.encounter.combatants) if (c.character === null && c !== pet(copy)) c.hp = 300;
    change(copy, get);
  })];
};

test('Puppet Thread: 10 off an attack roll that hits, which misses only when that is enough', () => {
  const [, start] = set('puppet-thread', ['ogre D3'], 'ogre', undefined, ['fighter C5']);
  const bonus = viewOf(start, 'ogre').attacks.find(({ name }) => name === 'Greatclub').attack_bonus;
  const ac = viewOf(start, 'fighter').armor_class;
  // One that only just hits, and a natural 20.
  for (const face of [ac - bonus, 20]) {
    const { events } = take(start, 'attack:Greatclub:fighter', { dice: [[20, face], FAIL], yes: using('Puppet Thread') });
    assert.equal(lost(events, 'fighter') === 0, face !== 20, `a ${face}`);
    assert.ok(only(events, 'save').some(({ who: saves, cause }) => cause === 'Puppet Thread' && saves === 'ogre'), 'and the attacker saves against 3d10 Psychic damage');
  }
});

test('Puppet Thread answers the attack roll of a spell in the same way', () => {
  const who = keeper('puppet-thread');
  const mage = hero('sorcerer', 5, { wanted: ['fire-bolt'], name: 'bolter' });
  const start = scene([`${who} C3`, 'fighter E3'], [`${mage} H3`], mage, (copy) => { pet(copy).position = { x: 0, y: 11 }; });
  const { attack_bonus: bonus } = viewOf(start, mage).spellcasting[0];
  const ac = viewOf(start, 'fighter').armor_class;
  for (const face of [ac - bonus + 1, 20]) {
    const { events } = take(start, 'spell:fire-bolt:fighter', { dice: [[20, face], FAIL], yes: using('Puppet Thread') });
    assert.equal(lost(events, 'fighter') === 0, face !== 20, `a ${face}`);
    assert.ok(only(events, 'save').some(({ who: saves, cause }) => cause === 'Puppet Thread' && saves === mage), `a ${face}`);
  }
});

test("Corn Dolly: only damage that would take someone to 0 Hit Points, which leaves 1, and no more after that", () => {
  const low = (hp) => (copy) => { copy.characters.fighter.state.hp.current = hp; };
  const [, well] = set('corn-dolly', ['tough D3'], 'tough', low(8), ['fighter E3']);
  assert.ok(!asks(well, mace('fighter'), 'Corn Dolly', { dice: [HIT, [6, 1]] }));
  const [, start] = set('corn-dolly', ['tough D3'], 'tough', low(3), ['fighter E3']);
  const { state } = take(start, mace('fighter'), { dice: [HIT, [6, 6]], yes: using('Corn Dolly') });
  assert.equal(viewOf(state, 'fighter').hp, 1);
  const { state: after } = take(later(state, 'tough'), mace('fighter'), { dice: [HIT, [6, 6]] });
  assert.equal(viewOf(after, 'fighter').hp, 0);
});

test("Witch's Ladder: only a reroll", () => {
  const [who, start] = set('witchs-ladder', ['tough H3']);
  const offered = new Set();
  take(start, 'feature:witch-2:evil-eye:tough', { dice: [MAKE], yes: (option, { encounter: { pending } }) => {
    if (pending?.about?.feature === "Witch's Ladder") offered.add(option.id);
    return false;
  } });
  assert.ok([...offered].some((id) => id.endsWith(':reroll')), who);
  assert.ok(![...offered].some((id) => id.endsWith(':fail')));
});

test('Rekindling: four times her witch level', () => {
  const [who, start] = set('rekindling', ['tough D3'], 'tough', (copy) => { copy.characters[keeper('rekindling')].state.hp.current = 20; });
  const { state } = take(start, mace(who), { dice: [HIT, [6, 1]], yes: using('Rekindling') });
  const { hp, max_hp: max } = viewOf(state, who);
  assert.ok(hp > 20 + 40 && hp <= Math.min(max, 20 + 68), `${hp} of ${max}`);
});

// --- The Seer and the Malefic Witch at level 10 ------------------------------------------------------

test('Curse Burst: one Constitution save for each enemy within 10 feet, 1d6 + 4 for each curse', () => {
  const who = malefic(10);
  let state = facing(who, ['bandit H3', 'tough H4', 'ogre H9']);
  for (const name of ['evil-eye', 'heavy-limbs']) ({ state } = curse(state, who, name, 'bandit'));
  const dying = later(state, who, (_, get) => { get('bandit').hp = 1; get(who).position = { x: 6, y: 2 }; });
  const strike = legalOptions(dying).find(({ action, target }) => action.type === 'attack' && target === 'bandit');
  const { events } = take(dying, strike, { dice: [HIT, HIT] });
  assert.deepEqual(only(events, 'save').filter(({ ability }) => ability === 'con').map((x) => x.who), ['tough']);
  assert.ok(formulasOf(events).includes('2d6+8 necrotic'), formulasOf(events).join());
});

// --- What the exploit test closed (Allen, 1 January 2027) -----------------------------------------

/** Someone Invisible until it attacks, deals damage or casts a spell, and warded by Sanctuary's rule too. */
const unseen = (who) => (copy) => {
  copy.encounter.effects.push({ id: 'unseen', target: who, condition: 'invisible', label: 'Invisibility', source: null, ends_on: ['acting'] });
  copy.characters[who].state.conditions.push('invisible');
};
const stillUnseen = ({ encounter }) => encounter.effects.some(({ id }) => id === 'unseen');

test('Curse Points go by witch level, and not by the whole Proficiency Bonus', () => {
  const dip = (tradition) => {
    let build = content.characters.get(hero('cleric', 18));
    const { builder } = engine;
    const complete = (made) => {
      for (;;) {
        const found = engine.resolve(made, catalog);
        const open = found.choices.find((c) => c.fixed === null && found.selected(c).length < found.required(c));
        if (!open) return made;
        const picked = found.selected(open);
        const free = found.options(open).filter((o) => !o.unavailable && !picked.includes(o.id));
        made = builder.setChoice(made, catalog, open.key, [...picked, (free.find(({ id }) => id === tradition) ?? free[0]).id]).build;
      }
    };
    for (let i = 0; i < 2; i++) build = complete(builder.levelUp(build, catalog, 'witch-2').build);
    const sheet = engine.computePlaySheet(build, engine.createState(build, catalog), catalog);
    assert.equal(sheet.proficiency_bonus, 6);
    return sheet.play.uses.find(({ key }) => key === 'witch-2:curse-points').max;
  };
  assert.deepEqual([dip('seer-2'), dip('malefic-witch-2')], [3, 5]);
});

test('laying a curse or giving a command ends Invisibility, whether or not the curse takes hold', () => {
  const who = seer(3);
  const start = facing(who, ['tough H3'], unseen(who));
  for (const die of [FAIL, MAKE]) assert.ok(!stillUnseen(curse(start, who, 'evil-eye', 'tough', { dice: [die] }).state), `a ${die}`);
  assert.ok(!stillUnseen(take(start, `${COMMAND}:${pet(start).id}`).state));
  const dodges = take(start, 'action:dodge').state;
  assert.ok(stillUnseen(dodges), 'anything else does not');
});

test('throwing an offensive brew ends the Invisibility of whoever throws it, also without damage; drinking one does not', () => {
  const who = seer(3);
  for (const [brew, kept] of [['witchfire-flask', false], ['smoke-pot', false], ['healing-draught', true]]) {
    const start = facing(who, ['tough H3'], (copy) => { holding(who, [brew])(copy); unseen(who)(copy); });
    const { state } = take(start, legalOptions(start).find(({ action }) => action.item === brew), { dice: [FAIL] });
    assert.equal(stillUnseen(state), kept, brew);
  }
});

test('an offensive brew takes the Magic action: no Fast Hands and no Action Surge', () => {
  const who = seer(3);
  const thrown = (user, prepare = (state) => state) => {
    const start = prepare(scene([`${who} C3`, `${user} D3`], ['tough H3'], user, (copy, get) => {
      tough('tough')(copy, get);
      pet(copy).position = { x: 0, y: 11 };
      holding(user, ['witchfire-flask'])(copy);
    }));
    return [...new Set(legalOptions(start).filter(({ action }) => action.item === 'witchfire-flask').map(({ cost }) => cost))];
  };
  assert.deepEqual(thrown(hero('rogue', 3, { wanted: ['thief'], name: 'two-thief' })), ['action']);
  assert.deepEqual(thrown(hero('fighter', 5)), ['action']);
  assert.deepEqual(thrown(hero('fighter', 5), (state) => take(take(state, 'action:dodge').state, 'feature:fighter:action-surge').state), []);
});

test('a familiar or a summoned creature can use no brew', () => {
  const who = seer(3);
  const other = hero('witch', 3);
  // The familiar of a Version 4 witch does as it likes on its turn, but these are not brews for it.
  const state = scene([`${who} C3`, `${other} C5`], ['tough H3'], 'crann', (copy, get) => {
    tough('tough')(copy, get);
    get('crann').items = [{ id: 'brew-9', item: 'healing-draught', variant: null, base: null, qty: 1, equipped: false }, { id: 'brew-8', item: 'witchfire-flask', variant: null, base: null, qty: 1, equipped: false }];
  });
  const why = (action) => whyNot(state, { action: { type: 'use_item', id: 'crann', ...action } }).join();
  assert.match(why({ item: 'healing-draught' }), /can't use a brew/);
  assert.match(why({ item: 'witchfire-flask', area: { point: { x: 7.5, y: 2.5 } } }), /can't use a brew/);
});

test('Poppet: only a creature she can see within 60 feet, Paralyzed until the end of the current turn', () => {
  const who = seer(9, 'poppet');
  const hit = (change = () => {}) => later(curse(facing(who, ['tough E3'], () => {}, ['fighter E4']), who, 'evil-eye', 'tough').state, 'tough', (copy, get) => { get('tough').saves = { wis: -20 }; change(copy, get); });
  const near = hit();
  assert.ok(asks(near, mace('fighter'), 'Poppet', { dice: [HIT, HIT] }));
  assert.ok(!asks(hit((copy, get) => { get(who).position = { x: 19, y: 11 }; }), mace('fighter'), 'Poppet', { dice: [HIT, HIT] }), 'too far away');
  assert.ok(!asks(hit((copy) => { copy.characters[who].state.conditions.push('blinded'); }), mace('fighter'), 'Poppet', { dice: [HIT, HIT] }), 'blinded');
  const held = [1, 2, 3, 4, 5, 6, 7, 8].map((face) => take(near, mace('fighter'), { dice: [HIT, HIT, [6, 2], [8, face]], yes: using('Poppet') }).state).find((state) => has(state, 'tough', 'paralyzed'));
  assert.ok(held);
  assert.ok(!has(take(held, 'end-turn').state, 'tough', 'paralyzed'));
});

test('the tactics see whom she would send at each creature, and that her servants wait', () => {
  const who = malefic(5);
  const state = facing(who, ['tough H3'], (copy) => { pet(copy).position = { x: 5, y: 3 }; });
  const view = observe(state, at(state, who).side);
  const { does } = view.can.find(({ action }) => action.feature === 'witch-2:evil-eye');
  assert.deepEqual([does.sends.tough.id, does.sends.tough.near], [pet(state).id, true]);
  const me = view.creatures.find(({ id }) => id === who);
  assert.deepEqual([me.servants.map(({ id }) => id), me.mends], [[pet(state).id], 20]);
  assert.equal(view.creatures.find(({ id }) => id === pet(state).id).commanded, true);
  assert.ok(find(state, `${COMMAND}:${pet(state).id}`));
  assert.ok(until(state, 'tough').state);
});
