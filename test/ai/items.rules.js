// Test positions for magic items: what a careful player would do with them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { changed, withDice } from '../rules/arena.js';
import { hero, mage } from '../rules/heroes.js';
import { carrying, nextTurn, optionsOf, use } from '../rules/items.js';

/** What the computer does in this creature's turn, by the ids of its options. */
function turnOf(state, id = 'fighter') {
  const did = [];
  let now = state;
  for (let n = 0; n < 20 && !now.over; n++) {
    const next = decide(now);
    const isAnswer = ['reaction', 'choice'].includes(next.kind);
    if (next.who !== id && !isAnswer) break;
    if (!isAnswer) did.push(next.id);
    now = applyOption(now, next).state;
  }
  return did;
}
const withHp = (id, hp) => (copy, get) => {
  if (copy.characters[id]) copy.characters[id].state.hp.current = hp;
  else get(id).hp = hp;
};
const at = (did, start) => did.findIndex((id) => id.startsWith(start));
/** The first comes before the second, and both are done. */
const inOrder = (did, first, second) => assert.ok(at(did, first) >= 0 && at(did, first) < at(did, second), did.join(' | '));
const never = (did, start) => assert.equal(at(did, start), -1, did.join(' | '));
const surely = (did, start) => assert.ok(at(did, start) >= 0, did.join(' | '));

test('a Flame Tongue is lit before the attack, by characters and by creatures', () => {
  inOrder(turnOf(carrying({ 'flame-tongue': 1 }, { foe: 'ogre D3, ogre D5' })), 'item:flame-tongue', 'attack:Flame Tongue');
  inOrder(turnOf(carrying({ 'flame-tongue': 1 }, { who: 'ogre', foe: 'fighter E3' }), 'ogre'), 'item:flame-tongue', 'attack:');
});

test('a Fireball bead goes into a group, and not at a friend or a single Bandit', () => {
  surely(turnOf(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'bandit J3, bandit K3, bandit J4, bandit K4, tough K5' })), 'item:necklace');
  never(turnOf(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'bandit J3, bandit K3', friends: 'cleric J4, ranger K4' })), 'item:necklace');
  never(turnOf(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'bandit D3' })), 'item:necklace');
  // One Tough is worth a bead, because all of its damage counts.
  surely(turnOf(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'tough J3' })), 'item:necklace');
  never(turnOf(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'bandit J3' })), 'item:necklace');
});

test('a potion for the attacks is drunk before them, and only one of each', () => {
  for (const item of ['potion-of-speed', 'potion-of-giant-strength:storm']) {
    const did = turnOf(carrying({ [item]: 3 }, { foe: 'ogre D3, ogre D5' }));
    inOrder(did, 'item:potion', 'attack:');
    assert.equal(did.filter((id) => id.startsWith('item:potion')).length, 1, item);
  }
  const drunk = carrying({ 'potion-of-speed': 3 }, { foe: 'ogre D3, ogre D5' });
  let now = drunk;
  let drinks = 0;
  for (let n = 0; n < 60 && !now.over && now.encounter.round < 4; n++) {
    const next = decide(now);
    if (next.id.startsWith('item:potion')) drinks += 1;
    now = applyOption(now, next).state;
  }
  assert.equal(drinks, 1, 'its effect goes on');
});

test('healing potions wait until someone is hurt, and go first to a friend who is down', () => {
  const potion = { 'potion-of-healing-superior': 1 };
  never(turnOf(carrying(potion)), 'feature:potion');
  surely(turnOf(carrying(potion, { foe: 'ogre D3, ogre D5', change: withHp('fighter', 4) })), 'feature:potion-of-healing-superior:fighter');
  surely(turnOf(carrying(potion, { foe: 'ogre F3', friends: 'cleric C4', change: withHp('cleric', 0) })), 'feature:potion-of-healing-superior:cleric');
  surely(turnOf(carrying({ 'potion-of-healing': 2 }, { who: 'bandit-captain', foe: 'fighter D3', change: withHp('bandit-captain', 8) }), 'bandit-captain'), 'feature:potion-of-healing:bandit-captain');
});

test('an Elixir of Health is for someone it can cure, before the attack', () => {
  const change = (copy) => { copy.characters.fighter.state.conditions = ['poisoned']; };
  inOrder(turnOf(carrying({ 'elixir-of-health': 1 }, { change })), 'item:elixir', 'attack:');
  never(turnOf(carrying({ 'elixir-of-health': 1 })), 'item:elixir');
});

test('a Potion of Resistance is only drunk against that kind of damage', () => {
  never(turnOf(carrying({ 'potion-of-resistance:fire': 1 })), 'item:potion');
});

