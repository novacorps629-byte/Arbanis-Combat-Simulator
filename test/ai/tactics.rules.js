// P09: what the tactics choose. The first four parts are the Build Plan's "Done when".

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { applyOption, legalOptions, observe, whoDecides } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { changed, content, frozen, homebrew, onTurnOf } from '../rules/arena.js';
import { like, playOut, scene, styles, targetsOf, turn } from './tactics.js';

const get = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const hurt = (made, id, hp) => ({
  ...made,
  state: changed(made.state, (_, find) => { find(id).hp = hp; }, made.from),
});

// --- focus fire -----------------------------------------------------------------------------------

/** A Tough between two Ogres: one has been hurt, though not badly, and the other is fresh. */
const between = (focusFire) => {
  const made = scene(['tough C3'], ['ogre D3', 'ogre A3'], { profiles: [{ focusFire, cunning: 0.5 }, {}] });
  const state = changed(made.state, (copy, find) => {
    find('ogre-1').hp -= 12;
    copy.learnt.left['ogre-1'] = { ...observe(made.state, 'left').creatures[1], damage: 12 };
  }, made.from);
  return { ...made, state };
};

test('focus fire changes who gets attacked', () => {
  assert.equal(targetsOf(turn(between(1)))[0], 'ogre-1');
  assert.equal(targetsOf(turn(between(0)))[0], 'ogre-2');
});

test('focus fire shows over whole fights: the same enemy is hit again far more often', () => {
  const again = (focusFire) => {
    let same = 0;
    let all = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const made = scene(['scout B3', 'scout B6', 'scout B9'], ['ogre K3', 'ogre K6', 'ogre K9'], { profiles: [{ focusFire }, {}], seed });
      let last = null;
      playOut(made, (_, { kind, target, who }) => {
        if (kind !== 'attack' || !who.startsWith('scout')) return;
        if (last) all++;
        if (last === target) same++;
        last = target;
      });
    }
    return same / all;
  };
  const [never, always] = [again(0), again(1)];
  assert.ok(always > never + 0.2, `${always.toFixed(2)} of the attacks with focus fire, and ${never.toFixed(2)} without`);
});

// --- danger ---------------------------------------------------------------------------------------

/** Fire all across the way from column C to column K, with a way round at the bottom. */
function acrossFire(profile) {
  const from = homebrew({ spells: { 'hold-person': {
    save: { ability: 'dex', on_success: 'half' }, damage: [{ dice: '4d8', type: 'fire' }],
    area: { shape: 'cube', size: 30 }, zone: { triggers: ['enter', 'end_turn'], on_cast: false },
  } } });
  const made = scene(['zombie D4', 'zombie D3'], ['cleric M4'], { profiles: [profile, {}], from });
  let state = onTurnOf(made.state, 'cleric', undefined, made.from);
  const cast = legalOptions(state).find(({ action }) => action.spell === 'hold-person');
  state = applyOption(state, { ...cast, action: { ...cast.action, area: { point: { x: 5, y: 1 } } } }).state;
  assert.equal(state.encounter.zones.length, 1);
  return turn({ ...made, state: onTurnOf(state, 'zombie-1', undefined, made.from) });
}

test('mindless creatures walk into danger and disciplined ones do not', () => {
  const into = ({ done }) => done.some(({ crosses }) => crosses);
  assert.equal(into(acrossFire('mindless-undead')), true);
  assert.equal(into(acrossFire('disciplined-soldiers')), false);
});

test('mindless creatures ignore Opportunity Attacks and disciplined ones do not', () => {
  const past = (profile) => {
    const { done } = turn(scene(['zombie C6'], ['berserker D6', 'berserker D5', 'mage G6'], { profiles: [like(profile, { target: ['mage'] }), {}] }));
    return done.some(({ provokes }) => provokes);
  };
  assert.equal(past('mindless-undead'), true);
  assert.equal(past('disciplined-soldiers'), false);
});

// --- nothing useful is left ----------------------------------------------------------------------------

