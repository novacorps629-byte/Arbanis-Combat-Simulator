// The College of the Cant, Allen's own Bard subclass, from the draft in Allen's outline as revised on
// 29 December 2026: Planted Verse, Strong Delivery, Lifted Lines, An Ear in Every Room and Earworm.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { afterFight } from '../../src/rules/rest.js';
import { usualVerses } from '../../src/rules/verses.js';
import { changed, content, withDice } from './arena.js';
import { duel, get, has, hp, left, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const VERSE = 'item:planted-verse:verse';
/** A Bard of the college with exactly these spells prepared. */
function cant(level, ...spells) {
  const id = `cant-${level}-${spells.join('-')}`;
  if (!content.characters.has(id)) {
    const build = structuredClone(content.characters.get(hero('bard', level, { wanted: ['college-of-the-cant'], bonus: { dex: 1, con: 1, int: 1 }, name: `cant-${level}` })));
    for (const key in build.choices) if (key.startsWith('class') && key.endsWith('#prepared')) build.choices[key] = spells;
    content.characters.set(id, build);
  }
  return id;
}
/** A fight where `says` is what the setup says about the Bard, who is the first on the left. */
function scene(friends, foes, says, how = {}) {
  const members = (list) => list.map((text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] }));
  const [bard, ...others] = members(friends);
  return duel(friends, foes, { sides: [{ name: 'left', members: [{ ...bard, ...says }, ...others] }, { name: 'right', members: members(foes) }], ...how });
}
const fighter = hero('fighter', 5, { name: 'carrier', wanted: ['defense', 'champion'] });
const wizard = hero('wizard', 5, { name: 'cant-wizard' });
const slots = (state, id, level) => { const { total, spent } = sheet(state, id).play.spell_slots.find((x) => x.level === level); return total - spent; };
const ids = (state) => legalOptions(state).map(({ id }) => id);
const plants = (spell, level, to = 'carrier') => ({ verses: [{ to, spell, level }] });
const inspired = (by) => (copy, find) => { find('carrier').inspiration = { die: 8, by }; };

test('the subclass brings Thieves\' Cant skills, and its features at 3, 6 and 14', () => {
  const at = (level) => sheet(scene([`${cant(level, 'healing-word')} B2`], ['ogre M8'], {}), cant(level, 'healing-word')).rules;
  assert.ok(at(3).includes('planted_verse') && !at(3).includes('lifted_lines'));
  assert.ok(at(6).includes('lifted_lines') && !at(6).includes('earworm'));
  assert.ok(at(14).includes('earworm'));
});

test('a verse takes the bard\'s slot before the fight, and its carrier casts it with the bard\'s numbers', () => {
  const bard = cant(5, 'shatter', 'healing-word');
  const state = scene([`${bard} B2`, 'carrier D5'], ['ogre G5'], plants('shatter', 3), { turn: 'carrier' });
  assert.equal(slots(state, bard, 3), 1);
  assert.equal(get(state, 'carrier').verse.save_dc, viewOf(state, bard).spellcasting[0].save_dc);
  const done = take(state, VERSE, { dice: [[20, 1], [8, 4], [8, 4], [8, 4], [8, 4]] });
  assert.equal(hp(done.state, 'ogre'), 500 - 16);
  const [save] = only(done.events, 'save');
  assert.equal(save.dc, viewOf(state, bard).spellcasting[0].save_dc);
  assert.equal(get(done.state, 'carrier').verse, undefined);
  assert.ok(get(done.state, 'carrier').used.action);
  assert.equal(slots(done.state, bard, 3), 1);
  assert.ok(!ids(done.state).some((id) => id.startsWith(VERSE)));
});

test('a Bonus Action spell takes a Bonus Action, and adds the bard\'s Charisma', () => {
  const bard = cant(5, 'healing-word');
  const state = scene([`${bard} B2`, 'carrier D5'], ['ogre M5'], plants('healing-word', 1), { turn: 'carrier', change: (copy) => { copy.characters.carrier.state.hp.current = 5; } });
  const { state: after } = take(state, `${VERSE}:carrier`, { dice: [[4, 1], [4, 1]] });
  assert.equal(hp(after, 'carrier'), 5 + 2 + viewOf(state, bard).modifiers.cha);
  assert.ok(get(after, 'carrier').used.bonus_action && !get(after, 'carrier').used.action);
});

