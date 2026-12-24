// Moving, Opportunity Attacks, pushes, climbing and flying (src/rules/movement.js). Page numbers
// are from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSquare, squareName } from '../../src/core/grid.js';
import { applyOption, legalOptions, observe, restoreFight, whoDecides, whyNot } from '../../src/rules/fight.js';
import { addReaction } from '../../src/rules/moments.js';
import { crosses } from '../../src/rules/movement.js';
import { attack, calmly, changed, content, endTurn, fight, frozen, onTurnOf, withDice } from './arena.js';

const get = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const at = (state, id) => squareName(get(state, id).position);
const only = (events, type) => events.filter((e) => e.type === type);
const pick = (state, id) => {
  const found = legalOptions(state).find((o) => o.id === id);
  if (!found) throw new Error(`"${id}" isn't an option. The options are: ${legalOptions(state).map((o) => o.id).join(', ')}`);
  return found;
};
const has = (state, id) => legalOptions(state).some((o) => o.id === id);
const take = (state, id) => applyOption(state, pick(state, id));
/** A move along named squares, whatever the options are. "D4^10" is 10 feet above D4. */
const along = (id, ...squares) => ({
  action: {
    type: 'move', id,
    path: squares.map((text) => {
      const [name, up] = text.split('^');
      return { ...parseSquare(name), ...(up ? { altitude: Number(up) } : {}) };
    }),
  },
});
const prone = (copy, c) => c.conditions.push('prone');

// --- standing up and crawling -------------------------------------------------------------------

test('standing up costs half its Speed (p. 186)', () => {
  const state = onTurnOf(fight(['bandit C3'], ['zombie K9']), 'bandit', (copy, c) => prone(copy, c('bandit')));
  const up = take(state, 'move:stand').state;
  assert.equal(get(up, 'bandit').moved, 15);
  assert.deepEqual(get(up, 'bandit').conditions, []);
  assert.ok(has(up, 'move:F3') && !has(up, 'move:G3'), '15 of its 30 feet are left');
  // With 20 feet spent there aren't 15 left for it.
  const tired = changed(state, (copy, c) => { c('bandit').moved = 20; });
  assert.ok(!has(tired, 'move:stand'));
});

test('while Prone it can only crawl, for 1 extra foot a foot (p. 179)', () => {
  const state = onTurnOf(fight(['bandit C3'], ['zombie K9']), 'bandit', (copy, c) => prone(copy, c('bandit')));
  assert.equal(pick(state, 'move:D3').feet, 10);
  assert.match(pick(state, 'move:D3').label, /^Crawl/);
  assert.ok(has(state, 'move:F3') && !has(state, 'move:G3'));
});

test('dropping Prone is free, but not at Speed 0 (p. 14)', () => {
  const state = onTurnOf(fight(['bandit C3'], ['zombie K9']), 'bandit');
  const down = take(state, 'move:lie');
  assert.deepEqual(get(down.state, 'bandit').conditions, ['prone']);
  assert.equal(get(down.state, 'bandit').moved, 0);
  assert.ok(!has(down.state, 'move:lie') && has(down.state, 'move:stand'));
  const held = changed(state, (copy, c) => c('bandit').conditions.push('restrained'));
  assert.match(whyNot(held, { action: { type: 'lie', id: 'bandit' } })[0], /Speed is 0/);
});

// --- Opportunity Attacks ------------------------------------------------------------------------

const beside = (change) => onTurnOf(fight(['bandit C3'], ['berserker D3']), 'bandit', change);

test('leaving a reach stops the move first, and the attack comes before the step (p. 15)', () => {
  const asked = take(frozen(beside()), 'move:A3').state;
  assert.equal(whoDecides(asked), 'berserker');
  assert.equal(at(asked, 'bandit'), 'C3', 'it has not left yet');
  assert.deepEqual(legalOptions(asked).map(({ id }) => id),
    ['opportunity:Greataxe', 'opportunity:Unarmed Strike', 'opportunity:grapple', 'opportunity:prone', 'opportunity:push', 'decline']);
  // A miss: the attack's natural 2, and then the move goes on.
  const { state, events } = take(withDice(asked, [20, 2]), 'opportunity:Greataxe');
  assert.deepEqual(events.map(({ type }) => type), ['reaction', 'attack', 'move']);
  assert.equal(at(state, 'bandit'), 'A3');
  assert.equal(get(state, 'berserker').used.reaction, true);
  assert.equal(get(state, 'berserker').used.action, false);
  assert.equal(whoDecides(state), 'bandit');
});

