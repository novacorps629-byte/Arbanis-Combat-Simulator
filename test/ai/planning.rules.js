// P12: planning a whole turn, looking ahead, and choosing Reactions. "Done when" in the Build Plan.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe, viewOf, whoDecides } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { playFight, preparePlan } from '../../src/run/fight.js';
import { changed, content, onTurnOf, withDice } from '../rules/arena.js';
import { positions } from './positions.js';
import { playOut, scene, seenBy, turn } from './tactics.js';

const KINDS = ['fast', 'full'];
const ailsa = 'ailsa-kit';

// --- positions with one best move ---------------------------------------------------------------------

/** Positions that a kind of tactics gets wrong. A new one goes here only with its reason. */
const MISSES = { fast: [], full: [] };

/** The position, with someone held by the chooser's Hold Person if it says so. */
function setUp({ left, right, as, map, holds, change }) {
  const made = scene(left, right, { profiles: [as, {}], map });
  let { state } = made;
  if (holds) {
    const option = legalOptions(state).find(({ id }) => id === `spell:hold-person:${holds}`);
    state = applyOption(withDice(state, [20, 1]), option).state;
    state = onTurnOf(state, option.who, (_, get) => { get(option.who).used = { action: false, bonus_action: false, reaction: false }; }, made.from);
  }
  return { ...made, state: change ? changed(state, change, made.from) : state };
}

test('there are at least 20 positions with one best move', () => assert.ok(positions.length >= 20));

for (const tactics of KINDS) {
  test(`the ${tactics} tactics find the best move in every position but the listed ones`, () => {
    const missed = positions.filter((position) => !position.best(turn(setUp(position), tactics))).map(({ says }) => says);
    assert.deepEqual(missed, MISSES[tactics]);
  });
}

// --- whole fights ---------------------------------------------------------------------------------------

const playing = (id, set = [], seed = 1, tactics = 'full') => playFight(preparePlan(content, id, { set }).parts[0].setup, content, seed, {}, {}, tactics).events;
const chosenBy = (events, who) => events.filter((e) => e.type === 'decision' && (!who || e.who === who)).map(({ chosen }) => chosen);

test('nobody uses Hold Person on armor or goblins in whole fights, and Ailsa opens Fight 2 with it', () => {
  for (const id of ['empty-armor', 'the-forest-road']) {
    for (const tactics of KINDS) {
      const chosen = chosenBy(playing(id, [], 1, tactics));
      assert.ok(chosen.length > 20);
      assert.deepEqual(chosen.filter((label) => /hold person .*(armor|goblin)/i.test(label)), [], `${id}, ${tactics}`);
    }
  }
  for (const tactics of KINDS) {
    const casts = chosenBy(playing('two-blades', [], 1, tactics), ailsa).filter((label) => !/^(Move|End|Marked|Evil|Heavy)/.test(label));
    assert.match(casts[0], /^Hold person/i, tactics);
  }
});

// --- Reactions --------------------------------------------------------------------------------------------

/** An enemy hits a friend beside Ailsa, and she is asked about Hagstone. */
function hitOn(enemy, attack, friendHp, dice = [20, 15]) {
  const made = scene([`${ailsa} C3`, 'halvard D3'], [`${enemy} E3`], { profiles: ['careful-ailsa', {}] });
  const ready = onTurnOf(made.state, enemy, (copy, get) => {
    copy.characters.halvard.state.hp.current = friendHp;
    copy.characters.halvard.state.heroic_inspiration = false;
    if (get('crann')) get('crann').position = { x: 0, y: 11 };
  }, made.from);
  const option = legalOptions(ready).find(({ id }) => id === `attack:${attack}:halvard`);
  assert.ok(option, `${enemy} can attack with ${attack}`);
  const { state } = applyOption(withDice(ready, dice, dice), option);
  assert.equal(whoDecides(state), ailsa);
  assert.match(legalOptions(state)[0].label, /Hagstone/);
  return { state, profiles: made.profiles };
}

test('Hagstone is kept for a hit that matters', () => {
  for (const tactics of KINDS) {
    const uses = ({ state, profiles }) => decide(state, profiles, tactics).id !== 'decline';
    assert.ok(uses(hitOn('ogre', 'Greatclub', 8)), `${tactics}: an Ogre's hit that could drop Halvard`);
    assert.ok(!uses(hitOn('bandit', 'Scimitar', 33)), `${tactics}: a Bandit's scratch on an unhurt Halvard`);
  }
});

// --- looking ahead ----------------------------------------------------------------------------------------

/** After Ailsa has commanded Crann, which she does before she looks ahead. */
const small = () => {
  const made = scene([`${ailsa} C5`, 'halvard E5'], ['tough H5', 'bandit H7'], { profiles: ['careful-ailsa', 'eager-raiders'] });
  return { ...made, state: applyOption(made.state, legalOptions(made.state).find(({ id }) => id === 'feature:witch:command-familiar:crann')).state };
};

