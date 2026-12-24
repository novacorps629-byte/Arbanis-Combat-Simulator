// Spells do what the SRD 5.2.1 PDF says: gaps that a check of the stage 1 spells against it found
// on 24 December 2026. Page numbers are the PDF's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed, content, endTurn, fight, onTurnOf, strike, withDice, withDiceIn } from './arena.js';

const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const spells = (state, spell) => legalOptions(state).filter((o) => o.action.type === 'cast' && o.action.spell === spell);
/** Casts a spell with an area at a place. */
function cast(state, spell, area) {
  const [found] = spells(state, spell);
  assert.ok(found, `${spell} isn't an option`);
  return applyOption(state, { ...found, action: { ...found.action, area } });
}
const later = (state, who, change = () => {}, from = content) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, cast_this_turn: { slot: false, quickened: false, leveled: false } });
    change(copy, get);
  }, from);

/** The comparison Wizard with these from the spellbook, or from the Wizard's list, prepared. */
function wizardWith(...prepared) {
  const build = structuredClone(content.characters.get('comparison-wizard'));
  build.choices['class:wizard#prepared'].splice(0, prepared.length, ...prepared);
  return { ...content, characters: new Map(content.characters).set('comparison-wizard', build) };
}

// --- Thunderwave, p. 169: "On a failed save, a creature takes 2d8 Thunder damage and is pushed 10
// feet away from you. On a successful save, a creature takes half as much damage only." ---------------

const waves = wizardWith('thunderwave');
const wizard = (others, setup) => onTurnOf(fight(['comparison-wizard F6'], others, { from: waves, ...setup }), 'comparison-wizard', () => {}, waves);
const EAST = { point: { x: 6, y: 4 } };

test('Thunderwave pushes whoever fails 10 feet away, and nobody who saves', () => {
  const failed = cast(withDiceIn(waves, wizard(['berserker G6']), [20, 1]), 'thunderwave', EAST);
  assert.equal(only(failed.events, 'save')[0].success, false);
  assert.deepEqual(at(failed.state, 'berserker').position, { x: 8, y: 5 });
  const saved = cast(withDiceIn(waves, wizard(['berserker G6']), [20, 20]), 'thunderwave', EAST);
  assert.equal(only(saved.events, 'save')[0].success, true);
  assert.deepEqual(at(saved.state, 'berserker').position, { x: 6, y: 5 });
  assert.ok(at(saved.state, 'berserker').hp < at(wizard(['berserker G6']), 'berserker').hp);
});

test('Thunderwave pushes creatures in a row together, and each straight away from its caster', () => {
  const start = withDiceIn(waves, wizard(['berserker G6', 'warrior-veteran I6']), [20, 1], [20, 1]);
  const { state } = cast(start, 'thunderwave', EAST);
  assert.deepEqual([at(state, 'berserker').position, at(state, 'warrior-veteran').position], [{ x: 8, y: 5 }, { x: 10, y: 5 }]);
  const corner = cast(withDiceIn(waves, wizard(['warrior-veteran G5']), [20, 1]), 'thunderwave', EAST).state;
  assert.deepEqual(at(corner, 'warrior-veteran').position, { x: 8, y: 2 });
});

test('Thunderwave is offered against an enemy on any side, and only where the Cube reaches', () => {
  for (const place of ['G6', 'E6', 'F5', 'F7', 'E5', 'G7', 'I6', 'C6', 'F3']) {
    const state = wizard([`warrior-veteran ${place}`]);
    const [found] = spells(state, 'thunderwave');
    assert.ok(found, place);
    assert.equal(only(applyOption(state, found).events, 'save').length, 1, place);
  }
  assert.deepEqual(spells(wizard(['warrior-veteran J6']), 'thunderwave'), []);
});

// --- Moonbeam, p. 150: "a 5-foot-radius, 40-foot-high Cylinder" ------------------------------------------

test('Moonbeam reaches a flyer below 40 feet, and none above', () => {
  const saves = (up) => {
    const state = onTurnOf(fight(['druid C6'], ['hippogriff K6']), 'druid', (_, get) => { get('hippogriff').altitude = up; });
    return only(cast(state, 'moonbeam', { point: { x: 11, y: 6 } }).events, 'save').length;
  };
  assert.deepEqual([0, 10, 35, 40, 60].map(saves), [1, 1, 1, 0, 0]);
});

// --- Protection from Evil and Good, p. 157: "If the target is already possessed, Charmed, or Frightened by
// such a creature, the target has Advantage on any new saving throw against the relevant effect." ------------