test('it provokes once: no second question on the way, and none without a Reaction', () => {
  let state = beside();
  const { state: gone, events } = calmly(state, along('bandit', 'C4', 'B4', 'A4'));
  assert.equal(only(events, 'reaction').length, 1);
  assert.equal(get(gone, 'berserker').used.reaction, false, 'declining keeps the Reaction');
  state = beside((copy, c) => { c('berserker').used.reaction = true; });
  assert.equal(whoDecides(take(state, 'move:A3').state), 'bandit');
});

test('moving around inside a reach provokes nothing', () => {
  assert.equal(whoDecides(applyOption(beside(), along('bandit', 'C4', 'D4', 'E4')).state), 'bandit');
});

test('a mover dropped to 0 Hit Points stays where it was hit', () => {
  const asked = take(beside((copy, c) => { c('bandit').hp = 1; }), 'move:A3').state;
  const { state, events } = take(withDice(asked, [20, 19]), 'opportunity:Greataxe');
  assert.equal(at(state, 'bandit'), 'C3');
  assert.equal(only(events, 'move').length, 0);
  assert.equal(state.over.winner, 'right');
  assert.deepEqual(state.asking, []);
});

test('a Grapple, a fall or a push on the way ends the move, and the turn goes on', () => {
  const asked = take(beside(), 'move:A3').state;
  // The Bandit's save fails on a 1 or 2.
  const held = take(withDice(asked, [20, 1]), 'opportunity:grapple');
  assert.equal(at(held.state, 'bandit'), 'C3');
  assert.ok(get(held.state, 'bandit').conditions.includes('grappled'));
  assert.deepEqual(only(held.events, 'stopped').map(({ at: where, short }) => [where, short]), [['C3', 'A3']]);
  assert.equal(whoDecides(held.state), 'bandit');
  assert.ok(!legalOptions(held.state).some((o) => o.to));

  const fallen = take(withDice(asked, [20, 1]), 'opportunity:prone').state;
  assert.equal(at(fallen, 'bandit'), 'C3');
  assert.ok(has(fallen, 'move:stand'));

  const pushed = take(withDice(asked, [20, 1]), 'opportunity:push').state;
  assert.equal(at(pushed, 'bandit'), 'B3');
  assert.ok(has(pushed, 'move:A3'), 'it can still walk');
});

test('Disengage stops it for the rest of the turn (p. 181)', () => {
  const state = take(beside(), 'action:disengage').state;
  const done = take(state, 'move:A3');
  assert.equal(at(done.state, 'bandit'), 'A3');
  assert.equal(only(done.events, 'reaction').length, 0);
});

test('nobody reacts who is an ally, at 0 Hit Points, Incapacitated or Blinded', () => {
  const friends = onTurnOf(fight(['bandit C3', 'berserker D3'], ['zombie K9']), 'bandit');
  assert.equal(whoDecides(take(friends, 'move:A3').state), 'bandit');
  const three = (change) => onTurnOf(fight(['bandit C3'], ['fighter D3', 'zombie K9']), 'bandit', change);
  assert.equal(whoDecides(take(three(), 'move:A3').state), 'fighter');
  const out = [
    (copy) => { copy.characters.fighter.state.hp.current = 0; },
    (copy) => copy.characters.fighter.state.conditions.push('incapacitated'),
    (copy) => copy.characters.fighter.state.conditions.push('blinded'),
  ];
  for (const change of out) assert.equal(whoDecides(take(three(change), 'move:A3').state), 'bandit');
});

test('two enemies are asked one at a time, each when it is left', () => {
  let state = onTurnOf(fight(['bandit C3'], ['berserker D3', 'zombie B5']), 'bandit');
  state = applyOption(state, along('bandit', 'B4', 'B3', 'B2')).state;
  assert.deepEqual([whoDecides(state), at(state, 'bandit')], ['berserker', 'C3']);
  state = take(state, 'decline').state;
  assert.deepEqual([whoDecides(state), at(state, 'bandit')], ['zombie', 'B4']);
  const { state: done } = take(state, 'decline');
  assert.deepEqual([whoDecides(done), at(done, 'bandit'), get(done, 'bandit').moved], ['bandit', 'B2', 15]);
});

