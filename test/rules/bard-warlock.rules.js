// Bard (College of Lore) and Warlock (Fiend Patron) class features and spells of levels 1 to 5
// (Build Plan, P26). Page numbers are from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, context, createFight, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { content, fight, onTurnOf } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, find, has, later, lost, MAKE, only, scene, take, tough, until } from './spell-scenes.js';

const bard = (level, ...wanted) => hero('bard', level, {
  name: `bard-${level}-${wanted.join('-') || 'base'}`,
  wanted: ['college-of-lore', 'dissonant-whispers', 'compulsion', 'power-word-heal', 'power-word-kill', ...wanted],
});
const warlock = (level, ...wanted) => hero('warlock', level, {
  name: `warlock-${level}-${wanted.join('-') || 'base'}`,
  wanted: ['fiend-patron', 'eldritch-blast', 'hex', 'hellish-rebuke', ...wanted],
});
const both = (...changes) => (copy, get) => changes.forEach((change) => change(copy, get));
const freshBard = (id, spent = 0) => (copy) => { copy.characters[id].state.uses_spent['bard:bardic-inspiration'] = spent; };

// --- Bard & College of Lore features --------------------------------------------------------------

test('Font of Inspiration: expend a spell slot (no action) to regain one Bardic Inspiration die (page 32)', () => {
  const me = bard(5);
  const state = scene([`${me} C5`, 'fighter E5'], ['ogre G5'], me, both(tough('ogre'), freshBard(me, 2)));
  const beforeSlots = state.characters[me].state.spell_slots_spent[0] ?? 0;
  const opt = legalOptions(state).find((o) => o.action.feature === 'bard:font-of-inspiration' && o.action.level === 1);
  assert.ok(opt, 'Font of Inspiration should be offered for a level 1 slot');
  assert.equal(opt.cost, 'free');
  const { state: after } = take(state, opt);
  assert.equal(after.characters[me].state.uses_spent['bard:bardic-inspiration'], 1);
  assert.equal(after.characters[me].state.spell_slots_spent[0], beforeSlots + 1);
});

test('Countercharm: Reaction to reroll a failed save against Charmed or Frightened with Advantage (page 32)', () => {
  const me = bard(7);
  mage(5, 'fear');
  const state = scene(['mage C5'], [`${me} E5`, 'fighter E6'], 'mage', both(tough(me, 'fighter'), freshBard(me, 0)));
  let askedCountercharm = false;
  const { events } = take(state, 'spell:fear', {
    change: { area: { toward: { x: 4, y: 4 } } },
    dice: [[20, 1], [20, 1], [20, 20], [20, 20]],
    yes: (o, s) => {
      if (s.encounter.pending?.about?.feature === 'Countercharm') {
        askedCountercharm = true;
        return o.id === 'use';
      }
      return false;
    },
  });
  assert.ok(askedCountercharm, 'Countercharm should be offered on a failed save against Frightened');
  assert.ok(only(events, 'save').some((ev) => ev.success), 'rerolling with Advantage turns the failed save into a success');
});

test('Cutting Words on damage: Reaction subtracts a Bardic Inspiration die from an enemy damage roll (page 35)', () => {
  const me = bard(5);
  const state = scene([`${me} C5`, 'fighter E5'], ['ogre F5'], 'ogre', both(tough('fighter', me), freshBard(me, 0)));
  const plain = take(state, 'attack:Greatclub:fighter', { dice: [[20, 18], [8, 6], [8, 6]] });
  const cut = take(state, 'attack:Greatclub:fighter', {
    dice: [[20, 18], [8, 6], [8, 6], [8, 5]],
    yes: (o, s) => s.encounter.pending?.about?.moment === 'damage_rolled' && o.id === 'use',
  });
  assert.ok(lost(cut.events, 'fighter') < lost(plain.events, 'fighter'), 'Cutting Words reduces the damage taken');
  assert.equal(cut.state.characters[me].state.uses_spent['bard:bardic-inspiration'], 1);
});

