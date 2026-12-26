// What the review of the fourth group of subclasses (P53) found wrong, each as it should be, and
// where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed } from './arena.js';
import { duel, get, has, hp, left, lost, sheet, take } from './duel.js';
import { hero, mage } from './heroes.js';
import { later, scene, take as cast, ids } from './spell-scenes.js';

const maker = (id, klass, ...wanted) => (level) => hero(klass, level, { wanted: [id, ...wanted], name: `fourth-${id}-${level}` });
const archfey = maker('archfey-patron', 'warlock', 'eldritch-blast');
const aberrant = maker('aberrant-sorcery', 'sorcerer', 'fire-bolt');
const clockwork = maker('clockwork-sorcery', 'sorcerer', 'fire-bolt');
const wild = maker('wild-magic-sorcery', 'sorcerer', 'mage-armor', 'fire-bolt');
const abjurer = maker('abjurer', 'wizard', 'mage-armor', 'dispel-magic');
const diviner = maker('diviner', 'wizard', 'detect-magic', 'see-invisibility');
const celestial = maker('celestial-patron', 'warlock', 'eldritch-blast');

const spent = (state, id, name) => sheet(state, id).play.uses.find(({ key }) => key.endsWith(`:${name}`));
const slotsOf = (state, id, level) => sheet(state, id).play.spell_slots.find((x) => x.level === level).spent;
const effect = (id, target, condition, source = target, more = {}) => ({ id, target, source, label: 'Test', condition, concentration: false, ends: null, ends_on: [], escape_dc: null, ...more });
const invisible = (copy, id) => {
  copy.encounter.effects.push(effect(`unseen-${id}`, id, 'invisible'));
  const { character } = copy.encounter.combatants.find((c) => c.id === id);
  if (character) copy.characters[character].state.conditions.push('invisible');
  else copy.encounter.combatants.find((c) => c.id === id).conditions.push('invisible');
};
const swing = (state, target) => legalOptions(state).find(({ kind, action }) => kind === 'attack' && action.target === target);

test('Celestial Resilience: at the start of a fight for any creature on its side', () => {
  const me = celestial(10);
  const state = duel([`${me} C3`, 'guard D3'], ['ogre H3']);
  assert.equal(viewOf(state, 'guard').temp_hp, 5 + viewOf(state, me).modifiers.cha);
});

test('Refreshing Step: not for a friend it can’t see', () => {
  const me = archfey(3);
  const friend = hero('fighter', 5);
  const step = (hidden) => {
    const state = duel([`${me} C3`, `${friend} E3`], ['ogre J9'], { change: (copy) => { if (hidden) invisible(copy, friend); } });
    const option = legalOptions(state).find(({ id }) => id.startsWith('spell:misty-step') && id.includes('free'));
    return take(state, option, { change: { to: { x: 3, y: 3 } }, answers: { 'Taunting Step': 'refreshing' } }).asked.join('\n');
  };
  assert.match(step(false), new RegExp(`use:${friend}`));
  assert.doesNotMatch(step(true), new RegExp(friend));
});

test('Misty Escape: a Pact Magic slot once the free uses are gone', () => {
  const me = archfey(6);
  const start = duel([`${me} C3`], ['ogre D3'], { turn: 'ogre', change: (copy) => { copy.characters[me].state.uses_spent['warlock:steps-of-the-fey'] = 9; } });
  const done = take(changed(start, (copy) => { copy.characters[me].state.uses_spent['warlock:steps-of-the-fey'] = spent(start, me, 'steps-of-the-fey').max; }), swing(start, me), { dice: [[20, 15], [8, 2], [8, 2]], answers: { 'Misty Escape': 'use', 'Steps of the Fey': 'refreshing', 'Come back': ':2,1' } });
  assert.equal(get(done.state, me).used.reaction, true);
  assert.equal(sheet(done.state, me).play.pact_magic.spent, 1);
});

test('Revelation in Flesh: no Sorcery Points for changes there aren’t', () => {
  const me = aberrant(14);
  const state = duel([`${me} C3`], ['ogre H3']);
  const option = legalOptions(state).find(({ id }) => id.includes('revelation-in-flesh'));
  assert.throws(() => take(state, option, { change: { amount: 5 } }));
  const all = take(state, option, { change: { amount: 4 } }).state;
  assert.equal(left(all, me, 'sorcery-points'), 10);
  const again = changed(all, (copy, find) => { find(me).used.bonus_action = false; });
  assert.throws(() => take(again, option, { change: { amount: 1 } }));
});

test('Revelation in Flesh: it sees who is Invisible within 60 feet only', () => {
  const me = aberrant(14);
  const state = duel([`${me} A3`], ['ogre D3', 'bandit P3'], { change: (copy) => { invisible(copy, 'ogre'); invisible(copy, 'bandit'); } });
  const option = legalOptions(state).find(({ id }) => id.includes('revelation-in-flesh'));
  const after = take(state, option, { answers: { 'See Invisible': 'sight' } }).state;
  // An attack at someone it can't see has Disadvantage.
  const seesIt = (now, id) => {
    const bolt = legalOptions(now).find(({ action }) => action.spell === 'fire-bolt' && action.targets?.[0] === id);
    assert.ok(bolt, id);
    const { events } = take(now, bolt, { dice: [[20, 15], [20, 3]] });
    return !JSON.stringify(events.filter(({ type }) => type === 'attack' || type === 'spell-attack' || type === 'cast')).includes('disadvantage');
  };
  assert.deepEqual(['ogre', 'bandit'].map((id) => seesIt(state, id)), [false, false]);
  assert.deepEqual(['ogre', 'bandit'].map((id) => seesIt(after, id)), [true, false]);
});

