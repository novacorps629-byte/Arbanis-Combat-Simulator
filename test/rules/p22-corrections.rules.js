// Corrections to P22 (Cleric and Paladin features) after an independent review (25 December 2026).
// Page numbers are from the SRD 5.2.1. The rest of these features is in holy-classes.rules.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { changed, content, endTurn, fight, onTurnOf, withDice } from './arena.js';
import { hero, mage } from './heroes.js';

const field = content.maps.get('open-field-20x12');
content.maps.set('p22-dim', { ...field, id: 'p22-dim', light: 'dim' });
const only = (events, type) => events.filter((event) => event.type === type);
const one = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const listed = (state) => legalOptions(state, { moves: false });
const uses = (state, id) => state.characters[id].state.uses_spent;
const conditions = (state, id) => viewOf(state, id).conditions;
/** A fight on this creature's turn, where nobody has Heroic Inspiration. */
const scene = (left, right, who, change = () => {}, more) => onTurnOf(fight(left, right, more), who, (copy, get) => {
  for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
  change(copy, get);
});
const FRESH = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, hits: [], last_hit: null, features_used: [], riders_used: [], cast_this_turn: { slot: false, quickened: false, leveled: false } };
const later = (state, who, change = () => {}) => onTurnOf(state, who, (copy, get) => {
  Object.assign(get(who), structuredClone(FRESH));
  change(copy, get);
});
const optionFor = (state, id) => {
  const found = listed(state).find((o) => o.id === id);
  assert.ok(found, `${id} is an option. There are: ${listed(state).map((o) => o.id).join(', ')}`);
  return structuredClone(found);
};
const take = (state, id, change = {}, ...dice) => {
  const option = optionFor(state, id);
  Object.assign(option.action, change);
  return applyOption(dice.length ? withDice(state, ...dice) : state, option);
};
const asks = (state) => state.encounter.pending?.kind ?? null;
const accept = (state, ...dice) => applyOption(dice.length ? withDice(state, ...dice) : state, legalOptions(state).find(({ id }) => id !== 'decline'));
const extras = (save) => save.total - save.d20;

test('Lay On Hands needs a touch, and ends Poisoned in the same Bonus Action as it heals (p. 54)', () => {
  const id = hero('paladin', 5);
  const hurt = (copy) => { copy.characters.fighter.state.hp.current = 1; copy.characters.fighter.state.conditions = ['poisoned']; };
  const lays = (state) => listed(state).filter(({ action }) => action.type === 'feature' && action.feature.includes('lay-on-hands') && action.target === 'fighter');
  const near = scene([`${id} E5`, 'fighter F5'], ['ogre P5'], id, hurt);
  const both = lays(near).find(({ action }) => action.cures && action.amount);
  const far = scene([`${id} E5`, 'fighter G5'], ['ogre P5'], id, hurt);
  assert.deepEqual(lays(far), []);
  for (const { action } of lays(near)) assert.ok(whyNot(far, { action }).length > 0, 'not by hand either');
  const { state } = applyOption(near, both);
  assert.deepEqual(conditions(state, 'fighter'), []);
  assert.equal(viewOf(state, 'fighter').hp, 1 + both.action.amount);
  assert.equal(uses(state, id)['paladin:lay-on-hands'], 5 + both.action.amount);
  // Once for each condition, and no other condition before Restoring Touch.
  assert.ok(whyNot(near, { action: { ...both.action, cures: ['poisoned', 'poisoned'] } }).length > 0);
  const stunned = changed(near, (copy) => { copy.characters.fighter.state.conditions = ['poisoned', 'stunned']; });
  assert.ok(whyNot(stunned, { action: { ...both.action, cures: ['poisoned', 'stunned'] } }).length > 0);
  const old = hero('paladin', 14);
  const all = take(scene([`${old} E5`, 'fighter F5'], ['ogre P5'], old, (copy) => { copy.characters.fighter.state.conditions = ['poisoned', 'stunned']; }), 'feature:paladin:lay-on-hands:stunned+poisoned:fighter').state;
  assert.deepEqual([conditions(all, 'fighter'), uses(all, old)['paladin:lay-on-hands']], [[], 10]);
});