test('Peerless Skill: add Bardic Inspiration die on failed attack or check, expended only on success (page 35)', () => {
  const me = bard(14);
  const state = scene([`${me} E5`], ['warrior-veteran F5'], me, both(tough('warrior-veteran'), freshBard(me, 0)));
  // Attack that misses by a few and turns into a hit -> die is expended.
  const atk = legalOptions(state).find((o) => o.kind === 'attack' && o.target === 'warrior-veteran');
  assert.ok(atk);
  const hit = take(state, atk, {
    dice: [[20, 9], [10, 10]],
    yes: (o, s) => s.encounter.pending?.kind === 'peerless_skill' && o.id === 'use',
  });
  assert.equal(only(hit.events, 'attack')[0].hit, true);
  assert.equal(hit.state.characters[me].state.uses_spent['bard:bardic-inspiration'], 1);

  // Attack that still misses even after Peerless Skill -> die is NOT expended.
  const miss = take(state, atk, {
    dice: [[20, 2], [10, 1]],
    yes: (o, s) => s.encounter.pending?.kind === 'peerless_skill' && o.id === 'use',
  });
  assert.equal(only(miss.events, 'attack')[0].hit, false);
  assert.equal(miss.state.characters[me].state.uses_spent['bard:bardic-inspiration'] ?? 0, 0);
});

test('Superior Inspiration: regains Bardic Inspiration up to 2 uses when rolling Initiative (page 33)', () => {
  const me = bard(18);
  const first = fight([`${me} C5`], ['ogre G5'], {});
  const carried = {
    [me]: {
      ...structuredClone(first.characters[me].state),
      uses_spent: { ...first.characters[me].state.uses_spent, 'bard:bardic-inspiration': 5 },
    },
  };
  const setup = { id: 'sup-insp', map: 'open-field-20x12', sides: [{ name: 'left', members: [{ use: me, at: 'C5' }] }, { name: 'right', members: [{ use: 'ogre', at: 'G5' }] }] };
  const second = createFight(setup, content, 1, {}, carried);
  const sheet = engine.computePlaySheet(second.characters[me].build, second.characters[me].state, content.catalog);
  const use = sheet.play.uses.find((u) => u.key === 'bard:bardic-inspiration');
  assert.equal(use.max - use.spent, 2, 'Superior Inspiration restores Bardic Inspiration to 2 uses on Initiative (SRD p. 33)');
});

test('Words of Creation: Power Word Heal and Power Word Kill target a second creature within 10 feet (page 33)', () => {
  const me = bard(20);
  const close = scene([`${me} C5`], ['bandit E5', 'bandit F5'], me, tough(me));
  const opts = engine.combatantOptions(close.encounter, me, context(close)).spells;
  assert.equal(opts.find((s) => s.action.spell === 'power-word-kill')?.targets?.count, 2, 'Words of Creation allows 2 targets for Power Word Kill');
  assert.equal(opts.find((s) => s.action.spell === 'power-word-heal')?.targets?.count, 2, 'Words of Creation allows 2 targets for Power Word Heal');
  const res = engine.applyEncounterAction(
    close.encounter,
    { type: 'cast', id: me, spell: 'power-word-kill', targets: ['bandit-1', 'bandit-2'], slot_level: 9 },
    context(close),
  );
  assert.equal(res.states[me].spell_slots_spent[8], 1, 'casting on two targets within 10 feet succeeds and spends the 9th-level slot');

  // Beyond 10 feet apart must be refused.
  const far = scene([`${me} C5`], ['bandit E5', 'bandit J5'], me, tough(me));
  assert.throws(
    () => engine.applyEncounterAction(
      far.encounter,
      { type: 'cast', id: me, spell: 'power-word-kill', targets: ['bandit-1', 'bandit-2'], slot_level: 9 },
      context(far),
    ),
    /10 feet/,
    'two targets more than 10 feet apart must be refused',
  );
});