test('looking ahead changes nothing in the fight, takes none of its dice, and gives the same choice again', () => {
  const { state, profiles } = small();
  const before = JSON.stringify(state);
  const one = decide(state, profiles, 'full');
  assert.equal(JSON.stringify(state), before);
  assert.deepEqual(decide(state, profiles, 'full'), one);
  // Carrying out the same option rolls the same dice, however it was chosen.
  const plain = legalOptions(state).find(({ id }) => id === one.id);
  const { thinking, ...bare } = one;
  assert.ok(thinking);
  const dice = (option) => applyOption(state, option).events.filter(({ type }) => type !== 'decision').map(({ n: _, ...event }) => event);
  assert.deepEqual(dice(one), dice({ ...plain, ...bare }));
});

test('looking ahead knows no more than its side has seen', () => {
  const made = small();
  let compared = 0;
  playOut(made, (state, option) => {
    if (state.encounter.pending || compared >= 40) return;
    const { side } = state.encounter.combatants.find(({ id }) => id === option.who);
    const other = changed(state, (copy) => {
      for (const c of copy.encounter.combatants) {
        if (c.side === side) continue;
        const sheet = c.character ? copy.characters[c.character].state : null;
        const [now, half] = sheet ? [sheet.hp.current ?? 0, 0] : [c.hp, Math.floor(c.max_hp / 2)];
        if (now > 1 && now !== half + 1) sheet ? sheet.hp.current-- : c.hp--;
      }
    }, made.from);
    if (JSON.stringify(observe(other, side)) !== JSON.stringify(observe(state, side))) return;
    assert.deepEqual(decide(other, made.profiles, 'full'), option);
    compared++;
  }, 'full');
  assert.ok(compared >= 20, `${compared} choices compared`);
});

test('a choice made by looking ahead says so, and names the whole turns it was compared with', () => {
  const { state, profiles } = small();
  const { thinking } = decide(state, profiles, 'full');
  assert.match(thinking.why, /^after looking ahead/);
  assert.ok(thinking.next.length > 0);
  for (const { score } of thinking.next) assert.ok(score <= thinking.score);
  assert.doesNotMatch(decide(state, profiles, 'fast').thinking.why, /looking ahead/);
});

test('a kind of tactics that does not exist is refused', () => {
  const { state, profiles } = small();
  assert.throws(() => decide(state, profiles, 'slow'), /slow/);
});

test('a turn has at most one spell with a slot, and Ailsa keeps one Concentration at a time', () => {
  const made = scene([`${ailsa} C5`, 'karzith D7'], ['tough H5', 'warrior-veteran H7'], { profiles: ['careful-ailsa', 'eager-raiders'] });
  let [slots, now, casts] = [0, '', 0];
  playOut(made, (state, option) => {
    const { round, turn: which } = state.encounter;
    if (now !== `${round}/${which}`) [now, slots] = [`${round}/${which}`, 0];
    const level = option.kind === 'spell' ? content.catalog.spells[option.id.split(':')[1]]?.level ?? 0 : 0;
    if (level > 0 && !state.encounter.pending) {
      casts++;
      assert.ok(++slots <= 1, `${option.id} in ${now}`);
    }
  }, 'full');
  assert.ok(casts >= 3, `${casts} spells`);
});

// --- what planning needs besides damage and control -----------------------------------------------------------

test('Command is given a word that fits, and never to an Animated Armor', () => {
  const words = (right) => {
    const made = scene([`${ailsa} C5`, 'halvard G5'], [right], { profiles: ['careful-ailsa', {}] });
    const state = changed(made.state, (copy) => { copy.characters[ailsa].state.spell_slots_spent = [0, 2]; }, made.from);
    return KINDS.flatMap((tactics) => turn({ ...made, state }, tactics).done.filter(({ id }) => id.startsWith('spell:command')));
  };
  for (const { action } of words('warrior-veteran H5')) assert.match(JSON.stringify(action), /grovel|flee|halt/);
  assert.deepEqual(words('animated-armor H5'), []);
});

test('Lesser Restoration ends what holds a friend, and names it', () => {
  const position = positions.find(({ says }) => says.includes('Lesser Restoration'));
  for (const tactics of KINDS) {
    const { state, done } = turn(setUp(position), tactics);
    assert.ok(done.some(({ id }) => id.startsWith('spell:lesser-restoration')), tactics);
    assert.ok(!viewOf(state, 'halvard').conditions.some((c) => (c.id ?? c) === 'paralyzed'));
  }
});

test('Hold Person stays on when nothing better is there', () => {
  const position = positions.find(({ says }) => says.includes('give up that Concentration'));
  for (const tactics of KINDS) assert.ok(seenBy(turn(setUp(position), tactics).state)(ailsa).concentrating, tactics);
});