test('nobody ends a turn with a useful Bonus Action unused', () => {
  const left = [];
  let turns = 0;
  let used = 0;
  const party = ['fighter C3', 'cleric C6', 'ranger C9'];
  const others = [
    ['goblin-boss K3', 'goblin-warrior K6', 'goblin-warrior K9'], ['berserker K3', 'spy K6'], ['priest K3', 'guard K6', 'guard K9'],
    ['bandit-captain K3', 'tough K6', 'bandit K9'],
  ];
  others.forEach((enemies, i) => {
    const made = scene(party, enemies, { profiles: ['careful-party', styles[i + 1]], seed: i + 1 });
    playOut(made, (state, option) => {
      if (option.cost === 'bonus_action') used++;
      if (option.kind !== 'end-turn') return;
      turns++;
      const { creatures } = observe(state, get(state, option.who).side);
      const about = (id) => creatures.find((x) => x.id === id);
      for (const o of legalOptions(state).filter(({ cost }) => cost === 'bonus_action')) {
        const target = about(o.target ?? option.who);
        const attacks = o.kind === 'attack' && !target.down;
        const heals = /second-wind|healing-word|heal/.test(o.id) && target.own && (target.down || target.hp <= target.max / 2);
        const marks = /hunters-mark/.test(o.id) && !about(option.who).concentrating && !target.down;
        if (attacks || heals || marks) left.push(`${option.who}, round ${state.encounter.round}: ${o.label}`);
      }
    });
  });
  assert.deepEqual(left, []);
  assert.ok(turns > 40 && used > 5, `${used} Bonus Actions in ${turns} turns`);
});

// --- hidden information ---------------------------------------------------------------------------------

/** The same fight, where everything the deciding side can't know about its enemies is different. */
function disguised(state, from) {
  const { side } = get(state, whoDecides(state));
  return changed(state, (copy) => {
    for (const c of copy.encounter.combatants) {
      if (c.side === side) continue;
      if (c.monster === null) {
        const sheet = copy.characters[c.character].state;
        // Being Bloodied can be seen, so that stays the same.
        if (sheet.hp.current > 1) sheet.hp.current -= 1;
      } else if (c.hp > 1 && c.hp !== Math.floor(c.max_hp / 2) + 1) c.hp -= 1;
    }
  }, from);
}

test("the choice stays the same when an enemy's true HP are different", () => {
  let compared = 0;
  for (const [i, style] of styles.entries()) {
    const made = scene(['fighter C3', 'cleric C6', 'ranger C9'], ['bandit-captain K3', 'tough K6', 'bandit K9'], { profiles: ['careful-party', style], seed: i + 1 });
    playOut(made, (state, option) => {
      if (state.encounter.pending) return;
      const { creatures } = observe(state, get(state, option.who).side);
      const other = disguised(state, made.from);
      const now = observe(other, get(state, option.who).side).creatures;
      if (now.some(({ own, bloodied }, k) => !own && bloodied !== creatures[k].bloodied)) return;
      assert.deepEqual(decide(other, made.profiles), option);
      compared++;
    });
  }
  assert.ok(compared > 200, `${compared} choices compared`);
});

test('an Ogre with 1 HP and one with 59 HP look the same until someone hits them', () => {
  const made = scene(['fighter C3'], ['ogre D3', 'ogre A3'], { profiles: ['careful-halvard', {}] });
  const choice = (hp) => decide(hurt(made, 'ogre-2', hp).state, made.profiles);
  assert.deepEqual(choice(59), choice(40));
  // With 1 HP it is Bloodied, and that can be seen.
  assert.notDeepEqual(observe(hurt(made, 'ogre-2', 1).state, 'left'), observe(made.state, 'left'));
});

test('the tactics import nothing that knows more: not the engine, and only the public rules', () => {
  const folder = new URL('../../src/ai/', import.meta.url);
  for (const file of readdirSync(folder)) {
    const text = readFileSync(new URL(file, folder), 'utf8');
    assert.doesNotMatch(text, /engine\//, file);
    assert.doesNotMatch(text, /observe\(state, (?!side\))/, file);
    for (const [, names, from] of text.matchAll(/import \{([^}]*)\} from '(\.\.\/rules\/[^']+)'/g)) {
      assert.equal(from, '../rules/fight.js', file);
      const allowed = ['legalOptions', 'observe', 'whoDecides', 'whyNot'];
      for (const name of names.split(',').map((x) => x.trim())) assert.ok(allowed.includes(name), `${file} imports ${name}`);
    }
    assert.deepEqual([...text.matchAll(/\bstate\.(\w+)/g)].map(([, name]) => name).filter((name) => !['encounter', 'profiles'].includes(name)), [], file);
  }
});