// --- Warlock & Fiend Patron features --------------------------------------------------------------

test('Magical Cunning and Eldritch Master: regain half (round up) or all Pact Magic slots (pages 72-73)', () => {
  const w5 = warlock(5);
  const f5 = fight([`${w5} C5`], ['ogre G5'], {});
  const carried5 = { [w5]: { ...structuredClone(f5.characters[w5].state), pact_slots_spent: 2 } };
  const setup5 = { id: 'mc-5', map: 'open-field-20x12', sides: [{ name: 'left', members: [{ use: w5, at: 'C5' }] }, { name: 'right', members: [{ use: 'ogre', at: 'G5' }] }] };
  const s5 = createFight(setup5, content, 1, {}, carried5);
  assert.equal(s5.characters[w5].state.pact_slots_spent, 1, 'Warlock 5 regains ceil(2/2) = 1 Pact slot');
  assert.equal(s5.characters[w5].state.uses_spent['warlock:magical-cunning'], 1);

  const w20 = warlock(20);
  const f20 = fight([`${w20} C5`], ['ogre G5'], {});
  const carried20 = { [w20]: { ...structuredClone(f20.characters[w20].state), pact_slots_spent: 4 } };
  const setup20 = { id: 'mc-20', map: 'open-field-20x12', sides: [{ name: 'left', members: [{ use: w20, at: 'C5' }] }, { name: 'right', members: [{ use: 'ogre', at: 'G5' }] }] };
  const s20 = createFight(setup20, content, 1, {}, carried20);
  assert.equal(s20.characters[w20].state.pact_slots_spent, 0, 'Eldritch Master regains ALL 4 expended Pact slots');
});

test('Mystic Arcanum: level 6 to 9 Warlock spells cast once per Long Rest without a Pact slot (page 72)', () => {
  const me = warlock(17, 'circle-of-death', 'finger-of-death', 'power-word-stun', 'power-word-kill');
  const state = scene([`${me} C5`], ['ogre G5'], me, tough('ogre', me));
  const pactBefore = state.characters[me].state.pact_slots_spent;
  const opt = legalOptions(state).find((o) => o.action.type === 'cast' && o.action.spell === 'circle-of-death' && o.action.free);
  assert.ok(opt, 'Mystic Arcanum 6th-level spell Circle of Death should be offered as a free cast');
  const { state: after, events } = take(state, opt, { change: { area: { point: { x: 6.5, y: 4.5 } } }, dice: [FAIL] });
  assert.equal(after.characters[me].state.pact_slots_spent, pactBefore, 'does not spend a Pact Magic slot');
  assert.ok(lost(events, 'ogre') > 0, 'Circle of Death deals Necrotic damage');
  assert.equal(after.characters[me].state.uses_spent[opt.action.free], 1);
});

test("Dark One's Own Luck: add 1d10 to a failed saving throw or ability check (page 75)", () => {
  const me = warlock(6);
  mage(5, 'hold-person');
  const state = scene(['mage C5'], [`${me} E5`], 'mage', tough(me));
  let asked = false;
  const { state: after, events } = take(state, 'spell:hold-person:' + me, {
    dice: [[20, 8], [10, 10]],
    yes: (o, s) => {
      if (s.encounter.pending?.kind === 'dark_ones_own_luck') {
        asked = true;
        return o.id === 'use';
      }
      return false;
    },
  });
  assert.ok(asked, "Dark One's Own Luck should be offered on a failed saving throw");
  assert.equal(only(events, 'save')[0].success, true);
  assert.equal(has(after, me, 'paralyzed'), false);
  assert.equal(after.characters[me].state.uses_spent['warlock:dark-ones-own-luck'], 1);
});