test('it is the carrier\'s one spell slot of the turn, but another carrier can still cast', () => {
  const bard = cant(5, 'shatter');
  const state = scene([`${bard} B2`, `${wizard} D5`], ['ogre G5'], plants('shatter', 2, wizard), { turn: wizard });
  const used = changed(state, (_, find) => { find(wizard).cast_this_turn = { slot: true, leveled: true, quickened: false }; });
  assert.ok(ids(state).some((id) => id.startsWith(VERSE)));
  assert.ok(!ids(used).some((id) => id.startsWith(VERSE)));
  const { state: after } = take(state, VERSE, { dice: [[8, 4]] });
  assert.equal(get(after, wizard).cast_this_turn.slot, true);
});

test('what stops spells or speech stops a verse', () => {
  const bard = cant(5, 'shatter');
  const barbarian = hero('barbarian', 5, { name: 'cant-rager' });
  const state = scene([`${bard} B2`, `${barbarian} D5`], ['ogre G5'], plants('shatter', 2, barbarian), { turn: barbarian });
  assert.ok(ids(state).some((id) => id.startsWith(VERSE)));
  const raging = changed(state, (copy) => { copy.characters[barbarian].state.active = ['barbarian:rage']; });
  assert.equal(viewOf(raging, barbarian).no_spells, true);
  assert.ok(!ids(raging).some((id) => id.startsWith(VERSE)));
});

test('Strong Delivery adds the bard\'s own Inspiration die to one roll, for everyone it is for', () => {
  const bard = cant(5, 'shatter');
  const setup = (by) => scene([`${bard} B2`, 'carrier D5'], ['ogre G5', 'ogre I5'], plants('shatter', 2), { turn: 'carrier', change: inspired(by) });
  const dice = [[8, 6], [20, 1], [20, 1], [8, 1], [8, 1], [8, 1]];
  const { state, asked } = take(setup(bard), VERSE, { dice, answers: { 'Strong Delivery': 'use:yes' }, change: { area: { point: { x: 7.5, y: 5 } } } });
  assert.ok(asked.some((text) => text.includes('Strong Delivery')));
  assert.equal(get(state, 'carrier').inspiration, null);
  const lost = ['ogre-1', 'ogre-2'].map((id) => 500 - hp(state, id));
  assert.deepEqual(lost, [9, 9]);
  // Another Bard's die doesn't do that.
  assert.ok(!take(setup('somebody'), VERSE, { dice: dice.slice(1) }).asked.some((text) => text.includes('Strong Delivery')));
});

test('Strong Delivery works on healing too', () => {
  const bard = cant(5, 'healing-word');
  const state = scene([`${bard} B2`, 'carrier D5'], ['ogre M5'], plants('healing-word', 1), { turn: 'carrier', change: (copy, find) => { copy.characters.carrier.state.hp.current = 5; inspired(bard)(copy, find); } });
  const { state: after } = take(state, `${VERSE}:carrier`, { dice: [[8, 7], [4, 1], [4, 1]], answers: { 'Strong Delivery': 'use:yes' } });
  assert.equal(hp(after, 'carrier'), 5 + 7 + 2 + viewOf(state, bard).modifiers.cha);
});

test('the carrier keeps up the Concentration, and the bard can keep up another spell', () => {
  const bard = cant(5, 'hypnotic-pattern', 'faerie-fire');
  const state = scene([`${bard} B2`, 'carrier D5'], ['ogre H5'], plants('hypnotic-pattern', 3), { turn: 'carrier', change: (copy) => { copy.characters[bard].state.concentration = 'Faerie Fire'; } });
  const { state: after } = take(state, VERSE, { dice: [[20, 1]] });
  assert.ok(has(after, 'ogre', 'charmed'));
  assert.equal(after.characters.carrier.state.concentration, 'Hypnotic Pattern');
  assert.equal(after.characters[bard].state.concentration, 'Faerie Fire');
  assert.equal(get(after, 'carrier').released.spell, 'hypnotic-pattern');
});

