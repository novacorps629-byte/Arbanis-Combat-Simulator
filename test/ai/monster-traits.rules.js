// The tactics with monsters that fly, burrow, climb, share spaces and mind the light (P30).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distance } from '../../src/core/grid.js';
import { legalOptions, memberOf, observe, whoDecides } from '../../src/rules/fight.js';
import { spaceOf } from '../../src/rules/movement.js';
import { lookAt } from '../../src/ai/score.js';
import { fullProfile } from '../../src/ai/profile.js';
import { changed, content } from '../rules/arena.js';
import { like, playOut, scene, targetsOf, turn } from './tactics.js';

const columns = 'ABCDEFGHIJKLMNOPQRST';
const block = (letters, from = 1, to = 12) => [...letters].flatMap((x) => Array.from({ length: to - from + 1 }, (_, i) => `${x}${from + i}`));
const map = (id, more) => [id, { id, name: id, size: [20, 12], light: 'bright', ...more }];
const from = {
  ...content,
  maps: new Map([...content.maps,
    map('half-sunny', { light: 'dim', squares: { sunlight: block('ABCDEFG') } }),
    map('riverside', { squares: { water: block('GH'), running: block('GH') } }),
    map('pond', { squares: { water: block('FGH', 3, 9) } }),
    map('rampart', { squares: { wall: block('H', 5, 12) } }),
    map('narrow', { squares: { wall: [...block('H', 1, 5), ...block('H', 7, 12)] } }),
  ]),
};
const KINDS = ['fast', 'full'];
const careful = like('disciplined-soldiers');
const set = (left, right, { map: where, profile = careful, change } = {}) => {
  const made = scene(left, right, { profiles: [profile, {}], map: where, from });
  return change ? { ...made, state: changed(made.state, change, made.from) } : made;
};
/** Where the first creature is after its turn, and what it did. */
const after = (made, tactics) => {
  const who = whoDecides(made.state);
  const done = turn(made, tactics);
  return { ...done, me: memberOf(done.state, who), feetTo: (id) => distance(gridOf(done.state), spaceOf(done.state, who), spaceOf(done.state, id)) };
};
const gridOf = (state) => lookAt(observe(state, 'left'), state.encounter.combatants[0].id, fullProfile()).grid;
const each = (title, look) => {
  for (const tactics of KINDS) test(`${title} (${tactics})`, () => look(tactics));
};

each('a flyer that shoots stays up out of reach', (tactics) => {
  const { me, feetTo } = after(set(['pteranodon E5', 'harpy C5'], ['ogre H5']), tactics);
  assert.ok(me.altitude >= 10 || feetTo('ogre') > 40, `${me.altitude} feet up`);
});

each('a flyer with nothing left to do ends its turn 10 feet up, not beside its enemy', (tactics) => {
  const { me, feetTo } = after(set(['manticore E5'], ['ogre I5']), tactics);
  assert.ok(feetTo('ogre') > 5, 'out of reach');
  assert.ok(me.altitude >= 10, `${me.altitude} feet up`);
});

each('a burrower strikes and goes under again when nobody can strike back', (tactics) => {
  const { done, me } = after(set(['bulette E5'], ['ogre I5'], { profile: like('hit-and-run-goblins'), change: (_, get) => { get('ogre').used.reaction = true; } }), tactics);
  assert.deepEqual([...new Set(targetsOf({ done }))], ['ogre']);
  assert.ok(me.altitude < 0, 'under the ground');
});

each('a burrower comes up to attack', (tactics) => {
  const made = set(['bulette E5'], ['ogre I5'], { change: (_, get) => { get('bulette').altitude = -10; } });
  const { done } = after(made, tactics);
  assert.deepEqual([...new Set(targetsOf({ done }))], ['ogre']);
});

each('nobody aims at someone who has burrowed', (tactics) => {
  const made = set(['ogre E5'], ['bulette H5'], { change: (_, get) => { get('bulette').altitude = -10; } });
  assert.deepEqual(targetsOf(after(made, tactics)), []);
});

each('a vampire spawn keeps out of the sunlight', (tactics) => {
  const { me } = after(set(['vampire-spawn J5'], ['ogre E5'], { map: 'half-sunny' }), tactics);
  assert.ok(me.position.x > 6, `it stands in column ${columns[me.position.x]}`);
});