test('Hurl Through Hell: 8d10 Psychic (none to Fiends), banishes until end of next turn, restorable with Pact slot (page 75)', () => {
  const me = warlock(14);
  const state = scene([`${me} C5`], ['ogre G5'], me, tough('ogre', me));
  const hit = take(state, 'spell:eldritch-blast:ogre', { dice: [MAKE, [10, 5], MAKE, [10, 5], MAKE, [10, 5]] });
  const hurl = legalOptions(hit.state).find((o) => o.action.feature === 'warlock:hurl-through-hell' && o.target === 'ogre');
  assert.ok(hurl, 'Hurl Through Hell is offered after hitting an enemy');
  const { state: hurled, events } = take(hit.state, hurl, { dice: [FAIL] });
  assert.ok(lost(events, 'ogre') >= 8, 'non-Fiend takes 8d10 Psychic damage');
  assert.equal(at(hurled, 'ogre').position, null, 'target disappears from the map');
  assert.equal(has(hurled, 'ogre', 'incapacitated'), true, 'target is Incapacitated while hurled');

  // Returns at the end of the Warlock's next turn.
  const nextTurn = until(hurled, me);
  assert.equal(at(nextTurn.state, 'ogre').position, null, 'still gone at start of next turn');
  const afterNext = take(nextTurn.state, 'end-turn');
  assert.ok(at(afterNext.state, 'ogre').position !== null, 'returns at end of Warlock next turn');
  assert.equal(has(afterNext.state, 'ogre', 'incapacitated'), false);

  // Restore Hurl Through Hell using a Pact Magic slot.
  const restore = legalOptions(later(afterNext.state, me)).find((o) => o.action.feature === 'warlock:hurl-through-hell-restore');
  assert.ok(restore, 'Restore Hurl Through Hell offered when spent');
  const restored = take(later(afterNext.state, me), restore);
  assert.equal(restored.state.characters[me].state.uses_spent['warlock:hurl-through-hell'] ?? 0, 0);
  assert.equal(restored.state.characters[me].state.pact_slots_spent, 1);

  // Fiends take 0 Psychic damage but still disappear.
  const vsFiend = scene([`${me} C5`], ['imp G5'], me, tough('imp', me));
  const hitImp = take(vsFiend, 'spell:eldritch-blast:imp', { dice: [MAKE, [10, 2], MAKE, [10, 2], MAKE, [10, 2]] });
  const hurlImp = take(hitImp.state, legalOptions(hitImp.state).find((o) => o.action.feature === 'warlock:hurl-through-hell'), { dice: [FAIL] });
  assert.equal(lost(hurlImp.events, 'imp'), 0, 'Fiends take no Psychic damage from Hurl Through Hell');
  assert.equal(at(hurlImp.state, 'imp').position, null, 'Fiends still disappear');
});

// --- Bard and Warlock Spells (Levels 1-5) ---------------------------------------------------------

test('Dissonant Whispers: 3d6 Psychic on fail and target immediately uses its Reaction to flee (page 124)', () => {
  const me = bard(3);
  const state = scene([`${me} C5`, 'fighter E5'], ['ogre F5'], me, tough('ogre', 'fighter', me));
  const startX = at(state, 'ogre').position.x;
  const { state: after, events } = take(state, 'spell:dissonant-whispers:ogre', {
    dice: [FAIL, [6, 4], [6, 4], [6, 4]],
  });
  assert.ok(lost(events, 'ogre') > 0, 'deals Psychic damage');
  assert.equal(at(after, 'ogre').used.reaction, true, 'uses the target Reaction');
  assert.ok(at(after, 'ogre').position.x > startX, 'target moves away from the Bard');
});

