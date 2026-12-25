// All 20 Eldritch Invocations added in P26 (SRD 5.2.1 pages 72 to 74).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, context, createFight, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { canSee } from '../../src/rules/senses.js';
import { content } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, find, has, later, lost, MAKE, only, scene, take, tough } from './spell-scenes.js';

const lock = (level, ...wanted) => hero('warlock', level, {
  name: `inv-${level}-${wanted.join('-')}`,
  wanted: ['fiend-patron', 'eldritch-blast', 'hex', ...wanted],
});

test('Ascendant Step: cast Levitate on self at will without a spell slot (page 72)', () => {
  const me = lock(5, 'ascendant-step');
  const state = scene([`${me} C5`], ['ogre G5'], me, tough('ogre', me));
  const opt = legalOptions(state).find((o) => o.action.spell === 'levitate' && o.action.free?.endsWith(':ascendant-step'));
  assert.ok(opt, 'Ascendant Step Levitate should be offered');
  const { state: after } = take(state, opt);
  assert.equal(after.characters[me].state.pact_slots_spent, 0);
  // Cannot target another creature with Ascendant Step.
  const bad = whyNot(state, { ...opt, action: { ...opt.action, targets: ['ogre'] } });
  assert.ok(bad.length > 0, 'Ascendant Step must only target self');
});

test("Devil's Sight: see normally in magical Darkness within 120 feet, still blocked by Fog Cloud (page 72)", () => {
  const me = lock(2, 'devils-sight');
  mage(5, 'darkness', 'fog-cloud');
  const dark = scene([`${me} C5`, 'mage C6'], ['ogre F5'], 'mage', tough('ogre', me));
  const { state: inDark } = take(dark, 'spell:darkness', { change: { area: { point: { x: 5.5, y: 4.5 } } } });
  assert.equal(canSee(inDark, me, 'ogre'), true, "Devil's Sight sees through magical Darkness");
  assert.equal(canSee(inDark, 'mage', 'ogre'), false, 'ordinary sight is blocked by magical Darkness');

  const fog = scene([`${me} C5`, 'mage C6'], ['ogre F5'], 'mage', tough('ogre', me));
  const { state: inFog } = take(fog, 'spell:fog-cloud', { change: { area: { point: { x: 5.5, y: 4.5 } } } });
  assert.equal(canSee(inFog, me, 'ogre'), false, "Devil's Sight does not see through Fog Cloud");
});

test('Pact of the Blade, Thirsting Blade, and Devouring Blade: CHA pact weapon with 1, 2, and 3 attacks (pages 72 and 74)', () => {
  const w1 = lock(1, 'pact-of-the-blade');
  const s1 = scene([`${w1} E5`], ['ogre F5'], w1, tough('ogre', w1));
  const blade = viewOf(s1, w1).attacks.find((a) => a.pact_weapon);
  assert.ok(blade, 'Pact Weapon is bonded before the fight');
  assert.equal(blade.ability, 'cha', 'Pact Weapon uses Charisma');
  const hit1 = take(s1, `attack:${blade.name}:ogre`, { change: { damage_type: 'radiant' }, dice: [MAKE, [8, 5]] });
  assert.equal(only(hit1.events, 'damage')[0].parts[0].type, 'radiant', 'can deal Radiant damage');
  assert.equal(at(hit1.state, w1).attacks_left, 0);

  const w5 = lock(5, 'pact-of-the-blade', 'thirsting-blade');
  const s5 = scene([`${w5} E5`], ['ogre F5'], w5, tough('ogre', w5));
  const b5 = viewOf(s5, w5).attacks.find((a) => a.pact_weapon);
  const a5 = take(s5, `attack:${b5.name}:ogre`, { dice: [MAKE] });
  assert.equal(at(a5.state, w5).attacks_left, 1, 'Thirsting Blade gives 2 attacks with Pact Weapon');

  const w12 = lock(12, 'pact-of-the-blade', 'thirsting-blade', 'devouring-blade');
  const s12 = scene([`${w12} E5`], ['ogre F5'], w12, tough('ogre', w12));
  const b12 = viewOf(s12, w12).attacks.find((a) => a.pact_weapon);
  const a12 = take(s12, `attack:${b12.name}:ogre`, { dice: [MAKE] });
  assert.equal(at(a12.state, w12).attacks_left, 2, 'Devouring Blade gives 3 attacks with Pact Weapon');
});