// --- the rest of a turn -------------------------------------------------------------------------------

test('deciding changes nothing, and the same state gives the same choice', () => {
  const { state, profiles } = scene(['fighter C3', 'cleric C5'], ['ogre G3'], { profiles: ['careful-party', {}] });
  const before = JSON.stringify(state);
  const [one, two] = [decide(frozen(structuredClone(state)) && state, profiles), decide(state, profiles)];
  assert.deepEqual(one, two);
  assert.equal(JSON.stringify(state), before);
});

test('every choice is logged with its score and the next best two', () => {
  const made = scene(['fighter C3'], ['ogre D3', 'bandit B3'], { profiles: ['careful-halvard', {}] });
  const option = decide(made.state, made.profiles);
  const { thinking } = option;
  assert.equal(thinking.chosen, option.label);
  assert.equal(thinking.next.length, 2);
  assert.ok(thinking.score >= thinking.next[0].score && thinking.next[0].score >= thinking.next[1].score);
  const [first] = applyOption(made.state, option).events;
  assert.equal(first.type, 'decision');
  assert.deepEqual([first.who, first.chosen, first.next], ['fighter', thinking.chosen, thinking.next]);
});

test('Halvard: the most dangerous in reach, then Second Wind at half HP, and Action Surge at the start', () => {
  const made = scene(['fighter C3'], ['ogre D3', 'bandit B3'], { profiles: ['careful-halvard', {}] });
  const first = turn(made);
  assert.equal(first.done.find(({ kind }) => kind === 'attack').target, 'ogre');
  assert.ok(first.ids.includes('feature:fighter:action-surge'));
  const low = changed(made.state, (copy) => { copy.characters.fighter.state.hp.current = 14; }, made.from);
  assert.equal(decide(low, made.profiles).id, 'feature:fighter:second-wind');
});

test("Thalion: Hunter's Mark on the toughest first, then shoots it, and stays out of reach", () => {
  const made = scene(['ranger C6', 'fighter E6'], ['ogre K6', 'bandit K3'], { profiles: ['careful-thalion', {}] });
  const { ids, state } = turn(made);
  assert.deepEqual(ids.filter((id) => !id.startsWith('move')).slice(0, 2), ['feature:ranger:hunters-mark:ogre', 'attack:Longbow:ogre'], 'a free cast before a spell slot');
  assert.ok(observe(state, 'left').creatures.find(({ id }) => id === 'ranger').at < 'F');
});

test('Karzith: brings a friend back before anything else', () => {
  const made = scene(['cleric C6', 'fighter D6'], ['ogre F6'], { profiles: ['careful-karzith', {}] });
  const state = changed(made.state, (copy) => { copy.characters.fighter.state.hp.current = 0; copy.characters.fighter.state.conditions = ['unconscious']; }, made.from);
  const first = turn({ ...made, state }).done.find(({ kind }) => kind !== 'move');
  assert.equal(first.target, 'fighter');
  // Its Magic Initiate has Cure Wounds, once without a slot.
  assert.match(first.id, /cure-wounds|healing-word|divine-spark-heal|magic-initiate/);
  assert.ok(first.label.includes('Cure Wounds') || !first.id.includes('magic-initiate'), first.label);
});

test('the heal-at-half rule can be switched off', () => {
  const heals = (on) => {
    const rules = [{ if: 'ally-hp-at-or-below-half', do: 'heal', strength: 'always', on }];
    // Someone who would much rather fight.
    const priorities = { kill: 5, control: 0, heal: 0, protect: 0, survive: 1 };
    const made = scene(['cleric C6', 'fighter D6'], ['ogre E6'], { profiles: [{ rules, priorities }, {}] });
    const state = changed(made.state, (copy) => { copy.characters.fighter.state.hp.current = 12; }, made.from);
    return turn({ ...made, state }).done.some(({ target }) => target === 'fighter');
  };
  assert.equal(heals(true), true);
  assert.equal(heals(false), false);
});

test('a target can be named, and spending keeps spell slots back', () => {
  const made = (target) => scene(['tough C3'], ['ogre D3', 'bandit B3'], { profiles: [{ target }, {}] });
  assert.equal(targetsOf(turn(made(['bandit'])))[0], 'bandit');
  assert.equal(targetsOf(turn(made(['ogre'])))[0], 'ogre');
  const casts = (rules) => turn(scene(['cleric C6'], ['bandit-captain G6'], { profiles: [{ rules }, {}] })).ids.some((id) => id.includes('hold-person'));
  assert.equal(casts([]), true);
  assert.equal(casts([{ if: 'always', do: 'save-slots', strength: 'always', on: true }]), false);
});