test('a Dragon Slayer goes for the Dragon', () => {
  surely(turnOf(carrying({ 'dragon-slayer': 1 }, { foe: 'ogre D3, black-dragon-wyrmling D5' })), 'attack:Dragon Slayer (Greatsword):black-dragon-wyrmling');
});

test('helpers are called early: a djinni and an elemental', () => {
  surely(turnOf(carrying({ 'ring-of-djinni-summoning': 1 }, { foe: 'ogre H3, ogre H5' })), 'item:ring-of-djinni-summoning');
  surely(turnOf(carrying({ 'elemental-gem:fire': 1 }, { foe: 'ogre H3, ogre H5' })), 'item:elemental-gem');
});

test('protection is used in time: Animated Shield and Armor of Invulnerability', () => {
  surely(turnOf(carrying({ 'animated-shield': 1 })), 'item:animated-shield');
  surely(turnOf(carrying({ 'armor-of-invulnerability': 1 }, { foe: 'ogre D3, ogre D5' })), 'item:armor-of-invulnerability');
});

test('an Oathbow marks its enemy before the first arrow', () => {
  inOrder(turnOf(carrying({ oathbow: 1 }, { who: 'ranger', foe: 'ogre H3, bandit J5' }), 'ranger'), 'item:oathbow', 'attack:Oathbow');
});

test('nobody throws Dust of Sneezing and Choking at their own feet, or takes off in front of a grounded enemy', () => {
  never(turnOf(carrying({ 'dust-of-sneezing-and-choking': 1 })), 'item:dust');
  never(turnOf(carrying({ 'winged-boots': 1 })), 'item:winged');
});

// --- charges against spell slots (P46) ---------------------------------------------------------------

/** What a Wizard with a Wand of Fireballs that has so many charges left casts, and how many it spends. */
function casts(charges, foe) {
  const who = 'comparison-wizard';
  const change = (copy) => { copy.characters[who].state.inventory.find((x) => x.item === 'wand-of-fireballs').charges_spent = 7 - charges; };
  let now = carrying({ 'wand-of-fireballs': 1 }, { who, foe, change });
  for (let n = 0; n < 20; n++) {
    const next = decide(now);
    if (next.who !== who) break;
    if (['item', 'spell'].includes(next.kind)) return next.kind === 'item' ? next.action.charges : next.id.split(':')[1];
    now = applyOption(now, next).state;
  }
  return null;
}

test('a Wizard weighs a wand\'s charges against its own spell slots', () => {
  const bandits = 'bandit J3, bandit K3, bandit J4, bandit K4';
  // A charge comes back with the dawn, and gives a better spell than the Wizard's best slot.
  assert.equal(casts(7, bandits), 1);
  // The last charge may cost it the wand. A slot is enough for Bandits, but not for Ogres.
  assert.equal(casts(1, bandits), 'shatter');
  assert.equal(casts(1, 'ogre J3, ogre J5'), 1);
});

test('more charges only go into enemies that are worth them, and none into one Bandit', () => {
  assert.equal(casts(7, 'ogre J3, ogre L3, ogre J5, ogre L5'), 3);
  assert.equal(casts(7, 'tough J3'), 1);
  assert.equal(casts(7, 'bandit J3'), 'magic-missile');
});

test('a staff\'s power goes into a hit on someone who is still standing after it, and no charge into one who falls anyway', () => {
  const spent = (hp) => {
    let now = carrying({ 'staff-of-striking': 1 }, { foe: 'ogre D3', change: withHp('ogre', hp) });
    for (let n = 0; n < 20 && !now.over; n++) {
      const next = decide(now);
      if (next.who !== 'fighter') break;
      now = applyOption(now, next).state;
    }
    return now.characters.fighter.state.inventory.find((x) => x.item === 'staff-of-striking').charges_spent;
  };
  assert.ok(spent(68) >= 3);
  assert.equal(spent(4), 0);
});

// --- from the review of the wands, staffs, rods and scrolls (P46) ------------------------------------

const itemOf = (state, who, id) => state.characters[who].state.inventory.find((x) => x.item === id);
const spends = (who, id, spent) => (copy) => { copy.characters[who].state.inventory.find((x) => x.item === id).charges_spent = spent; };

/** Whether the computer says yes to the first question of this kind, after `option` is taken. */
function answers(state, option, kind) {
  let now = applyOption(state, option).state;
  for (let n = 0; n < 12; n++) {
    const asked = legalOptions(now);
    if (!['reaction', 'choice'].includes(asked[0]?.kind)) return null;
    const next = decide(now);
    if (now.encounter.pending?.decision?.kind === kind || asked[0].label.includes(kind)) return next.id !== 'decline';
    now = applyOption(now, next).state;
  }
  return null;
}