test('Aura of Devotion: a Charmed ally in the aura can catch the charmer in an area too (pp. 56, 178)', () => {
  const at = (level) => {
    const id = hero('paladin', level);
    const start = scene([`${id} E5`, `${mage(5, 'fireball')} F5`], ['bandit L5', 'zombie P9'], 'zombie', (copy) => {
      copy.characters.mage.state.conditions = ['charmed'];
      copy.encounter.effects.push({ id: 'charm', target: 'mage', condition: 'charmed', source: 'bandit', label: 'Test', escape_dc: null, ends_on: [] });
    });
    const turn = later(endTurnAround(start, 'mage'), 'mage');
    const { action } = listed(turn).find(({ action: { spell } }) => spell === 'fireball');
    return whyNot(turn, { action: { ...action, area: { point: { x: 11.5, y: 4.5 } } } }).length === 0;
  };
  assert.deepEqual([at(6), at(7)], [false, true]);
});

test('Aura of Protection: a dying Paladin adds another Paladin’s bonus to a Death Saving Throw (pp. 18, 55)', () => {
  const dying = hero('paladin', 6);
  const other = hero('paladin', 7);
  const roll = (square) => {
    const start = scene([`${dying} E5`, `${other} ${square}`], ['zombie P9'], 'zombie', (copy) => {
      const { state } = copy.characters[dying];
      state.hp.current = 0;
      state.conditions = ['unconscious', 'prone', 'incapacitated'];
      copy.encounter.order = ['zombie', dying, other];
      copy.encounter.turn = 0;
    });
    return endTurn(withDice(start, [20, 9])).state.characters[dying].state.death_saves;
  };
  assert.deepEqual(roll('F5'), { successes: 1, failures: 0 });
  assert.deepEqual(roll('J5'), { successes: 0, failures: 1 });
});

test('Improve Fate is for the Cleric’s own D20 Tests too, once (p. 88)', () => {
  const id = hero('cleric', 19, { wanted: ['boon-of-fate'], name: 'fate-cleric' });
  const start = scene([`${id} E5`], ['stone-giant F5'], id);
  const { action } = listed(start).find(({ kind, target }) => kind === 'attack' && target === 'stone-giant');
  const line = viewOf(start, id).attacks.find(({ name }) => name === action.attack);
  const d20 = viewOf(start, 'stone-giant').armor_class - line.attack_bonus - 1;
  const missed = applyOption(withDice(start, [20, d20]), { action });
  assert.equal(asks(missed.state), 'roll_reaction');
  const { state, events } = accept(missed.state, [4, 1], [4, 1]);
  assert.equal(only(events, 'attack')[0].hit, true);
  assert.equal(one(state, id).used.reaction, false);
  const again = applyOption(withDice(later(state, id), [20, d20]), { action });
  assert.equal(asks(again.state), null);
});

test('Improved Blessed Strikes: only real damage gives vitality, to anyone of its side within 60 feet (p. 38)', () => {
  const id = hero('cleric', 14, { wanted: ['potent-spellcasting', 'sacred-flame'], name: 'vital-14' });
  const start = scene([`${id} E5`, 'fighter E6', `${hero('fighter', 5)} S5`], ['ogre K5'], id);
  assert.deepEqual(optionFor(start, 'spell:sacred-flame:ogre').choose.vitality, [id, 'fighter']);
  const immune = changed(start, (copy, get) => {
    copy.encounter.marks.push({ kind: 'modifier', label: 'Test', by: 'ogre', on: 'ogre', ends: null, damage: null, modifier: { rolls: [], abilities: [], immunities: ['radiant'] } });
    assert.ok(get('ogre'));
  });
  const temp = (state) => viewOf(take(state, 'spell:sacred-flame:ogre', {}, [20, 1]).state, id).temp_hp;
  assert.ok(temp(start) > 0);
  assert.equal(temp(immune), 0);
});

test('Divine Intervention takes a cantrip too, and never a higher level than the spell’s own (p. 38)', () => {
  const id = hero('cleric', 10);
  const start = scene([`${id} E5`], ['ogre K5'], id);
  const free = listed(start).filter(({ action }) => action.free);
  const flame = free.find(({ action }) => action.spell === 'sacred-flame');
  assert.equal(uses(applyOption(start, flame).state, id)['cleric:divine-intervention'], 1);
  const strike = free.find(({ action }) => action.spell === 'flame-strike');
  assert.ok(whyNot(start, { action: { ...strike.action, slot_level: 9 } }).length > 0);
});

