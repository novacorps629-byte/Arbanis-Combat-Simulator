// The computer picks sensible spells for the monsters that cast, takes the shape that fights best and
// calls others when that helps (Build Plan, P32). Each position has one creature on the left that has to
// choose.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions, memberOf } from '../../src/rules/fight.js';
import { changed, withDiceIn } from '../rules/arena.js';
import { attackWith, from as people, turnOf as onTurn } from '../rules/dummies.js';
import { playOut, scene, turn } from './tactics.js';

const KINDS = ['fast', 'full'];
const set = (left, right, { map, profile = {}, change, changes } = {}) => {
  const made = scene(left, right, { profiles: [profile, {}], map, from: people, changes });
  return change ? { ...made, state: changed(made.state, change, people) } : made;
};
/** What it did on its turn: the forms it took, the spells it cast, its abilities, and its attacks. */
const doneBy = (made, tactics) => turn(made, tactics).done.map(({ action }) => action.form ?? action.spell ?? action.ability ?? (action.type === 'attack' ? 'attack' : action.type));
const spent = (id, ...names) => (_, get) => { get(id).expended = names; };
const dead = (who) => (_, get) => { Object.assign(get(who), { hp: 0, defeated: true, died: 1 }); };
const inForm = (id, form) => (_, get) => { get(id).form = form; };

/** What has to be among what it does (a list: one of these), and then what may not be. */
const POSITIONS = [
  ['a werewolf beside an enemy becomes something with a Bite', ['werewolf C3'], ['ogre D3'], {}, ['wolf', 'attack']],
  // One Bite and one Handaxe or Rend: a little more in hybrid form than as a bear.
  ['a werebear beside an enemy becomes something with a Bite', ['werebear C3'], ['ogre E3'], {}, ['hybrid', 'attack']],
  ['a wererat beside an enemy becomes something with a Bite', ['wererat C3'], ['ogre D3'], {}, ['hybrid', 'attack']],
  ['a werewolf that fights well as it is stays so', ['werewolf C3'], ['ogre D3'], { change: inForm('werewolf', 'hybrid') }, ['attack'], ['wolf', 'humanoid']],
  ['a werewolf shoots at someone too far to bite', ['werewolf A3'], ['ogre S3'], {}, ['attack'], ['wolf', 'hybrid']],
  ['a vampire that is a bat takes its own form to fight', ['vampire C3'], ['ogre D3'], { change: inForm('vampire', 'bat') }, ['vampire', 'attack']],
  ['an imp doesn\'t play at being a rat', ['imp C3'], ['ogre D3'], {}, ['attack'], ['rat', 'raven', 'spider']],
  ['a doppelganger needs no disguise', ['doppelganger C3'], ['ogre D3'], {}, ['attack'], ['small', 'medium']],
  ['a wraith raises a Specter from the corpse beside it', ['wraith C3'], ['bandit D4', 'knight H3'], { change: dead('bandit') }, ['Create Specter']],
  ['a treant wakes the trees', ['treant B4'], ['ogre N3', 'ogre N6'], { map: 'grove' }, ['Animate Trees (1/Day)']],
  ['a pit fiend casts two spells at a crowd', ['pit-fiend A6'], ['knight N5', 'knight N6', 'knight N7', 'knight O5', 'knight O6', 'knight O7', 'knight P6'], {}, ['fireball', 'fireball']],
  ['a pit fiend fights one enemy beside it hand to hand', ['pit-fiend A3'], ['gladiator D3'], {}, ['attack'], ['fireball']],
  ['a succubus takes over one and strikes on the same turn', ['succubus C3'], ['ogre D3', 'knight H3'], {}, ['dominate-person', 'attack']],
  ['a glabrezu casts beside its Pincers', ['glabrezu C3'], ['gladiator F3', 'gladiator F5'], {}, [['confusion', 'power-word-stun'], 'attack']],
  ['a black dragon near an enemy spends no action on Detect Magic', ['adult-black-dragon C3'], ['gladiator F3'], { change: spent('adult-black-dragon', 'Acid Breath') }, [], ['detect-magic', 'speak-with-dead']],
  ['a unicorn heals a badly hurt friend beside it', ['unicorn C3', 'knight E3'], ['ogre G3'], { change: (_, get) => { get('knight').hp = 10; } }, ['cure-wounds']],
  ['a unicorn heals nobody who is well', ['unicorn C3', 'knight E3'], ['ogre G3'], {}, [], ['cure-wounds']],
  ['a cloaker in the dark hides among images', ['cloaker C3'], ['ogre E3'], { map: 'dark-field' }, ['mirror-image', 'attack']],
  ['a cloaker in Bright Light keeps its Phantasms', ['cloaker C3'], ['ogre E3'], {}, ['attack'], ['mirror-image']],
  ['a stone golem slows its enemies', ['stone-golem C3'], ['ogre E3', 'ogre E6'], {}, ['slow', 'attack']],
  ['a Shield Guardian casts the Fireball stored in it at a crowd', ['shield-guardian C6', 'mage A1'], ['bandit-captain L5', 'bandit-captain L6', 'bandit-captain L7', 'bandit-captain M5', 'bandit-captain M6', 'bandit-captain M7'], {}, ['fireball']],
  ['a mage casts at a group', ['mage C3'], ['ogre I3', 'ogre I5', 'ogre K3', 'ogre K5'], {}, ['cone-of-cold']],
  ['a ghost on the Ethereal Plane comes back to fight', ['ghost C3'], ['ogre D3'], { change: (_, get) => { get('ghost').ethereal = true; } }, ['Etherealness']],
  ['a ghost beside its prey stays', ['ghost C3'], ['ogre D3'], {}, [], ['Etherealness']],
  ['a ghost that has had enough leaves by the Ethereal Plane', ['ghost C3'], ['knight D3'], { profile: { retreat: { whenHpBelow: 0.9 } }, change: (_, get) => { get('ghost').hp = 5; } }, ['Etherealness']],
  ['so does a nightmare', ['nightmare C3'], ['knight E3'], { profile: { retreat: { whenHpBelow: 0.9 } }, change: (_, get) => { get('nightmare').hp = 5; } }, ['Ethereal Stride']],
  ['a nightmare beside its prey stays', ['nightmare C3'], ['ogre E3'], {}, ['attack'], ['Ethereal Stride']],
];
for (const [title, left, right, how, wanted, not = []] of POSITIONS) {
  for (const tactics of KINDS) {
    test(`${title} (${tactics})`, () => {
      const names = doneBy(set(left, right, how), tactics);
      const rest = [...names];
      for (const one of wanted) {
        const at = rest.findIndex((name) => [one].flat().includes(name));
        assert.ok(at >= 0, `${one} isn't among ${names.join(', ')}`);
        rest.splice(at, 1);
      }
      for (const name of not) assert.ok(!names.includes(name), `${name} is among ${names.join(', ')}`);
    });
  }
}

