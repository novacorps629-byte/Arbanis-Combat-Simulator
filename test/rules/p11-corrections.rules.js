// Corrections to P11 after an independent review (24 December 2026): the comparison Cleric, Druid
// and Wizard. Page numbers are from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { parseSquare } from '../../src/core/grid.js';
import { applyOption, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { character } from '../engine-trial/fight.js';
import { calmly, content, endTurn, fight, onTurnOf, strike, withDice, withDiceIn } from './arena.js';

const CLERIC = 'comparison-cleric';
const DRUID = 'comparison-druid';
const WIZARD = 'comparison-wizard';
const hp = (state, id) => viewOf(state, id).hp;
const ids = (state) => legalOptions(state).map(({ id }) => id);
const scene = (left, right, who, change = () => {}, setup = {}) =>
  onTurnOf(fight(left, right, setup), who, (copy, get) => {
    for (const { state } of Object.values(copy.characters)) state.heroic_inspiration = false;
    change(copy, get);
  }, setup.from);
const withMap = (map) => ({ ...content, maps: new Map([...content.maps, [map.id, { type: 'map', squares: {}, ...map }]]) });
const middle = (name) => { const { x, y } = parseSquare(name); return { x: x + 0.5, y: y + 0.5 }; };
const moonbeam = (state, name) => ({ action: { ...legalOptions(state).find(({ action }) => action.spell === 'moonbeam').action, area: { point: middle(name) } } });

test('nobody casts Shield while they rage (page 28)', () => {
  const build = structuredClone(character('Rager', 'barbarian', 'sage', { int: 2, con: 1 }, []));
  build.levels = [{ class_id: 'wizard', hp: 4 }, { class_id: 'wizard', hp: 4 }];
  build.choices['class:wizard#cantrips'] = ['fire-bolt', 'ray-of-frost', 'shocking-grasp'];
  build.choices['class:wizard#spellbook'] = ['shield', 'magic-missile', 'mage-armor', 'sleep', 'burning-hands', 'feather-fall'];
  build.choices['class:wizard:2#spellbook'] = ['grease', 'thunderwave'];
  build.choices['class:wizard:2#expertise'] = ['arcana'];
  build.choices['class:wizard#prepared'] = ['shield', 'magic-missile', 'mage-armor', 'sleep', 'grease'];
  const from = { ...content, characters: new Map([...content.characters, ['rager', build]]) };
  const asked = (rages) => {
    const start = scene(['bandit C4'], ['rager C3'], 'bandit', (copy) => {
      if (!rages) return;
      const { build: mine, state } = copy.characters.rager;
      copy.characters.rager.state = engine.applyAction(mine, state, content.catalog, { type: 'activate', key: 'barbarian:rage' }).state;
    }, { from });
    return strike(withDiceIn(from, start, [20, 14]), 'Scimitar', 'rager').state.encounter.pending;
  };
  assert.equal(asked(false)?.about?.feature, 'Shield');
  assert.equal(asked(true), null);
});

test('Moonbeam can be moved on later turns, not on the turn it is cast (page 151)', () => {
  const start = scene([`${DRUID} C3`], ['bandit H3', 'tough N3'], DRUID);
  const cast = calmly(start, moonbeam(start, 'H3')).state;
  const again = (state) => onTurnOf(state, DRUID, (_, get) => { get(DRUID).used.action = false; });
  const move = { action: { type: 'move_zone', id: DRUID, zone: cast.encounter.zones[0].id, point: middle('N3') } };
  assert.match(whyNot(again(cast), move).join(' '), /later turn/);
  assert.ok(!legalOptions(again(cast)).some(({ action }) => action.type === 'move_zone'));
  const later = again(calmly(cast, legalOptions(cast).find(({ id }) => id === 'end-turn')).state);
  assert.deepEqual(whyNot(later, move), []);
});

test('Preserve Life reaches nobody behind Total Cover (pages 40, 179 and 190)', () => {
  const wall = (tall) => ({ id: 'walled', name: 'Walled', size: [10, 8], light: 'bright', walls: tall ? [{ from: [4, 0], to: [4, 8], blocks: ['move', 'sight'] }] : [] });
  const heal = { action: { type: 'feature', id: CLERIC, feature: 'cleric:preserve-life', shares: { halvard: 5 } } };
  const at = (tall) => scene([`${CLERIC} C3`, 'halvard F3', 'thalion C5'], ['bandit I3'], CLERIC, (copy) => {
    copy.characters.halvard.state.hp.current = 5;
    copy.characters.thalion.state.hp.current = 5;
  }, { map: 'walled', from: withMap(wall(tall)) });
  const shared = (state) => Object.keys(legalOptions(state).find(({ action }) => action.feature === 'cleric:preserve-life').action.shares).sort();
  assert.deepEqual([whyNot(at(false), heal), shared(at(false))], [[], ['halvard', 'thalion']]);
  assert.match(whyNot(at(true), heal).join(' '), /Total Cover/);
  assert.deepEqual(shared(at(true)), ['thalion']);
});

test("Land's Aid is offered for those just past 60 feet, whom its Sphere still reaches (page 46)", () => {
  const at = (far) => scene([`${DRUID} C3`, `halvard ${far}3`], ['bandit P4'], DRUID, (copy) => { copy.characters.halvard.state.hp.current = 10; });
  const aid = (state) => legalOptions(state).find(({ action, target }) => action.feature === 'druid:lands-aid' && target === 'halvard');
  const start = at('Q'); // 70 feet away
  const { state } = applyOption(start, aid(start));
  assert.ok(hp(state, 'halvard') > 10);
  assert.ok(hp(state, 'bandit') < hp(start, 'bandit'));
  assert.equal(aid(at('S')), undefined, '80 feet is too far');
});

test('Moonbeam, Starry Wisp and Faerie Fire give Dim Light in the dark (pages 129, 151 and 165)', () => {
  const from = withMap({ id: 'dark-room', name: 'Dark', size: [14, 8], light: 'dark' });
  const start = scene([`${DRUID} C3`, `${WIZARD} C4`], ['bandit H3', 'tough H5'], DRUID, () => {}, { map: 'dark-room', from });
  const seen = (state) => legalOptions(onTurnOf(state, WIZARD, () => {}, from))
    .filter(({ id }) => id.startsWith('spell:magic-missile:')).map(({ target }) => target).sort();
  assert.deepEqual(seen(start), []);

  const lit = calmly(start, moonbeam(start, 'H3')).state;
  assert.deepEqual(seen(lit), ['bandit'], 'the Cylinder is one square wide');

  const wisp = legalOptions(start).find(({ action, target }) => action.spell === 'starry-wisp' && target === 'bandit');
  // It isn't seen, so the spell has to be aimed at it by hand.
  const aimed = wisp ?? { action: { type: 'cast', id: DRUID, spell: 'starry-wisp', targets: ['bandit'] } };
  const shining = calmly(withDiceIn(from, start, [20, 19], [20, 19], [8, 1]), aimed).state;
  assert.deepEqual(seen(shining), ['bandit', 'tough'], '10 feet around it');

  // The light goes along with whoever sheds it, and ends with the spell.
  const away = onTurnOf(shining, DRUID, (_, get) => { get('bandit').position = parseSquare('M8'); }, from);
  assert.deepEqual(seen(endTurn(away).state), ['bandit']);
});