test('an area is aimed where it catches enemies and no friends', () => {
  const made = scene(['mage B6', 'guard K10'], ['ogre K2', 'ogre L4', 'ogre M2'], { profiles: ['cunning-mastermind', {}] });
  const { done, events } = turn(made);
  const blast = done.find(({ action }) => action.area);
  assert.ok(blast, done.map(({ id }) => id).join(', '));
  const struck = new Set(events.filter(({ type }) => type === 'save').map(({ who }) => who));
  assert.ok(struck.size >= 2 && !struck.has('guard') && !struck.has('mage'), [...struck].join());
});

// --- running away -------------------------------------------------------------------------------------

test('cowardly raiders run off the map when they are badly hurt, and the others do not', () => {
  const runs = (profile, map = 'open-field-20x12') => {
    const made = scene(['tough F3'], ['fighter H3'], { profiles: [profile, {}], map });
    const low = hurt(made, 'tough', 10);
    let { state } = low;
    const ids = [];
    for (let i = 0; i < 4 && !state.over && !state.fled.length; i++) {
      const done = turn({ ...low, state });
      ids.push(...done.ids);
      state = done.state;
      if (!state.over && !state.fled.length) state = onTurnOf(state, 'tough', undefined, made.from);
    }
    return { ids, state };
  };
  const { ids, state } = runs('cowardly-raiders');
  assert.ok(ids.includes('move:leave'), ids.join());
  assert.equal(state.over.reason, 'fled');
  assert.ok(!runs('disciplined-soldiers').ids.includes('move:leave'));
});

test('with nowhere to run to, a coward fights on', () => {
  const made = hurt(scene(['tough F3'], ['fighter G3'], { profiles: ['cowardly-raiders', {}], map: 'walled-hall-12x8' }), 'tough', 10);
  assert.ok(turn(made).ids.some((id) => id.startsWith('attack')));
});

// --- the styles ---------------------------------------------------------------------------------------

test('all five styles fight to the end, the same way each time', () => {
  for (const [i, style] of styles.entries()) {
    const one = () => playOut(scene(['fighter C3', 'cleric C6'], ['bandit-captain K3', 'bandit K6', 'wolf K8'], { profiles: ['careful-party', style], seed: 10 + i }));
    const { state, events } = one();
    assert.ok(state.over.reason !== 'rounds', style);
    assert.deepEqual(one().events, events, style);
  }
});

test('a pack goes for the one its friends are at, and the mindless for the nearest', () => {
  const first = (style) => targetsOf(turn(scene(['wolf E6', 'wolf H2'], ['fighter G6', 'cleric H3'], { profiles: [style, {}] })))[0];
  assert.equal(first('wolf-pack'), 'cleric');
  assert.equal(first('mindless-undead'), 'fighter');
});

test('a mastermind goes for whoever has been seen casting', () => {
  const made = scene(['scout C6'], ['fighter K4', 'cleric K8'], { profiles: ['cunning-mastermind', {}] });
  const state = changed(made.state, (copy) => { copy.learnt.left.cleric = { ...observe(made.state, 'left').creatures[2], spells: true }; }, made.from);
  assert.equal(targetsOf(turn({ ...made, state }))[0], 'cleric');
});

test('ruthless creatures finish off someone who is down, and others leave them alone', () => {
  const attacks = (ruthless) => {
    const made = scene(['tough C3'], ['fighter D3', 'cleric S11'], { profiles: [{ ruthless, target: ['fighter'] }, {}] });
    const state = changed(made.state, (copy) => { copy.characters.fighter.state.hp.current = 0; copy.characters.fighter.state.conditions = ['unconscious']; }, made.from);
    return targetsOf(turn({ ...made, state })).includes('fighter');
  };
  assert.equal(attacks(true), true);
  assert.equal(attacks(false), false);
});

test('the profiles use only words the tactics know', () => {
  assert.deepEqual(content.problems, []);
  assert.deepEqual(styles.filter((style) => !content.profiles.has(style)), []);
});
