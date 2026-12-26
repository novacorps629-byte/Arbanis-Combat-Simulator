// The abilities of the SRD's monsters, for the coverage list (content/srd/coverage-monsters.json).
//
// Every test here fights with each monster whose entry names it as its proof. So when a monster's
// ability is marked "works" with one of these as its proof, that monster's ability has been used.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, whyNot } from '../../src/rules/fight.js';
import { fitsMultiattack, readMultiattack } from '../../src/rules/multiattack.js';
import { spaceForSize } from '../../engine/dist/index.js';
import { calmly, changed, content, endTurn, fight as arenaFight, onTurnOf, withDiceIn } from './arena.js';

const FILE = 'test/rules/monsters.rules.js';
const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const TYPES = ['acid', 'fire', 'lightning', 'radiant', 'slashing'];

// --- someone to fight: they never miss, and always fail or always make their saves -------------

const dummy = (id, save, more = {}) => ({
  ...structuredClone(content.catalog.monsters.tough),
  id,
  name: id,
  source: 'test',
  armor_class: 5,
  hit_points: 1000,
  hit_dice: null,
  gear: null,
  traits: [],
  saving_throws: Object.fromEntries(ABILITIES.map((ability) => [ability, save])),
  // One attack for each type of damage, always 10 of it.
  actions: TYPES.map((type) => {
    const [made] = structuredClone(content.catalog.monsters.tough.actions.filter(({ attack }) => attack));
    return { ...made, name: type, attack: { ...made.attack, kind: 'melee', bonus: 50, reach: 5, range: null, damage: [{ average: 10, dice: null, bonus: 0, type }] } };
  }),
  ...more,
});
/** A caster whose Fireball nobody resists by luck. */
const { actions } = content.catalog.monsters.mage;
const caster = actions.filter(({ casts }) => casts).map((action) => ({ ...action, casts: { ...action.casts, save_dc: 60 } }));
const people = [dummy('weak', -30), dummy('strong', 30), dummy('caster', 0, { actions: caster })];
const from = {
  ...content,
  catalog: { ...content.catalog, monsters: { ...content.catalog.monsters, ...Object.fromEntries(people.map((x) => [x.id, x])) } },
  maps: new Map(content.maps).set('long-field', { ...content.maps.get('open-field-20x12'), id: 'long-field', size: [135, 12] }),
};
// Lycanthropes start in their hybrid form (D190), which has every ability of the stat block, and its size.
const fight = (left, right, map) => arenaFight(left, right, { from, changes: { 'shapes.start': 'fighting' }, ...(map ? { map } : {}) });
const hybridOf = ({ bonus_actions: lines }) => lines.flatMap(({ deed }) => deed?.forms ?? []).find(({ starts }) => starts === 'fighting');
const turnOf = (state, id, more) => onTurnOf(state, id, more, from);
/** The same with no movement left, because listing every way a dragon can fly takes most of the time. */
const standing = (state, id, more = () => {}) => turnOf(state, id, (copy, get) => {
  get(id).moved = 1000;
  more(copy, get);
});
const change = (state, by) => changed(state, by, from);
const find = (state, id) => state.encounter.combatants.find((c) => c.id === id);

/** "A", "B" and so on, then "AA": the name of a column, counted from 0. */
const column = (n) => (n < 26 ? '' : String.fromCharCode(64 + Math.floor(n / 26))) + String.fromCharCode(65 + (n % 26));
const width = (id) => spaceForSize(hybridOf(from.catalog.monsters[id])?.size ?? from.catalog.monsters[id].size);
/** Whose column 1 square is this many feet from a monster that stands in the corner. */
const away = (id, feet) => `${column(width(id) - 1 + feet / 5)}1`;

/** The entries of the coverage list that name this test as their proof. */
function proven({ name }) {
  const all = Object.entries(content.coverage.monsters).filter(([, { proof }]) => proof?.includes(`${FILE}: ${name}`));
  assert.ok(all.length, 'no monster has this test as its proof');
  return all.map(([key, entry]) => {
    const [id, section] = key.split(':');
    const monster = from.catalog.monsters[id];
    return { key, id, monster, ability: monster[section.replace('-', '_')].find((x) => x.name === entry.name) };
  });
}

