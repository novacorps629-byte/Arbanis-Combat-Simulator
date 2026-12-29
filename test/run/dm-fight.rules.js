// A fight that a dungeon master runs with players (P44), move by move and without any files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as engine from '../../engine/dist/index.js';
import { decide } from '../../src/ai/decide.js';
import { tellPlayers } from '../../src/log/players.js';
import { readableLog } from '../../src/log/readable.js';
import { legalOptions, memberOf, whoDecides } from '../../src/rules/fight.js';
import { loadContent } from '../../src/run/content.js';
import * as dm from '../../src/run/dm-fight.js';
import { makeHero } from '../../src/run/heroes.js';

const content = await loadContent();
const { map: cellar } = JSON.parse(readFileSync(new URL('dm/cellar.json', import.meta.url), 'utf8'));
const field = { id: 'meadow', name: 'Meadow', size: [20, 12], light: 'bright' };

const hero = (classId, level, name, change = (state) => state) => {
  const { build } = makeHero({ class: classId, level }, content.catalog, content.coverage, name);
  return { build, state: change(structuredClone(engine.createState(build, content.catalog))) };
};
/** Mira the wizard, Bram the fighter and whoever else, against some enemies: `{ orc: 'C3' }`. */
function begin({ map = field, characters = { mira: hero('wizard', 5, 'Mira'), bram: hero('fighter', 5, 'Bram') }, at = { mira: 'B6', bram: 'D6' }, enemies = [['ogre', 'M6']], players = Object.keys(characters), seed = 'one', ...more } = {}) {
  return dm.startGame({
    id: 'test', name: 'Test', map, characters, players, seed,
    sides: [
      { name: 'party', members: Object.keys(characters).map((id) => ({ use: id, id, at: at[id], profile: 'front-line' })) },
      { name: 'enemies', members: enemies.map(([use, square, called], i) => ({ use, id: `${use}-${i + 1}`, at: square, profile: 'eager-raiders', ...(called ? { called } : {}) })) },
    ],
    ...more,
  }, content);
}
/** Ends turns until it is someone's own turn. */
function until(game, id) {
  for (let i = 0; i < 20; i++) {
    const asks = dm.asksNow(game);
    if (asks.who === id && asks.kind === 'turn') return game;
    dm.take(game, dm.findOption(game, asks.kind === 'turn' ? 'end turn' : 'no'));
  }
  throw new Error(`${id} never had a turn.`);
}
const reopened = (game) => dm.openGame(JSON.parse(JSON.stringify(dm.saveGame(game))), content);
const said = (game) => tellPlayers(dm.untold(game), game.record.events.find(({ type }) => type === 'fight').creatures, dm.PARTY);

test('a fight starts with everyone as they are now, and spends nothing for them', () => {
  const tired = hero('wizard', 5, 'Mira', (state) => ({ ...state, hp: { current: 7, temp: 3 }, spell_slots_spent: [2, 1, 0], conditions: ['poisoned'] }));
  const game = begin({ characters: { mira: tired } });
  const [mira] = dm.standings(game).filter(({ id }) => id === 'mira');
  assert.deepEqual([mira.hp, mira.temp, mira.conditions], [7, 3, ['poisoned']]);
  assert.deepEqual(game.state.characters.mira.state.spell_slots_spent, [2, 1, 0]);
});

test('nobody is asked about anything but the players\' own characters', () => {
  const game = begin({ enemies: [['ogre', 'M6'], ['goblin-warrior', 'M8']], players: ['mira'] });
  for (let i = 0; i < 300 && !game.state.over; i++) {
    assert.equal(whoDecides(game.state), 'mira');
    dm.take(game, decide(game.state, content.profiles));
  }
  assert.ok(game.state.over);
});