test('Protection from Evil and Good gives Advantage on the next save against an effect it came too late for', () => {
  const mode = (source, protectedFirst) => {
    let state = onTurnOf(fight(['karzith C3'], ['zombie J3', 'bandit J4']), 'karzith');
    if (protectedFirst) state = applyOption(state, legalOptions(state).find(({ id }) => id === 'feature:feat:magic-initiate@background:acolyte:spell:karzith')).state;
    const scared = changed(state, (copy) => {
      copy.characters.karzith.state.conditions.push('frightened');
      copy.encounter.effects.push({
        id: 'effect-99', target: 'karzith', condition: 'frightened', source, label: 'Dread', concentration: false, ends: null,
        escape_dc: null, escape_skill: null, ends_on: [], repeat_save: { ability: 'wis', dc: 15 },
      });
    });
    return only(endTurn(scared).events, 'save')[0].mode;
  };
  assert.deepEqual([mode('zombie', true), mode('zombie', false), mode('bandit', true)], ['advantage', undefined, undefined]);
});

// --- Faerie Fire, p. 129: "Attack rolls against an affected creature or object have Advantage if the
// attacker can see it." -------------------------------------------------------------------------------------

test('Faerie Fire helps only an attacker who can see the creature', () => {
  const start = onTurnOf(fight(['comparison-druid C3', 'bandit G3'], ['tough H3']), 'comparison-druid');
  const lit = cast(withDice(start, [20, 1]), 'faerie-fire', { point: { x: 7, y: 2 } }).state;
  const mode = (change) => only(strike(later(lit, 'bandit', change), 'Scimitar', 'tough').events, 'attack')[0].mode;
  assert.equal(mode(), 'advantage');
  assert.equal(mode((_, get) => { get('bandit').conditions = ['blinded']; }), 'disadvantage');
  // The same for a spell's attack roll.
  const wisp = (change) => {
    const state = later(lit, 'comparison-druid', change);
    return only(applyOption(state, legalOptions(state).find(({ id }) => id === 'spell:starry-wisp:tough')).events, 'attack')[0].mode;
  };
  assert.equal(wisp(), 'advantage');
  assert.equal(wisp((copy) => { copy.characters['comparison-druid'].state.conditions = ['blinded']; }), 'disadvantage');
});

// --- Grease, p. 137: it "covers the ground", and "each creature standing in its area" saves -----------------

test('Grease leaves a flyer alone until it lands in it', () => {
  const oil = wizardWith('grease');
  const start = onTurnOf(fight(['comparison-wizard C3'], ['hippogriff H2', 'bandit H4'], { from: oil }), 'comparison-wizard', (_, get) => { get('hippogriff').altitude = 5; }, oil);
  const { state, events } = cast(start, 'grease', { point: { x: 7, y: 2 } });
  assert.deepEqual(only(events, 'save').map(({ who }) => who), ['bandit']);
  const flying = later(state, 'hippogriff', () => {}, oil);
  assert.deepEqual(only(endTurn(flying).events, 'save'), []);
  const land = { type: 'move', id: 'hippogriff', path: [{ x: 7, y: 1, altitude: 0 }] };
  assert.deepEqual(only(applyOption(flying, { action: land }).events, 'save').map(({ who, ability }) => [who, ability]), [['hippogriff', 'dex']]);
});

// --- Spare the Dying, p. 163: "The range doubles when you reach levels 5 (30 feet), 11 (60 feet), and 17" ----

test('Spare the Dying is offered from twice as far at level 5', () => {
  const offered = (level) => {
    const build = structuredClone(content.characters.get('comparison-cleric'));
    while (build.levels.length < level - 1) build.levels.push({ class_id: 'cleric', hp: 5 });
    const from = { ...content, characters: new Map(content.characters).set('comparison-cleric', build) };
    const state = onTurnOf(fight(['comparison-cleric C3', 'halvard F3', 'thalion I3', 'karzith J3'], ['bandit S3'], { from }), 'comparison-cleric', (copy) => {
      for (const id of ['halvard', 'thalion', 'karzith']) {
        copy.characters[id].state.hp.current = 0;
        copy.characters[id].state.conditions = ['unconscious', 'prone'];
      }
    }, from);
    return spells(state, 'spare-the-dying').map(({ target }) => target);
  };
  assert.deepEqual([offered(3), offered(5)], [['halvard'], ['halvard', 'thalion']]);
});