test('a longer reach is left later, and only its own attack reaches that far', () => {
  const long = Object.values(content.catalog.monsters).find((m) =>
    m.size === 'Medium' && m.actions.some(({ attack: a }) => a?.kind === 'melee' && a.reach === 10));
  const state = onTurnOf(fight(['bandit C3'], [`${long.id} D3`]), 'bandit');
  const asked = applyOption(state, along('bandit', 'B3', 'A3')).state;
  assert.deepEqual([whoDecides(asked), at(asked, 'bandit')], [long.id, 'B3']);
  assert.ok(!legalOptions(asked).some(({ id }) => id === 'opportunity:grapple'), 'an Unarmed Strike reaches 5 feet');
  assert.ok(legalOptions(asked).length > 1);
});

test('saving in the middle of a move changes nothing', () => {
  const asked = take(beside(), 'move:A3').state;
  const copy = restoreFight(JSON.parse(JSON.stringify(asked)), content);
  for (const option of legalOptions(asked)) assert.deepEqual(applyOption(copy, option), applyOption(asked, option));
});

// --- the moments a rule such as the Knotted Cord needs ------------------------------------------

test('D20: entering a reach is asked in the square, and leaving it just before', () => {
  const seen = [];
  for (const [moment, way] of [['enters_reach', 'in'], ['leaves_reach', 'out']]) {
    addReaction({
      id: `cord-${way}`,
      moment,
      choices(state, who, about) {
        if (who !== 'cleric' || about.mover === 'cleric' || state.settings.attackDowned !== true) return [];
        return crosses(state, who, about, 10) === way && !get(state, who).used.reaction ? [{ id: 'pull', label: 'Pull' }] : [];
      },
      take: (work, who, about) => {
        seen.push([way, squareName(about.from), squareName(about.to), at(work.state, about.mover)]);
        work.act({ type: 'use', id: who, what: 'reaction' });
      },
    });
  }
  const start = (from) => onTurnOf(fight([`bandit ${from}`], ['cleric G3'], { changes: { attackDowned: true } }), 'bandit');
  const came = applyOption(start('C3'), along('bandit', 'D3', 'E3', 'E4')).state;
  assert.equal(at(came, 'bandit'), 'E3', '10 feet from G3, and 5 feet still to go');
  const done = take(came, 'cord-in:pull').state;
  assert.equal(at(done, 'bandit'), 'E4');
  const left = applyOption(start('E3'), along('bandit', 'D3', 'C3')).state;
  assert.equal(at(left, 'bandit'), 'E3');
  assert.equal(at(take(left, 'cord-out:pull').state, 'bandit'), 'C3');
  assert.deepEqual(seen, [['in', 'D3', 'E3', 'E3'], ['out', 'E3', 'D3', 'E3']]);
});

// --- Bonus Actions ------------------------------------------------------------------------------

test('a Goblin attacks, Disengages with Nimble Escape and leaves safely', () => {
  let state = onTurnOf(fight(['goblin-warrior C3'], ['berserker D3']), 'goblin-warrior');
  state = applyOption(withDice(state, [20, 2]), attack(state, 'Scimitar', 'berserker')).state;
  assert.ok(!has(state, 'action:disengage'), 'its action is used');
  state = take(state, 'action:disengage:bonus').state;
  const { state: gone, events } = take(state, 'move:A3');
  assert.equal(at(gone, 'goblin-warrior'), 'A3');
  assert.equal(only(events, 'reaction').length, 0);
  assert.ok(!has(gone, 'action:hide:bonus'), 'one Bonus Action a turn');
});