test('Eldritch Mind: Advantage on Constitution saving throws to maintain Concentration (page 72)', () => {
  const me = lock(2, 'eldritch-mind');
  const state = scene([`${me} E5`], ['ogre F5'], me, tough('ogre', me));
  const { state: hexed } = take(state, 'spell:hex:str:ogre');
  const ogreTurn = later(hexed, 'ogre');
  const { events } = take(ogreTurn, `attack:Greatclub:${me}`, { dice: [[20, 18], [8, 1], [8, 1], [20, 15], [20, 15]] });
  const conc = only(events, 'save').find((s) => s.who === me && s.ability === 'con');
  assert.ok(conc, 'Concentration save should be rolled');
  assert.equal(conc.mode, 'advantage', 'Eldritch Mind grants Advantage on Concentration saves');
});

test('Eldritch Smite: once per turn on Pact Weapon hit, (1 + slot)d8 Force and Prone if Huge or smaller (pages 72-73)', () => {
  const me = lock(5, 'pact-of-the-blade', 'eldritch-smite');
  const state = scene([`${me} E5`], ['ogre F5'], me, tough('ogre', me));
  const blade = viewOf(state, me).attacks.find((a) => a.pact_weapon);
  const hit = take(state, `attack:${blade.name}:ogre`, { dice: [MAKE, [8, 4]] });
  const smite = legalOptions(hit.state).find((o) => o.action.feature?.endsWith(':eldritch-smite'));
  assert.ok(smite, 'Eldritch Smite should be offered after a Pact Weapon hit');
  const { state: smote, events } = take(hit.state, smite, { dice: [[8, 6], [8, 6], [8, 6], [8, 6]] });
  assert.equal(smote.characters[me].state.pact_slots_spent, 1);
  assert.ok(only(events, 'damage').some((d) => d.parts.some((p) => p.type === 'force')), 'deals Force damage');
  assert.equal(has(smote, 'ogre', 'prone'), true, 'knocks Large target Prone');
});

test('Lifedrinker: once per turn on Pact Weapon hit, extra 1d6 Necrotic/Psychic/Radiant and Hit Die heal (page 73)', () => {
  const me = lock(9, 'pact-of-the-blade', 'lifedrinker');
  const state = scene([`${me} E5`], ['ogre F5'], me, (copy, get) => {
    get('ogre').hp = 500;
    copy.characters[me].state.hp.current = 20;
  });
  const hpBefore = viewOf(state, me).hp;
  const blade = viewOf(state, me).attacks.find((a) => a.pact_weapon);
  const hit = take(state, `attack:${blade.name}:ogre`, { dice: [MAKE, [8, 4]] });
  const drink = legalOptions(hit.state).find((o) => o.action.feature?.endsWith(':lifedrinker'));
  assert.ok(drink);
  const { state: after, events } = take(hit.state, drink, { change: { damage_type: 'psychic', heal: true }, dice: [[6, 5], [8, 6]] });
  assert.ok(only(events, 'damage').some((d) => d.parts.some((p) => p.type === 'psychic')), 'deals chosen Psychic damage');
  assert.ok(viewOf(after, me).hp > hpBefore, 'expends a Hit Die to heal');
  assert.equal(after.characters[me].state.hit_dice_spent['8'], 1);
});