test('Holy Ward: Advantage on every save a Fiend or an Undead forces, repeated ones as well (p. 57)', () => {
  const id = hero('paladin', 20);
  const other = hero('cleric', 5);
  const held = (by) => scene([`${id} E5`], ['zombie P9', 'ogre P5', `${other} P7`], id, (copy) => {
    copy.characters[id].state.active = ['paladin:holy-nimbus'];
    copy.characters[id].state.conditions = ['poisoned'];
    copy.encounter.effects.push({ id: 'hold', target: id, condition: 'poisoned', source: by, label: 'Test', escape_dc: null, ends_on: [], repeat_save: { ability: 'con', dc: 60 } });
  });
  const mode = (by) => only(endTurn(endTurnAround(held(by), id)).events, 'save').find(({ who }) => who === id).mode ?? 'normal';
  assert.deepEqual([mode('zombie'), mode('ogre')], ['advantage', 'normal']);
  // An Unarmed Strike that grapples.
  const grab = (by) => {
    const state = later(changed(endTurnAround(held('ogre'), id), (_, get) => { get(by).position = { x: 5, y: 4 }; }), by);
    const done = applyOption(state, { action: { type: 'unarmed', id: by, option: 'grapple', target: id } });
    return only(done.events, 'save').find(({ who }) => who === id).mode ?? 'normal';
  };
  assert.deepEqual([grab('zombie'), grab('ogre')], ['advantage', 'normal']);
});
/** Back at this creature's turn, once the auras are lent. */
const endTurnAround = (state, id) => {
  let now = state;
  for (let i = 0; i < 9 && (i === 0 || now.encounter.order[now.encounter.turn] !== id); i++) now = endTurn(now).state;
  return later(now, id);
};

test('Holy Nimbus and Daylight are sunlight, and Sacred Weapon is not (pp. 56, 57, 121)', () => {
  const id = hero('paladin', 20);
  const weak = (state) => viewOf(state, 'specter').roll_modes?.length ?? 0;
  const start = scene([`${id} E5`], ['specter H5'], id, () => {}, { map: 'p22-dim' });
  assert.equal(weak(start), 0);
  assert.equal(weak(take(start, 'feature:paladin:holy-nimbus').state), 1);
  assert.equal(weak(take(start, 'feature:paladin:sacred-weapon:Longsword').state), 0);
  const day = scene([`${mage(5, 'daylight')} E5`], ['specter H5'], 'mage', () => {}, { map: 'p22-dim' });
  assert.equal(weak(applyOption(day, listed(day).find(({ action }) => action.spell === 'daylight')).state), 1);
});

test('Truesight sees through an image and through Mirror Image, within its range (pp. 150, 190)', () => {
  const id = hero('paladin', 19, { wanted: ['boon-of-truesight'], name: 'true-paladin' });
  const other = hero('paladin', 18);
  const see = (spell, who, square) => {
    const start = scene([`${mage(3, spell)} C6`], [`${who} ${square}`], 'mage');
    const { state } = applyOption(start, listed(start).find(({ action }) => action.spell === spell));
    const turn = later(state, who, (_, get) => { get('mage').used.reaction = true; });
    const throws = listed(turn).find(({ kind, action, target }) => kind === 'attack' && target === 'mage' && action.attack === 'Javelin' && action.thrown !== false);
    assert.ok(throws, listed(turn).map(({ id: name }) => name).join());
    return applyOption(withDice(turn, [20, 19], [20, 19]), throws).events;
  };
  const blind = (who) => only(see('minor-illusion', who, 'G6'), 'attack')[0].mode;
  assert.deepEqual([blind(id), blind(other)], [undefined, 'disadvantage']);
  const doubled = (who, square) => only(see('mirror-image', who, square), 'attack')[0].decoy !== undefined;
  assert.deepEqual([doubled(id, 'G6'), doubled(id, 'R6'), doubled(other, 'G6')], [false, true, true]);
});
