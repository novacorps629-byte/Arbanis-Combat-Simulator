// The tactics of the fourth group of subclasses outside the SRD (P53): the Celestial and Archfey
// Patrons, Aberrant, Clockwork and Wild Magic Sorcery, the Abjurer and the Diviner.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onTurnOf } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const maker = (id, klass, ...wanted) => (level) => hero(klass, level, { wanted: [id, ...wanted], name: `ai-${id}-${level}` });
const celestial = maker('celestial-patron', 'warlock', 'eldritch-blast', 'hex');
const archfey = maker('archfey-patron', 'warlock', 'eldritch-blast', 'hex');
const aberrant = maker('aberrant-sorcery', 'sorcerer', 'fire-bolt', 'magic-missile', 'shield', 'fireball');
const clockwork = maker('clockwork-sorcery', 'sorcerer', 'fire-bolt', 'magic-missile', 'shield', 'fireball');
const wild = maker('wild-magic-sorcery', 'sorcerer', 'fire-bolt', 'magic-missile', 'shield', 'fireball');
const abjurer = maker('abjurer', 'wizard', 'fire-bolt', 'magic-missile', 'shield', 'fireball');
const diviner = maker('diviner', 'wizard', 'fire-bolt', 'magic-missile', 'shield', 'fireball');

const position = (who, [me, ...friends], foes, change = () => {}) => {
  const made = scene([`${who} ${me}`, ...friends], foes, { profiles: [steady, {}] });
  made.state = onTurnOf(made.state, who, (copy, get) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    change(copy, copy.characters[who].state, get);
  }, made.from);
  return made;
};
const both = (made, look) => { for (const tactics of ['fast', 'full']) look(turn(made, tactics), tactics); };
const uses = ({ ids }, name) => ids.some((id) => id.startsWith('feature:') && id.includes(`:${name}`));

test('a Celestial Warlock wakes a dying friend with its Bonus Action', () => {
  both(position(celestial(5), ['C5', 'fighter C7'], ['ogre I5'], (copy) => {
    copy.characters.fighter.state.hp.current = 0;
    copy.characters.fighter.state.conditions.push('unconscious', 'prone');
  }), (done, tactics) => assert.ok(uses(done, 'healing-light'), `${tactics}: ${done.ids}`));
});

test('an Aberrant Sorcerer in a crowd leaves it with Warping Implosion', () => {
  // Its spells have run out, but for its cantrips.
  both(position(aberrant(18), ['F5'], ['ogre D5', 'ogre H5', 'ogre F3', 'ogre F7'], (copy, state) => {
    state.uses_spent['sorcerer:sorcery-points'] = 18;
    state.spell_slots_spent = [4, 3, 3, 3, 3, 1, 1, 1, 1];
  }), (done, tactics) => assert.ok(uses(done, 'warping-implosion'), `${tactics}: ${done.ids}`));
});

test('a Clockwork Sorcerer goes into its Trance of Order for a hard fight', () => {
  both(position(clockwork(14), ['C5'], ['stone-giant I5', 'stone-giant I8'], (copy, state) => { state.uses_spent['sorcerer:innate-sorcery'] = 2; }), (done, tactics) => assert.ok(uses(done, 'trance-of-order'), `${tactics}: ${done.ids}`));
});

test('an Abjurer mends its ward when it is worn down and it could drop', () => {
  both(position(abjurer(11), ['C5'], ['ogre D5'], (copy, state) => {
    state.uses_spent['wizard:arcane-ward-made'] = 1;
    state.uses_spent['wizard:arcane-ward'] = 25;
    state.hp.current = 6;
  }), (done, tactics) => assert.ok(uses(done, 'arcane-ward'), `${tactics}: ${done.ids}`));
});

const effect = (target, condition, source, label) => ({ id: `e-${condition}`, target, source, label, condition, concentration: false, ends: null, ends_on: [], escape_dc: null, level: 2 });
const unseen = (copy) => {
  copy.encounter.effects.push(effect('ogre', 'invisible', 'ogre', 'Invisibility'));
  copy.encounter.combatants.find(({ id }) => id === 'ogre').conditions.push('invisible');
};

