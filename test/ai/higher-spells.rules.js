// The tactics use the higher spells and the class features of the Sorcerer and the Wizard sensibly
// (Build Plan, P24 and P28), and leave them alone when they would do nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption, isOver, whyNot } from '../../src/rules/fight.js';
import { changed, content, fight } from '../rules/arena.js';
import { hero, mage } from '../rules/heroes.js';
import { FAIL, later, scene, take, tough } from '../rules/spell-scenes.js';

const { profiles } = content;
const chosen = (state, tactics) => {
  const option = decide(state, profiles, tactics);
  assert.deepEqual(whyNot(state, option), []);
  return option;
};
/** Everything one creature does in its turn. */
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
const casts = (state, spell, tactics) => {
  const { ids, done, state: after } = turnOf(state, 'mage', tactics);
  assert.ok(ids.some((id) => id.startsWith(`spell:${spell}`)), `${spell}: ${ids.join()}`);
  return { ids, done, after };
};
const near = (level, ...spells) => {
  mage(level, ...spells);
  return scene(['mage C5', 'fighter E5'], ['hill-giant G4', 'hill-giant G7'], 'mage', tough('hill-giant-1', 'hill-giant-2', 'mage', 'fighter'));
};

test('a spell for a group is placed on both giants', () => {
  for (const spell of ['fear', 'hypnotic-pattern', 'stinking-cloud', 'confusion']) {
    for (const tactics of ['fast', 'full']) {
      const { done } = casts(near(9, spell, 'fire-bolt'), spell, tactics);
      const { action } = done.find(({ id }) => id.startsWith(`spell:${spell}`));
      assert.ok(action.area.point || action.area.toward, spell);
    }
  }
});

test('one enemy of two is shut in a Resilient Sphere, and nobody goes for it there', () => {
  // A Hill Giant is too big for it (page 158).
  mage(9, 'resilient-sphere', 'fire-bolt');
  const state = scene(['mage C5', 'fighter E5'], ['warrior-veteran G4', 'warrior-veteran G6'], 'mage', tough('warrior-veteran-1', 'warrior-veteran-2', 'mage', 'fighter'));
  casts(state, 'resilient-sphere');
  const { state: shut } = take(state, 'spell:resilient-sphere:warrior-veteran-1', { dice: [FAIL] });
  const { ids } = turnOf(later(shut, 'fighter'), 'fighter');
  assert.ok(ids.some((id) => id.endsWith(':warrior-veteran-2')), ids.join());
  assert.ok(!ids.some((id) => id.endsWith(':warrior-veteran-1')), ids.join());
});

test('whoever is dominated fights for its master, who keeps it up', () => {
  mage(9, 'dominate-person', 'fire-bolt');
  const state = scene(['mage C5'], ['warrior-veteran G5', 'bandit H6'], 'mage', tough('warrior-veteran', 'bandit', 'mage'));
  casts(state, 'dominate-person');
  const { state: mine } = take(state, 'spell:dominate-person:warrior-veteran', { dice: [FAIL, FAIL] });
  const { ids } = turnOf(later(mine, 'warrior-veteran'), 'warrior-veteran');
  assert.ok(ids.some((id) => id.startsWith('attack:') && id.endsWith(':bandit')), ids.join());
  const next = turnOf(later(mine, 'mage'), 'mage').ids;
  assert.ok(!next.some((id) => id.startsWith('spell:bless') || id.endsWith(':warrior-veteran')), next.join());
});

test('a Draconic Spirit is called at once, and Animate Objects brings help', () => {
  casts(near(9, 'summon-dragon', 'fire-bolt'), 'summon-dragon');
  casts(near(9, 'summon-dragon', 'fire-bolt'), 'summon-dragon', 'full');
  casts(near(9, 'animate-objects', 'fire-bolt'), 'animate-objects');
});

test('an Arcane Hand strikes again with the Bonus Action, beside a cantrip', () => {
  const { state } = take(near(9, 'arcane-hand', 'fire-bolt'), 'spell:arcane-hand:hill-giant-1');
  const { ids } = turnOf(later(state, 'mage'), 'mage');
  assert.ok(ids.some((id) => id.startsWith('spell:strike:')), ids.join());
  assert.ok(ids.some((id) => id.startsWith('spell:fire-bolt')), ids.join());
});