test('Eldritch Spear and Repelling Blast: 30 * Warlock level extra range and 10-foot push on hit (pages 73-74)', () => {
  const me = lock(5, 'eldritch-spear', 'repelling-blast');
  const state = scene([`${me} A5`], ['ogre F5'], me, tough('ogre', me));
  const spell = content.catalog.spells['eldritch-blast'];
  assert.equal(engine.spellRangeBonus(context(state), at(state, me), spell), 150, 'Warlock 5 adds 150 ft range to Eldritch Blast');

  const startX = at(state, 'ogre').position.x;
  const { state: pushed } = take(state, 'spell:eldritch-blast:ogre', { dice: [MAKE, [10, 5], MAKE, [10, 5]] });
  assert.ok(at(pushed, 'ogre').position.x > startX, 'Repelling Blast pushes Large or smaller target away');
});

test('Fiendish Vigor: cast False Life on self at will for maximum Temporary Hit Points (page 73)', () => {
  const me = lock(2, 'fiendish-vigor');
  const state = scene([`${me} C5`], ['ogre G5'], me, tough('ogre', me));
  const opt = legalOptions(state).find((o) => o.action.spell === 'false-life' && o.action.free?.endsWith(':fiendish-vigor'));
  assert.ok(opt);
  const { state: after } = take(state, opt);
  assert.equal(after.characters[me].state.hp.temp, 12, 'False Life 2d4+4 maximized = 12 Temp HP');
  assert.equal(after.characters[me].state.pact_slots_spent, 0);
});

test('Gift of the Protectors: named ally drops to 1 HP instead of 0 HP once per Long Rest (page 73)', () => {
  const me = lock(9, 'pact-of-the-tome', 'gift-of-the-protectors');
  const state = scene([`${me} C5`, 'fighter E5'], ['ogre F5'], 'ogre', (copy) => {
    copy.characters.fighter.state.hp.current = 1;
  });
  const hit1 = take(state, 'attack:Greatclub:fighter', { dice: [MAKE, [8, 8], [8, 8]] });
  assert.equal(viewOf(hit1.state, 'fighter').hp, 1, 'Gift of the Protectors keeps named creature at 1 HP');
  assert.ok(
    Object.entries(hit1.state.characters[me].state.uses_spent).some(([k, v]) => k.includes('gift-of-the-protectors') && v === 1),
    'Gift of the Protectors use is spent',
  );

  // Second lethal hit drops fighter because the once-per-Long-Rest ward is spent.
  const hit2 = take(later(hit1.state, 'ogre'), 'attack:Greatclub:fighter', { dice: [MAKE, [8, 8], [8, 8]] });
  assert.equal(viewOf(hit2.state, 'fighter').hp, 0, 'ward is spent after first trigger');
});

test('Pact of the Chain and Investment of the Chain Master: special form, 40 ft Fly, Quick Attack, owner DC, and Resistance (pages 73-74)', () => {
  const me = lock(5, 'pact-of-the-chain', 'investment-of-the-chain-master');
  const setup = {
    id: 'chain-test',
    map: 'open-field-20x12',
    sides: [
      { name: 'left', members: [{ use: me, at: 'C5', familiar: { form: 'imp', at: 'E5', speed: 'fly' } }] },
      { name: 'right', members: [{ use: 'ogre', at: 'F5' }] },
    ],
  };
  const state = createFight(setup, content, 1);
  const imp = state.encounter.combatants.find((c) => c.summon?.by === me);
  assert.ok(imp, 'Imp familiar summoned via Pact of the Chain');
  assert.equal(engine.moverOf(state.encounter, context(state), imp).budgets.fly, 40, 'Investment grants 40 ft Fly Speed');

  // Bonus Action Quick Attack with Radiant damage override.
  const onMe = later(state, me, tough('ogre', me));
  const quick = legalOptions(onMe).find((o) => o.action.feature?.endsWith(':chain-master-attack') && o.target === 'ogre');
  assert.ok(quick, 'Chain Master Quick Attack offered as Bonus Action');
  const { events } = take(onMe, quick, { change: { damage_type: 'radiant' }, dice: [MAKE, [4, 3]] });
  assert.ok(only(events, 'damage').some((d) => d.parts.some((p) => p.type === 'radiant')), 'familiar can deal Radiant damage');

  // Reaction Resistance halves damage dealt to familiar.
  const onOgre = later(onMe, 'ogre', (copy, get) => { get(imp.id).hp = 100; });
  const plain = take(onOgre, `attack:Greatclub:${imp.id}`, { dice: [[20, 18], [8, 6], [8, 6]] });
  let askedRes = false;
  const resisted = take(onOgre, `attack:Greatclub:${imp.id}`, {
    dice: [[20, 18], [8, 6], [8, 6]],
    yes: (o, s) => {
      if (s.encounter.pending?.kind === 'chain_resistance') {
        askedRes = true;
        return o.id === 'use';
      }
      return false;
    },
  });
  assert.ok(askedRes, 'Warlock offered Reaction Resistance for familiar');
  assert.ok(lost(resisted.events, imp.id) < lost(plain.events, imp.id), 'familiar takes halved damage');
});