for (const tactics of KINDS) {
  // Damage ends Charm Person and Charm Monster, so the attacks on the same enemy come first.
  for (const [who, spell, change] of [['vampire', 'charm-person'], ['dryad', 'charm-monster', (_, get) => { get('dryad').daily_used = { 'Spellcasting#entangle': 1 }; }]]) {
    test(`a ${who} attacks first and charms afterwards (${tactics})`, () => {
      const names = doneBy(set([`${who} C3`], ['knight D3'], { change }), tactics);
      assert.ok(names.includes('attack') && names.includes(spell), names.join(', '));
      assert.ok(names.lastIndexOf('attack') < names.indexOf(spell), names.join(', '));
    });
  }
  test(`a dryad keeps the charm on one enemy, and strikes the other (${tactics})`, () => {
    const made = set(['dryad C3'], ['knight D3', 'knight D4'], { change: (_, get) => { get('dryad').daily_used = { 'Spellcasting#entangle': 1 }; } });
    const start = { ...made, state: withDiceIn(people, made.state, [20, 2], [20, 3]) };
    const { state, done: [first, ...rest] } = turn(start, tactics);
    assert.equal(first.action.spell, 'charm-monster');
    assert.ok(state.encounter.effects.some(({ condition }) => condition === 'charmed'));
    const on = first.action.targets[0];
    assert.ok(rest.filter(({ action }) => action.type === 'attack').every(({ action }) => action.target !== on));
    // On its next turn it doesn't let go of that one for the other.
    const next = turn({ ...start, state: onTurn(state, 'dryad') }, tactics);
    assert.ok(!next.done.some(({ action }) => action.spell === 'charm-monster'));
  });
  test(`a mage raises Shield against a hit that it turns into a miss (${tactics})`, () => {
    const made = set(['mage C3'], ['guard D3', 'ogre H8']);
    const guard = changed(made.state, (copy) => { copy.encounter.turn = copy.encounter.order.indexOf('guard'); }, people);
    const [{ name }] = people.catalog.monsters.guard.actions.filter(({ attack }) => attack);
    let { state } = applyOption(withDiceIn(people, guard, [20, 14]), attackWith('guard', name, 'mage'));
    for (let i = 0; i < 6 && ['reaction', 'choice'].includes(legalOptions(state, { moves: false })[0]?.kind); i++) state = applyOption(state, decide(state, made.profiles, tactics)).state;
    assert.equal(memberOf(state, 'mage').used.reaction, true);
    assert.equal(memberOf(state, 'mage').hp, people.catalog.monsters.mage.hit_points);
  });
}

// Whole fights, so that nothing that comes in the middle of one stops it.
const FIGHTS = [
  ['a wraith and its specters', ['wraith C3'], ['bandit E3', 'bandit E5', 'bandit F4', 'knight H4']],
  ['a treant and its trees', ['treant B4'], ['ogre N3', 'ogre N6', 'ogre N9'], 'grove'],
  ['lycanthropes', ['werewolf C3', 'wererat C5', 'werebear C7'], ['druid N3', 'knight M5', 'ogre M7']],
  ['a vampire', ['vampire C3'], ['knight H3', 'priest J5', 'gladiator H6']],
  ['a mage with its Shield Guardian', ['mage B2', 'shield-guardian D2'], ['young-black-dragon K4']],
  ['a pit fiend', ['pit-fiend B4'], ['adult-gold-dragon M4']],
];
for (const [title, left, right, map] of FIGHTS) {
  test(`a whole fight with ${title} comes to its end`, () => {
    const { state } = playOut(set(left, right, { map, changes: { 'limits.maxRounds': 20 } }));
    assert.ok(state.over);
  });
}
