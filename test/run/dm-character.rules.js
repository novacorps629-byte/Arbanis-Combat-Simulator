import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as engine from '../../engine/dist/index.js';
import { createFight } from '../../src/rules/fight.js';
import { afterFight } from '../../src/rules/rest.js';
import { loadContent } from '../../src/run/content.js';
import { readSheet, sheetNow, tellChanges } from '../../src/run/dm-character.js';
import { playFight } from '../../src/run/fight.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const TAMSIN_PATH = join(HERE, 'dm', 'tamsin.json');

let content;
let catalog;

before(async () => {
  content = await loadContent();
  catalog = content.catalog;
});

function assertLegalBuild(build) {
  assert.ok(build, 'expected a build');
  const ev = engine.evaluate(build, catalog);
  const errors = ev.report.issues.filter((i) => i.severity === 'error');
  assert.deepEqual(errors, [], `expected no evaluation errors, got: ${errors.map((e) => e.message).join('; ')}`);
  assert.deepEqual(build.packs, ['srd-corrections', 'arbanis']);
}

describe('P44 part c: characters from a dungeon master sheet', () => {
  it('reads a level 1 dhampir with the Bite and the uses of Borrowed Life on the sheet', () => {
    const res = readSheet({
      name: 'Night Ferrier', class: 'Rogue', level: 1, species: 'Dhampir', background: 'Criminal',
      scores: { str: 10, dex: 17, con: 14, int: 12, wis: 13, cha: 8 }, now: { uses: { 'Borrowed Life': 1 } },
    }, content);
    assert.deepEqual(res.problems, []);
    assertLegalBuild(res.build);
    const { attacks, play } = engine.computePlaySheet(res.build, res.state, catalog);
    const bite = attacks.find(({ name }) => name === 'Bite');
    assert.equal(bite.attack_bonus, 5);
    assert.deepEqual(bite.damage_parts, [{ dice: '1d4', bonus: 3, type: 'piercing' }]);
    const { max, spent } = play.uses.find(({ name }) => name === 'Borrowed Life');
    assert.deepEqual([max, spent], [2, 1]);
  });

  it('reads what a Ledger-Keeper warlock owes, writes it back, and tells what has changed', () => {
    const sheetWith = (debt) => readSheet({
      name: 'Odo Tally', class: 'Warlock', subclass: 'Ledger-Keeper Patron', level: 14, species: 'Human', background: 'Sage',
      scores: { str: 8, dex: 14, con: 14, int: 12, wis: 10, cha: 17 }, now: { debt },
    }, content);
    for (const [debt, kept] of [
      [{ loan: 'reprieve', saved: 'bromley' }, { loan: { kind: 'reprieve', die: 6, called: true, saved: 'bromley' } }],
      [{ balance: 12 }, { balance: 12 }],
    ]) {
      const res = sheetWith(debt);
      assert.deepEqual(res.problems, []);
      assert.deepEqual(res.state.debt, kept);
      assert.deepEqual(sheetNow(res.build, res.state, catalog).now.debt, debt);
    }
    for (const wrong of [{ loan: 'favor' }, { balance: 0 }, { loan: 'blow', balance: 3 }, 5]) {
      assert.ok(sheetWith(wrong).problems.some((p) => p.includes('now.debt')), JSON.stringify(wrong));
    }
    const { build, state } = sheetWith({ loan: 'blow' });
    const owing = sheetNow(build, state, catalog);
    const { debt, ...rest } = owing.now;
    const free = { ...owing, now: rest };
    assert.deepEqual(debt, { loan: 'blow' });
    assert.ok(tellChanges(free, owing).some((line) => line.includes('A Blow')));
    assert.ok(tellChanges(owing, free).some((line) => line.includes('nothing any more')));
  });

  it('reads test/run/dm/tamsin.json into a legal level 3 Evoker with exact play state', () => {
    const tamsin = JSON.parse(readFileSync(TAMSIN_PATH, 'utf8'));
    const res = readSheet(tamsin, content);

    assert.equal(res.id, 'tamsin-vale');
    assert.equal(res.name, 'Tamsin Vale');
    assert.deepEqual(res.problems, []);
    assert.deepEqual(res.differs, []);
    assert.deepEqual(res.missing, [{ kind: 'item', name: "Grandmother's brass compass" }]);
    assert.ok(res.filled.length > 0, 'expected open choices left out of tamsin.json to be reported in filled');
    assert.ok(!res.filled.some((line) => /prepared/i.test(line)), 'sheet prepared spells must win over defaults');

    assertLegalBuild(res.build);
    const ev = engine.evaluate(res.build, catalog);
    const nonAlignPending = ev.report.issues.filter((i) => i.severity === 'pending' && i.detail.code !== 'issue.choose_alignment');
    assert.deepEqual(nonAlignPending, []);

    const ps = engine.computePlaySheet(res.build, res.state, catalog);
    assert.equal(ps.level, 3);
    assert.ok(ps.classes.some((c) => c.class_id === 'wizard' && c.level === 3));
    assert.ok(Object.values(res.build.choices).flat().includes('evoker'));
    assert.deepEqual(ps.scores, tamsin.scores);
    assert.equal(ps.play.hp.current, 11);
    assert.equal(ps.play.hp.max, 20);
    assert.equal(ps.armor_class.total, 14);
    assert.equal(ps.initiative.total, 3);
    assert.equal(ps.speed.total, 30);

    const l1 = ps.play.spell_slots.find((s) => s.level === 1);
    const l2 = ps.play.spell_slots.find((s) => s.level === 2);
    assert.equal(l1.total, 4);
    assert.equal(l1.total - l1.spent, 2);
    assert.equal(l2.total, 2);
    assert.equal(l2.total - l2.spent, 1);

    const d6 = ps.play.hit_dice.find((d) => d.die === 6);
    assert.equal(d6.total, 3);
    assert.equal(d6.total - d6.spent, 1);

    const ar = ps.play.uses.find((u) => u.key === 'wizard:arcane-recovery');
    assert.ok(ar);
    assert.equal(ar.max - ar.spent, 0);

    // Only the items on Tamsin's sheet (minus the missing compass) are present; no starting equipment added.
    const itemIds = res.state.inventory.map((i) => `${i.item}:${i.qty}:${i.equipped}`).sort();
    assert.deepEqual(itemIds, [
      'dagger:2:false',
      'potion-of-healing:2:false',
      'quarterstaff:1:true',
      'spellbook:1:false',
    ]);
  });

  it('builds one character of every class (including Witch) at level 1 and at a subclass level', () => {
    const classSpecs = [
      { cls: 'Barbarian', sub: 'Path of the Berserker', subLevel: 3, bg: 'Soldier', scores: { str: 17, dex: 14, con: 15, int: 8, wis: 12, cha: 10 } },
      { cls: 'Bard', sub: 'College of Lore', subLevel: 3, bg: 'Acolyte', scores: { str: 8, dex: 14, con: 13, int: 12, wis: 10, cha: 17 } },
      { cls: 'Cleric', sub: 'Life Domain', subLevel: 3, bg: 'Sage', scores: { str: 14, dex: 10, con: 15, int: 10, wis: 17, cha: 8 } },
      { cls: 'Druid', sub: 'Circle of the Land', subLevel: 3, bg: 'Sage', scores: { str: 8, dex: 14, con: 14, int: 12, wis: 17, cha: 10 } },
      { cls: 'Fighter', sub: 'Champion', subLevel: 3, bg: 'Soldier', scores: { str: 17, dex: 14, con: 15, int: 8, wis: 12, cha: 10 } },
      { cls: 'Monk', sub: 'Warrior of the Open Hand', subLevel: 3, bg: 'Soldier', scores: { str: 10, dex: 17, con: 14, int: 8, wis: 15, cha: 10 } },
      { cls: 'Paladin', sub: 'Oath of Devotion', subLevel: 3, bg: 'Soldier', scores: { str: 17, dex: 10, con: 14, int: 8, wis: 12, cha: 14 } },
      { cls: 'Ranger', sub: 'Hunter', subLevel: 3, bg: 'Soldier', scores: { str: 10, dex: 17, con: 14, int: 8, wis: 15, cha: 10 } },
      { cls: 'Rogue', sub: 'Thief', subLevel: 3, bg: 'Criminal', scores: { str: 8, dex: 17, con: 14, int: 13, wis: 12, cha: 10 } },
      { cls: 'Sorcerer', sub: 'Draconic Sorcery', subLevel: 3, bg: 'Acolyte', scores: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 17 } },
      { cls: 'Warlock', sub: 'Fiend Patron', subLevel: 3, bg: 'Acolyte', scores: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 17 } },
      { cls: 'Wizard', sub: 'Evoker', subLevel: 3, bg: 'Sage', scores: { str: 8, dex: 14, con: 14, int: 17, wis: 13, cha: 10 } },
      { cls: 'Witch', sub: 'Seer', subLevel: 2, bg: 'Sage', scores: { str: 8, dex: 14, con: 14, int: 12, wis: 17, cha: 10 }, chose: ['Evil Eye', 'Heavy Limbs', 'Hagstone', 'Knotted Cord'] },
      { cls: 'Witch 2.0', id: 'witch-2', sub: 'Seer 2.0', subLevel: 2, bg: 'Sage', scores: { str: 8, dex: 14, con: 14, int: 12, wis: 17, cha: 10 }, chose: ['Evil Eye', 'Heavy Limbs', 'Hagstone', 'Knotted Cord'] },
    ];

    // Verify we test every single class in the catalog.
    assert.deepEqual(
      classSpecs.map((s) => s.id ?? s.cls.toLowerCase()).sort(),
      Object.keys(catalog.classes).sort(),
    );

    for (const spec of classSpecs) {
      const lvl1 = readSheet({
        name: `Test ${spec.cls} One`,
        class: spec.cls,
        level: 1,
        species: 'Human',
        background: spec.bg,
        scores: spec.scores,
      }, content);
      assert.deepEqual(lvl1.problems, [], `${spec.cls} level 1 problems: ${lvl1.problems.join('; ')}`);
      assertLegalBuild(lvl1.build);
      assert.deepEqual(engine.computeSheet(lvl1.build, catalog).scores, spec.scores);

      const withSub = readSheet({
        name: `Test ${spec.cls} Sub`,
        class: spec.cls,
        level: spec.subLevel,
        subclass: spec.sub,
        species: 'Human',
        background: spec.bg,
        scores: spec.scores,
        ...(spec.chose ? { chose: spec.chose } : {}),
      }, content);
      assert.deepEqual(withSub.problems, [], `${spec.cls} level ${spec.subLevel} problems: ${withSub.problems.join('; ')}`);
      assertLegalBuild(withSub.build);
      assert.deepEqual(engine.computeSheet(withSub.build, catalog).scores, spec.scores);
      assert.equal(engine.computeSheet(withSub.build, catalog).level, spec.subLevel);
    }

    // Also verify Cauldron Witch and Malefic Witch traditions work.
    for (const tradition of ['Cauldron Witch', 'Malefic Witch']) {
      const w = readSheet({
        name: `Bram ${tradition}`,
        class: 'Witch',
        level: 3,
        subclass: tradition,
        species: 'Elf',
        background: 'Sage',
        scores: { str: 8, dex: 14, con: 14, int: 12, wis: 17, cha: 10 },
        items: [{ item: 'Leather Armor', worn: true }, { item: 'Sickle', worn: true }],
      }, content);
      assert.deepEqual(w.problems, [], `${tradition} problems: ${w.problems.join('; ')}`);
      assertLegalBuild(w.build);
      assert.equal(engine.computePlaySheet(w.build, w.state, catalog).armor_class.total, 13);
    }
  });

  it('supports a multiclass character with two classes in order', () => {
    const res = readSheet({
      name: 'Corvin Ash',
      classes: [
        { class: 'Fighter', level: 3, subclass: 'Champion' },
        { class: 'Rogue', level: 2 },
      ],
      species: 'Human',
      background: 'Soldier',
      scores: { str: 16, dex: 15, con: 14, int: 10, wis: 12, cha: 8 },
      chose: ['Defense'],
      items: [
        { item: 'Studded Leather Armor', worn: true },
        { item: 'Shortsword', worn: true },
        { item: 'Shield', worn: false }, // carried, NOT worn -> must not count for AC
      ],
      expect: { ac: 15 }, // 12 + 2 (Dex) + 1 (Defense), without unequipped Shield
    }, content);

    assert.deepEqual(res.problems, []);
    assert.deepEqual(res.differs, []);
    assertLegalBuild(res.build);
    const ps = engine.computePlaySheet(res.build, res.state, catalog);
    assert.equal(ps.level, 5);
    assert.deepEqual(ps.classes.map((c) => `${c.class_id}:${c.level}`), ['fighter:3', 'rogue:2']);
    assert.equal(ps.armor_class.total, 15);
    assert.deepEqual(ps.play.hit_dice.map((d) => `d${d.die}:${d.total}`).sort(), ['d10:3', 'd8:2']);
  });

  it('handles rolled Hit Points accurately and rejects impossible maxHp', () => {
    // Level 3 Fighter with Con 14 (+2): L1 = 12, L2..3 each in [3..12] -> valid range [18..36], average = 28.
    const high = readSheet({
      name: 'Doran Highroll',
      class: 'Fighter',
      level: 3,
      subclass: 'Champion',
      species: 'Human',
      background: 'Soldier',
      scores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 },
      expect: { maxHp: 34 },
    }, content);
    assert.deepEqual(high.problems, []);
    assert.deepEqual(high.differs, []);
    assertLegalBuild(high.build);
    assert.equal(engine.computePlaySheet(high.build, high.state, catalog).play.hp.max, 34);

    const low = readSheet({
      name: 'Doran Lowroll',
      class: 'Fighter',
      level: 3,
      subclass: 'Champion',
      species: 'Human',
      background: 'Soldier',
      scores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 },
      expect: { maxHp: 20 },
    }, content);
    assert.deepEqual(low.problems, []);
    assert.deepEqual(low.differs, []);
    assertLegalBuild(low.build);
    assert.equal(engine.computePlaySheet(low.build, low.state, catalog).play.hp.max, 20);

    const tooHigh = readSheet({
      name: 'Doran Impossible',
      class: 'Fighter',
      level: 3,
      subclass: 'Champion',
      species: 'Human',
      background: 'Soldier',
      scores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 },
      expect: { maxHp: 45 },
    }, content);
    assert.equal(tooHigh.build, null);
    assert.equal(tooHigh.state, null);
    assert.ok(tooHigh.problems.some((p) => /maxHp|Hit Points/i.test(p)));

    // Witch has fixed Hit Points (5 + Con per level after 1): non-fixed maxHp is impossible.
    const badWitch = readSheet({
      name: 'Sera Fixed',
      class: 'Witch',
      level: 3,
      subclass: 'Seer',
      species: 'Human',
      background: 'Sage',
      scores: { str: 8, dex: 12, con: 14, int: 12, wis: 17, cha: 10 },
      expect: { maxHp: 30 },
    }, content);
    assert.equal(badWitch.build, null);
    assert.ok(badWitch.problems.some((p) => /maxHp|Hit Points/i.test(p)));
  });

  it('handles 0 HP with death saves, conditions + Exhaustion, Warlock Pact slots, attuned magic items with charges spent, and level 4 ASI', () => {
    // 1. 0 HP with death saves
    const dying = readSheet({
      name: 'Kaelen Fallen',
      class: 'Fighter',
      level: 2,
      species: 'Human',
      background: 'Soldier',
      scores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 },
      now: { hp: 0, deathSaves: { successes: 1, failures: 2 } },
    }, content);
    assert.deepEqual(dying.problems, []);
    const dyingPs = engine.computePlaySheet(dying.build, dying.state, catalog);
    assert.equal(dyingPs.play.hp.current, 0);
    assert.equal(dyingPs.play.dying, true);
    assert.deepEqual(dyingPs.play.death_saves, { successes: 1, failures: 2 });
    assert.ok(dying.state.conditions.includes('unconscious'));

    // 2. Condition + Exhaustion + Concentration
    const tired = readSheet({
      name: 'Nora Weary',
      class: 'Cleric',
      level: 3,
      subclass: 'Life Domain',
      species: 'Dwarf',
      background: 'Sage',
      scores: { str: 14, dex: 10, con: 14, int: 10, wis: 17, cha: 8 },
      now: { conditions: ['poisoned'], exhaustion: 2, concentration: 'Bless' },
    }, content);
    assert.deepEqual(tired.problems, []);
    const tiredPs = engine.computePlaySheet(tired.build, tired.state, catalog);
    assert.equal(tiredPs.play.exhaustion, 2);
    assert.ok(tiredPs.play.conditions.some((c) => c.id === 'poisoned'));
    assert.equal(tiredPs.play.concentration, 'Bless');

    // 3. Warlock with Pact Magic slots + attuned magic item with charges spent
    const warlock = readSheet({
      name: 'Vesper Hex',
      class: 'Warlock',
      level: 5,
      subclass: 'Fiend Patron',
      species: 'Tiefling',
      background: 'Acolyte',
      scores: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 18 },
      chose: ['Agonizing Blast', 'Eldritch Blast'],
      items: [
        { item: 'Leather Armor', worn: true },
        { item: 'Wand of Fireballs', worn: true, attuned: true, chargesLeft: 4 },
        { item: 'flame-tongue:greatsword', worn: false, attuned: true },
      ],
      now: { pactSlots: 1 },
    }, content);
    assert.deepEqual(warlock.problems, []);
    assertLegalBuild(warlock.build);
    const warlockPs = engine.computePlaySheet(warlock.build, warlock.state, catalog);
    assert.equal(warlockPs.scores.cha, 18);
    assert.equal(warlockPs.play.pact_magic.slots, 2);
    assert.equal(warlockPs.play.pact_magic.slots - warlockPs.play.pact_magic.spent, 1);
    const wand = warlockPs.play.inventory.find((i) => i.item === 'wand-of-fireballs');
    assert.ok(wand);
    assert.equal(wand.attuned, true);
    assert.equal(wand.equipped, true);
    assert.equal(wand.charges, 7);
    assert.equal(wand.charges - wand.charges_spent, 4);

    // 4. Level 4 character with an Ability Score Improvement
    const lvl4 = readSheet({
      name: 'Tarek Iron',
      class: 'Fighter',
      level: 4,
      subclass: 'Champion',
      species: 'Human',
      background: 'Soldier',
      scores: { str: 19, dex: 14, con: 15, int: 8, wis: 12, cha: 10 },
      feats: ['Alert', 'Ability Score Improvement'],
      chose: ['Great Weapon Fighting'],
      items: [{ item: 'Chain Mail', worn: true }, { item: 'Longsword', worn: true }],
      expect: { ac: 16 },
    }, content);
    assert.deepEqual(lvl4.problems, []);
    assert.deepEqual(lvl4.differs, []);
    assertLegalBuild(lvl4.build);
    assert.deepEqual(engine.computeSheet(lvl4.build, catalog).scores, { str: 19, dex: 14, con: 15, int: 8, wis: 12, cha: 10 });
  });

  it('leaves missing homebrew spells and feats out without swapping them for defaults', () => {
    const res = readSheet({
      name: 'Orin Homebrew',
      class: 'Wizard',
      level: 1,
      species: 'Human',
      background: 'Sage',
      scores: { str: 8, dex: 12, con: 14, int: 17, wis: 14, cha: 10 },
      feats: ['War Caster', 'Magic Initiate'],
      cantrips: ['Fire Bolt', 'Ray of Frost', 'Shocking Grasp', 'Acid Splash', 'Starlight Spark'],
      spellbook: ['Magic Missile', 'Mage Armor', 'Sleep', 'Burning Hands', 'Ice Knife', 'Color Spray'],
      prepared: ['Magic Missile', 'Mage Armor', 'Sleep', 'Void Bolt'],
      items: [{ item: 'Quarterstaff', worn: true }, { item: 'Lucky Pebble' }],
    }, content);

    assert.deepEqual(res.problems, []);
    assertLegalBuild(res.build);
    assert.ok(res.missing.some((m) => m.kind === 'feat' && m.name === 'War Caster'));
    assert.ok(res.missing.some((m) => m.kind === 'spell' && m.name === 'Starlight Spark'));
    assert.ok(res.missing.some((m) => m.kind === 'spell' && m.name === 'Void Bolt'));
    assert.ok(res.missing.some((m) => m.kind === 'item' && m.name === 'Lucky Pebble'));

    // Versatile feat slot must NOT be swapped for Alert/Tough since War Caster was missing.
    assert.equal(res.build.choices['species:human#versatile'], undefined);
    // Prepared spells must NOT silently swap Void Bolt for another spell.
    const prepared = res.build.choices['class:wizard#prepared'] ?? [];
    assert.equal(prepared.length, 3);
    assert.deepEqual([...prepared].sort(), ['mage-armor', 'magic-missile', 'sleep']);
  });

  it('round-trips sheetNow -> readSheet with identical play state', () => {
    const tamsin = JSON.parse(readFileSync(TAMSIN_PATH, 'utf8'));
    const cases = [
      tamsin,
      {
        name: 'Vesper Roundtrip',
        class: 'Warlock',
        level: 5,
        subclass: 'Fiend Patron',
        species: 'Human',
        background: 'Acolyte',
        scores: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 18 },
        items: [
          { item: 'Leather Armor', worn: true },
          { item: 'Wand of Fireballs', worn: true, attuned: true, chargesLeft: 3 },
          { item: 'Potion of Healing', count: 2 },
        ],
        now: {
          hp: 21,
          tempHp: 5,
          exhaustion: 1,
          inspiration: false,
          pactSlots: 1,
          hitDice: { d8: 2 },
          conditions: ['poisoned'],
          concentration: 'Hex',
        },
      },
      {
        name: 'Lira Diviner',
        class: 'Wizard',
        level: 3,
        subclass: 'Diviner',
        species: 'Elf',
        background: 'Sage',
        scores: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 },
        items: [{ item: 'Quarterstaff', worn: true }],
        now: {
          hp: 0,
          deathSaves: { successes: 2, failures: 1 },
          foretold: [4, 17],
          openWound: { name: 'Gray Wound', dc: 12 },
        },
      },
    ];

    for (const sheet of cases) {
      const first = readSheet(sheet, content);
      assert.deepEqual(first.problems, [], `${sheet.name}: ${first.problems.join('; ')}`);
      const exported = sheetNow(first.build, first.state, catalog);

      const second = readSheet({
        ...sheet,
        expect: undefined,
        items: exported.items,
        now: exported.now,
      }, content);
      assert.deepEqual(second.problems, [], `${sheet.name} round-trip problems: ${second.problems.join('; ')}`);
      const exportedAgain = sheetNow(second.build, second.state, catalog);
      assert.deepEqual(exportedAgain, exported, `${sheet.name} sheetNow should be identical after round-trip`);
      assert.deepEqual(tellChanges(exported, exportedAgain), []);
    }
  });

  it('keeps a wound that rests do not heal, and says so (Gray Wound)', () => {
    const tamsin = JSON.parse(readFileSync(TAMSIN_PATH, 'utf8'));
    const { build, state } = readSheet(tamsin, content);
    const [before, after] = [state, { ...state, open_wound: { name: 'Gray Wound', dc: 12 } }].map((x) => sheetNow(build, x, catalog));
    assert.deepEqual(tellChanges(before, after), ['Gray Wound: it regains no Hit Points from Short or Long Rests until a DC 12 Wisdom (Medicine) check treats the wound.']);
    assert.deepEqual(tellChanges(after, before), ['Gray Wound: treated.']);
    assert.deepEqual(readSheet({ ...tamsin, now: { ...tamsin.now, openWound: { name: 'Gray Wound' } } }, content).problems, ['"now.openWound" must be an object, such as { "name": "Gray Wound", "dc": 12 }.']);
  });

  it('keeps the marks of the Inked Debt, and says when they change', () => {
    const debtor = { name: 'Debtor', class: 'Barbarian', level: 14, subclass: 'Path of the Inked Debt', species: 'Human', background: 'Soldier', scores: { str: 17, dex: 14, con: 16, int: 8, wis: 12, cha: 10 }, items: [{ item: 'Greataxe', worn: true }] };
    const at = (inkedMarks) => readSheet({ ...debtor, now: { inkedMarks } }, content);
    const { build, state, problems } = at(3);
    assert.deepEqual(problems, []);
    const [three, five] = [state, at(5).state].map((x) => sheetNow(build, x, catalog));
    assert.equal(three.now.inkedMarks, 3);
    assert.deepEqual(tellChanges(three, five), ['Inked Debt marks: 5, was 3.']);
    assert.deepEqual(at(7).problems, ['"now.inkedMarks" must be a whole number from 0 to 6.']);
  });

  it('feeds into createFight and playFight, and tellChanges reports only what changed', () => {
    const tamsin = JSON.parse(readFileSync(TAMSIN_PATH, 'utf8'));
    const loaded = readSheet(tamsin, content);
    assert.deepEqual(loaded.problems, []);

    const beforeSnap = sheetNow(loaded.build, loaded.state, catalog);

    const characters = new Map(content.characters);
    characters.set(loaded.id, loaded.build);
    const fightContent = { ...content, characters };
    const setup = {
      id: 'dm-tamsin-test',
      name: 'DM Tamsin Test',
      map: 'open-field-20x12',
      sides: [
        {
          name: 'party',
          profile: 'careful-caster',
          members: [{ id: loaded.id, use: loaded.id, at: 'D6' }],
        },
        {
          name: 'enemies',
          profile: 'eager-raiders',
          members: [{ id: 'goblin-1', use: 'goblin-warrior', at: 'K6' }],
        },
      ],
    };

    // Confirm createFight accepts the build as character and state in `carried`.
    const started = createFight(setup, fightContent, 7, {}, { [loaded.id]: loaded.state });
    assert.equal(started.characters[loaded.id].state.hp.current, 11);
    assert.equal(engine.computePlaySheet(loaded.build, started.characters[loaded.id].state, catalog).armor_class.total, 14);

    // Play the fight to its end.
    const played = playFight(setup, fightContent, 7, {}, { [loaded.id]: loaded.state }, 'fast');
    assert.ok(played.state.over, 'expected fight to reach an end');

    const postParty = afterFight(played.state, 'party');
    const afterState = postParty[loaded.id].state;
    const afterSnap = sheetNow(loaded.build, afterState, catalog);
    const lines = tellChanges(beforeSnap, afterSnap);

    assert.ok(lines.length > 0, 'expected at least one change after a real fight');
    // Unchanged Hit Dice must not be reported.
    assert.ok(!lines.some((l) => /Hit Dice/i.test(l)), `unchanged Hit Dice should not appear: ${lines.join(' | ')}`);
    // Unchanged Arcane Recovery (still 0) must not be reported.
    assert.ok(!lines.some((l) => /Arcane Recovery/i.test(l)), `unchanged Arcane Recovery should not appear: ${lines.join(' | ')}`);
    // If HP changed, it must be reported with exact numbers.
    if (afterSnap.now.hp !== beforeSnap.now.hp) {
      assert.ok(lines.includes(`Hit Points: ${afterSnap.now.hp}, was ${beforeSnap.now.hp}.`));
    }
    // If a level 1 slot was spent, it must be reported.
    if (afterSnap.now.slots['1'] !== beforeSnap.now.slots['1']) {
      assert.ok(lines.includes(`Level 1 spell slots: ${afterSnap.now.slots['1']} left, was ${beforeSnap.now.slots['1']}.`));
    }

    // Verify tellChanges directly for HP, slots, uses, and items (used up + charges spent).
    const syntheticAfter = structuredClone(beforeSnap);
    syntheticAfter.now.hp = 6;
    syntheticAfter.now.slots['1'] = 1;
    syntheticAfter.now.uses['Magic Initiate (free level 1 spell)'] = 0;
    syntheticAfter.items = syntheticAfter.items.map((x) => (x.item === 'Potion of Healing' ? { ...x, count: 1 } : x));
    assert.deepEqual(tellChanges(beforeSnap, syntheticAfter), [
      'Hit Points: 6, was 11.',
      'Level 1 spell slots: 1 left, was 2.',
      'Magic Initiate (free level 1 spell): 0 left, was 1.',
      'Used up: 1 Potion of Healing.',
    ]);

    // Also verify an Arbanis Witch built from a sheet can play a fight to its end.
    const witchSheet = readSheet({
      name: 'Maren Fen',
      class: 'Witch',
      level: 3,
      subclass: 'Seer',
      species: 'Human',
      background: 'Sage',
      scores: { str: 8, dex: 14, con: 14, int: 12, wis: 17, cha: 10 },
      chose: ['Evil Eye', 'Heavy Limbs', 'Hagstone', 'Knotted Cord'],
      items: [
        { item: 'Leather Armor', worn: true },
        { item: 'Quarterstaff', worn: true },
        { item: 'Potion of Healing', count: 1 },
      ],
      now: { hp: 18, uses: { 'Curse Points': 1 } },
    }, content);
    assert.deepEqual(witchSheet.problems, []);
    const witchChars = new Map(content.characters);
    witchChars.set(witchSheet.id, witchSheet.build);
    const witchPlayed = playFight({
      id: 'dm-witch-test',
      name: 'DM Witch Test',
      map: 'open-field-20x12',
      sides: [
        { name: 'party', profile: 'careful-caster', members: [{ id: witchSheet.id, use: witchSheet.id, at: 'D6' }] },
        { name: 'enemies', profile: 'eager-raiders', members: [{ id: 'goblin-1', use: 'goblin-warrior', at: 'J6' }] },
      ],
    }, { ...content, characters: witchChars }, 11, {}, { [witchSheet.id]: witchSheet.state }, 'fast');
    assert.ok(witchPlayed.state.over, 'expected Witch fight to finish cleanly');
  });

  it('reports expect discrepancies in differs without failing the build', () => {
    const res = readSheet({
      name: 'Mismatched Expect',
      class: 'Wizard',
      level: 1,
      species: 'Human',
      background: 'Sage',
      scores: { str: 8, dex: 12, con: 14, int: 17, wis: 14, cha: 10 },
      expect: { ac: 18, speed: 40, spellSaveDc: 15, spellAttack: 7 },
    }, content);
    assert.deepEqual(res.problems, []);
    assertLegalBuild(res.build);
    assert.deepEqual(res.differs, [
      { what: 'ac', sheet: 18, simulator: 11 },
      { what: 'speed', sheet: 40, simulator: 30 },
      { what: 'spellSaveDc', sheet: 15, simulator: 13 },
      { what: 'spellAttack', sheet: 7, simulator: 5 },
    ]);
  });

  it('reports all mistakes at once in clear sentences', () => {
    // 1. Structural mistakes all at once: unknown class, level 0, missing score, unknown keys.
    const bad1 = readSheet({
      name: 'Broken One',
      class: 'Alchemist',
      level: 0,
      species: 'Human',
      background: 'Sage',
      scores: { str: 10, dex: 12, con: 14, int: 16, wis: 12 }, // cha missing
      bogusTopKey: true,
      now: { bogusNowKey: 5, exhaustion: 9 },
    }, content);
    assert.equal(bad1.build, null);
    assert.equal(bad1.state, null);
    assert.ok(bad1.problems.some((p) => /Alchemist/i.test(p)), 'should report unknown class');
    assert.ok(bad1.problems.some((p) => /level/i.test(p) && /0/.test(p)), 'should report level 0');
    assert.ok(bad1.problems.some((p) => /CHA/i.test(p)), 'should report missing ability score');
    assert.ok(bad1.problems.some((p) => /bogusTopKey/.test(p)), 'should report unknown top-level key');
    assert.ok(bad1.problems.some((p) => /bogusNowKey/.test(p)), 'should report unknown now key');
    assert.ok(bad1.problems.some((p) => /exhaustion/i.test(p)), 'should report exhaustion out of range');

    // 2. Level 21.
    const badLevel21 = readSheet({
      name: 'Too High',
      class: 'Fighter',
      level: 21,
      species: 'Human',
      background: 'Soldier',
      scores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 },
    }, content);
    assert.equal(badLevel21.build, null);
    assert.ok(badLevel21.problems.some((p) => /level/i.test(p) && /21/.test(p)));

    // 3. Impossible final ability score (INT 22 at level 1).
    const badScore = readSheet({
      name: 'Impossible Score',
      class: 'Wizard',
      level: 1,
      species: 'Human',
      background: 'Sage',
      scores: { str: 8, dex: 12, con: 14, int: 22, wis: 14, cha: 10 },
    }, content);
    assert.equal(badScore.build, null);
    assert.ok(badScore.problems.some((p) => /Ability scores/i.test(p)));

    // 4. Unmet multiclass prerequisite (Fighter 2 / Wizard 1 with INT 10).
    const badMulti = readSheet({
      name: 'Bad Multiclass',
      classes: [{ class: 'Fighter', level: 2 }, { class: 'Wizard', level: 1 }],
      species: 'Human',
      background: 'Soldier',
      scores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 },
    }, content);
    assert.equal(badMulti.build, null);
    assert.ok(badMulti.problems.some((p) => /Wizard|Intelligence|13/i.test(p)));

    // 5. More spell slots left than there are, plus too many Hit Dice and uses, AND an unknown key — all reported together.
    const badState = readSheet({
      name: 'Overfull Slots',
      class: 'Wizard',
      level: 3,
      subclass: 'Evoker',
      species: 'Human',
      background: 'Sage',
      scores: { str: 8, dex: 12, con: 14, int: 17, wis: 14, cha: 10 },
      extraKey: 123,
      now: {
        slots: { '1': 6, '3': 1 },
        hitDice: { d6: 5 },
        uses: { 'Arcane Recovery': 2 },
      },
    }, content);
    assert.equal(badState.build, null);
    assert.equal(badState.state, null);
    assert.ok(badState.problems.some((p) => /extraKey/.test(p)), 'should report unknown key');
    assert.ok(badState.problems.some((p) => /Level 1 spell slots/i.test(p)), 'should report too many L1 slots');
    assert.ok(badState.problems.some((p) => /Level 3 spell slots/i.test(p)), 'should report too many L3 slots');
    assert.ok(badState.problems.some((p) => /Hit Dice/i.test(p)), 'should report too many Hit Dice');
    assert.ok(badState.problems.some((p) => /Arcane Recovery/i.test(p)), 'should report too many uses');
  });

  it('supports Moon Druid Wild Shape forms, level 20 capstones and Epic Boons, and human-named magic items', () => {
    const moon = readSheet({
      name: 'Rowan Moon',
      class: 'Druid',
      level: 4,
      subclass: 'Circle of the Moon',
      species: 'Elf',
      background: 'Sage',
      scores: { str: 8, dex: 14, con: 14, int: 12, wis: 18, cha: 10 },
      forms: ['Dire Wolf', 'Brown Bear'],
    }, content);
    assert.deepEqual(moon.problems, []);
    assertLegalBuild(moon.build);
    assert.ok(moon.build.forms.includes('dire-wolf'));
    assert.ok(moon.build.forms.includes('brown-bear'));

    const barb20 = readSheet({
      name: 'Garrick Titan',
      class: 'Barbarian',
      level: 20,
      subclass: 'Berserker',
      species: 'Human',
      background: 'Soldier',
      scores: { str: 24, dex: 14, con: 24, int: 8, wis: 12, cha: 10 },
      masteries: ['Greataxe', 'Handaxe'],
    }, content);
    assert.deepEqual(barb20.problems, []);
    assertLegalBuild(barb20.build);
    assert.deepEqual(engine.computeSheet(barb20.build, catalog).scores, { str: 24, dex: 14, con: 24, int: 8, wis: 12, cha: 10 });

    const fight20 = readSheet({
      name: 'Alaric Boon',
      class: 'Fighter',
      level: 20,
      subclass: 'Battle Master',
      species: 'Human',
      background: 'Soldier',
      scores: { str: 21, dex: 14, con: 18, int: 10, wis: 12, cha: 8 },
      chose: ['Trip Attack', 'Precision Attack', 'Riposte'],
    }, content);
    assert.deepEqual(fight20.problems, []);
    assertLegalBuild(fight20.build);
    assert.equal(engine.computeSheet(fight20.build, catalog).scores.str, 21);

    const wiz5 = readSheet({
      name: 'Elara Scrolls',
      class: 'Wizard',
      level: 5,
      subclass: 'Evoker',
      species: 'Human',
      background: 'Sage',
      scores: { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 },
      items: [
        { item: 'Scroll of Fireball' },
        { item: '+1 Quarterstaff', worn: true },
        { item: 'Ring of Protection', worn: true, attuned: true },
      ],
      expect: { ac: 13 }, // 10 + 2 (Dex) + 1 (Ring of Protection)
    }, content);
    assert.deepEqual(wiz5.problems, []);
    assert.deepEqual(wiz5.differs, []);
    assertLegalBuild(wiz5.build);
    assert.ok(wiz5.state.inventory.some((i) => i.item === 'spell-scroll' && i.variant === 'fireball'));
    assert.ok(wiz5.state.inventory.some((i) => i.item === 'weapon-1' && i.base === 'quarterstaff' && i.equipped));
  });

  const wizard = {
    name: 'Ada Quill', class: 'Wizard', level: 3, subclass: 'Evoker', species: 'Human', background: 'Sage',
    scores: { str: 8, dex: 12, con: 14, int: 17, wis: 14, cha: 10 },
  };
  const fighter = {
    name: 'Bo Harrow', class: 'Fighter', level: 3, subclass: 'Champion', species: 'Human', background: 'Soldier',
    scores: { str: 17, dex: 14, con: 15, int: 8, wis: 12, cha: 10 },
  };

  it('says what the simulator knows but the character has no room for', () => {
    const left = (sheet) => {
      const res = readSheet(sheet, content);
      assert.deepEqual(res.problems, []);
      return res.missing.map(({ kind, name, why }) => `${kind}: ${name}${why ? '' : ' (not known)'}`);
    };
    assert.deepEqual(left({ ...wizard, prepared: ['Fireball', 'Mage Armor'] }), ['prepared spell: Fireball']);
    assert.deepEqual(left({ ...wizard, skills: ['Arcana', 'History', 'Insight', 'Investigation', 'Acrobatics', 'Stealth'] }), ['skill: Stealth']);
    assert.deepEqual(left({ ...fighter, cantrips: ['Fire Bolt'], feats: ['Alert', 'Tough'], expertise: ['Athletics'], forms: ['Wolf'] }), [
      'feat: Tough', 'spell: Fire Bolt', 'expertise: Athletics', 'form: Wolf',
    ]);
    assert.deepEqual(left({ ...fighter, masteries: ['Longsword', 'Greatsword', 'Longbow', 'Dagger'], chose: ['Defense', 'Agonizing Blast'] }), [
      'weapon mastery: Dagger', 'choice: Agonizing Blast',
    ]);
    // Seven more than a level 3 Wizard with this feat can prepare: each that is left out is named.
    const many = ['Magic Missile', 'Mage Armor', 'Sleep', 'Shield', 'Burning Hands', 'Thunderwave', 'Fog Cloud', 'Detect Magic', 'Identify', 'Hold Person', 'Web'];
    const res = readSheet({ ...wizard, prepared: many }, content);
    const has = new Set(Object.entries(res.build.choices).filter(([key]) => /#(prepared|spell)$/.test(key)).flatMap(([, ids]) => ids));
    const idOf = (name) => name.toLowerCase().replaceAll(' ', '-');
    assert.deepEqual(res.missing.map((m) => m.name).toSorted(), many.filter((name) => !has.has(idOf(name))).toSorted());
    assert.ok(res.missing.length >= 4);
  });

  it('keeps what is prepared in a spellbook with more spells than the levels give', () => {
    const book = ['Shield', 'Magic Missile', 'Sleep', 'Grease', 'Thunderwave', 'Fog Cloud', 'Detect Magic', 'Find Familiar', 'Disguise Self'];
    const res = readSheet({
      name: 'Orm Copyist', class: 'Wizard', level: 2, species: 'Orc', background: 'Soldier',
      scores: { str: 8, dex: 14, con: 16, int: 15, wis: 12, cha: 10 },
      spellbook: book, prepared: ['Disguise Self', 'Shield', 'Magic Missile', 'Sleep', 'Grease'],
    }, content);
    assert.deepEqual(res.problems, []);
    assert.deepEqual(res.build.choices['class:wizard#prepared'].toSorted(), ['disguise-self', 'grease', 'magic-missile', 'shield', 'sleep']);
    assert.equal(res.missing.length, 1, 'eight fit, and the ninth is named');
    assert.ok(!['Disguise Self', 'Shield', 'Magic Missile', 'Sleep', 'Grease'].includes(res.missing[0].name));
  });

  it('reads several of an item, and a free casting by the name of its spell', () => {
    const res = readSheet({
      name: 'Fen Reed', class: 'Ranger', level: 3, subclass: 'Hunter', species: 'Elf', background: 'Soldier',
      scores: { str: 14, dex: 17, con: 14, int: 10, wis: 15, cha: 8 },
      items: [{ item: 'Arrows', count: 19 }, { item: 'Daggers', count: 2 }, { item: 'Potions of Healing', count: 3 }, { item: 'Pebbles' }],
      now: { uses: { "Hunter's Mark": 1 } },
    }, content);
    assert.deepEqual(res.problems, []);
    assert.deepEqual(res.state.inventory.map((x) => [x.item, x.qty]), [['arrow', 19], ['dagger', 2], ['potion-of-healing', 3]]);
    assert.deepEqual(res.missing, [{ kind: 'item', name: 'Pebbles' }]);
    assert.equal(sheetNow(res.build, res.state, catalog).now.uses["Favored Enemy (free Hunter's Mark)"], 1);
  });

  it('does not take off armor without a word', () => {
    const res = readSheet({ ...fighter, items: [{ item: 'Chain Mail', worn: true }, { item: 'Leather Armor', worn: true }] }, content);
    assert.equal(res.build, null);
    assert.deepEqual(res.problems, ['"Chain Mail" can\'t be worn together with the rest. Leave out "worn" where it is only carried.']);
  });

  it('gives a Paladin and a Ranger the Fighting Style on the sheet, whichever list it is in', () => {
    for (const cls of ['Ranger', 'Paladin']) {
      for (const [style, id] of [['Defense', 'defense'], ['Two-Weapon Fighting', 'two-weapon-fighting'], ['Archery', 'archery']]) {
        for (const lists of [{ feats: ['Savage Attacker', style] }, { chose: [style] }]) {
          const res = readSheet({
            name: 'Fen Reed', class: cls, level: 3, species: 'Elf', background: 'Soldier',
            scores: { str: 14, dex: 17, con: 14, int: 10, wis: 15, cha: 14 }, ...lists,
          }, content);
          assert.deepEqual([res.problems, res.missing], [[], []]);
          assert.deepEqual(res.build.choices[`class:${cls.toLowerCase()}:2#fighting_style=feat#style`], [id]);
          assert.ok(!res.filled.some((line) => line.includes('Fighting Style')), 'it was not chosen by the computer');
        }
      }
    }
  });
});