test('what a verse does again on later turns still goes by the bard\'s numbers', () => {
  const bard = cant(5, 'heat-metal', 'hold-person');
  const state = scene([`${bard} B2`, 'carrier D5'], ['bandit G5'], plants('hold-person', 2), { turn: 'carrier' });
  let { state: after } = take(state, VERSE, { dice: [[20, 1]] });
  assert.ok(has(after, 'bandit', 'paralyzed'));
  ({ state: after } = take(after, 'end-turn'));
  const { events } = take(withDice(after, [20, 2]), 'end-turn');
  assert.ok(only(events, 'save').every(({ dc }) => dc === viewOf(state, bard).spellcasting[0].save_dc));
});

test('a Counterspell ends the verse, and it was the carrier\'s slot all the same', () => {
  const bard = cant(5, 'shatter');
  const foe = hero('wizard', 6, { name: 'cant-counter', wanted: ['counterspell'] });
  const state = scene([`${bard} B2`, 'carrier D5'], [`${foe} H5`], plants('shatter', 2), { turn: 'carrier' });
  const { state: after } = take(state, VERSE, { dice: [[20, 1]], answers: { Counterspell: 'use' } });
  assert.equal(get(after, 'carrier').verse, undefined);
  assert.equal(get(after, 'carrier').cast_this_turn.slot, true);
  assert.equal(hp(after, foe), hp(state, foe));
  assert.equal(slots(after, bard, 2), slots(state, bard, 2));
});

test('Dispel Magic on the carrier ends a verse that is still waiting', () => {
  const bard = cant(5, 'shatter', 'dispel-magic');
  const state = scene([`${bard} B2`, 'carrier D5'], ['ogre M5'], plants('shatter', 2), { turn: bard });
  const option = legalOptions(state).find(({ action }) => action.spell === 'dispel-magic');
  const { state: after } = applyOption(state, { ...option, action: { type: 'cast', id: bard, spell: 'dispel-magic', slot_level: 3, targets: ['carrier'] } });
  assert.equal(get(after, 'carrier').verse, undefined);
});

test('a verse ends when the bard dies, and not when the bard falls', () => {
  const bard = cant(5, 'shatter');
  const state = scene([`${bard} B2`, 'carrier D5'], ['ogre M5'], plants('shatter', 2), { turn: 'carrier' });
  const down = (dead) => take(changed(state, (copy) => { Object.assign(copy.characters[bard].state, { dead, conditions: ['unconscious'] }); copy.characters[bard].state.hp.current = 0; }), 'end-turn').state;
  assert.ok(get(down(false), 'carrier').verse);
  assert.equal(get(down(true), 'carrier').verse, undefined);
});

test('a planted Shield or Counterspell is released as a Reaction, when its trigger comes', () => {
  const bard = cant(10, 'counterspell');
  const shielded = scene([`${bard} B2`, 'carrier D5'], ['ogre E5'], { lifted: ['shield'], ...plants('shield', 1) }, { turn: 'ogre' });
  const { armor_class: ac } = viewOf(shielded, 'carrier');
  const bonus = viewOf(shielded, 'ogre').attacks[0].attack_bonus;
  const hits = take(shielded, 'attack:Greatclub:carrier', { dice: [[20, ac - bonus]], answers: { Shield: 'use' } });
  assert.equal(hp(hits.state, 'carrier'), hp(shielded, 'carrier'));
  assert.equal(get(hits.state, 'carrier').verse, undefined);
  assert.ok(get(hits.state, 'carrier').used.reaction);

  const foe = hero('wizard', 5, { name: 'cant-caster', wanted: ['fireball', 'magic-missile'] });
  const magic = scene([`${bard} B2`, 'carrier D5'], [`${foe} H5`], plants('counterspell', 3), { turn: foe, change: (_, find) => { find(bard).used.reaction = true; } });
  const stopped = take(magic, 'spell:magic-missile:carrier', { dice: [[20, 1]], answers: { Counterspell: 'use' } });
  assert.equal(hp(stopped.state, 'carrier'), hp(magic, 'carrier'));
  assert.equal(get(stopped.state, 'carrier').verse, undefined);
});

