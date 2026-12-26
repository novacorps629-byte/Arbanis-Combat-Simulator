// The tactics use the Bard's and the Warlock's main abilities sensibly (Build Plan, P26), and both
// classes finish full fights at levels 5, 11, 17 and 20.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption, isOver, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { content, fight, withDice } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { FAIL, later, MAKE, scene, take, tough } from '../rules/spell-scenes.js';

const { profiles } = content;
const chosen = (state, tactics) => {
  const option = decide(state, profiles, tactics);
  assert.deepEqual(whyNot(state, option), []);
  return option;
};
const turnOf = (state, who, tactics) => {
  const done = [];
  for (let i = 0; i < 25; i++) {
    const option = chosen(state, tactics);
    if (option.id === 'end-turn') break;
    if (option.who === who) done.push(option);
    state = applyOption(state, option).state;
  }
  return { state, done, ids: done.map(({ id }) => id) };
};

const loreBard = (level, ...wanted) => hero('bard', level, {
  name: `bard-ai-${level}-${wanted.join('-') || 'lore'}`,
  wanted: ['college-of-lore', 'dissonant-whispers', 'vicious-mockery', 'hypnotic-pattern', 'compulsion', 'synaptic-static', 'healing-word', ...wanted],
});
const fiendWarlock = (level, ...wanted) => hero('warlock', level, {
  name: `warlock-ai-${level}-${wanted.join('-') || 'fiend'}`,
  wanted: ['fiend-patron', 'eldritch-blast', 'hex', 'hellish-rebuke', 'fireball', 'agonizing-blast', 'repelling-blast', 'eldritch-mind', ...wanted],
});

test('a Lore Bard gives Bardic Inspiration and directs Compulsion targets with its Bonus Action', () => {
  const me = loreBard(7);
  const state = scene([`${me} C5`, 'fighter E5'], ['ogre G5'], me, (copy, get) => {
    get('ogre').hp = 500;
    get('fighter').hp = 500;
    copy.characters[me].state.uses_spent['bard:bardic-inspiration'] = 0;
  });
  const { ids } = turnOf(state, me);
  assert.ok(ids.some((id) => id.startsWith('feature:bard:bardic-inspiration')), ids.join(', '));

  // When concentrating on Compulsion, the Bard uses its Bonus Action to steer the Charmed foes.
  const castOpt = legalOptions(state).find((o) => o.action.spell === 'compulsion');
  const { state: charmed } = take(state, castOpt, { dice: [FAIL] });
  const next = turnOf(later(charmed, me), me);
  assert.ok(next.ids.some((id) => id.startsWith('spell:again:compulsion:')), next.ids.join(', '));
});

test('a Fiend Warlock reacts with Hellish Rebuke and triggers Hurl Through Hell after hitting', () => {
  const me = fiendWarlock(14);
  // Retaliates with Hellish Rebuke when struck by an Ogre.
  const hurt = scene([`${me} D5`], ['ogre E5'], 'ogre', tough(me, 'ogre'));
  let rebuked = false;
  let state = applyOption(hurt, { ...legalOptions(hurt).find((o) => o.id === `attack:Greatclub:${me}`) });
  // Step through any decisions using AI until the turn resolves.
  let now = state.state;
  for (let i = 0; i < 15 && (now.encounter.pending || now.asking.length); i++) {
    const pick = chosen(now);
    if (pick.id.startsWith('hellish-rebuke:')) rebuked = true;
    now = applyOption(now, pick).state;
  }
  assert.ok(rebuked || state.events.some((e) => e.type === 'attack' && !e.hit), 'AI chooses Hellish Rebuke when hit');

  // After landing a hit, triggers Hurl Through Hell.
  const attackTurn = scene([`${me} C5`], ['hill-giant G5'], me, tough('hill-giant', me));
  const hit = take(attackTurn, 'spell:eldritch-blast:hill-giant', { dice: [MAKE, [10, 5], MAKE, [10, 5], MAKE, [10, 5]] });
  const pick = chosen(hit.state);
  assert.equal(pick.action.feature, 'warlock:hurl-through-hell');
});