test('Thunderclap is weighed against the friend it would catch (page 247: every creature in the Emanation)', () => {
  const clap = (foe, hp) => turnOf(carrying({ 'staff-of-thunder-and-lightning': 1 }, { foe, friends: 'cleric C2', change: (copy) => {
    copy.characters.cleric.state.hp.current = hp ?? copy.characters.cleric.state.hp.current;
    itemOf(copy, 'fighter', 'staff-of-thunder-and-lightning').powers_spent = { 'lightning-strike': 1 };
  } }));
  const CLAP = 'item:staff-of-thunder-and-lightning:thunderclap';
  surely(clap('bandit D3, bandit D4, bandit C4, bandit B4, bandit B3'), CLAP);
  never(clap('bandit D3, bandit D4'), CLAP);
  never(clap('bandit D3, bandit D4, bandit C4', 3), CLAP);
});

test('Reflect Enchantment is for a spell worth more than what its holder concentrates on', () => {
  const BIG = 'comparison-wizard';
  const cast = (holding) => {
    const state = carrying({ 'staff-of-charming': 1 }, { who: 'cleric', at: 'C3', foe: `${BIG} H3, ogre D3`, turn: BIG, change: (copy, get) => {
      if (!holding) return;
      copy.characters.cleric.state.concentration = 'Hold Monster';
      get('ogre').conditions = ['paralyzed'];
      copy.encounter.effects.push({ id: 'held', target: 'ogre', condition: 'paralyzed', source: 'cleric', label: 'Hold Monster', concentration: true, ends: null, repeat_save: { ability: 'wis', dc: 15, at: 'end' }, ends_on: [] });
    } });
    return answers(withDice(state, [20, 20]), optionsOf(state, 'spell:hold-person:cleric')[0], 'turn it back');
  };
  assert.equal(cast(false), true);
  assert.equal(cast(true), false);
});

test('the last charge of a Staff of Charming isn\'t spent on a cantrip, and neither is the day\'s one Resist Enchantment', () => {
  const mocker = mage(5, 'vicious-mockery');
  const state = (hp, spent = 0) => carrying({ 'staff-of-charming': 1 }, { who: 'cleric', foe: `${mocker} H3`, turn: mocker, change: (copy) => {
    copy.characters.cleric.state.hp.current = hp;
    copy.characters.cleric.state.heroic_inspiration = false;
    spends('cleric', 'staff-of-charming', spent)(copy);
  } });
  const mock = (now, die, kind) => answers(withDice(now, [20, die]), optionsOf(now, 'spell:vicious-mockery:cleric')[0], kind);
  assert.equal(mock(state(20), 1, 'into a success'), false);
  assert.equal(mock(state(2), 1, 'into a success'), true);
  assert.equal(mock(state(20, 9), 20, 'turn it back'), false);
});

test('Rod of Absorption keeps its holder\'s Reaction for something better than a cantrip', () => {
  const caster = mage(5, 'fire-bolt', 'hold-person');
  const absorbs = (spell, hp) => {
    const state = carrying({ 'rod-of-absorption': 1 }, { who: 'comparison-wizard', foe: `${caster} H3`, turn: caster, change: withHp('comparison-wizard', hp) });
    return answers(state, optionsOf(state, `spell:${spell}:comparison-wizard`)[0], 'Absorb it');
  };
  assert.equal(absorbs('fire-bolt', 20), false);
  assert.equal(absorbs('fire-bolt', 2), true);
  assert.equal(absorbs('hold-person', 20), true);
});

test('those whom a Rod of Rulership has Charmed are left alone while anyone else is standing', () => {
  const charmed = (foe) => {
    const state = carrying({ 'rod-of-rulership': 1 }, { who: 'cleric', at: 'A3', foe, friends: 'fighter C3' });
    const after = use(state, 'item:rod-of-rulership', [20, 1], [20, 20]).state;
    assert.deepEqual(after.encounter.effects.map(({ target }) => target), ['ogre']);
    return turnOf(nextTurn(after, 'fighter'));
  };
  never(charmed('ogre D3, bandit D5'), 'attack:Greatsword:ogre');
});