const attackWith = (id, name, target, more = {}) => ({
  id: 'test', who: id, kind: 'attack', target, action: { type: 'attack', id, attack: name, target, ...more },
});
/** Takes an option. Everyone who is then asked something says no, except to the kind of question named here. */
function answering(state, option, wanted) {
  let done = applyOption(state, option);
  const events = [...done.events];
  for (let answers; ['choice', 'reaction'].includes((answers = legalOptions(done.state))[0]?.kind);) {
    done = applyOption(done.state, events.at(-1).kind === wanted ? answers[0] : answers.at(-1));
    events.push(...done.events);
  }
  return { state: done.state, events };
}
/** How many d20s the first attack or save of this creature took: two with Advantage or Disadvantage. */
const d20s = (events, type, who) => events.find((e) => e.type === type && e.who === who).dice.length;

// --- attacks ----------------------------------------------------------------------------------

test('a hit does the damage of the stat block, from as far as its reach or range and no farther', (t) => {
  for (const { key, id, ability: { name, attack } } of proven(t)) {
    const far = attack.range ? Number(attack.range.split('/').at(-1)) : attack.reach;
    const thrown = attack.kind === 'melee_or_ranged' ? { thrown: true } : {};
    const at = (feet) => turnOf(fight([`${id} A1`], [`weak ${away(id, feet)}`], 'long-field'), id);
    assert.deepEqual(whyNot(at(far), attackWith(id, name, 'weak', thrown)), [], `${key} from ${far} feet`);
    assert.notDeepEqual(whyNot(at(far + 5), attackWith(id, name, 'weak', thrown)), [], `${key} from ${far + 5} feet`);
    if (attack.reach && attack.range) {
      assert.deepEqual(whyNot(at(attack.reach), attackWith(id, name, 'weak')), [], `${key} from ${attack.reach} feet`);
      assert.notDeepEqual(whyNot(at(attack.reach + 5), attackWith(id, name, 'weak')), [], `${key}, not thrown, from ${attack.reach + 5} feet`);
    }

    const near = attack.reach ?? Number(attack.range.split('/')[0]);
    const { events } = calmly(withDiceIn(from, at(near), [20, 15]), attackWith(id, name, 'weak'));
    const roll = events.find(({ type }) => type === 'attack');
    assert.equal(roll.mods.reduce((sum, { value }) => sum + value, 0), attack.bonus, `${key}: the bonus`);
    const { parts } = events.find(({ type }) => type === 'damage');
    const wanted = attack.damage.filter(({ when }) => !when);
    assert.deepEqual(parts.map(({ type }) => type), wanted.map(({ type }) => type), key);
    parts.forEach(({ total }, i) => {
      const { dice, bonus, average } = wanted[i];
      const [count, sides] = (dice ?? '0d0').split('d').map(Number);
      const [least, most] = dice ? [count + bonus, count * sides + bonus] : [average, average];
      assert.ok(total >= Math.max(0, least) && total <= most, `${key}: ${total} isn't from ${least} to ${most}`);
    });
  }
});