test('only those who have it can use a Bonus Action for Dash, Disengage or Hide', () => {
  const offered = (use, id = use) => {
    const state = onTurnOf(fight([`${use} C3`], ['zombie K9']), id);
    return ['dash', 'disengage', 'hide'].filter((type) => {
      const why = whyNot(state, { action: { type, id, bonus_action: true } });
      return !why.some((text) => /as a Bonus Action/.test(text));
    });
  };
  assert.deepEqual(offered('bandit'), []);
  assert.deepEqual(offered('fighter'), []);
  assert.deepEqual(offered('goblin-warrior'), ['disengage', 'hide']);
  assert.deepEqual(offered('spy'), ['dash', 'disengage', 'hide']);
  assert.deepEqual(offered('vampire-familiar'), ['dash', 'disengage']);
  assert.throws(() => applyOption(beside(), { action: { type: 'disengage', id: 'bandit', bonus_action: true } }), /can't take the Disengage action as a Bonus Action/);
});

// --- pushes -------------------------------------------------------------------------------------

test('a Shove pushes 5 feet, and being pushed provokes nothing (p. 15)', () => {
  const state = onTurnOf(fight(['bandit C3', 'berserker D4'], ['zombie D3']), 'bandit');
  const { state: done, events } = applyOption(withDice(state, [20, 1]), pick(state, 'attack:push:zombie'));
  assert.equal(at(done, 'zombie'), 'E3');
  assert.equal(get(done, 'zombie').moved, 0, 'it is not its own movement');
  assert.equal(whoDecides(done), 'bandit');
  assert.equal(only(events, 'reaction').length, 0);
  assert.deepEqual(only(events, 'move').map(({ who, from, to, cause }) => [who, from, to, cause]), [['zombie', 'D3', 'E3', 'Shove (push)']]);
  // Out of the Berserker's reach altogether, still without a question.
  const far = onTurnOf(fight(['bandit C3', 'berserker C2'], ['zombie D3']), 'bandit');
  assert.equal(whoDecides(applyOption(withDice(far, [20, 1]), pick(far, 'attack:push:zombie')).state), 'bandit');
});

test('a push stops at another creature and at the edge of the map', () => {
  const blocked = onTurnOf(fight(['bandit C3'], ['zombie D3', 'wolf E3']), 'bandit');
  assert.equal(at(applyOption(withDice(blocked, [20, 1]), pick(blocked, 'attack:push:zombie')).state, 'zombie'), 'D3');
  const edge = onTurnOf(fight(['bandit B3'], ['zombie A3']), 'bandit');
  assert.equal(at(applyOption(withDice(edge, [20, 1]), pick(edge, 'attack:push:zombie')).state, 'zombie'), 'A3');
});

// --- the ground ---------------------------------------------------------------------------------

test("Fight 5's ridge costs the extra 5 feet to climb (p. 178)", () => {
  const start = (use, square) => onTurnOf(fight([`${use} ${square}`], ['zombie A8'], { map: 'forest-road-12x8' }), use);
  const up = start('bandit', 'J3');
  assert.equal(pick(up, 'move:J2').feet, 10);
  assert.equal(pick(up, 'move:I3').feet, 5);
  assert.equal(pick(start('bandit', 'J2'), 'move:J3').feet, 5, 'dropping down 5 feet costs nothing extra');
  // A Climb Speed climbs without the extra foot.
  assert.equal(content.catalog.monsters['giant-rat'].speed.climb, 30);
  assert.equal(pick(start('giant-rat', 'J3'), 'move:J2').feet, 5);
});

test('it walks round a fallen creature when that is shorter', () => {
  const down = (copy) => { copy.characters.fighter.state.hp.current = 0; };
  const state = onTurnOf(fight(['bandit C3'], ['fighter D3', 'zombie K9']), 'bandit', down);
  const to = pick(state, 'move:E3');
  assert.equal(to.feet, 10);
  assert.ok(to.action.path.every(({ x, y }) => !(x === 3 && y === 2)));
});

test('the option for a square is the safest way there, and the short one says what it risks', () => {
  // Leaving C3 past the Berserker at D3: any way out of its reach provokes.
  const state = beside();
  assert.deepEqual(pick(state, 'move:A3').provokes, ['berserker']);
  assert.match(pick(state, 'move:A3').label, /leaves Berserker's reach/);
  // Past it to the other side: 20 feet by its side, or 30 feet around its reach.
  const past = onTurnOf(fight(['bandit D5'], ['berserker D3']), 'bandit');
  const [safe, short] = [pick(past, 'move:D1'), pick(past, 'move:D1:short')];
  assert.deepEqual([safe.feet, safe.provokes], [30, undefined]);
  assert.deepEqual([short.feet, short.provokes], [20, ['berserker']]);
  assert.equal(whoDecides(applyOption(past, safe).state), 'bandit');
  assert.equal(whoDecides(applyOption(past, short).state), 'berserker');
  // Once its Reaction is gone there is nothing to go round for.
  const spent = changed(past, (copy, c) => { c('berserker').used.reaction = true; });
  assert.ok(pick(spent, 'move:D1').feet === 20 && !has(spent, 'move:D1:short'));
});

// --- flying -------------------------------------------------------------------------------------

test('a flyer can go up, and is out of reach there', () => {
  const state = onTurnOf(fight(['hippogriff C3'], ['zombie H3']), 'hippogriff');
  const up = pick(state, 'move:C3:10-up');
  assert.equal(up.feet, 10);
  const { state: high } = applyOption(state, up);
  assert.equal(get(high, 'hippogriff').altitude, 10);
  assert.equal(observe(high, 'right').creatures.find(({ id }) => id === 'hippogriff').altitude, 10);
  assert.ok(!legalOptions(onTurnOf(fight(['bandit C3'], ['zombie H3']), 'bandit')).some((o) => o.altitude));
});

test('D34: a flyer goes over the wagon in Fight 5 and is not offered a landing in it', () => {
  const state = onTurnOf(fight(['hawk F3'], ['zombie A8'], { map: 'forest-road-12x8' }), 'hawk');
  assert.ok(has(state, 'move:F4:10-up') && has(state, 'move:F5'));
  assert.ok(!has(state, 'move:F4') && !has(state, 'move:F4:5-up'));
  assert.equal(at(take(state, 'move:F4:10-up').state, 'hawk'), 'F4');
});

test('D35: a flyer in Fight 4 is not offered the squares the trees stand on', () => {
  const state = onTurnOf(fight(['hawk F2'], ['zombie A12'], { map: 'light-woodland-16x12' }), 'hawk');
  assert.ok(has(state, 'move:F4') && has(state, 'move:G3:10-up'));
  assert.ok(!['move:F3', 'move:F3:5-up', 'move:F3:10-up'].some((id) => has(state, id)));
});

test('Flyby provokes nothing in the air, and does on foot', () => {
  const state = onTurnOf(fight(['hippogriff C3'], ['zombie E3']), 'hippogriff');
  assert.equal(whoDecides(applyOption(state, along('hippogriff', 'B3^5', 'A3^5')).state), 'hippogriff');
  // It flies low when that costs no more, so it only goes on foot when it has to crawl.
  const lying = changed(state, (copy, c) => prone(copy, c('hippogriff')));
  assert.equal(whoDecides(applyOption(lying, along('hippogriff', 'B3', 'A3')).state), 'zombie');
});

test('a flyer knocked Prone in the air falls, and takes 1d6 for each 10 feet (p. 182)', () => {
  const state = onTurnOf(fight(['hippogriff C3'], ['berserker E3']), 'berserker', (copy, c) => { c('hippogriff').altitude = 10; });
  const fallen = changed(state, (copy, c) => { c('hippogriff').altitude = 20; });
  const { state: done, events } = applyOption(fallen, pick(fallen, 'end-turn'));
  assert.equal(get(done, 'hippogriff').altitude, 20, 'nothing makes it fall');
  assert.equal(only(events, 'hp').length, 0);
  const lying = onTurnOf(state, 'hippogriff');
  const { state: ground, events: fall } = take(lying, 'move:lie');
  assert.equal(get(ground, 'hippogriff').altitude, 0);
  const [damage] = only(fall, 'damage');
  assert.deepEqual([damage.cause, damage.who, damage.parts[0].type], ['Falling', undefined, 'bludgeoning']);
  assert.equal(only(fall, 'hp').length, 1);
});

test('a flyer can Dash with its Fly Speed', () => {
  const state = onTurnOf(fight(['hippogriff C3'], ['zombie H3']), 'hippogriff');
  assert.equal(content.catalog.monsters.hippogriff.speed.fly, 60);
  assert.equal(get(take(state, 'action:dash:fly').state, 'hippogriff').extra_movement, 60);
  assert.equal(get(take(state, 'action:dash').state, 'hippogriff').extra_movement, 40);
  assert.equal(whoDecides(endTurn(state).state), 'zombie');
});

test('a creature struck down by one Opportunity Attack provokes no more of them', () => {
  // A Champion's critical hit brings a move, and only after that is the next one asked.
  const state = changed(onTurnOf(fight(['halvard C3', 'karzith C4'], ['bandit D3', 'zombie M9']), 'bandit'), (copy, c) => { c('bandit').hp = 1; });
  const leaving = applyOption(state, along('bandit', 'E2', 'F1')).state;
  const first = legalOptions(leaving).find(({ id }) => id.startsWith('opportunity:Unarmed'));
  assert.ok(first, 'someone is asked about an Unarmed Strike');
  let { state: now } = applyOption(withDice(leaving, [20, 20]), first);
  while (legalOptions(now).at(-1).kind === 'reaction') {
    assert.ok(!legalOptions(now).some(({ id }) => id.startsWith('opportunity:')), 'the bandit is already down');
    now = applyOption(now, legalOptions(now).at(-1)).state;
  }
  assert.equal(get(now, 'bandit').hp, 0);
});
