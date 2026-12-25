// The computer uses the special attacks, Bonus Actions and Reactions of monsters when it should, and
// leaves them when it shouldn't (Build Plan, P31). Each position has one creature on the left that
// has to choose.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions, memberOf } from '../../src/rules/fight.js';
import { changed, withDiceIn } from '../rules/arena.js';
import { attackWith, from as people, hold } from '../rules/dummies.js';
import { scene, turn } from './tactics.js';

const KINDS = ['fast', 'full'];
const set = (left, right, { map, profile = {}, change } = {}) => {
  const made = scene(left, right, { profiles: [profile, {}], map, from: people });
  return change ? { ...made, state: changed(made.state, change, people) } : made;
};
/** The names of the abilities it used on its turn, in order, and "attack" for its attacks. */
const used = (made, tactics) => turn(made, tactics).done.map(({ kind, action }) => action.ability ?? (kind === 'attack' && action.type === 'attack' ? 'attack' : action.type));

/** A position: who is there, and what is used in it. `not` for what must not be. */
const POSITIONS = [
  ['a behir swallows whoever it holds', ['behir C3'], ['bandit F3', 'ogre F7'], { change: (copy) => hold(copy, 'behir', 'bandit', { label: 'Constrict' }) }, 'Swallow'],
  ['a giant toad swallows whoever it holds', ['giant-toad C3'], ['knight E3', 'ogre G6'], { change: (copy) => hold(copy, 'giant-toad', 'knight', { label: 'Bite' }) }, 'Swallow'],
  ['an ettercap reels in whoever hangs in its web', ['ettercap C3'], ['ogre I3'], { change: (copy) => hold(copy, 'ettercap', 'ogre', { label: 'Web Strand', conditions: ['restrained'] }) }, 'Reel'],
  ['a roper reels in those that it holds', ['roper C3'], ['ogre J3'], { change: (copy) => hold(copy, 'roper', 'ogre', { label: 'Tentacle', conditions: ['grappled'], range: 60 }) }, 'Reel'],
  ['a blink dog with prey far away teleports', ['blink-dog A1'], ['bandit L1'], {}, 'Teleport'],
  ['a clay golem beside an enemy hastens for its third Slam', ['clay-golem C3'], ['ogre E3'], {}, 'Hasten'],
  ['a will-o\'-wisp vanishes when it has struck', ['will-o-wisp C3'], ['ogre D3'], {}, 'Vanish'],
  ['a phase spider bites and slips away', ['phase-spider C3'], ['ogre E3', 'ogre E6'], {}, 'Ethereal Jaunt'],
  ['an elephant tramples whoever lies in front of it', ['elephant C3'], ['ogre F3'], { change: (copy) => hold(copy, 'ogre', 'ogre', { conditions: ['prone'] }) }, 'Trample'],
  ['a sea hag glares at someone Frightened with few Hit Points', ['sea-hag C3'], ['ogre F3'], { change: (copy, get) => { get('ogre').hp = 15; copy.learnt.left.ogre = { damage: 50, acAbove: null, acAtMost: null, whole: 34, bloodiedAt: 34, dealt: 0, deals: {}, spells: false, shrugs: [] }; hold(copy, 'sea-hag', 'ogre', { conditions: ['frightened'] }); } }, 'Death Glare'],
  ['a centaur rides down a line of enemies', ['centaur-trooper B3'], ['bandit E3', 'bandit F3', 'bandit G3'], {}, 'Trampling Charge'],
  ['a gelatinous cube engulfs those in its way', ['gelatinous-cube B3'], ['bandit D3', 'bandit D4'], {}, 'Engulf'],
  ['a bulette leaps on a group', ['bulette B3'], ['bandit E3', 'bandit E4', 'bandit F3'], {}, 'Deadly Leap'],
  ['a gnoll that hurt someone Bloodied goes on to attack', ['gnoll-warrior C3'], ['ogre D3'], { change: (_, get) => { get('ogre').hp = 30; get('gnoll-warrior').bloodlust = true; } }, 'Rampage (1/Day)'],
  ['a gold dragon weakens a group that it catches', ['young-gold-dragon C4'], ['ogre G4', 'ogre G6', 'ogre I4', 'ogre I6'], { change: (_, get) => { get('young-gold-dragon').expended = ['Fire Breath']; } }, 'Weakening Breath'],
  ['a brass dragon puts a group to sleep', ['young-brass-dragon C4'], ['ogre F4', 'ogre F6', 'ogre H4'], { change: (_, get) => { get('young-brass-dragon').expended = ['Fire Breath']; } }, 'Sleep Breath'],
  ['a medusa gazes and attacks on the same turn', ['medusa C3'], ['ogre D3'], {}, 'Petrifying Gaze', 'attack'],
  ['a succubus drains whoever it has charmed', ['succubus C3'], ['ogre D3'], { change: (copy) => hold(copy, 'succubus', 'ogre', { conditions: ['charmed'] }) }, 'Draining Kiss'],
  ['a vampire spawn bites whoever it holds', ['vampire-spawn C3'], ['ogre D3'], { change: (copy) => hold(copy, 'vampire-spawn', 'ogre', { label: 'Claw' }) }, 'Bite'],
  ['a frost giant shouts before it strikes', ['frost-giant C3'], ['ogre F3'], {}, 'War Cry'],
  ['an aboleth takes over a strong enemy', ['aboleth C3'], ['ogre H3', 'bandit H6'], {}, 'Dominate Mind (2/Day)'],
  ['a ghost enters a strong enemy', ['ghost C3'], ['gladiator D3', 'gladiator H6'], {}, 'Possession'],
  ['an air elemental that has missed often whirls its target away', ['air-elemental C3'], ['knight F3'], { change: ({ learnt }) => { learnt.left.knight = { damage: 0, acAbove: 25, acAtMost: null, whole: 0, bloodiedAt: null, dealt: 0, deals: {}, spells: false, shrugs: [] }; } }, 'Whirlwind'],
  ['a water elemental whelms those it can enter', ['water-elemental C3'], ['knight F3', 'knight F4'], {}, 'Whelm'],
  ['a harpy sings to enemies who can hear it', ['harpy C3'], ['bandit J3', 'bandit J5'], {}, 'Luring Song'],
  ['a giant spider webs someone out of reach', ['giant-spider C3'], ['ogre N3'], {}, 'Web'],
  ['a hezrou leaps over to an enemy out of reach', ['hezrou A1'], ['ogre N1'], {}, 'Leap'],
  ['a troll charges when its Speed is not enough', ['troll A1'], ['ogre K1'], {}, 'Charge'],
  ['a darkmantle fights in the dark', ['darkmantle C3'], ['ogre D3', 'ogre F3'], {}, 'Darkness Aura (1/Day)'],
  ['a marilith teleports to an enemy far away', ['marilith A1'], ['ogre S9'], {}, 'Teleport'],
  ['a rust monster rusts armor', ['rust-monster C3'], ['fighter D3'], {}, 'Antennae'],
  ['someone in a web cuts or breaks it', ['ogre C3'], ['giant-spider L3'], { change: (copy) => hold(copy, 'giant-spider', 'ogre', { label: 'Web', conditions: ['restrained'], object: { ac: 10, hp: 5, immune: ['poison', 'psychic'] } }) }, 'sever'],
  ['a sahuagin charges through the water to an enemy too far to walk to', ['sahuagin-warrior A3'], ['ogre N3'], { map: 'lake' }, 'Aquatic Charge'],
  ['a dryad steps through the trees to an enemy far away', ['dryad A1'], ['bandit T2'], { map: 'grove' }, 'Tree Stride'],
];
for (const [title, left, right, how, ...wanted] of POSITIONS) {
  for (const tactics of KINDS) {
    test(`${title} (${tactics})`, () => {
      const names = used(set(left, right, how), tactics);
      for (const name of wanted) assert.ok(names.includes(name), `${name} isn't among ${names.join(', ')}`);
    });
  }
}