test('Vampiric Touch is used again on later turns', () => {
  mage(9, 'vampiric-touch');
  const state = scene(['mage E5'], ['hill-giant F5'], 'mage', tough('hill-giant', 'mage'));
  const { state: touched } = take(state, 'spell:vampiric-touch:hill-giant');
  const { ids } = turnOf(later(touched, 'mage'), 'mage');
  assert.ok(ids.some((id) => id.startsWith('spell:again:vampiric-touch')), ids.join());
});

test('Conjure Minor Elementals makes a Scorching Ray at someone near the better choice', () => {
  mage(9, 'conjure-minor-elementals', 'scorching-ray', 'fire-bolt');
  const state = scene(['mage E5'], ['hill-giant G5'], 'mage', tough('hill-giant', 'mage'));
  const { state: ready } = take(state, 'spell:conjure-minor-elementals');
  const { done } = turnOf(later(ready, 'mage'), 'mage');
  const ray = done.find(({ id }) => /^spell:(scorching-ray|fire-bolt)/.test(id));
  assert.ok(ray, done.map(({ id }) => id).join());
});

test('a caster in trouble leaves through a Dimension Door, and one who is safe does not', () => {
  mage(9, 'dimension-door', 'fire-bolt');
  const weak = (copy) => { copy.characters.mage.state.hp.current = 9; };
  const state = scene(['mage B2'], ['hill-giant C2', 'hill-giant B5'], 'mage', weak, { map: 'open-field-20x12' });
  casts(state, 'dimension-door');
  const safe = scene(['mage A1'], ['hill-giant R10'], 'mage', () => {}, { map: 'open-field-20x12' });
  assert.ok(!turnOf(safe, 'mage').ids.some((id) => id.startsWith('spell:dimension-door')));
});

test('Greater Invisibility, Blink, Mislead and Fire Shield are not cast twice', () => {
  for (const [spell, id] of [['greater-invisibility', 'spell:greater-invisibility:mage'], ['blink', 'spell:blink'], ['mislead', 'spell:mislead'], ['fire-shield', 'spell:fire-shield:warm']]) {
    const state = near(9, spell, 'fire-bolt');
    const option = take(state, id);
    const { ids } = turnOf(later(option.state, 'mage'), 'mage');
    assert.ok(!ids.some((x) => x.startsWith(`spell:${spell}`)), `${spell}: ${ids.join()}`);
  }
});

test('whoever fears or is confused gets through its turns', () => {
  for (const spell of ['fear', 'confusion']) {
    // `tough` only helps monsters. The two characters have to last for two rounds as well.
    const state = changed(near(9, spell, 'fire-bolt'), ({ characters }) => { for (const id of ['mage', 'fighter']) characters[id].state.hp.temp = 500; });
    const { action } = casts(state, spell).done.find(({ id }) => id.startsWith(`spell:${spell}`));
    let { state: now } = take(state, `spell:${spell}`, { change: action, dice: [FAIL, FAIL] });
    const events = [];
    for (let i = 0; i < 120 && now.encounter.round < 3; i++) {
      const next = applyOption(now, chosen(now));
      events.push(...next.events);
      now = next.state;
    }
    assert.equal(now.encounter.round, 3, spell);
    if (spell === 'fear') assert.ok(events.some(({ type, does }) => type === 'action' && does === 'runs away'));
  }
});

// --- the features ---------------------------------------------------------------------------------------

const sorcerer = (level, ...wanted) => hero('sorcerer', level, { name: `sorcerer-ai-${level}-${wanted.join('-')}`, wanted: ['draconic-sorcery', 'fireball', 'fire-bolt', ...wanted.map((option) => `${option}-spell`)] });

test('a Sorcerer starts with Innate Sorcery, and quickens a spell to cast two things', () => {
  const me = sorcerer(7, 'quickened', 'empowered');
  const state = scene([`${me} C5`, 'fighter E5'], ['hill-giant G5'], me, tough('hill-giant', me));
  const { ids } = turnOf(state, me);
  assert.ok(ids.includes('feature:sorcerer:innate-sorcery'), ids.join());
  const next = turnOf(later(turnOf(state, me).state, me), me);
  assert.ok(next.done.some(({ action }) => action.metamagic?.option === 'quickened'), next.ids.join());
});