test('one\'s own slot goes before the last charge of a wand, and before a scroll', () => {
  // Its own save DC is 13, and the scroll's is 15.
  const who = hero('sorcerer', 5, { wanted: ['fireball'] });
  const ogres = 'ogre J3, ogre J5, ogre L4';
  const cast = (id, spent, change = () => {}) => turnOf(carrying({ [id]: 1 }, { who, foe: ogres, change: (copy) => {
    if (spent) spends(who, id, spent)(copy);
    change(copy);
  } }), who).find((x) => /fireball|spell-scroll/.test(x));
  assert.match(cast('wand-of-fireballs', 6), /^spell:fireball/);
  assert.match(cast('staff-of-fire', 7), /^spell:fireball/);
  assert.match(cast('spell-scroll:fireball', 0), /^spell:fireball/);
  assert.match(cast('wand-of-fireballs', 0), /^item:wand-of-fireballs/);
  // Without a slot for it the scroll is read.
  assert.match(cast('spell-scroll:fireball', 0, (copy) => { copy.characters[who].state.spell_slots_spent = [0, 0, 2]; }), /^item:spell-scroll/);
});

test('a scroll that may well fail is worth less than one that works', () => {
  const score = (level) => {
    const who = hero('wizard', level);
    const next = decide(carrying({ 'spell-scroll:meteor-swarm': 1 }, { who, foe: 'ogre J3, ogre J5, ogre L4' }));
    const all = [{ label: next.thinking.chosen, score: next.thinking.score }, ...next.thinking.next];
    return all.find(({ label }) => label.includes('Meteor Swarm'))?.score ?? 0;
  };
  assert.ok(score(5) < 0.6 * score(17), `${score(5)} and ${score(17)}`);
});

test('a Rod of Alertness is planted when several friends stand in its light', () => {
  const state = carrying({ 'rod-of-alertness': 1 }, { foe: 'ogre D4, ogre D2, ogre F3', friends: 'cleric B3, ranger B4, comparison-wizard B2', change: (copy) => {
    // Its attacks are used up, so only an item is left for Action Surge.
    copy.characters.fighter.state.inventory = copy.characters.fighter.state.inventory.filter((x) => x.item === 'rod-of-alertness');
  } });
  surely(turnOf(state), 'item:rod-of-alertness:aura');
});

test('the cloud of a Staff of Swarming Insects covers its holder, who goes on fighting in it, and never a friend', () => {
  const who = 'comparison-wizard';
  // One charge left would be too dear. Five are gone, so that Insect Plague is too.
  const change = (copy) => {
    spends(who, 'staff-of-swarming-insects', 7)(copy);
    copy.characters[who].state.spell_slots_spent = [4, 3, 3];
    copy.characters[who].state.hp.current = 9;
  };
  const CLOUD = 'item:staff-of-swarming-insects:cloud';
  const state = carrying({ 'staff-of-swarming-insects': 1 }, { who, foe: 'ogre J3, ogre J5', change });
  surely(turnOf(state, who), CLOUD);
  never(turnOf(carrying({ 'staff-of-swarming-insects': 1 }, { who, friends: 'fighter D3', foe: 'ogre J3, ogre J5', change }), who), CLOUD);
  const later = nextTurn(use(state, CLOUD).state, who);
  const did = turnOf(later, who);
  never(did, CLOUD);
  surely(did, 'spell:');
});

test('a snake that is about to die is called back, before the staff breaks, and a healthy one is not', () => {
  const state = nextTurn(use(carrying({ 'staff-of-the-python': 1 }, { who: 'cleric', foe: 'ogre F3', friends: 'fighter D5' }), 'item:staff-of-the-python:snake').state, 'cleric');
  const snake = state.encounter.combatants.find(({ summon }) => summon).id;
  const BACK = 'item:staff-of-the-python:staff';
  assert.equal(turnOf(changed(state, withHp(snake, 1)), 'cleric')[0], BACK);
  never(turnOf(state, 'cleric'), BACK);
});

test('Rod of Lordly Might: the blade for most, the axe against those who shrug off fire, and the spear for what flies', () => {
  const NAME = 'item:rod-of-lordly-might';
  const only = (copy) => { copy.characters.fighter.state.inventory = copy.characters.fighter.state.inventory.filter((x) => x.item === 'rod-of-lordly-might'); };
  const state = (foe, change = () => {}) => carrying({ 'rod-of-lordly-might': 1 }, { foe, change: (copy, get) => { only(copy); change(copy, get); } });
  surely(turnOf(state('ogre D3')), `${NAME}:blade`);
  const fireproof = turnOf(state('azer-sentinel D3', (copy) => { copy.learnt.left['azer-sentinel'] = { damage: 5, acAbove: null, acAtMost: null, whole: 5, bloodiedAt: null, dealt: 0, deals: {}, spells: false, shrugs: ['fire'] }; }));
  surely(fireproof, `${NAME}:axe`);
  const flying = turnOf(state('harpy E3', (_, get) => { get('harpy').altitude = 20; }));
  inOrder(flying, `${NAME}:spear`, 'attack:Rod of Lordly Might:thrown');
});