/** A position with an enemy's action, after which the first creature has something to answer. */
const ANSWERS = [
  ['a nalfeshnee follows a creature that moves away', ['nalfeshnee C3'], ['ogre R3'], (state) => legalOptions(state).find(({ kind, feet }) => kind === 'move' && feet === 20), true],
  ['a stone giant turns a shot away', ['stone-giant C3'], ['strong K3'], () => attackWith('strong', 'arrow', 'stone-giant'), true],
  ['a pirate captain ripostes', ['pirate-captain C3'], ['strong D3'], () => attackWith('strong', 'slashing', 'pirate-captain'), true, [20, 2]],
  ['a rust monster rusts whoever hits it', ['rust-monster C3'], ['fighter D3'], (state) => legalOptions(state).find(({ kind, action }) => kind === 'attack' && action.type === 'attack'), true, [20, 17]],
  ['a black pudding splits', ['black-pudding C3'], ['strong E3'], () => attackWith('strong', 'slashing', 'black-pudding'), true],
  ['a chain devil stares at whoever starts a turn near it', ['chain-devil C3'], ['ogre F3'], (state) => legalOptions(state, { moves: false }).at(-1), true, [20, 15], 'chain-devil'],
  ['a hurt giant octopus swims away in its ink', ['giant-octopus C3'], ['strong E3'], () => attackWith('strong', 'slashing', 'giant-octopus'), true, [20, 15], null, 'lake'],
  ['an octopus swims away in its ink from whoever ends a turn beside it', ['octopus C3'], ['ogre D3'], (state) => legalOptions(state, { moves: false }).at(-1), true, [20, 15], null, 'lake'],
];
for (const [title, left, right, act, wanted, die = [20, 15], first = null, map = undefined] of ANSWERS) {
  for (const tactics of KINDS) {
    test(`${title} (${tactics})`, () => {
      const made = set(left, right, { map });
      const [me, foe] = made.state.encounter.combatants.map(({ id }) => id);
      let state = changed(made.state, (copy, get) => { copy.encounter.turn = copy.encounter.order.indexOf(first ?? foe); get(me).used.reaction = false; }, people);
      state = applyOption(withDiceIn(people, state, die), act(state)).state;
      let answered = false;
      for (let i = 0; i < 6 && ['reaction', 'choice'].includes(legalOptions(state, { moves: false })[0]?.kind); i++) {
        const option = decide(state, made.profiles, tactics);
        if (option.who === me && (option.action.use === true || (option.action.type === 'react' && option.action.with !== undefined && option.action.with !== 'no'))) answered = true;
        state = applyOption(state, option).state;
      }
      assert.equal(answered || Boolean(memberOf(state, me).used.reaction), wanted);
    });
  }
}