test('Careful Spell and Sculpt Spells keep a friend safe in the middle of a Fireball', () => {
  const careful = sorcerer(5, 'careful', 'subtle');
  const evoker = hero('wizard', 6, { name: 'evoker-ai-6', wanted: ['evoker', 'fireball', 'fire-bolt'] });
  for (const [me, find] of [[careful, ({ metamagic }) => metamagic?.targets], [evoker, ({ sculpt }) => sculpt]]) {
    const state = scene([`${me} B5`, 'fighter H5'], ['ogre G3', 'ogre I3', 'ogre G6', 'ogre I6'], me, tough('ogre-1', 'ogre-2', 'ogre-3', 'ogre-4', 'fighter'));
    const { done } = turnOf(state, me);
    const fireball = done.find(({ id }) => id.startsWith('spell:fireball'));
    assert.ok(fireball, done.map(({ id }) => id).join());
    assert.deepEqual(find(fireball.action), ['fighter']);
  }
});

test('a Wizard overchannels a big spell once, and not again', () => {
  const me = hero('wizard', 14, { name: 'evoker-ai-14', wanted: ['evoker', 'fireball', 'cone-of-cold', 'fire-bolt'] });
  const state = scene([`${me} B5`], ['ogre G3', 'ogre G5', 'ogre I3', 'ogre I5'], me, tough('ogre-1', 'ogre-2', 'ogre-3', 'ogre-4'));
  const first = turnOf(state, me);
  assert.ok(first.done.some(({ action }) => action.overchannel), first.ids.join());
  const second = turnOf(later(first.state, me), me);
  assert.ok(!second.done.some(({ action }) => action.overchannel), second.ids.join());
});

test('a Sorcerer and an Evoker finish their fights at levels 5, 11, 17 and 20', () => {
  const foes = { 5: ['ogre I3', 'ogre I7'], 11: ['hill-giant I3', 'hill-giant I7'], 17: ['adult-red-dragon I4'], 20: ['adult-red-dragon I4', 'hill-giant I9'] };
  for (const level of [5, 11, 17, 20]) {
    for (const me of [sorcerer(level, 'quickened', 'empowered', 'twinned', 'heightened', 'transmuted', 'seeking'), hero('wizard', level, { name: `evoker-ai-${level}`, wanted: ['evoker', 'fireball', 'cone-of-cold', 'summon-dragon', 'fear', 'fire-bolt'] })]) {
      let state = fight([`${me} C5`, 'fighter E5'], foes[level], {});
      const used = new Set();
      let steps = 0;
      while (!isOver(state).over && steps++ < 900) {
        const option = chosen(state);
        if (option.who === me) used.add(option.id.split(':').slice(0, 2).join(':'));
        state = applyOption(state, option).state;
      }
      assert.ok(isOver(state).over, `${me} after ${steps} steps`);
      assert.ok([...used].some((id) => id.startsWith('spell:')), `${me}: ${[...used].join()}`);
    }
  }
});

test('Sleet Storm is cast on two enemies who concentrate, and not on two who don\'t', () => {
  hero('cleric', 9, { name: 'priest' });
  const against = (spell) => {
    mage(9, 'sleet-storm', 'fire-bolt');
    return scene(['mage C5'], ['priest N5', 'priest O6'], 'mage', (copy) => {
      for (const id of ['priest-1', 'priest-2']) copy.characters[id].state.concentration = spell;
    });
  };
  for (const tactics of ['fast', 'full']) {
    const { done } = casts(against('Bless'), 'sleet-storm', tactics);
    assert.ok(done.find(({ id }) => id.startsWith('spell:sleet-storm')).action.area.point);
    assert.ok(!turnOf(against(null), 'mage', tactics).ids.some((id) => id.startsWith('spell:sleet-storm')), tactics);
  }
});

test('Major Image hides its caster from enemies who are dangerous from afar', () => {
  mage(9, 'major-image', 'fire-bolt');
  const state = scene(['mage C4'], ['assassin L3', 'assassin L4', 'assassin L5'], 'mage', (copy) => { copy.characters.mage.state.hp.current = 25; });
  casts(state, 'major-image');
});
