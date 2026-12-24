// P16: the rules engine playing on our grid, and our cover and areas compared with its own.
//
//   npm run trial

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  areaSquares as engineAreaSquares, coverDegree, gridDistance, obstacles, previewArea, previewMove,
  reachableSquares, stepBlocked as engineStepBlocked,
} from '../../engine/dist/node.js';
import { areaSquares, cloud } from '../../src/core/area.js';
import { engineGrid } from '../../src/core/engine-grid.js';
import { createGrid, distance, standBlocked, stepBlocked } from '../../src/core/grid.js';
import { createRng, rollDie } from '../../src/core/rng.js';
import { coverFrom, look } from '../../src/core/sight.js';
import { engineRng, Fight, PARTY, square } from '../engine-trial/fight.js';
import { drawnMap, forestRoad } from './drawn-map.js';

// --- the same answers where both can give one -----------------------------------------------------

test('on flat maps with walls that fill squares, our cover, steps and areas match the engine\'s', () => {
  const rng = createRng(16, 'maps');
  const degrees = ['none', 'half', 'three-quarters', 'total'];
  let compared = 0;
  let sealed = 0;
  const pick = (n) => rollDie(rng, n) - 1;
  for (let i = 0; i < 1000; i++) {
    const drawing = Array.from({ length: 9 }, () =>
      Array.from({ length: 9 }, () => (pick(6) === 0 ? '#' : '.')).join('')).join('\n');
    const grid = createGrid(drawnMap(drawing), { settings: { 'area.sphere': 'square' } });
    const space = () => ({ position: { x: pick(8), y: pick(8) }, size: 1 + pick(2) });
    const [a, b, other] = [space(), space(), space()];
    const corners = [0, a.size].flatMap((x) => [0, a.size].map((y) => ({ x: a.position.x + x, y: a.position.y + y })));
    const walls = obstacles([], grid.wallSquares);
    const what = `map ${i}\n${drawing}\n${JSON.stringify([a, b, other])}`;

    assert.equal(distance(grid, a, b), gridDistance(a.position, a.size, b.position, b.size), what);
    const theirs = coverDegree(corners, b, walls, [other]);
    // Nobody stands inside a wall. The engine lets lines slip past where a wall meets another wall
    // or the edge of the map. Ours don't, so there it may give more cover, but only out of sight.
    if (!standBlocked(grid, a.position, a.size) && !standBlocked(grid, b.position, b.size)) {
      const mine = coverFrom(grid, a, b, [other]).degree;
      const engines = theirs.degree.replace('_', '-');
      compared++;
      if (mine !== engines) {
        sealed++;
        assert.ok(degrees.indexOf(mine) > degrees.indexOf(engines), `${mine}, not ${engines}: ${what}`);
        assert.equal(look(grid, a, {}, b).sees, false, what);
      }
    }

    const next = { x: a.position.x + 1, y: a.position.y + pick(2) };
    if (next.x + a.size <= 9 && next.y + a.size <= 9) {
      const blocked = engineStepBlocked({ walls: [], blocked: grid.wallSquares, difficult: new Set() }, a.position, next, a.size);
      assert.equal(stepBlocked(grid, a.position, next, a.size) === null, blocked === null, what);
    }

    const open = createGrid(drawnMap(Array(9).fill('.........').join('\n')), { settings: { 'area.sphere': 'square' } });
    const onMap = (squares) => [...squares].filter((s) => s.split(',').every((n) => n >= 0 && n < 9)).sort();
    for (const shape of ['sphere', 'cylinder', 'cube', 'emanation', 'cone', 'line']) {
      const area = { shape, size: 5 * (1 + pick(4)), width: 5 };
      const placement = { point: { x: pick(8), y: pick(8) }, toward: { x: 8, y: pick(9) } };
      assert.deepEqual([...areaSquares(open, area, a, placement)].sort(),
        onMap(engineAreaSquares(area, a, placement)), `${what} ${JSON.stringify([area, placement])}`);
    }
  }
  assert.ok(compared > 300 && sealed < compared * 0.06, `${sealed} of ${compared} differ`);
});

// --- a fight on our map ---------------------------------------------------------------------------

/** A fight on our map: everyone by name, id and square, in the order they act. */
class MapFight extends Fight {
  constructor(map, who) {
    super(PARTY, engineRng(16));
    this.map = map;
    this.now = {};
    for (const [name, side, at] of who) {
      if (PARTY[name]) this.act({ type: 'add_character', character: name, side });
      else this.act({ type: 'add_monster', monster: name, side });
      this.act({ type: 'place', id: this.last.id, ...square(at) });
    }
    who.forEach((_, i) => this.act({ type: 'set_initiative', id: this.encounter.combatants[i].id, value: 30 - i }));
    this.act({ type: 'start' });
  }
  get last() { return this.encounter.combatants.at(-1); }
  get ids() { return this.encounter.combatants.map((c) => c.id); }
  context() {
    return { ...super.context(), grid: this.map && engineGrid(createGrid(this.map, this.now)) };
  }
  /** What the engine says about an attack, dice aside. */
  shot(attack, from, target) {
    return this.act({ type: 'attack', id: from, target, attack }).notes.join('\n');
  }
}