test('a Multiattack gives exactly the attacks of its text, and then none', (t) => {
  for (const { key, id, monster, ability: { text } } of proven(t)) {
    const plain = (name) => name.replace(/ \(.*\)$/, '');
    const attacks = monster.actions.filter(({ attack }) => attack);
    const ways = readMultiattack(text, attacks.map(({ name }) => plain(name)), 'same', monster.multiattack);
    for (const way of ways) {
      const first = turnOf(fight([`${id} A1`], [`weak ${away(id, 5)}`, `strong ${away(id, 5).replace('1', '2')}`]), id);
      let state = first;
      const made = [];
      for (const names of way) {
        // Whoever was pushed away by the last hit is back.
        state = change(state, (_, get) => {
          for (const who of ['weak', 'strong']) get(who).position = { ...find(first, who).position };
        });
        // The Tail of a crocodile is for someone it doesn't hold in its jaws.
        const { name, attack } = attacks.find((x) => plain(x.name) === names[0]);
        state = calmly(state, attackWith(id, name, attack.spares_held ? 'strong' : 'weak')).state;
        made.push(names[0]);
      }
      const more = attacks.filter(({ name }) => ['weak', 'strong'].some((target) => !whyNot(state, attackWith(id, name, target)).length));
      assert.deepEqual(more.map(({ name }) => name), [], `${key} after ${made.join(', ')}`);
      assert.ok(fitsMultiattack(ways, made) && find(state, id).attacks_left === 0, `${key}: ${made.join(', ')}`);
    }
  }
});

// --- saves and spells -------------------------------------------------------------------------

test('a save does all its damage on a failure, and half or none on a success', (t) => {
  for (const { key, id, ability } of proven(t)) {
    const use = (who) => {
      const state = standing(fight([`${id} A1`], [`${who} ${away(id, 5)}`]), id);
      const option = legalOptions(state).find(({ kind, action }) => kind === 'ability' && action.ability === ability.name);
      assert.ok(option, `${key} can't be used`);
      const { state: after, events } = calmly(state, option);
      if (ability.recharge) assert.ok(!legalOptions(standing(after, id, (_, get) => { get(id).used.action = false; })).some(({ action }) => action.ability === ability.name), `${key} has to recharge`);
      const hurt = events.find((e) => e.type === 'hp' && e.who === who);
      return hurt ? { taken: hurt.from - hurt.to, types: hurt.parts.map(({ type }) => type) } : { taken: 0 };
    };
    const [failed, made] = [use('weak'), use('strong')];
    const { damage, on_success: success } = ability.save;
    const least = damage.reduce((sum, { dice, bonus }) => sum + Number(dice.split('d')[0]) + bonus, 0);
    const most = damage.reduce((sum, { dice, bonus }) => sum + dice.split('d').reduce((a, b) => a * b) + bonus, 0);
    assert.ok(failed.taken >= least && failed.taken <= most, `${key}: ${failed.taken}`);
    assert.deepEqual(failed.types, damage.map(({ type }) => type), key);
    // Both roll the same dice, so half is exactly half.
    assert.equal(made.taken, success === 'half' ? Math.floor(failed.taken / 2) : 0, `${key} on a success`);
  }
});

test('dying makes a burst that hurts everyone in its area and nobody outside', (t) => {
  for (const { key, id, ability: { save } } of proven(t)) {
    const feet = save.area.size;
    const start = fight([`${id} A1`], [`weak ${away(id, 5)}`, `strong ${away(id, feet).replace('1', '2')}`, `caster ${away(id, feet + 5)}`]);
    const state = turnOf(start, 'weak', (_, get) => { get(id).hp = 1; });
    const { state: after, events } = calmly(state, attackWith('weak', 'radiant', id));
    const taken = Object.fromEntries(events.filter(({ type }) => type === 'hp').map((e) => [e.who, e.parts.map((part) => part.taken)]));
    assert.ok(find(after, id).defeated, key);
    assert.equal(taken.weak.length, save.damage.length, key);
    assert.deepEqual(taken.strong, taken.weak.map((n) => Math.floor(n / 2)), key);
    assert.equal(taken.caster, undefined, `${key} reaches ${feet} feet`);
  }
});