test('a Diviner and an Aberrant Sorcerer see who is Invisible before they do anything else', () => {
  both(position(diviner(11), ['C5'], ['ogre G5'], unseen), ({ ids }, tactics) => assert.equal(ids[0], 'spell:see-invisibility:free', `${tactics}: ${ids}`));
  both(position(aberrant(14), ['C5'], ['ogre G5'], unseen), ({ ids }, tactics) => {
    assert.ok(ids[0].includes(':revelation-in-flesh') && ids[1] === 'use:sight', `${tactics}: ${ids}`);
  });
});

test('an Abjurer frees a Paralyzed friend with its Bonus Action', () => {
  const made = position(abjurer(11), ['C5', 'fighter E5'], ['bandit J5', 'ogre F5'], (copy) => {
    copy.encounter.effects.push(effect('fighter', 'paralyzed', 'bandit', 'Hold Person'));
    copy.characters.fighter.state.conditions.push('paralyzed');
  });
  const { ids } = turn(made, 'fast');
  assert.ok(ids.includes('spell:dispel-magic:bonus:fighter'), `${ids}`);
});

test('a Clockwork Sorcerer calls its Cavalcade when several friends are nearly down', () => {
  both(position(clockwork(18), ['C5', 'fighter D5', 'cleric D6', 'ranger E5'], ['stone-giant I5'], (copy, state) => {
    for (const id of ['fighter', 'cleric', 'ranger']) copy.characters[id].state.hp.current = 5;
    state.hp.current = 30;
    state.spell_slots_spent = [4, 3, 3, 3, 3, 1, 1, 1, 1];
  }), (done, tactics) => assert.ok(uses(done, 'clockwork-cavalcade'), `${tactics}: ${done.ids}`));
});

test('an Archfey Warlock beside an enemy steps away with a free Misty Step', () => {
  both(position(archfey(11), ['C5', 'fighter D8'], ['ogre D5', 'ogre A3'], (copy, state) => {
    state.hp.current = 30;
    state.pact_slots_spent = 3;
  }), ({ ids }, tactics) => assert.ok(ids.includes('spell:misty-step:free'), `${tactics}: ${ids}`));
});

/** Every die told in the log, and a fight that ends. */
const foes = {
  5: ['ogre I5', 'bandit J7'],
  11: ['ogre I5', 'bandit-captain J7', 'ogre I9'],
  20: ['stone-giant I5', 'stone-giant I9', 'mage L2'],
};
for (const [name, make] of Object.entries({ 'Celestial Warlock': celestial, 'Archfey Warlock': archfey, 'Aberrant Sorcerer': aberrant, 'Clockwork Sorcerer': clockwork, 'Wild Magic Sorcerer': wild, Abjurer: abjurer, Diviner: diviner })) {
  for (const level of [5, 11, 20]) {
    test(`a level ${level} ${name} finishes test fights`, () => {
      for (const seed of [1, 2]) {
        const { state, events } = playOut(scene([`${make(level)} C5`, 'guard C7'], foes[level], { profiles: [steady, {}], seed }));
        assert.ok(state.over.winner, `seed ${seed}`);
        assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
      }
    });
  }
}

test('the group fights side by side, with both kinds of tactics', () => {
  for (const tactics of ['fast', 'full']) {
    const made = scene([`${celestial(14)} C4`, `${archfey(14)} A6`, `${aberrant(18)} C6`, `${clockwork(18)} B5`, `${wild(18)} A4`, `${abjurer(14)} B7`, `${diviner(14)} A8`], ['stone-giant I5', 'ogre I8', 'mage L3', 'stone-giant L5'], { profiles: [steady, {}], seed: 3 });
    assert.ok(playOut(made, undefined, tactics).state.over.winner);
  }
});