test('a fight can be saved and taken up after every move, and goes the same way', () => {
  const play = (reopens) => {
    let game = begin({ map: cellar, at: { mira: 'B2', bram: 'C3' }, enemies: [['ogre', 'K6'], ['goblin-warrior', 'M3']] });
    for (let i = 0; i < 300 && !game.state.over; i++) {
      dm.take(game, decide(game.state, content.profiles));
      if (reopens) game = reopened(game);
    }
    return game;
  };
  const [straight, broken] = [play(false), play(true)];
  assert.ok(straight.state.over);
  const written = (game) => JSON.parse(JSON.stringify(game.record.events));
  assert.deepEqual(written(broken), written(straight));
  // The usual log can be made of it.
  assert.match(readableLog(broken.record.events), /## Result/);
});

test('a fight goes on after the simulator was updated', () => {
  const game = begin();
  const saved = JSON.parse(JSON.stringify(dm.saveGame(game)));
  const [pack] = content.catalog.packs;
  saved.state.rules[pack.id] = 'older';
  assert.match(dm.openGame(saved, content).note, /updated since/);
  assert.equal(reopened(game).note, undefined);
});

test('creatures can have a name of their own', () => {
  const game = begin({ enemies: [['ogre', 'M6', 'Old Grumble']] });
  assert.equal(dm.findCreature(game.state, 'grumble').id, 'ogre-1');
  assert.match(readableLog(game.record.events), /Old Grumble \(M6/);
});

test('whoever is surprised rolls Initiative with Disadvantage (page 13)', () => {
  const game = begin({ surprised: ['ogre-1'] });
  const rolls = game.record.events.filter(({ type }) => type === 'initiative');
  assert.equal(rolls.find(({ who }) => who === 'ogre-1').mode, 'disadvantage');
  assert.notEqual(rolls.find(({ who }) => who === 'mira').mode, 'disadvantage');
});

test('moves in plain words', () => {
  const game = until(begin({ enemies: [['ogre', 'H6'], ['ogre', 'S11']] }), 'bram');
  const { position } = memberOf(game.state, 'bram');
  assert.equal(dm.findOption(game, 'end turn').kind, 'end-turn');
  assert.throws(() => dm.findOption(game, 'move T1'), /can't get to T1 now\. The nearest square it can reach is/);
  assert.throws(() => dm.findOption(game, 'juggle'), /can't do "juggle" now/);
  assert.throws(() => dm.findOption(game, 'move next to nobody'), /Nobody here is called "nobody"/);
  const next = dm.findOption(game, 'move next to ogre 1');
  assert.equal(next.action.type, 'move');
  assert.ok(position);
  dm.take(game, next);
  const attack = dm.findOption(game, 'greatsword at ogre 1');
  assert.equal(attack.id, 'attack:Greatsword:ogre-1');
  // Two of them fit, so it asks.
  assert.throws(() => dm.findOption(game, 'javelin at ogre'), /could be .*Say which/);
});

test('an area goes where it is wanted, and friends in it are named first', () => {
  const game = until(begin({ enemies: [['ogre', 'M6'], ['ogre', 'M9']], at: { mira: 'B6', bram: 'J6' } }), 'mira');
  const fireball = dm.findOption(game, 'spell:fireball');
  const onOgre = dm.changeOption(game, fireball, { at: 'P7' });
  assert.deepEqual(onOgre.action.area.point, { x: 15.5, y: 6.5 });
  const bram = memberOf(game.state, 'bram').position;
  const close = dm.changeOption(game, fireball, { at: 'bram' });
  assert.deepEqual(close.action.area.point, { x: bram.x + 0.5, y: bram.y + 0.5 });
  assert.ok(dm.caughtBy(game, close).includes('bram'));
  assert.match(dm.dangersOf(game, close).join(' '), /takes in Bram/);
  assert.throws(() => dm.changeOption(game, fireball, { level: '9' }), /can't be chosen|no level 9 slot/);
});

test('a spell with more targets and a higher slot', () => {
  const game = until(begin({ enemies: [['ogre', 'M6'], ['ogre', 'M9']] }), 'mira');
  const missiles = dm.changeOption(game, dm.findOption(game, 'spell:magic-missile:ogre-1'), { level: '2', targets: ['ogre-1,ogre-2', 'ogre 1', 'ogre-1'] });
  assert.deepEqual([missiles.action.slot_level, missiles.action.targets], [2, ['ogre-1', 'ogre-2', 'ogre-1', 'ogre-1']]);
  dm.take(game, missiles);
  assert.equal(game.state.characters.mira.state.spell_slots_spent[1], 1);
  assert.throws(() => dm.changeOption(game, dm.findOption(game, 'end turn'), { targets: ['ogre-1'] }), /can't be chosen/);
});

test('a move that showed nothing can be taken back, and no other', () => {
  const game = until(begin(), 'bram');
  const [start, events] = [memberOf(game.state, 'bram').position, game.record.events.length];
  const near = dm.groupOptions(game).moves.filter(({ provokes }) => !provokes).at(0);
  dm.take(game, near);
  dm.take(game, dm.groupOptions(game).moves.filter(({ provokes }) => !provokes).at(0));
  dm.takeBack(game);
  dm.takeBack(game);
  assert.deepEqual(memberOf(game.state, 'bram').position, start);
  assert.equal(game.record.events.length, events);
  assert.throws(() => dm.takeBack(game), /can't be taken back/);
  // It still plays on after that, also from a file.
  const again = reopened(game);
  dm.take(again, dm.findOption(again, 'feature:fighter:second-wind'));
  assert.throws(() => dm.takeBack(again), /dice were rolled/);
  until(again, 'mira');
  assert.throws(() => dm.takeBack(again), /can't be taken back/);
});

test('a step that brings an enemy into view stays done', () => {
  // The ogre is behind a wall with a gap at its end.
  const wall = { ...field, squares: { wall: Array.from({ length: 11 }, (_, i) => `H${i + 1}`) } };
  const game = until(begin({ map: wall, characters: { bram: hero('fighter', 5, 'Bram') }, at: { bram: 'G8' }, enemies: [['shrieker-fungus', 'I8']] }), 'bram');
  assert.ok(dm.standings(game).find(({ id }) => id === 'shrieker-fungus-1').unseen);
  dm.markTold(game);
  dm.take(game, dm.findOption(game, 'move H12'));
  assert.ok(!dm.standings(game).find(({ id }) => id === 'shrieker-fungus-1').unseen);
  assert.deepEqual(said(game), ['Bram moves to H12.', 'Shrieker Fungus 1 is in view at I8.']);
  assert.throws(() => dm.takeBack(game), /showed something new/);
});

test('what the players get never names an enemy out of sight', () => {
  const wall = { ...field, squares: { wall: Array.from({ length: 12 }, (_, i) => `H${i + 1}`) } };
  const game = begin({ map: wall, enemies: [['ogre', 'K6'], ['goblin-warrior', 'M3']] });
  const { creatures } = dm.standingForPlayers(game);
  assert.deepEqual(creatures.map(({ id }) => id).sort(), ['bram', 'mira']);
  assert.ok(creatures.every((c) => !('hp' in c) && !('ac' in c)));
  assert.doesNotMatch(said(game).join(' '), /Ogre|Goblin/);
});

test('the dungeon master can decide things outside the rules', () => {
  const game = until(begin(), 'mira');
  const before = dm.standings(game).find(({ id }) => id === 'ogre-1');
  dm.markTold(game);
  dm.rule(game, [{ type: 'place', id: 'ogre-1', x: 15, y: 1 }, { type: 'effects', id: 'ogre-1', actions: [{ type: 'damage', instances: [{ amount: 9, type: 'fire' }] }, { type: 'add_condition', condition: 'prone' }] }], 'a burning beam falls on the ogre');
  const after = dm.standings(game).find(({ id }) => id === 'ogre-1');
  assert.deepEqual([after.hp, after.at, after.conditions.includes('prone')], [before.hp - 9, 'P2', true]);
  assert.match(said(game).join(' '), /A burning beam falls on the ogre\./);
  assert.match(readableLog(game.record.events), /the dungeon master decides: a burning beam/);
  // Enough of it ends the fight.
  dm.rule(game, [{ type: 'effects', id: 'ogre-1', actions: [{ type: 'damage', instances: [{ amount: 500, type: 'fire' }] }] }], 'the roof comes down');
  assert.equal(game.state.over.winner, 'party');
});

test('an answer can hold from now on, until it is forgotten', () => {
  // The ogre walks past two fighters, who are asked about an Opportunity Attack.
  const game = begin({ characters: { bram: hero('fighter', 5, 'Bram') }, at: { bram: 'D6' }, enemies: [['ogre', 'F6'], ['ogre', 'F8']] });
  let asked = 0;
  for (let i = 0; i < 200 && !game.state.over; i++) {
    const asks = dm.asksNow(game);
    if (asks.kind !== 'turn') {
      asked++;
      assert.ok(!game.record.always.bram?.[asks.about], `${asks.about} was asked again`);
      const options = legalOptions(game.state);
      dm.take(game, options.find(({ id }) => id === 'decline'), { always: true });
      assert.equal(game.record.always.bram[asks.about], 'decline');
    } else dm.take(game, decide(game.state, content.profiles));
  }
  assert.ok(asked > 0, 'nothing was ever asked');
  dm.askAgain(game);
  assert.deepEqual(game.record.always, {});
});

test('a character can be handed to the computer and back', () => {
  const game = until(begin(), 'mira');
  dm.handOver(game, 'bram', false);
  dm.take(game, dm.findOption(game, 'end turn'));
  assert.notEqual(whoDecides(game.state), 'bram');
  dm.handOver(game, 'bram', true);
  assert.ok(dm.isPlayed(game, 'bram'));
  assert.throws(() => dm.handOver(game, 'ogre-1', true), /is an enemy/);
});

test('a fight can be played out by the computer, and stopped by the story', () => {
  const game = begin();
  dm.playOut(game, 1);
  assert.equal(game.state.encounter.round >= 2 || game.state.over !== null, true);
  const other = begin();
  dm.stop(other, 'the ogre gives up');
  assert.deepEqual(other.state.over, { winner: null, reason: 'stopped', rounds: 1 });
  assert.match(readableLog(other.record.events), /Stopped after 1 round\./);
  assert.equal(dm.asksNow(other), null);
  const rest = begin();
  dm.playOut(rest);
  assert.ok(rest.state.over);
});

test('extra damage with a choice of types takes one the target hasn\'t been seen to shrug off, or the one that is asked for', () => {
  const cor = structuredClone(hero('cleric', 7, 'Cor'));
  const { choices } = cor.build;
  choices[Object.keys(choices).find((key) => key.endsWith('#blessed_strikes'))] = ['divine-strike'];
  const game = until(begin({ characters: { cor }, at: { cor: 'C6' }, enemies: [['ogre', 'D6']] }), 'cor');
  const attack = legalOptions(game.state).find(({ action, target }) => action.attack === 'Mace' && target === 'ogre-1').id;
  const typeOf = (option) => option.action.riders.find(({ rider }) => rider === 'divine-strike').type;
  const option = dm.findOption(game, attack);
  assert.equal(typeOf(option), 'necrotic');
  assert.deepEqual(option.choose.rider_type, ['necrotic', 'radiant']);
  assert.equal(typeOf(dm.changeOption(game, option, { set: ['rider_type=radiant'] })), 'radiant');
  assert.throws(() => dm.changeOption(game, option, { set: ['rider_type=fire'] }), /can be necrotic or radiant/);
  assert.ok(dm.groupOptions(game).groups.some(({ choose }) => choose?.rider_type?.includes('radiant')));
  game.state.learnt.party['ogre-1'] = { shrugs: ['necrotic'] };
  assert.equal(typeOf(dm.findOption(game, attack)), 'radiant');
});