test('spells are cast for the right part of the turn, as often as the stat block says', (t) => {
  for (const { key, id, ability } of proven(t)) {
    const cost = key.includes(':bonus-actions:') ? 'bonus_action' : 'action';
    const start = fight([`${id} A1`, 'strong F6'], ['weak H1']);
    const fresh = (state) => standing(state, id, ({ encounter }, get) => {
      Object.assign(get(id), { concentration: null, cast_this_turn: { slot: false, leveled: false, quickened: false } });
      get(id).used = { action: false, bonus_action: false, reaction: false };
      for (const c of encounter.combatants) Object.assign(c, { conditions: [], defeated: false }, c.id === id ? {} : { hp: 500 });
    });
    const offered = (state, spell) => legalOptions(state).find(({ kind, action }) => kind === 'spell' && action.via === ability.name && action.spell === spell);
    let cast = 0;
    for (const { spell, per_day: each } of ability.casts.spells) {
      let state = fresh(start);
      // Not every spell has a use here: this doesn't have one of the wounded, or magic to end.
      if (!offered(state, spell)) continue;
      cast += 1;
      assert.equal(offered(state, spell).cost, cost, `${key}, ${spell}`);
      // Plane Shift, Teleport and the like (P27): it is gone, so there is no second time.
      if (offered(state, spell).does?.leaves) {
        const { fled } = calmly(state, offered(state, spell)).state;
        assert.ok(fled.some((x) => x.id === id), `${key}, ${spell}`);
        continue;
      }
      const uses = ability.recharge ? 1 : each ?? ability.per_day;
      for (let i = 0; i < (uses ?? 1); i++) state = fresh(calmly(state, offered(state, spell)).state);
      assert.equal(Boolean(offered(state, spell)), uses === null, `${key}, ${spell} after ${uses ?? 1}`);
    }
    assert.ok(cast, `${key}: none of its spells can be cast`);
  }
});

// --- traits ------------------------------------------------------------------------------------

test('Magic Resistance gives Advantage on saves against spells, and only against magic', (t) => {
  for (const { key, id } of proven(t)) {
    const state = standing(fight(['caster A1'], [`${id} J1`]), 'caster');
    const { choose, action, ...option } = legalOptions(state).find(({ action: { spell } }) => spell === 'fireball');
    const { events } = answering(state, { ...option, choose, action: { ...action, area: { point: { x: 9.5, y: 0.5 } } } });
    assert.equal(d20s(events, 'save', id), 2, key);
    // An Emanation, Cone or Line of something that isn't magic: the chimera's Fire Breath.
    const breath = standing(fight(['chimera A1'], [`${id} C1`]), 'chimera');
    const fire = legalOptions(breath).find(({ action: { ability } }) => ability === 'Fire Breath');
    assert.equal(d20s(calmly(breath, fire).events, 'save', id), 1, `${key} against fire that isn't a spell`);
  }
});

const firstAttack = (id) => from.catalog.monsters[id].actions.find(({ attack }) => attack && attack.kind !== 'ranged').name;
const attackRolls = (state, id, target = 'weak') => d20s(calmly(state, attackWith(id, firstAttack(id), target)).events, 'attack', id);

test('Pack Tactics gives Advantage while an ally is beside the target', (t) => {
  for (const { key, id } of proven(t)) {
    const state = (ally) => turnOf(fight([`${id} A1`, `strong ${ally}`], [`weak ${away(id, 5)}`]), id);
    assert.equal(attackRolls(state(away(id, 10)), id), 2, key);
    assert.equal(attackRolls(state(away(id, 15)), id), 1, `${key} with an ally 10 feet from the target`);
  }
});

test('Advantage on attacks while Bloodied, or against the wounded', (t) => {
  for (const { key, id, ability: { name } } of proven(t)) {
    const hurt = name === 'Blood Frenzy' ? 'weak' : id;
    const state = (share) => turnOf(fight([`${id} A1`], [`weak ${away(id, 5)}`]), id, (_, get) => {
      get(hurt).hp = Math.floor(get(hurt).hp * share);
    });
    assert.equal(attackRolls(state(1), id), 1, `${key} unhurt`);
    assert.equal(attackRolls(state(0.5), id), 2, key);
  }
});