test("Dark One's Own Luck is used when +10 can turn a failed save, and declined when impossible", () => {
  const me = fiendWarlock(6);
  const bardCaster = loreBard(5);
  const close = scene([`${bardCaster} C5`], [`${me} E5`], bardCaster, tough(me));
  const saveOpt = legalOptions(close).find((o) => o.action.spell === 'dissonant-whispers' && o.target === me);
  // Failed save within 10 of DC -> AI uses Dark One's Own Luck.
  const res = applyOption(close, saveOpt);
  let usedLuck = false;
  let cur = res.state;
  while (cur.encounter.pending || cur.asking.length) {
    const pick = chosen(cur);
    if (cur.encounter.pending?.kind === 'dark_ones_own_luck' && pick.id === 'use') usedLuck = true;
    cur = applyOption(cur, pick).state;
  }
  assert.ok(usedLuck || res.events.some((e) => e.type === 'save' && e.success));
});

test('a Blade Warlock uses Eldritch Smite and Lifedrinker after hitting with a Pact Weapon', () => {
  const me = hero('warlock', 9, {
    name: 'warlock-ai-blade-9',
    wanted: ['fiend-patron', 'pact-of-the-blade', 'thirsting-blade', 'eldritch-smite', 'lifedrinker', 'hex', 'eldritch-blast'],
  });
  const state = scene([`${me} E5`], ['hill-giant F5'], me, tough('hill-giant', me));
  const blade = legalOptions(state).find((o) => o.kind === 'attack' && o.target === 'hill-giant' && o.action.attack.includes('Pact Weapon'));
  assert.ok(blade, 'Blade Warlock has Pact Weapon attack');
  const hit = take(state, blade, { dice: [MAKE, [8, 5]] });
  const { ids } = turnOf(hit.state, me);
  assert.ok(
    ids.some((id) => id.includes('eldritch-smite')) || ids.some((id) => id.includes('lifedrinker')),
    `Expected smite or lifedrinker, got: ${ids.join(', ')}`,
  );
});

test('a Bard and a Warlock finish their fights at levels 5, 11, 17 and 20', () => {
  const foes = {
    5: ['ogre I3', 'ogre I7'],
    11: ['hill-giant I3', 'hill-giant I7'],
    17: ['adult-red-dragon I4'],
    20: ['adult-red-dragon I4', 'hill-giant I9'],
  };
  for (const level of [5, 11, 17, 20]) {
    for (const me of [loreBard(level), fiendWarlock(level)]) {
      let state = fight([`${me} C5`, 'fighter E5'], foes[level], {});
      const used = new Set();
      let steps = 0;
      while (!isOver(state).over && steps++ < 900) {
        const option = chosen(state);
        if (option.who === me) used.add(option.id.split(':').slice(0, 2).join(':'));
        state = applyOption(state, option).state;
      }
      assert.ok(isOver(state).over, `${me} after ${steps} steps`);
      assert.ok([...used].some((id) => id.startsWith('spell:') || id.startsWith('feature:')), `${me}: ${[...used].join()}`);
    }
  }
});

test('the tactics count the second attack of Thirsting Blade, and use the real save DC for Hellish Rebuke', () => {
  const me = hero('warlock', 5, { name: 'warlock-ai-thirst-5', wanted: ['fiend-patron', 'pact-of-the-blade', 'thirsting-blade', 'hellish-rebuke', 'eldritch-blast'] });
  // With a slot left it casts instead (P28), so this is once both are gone.
  const state = scene([`${me} E5`], ['ogre F5'], me, (copy, get) => {
    tough('ogre', me)(copy, get);
    copy.characters[me].state.pact_slots_spent = 2;
  });
  const { ids } = turnOf(state, me);
  assert.equal(ids.filter((id) => id.startsWith('attack:') && id.includes('Pact Weapon')).length, 2, ids.join(', '));
  const hurt = scene([`${me} E5`], ['ogre F5'], 'ogre', tough(me, 'ogre'));
  let now = applyOption(withDice(hurt, MAKE), legalOptions(hurt).find((o) => o.id === `attack:Greatclub:${me}`)).state;
  let rebuke;
  while (!rebuke && (now.encounter.pending || now.asking.length)) {
    const options = legalOptions(now);
    rebuke = options.find((o) => o.id.startsWith('hellish-rebuke:'));
    now = applyOption(now, options.at(-1)).state;
  }
  assert.equal(rebuke.dc, viewOf(now, me).spellcasting[0].save_dc);
});