test('what can\'t be planted is refused, with the reason', () => {
  const bard = cant(6, 'hypnotic-pattern', 'faerie-fire', 'shatter', 'healing-word');
  const fails = (says, why, friends = ['carrier D5', `${wizard} E8`]) => assert.throws(() => scene([`${bard} B2`, ...friends], ['ogre M5'], says), why);
  const all = (...list) => ({ verses: list.map(([to, spell, level]) => ({ to, spell, level })) });
  fails(all(['carrier', 'fireball', 3]), /Bard spell it has prepared/);
  fails(all(['carrier', 'shatter', 1]), /slot of the spell's level/);
  fails(all([bard, 'shatter', 2]), /can't carry it/);
  fails(all(['ogre', 'shatter', 2]), /can't carry it/);
  fails(all(['carrier', 'hypnotic-pattern', 3], [wizard, 'faerie-fire', 1]), /only one verse at a time/);
  fails(all(...Array.from({ length: 4 }, () => ['carrier', 'hypnotic-pattern', 3])), /no spell slot/);
  const friends = ['carrier D5', `${wizard} E8`, 'guard F2', 'scout F4'];
  fails(all(['carrier', 'healing-word', 1], [wizard, 'healing-word', 1], ['guard', 'healing-word', 1], ['scout', 'healing-word', 2]), /as many verses/, friends);
});

test('Lifted Lines: a check against the caster\'s DC, for arcane spells only, and the casting goes on', () => {
  const bard = cant(6, 'healing-word');
  const casts = (caster, option, die) => {
    const state = scene([`${bard} D5`], [`${caster} H5`], {}, { turn: caster });
    return take(state, option, { dice: [[20, die]], answers: { 'Lifted Lines': 'use' } }).state;
  };
  const foe = hero('wizard', 5, { name: 'cant-caster', wanted: ['fireball', 'magic-missile'] });
  const learnt = casts(foe, `spell:magic-missile:${bard}`, 20);
  assert.deepEqual(get(learnt, bard).lifted, ['magic-missile']);
  assert.ok(hp(learnt, bard) < viewOf(learnt, bard).max_hp);
  assert.ok(get(learnt, bard).used.reaction);
  assert.equal(get(casts(foe, `spell:magic-missile:${bard}`, 1), bard).lifted, undefined);
  const priest = hero('cleric', 5, { name: 'cant-priest', wanted: ['guiding-bolt'] });
  assert.equal(get(casts(priest, `spell:guiding-bolt:${bard}`, 20), bard).lifted, undefined);
});

test('a lifted spell can be planted, but the bard can\'t cast it', () => {
  const bard = cant(6, 'healing-word');
  const state = scene([`${bard} B2`, 'carrier D5'], ['ogre I5'], { lifted: ['fireball'], ...plants('fireball', 3) }, { turn: bard });
  assert.equal(get(state, 'carrier').verse.spell, 'fireball');
  assert.ok(!ids(state).some((id) => id.includes('fireball')));
  assert.throws(() => scene([`${bard} B2`], ['ogre I5'], { lifted: ['fireball', 'web', 'sleep'] }), /two/);
  assert.throws(() => scene([`${bard} B2`], ['ogre I5'], { lifted: ['spirit-guardians'] }), /arcane/);
});

test('An Ear in Every Room takes a use of Inspiration and Concentration, and ends with the verse', () => {
  const bard = cant(6, 'shatter');
  const state = scene([`${bard} B2`, 'carrier D5'], ['ogre G5'], plants('shatter', 2), { turn: bard });
  let { state: after } = take(state, 'feature:bard:an-ear-in-every-room:carrier');
  assert.equal(after.characters[bard].state.concentration, 'An Ear in Every Room');
  assert.equal(left(after, bard, 'bardic-inspiration'), left(state, bard, 'bardic-inspiration') - 1);
  ({ state: after } = take(after, 'end-turn'));
  assert.equal(after.characters[bard].state.concentration, 'An Ear in Every Room');
  ({ state: after } = take(after, VERSE));
  assert.equal(after.characters[bard].state.concentration, null);
});

test('Earworm: a Wisdom save before the fight, then the line sets it off on the bard\'s turn', () => {
  const bard = cant(14, 'shatter', 'hypnotic-pattern');
  const says = { earworm: { to: 'ogre-1', spell: 'shatter', level: 3 } };
  const seeds = Array.from({ length: 30 }, (_, i) => scene([`${bard} B2`], ['ogre G5', 'ogre H7'], says, { seed: i + 1 }));
  const state = seeds.find((x) => get(x, 'ogre-1').verse);
  const failed = seeds.find((x) => !get(x, 'ogre-1').verse);
  assert.ok(state && failed);
  assert.equal(left(state, bard, 'earworm'), 0);
  assert.equal(left(failed, bard, 'earworm'), 0);
  assert.equal(slots(failed, bard, 3) - slots(state, bard, 3), 1);
  const { state: after, events } = take(state, 'earworm:shatter:ogre-1');
  assert.ok(hp(after, 'ogre-1') < 500);
  assert.ok(events.some(({ type, who }) => type === 'action' && who === 'ogre-1'));
  assert.equal(get(after, 'ogre-1').used.action, false);
  assert.equal(get(after, bard).used.action, false);
  assert.equal(get(after, bard).cast_this_turn.slot, true);
  assert.equal(get(after, 'ogre-1').cast_this_turn.slot, false);
  // The ogre can't set it off itself, and nor can the bard after a spell with a slot.
  assert.ok(!ids(changed(state, (copy) => { copy.encounter.turn = copy.encounter.order.indexOf('ogre-1'); })).some((id) => id.includes('verse') || id.startsWith('earworm')));
  assert.ok(!ids(changed(state, (_, find) => { find(bard).cast_this_turn.slot = true; })).some((id) => id.startsWith('earworm')));
  assert.throws(() => scene([`${bard} B2`], ['ogre G5'], { earworm: { to: 'ogre', spell: 'hypnotic-pattern', level: 3 } }), /isn't built/);
});

test('Immunity to the Charmed condition is a sure success against Earworm', () => {
  const bard = cant(14, 'shatter');
  const states = Array.from({ length: 12 }, (_, i) => scene([`${bard} B2`], ['zombie G5', 'vampire K8'], { earworm: { to: 'vampire', spell: 'shatter', level: 2 } }, { seed: i }));
  const immune = viewOf(states[0], 'vampire').condition_immunities.includes('charmed');
  if (immune) assert.ok(states.every((x) => !get(x, 'vampire').verse));
  const golem = Array.from({ length: 12 }, (_, i) => scene([`${bard} B2`], ['iron-golem G5'], { earworm: { to: 'iron-golem', spell: 'shatter', level: 2 } }, { seed: i }));
  assert.ok(golem.every((x) => !get(x, 'iron-golem').verse));
});

test('a verse that wasn\'t released is still there in the next fight of the day', () => {
  const bard = cant(5, 'shatter');
  const state = scene([`${bard} B2`, 'carrier D5'], ['ogre M5'], plants('shatter', 2));
  const kept = afterFight(state, 'left');
  assert.equal(kept.carrier.kept.verse.spell, 'shatter');
  assert.equal(kept[bard].kept, undefined);
});

test('left to itself, the computer keeps a slot of each level and gives a rager nothing', () => {
  const bard = cant(5, 'hypnotic-pattern', 'healing-word');
  const barbarian = hero('barbarian', 5, { name: 'cant-rager' });
  const state = scene([`${bard} B2`, 'carrier D5', `${barbarian} D7`, `${wizard} B7`], ['ogre M5'], { verses: [] });
  const plan = usualVerses(state, get(state, bard));
  assert.deepEqual(plan, [{ to: 'carrier', spell: 'hypnotic-pattern', level: 3 }, { to: wizard, spell: 'healing-word', level: 1 }]);
  assert.equal(fighter, 'carrier');
});