test('Clockwork Cavalcade: ends what enemies cast, on friends and enemies, and nothing of its own side', () => {
  const me = clockwork(18);
  const friend = hero('fighter', 5);
  const mark = (by, on, label) => ({ label, kind: 'modifier', by, on, ends: null, damage: null, level: 1, concentration: false, modifier: { rolls: ['attack'], abilities: [], dice: '1d4', bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0 } });
  const state = duel([`${me} C3`, `${friend} D3`], ['ogre E3', 'bandit J9'], { change: (copy) => {
    copy.characters[me].state.hp.current = 10;
    copy.characters[friend].state.hp.current = 10;
    copy.encounter.marks.push(mark('bandit', friend, 'Bane'), mark('bandit', 'ogre', 'Bless'), mark(me, 'ogre', 'Hex'), mark(me, friend, 'Haste'));
  } });
  const option = legalOptions(state).find(({ id }) => id.includes(':clockwork-cavalcade'));
  const after = take(state, option, { change: { to: { x: 3, y: 0 } } }).state;
  assert.deepEqual(after.encounter.marks.map(({ label }) => label).filter((x) => ['Bane', 'Bless', 'Hex', 'Haste'].includes(x)).sort(), ['Haste', 'Hex']);
});

test('Tamed Surge: Tides of Chaos comes back as well', () => {
  const me = wild(18);
  const fresh = duel([`${me} C3`], ['ogre D3']);
  const { key } = spent(fresh, me, 'tides-of-chaos');
  const state = changed(fresh, (copy) => { copy.characters[me].state.uses_spent[key] = 1; });
  const armor = legalOptions(state).find(({ action }) => action.spell === 'mage-armor' && !action.metamagic && action.targets?.[0] === me);
  const after = take(state, armor, { answers: { 'Tamed Surge': 'row:12' } }).state;
  assert.equal(left(after, me, 'tamed-surge'), 0);
  assert.equal(left(after, me, 'tides-of-chaos'), 1);
});

test('A surge’s die is told as what it is, not as a d100 for a Somatic spell', () => {
  const me = wild(3);
  const state = duel([`${me} C3`], ['ogre D3']);
  const armor = legalOptions(state).find(({ action }) => action.spell === 'mage-armor' && action.targets?.[0] === me);
  const { events } = take(state, armor, { dice: [[20, 4]] });
  const [die] = events.filter(({ type, cause }) => type === 'roll' && cause?.includes('Wild Magic Surge'));
  assert.ok(die);
  assert.ok(!JSON.stringify(events).includes('Somatic'));
});

test('A surge gives a friend’s Pact Magic slot back', () => {
  const me = wild(3);
  const friend = hero('warlock', 5);
  const fresh = duel([`${me} C3`, `${friend} C5`], ['ogre H3']);
  const state = changed(fresh, (copy) => {
    copy.characters[me].state.uses_spent[spent(fresh, me, 'tides-of-chaos').key] = 1;
    copy.characters[friend].state.pact_slots_spent = 1;
  });
  const armor = legalOptions(state).find(({ action }) => action.spell === 'mage-armor' && action.targets?.[0] === me);
  const { state: after } = take(state, armor, { dice: [[100, 98], [6, 4]], answers: { 'energy back': friend } });
  assert.equal(sheet(after, friend).play.pact_magic.spent, 0);
});

test('Bend Luck: not on its own roll', () => {
  const me = wild(6);
  const state = duel([`${me} C3`], ['ogre D3']);
  const attack = swing(state, 'ogre');
  const { attack_bonus: bonus } = viewOf(state, me).attacks.find(({ name }) => name === attack.action.attack);
  const done = take(state, attack, { dice: [[20, viewOf(state, 'ogre').armor_class - bonus - 1]] });
  assert.ok(!done.asked.join().includes('Bend Luck'));
});

test('Arcane Ward: no slot goes to a ward that is whole', () => {
  const me = abjurer(6);
  const fresh = duel([`${me} C3`], ['ogre H3']);
  const { key } = spent(fresh, me, 'arcane-ward');
  const worn = changed(fresh, (copy) => { Object.assign(copy.characters[me].state.uses_spent, { [`${key}-made`]: 1, [key]: 9 }); });
  const mend = legalOptions(worn).find(({ id }) => id.includes(':arcane-ward'));
  assert.ok(mend);
  const whole = changed(worn, (copy) => { copy.characters[me].state.uses_spent[key] = 0; });
  assert.ok(!legalOptions(whole).some(({ id }) => id.includes(':arcane-ward')));
  assert.throws(() => take(whole, mend));
});