each('a vampire spawn does not stop in running water', (tactics) => {
  const { me } = after(set(['vampire-spawn J5'], ['ogre B5'], { map: 'riverside' }), tactics);
  assert.ok(![6, 7].includes(me.position.x), `it stands in column ${columns[me.position.x]}`);
});

each('a fire elemental goes round the water', (tactics) => {
  const { events } = after(set(['fire-elemental C5'], ['ogre K5'], { map: 'pond' }), tactics);
  assert.deepEqual(events.filter(({ cause }) => cause === 'Water Susceptibility'), []);
});

each('a fire elemental comes into the space of its enemies', (tactics) => {
  const { events } = after(set(['fire-elemental C5'], ['ogre G5']), tactics);
  assert.ok(events.some(({ cause }) => cause === 'Fire Form'));
});

each('a fire elemental does not burn its friends', (tactics) => {
  const { events } = after(set(['fire-elemental A5', 'ogre D5'], ['bandit-captain H5']), tactics);
  assert.deepEqual(events.filter((e) => e.type === 'hp' && e.who === 'ogre' && e.cause === 'Fire Form'), []);
});

each('a wraith goes through a wall and does not end its turn in it', (tactics) => {
  const { me } = after(set(['wraith F6'], ['ogre J6'], { map: 'rampart' }), tactics);
  assert.ok(me.position.x > 7, `it is in column ${columns[me.position.x]}`);
});

each('an ochre jelly flows through a narrow gap to its enemy', (tactics) => {
  let made = set(['black-pudding E5'], ['ogre J6'], { map: 'narrow' });
  const { done } = after(made, tactics);
  assert.ok(done.some(({ kind }) => kind === 'move'));
  assert.ok(done.some(({ to }) => to && columns.indexOf(to[0]) > 7), `${done.map(({ label }) => label)}`);
});

each('a berserk golem attacks its nearest friend', (tactics) => {
  const made = set(['clay-golem C5', 'ogre F5'], ['bandit J5'], { change: (_, get) => { Object.assign(get('clay-golem'), { berserk: true, hp: 40 }); } });
  assert.deepEqual([...new Set(targetsOf(after(made, tactics)))], ['ogre']);
});

test('a swarm gets into its enemy\'s space or beside it, and attacks', () => {
  assert.deepEqual([...new Set(targetsOf(after(set(['swarm-of-rats C5'], ['bandit F5']), 'fast')))], ['bandit']);
});

test('whole fights with these monsters come to an end', () => {
  const pairs = [
    ['bulette E5', 'ogre I5'], ['ankheg E5', 'ogre I5'], ['xorn E5', 'ogre I5'], ['purple-worm C4', 'young-red-dragon L5'], ['wraith E5', 'ogre I5'],
    ['fire-elemental E5', 'water-elemental I5'], ['swarm-of-insects E5', 'bandit I5'], ['vampire-spawn E5', 'ogre I5'], ['air-elemental E5', 'earth-elemental I5'],
    ['mimic E5', 'ogre I5'], ['flesh-golem E5', 'ogre I5'], ['gelatinous-cube E5', 'gibbering-mouther I5'], ['giant-spider E5', 'phase-spider I5'],
  ];
  for (const [left, right] of pairs) {
    for (const where of ['open-field-20x12', 'rampart']) {
      const { state } = playOut(scene([left], [right], { from, map: where }), () => {}, 'fast');
      assert.ok(state.over, `${left} and ${right} on ${where}`);
      if (process.env.SHOW) console.log(left, right, where, JSON.stringify(state.over), state.encounter.round);
    }
  }
});

test('a burrower has its options, and nobody else is offered the ground below', () => {
  const ids = (who) => legalOptions(set([`${who} E5`], ['ogre I5']).state).map(({ id }) => id);
  assert.ok(ids('bulette').includes('move:E5:under'));
  assert.ok(ids('bulette').includes('action:dash:burrow') || ids('bulette').some((id) => id.includes('dash')));
  assert.ok(!ids('ogre').some((id) => id.endsWith(':under')));
});