const smokeOn = (map, x, y) => ({
  clouds: [cloud(createGrid(map), { shape: 'sphere', size: 20 }, { point: { x, y } })],
});

test('Fight 5 on the engine: shooting past the wagon meets Three-Quarters Cover', () => {
  const fight = new MapFight(forestRoad(), [['ranger', 'party', 'B4'], ['bandit', 'enemies', 'H4']]);
  const [ranger, bandit] = fight.ids;
  assert.match(fight.shot('Longbow', ranger, bandit), /Three-Quarters Cover/i);
});

test('Fight 5 on the engine: the ridge costs 5 extra feet, and the wagon is walked around', () => {
  const fight = new MapFight(forestRoad(), [['bandit', 'enemies', 'H4'], ['fighter', 'party', 'A8']]);
  const [bandit] = fight.ids;
  assert.equal(previewMove(fight.encounter, { id: bandit, to: square('H2') }, fight.context()).cost, 15);
  const around = previewMove(fight.encounter, { id: bandit, to: square('E4') }, fight.context());
  assert.equal(around.ok, true);
  assert.equal(around.cost, 25, 'round the wagon by row 5, without cutting its corners');
  const squares = reachableSquares(fight.encounter, bandit, fight.context()).squares;
  assert.ok(!squares.some((s) => s.x === 5 && s.y === 3), 'nobody stands on the wagon');
  assert.ok(squares.every((s) => s.x >= 0 && s.y >= 0 && s.x < 12 && s.y < 8), 'nobody leaves the map');
  assert.throws(() => fight.act({ type: 'place', id: bandit, x: 12, y: 0 }), /off the map/);
});

test('Fight 5 on the engine: smoke makes shots blind both ways', () => {
  const map = forestRoad();
  const who = [['ranger', 'party', 'B4'], ['bandit', 'enemies', 'H2']];
  const clear = new MapFight(map, who);
  const before = clear.shot('Longbow', ...clear.ids);
  assert.doesNotMatch(before, /can't see/);
  const smoky = new MapFight(map, who);
  smoky.now = smokeOn(map, 7.5, 1.5);
  const after = smoky.act({ type: 'attack', id: smoky.ids[0], target: smoky.ids[1], attack: 'Longbow' });
  const reasons = JSON.stringify(after);
  assert.match(reasons, /Ranger can't see Bandit/);
  assert.match(reasons, /Bandit can't see Ranger/);
});

test('Fight 5 on the engine: in smoke anyone can hide, and an enemy beside you does not spoil your aim', () => {
  const map = forestRoad();
  const who = [['ranger', 'party', 'C4'], ['bandit', 'enemies', 'D4'], ['tough', 'enemies', 'I5']];
  const hide = (fight) => fight.act({ type: 'hide', id: fight.ids[0] });
  const clear = new MapFight(map, who);
  assert.throws(() => hide(clear), /can see Ranger/);
  assert.match(JSON.stringify(clear.act({ type: 'attack', id: clear.ids[0], target: clear.ids[2], attack: 'Longbow' })), /within 5 ft/);
  const smoky = new MapFight(map, who);
  smoky.now = smokeOn(map, 2.5, 3.5);
  assert.doesNotMatch(JSON.stringify(smoky.act({ type: 'attack', id: smoky.ids[0], target: smoky.ids[2], attack: 'Longbow' })), /within 5 ft/);
  const hidden = new MapFight(map, who);
  hidden.now = smokeOn(map, 2.5, 3.5);
  assert.doesNotThrow(() => hide(hidden));
});

test('Fight 5 on the engine: a Fireball in the middle of H2 reaches the ridge and the road', () => {
  const who = [['wizard', 'party', 'B4'], ['bandit', 'enemies', 'J1'], ['bandit', 'enemies', 'K2'], ['bandit', 'enemies', 'H5'], ['bandit', 'enemies', 'L8']];
  const fight = new MapFight(forestRoad(), who);
  const placed = previewArea(fight.encounter,
    { id: fight.ids[0], spell: 'fireball', area: { point: { x: 7.5, y: 1.5 } } }, fight.context());
  assert.equal(placed.ok, true);
  assert.deepEqual(placed.targets.map((t) => t.id), fight.ids.slice(1, 4));
});

test('Animated Armor sees through smoke, and Darkvision through the dark', () => {
  const open = { ...forestRoad(), squares: {}, walls: [] };
  const armor = new MapFight(open, [['animated-armor', 'enemies', 'E5'], ['fighter', 'party', 'F5']]);
  armor.now = smokeOn(open, 5, 5);
  const blow = JSON.stringify(armor.act({ type: 'attack', id: armor.ids[0], target: armor.ids[1], attack: 'Slam' }));
  assert.doesNotMatch(blow, /Animated Armor can't see/);
  assert.match(blow, /Fighter can't see Animated Armor/);
  const night = new MapFight({ ...open, light: 'dark' }, [['goblin-warrior', 'enemies', 'E5'], ['fighter', 'party', 'F5']]);
  const stab = JSON.stringify(night.act({ type: 'attack', id: night.ids[0], target: night.ids[1], attack: 'Scimitar' }));
  assert.doesNotMatch(stab, /Goblin Warrior can't see/);
  assert.match(stab, /Fighter can't see Goblin Warrior/);
});