test('Expert Divination goes by the slot, not by the spell', () => {
  const me = diviner(6);
  const state = duel([`${me} C3`], ['ogre H3'], { change: (copy) => { copy.characters[me].state.spell_slots_spent = [2]; } });
  const detect = legalOptions(state).find(({ action }) => action.spell === 'detect-magic');
  if (!detect) assert.fail('no Detect Magic');
  const after = (level) => slotsOf(take(state, detect, { change: { slot_level: level } }).state, me, 1);
  assert.equal(after(2), 1);
});

const lasting = (copy, find) => { find('ogre').hp = 400; find('ogre').max_hp = 400; };
const call = (spell, form, foes = ['ogre G5']) => {
  const who = mage(9, spell);
  const start = scene([`${who} C5`], foes, who, lasting);
  const { state } = cast(start, ids(start).find((x) => x.startsWith(`spell:${spell}`) && x.includes(form)));
  return { who, state, spirit: state.encounter.combatants.find(({ summon }) => summon?.source === spell).id };
};

test('A Defender’s mace shields nobody the spirit can’t see', () => {
  const { state, spirit } = call('summon-celestial', 'defender');
  const shielded = (hidden) => {
    const turn = later(state, spirit, (copy, find) => {
      copy.characters.mage.state.hp.current = 5;
      copy.characters.mage.state.hp.temp = 0;
      find(copy.encounter.combatants.find(({ character }) => character).id).position = { x: 5, y: 4 };
      if (hidden) invisible(copy, 'mage');
    });
    const done = cast(turn, 'attack:Radiant Mace:ogre', { dice: [[20, 15], [10, 6], [10, 7]] });
    return ['mage', spirit].map((id) => viewOf(done.state, id).temp_hp);
  };
  assert.deepEqual(shielded(false), [7, 0]);
  assert.deepEqual(shielded(true), [0, 7]);
});

const beside = (state, spirit, turn, gap = 1) => later(state, turn, (_, find) => { const { x, y } = find('ogre').position; find(spirit).position = { x: x - gap, y }; });

test('A Celestial Spirit’s Healing Touch is for another creature', () => {
  const { state, spirit, who } = call('summon-celestial', 'avenger');
  const turn = later(state, spirit, (copy, find) => { find(spirit).hp -= 20; find(spirit).position = { x: 3, y: 4 }; copy.characters.mage.state.hp.current = 5; });
  const targets = legalOptions(turn).filter(({ id }) => id.includes('celestial-healing-touch')).map(({ action }) => action.targets?.[0]);
  assert.ok(targets.length && !targets.includes(spirit), `${targets} ${who}`);
});

test('Berserk Lashing: at a ranged attacker too, or else nearer to it', () => {
  const { state, spirit, who } = call('summon-construct', 'clay', ['ogre G5', 'scout L5']);
  const yes = ({ id }) => id.includes('use') || id.includes('yes');
  const shot = later(state, 'scout', (_, find) => { find(spirit).position = { x: 6, y: 9 }; find('scout').position = { x: 12, y: 9 }; });
  const arrow = ids(shot).find((x) => x.startsWith('attack:Longbow') && x.endsWith(spirit));
  assert.ok(arrow, who);
  const from = get(shot, spirit).position;
  const done = cast(shot, arrow, { dice: [[20, 19], [8, 5]], yes });
  assert.equal(get(done.state, spirit).used.reaction, true);
  assert.equal(get(done.state, spirit).position.x - from.x, 3, 'half of 30 feet');
});

test('Heated Body: whoever starts a turn Grappled by the spirit is burnt', () => {
  const { state, spirit } = call('summon-construct', 'metal');
  const held = beside(state, spirit, spirit);
  const grip = changed(held, (copy, find) => {
    copy.encounter.effects.push(effect('grip', 'ogre', 'grappled', spirit, { label: 'Grapple', escape_dc: 15 }));
    find('ogre').conditions.push('grappled');
  });
  const burnt = (from) => {
    let now = from;
    for (let i = 0; i < 6 && now.encounter.order[now.encounter.turn] !== 'ogre'; i++) now = take(now, 'end-turn').state;
    return hp(from, 'ogre') - hp(now, 'ogre');
  };
  assert.equal(burnt(held), 0);
  assert.ok(burnt(grip) >= 1 && burnt(grip) <= 10);
  assert.ok(has(grip, 'ogre', 'grappled') && lost(held, grip, 'ogre') === 0);
});

test('Misty Wanderer: only a friend it can see comes along', () => {
  const me = hero('ranger', 15, { wanted: ['fey-wanderer', 'longbow', 'persuasion'], name: 'wanderer-15' });
  const asks = (hidden) => {
    const state = duel([`${me} C3`, 'guard C4'], ['ogre H3'], { change: (copy) => { if (hidden) invisible(copy, 'guard'); } });
    const free = legalOptions(state).find(({ id }) => id.startsWith('spell:misty-step') && id.includes('free'));
    return take(state, free, { change: { to: { x: 2, y: 7 } } }).asked.join().includes('Misty Wanderer');
  };
  assert.deepEqual([asks(false), asks(true)], [true, false]);
});