test('Aura of Authority gives allies within 10 feet Advantage on attacks and saves', (t) => {
  for (const { key, id } of proven(t)) {
    const state = (ally, more = () => {}) => turnOf(fight([`${id} A1`, `ogre ${ally}`], [`weak ${ally === 'C1' ? 'E1' : 'N1'}`]), 'ogre', more);
    const incapacitated = (_, get) => get(id).conditions.push('incapacitated');
    assert.equal(attackRolls(state('C1'), 'ogre'), 2, key);
    assert.equal(attackRolls(state('L1'), 'ogre'), 1, `${key} from farther away`);
    assert.equal(attackRolls(state('C1', incapacitated), 'ogre'), 1, `${key} while Incapacitated`);
    const breath = turnOf(fight([`${id} A1`, 'ogre A2'], ['chimera C1']), 'chimera');
    const { events } = calmly(breath, legalOptions(breath).find(({ action: { ability } }) => ability === 'Fire Breath'));
    const saves = events.filter(({ type }) => type === 'save');
    assert.ok(saves.length && saves.every(({ dice }) => dice.length === 2), `${key}: saves`);
  }
});

test('nobody gets an Opportunity Attack when it leaves their reach', (t) => {
  const leaves = (id) => {
    const state = turnOf(fight([`${id} E1`], ['weak D1']), id);
    // Farthest from the enemy, and flying where it can.
    const steps = legalOptions(state).filter(({ kind, to }) => kind === 'move' && to);
    const { fly } = from.catalog.monsters[id].speed;
    const flying = steps.filter(({ action }) => action.path.at(-1).altitude || action.speed === 'fly');
    const [step] = (fly && flying.length ? flying : steps).toSorted((a, b) => b.action.path.at(-1).x - a.action.path.at(-1).x);
    return applyOption(state, step).state.asking.length > 0;
  };
  assert.ok(leaves('wolf'), 'a wolf gives one');
  for (const { key, id } of proven(t)) assert.ok(!leaves(id), key);
});

test('damage of the type it absorbs heals it, and other damage does not', (t) => {
  for (const { key, id, ability: { absorbs } } of proven(t)) {
    const after = (type) => {
      const state = turnOf(fight(['weak A1'], [`${id} B1`]), 'weak', (_, get) => { get(id).hp = 50; });
      return find(calmly(state, attackWith('weak', type, id)).state, id).hp;
    };
    assert.equal(after(absorbs), 60, key);
    assert.equal(after('radiant'), 40, key);
  }
});

test('an aura hurts those inside it when the turn ends, and nobody outside', (t) => {
  for (const { key, id, ability: { aura } } of proven(t)) {
    const feet = Number(/(\d+)-foot Emanation/.exec(from.catalog.monsters[id].traits.find((x) => x.aura).text)[1]);
    const state = turnOf(fight([`${id} A1`], [`weak ${away(id, feet)}`, `strong ${away(id, feet + 5)}`]), id);
    const { state: after } = endTurn(state);
    const [{ dice }] = aura.damage;
    const taken = 1000 - find(after, 'weak').hp;
    assert.ok(taken >= Number(dice.split('d')[0]) && taken <= dice.split('d').reduce((a, b) => a * b), `${key}: ${taken}`);
    assert.equal(find(after, 'strong').hp, 1000, `${key} from ${feet + 5} feet`);
  }
});

test('Undead Fortitude: a save can leave it on 1 Hit Point, but never after Radiant damage', (t) => {
  for (const { key, id } of proven(t)) {
    const left = (type, face) => {
      const state = turnOf(fight(['weak A1'], [`${id} B1`]), 'weak', (_, get) => { get(id).hp = 5; });
      return find(calmly(withDiceIn(from, state, [20, 10], [20, face]), attackWith('weak', type, id)).state, id).hp;
    };
    // The save is DC 5 plus the 10 damage taken.
    const { con } = from.catalog.monsters[id].saving_throws;
    assert.equal(left('slashing', 15 - con), 1, key);
    assert.equal(left('slashing', 14 - con), 0, `${key} on a failed save`);
    assert.equal(left('radiant', 20), 0, `${key} after Radiant damage`);
  }
});