test('Hellish Rebuke: Reaction when damaged by a visible enemy within 60 feet (page 140)', () => {
  const me = warlock(3);
  const state = scene([`${me} C5`], ['ogre D5'], 'ogre', tough(me, 'ogre'));
  let rebuked = false;
  const { state: after, events } = take(state, 'attack:Greatclub:' + me, {
    dice: [[20, 18], [8, 1], [8, 1], FAIL, [10, 6], [10, 6], [10, 6]],
    yes: (o) => {
      if (o.id.startsWith('hellish-rebuke:')) {
        rebuked = true;
        return true;
      }
      return false;
    },
  });
  assert.ok(rebuked, 'Hellish Rebuke should be offered as a Reaction when damaged');
  assert.ok(lost(events, 'ogre') > 0, 'damager takes Fire damage');
  assert.equal(at(after, me).used.reaction, true);
  assert.equal(after.characters[me].state.pact_slots_spent, 1);
});

test('Hex: extra 1d6 Necrotic on hits, Disadvantage on chosen ability checks, and Bonus Action transfer (page 140)', () => {
  const me = warlock(3);
  const state = scene([`${me} C5`], ['bandit E5', 'ogre G5'], me, tough('ogre', me));
  const { state: hexed } = take(state, 'spell:hex:str:bandit');
  // Check Disadvantage on STR checks for bandit.
  const check = engine.applyEncounterAction(
    hexed.encounter,
    { type: 'check', id: 'bandit', ability: 'str', dc: 12 },
    context(hexed),
  );
  assert.equal(check.result.roll.mode, 'disadvantage', 'Hex imposes Disadvantage on chosen ability checks');

  // Hit bandit with Eldritch Blast -> extra 1d6 Necrotic damage drops the bandit.
  const hit = take(hexed, 'spell:eldritch-blast:bandit', { dice: [MAKE, [10, 10], [6, 6]] });
  assert.ok(only(hit.events, 'damage').some((d) => d.parts.some((p) => p.type === 'necrotic')), 'Hex adds Necrotic damage');
  assert.equal(at(hit.state, 'bandit').defeated, true);

  // Move Hex to ogre on a later turn -> check Disadvantage transfers too.
  const next = later(hit.state, me);
  const move = legalOptions(next).find((o) => o.action.type === 'move_mark' && o.target === 'ogre');
  assert.ok(move, 'Move Hex should be offered after original target drops to 0 HP');
  const moved = take(next, move);
  const ogreCheck = engine.applyEncounterAction(
    moved.state.encounter,
    { type: 'check', id: 'ogre', ability: 'str', dc: 12 },
    context(moved.state),
  );
  assert.equal(ogreCheck.result.roll.mode, 'disadvantage', 'moved Hex keeps Disadvantage on chosen ability checks');
});

test('Compulsion: Charmed enemies within 30 feet move in designated direction on their turn and repeat WIS save (page 117)', () => {
  const me = bard(7);
  const state = scene([`${me} C5`], ['ogre F5', 'ogre F7'], me, tough('ogre-1', 'ogre-2', me));
  const castOpt = legalOptions(state).find((o) => o.action.type === 'cast' && o.action.spell === 'compulsion');
  assert.ok(castOpt);
  const { state: charmed } = take(state, castOpt, { dice: [FAIL, FAIL] });
  assert.equal(has(charmed, 'ogre-1', 'charmed'), true);
  assert.equal(has(charmed, 'ogre-2', 'charmed'), true);

  // Direct them east as a Bonus Action.
  const direct = find(charmed, 'spell:again:compulsion:east');
  const { state: directed } = take(charmed, direct);
  const beforeX = at(directed, 'ogre-1').position.x;

  // On ogre-1's turn it moves east, then repeats its WIS save (succeeding with MAKE ends Compulsion on it).
  const ogreTurn = until(directed, 'ogre-1', { dice: [MAKE] });
  assert.ok(at(ogreTurn.state, 'ogre-1').position.x > beforeX, 'compelled enemy moves east on its turn');
  assert.equal(has(ogreTurn.state, 'ogre-1', 'charmed'), false, 'succeeding on repeat WIS save ends Compulsion');
});