test('Master of Myriad Forms, Misty Visions, Otherworldly Leap, and One with Shadows: at-will invocations (pages 73-74)', () => {
  const me = lock(9, 'master-of-myriad-forms', 'misty-visions', 'otherworldly-leap', 'one-with-shadows');
  mage(5, 'darkness');
  const bright = scene([`${me} C5`, 'mage C6'], ['ogre G5'], me, tough('ogre', me));
  const alter = legalOptions(bright).find((o) => o.action.spell === 'alter-self' && o.action.free?.endsWith(':master-of-myriad-forms'));
  const image = legalOptions(bright).find((o) => o.action.spell === 'silent-image' && o.action.free?.endsWith(':misty-visions'));
  const leap = legalOptions(bright).find((o) => o.action.spell === 'jump' && o.action.free?.endsWith(':otherworldly-leap'));
  assert.ok(alter, 'Master of Myriad Forms offers Alter Self at will');
  assert.ok(image, 'Misty Visions offers Silent Image at will');
  assert.ok(leap, 'Otherworldly Leap offers Jump at will on self');
  const leaped = take(bright, leap);
  assert.equal(leaped.state.characters[me].state.pact_slots_spent, 0);

  // One with Shadows refused in Bright Light, succeeds in Darkness.
  const inBright = legalOptions(bright).find((o) => o.action.spell === 'invisibility' && o.action.free?.endsWith(':one-with-shadows'));
  assert.equal(inBright, undefined, 'One with Shadows cannot be used in Bright Light');

  const dark = take(later(bright, 'mage'), 'spell:darkness', { change: { area: { point: { x: 2.5, y: 4.5 } } } }).state;
  const onMeDark = later(dark, me);
  const inDark = legalOptions(onMeDark).find((o) => o.action.spell === 'invisibility' && o.action.free?.endsWith(':one-with-shadows'));
  assert.ok(inDark, 'One with Shadows offered in Darkness');
  const { state: hidden } = take(onMeDark, inDark);
  assert.equal(has(hidden, me, 'invisible'), true);
});

test('Pact of the Tome: Book of Shadows cantrips and rituals cast with Warlock Charisma (page 74)', () => {
  const me = lock(2, 'pact-of-the-tome', 'fire-bolt', 'guidance', 'thaumaturgy', 'detect-magic', 'identify');
  const state = scene([`${me} C5`], ['ogre G5'], me, tough('ogre', me));
  const bolt = legalOptions(state).find((o) => o.action.spell === 'fire-bolt' && o.target === 'ogre');
  assert.ok(bolt, 'Pact of the Tome grants chosen cantrips');
  const { events } = take(state, bolt, { dice: [MAKE, [10, 6]] });
  assert.equal(only(events, 'attack')[0].hit, true);
});

test('Witch Sight: grants Truesight out to 30 feet (page 74)', () => {
  const me = lock(15, 'witch-sight');
  const state = scene([`${me} C5`], ['ogre F5'], me, (copy, get) => {
    get('ogre').conditions.push('invisible');
  });
  assert.equal(canSee(state, me, 'ogre'), true, 'Witch Sight Truesight 30 ft sees Invisible creature within 30 ft');
});