test('Regeneration heals at the start of a turn, even from 0, unless Acid or Fire stopped it', (t) => {
  for (const { key, id, ability: { text } } of proven(t)) {
    const heals = Number(/regains (\d+) Hit Points/.exec(text)[1]);
    const nextTurn = (type, hp) => {
      const state = turnOf(fight(['weak A1'], [`${id} B1`, 'strong N9']), 'weak', (_, get) => { get(id).hp = hp; });
      const hit = calmly(state, attackWith('weak', type, id)).state;
      return find(change(endTurn(hit).state, () => {}), id);
    };
    const most = from.catalog.monsters[id].hit_points;
    assert.equal(nextTurn('slashing', 12).hp, Math.min(most, 2 + heals), key);
    assert.equal(nextTurn('fire', 12).hp, 2, `${key} after Fire damage`);
    assert.equal(nextTurn('acid', 12).hp, 2, `${key} after Acid damage`);
    const back = nextTurn('slashing', 5);
    assert.deepEqual([back.hp, back.defeated], [Math.min(most, heals), false], `${key} from 0`);
    const dead = nextTurn('fire', 5);
    assert.deepEqual([dead.hp, dead.defeated], [0, true], `${key} from 0 after Fire damage`);
  }
});

test('Evasion: no damage from a Dexterity save that is made, and half from one that is failed', (t) => {
  for (const { key, id } of proven(t)) {
    const takes = (who, bonus) => {
      const start = turnOf(fight(['chimera A1'], [`${who} C1`]), 'chimera', (_, get) => { get(who).hp = 70; });
      const option = legalOptions(start).find(({ action: { ability } }) => ability === 'Fire Breath');
      // The d20 of the save comes first: 1 fails DC 15 and 20 makes it.
      return 70 - find(calmly(withDiceIn(from, start, [20, bonus]), option).state, who).hp;
    };
    assert.equal(takes(id, 20), 0, key);
    assert.equal(takes(id, 1), Math.floor(takes('spy', 1) / 2), `${key} on a failure`);
  }
});

test('Legendary Resistance turns a failed save into a success, as often as the stat block says', (t) => {
  for (const { key, id, ability: { name } } of proven(t)) {
    const uses = Number(/\((\d+)\/Day/.exec(name)[1]);
    const saves = [];
    let state = fight(['caster A1'], [`${id} J1`]);
    for (let i = 0; i <= uses; i++) {
      state = standing(state, 'caster', (_, get) => {
        Object.assign(get('caster'), { used: { action: false, bonus_action: false, reaction: false }, daily_used: {}, concentration: null });
        Object.assign(get('caster'), { cast_this_turn: { slot: false, leveled: false, quickened: false } });
        get(id).hp = 200;
      });
      const { action, ...option } = legalOptions(state).find(({ action: { spell } }) => spell === 'fireball');
      const done = answering(state, { ...option, action: { ...action, area: { point: { x: 9.5, y: 0.5 } } } }, 'legendary_resistance');
      saves.push(done.events.find((e) => e.type === 'save' && e.who === id).success);
      state = done.state;
    }
    assert.deepEqual(saves, [...Array(uses).fill(true), false], key);
  }
});

// --- Bonus Actions ------------------------------------------------------------------------------

test('a Bonus Action that takes the Dash, Disengage or Hide action', (t) => {
  for (const { key, id, ability: { text } } of proven(t)) {
    const state = turnOf(fight([`${id} A1`], ['weak M9']), id);
    for (const type of ['dash', 'disengage', 'hide']) {
      // Hiding needs somewhere to hide, so there it only counts that it isn't refused for the Bonus Action.
      const refused = whyNot(state, { action: { type, id, bonus_action: true } });
      const named = new RegExp(`\\b${type}\\b`, 'i').test(text);
      if (type === 'hide') assert.equal(named && !refused.some((why) => /Bonus Action/.test(why)), named, `${key}: ${refused}`);
      else assert.equal(legalOptions(state).some(({ cost, action }) => cost === 'bonus_action' && action.type === type), named, `${key}: ${type}`);
    }
  }
});
