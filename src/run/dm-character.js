// A character from a dungeon master's sheet, as it is right now, and back again (P44, part c).
//
// THE FORMAT. The dungeon master reads the sheet, in whatever form it is kept, and writes this down.
// test/run/dm/tamsin.json is an example. Names are as on the sheet ("Fire Bolt") or ids ("fire-bolt").
//
//   name, species, background    needed
//   class, level, subclass       for one class, or instead of the three:
//   classes                      [{ "class": "fighter", "level": 3, "subclass": "champion" }, { "class": "rogue", "level": 2 }],
//                                in the order they were taken
//   scores                       needed: the six final scores on the sheet, with every increase in them
//   skills, expertise, feats, cantrips, spellbook, prepared, masteries, forms
//                                lists of names. "prepared" has every spell of level 1 or higher that
//                                is known or prepared, for any class
//   chose                        other choices: a Fighting Style, Eldritch Invocations, Metamagic...
//   items                        [{ "item": "longsword", "count": 1, "worn": true, "attuned": true, "chargesLeft": 3 }].
//                                Only these, so no starting equipment is added. "worn" is worn or held,
//                                and one that is magic is written as for "carry" in a setup
//                                ("flame-tongue:greatsword")
//   familiar                     { "form": "cat", "called": "Pip" }: which animal it is, and its own name. A
//                                witch's is a cat, crab, frog, rat, raven (unless said) or spider. Someone
//                                with Find Familiar has one only when it is written here
//   expect                       { maxHp, ac, initiative, speed, spellSaveDc, spellAttack }: numbers on
//                                the sheet to check against. maxHp also sets the Hit Points per level,
//                                where they were rolled. ac is as things are now, Mage Armor included
//   now                          how the character is. What is left out is as after a Long Rest:
//     hp, tempHp, exhaustion, isStable, isDead, inspiration
//     deathSaves                 { "successes": 1, "failures": 2 }
//     slots                      spell slots LEFT, by level: { "1": 2, "2": 0 }
//     pactSlots                  Pact Magic slots left
//     hitDice                    Hit Dice left, by size: { "d6": 1 }
//     uses                       uses left, by the feature's name: { "Arcane Recovery": 0 }
//     conditions                 ["poisoned"]
//     concentration              a spell's name
//     lasting                    spells that last for hours: [{ "spell": "Mage Armor", "level": 1 }]
//     openWound                  a wound that rests don't heal: { "name": "Gray Wound", "dc": 12 }. The dc is
//                                for the Medicine check that treats it, and then leave it out
//     debt                       what a Ledger-Keeper warlock owes. A loan: { "loan": "blow" } (or "word", "spell",
//                                "reprieve", with "saved": the id of whom it was for). It is called in, so its die
//                                is 6. The balance of a closed account: { "balance": 12 }, in Hit Points.
//                                Leave it out once it is paid or worked off
//     foretold                   Portent dice left, and others like them: [4, 17]
//     inkedMarks                 marks of the Path of the Inked Debt, which stay from level 14 until a Long Rest
//
// This file only works on data. It doesn't read files, print or use the clock.

import * as engine from '../../engine/dist/index.js';
import { itemOf } from '../rules/gear.js';
import { bestForms } from '../rules/shapes.js';
import { fillHero } from './heroes.js';
import { plainly, slug } from './names.js';

const { builder } = engine;

const PACKS = ['srd-corrections', 'arbanis'];
const ABILITIES = engine.ABILITIES;
const SKILL_TABLE = Object.fromEntries(engine.SKILLS.map((id) => [id, { id, name: engine.skillName(id) }]));

const TOP_KEYS = new Set([
  'name', 'species', 'background', 'class', 'level', 'subclass', 'classes', 'scores',
  'skills', 'expertise', 'feats', 'cantrips', 'spellbook', 'prepared', 'masteries', 'forms',
  'chose', 'items', 'familiar', 'expect', 'now',
]);
const FAMILIAR_KEYS = new Set(['form', 'called', 'type']);
const CLASS_ENTRY_KEYS = new Set(['class', 'level', 'subclass']);
const SCORE_KEYS = new Set(ABILITIES);
const ITEM_KEYS = new Set(['item', 'count', 'worn', 'attuned', 'chargesLeft']);
const EXPECT_KEYS = new Set(['maxHp', 'ac', 'initiative', 'speed', 'spellSaveDc', 'spellAttack']);
const NOW_KEYS = new Set([
  'hp', 'tempHp', 'exhaustion', 'isStable', 'isDead', 'inspiration', 'deathSaves',
  'slots', 'pactSlots', 'hitDice', 'uses', 'conditions', 'concentration', 'lasting', 'foretold', 'openWound', 'debt', 'inkedMarks',
]);
const DEATH_SAVE_KEYS = new Set(['successes', 'failures']);
const LASTING_KEYS = new Set(['spell', 'level', 'rolled']);

const STRING_LIST_KEYS = ['skills', 'expertise', 'feats', 'cantrips', 'spellbook', 'prepared', 'masteries', 'forms', 'chose'];
const SPELLBOOK_CHOICE_IDS = new Set(['spellbook', 'abjuration_savant', 'arcane_forensics', 'divination_savant', 'evocation_savant', 'illusion_savant']);
const CANTRIP_CHOICE_IDS = new Set(['cantrips', 'cantrip', 'cantrip_4', 'cantrip_10']);
const PREPARED_CHOICE_IDS = new Set(['prepared', 'spell', 'rituals', 'magical_discoveries', 'mystic_arcanum', 'mastery_1', 'mastery_2', 'signature']);
const FIGHTING_STYLE_IDS = new Set(['fighting_style', 'style']);
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isWound = (v) => isPlainObject(v) && Object.keys(v).length === 2 && typeof v.name === 'string' && v.name.trim() !== '' && Number.isInteger(v.dc) && v.dc > 0;
/** One loan that is called in, or an outstanding balance (the Ledger-Keeper Patron). */
const isDebt = (v) => isPlainObject(v) && (v.balance === undefined
  ? ['blow', 'word', 'spell', 'reprieve'].includes(v.loan) && Object.keys(v).every((key) => key === 'loan' || (key === 'saved' && typeof v.saved === 'string'))
  : Object.keys(v).length === 1 && Number.isInteger(v.balance) && v.balance > 0);
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

function checkUnknownKeys(obj, allowed, where, problems) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) problems.push(`Unknown field "${key}" in ${where}.`);
  }
}

function addMissing(missing, kind, name) {
  const clean = String(name).trim();
  if (!missing.some((m) => m.kind === kind && m.name.toLowerCase() === clean.toLowerCase())) {
    missing.push({ kind, name: clean });
  }
}

// --- Name & catalog resolution ----------------------------------------------------------------

function resolveInTable(input, table) {
  if (typeof input !== 'string' || !input.trim()) return null;
  const raw = input.trim();
  if (Object.hasOwn(table, raw)) return table[raw];
  const lower = raw.toLowerCase();
  if (Object.hasOwn(table, lower)) return table[lower];
  const id = slug(raw);
  if (Object.hasOwn(table, id)) return table[id];
  const plain = plainly(raw);
  for (const entry of Object.values(table)) {
    if (entry.name && entry.name.toLowerCase() === lower) return entry;
  }
  for (const entry of Object.values(table)) {
    if (entry.name && plainly(entry.name) === plain) return entry;
  }
  return null;
}

const SUBCLASS_PREFIX = /^(?:path of the |college of |circle of the |circle of |oath of the |oath of |warrior of the |warrior of |school of |way of the |way of )/i;
const SUBCLASS_SUFFIX = /(?: domain| patron| sorcery| witch)$/i;

function resolveSubclass(input, classId, catalog) {
  if (typeof input !== 'string' || !input.trim()) return { found: null, wrongClass: null };
  const raw = input.trim();
  const ofClass = Object.fromEntries(Object.entries(catalog.subclasses).filter(([, s]) => s.class === classId));
  const exact = resolveInTable(raw, ofClass);
  if (exact) return { found: exact, wrongClass: null };

  const target = plainly(raw);
  const shortMatches = Object.values(ofClass).filter((s) => {
    const stripped = plainly(s.name.replace(SUBCLASS_PREFIX, '').replace(SUBCLASS_SUFFIX, ''));
    return stripped === target;
  });
  if (shortMatches.length === 1) return { found: shortMatches[0], wrongClass: null };

  const any = resolveInTable(raw, catalog.subclasses);
  if (any && any.class !== classId) return { found: null, wrongClass: any };
  return { found: null, wrongClass: null };
}

function resolveFeat(input, catalog) {
  if (typeof input !== 'string' || !input.trim()) return null;
  const raw = input.trim();
  if (/^asi$/i.test(raw)) return { feat: catalog.feats['ability-score-improvement'], hint: null };
  const direct = resolveInTable(raw, catalog.feats);
  if (direct) return { feat: direct, hint: null };
  const paren = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(raw);
  if (paren) {
    const feat = resolveInTable(paren[1].trim(), catalog.feats);
    if (feat) return { feat, hint: slug(paren[2].trim()) };
  }
  return null;
}

function resolveMundaneId(input, catalog) {
  const raw = input.trim();
  for (const table of ['weapons', 'armor', 'gear', 'tools']) {
    const found = resolveInTable(raw, catalog[table]);
    if (found) return found.id;
  }
  const armorId = `${slug(raw)}-armor`;
  if (Object.hasOwn(catalog.armor, armorId)) return armorId;
  return null;
}

/** The item that a sheet names, also when it names several: "Arrows", "Potions of Healing". */
function resolveItem(written, catalog) {
  const found = resolveOneItem(written, catalog);
  if (!found.missing) return found;
  const single = String(written).replace(/^([^(]*?[^s\s(])s\b/i, '$1');
  return single === written ? found : resolveOneItem(single, catalog);
}

function resolveOneItem(written, catalog) {
  if (typeof written !== 'string' || !written.trim()) return { missing: true };
  const raw = written.trim();

  // 1. Direct "carry" notation ("flame-tongue:greatsword", "ring-of-resistance:fire", "longsword").
  if (raw.includes(':')) {
    const direct = itemOf(raw, catalog);
    if (!direct.problem) return direct;
    const parts = raw.split(':').map((p) => p.trim());
    const magic = resolveInTable(parts[0], catalog.magic_items);
    if (magic) {
      const rebuilt = [magic.id];
      for (const part of parts.slice(1)) {
        const spell = magic.id === 'spell-scroll' ? resolveInTable(part, catalog.spells) : null;
        if (spell) rebuilt.push(spell.id);
        else {
          const mundane = resolveMundaneId(part, catalog);
          rebuilt.push(mundane ?? slug(part));
        }
      }
      const checked = itemOf(rebuilt.join(':'), catalog);
      if (!checked.problem) return checked;
      if (magic.id === 'spell-scroll' && !resolveInTable(parts[1] ?? '', catalog.spells)) {
        return { missing: true };
      }
      return { item: magic.id, problem: checked.problem };
    }
    return { missing: true };
  }

  // 2. Direct catalog id or exact/plainly name in magic_items or mundane tables.
  const exactMagic = resolveInTable(raw, catalog.magic_items);
  if (exactMagic) {
    const checked = itemOf(exactMagic.id, catalog);
    return checked.problem ? { item: exactMagic.id, problem: checked.problem } : checked;
  }
  const mundaneId = resolveMundaneId(raw, catalog);
  if (mundaneId) return { item: mundaneId };

  // 3. Spell Scroll: "Scroll of Fireball" or "Spell Scroll (Fireball)".
  const scrollMatch = /^(?:spell\s+)?scroll\s*(?:of\s+|\(\s*)(.+?)\s*\)?$/i.exec(raw);
  if (scrollMatch) {
    const spell = resolveInTable(scrollMatch[1], catalog.spells);
    if (!spell) return { missing: true };
    const checked = itemOf(`spell-scroll:${spell.id}`, catalog);
    return checked.problem ? { item: 'spell-scroll', problem: checked.problem } : checked;
  }

  // 4. "+1 Longsword", "Longsword, +1", "Longsword +1", "+1 Shield", "+2 Plate Armor".
  const plusMatch = /^\+(\d)\s+(.+)$/.exec(raw) ?? /^(.+?)(?:,\s*|\s+)\+(\d)$/.exec(raw);
  if (plusMatch) {
    const [bonus, baseRaw] = /^\+/.test(raw) ? [plusMatch[1], plusMatch[2]] : [plusMatch[2], plusMatch[1]];
    const baseId = resolveMundaneId(baseRaw, catalog);
    if (baseId) {
      let magicId = null;
      if (baseId === 'shield') magicId = `shield-${bonus}`;
      else if (Object.hasOwn(catalog.armor, baseId)) magicId = `armor-${bonus}`;
      else if (Object.hasOwn(catalog.weapons, baseId)) magicId = `weapon-${bonus}`;
      else if (catalog.gear[baseId]?.ammunition) magicId = `ammunition-${bonus}`;
      if (magicId && Object.hasOwn(catalog.magic_items, magicId)) {
        const key = magicId.startsWith('shield-') ? magicId : `${magicId}:${baseId}`;
        const checked = itemOf(key, catalog);
        return checked.problem ? { item: magicId, problem: checked.problem } : checked;
      }
    }
  }

  // 5. "Flame Tongue (Greatsword)", "Ring of Resistance (Fire)", "Armor of Resistance (Plate Armor, Fire)".
  const parenMatch = /^(.+?)\s*\(([^)]+)\)\s*(?:\(([^)]+)\)\s*)?$/.exec(raw);
  if (parenMatch) {
    const magic = resolveInTable(parenMatch[1].trim(), catalog.magic_items);
    if (magic) {
      const qualifiers = [parenMatch[2], parenMatch[3]]
        .filter(Boolean)
        .flatMap((q) => q.split(/[,/]/).map((s) => s.trim()).filter(Boolean));
      const parts = [magic.id];
      for (const q of qualifiers) {
        const spell = magic.id === 'spell-scroll' ? resolveInTable(q, catalog.spells) : null;
        if (spell) parts.push(spell.id);
        else {
          const mundane = resolveMundaneId(q, catalog);
          parts.push(mundane ?? slug(q));
        }
      }
      const checked = itemOf(parts.join(':'), catalog);
      if (!checked.problem) return checked;
      return { item: magic.id, problem: checked.problem };
    }
  }

  return { missing: true };
}

function resolveUse(input, uses) {
  const raw = input.trim();
  const lower = raw.toLowerCase();
  const s = slug(raw);
  const p = plainly(raw);
  return (
    uses.find((u) => u.key === raw || u.key === lower)
    ?? uses.find((u) => u.name.toLowerCase() === lower)
    ?? uses.find((u) => plainly(u.name) === p)
    ?? uses.find((u) => u.key.split(':').at(-1) === s)
    ?? uses.find((u) => plainly(u.name.replace(/\s*\([^)]*\)\s*$/, '')) === p)
    // "Hunter's Mark", for "Favored Enemy (free Hunter's Mark)".
    ?? uses.find((u) => plainly(/\(free ([^)]*)\)$/.exec(u.name)?.[1] ?? '') === p)
    ?? null
  );
}

function knownResourceNames(catalog) {
  const names = new Set();
  const scan = (g) => {
    if (!g) return;
    for (const r of g.resources ?? []) {
      names.add(r.id);
      names.add(plainly(r.name));
      names.add(plainly(r.name.replace(/\s*\([^)]*\)\s*$/, '')));
    }
    for (const a of g.at_class_level ?? []) scan(a.grants);
    for (const a of g.at_level ?? []) scan(a.grants);
  };
  for (const t of ['classes', 'subclasses', 'species', 'backgrounds', 'feats', 'features']) {
    for (const e of Object.values(catalog[t])) {
      scan(e.grants);
      if (e.features) for (const f of Object.values(e.features)) scan(f);
    }
  }
  return names;
}

// --- Bipartite matching for sheet choices -> open engine choice slots --------------------------

/**
 * Matches wanted ids to open choice slots (maximum cardinality matching via DFS augmenting paths),
 * respecting each choice's available options and required count.
 */
function matchChoices(wantedIds, choices, res) {
  const slots = [];
  const optionSets = new Map();
  for (const c of choices) {
    const picked = res.selected(c);
    const need = Math.max(0, res.required(c) - picked.length);
    if (!need) continue;
    const avail = new Set(
      res.options(c)
        .filter((o) => !o.unavailable && !picked.includes(o.id))
        .map((o) => o.id),
    );
    optionSets.set(c.key, avail);
    for (let i = 0; i < need; i++) slots.push({ key: c.key, idx: i });
  }
  if (!slots.length || !wantedIds.length) return new Map();

  // Order most-constrained wanted items first so restricted options (e.g. level-2 spells, class skills) lock in cleanly.
  const uniqueWanted = [...new Set(wantedIds)];
  const edges = new Map();
  for (const id of uniqueWanted) {
    const compat = [];
    for (let s = 0; s < slots.length; s++) {
      if (optionSets.get(slots[s].key)?.has(id)) compat.push(s);
    }
    if (compat.length) edges.set(id, compat);
  }
  const ordered = [...edges.keys()].sort((a, b) => edges.get(a).length - edges.get(b).length);
  const slotOwner = Array(slots.length).fill(null);

  const dfs = (id, visited) => {
    for (const s of edges.get(id)) {
      if (visited.has(s)) continue;
      visited.add(s);
      if (slotOwner[s] === null || dfs(slotOwner[s], visited)) {
        slotOwner[s] = id;
        return true;
      }
    }
    return false;
  };

  for (const id of ordered) dfs(id, new Set());

  const byChoice = new Map();
  for (let s = 0; s < slots.length; s++) {
    const id = slotOwner[s];
    if (!id) continue;
    const key = slots[s].key;
    const list = byChoice.get(key) ?? [];
    if (!list.includes(id)) list.push(id);
    byChoice.set(key, list);
  }
  return byChoice;
}

function applyMatched(build, catalog, byChoice) {
  let next = build;
  let changed = false;
  for (const [key, additions] of byChoice) {
    if (!additions.length) continue;
    const res = engine.resolve(next, catalog);
    const choice = res.choice(key);
    if (!choice || choice.fixed !== null) continue;
    const current = res.selected(choice);
    const avail = new Set(res.options(choice).filter((o) => !o.unavailable).map((o) => o.id));
    const fresh = additions.filter((id) => !current.includes(id) && avail.has(id));
    if (!fresh.length) continue;
    const merged = [...current, ...fresh].slice(0, res.countOf(choice));
    next = builder.setChoice(next, catalog, key, merged).build;
    changed = true;
  }
  return { build: next, changed };
}

// --- Ability score solver ---------------------------------------------------------------------

function backgroundBonusCandidates(allowed) {
  const out = [];
  for (let i = 0; i < allowed.length; i++) {
    for (let j = 0; j < allowed.length; j++) {
      if (i !== j) out.push({ [allowed[i]]: 2, [allowed[j]]: 1 });
    }
  }
  if (allowed.length >= 3) {
    out.push({ [allowed[0]]: 1, [allowed[1]]: 1, [allowed[2]]: 1 });
  }
  return out;
}

function classifyBaseScores(base, creation) {
  const vals = ABILITIES.map((a) => base[a]);
  if (vals.some((v) => !isInt(v) || v < 1)) return null;
  const stdSorted = [...creation.standard_array].sort((a, b) => b - a).join(',');
  const valSorted = [...vals].sort((a, b) => b - a).join(',');
  if (valSorted === stdSorted) return { method: 'standard_array', rank: 4 };
  const pb = creation.point_buy;
  if (vals.every((v) => v >= pb.min_score && v <= pb.max_score)) {
    const status = engine.pointBuyStatus(base, pb);
    if (status.remaining >= 0) return { method: 'point_buy', rank: status.remaining === 0 ? 3 : 2 };
  }
  if (vals.every((v) => v >= 3 && v <= 18)) return { method: 'roll', rank: 1 };
  return { method: 'roll', rank: 0 };
}

/**
 * Sets temporary valid scores close to `target` so multiclass prerequisites and feat prerequisites
 * (like Grappler) pass while level-ups and non-score choices are built.
 */
function applyTemporaryScores(build, catalog, target) {
  const bg = catalog.backgrounds[build.background_id];
  const cap = catalog.creation.max_score_at_creation;
  for (const bonus of backgroundBonusCandidates(bg.ability_scores)) {
    const base = {};
    let ok = true;
    for (const a of ABILITIES) {
      const capped = Math.min(cap, target[a]);
      base[a] = capped - (bonus[a] ?? 0);
      if (base[a] < 1) ok = false;
    }
    if (!ok) continue;
    let next = builder.setAbilityMethod(build, catalog, 'roll', ABILITIES.map((a) => base[a])).build;
    next = builder.setBaseScores(next, catalog, base).build;
    next = builder.setBackgroundBonus(next, catalog, bonus).build;
    return next;
  }
  // Fallback when target scores are too low to fit a background bonus: still construct valid level-1 scores.
  const bonus = { [bg.ability_scores[0]]: 2, [bg.ability_scores[1]]: 1 };
  const base = Object.fromEntries(ABILITIES.map((a) => [a, Math.max(1, Math.min(cap - (bonus[a] ?? 0), target[a]))]));
  let next = builder.setAbilityMethod(build, catalog, 'roll', ABILITIES.map((a) => base[a])).build;
  next = builder.setBaseScores(next, catalog, base).build;
  next = builder.setBackgroundBonus(next, catalog, bonus).build;
  return next;
}

/**
 * Finds a legal (ability_method, base_scores, background_bonus, ability_increase choices) so that
 * `engine.computeSheet(build, catalog).scores` equals `target` on all 6 abilities.
 */
function solveAbilityScores(build, catalog, target) {
  const res = engine.resolve(build, catalog);
  const bg = catalog.backgrounds[build.background_id];
  const creation = catalog.creation;
  const cap = creation.max_score_at_creation;

  // Fixed ability bonuses from class features (e.g. Barbarian L20 Primal Champion +4 STR/+4 CON max 25, Monk L20 Body and Mind).
  const fixedBonuses = [];
  for (const src of res.sources) {
    for (const b of src.grants.ability_bonuses) {
      fixedBonuses.push({ level: src.level, ability: b.ability, value: b.value, max: b.max });
    }
  }

  // All ability_increase choices (ASI, Grappler, Epic Boons), sorted by level.
  const incChoices = res.choices
    .filter((c) => c.fixed === null && c.definition.kind === 'ability_increase')
    .map((c) => ({
      key: c.key,
      level: c.level,
      count: res.countOf(c),
      maxScore: c.definition.max_score,
      allowed: res.options(c).map((o) => o.id),
    }))
    .sort((a, b) => a.level - b.level);

  // Determine pre-capstone targets (usually just target, or adjusted for Barbarian/Monk L20 capstones).
  const preCapstoneOptions = [Object.fromEntries(ABILITIES.map((a) => [a, [target[a]]]))];
  if (fixedBonuses.length) {
    // Compute possible pre-fixed values for each ability that gets a fixed bonus.
    const byAbility = Object.fromEntries(ABILITIES.map((a) => [a, new Set([target[a]])]));
    for (const fb of fixedBonuses) {
      const nextSet = new Set();
      for (const after of byAbility[fb.ability]) {
        // raise(x, val, max) = Math.max(x, Math.min(max, x + val)) === after
        if (after > fb.max) {
          // Only possible if x was already === after (e.g. Epic Boon raised above fb.max).
          nextSet.add(after);
        } else if (after === fb.max) {
          for (let x = Math.max(1, fb.max - fb.value); x <= fb.max; x++) nextSet.add(x);
        } else if (after - fb.value >= 1) {
          nextSet.add(after - fb.value);
        }
      }
      byAbility[fb.ability] = nextSet;
    }
    preCapstoneOptions.length = 0;
    const combos = [{}];
    for (const a of ABILITIES) {
      const vals = [...byAbility[a]].sort((x, y) => x - y);
      if (!vals.length) return null;
      const expanded = [];
      for (const partial of combos) {
        for (const v of vals) expanded.push({ ...partial, [a]: v });
      }
      combos.length = 0;
      combos.push(...expanded.slice(0, 64));
    }
    for (const c of combos) preCapstoneOptions.push(c);
  } else {
    preCapstoneOptions[0] = { ...target };
  }

  const verifyBuild = (base, bonus, picksByKey, method) => {
    try {
      let cand = engine.updateBuild(build, {
        ability_method: method,
        rolled_pool: method === 'roll' ? ABILITIES.map((a) => base[a]) : [],
        base_scores: { ...base },
        background_bonus: { ...bonus },
        choices: { ...build.choices, ...picksByKey },
      });
      const ev = engine.evaluate(cand, catalog);
      const scoreOrMultiErr = ev.report.issues.filter(
        (i) => i.severity === 'error' && (i.step === 'abilities' || i.step === 'class' || i.detail.code === 'scores.cap'),
      );
      if (scoreOrMultiErr.length) return null;
      const final = ev.sheet.scores;
      if (!ABILITIES.every((a) => final[a] === target[a])) return null;
      return cand;
    } catch {
      return null;
    }
  };

  // Expand each ability_increase choice into unit +1 slots.
  const unitSlots = [];
  for (const ch of incChoices) {
    for (let i = 0; i < ch.count; i++) unitSlots.push(ch);
  }

  const bgCandidates = backgroundBonusCandidates(bg.ability_scores);
  let best = null; // { rank, build }

  const tryCandidate = (preTarget, bonus, picksByKey) => {
    const added = Object.fromEntries(ABILITIES.map((a) => [a, 0]));
    for (const picks of Object.values(picksByKey)) {
      for (const a of picks) added[a] += 1;
    }
    const base = {};
    for (const a of ABILITIES) {
      const atL1 = preTarget[a] - added[a];
      if (atL1 > cap) return;
      base[a] = atL1 - (bonus[a] ?? 0);
      if (base[a] < 1) return;
    }
    const cls = classifyBaseScores(base, creation);
    if (!cls) return;
    if (best && cls.rank <= best.rank) return;
    const verified = verifyBuild(base, bonus, picksByKey, cls.method);
    if (verified) best = { rank: cls.rank, build: verified };
  };

  // Allocate unitSlots backwards from preTarget to bring scores down legally (and ideally into Standard Array / Point Buy).
  const solveSlots = (preTarget, bonus, goalScores = null) => {
    const picksByKey = Object.fromEntries(incChoices.map((c) => [c.key, []]));
    const cur = { ...preTarget };

    // Sort unit slots highest maxScore first so Epic Boons handle >20 scores first.
    const sorted = [...unitSlots].sort((a, b) => b.maxScore - a.maxScore || b.level - a.level);
    for (const slot of sorted) {
      const valid = slot.allowed.filter((a) => cur[a] <= slot.maxScore && cur[a] - 1 - (bonus[a] ?? 0) >= 1);
      if (!valid.length) return null;
      // Mandatory: any ability currently > cap MUST be reduced by a slot whose maxScore allows it.
      const overCap = valid.filter((a) => cur[a] > cap);
      let chosen = null;
      if (overCap.length) {
        chosen = overCap.sort((a, b) => cur[b] - cur[a])[0];
      } else if (goalScores) {
        // Aim to reduce abilities that are still above their goal level-1 score.
        const aboveGoal = valid.filter((a) => cur[a] - (bonus[a] ?? 0) > goalScores[a]);
        if (aboveGoal.length) {
          chosen = aboveGoal.sort((a, b) => (cur[b] - (bonus[b] ?? 0) - goalScores[b]) - (cur[a] - (bonus[a] ?? 0) - goalScores[a]))[0];
        }
      }
      if (!chosen) {
        // Reduce the highest remaining base score (keeps base scores inside 8..15 / 3..18 when possible).
        chosen = valid.sort((a, b) => (cur[b] - (bonus[b] ?? 0)) - (cur[a] - (bonus[a] ?? 0)))[0];
      }
      cur[chosen] -= 1;
      picksByKey[slot.key].push(chosen);
    }
    return picksByKey;
  };

  for (const preTarget of preCapstoneOptions) {
    for (const bonus of bgCandidates) {
      if (!unitSlots.length) {
        tryCandidate(preTarget, bonus, {});
        continue;
      }
      // 1. Greedy highest-base-first allocation.
      const greedy = solveSlots(preTarget, bonus);
      if (greedy) tryCandidate(preTarget, bonus, greedy);
      if (best?.rank === 4) return best.build;

      // 2. Try aiming at Standard Array (assigning [15,14,13,12,10,8] in order of preTarget - bonus).
      const orderByScore = [...ABILITIES].sort((a, b) => (preTarget[b] - (bonus[b] ?? 0)) - (preTarget[a] - (bonus[a] ?? 0)));
      const stdDesc = [...creation.standard_array].sort((a, b) => b - a);
      const stdGoal = Object.fromEntries(orderByScore.map((a, i) => [a, stdDesc[i]]));
      const aimed = solveSlots(preTarget, bonus, stdGoal);
      if (aimed) tryCandidate(preTarget, bonus, aimed);
      if (best?.rank === 4) return best.build;

      // 3. Try aiming at Point Buy cap (15 max per ability).
      const pbGoal = Object.fromEntries(ABILITIES.map((a) => [a, creation.point_buy.max_score]));
      const pbAimed = solveSlots(preTarget, bonus, pbGoal);
      if (pbAimed) tryCandidate(preTarget, bonus, pbAimed);
      if (best?.rank === 4) return best.build;

      // 4. If still no solution (e.g. a multiclass prerequisite at an intermediate level needs a specific ability raised earlier),
      // try aiming at keeping multiclass abilities >= 13 at creation.
      const multiGoal = Object.fromEntries(ABILITIES.map((a) => [a, 13]));
      const multiAimed = solveSlots(preTarget, bonus, multiGoal);
      if (multiAimed) tryCandidate(preTarget, bonus, multiAimed);
    }
  }

  return best?.build ?? null;
}

// --- Rolled Hit Points solver -----------------------------------------------------------------

function applyExpectedMaxHp(build, state, catalog, expectMaxHp, problems) {
  const ps = engine.computePlaySheet(build, state, catalog);
  const currentMax = ps.play.hp.max;
  if (expectMaxHp === currentMax) return build;

  const conMod = ps.modifiers.con;
  const rollable = [];
  let currentRollableSum = 0;
  let minSum = 0;
  let maxSum = 0;

  for (let i = 0; i < build.levels.length; i++) {
    const lvl = build.levels[i];
    const cls = catalog.classes[lvl.class_id];
    if (!cls || cls.fixed_hit_points) continue;
    const fixedRoll = Math.floor(cls.hit_die / 2) + 1;
    const curContrib = Math.max(1, (lvl.hp ?? fixedRoll) + conMod);
    const minContrib = Math.max(1, 1 + conMod);
    const maxContrib = Math.max(1, cls.hit_die + conMod);
    rollable.push({ level: i + 2, die: cls.hit_die, minContrib, maxContrib });
    currentRollableSum += curContrib;
    minSum += minContrib;
    maxSum += maxContrib;
  }

  const fixedPart = currentMax - currentRollableSum;
  const minPossible = fixedPart + minSum;
  const maxPossible = fixedPart + maxSum;

  if (expectMaxHp < minPossible || expectMaxHp > maxPossible) {
    const range = minPossible === maxPossible ? `must be ${minPossible}` : `must be between ${minPossible} and ${maxPossible}`;
    problems.push(`Impossible maxHp ${expectMaxHp}: for this character, maximum Hit Points ${range}.`);
    return build;
  }

  let remaining = expectMaxHp - minPossible;
  const contribs = rollable.map((r) => r.minContrib);
  // Distribute remaining HP evenly across rollable levels.
  while (remaining > 0) {
    let progressed = false;
    for (let i = 0; i < rollable.length && remaining > 0; i++) {
      if (contribs[i] < rollable[i].maxContrib) {
        contribs[i] += 1;
        remaining -= 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  let next = build;
  for (let i = 0; i < rollable.length; i++) {
    // Convert contribution back to a die roll in [1, die] such that Math.max(1, roll + conMod) === contribs[i].
    const roll = Math.max(1, Math.min(rollable[i].die, contribs[i] - conMod));
    next = builder.setLevelHp(next, catalog, rollable[i].level, roll).build;
  }
  return next;
}

// --- Filling open choices left out by the sheet -----------------------------------------------

function labelForOption(choice, id, res) {
  const opt = res.options(choice).find((o) => o.id === id);
  return opt?.name ?? id;
}

function choiceCategory(choice) {
  const { kind, id } = choice.definition;
  if (kind === 'subclass') return 'subclass';
  if (kind === 'feat') return FIGHTING_STYLE_IDS.has(id) ? 'chose' : 'feats';
  if (kind === 'skill' || kind === 'skill_or_tool') return 'skills';
  if (kind === 'expertise') return 'expertise';
  if (kind === 'weapon_mastery') return 'masteries';
  if (kind === 'spell') {
    if (CANTRIP_CHOICE_IDS.has(id)) return 'cantrips';
    if (SPELLBOOK_CHOICE_IDS.has(id)) return 'spellbook';
    return 'prepared';
  }
  if (kind === 'feature' || kind === 'option') return id === 'equipment' ? 'equipment' : 'chose';
  return kind;
}

/**
 * Picks a single best default option for `open` choice, mirroring heroes.js priorities (coverage
 * marks for spells, ASI / Epic Boon for feats, highest score for spellcasting ability).
 */
function pickDefault(open, build, catalog, coverage, needHighScore) {
  const res = engine.resolve(build, catalog);
  const picked = res.selected(open);
  const free = res.options(open).filter((o) => !o.unavailable && !picked.includes(o.id)).map((o) => o.id);
  if (!free.length) return null;
  const { kind, id } = open.definition;

  if (kind === 'option' && id === 'equipment') {
    return free.includes('a') ? 'a' : free[0];
  }
  if (kind === 'option' && id === 'size') {
    return free.includes('medium') ? 'medium' : free[0];
  }
  if (kind === 'ability') {
    const cls = catalog.classes[build.class_id];
    const primary = cls?.primary_abilities?.find((a) => free.includes(a));
    if (primary) return primary;
    const { scores } = engine.computeSheet(build, catalog);
    return free.toSorted((a, b) => scores[b] - scores[a])[0];
  }
  if (kind === 'feat') {
    if (needHighScore) {
      const boon = free.find((f) => f.startsWith('boon-of-'));
      if (boon) return boon;
    }
    for (const preferred of ['ability-score-improvement', 'alert', 'savage-attacker', 'skilled', 'defense', 'archery']) {
      if (free.includes(preferred)) return preferred;
    }
    return free[0];
  }
  if (kind === 'spell') {
    const marks = coverage?.spells ?? {};
    const rank = (sid) => {
      const m = marks[sid]?.mark;
      return m === 'works' ? 0 : m === 'simplified' ? 1 : m === 'no combat use' ? 2 : 3;
    };
    return free.toSorted((a, b) => rank(a) - rank(b))[0];
  }
  const optMarks = coverage?.options ?? {};
  const rank = (oid) => {
    const m = optMarks[oid]?.mark;
    return m === 'works' ? 0 : m === 'simplified' ? 1 : m === 'no combat use' ? 2 : 3;
  };
  return free.toSorted((a, b) => rank(a) - rank(b))[0];
}

// --- Formatting helpers for sheetNow & tellChanges --------------------------------------------

function titleCaseSlug(text) {
  return text
    .split('-')
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

function prettyItemLabel(written) {
  if (!written) return '';
  if (!written.includes(':') && /[A-Z]/.test(written)) return written;
  const [head, ...rest] = written.split(':');
  const plus = /^(weapon|armor|shield|ammunition)-(\d)$/.exec(head);
  if (plus) {
    const base = rest[0] ? titleCaseSlug(rest[0]) : titleCaseSlug(plus[1]);
    return `+${plus[2]} ${base}`;
  }
  const headLabel = /[A-Z]/.test(head) ? head : titleCaseSlug(head);
  if (!rest.length) return headLabel;
  return `${headLabel} (${rest.map((p) => (/[A-Z]/.test(p) ? p : titleCaseSlug(p))).join(', ')})`;
}

function itemKeyForSheet(inst, catalog) {
  const magic = catalog.magic_items[inst.item];
  if (!magic) {
    const def = catalog.weapons[inst.item] ?? catalog.armor[inst.item] ?? catalog.gear[inst.item] ?? catalog.tools[inst.item];
    return def?.name ?? inst.item;
  }
  const singleBase = magic.base?.ids?.length === 1;
  const needsBase = Boolean(inst.base && !singleBase);
  if (needsBase || inst.variant) {
    return [inst.item, needsBase ? inst.base : null, inst.variant].filter(Boolean).join(':');
  }
  return magic.name;
}

/** The ids of all that a build has: what was chosen, and what its class, species and the like give. */
function placedIn(build, catalog, counts = () => true) {
  const res = engine.resolve(build, catalog);
  return new Set([
    ...res.choices.filter(counts).flatMap((c) => res.selected(c)),
    ...res.sources.flatMap(({ grants }) => [...grants.skills, ...grants.cantrips, ...grants.spells]),
    ...res.featSources().map(({ feat }) => feat.id),
  ]);
}

// --- Public API -------------------------------------------------------------------------------

/**
 * Makes a simulator character of a sheet.
 * @param {object} sheet the format above
 * @param {{ catalog: object, coverage: object }} content from loadContent
 * @returns {{
 *   id: string, name: string,
 *   build: object|null, state: object|null,
 *   filled: string[], missing: { kind: string, name: string, why?: string }[],
 *   differs: { what: string, sheet: number, simulator: number }[], problems: string[],
 * }} `build` is an engine build that createFight takes as a character, with "packs" as saveCharacter
 *   has them. `state` is its play state, for the `carried` of createFight.
 *   `filled` says which choices the sheet left open and what was chosen for them.
 *   `missing` is what the character doesn't get: what the simulator doesn't have, such as a homebrew item or a spell that isn't in the
 *   SRD (`kind` is "spell", "item", "feat", "species"...). Those are left out, and are no problem,
 *   unless there is no character without them: the class, the species or the background. `why` is there
 *   for what the simulator does have, but this character has no room for or can't take
 *   `differs` is where the numbers don't agree with `expect`.
 *   `problems` say in plain words why there is no character, all of them at once. Then `build` and
 *   `state` are null. A key that isn't in the format is a problem too, so that no typing error is lost
 */
export function readSheet(sheet, content) {
  const { catalog, coverage = { spells: {}, options: {} } } = content;
  const problems = [];
  const missing = [];
  const filled = [];
  const differs = [];

  if (!isPlainObject(sheet)) {
    return { id: '', name: '', build: null, state: null, filled, missing, differs, problems: ['The character sheet must be an object.'] };
  }

  checkUnknownKeys(sheet, TOP_KEYS, 'the character sheet', problems);

  // 1. Name
  const name = typeof sheet.name === 'string' ? sheet.name.trim() : '';
  const id = name ? slug(name) : '';
  if (!name) problems.push('The character sheet needs a "name".');
  else if (!id) problems.push('The character "name" must have at least one letter or number.');

  if (sheet.familiar !== undefined) {
    if (!isPlainObject(sheet.familiar)) problems.push('"familiar" must be an object, such as { "form": "cat", "called": "Pip" }.');
    else {
      checkUnknownKeys(sheet.familiar, FAMILIAR_KEYS, '"familiar"', problems);
      for (const [key, value] of Object.entries(sheet.familiar)) if (typeof value !== 'string' || !value.trim()) problems.push(`"${key}" of the familiar must be some text.`);
    }
  }

  // 2. Species & Background
  let speciesDef = null;
  if (typeof sheet.species !== 'string' || !sheet.species.trim()) {
    problems.push('The character sheet needs a "species".');
  } else {
    speciesDef = resolveInTable(/^dhampir$/i.test(sheet.species.trim()) ? 'half-lamp' : sheet.species, catalog.species);
    if (!speciesDef) {
      addMissing(missing, 'species', sheet.species);
      problems.push(`Unknown species "${sheet.species}".`);
    }
  }

  let backgroundDef = null;
  if (typeof sheet.background !== 'string' || !sheet.background.trim()) {
    problems.push('The character sheet needs a "background".');
  } else {
    backgroundDef = resolveInTable(sheet.background, catalog.backgrounds);
    if (!backgroundDef) {
      addMissing(missing, 'background', sheet.background);
      problems.push(`Unknown background "${sheet.background}".`);
    }
  }

  // 3. Class / Levels / Subclass(es)
  const hasSingle = sheet.class !== undefined || sheet.level !== undefined || sheet.subclass !== undefined;
  const hasMulti = sheet.classes !== undefined;
  const classPlan = []; // { classId, classDef, level, subclassId, subclassRaw }
  let classesValid = true;

  if (hasSingle && hasMulti) {
    problems.push('Use either "class" and "level" or "classes", not both.');
    classesValid = false;
  } else if (!hasSingle && !hasMulti) {
    problems.push('The character sheet needs "class" and "level" (or "classes").');
    classesValid = false;
  } else if (hasSingle) {
    let classDef = null;
    if (typeof sheet.class !== 'string' || !sheet.class.trim()) {
      problems.push('The character sheet needs a "class".');
      classesValid = false;
    } else {
      classDef = resolveInTable(sheet.class, catalog.classes);
      if (!classDef) {
        addMissing(missing, 'class', sheet.class);
        problems.push(`Unknown class "${sheet.class}".`);
        classesValid = false;
      }
    }
    if (!isInt(sheet.level) || sheet.level < 1 || sheet.level > catalog.creation.max_level) {
      problems.push(`Level must be a whole number from 1 to ${catalog.creation.max_level}, not ${JSON.stringify(sheet.level)}.`);
      classesValid = false;
    }
    if (sheet.subclass !== undefined && (typeof sheet.subclass !== 'string' || !sheet.subclass.trim())) {
      problems.push('If given, "subclass" must be a non-empty string.');
      classesValid = false;
    }
    if (classesValid) {
      classPlan.push({ classId: classDef.id, classDef, level: sheet.level, subclassRaw: sheet.subclass ?? null });
    }
  } else {
    if (!Array.isArray(sheet.classes) || !sheet.classes.length) {
      problems.push('"classes" must be a non-empty list of class entries.');
      classesValid = false;
    } else {
      let totalLevel = 0;
      for (let i = 0; i < sheet.classes.length; i++) {
        const entry = sheet.classes[i];
        if (!isPlainObject(entry)) {
          problems.push(`Entry ${i + 1} in "classes" must be an object.`);
          classesValid = false;
          continue;
        }
        checkUnknownKeys(entry, CLASS_ENTRY_KEYS, `classes[${i}]`, problems);
        let classDef = null;
        if (typeof entry.class !== 'string' || !entry.class.trim()) {
          problems.push(`Entry ${i + 1} in "classes" needs a "class".`);
          classesValid = false;
        } else {
          classDef = resolveInTable(entry.class, catalog.classes);
          if (!classDef) {
            addMissing(missing, 'class', entry.class);
            problems.push(`Unknown class "${entry.class}" in "classes".`);
            classesValid = false;
          }
        }
        if (!isInt(entry.level) || entry.level < 1 || entry.level > catalog.creation.max_level) {
          problems.push(`Level in classes[${i}] must be a whole number from 1 to ${catalog.creation.max_level}, not ${JSON.stringify(entry.level)}.`);
          classesValid = false;
        } else {
          totalLevel += entry.level;
        }
        if (entry.subclass !== undefined && (typeof entry.subclass !== 'string' || !entry.subclass.trim())) {
          problems.push(`If given, "subclass" in classes[${i}] must be a non-empty string.`);
          classesValid = false;
        }
        if (classDef && isInt(entry.level) && entry.level >= 1) {
          classPlan.push({ classId: classDef.id, classDef, level: entry.level, subclassRaw: entry.subclass ?? null });
        }
      }
      if (totalLevel < 1 || totalLevel > catalog.creation.max_level) {
        problems.push(`Total character level must be between 1 and ${catalog.creation.max_level}, not ${totalLevel}.`);
        classesValid = false;
      }
    }
  }

  // Validate subclasses per class (using total level in each class).
  const classTotals = new Map();
  const wantedSubclasses = new Map(); // classId -> subclassId
  if (classesValid) {
    for (const p of classPlan) classTotals.set(p.classId, (classTotals.get(p.classId) ?? 0) + p.level);
    for (const p of classPlan) {
      if (!p.subclassRaw) continue;
      const clsLvl = classTotals.get(p.classId);
      if (clsLvl < p.classDef.subclass_level) {
        problems.push(`A ${p.classDef.name} chooses a subclass at level ${p.classDef.subclass_level}, not level ${clsLvl}.`);
        continue;
      }
      const { found, wrongClass } = resolveSubclass(p.subclassRaw, p.classId, catalog);
      if (wrongClass) {
        const owner = catalog.classes[wrongClass.class]?.name ?? wrongClass.class;
        problems.push(`"${p.subclassRaw}" is a ${owner} subclass, not a ${p.classDef.name} subclass.`);
      } else if (!found) {
        addMissing(missing, 'subclass', p.subclassRaw);
        problems.push(`Unknown ${p.classDef.name} subclass "${p.subclassRaw}".`);
      } else {
        const prev = wantedSubclasses.get(p.classId);
        if (prev && prev !== found.id) {
          problems.push(`Conflicting subclasses for ${p.classDef.name}: "${prev}" and "${found.id}".`);
        } else {
          wantedSubclasses.set(p.classId, found.id);
        }
      }
    }
  }

  // 4. Ability scores
  let targetScores = null;
  if (!isPlainObject(sheet.scores)) {
    problems.push('The character sheet needs "scores" with all six ability scores.');
  } else {
    checkUnknownKeys(sheet.scores, SCORE_KEYS, '"scores"', problems);
    const missingAbilities = [];
    const parsed = {};
    let scoresOk = true;
    for (const a of ABILITIES) {
      if (sheet.scores[a] === undefined) {
        missingAbilities.push(a.toUpperCase());
        scoresOk = false;
      } else if (!isInt(sheet.scores[a]) || sheet.scores[a] < 1 || sheet.scores[a] > 30) {
        problems.push(`Ability score "${a}" must be a whole number from 1 to 30, not ${JSON.stringify(sheet.scores[a])}.`);
        scoresOk = false;
      } else {
        parsed[a] = sheet.scores[a];
      }
    }
    if (missingAbilities.length) {
      problems.push(`Missing ability score${missingAbilities.length > 1 ? 's' : ''}: ${missingAbilities.join(', ')}.`);
    }
    if (scoresOk) targetScores = parsed;
  }

  // 5. Optional string lists
  for (const key of STRING_LIST_KEYS) {
    if (sheet[key] === undefined) continue;
    if (!Array.isArray(sheet[key]) || sheet[key].some((v) => typeof v !== 'string' || !v.trim())) {
      problems.push(`"${key}" must be a list of names.`);
    }
  }

  // 6. Items structural validation
  const rawItems = [];
  if (sheet.items !== undefined) {
    if (!Array.isArray(sheet.items)) {
      problems.push('"items" must be a list.');
    } else {
      for (let i = 0; i < sheet.items.length; i++) {
        const entry = sheet.items[i];
        if (!isPlainObject(entry)) {
          problems.push(`Entry ${i + 1} in "items" must be an object.`);
          continue;
        }
        checkUnknownKeys(entry, ITEM_KEYS, `items[${i}]`, problems);
        if (typeof entry.item !== 'string' || !entry.item.trim()) {
          problems.push(`Entry ${i + 1} in "items" needs an "item" name.`);
          continue;
        }
        if (entry.count !== undefined && (!isInt(entry.count) || entry.count < 1)) {
          problems.push(`Item "${entry.item}" count must be a positive whole number.`);
        }
        if (entry.worn !== undefined && typeof entry.worn !== 'boolean') {
          problems.push(`Item "${entry.item}" "worn" must be true or false.`);
        }
        if (entry.attuned !== undefined && typeof entry.attuned !== 'boolean') {
          problems.push(`Item "${entry.item}" "attuned" must be true or false.`);
        }
        if (entry.chargesLeft !== undefined && (!isInt(entry.chargesLeft) || entry.chargesLeft < 0)) {
          problems.push(`Item "${entry.item}" "chargesLeft" must be a non-negative whole number.`);
        }
        rawItems.push(entry);
      }
    }
  }

  // 7. Expect structural validation
  if (sheet.expect !== undefined) {
    if (!isPlainObject(sheet.expect)) {
      problems.push('"expect" must be an object.');
    } else {
      checkUnknownKeys(sheet.expect, EXPECT_KEYS, '"expect"', problems);
      for (const [k, v] of Object.entries(sheet.expect)) {
        if (!EXPECT_KEYS.has(k)) continue;
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          problems.push(`"expect.${k}" must be a number.`);
        }
      }
    }
  }

  // 8. Now structural validation
  const nowIn = isPlainObject(sheet.now) ? sheet.now : null;
  if (sheet.now !== undefined && !nowIn) {
    problems.push('"now" must be an object.');
  } else if (nowIn) {
    checkUnknownKeys(nowIn, NOW_KEYS, '"now"', problems);
    if (nowIn.hp !== undefined && (!isInt(nowIn.hp) || nowIn.hp < 0)) {
      problems.push('"now.hp" must be a non-negative whole number.');
    }
    if (nowIn.tempHp !== undefined && (!isInt(nowIn.tempHp) || nowIn.tempHp < 0)) {
      problems.push('"now.tempHp" must be a non-negative whole number.');
    }
    if (nowIn.exhaustion !== undefined && (!isInt(nowIn.exhaustion) || nowIn.exhaustion < 0 || nowIn.exhaustion > 6)) {
      problems.push('"now.exhaustion" must be a whole number from 0 to 6.');
    }
    if (nowIn.isStable !== undefined && typeof nowIn.isStable !== 'boolean') {
      problems.push('"now.isStable" must be true or false.');
    }
    if (nowIn.isDead !== undefined && typeof nowIn.isDead !== 'boolean') {
      problems.push('"now.isDead" must be true or false.');
    }
    if (nowIn.inspiration !== undefined && typeof nowIn.inspiration !== 'boolean') {
      problems.push('"now.inspiration" must be true or false.');
    }
    if (nowIn.deathSaves !== undefined) {
      if (!isPlainObject(nowIn.deathSaves)) {
        problems.push('"now.deathSaves" must be an object with "successes" and "failures".');
      } else {
        checkUnknownKeys(nowIn.deathSaves, DEATH_SAVE_KEYS, '"now.deathSaves"', problems);
        for (const k of ['successes', 'failures']) {
          const v = nowIn.deathSaves[k];
          if (v !== undefined && (!isInt(v) || v < 0 || v > 3)) {
            problems.push(`"now.deathSaves.${k}" must be a whole number from 0 to 3.`);
          }
        }
      }
    }
    if (nowIn.slots !== undefined) {
      if (!isPlainObject(nowIn.slots)) {
        problems.push('"now.slots" must be an object mapping spell levels to counts left.');
      } else {
        for (const [lvl, v] of Object.entries(nowIn.slots)) {
          if (!/^[1-9]$/.test(lvl)) problems.push(`Invalid spell slot level "${lvl}" in "now.slots".`);
          else if (!isInt(v) || v < 0) problems.push(`Spell slots left for level ${lvl} must be a non-negative whole number.`);
        }
      }
    }
    if (nowIn.pactSlots !== undefined && (!isInt(nowIn.pactSlots) || nowIn.pactSlots < 0)) {
      problems.push('"now.pactSlots" must be a non-negative whole number.');
    }
    if (nowIn.hitDice !== undefined) {
      if (!isPlainObject(nowIn.hitDice)) {
        problems.push('"now.hitDice" must be an object mapping die sizes to counts left.');
      } else {
        for (const [die, v] of Object.entries(nowIn.hitDice)) {
          if (!/^d?(4|6|8|10|12)$/i.test(die)) problems.push(`Invalid Hit Die size "${die}" in "now.hitDice".`);
          else if (!isInt(v) || v < 0) problems.push(`Hit Dice left for "${die}" must be a non-negative whole number.`);
        }
      }
    }
    if (nowIn.uses !== undefined) {
      if (!isPlainObject(nowIn.uses)) {
        problems.push('"now.uses" must be an object mapping feature names to uses left.');
      } else {
        for (const [u, v] of Object.entries(nowIn.uses)) {
          if (!isInt(v) || v < 0) problems.push(`Uses left for "${u}" must be a non-negative whole number.`);
        }
      }
    }
    if (nowIn.conditions !== undefined) {
      if (!Array.isArray(nowIn.conditions) || nowIn.conditions.some((c) => typeof c !== 'string' || !c.trim())) {
        problems.push('"now.conditions" must be a list of condition names.');
      }
    }
    if (nowIn.concentration !== undefined && nowIn.concentration !== null && (typeof nowIn.concentration !== 'string' || !nowIn.concentration.trim())) {
      problems.push('"now.concentration" must be a spell name or null.');
    }
    if (nowIn.lasting !== undefined) {
      if (!Array.isArray(nowIn.lasting)) {
        problems.push('"now.lasting" must be a list of spells.');
      } else {
        for (let i = 0; i < nowIn.lasting.length; i++) {
          const entry = nowIn.lasting[i];
          if (!isPlainObject(entry)) {
            problems.push(`Entry ${i + 1} in "now.lasting" must be an object.`);
            continue;
          }
          checkUnknownKeys(entry, LASTING_KEYS, `now.lasting[${i}]`, problems);
          if (typeof entry.spell !== 'string' || !entry.spell.trim()) {
            problems.push(`Entry ${i + 1} in "now.lasting" needs a "spell" name.`);
          }
          if (entry.level !== undefined && (!isInt(entry.level) || entry.level < 1 || entry.level > 9)) {
            problems.push(`"now.lasting[${i}].level" must be a whole number from 1 to 9.`);
          }
          if (entry.rolled !== undefined && (!isInt(entry.rolled) || entry.rolled < 1)) {
            problems.push(`"now.lasting[${i}].rolled" must be a positive whole number.`);
          }
        }
      }
    }
    if (nowIn.foretold !== undefined) {
      if (!Array.isArray(nowIn.foretold) || nowIn.foretold.some((d) => !isInt(d) || d < 1 || d > 20)) {
        problems.push('"now.foretold" must be a list of d20 rolls from 1 to 20.');
      }
    }
    if (nowIn.inkedMarks !== undefined && (!isInt(nowIn.inkedMarks) || nowIn.inkedMarks < 0 || nowIn.inkedMarks > 6)) {
      problems.push('"now.inkedMarks" must be a whole number from 0 to 6.');
    }
    if (nowIn.debt !== undefined && !isDebt(nowIn.debt)) {
      problems.push('"now.debt" must be a loan, such as { "loan": "blow" }, or a balance, such as { "balance": 12 }.');
    }
    if (nowIn.openWound !== undefined && !isWound(nowIn.openWound)) {
      problems.push('"now.openWound" must be an object, such as { "name": "Gray Wound", "dc": 12 }.');
    }
  }

  // If we cannot even start constructing a build, return all collected problems now.
  if (!speciesDef || !backgroundDef || !classesValid || !classPlan.length || !targetScores) {
    return { id, name, build: null, state: null, filled, missing, differs, problems };
  }

  // --- Phase 2: Build the character with the engine's builder --------------------------------

  let build = engine.createBuild({ version: engine.DOCUMENT_VERSION, packs: PACKS });
  build = builder.setName(build, catalog, name || 'Character').build;
  build = builder.setClass(build, catalog, classPlan[0].classId).build;
  build = builder.setSpecies(build, catalog, speciesDef.id).build;
  build = builder.setBackground(build, catalog, backgroundDef.id).build;
  build = applyTemporaryScores(build, catalog, targetScores);

  // Add remaining levels in the exact order given.
  const levelSequence = [];
  for (const p of classPlan) {
    for (let i = 0; i < p.level; i++) levelSequence.push(p.classId);
  }
  let levelUpFailed = false;
  for (let i = 1; i < levelSequence.length; i++) {
    try {
      build = builder.levelUp(build, catalog, levelSequence[i], null).build;
    } catch (error) {
      problems.push(error instanceof engine.BuildError ? error.messages.join(' ') : error.message);
      levelUpFailed = true;
      break;
    }
  }
  if (levelUpFailed) {
    return { id, name, build: null, state: null, filled, missing, differs, problems };
  }

  // Resolve sheet choice lists and record any missing catalog entries (never swap missing entries!).
  const missingCategories = new Set();
  const resolveList = (list, table, kind, catKey) => {
    const ids = [];
    for (const raw of list ?? []) {
      const found = resolveInTable(raw, table);
      if (found) ids.push(found.id);
      else {
        addMissing(missing, kind, raw);
        missingCategories.add(catKey);
      }
    }
    return ids;
  };

  const wantedSkills = resolveList(sheet.skills, SKILL_TABLE, 'skill', 'skills');
  const wantedExpertise = resolveList(sheet.expertise, SKILL_TABLE, 'skill', 'expertise');
  const wantedMasteries = resolveList(sheet.masteries, catalog.weapons, 'weapon', 'masteries');
  const wantedCantrips = resolveList(sheet.cantrips, catalog.spells, 'spell', 'cantrips');
  const wantedSpellbook = resolveList(sheet.spellbook, catalog.spells, 'spell', 'spellbook');
  const wantedPrepared = resolveList(sheet.prepared, catalog.spells, 'spell', 'prepared');

  const wantedFeats = [];
  const magicInitiateHints = [];
  for (const raw of sheet.feats ?? []) {
    const resolved = resolveFeat(raw, catalog);
    if (resolved) {
      wantedFeats.push(resolved.feat.id);
      if (resolved.hint) magicInitiateHints.push(resolved.hint);
    } else {
      addMissing(missing, 'feat', raw);
      missingCategories.add('feats');
    }
  }

  const wantedChoseRaw = [...(sheet.chose ?? [])];
  const matchedChoseRaw = new Set();

  // Apply explicit subclasses first.
  const applySubclasses = () => {
    const res = engine.resolve(build, catalog);
    let changed = false;
    for (const c of res.choices) {
      if (c.fixed !== null || c.definition.kind !== 'subclass') continue;
      if (res.selected(c).length >= res.required(c)) continue;
      const clsId = c.source.class_id;
      const subId = wantedSubclasses.get(clsId);
      if (!subId) continue;
      const avail = res.options(c).some((o) => o.id === subId && !o.unavailable);
      if (avail) {
        build = builder.setChoice(build, catalog, c.key, [subId]).build;
        changed = true;
      }
    }
    return changed;
  };

  // Resolve `chose` strings against whatever options a specific choice offers.
  const matchChoseToOpen = (choices, res) => {
    const wantedIds = [];
    const rawById = new Map();
    for (const c of choices) {
      const opts = res.options(c).filter((o) => !o.unavailable);
      for (const raw of wantedChoseRaw) {
        if (matchedChoseRaw.has(raw)) continue;
        const lower = raw.toLowerCase();
        const s = slug(raw);
        const p = plainly(raw);
        const opt = opts.find((o) => o.id === raw || o.id === lower || o.id === s || o.name.toLowerCase() === lower || plainly(o.name) === p);
        if (opt) {
          wantedIds.push(opt.id);
          if (!rawById.has(opt.id)) rawById.set(opt.id, raw);
        }
      }
    }
    const matched = matchChoices(wantedIds, choices, res);
    for (const ids of matched.values()) {
      for (const idVal of ids) {
        const raw = rawById.get(idVal);
        if (raw) matchedChoseRaw.add(raw);
      }
    }
    return matched;
  };

  // Multi-pass loop: subclasses -> feats -> Magic Initiate spell list -> chose -> skills -> expertise -> masteries -> cantrips -> spellbook -> prepared.
  for (let pass = 0; pass < 8; pass++) {
    let progressed = false;
    if (applySubclasses()) progressed = true;

    const stepApply = (filterFn, wantedIds, alreadyGranted = new Set()) => {
      const res = engine.resolve(build, catalog);
      const matching = res.choices.filter((c) => c.fixed === null && !c.replaces && filterFn(c));
      const open = matching.filter((c) => res.selected(c).length < res.required(c));
      if (!open.length) return false;
      const already = new Set([...alreadyGranted, ...matching.flatMap((c) => res.selected(c))]);
      const remaining = wantedIds.filter((x) => !already.has(x));
      if (!remaining.length) return false;
      const matched = matchChoices(remaining, open, res);
      const done = applyMatched(build, catalog, matched);
      build = done.build;
      return done.changed;
    };

    // 0. A Paladin or Ranger first chooses between a Fighting Style feat and something else. A style that
    // the sheet names is that choice, and only then is there a place to put it.
    {
      const res = engine.resolve(build, catalog);
      const names = [...(sheet.feats ?? []), ...wantedChoseRaw].map((raw) => resolveInTable(raw, catalog.feats));
      const either = names.some((feat) => feat?.category === 'fighting_style') && res.choices.find(
        (c) => c.fixed === null && c.definition.id === 'fighting_style' && c.definition.kind !== 'feat'
          && res.selected(c).length < res.required(c) && res.options(c).some((o) => o.id === 'feat' && !o.unavailable),
      );
      if (either) {
        build = builder.setChoice(build, catalog, either.key, ['feat']).build;
        progressed = true;
      }
    }

    // 1. Feats (and fighting styles that might be listed in either `feats` or `chose`).
    {
      const res = engine.resolve(build, catalog);
      const grantedFeats = new Set(res.featSources().map((s) => s.feat.id));
      const featChoices = res.choices.filter((c) => c.fixed === null && !c.replaces && res.selected(c).length < res.required(c) && c.definition.kind === 'feat');
      if (featChoices.length) {
        const extraStyles = wantedChoseRaw
          .filter((r) => !matchedChoseRaw.has(r))
          .map((r) => ({ raw: r, feat: resolveInTable(r, catalog.feats) }))
          .filter(({ feat }) => feat);
        const pool = [
          ...wantedFeats.filter((f) => !grantedFeats.has(f)),
          ...extraStyles.map(({ feat }) => feat.id),
        ];
        const matched = matchChoices(pool, featChoices, res);
        const done = applyMatched(build, catalog, matched);
        if (done.changed) {
          build = done.build;
          progressed = true;
          for (const ids of matched.values()) {
            for (const fId of ids) {
              const hit = extraStyles.find((e) => e.feat.id === fId);
              if (hit) matchedChoseRaw.add(hit.raw);
            }
          }
        }
      }
    }

    // 2. Open Magic Initiate spell_list choices (from explicit hint like "Magic Initiate (Cleric)", or inferred from sheet spells).
    {
      const res = engine.resolve(build, catalog);
      const miLists = res.choices.filter((c) => c.fixed === null && !c.replaces && c.definition.id === 'spell_list' && res.selected(c).length < res.required(c));
      for (const c of miLists) {
        const avail = res.options(c).filter((o) => !o.unavailable).map((o) => o.id);
        let listId = magicInitiateHints.find((h) => avail.includes(h)) ?? null;
        if (!listId) {
          // Infer from cantrips/prepared that belong to one of the available spell lists.
          const allWanted = [...wantedCantrips, ...wantedPrepared];
          let bestList = null;
          let bestScore = 0;
          for (const candidate of avail) {
            const hits = allWanted.filter((sid) => catalog.spells[sid]?.classes?.includes(candidate)).length;
            if (hits > bestScore) {
              bestScore = hits;
              bestList = candidate;
            }
          }
          listId = bestList;
        }
        if (listId) {
          build = builder.setChoice(build, catalog, c.key, [listId]).build;
          progressed = true;
        }
      }
    }

    // 3. `chose` against option (non-equipment), feature, tool, language, ability choices.
    {
      const res = engine.resolve(build, catalog);
      const openChose = res.choices.filter(
        (c) => c.fixed === null && !c.replaces && res.selected(c).length < res.required(c)
          && (
            (c.definition.kind === 'option' && c.definition.id !== 'equipment')
            || c.definition.kind === 'feature'
            || c.definition.kind === 'tool'
            || c.definition.kind === 'language'
            || c.definition.kind === 'ability'
          ),
      );
      if (openChose.length && wantedChoseRaw.length) {
        const matched = matchChoseToOpen(openChose, res);
        const done = applyMatched(build, catalog, matched);
        if (done.changed) {
          build = done.build;
          progressed = true;
        }
      }
    }

    // 4. Skills (excluding skills already granted by background/class/species).
    {
      const res = engine.resolve(build, catalog);
      const grantedSkills = new Set(res.sources.flatMap((s) => s.grants.skills));
      if (stepApply((c) => c.definition.kind === 'skill' || c.definition.kind === 'skill_or_tool', wantedSkills, grantedSkills)) {
        progressed = true;
      }
    }

    // 5. Expertise.
    if (stepApply((c) => c.definition.kind === 'expertise', wantedExpertise)) progressed = true;

    // 6. Weapon Mastery.
    if (stepApply((c) => c.definition.kind === 'weapon_mastery', wantedMasteries)) progressed = true;

    // 7. Cantrips (excluding cantrips already granted by fixed sources).
    {
      const res = engine.resolve(build, catalog);
      const grantedCantrips = new Set(res.sources.flatMap((s) => s.grants.cantrips));
      if (stepApply((c) => c.definition.kind === 'spell' && CANTRIP_CHOICE_IDS.has(c.definition.id), wantedCantrips, grantedCantrips)) {
        progressed = true;
      }
    }

    // 8. Spellbook & Savant choices.
    // A book can hold more than the levels give, copied from others. Those that are prepared go in first.
    const bookWanted = sheet.spellbook !== undefined
      ? wantedSpellbook.toSorted((a, b) => wantedPrepared.includes(b) - wantedPrepared.includes(a))
      : wantedPrepared;
    if (stepApply((c) => c.definition.kind === 'spell' && SPELLBOOK_CHOICE_IDS.has(c.definition.id), bookWanted)) {
      progressed = true;
    }

    // 9. Prepared / Known spells (excluding always-prepared spells already granted by fixed sources).
    {
      const res = engine.resolve(build, catalog);
      const grantedSpells = new Set(res.sources.flatMap((s) => s.grants.spells));
      // Match Magic Initiate #spell + class #prepared together via bipartite matching so non-spellbook MI spells land in MI!
      if (stepApply((c) => c.definition.kind === 'spell' && PREPARED_CHOICE_IDS.has(c.definition.id), wantedPrepared, grantedSpells)) {
        progressed = true;
      }
    }

    if (!progressed) break;
  }

  // Record any unmatched `chose` entries that are not recognized anywhere in the catalog as `missing`.
  for (const raw of wantedChoseRaw) {
    if (matchedChoseRaw.has(raw)) continue;
    const isKnown = Boolean(
      resolveInTable(raw, catalog.features)
      || resolveInTable(raw, catalog.feats)
      || resolveInTable(raw, catalog.tools)
      || resolveInTable(raw, catalog.languages),
    );
    if (!isKnown) {
      addMissing(missing, 'choice', raw);
      missingCategories.add('chose');
    }
  }

  // Wild Shape forms for Druid level 2+.
  const druidLevel = levelSequence.filter((idVal) => idVal === 'druid').length;
  if (druidLevel >= 2 && sheet.forms !== undefined) {
    const moon = engine.computeSheet(build, catalog).rules.includes('circle_forms');
    const chosenForms = [];
    for (const raw of sheet.forms) {
      const monster = resolveInTable(raw, catalog.monsters);
      if (!monster) {
        addMissing(missing, 'form', raw);
        missingCategories.add('forms');
        continue;
      }
      const prob = engine.formProblem(catalog, monster.id, druidLevel, moon);
      if (prob) {
        problems.push(`Wild Shape form "${monster.name}" is not allowed at Druid level ${druidLevel}.`);
      } else if (!chosenForms.includes(monster.id)) {
        chosenForms.push(monster.id);
      }
    }
    const maxForms = engine.formsKnown(druidLevel);
    if (chosenForms.length > maxForms) {
      problems.push(`A level ${druidLevel} Druid knows at most ${maxForms} Wild Shape forms (got ${chosenForms.length}).`);
    } else if (chosenForms.length) {
      build = engine.updateBuild(build, { forms: chosenForms });
    }
  }

  // Fill open subclass and feat choices BEFORE solving exact ability scores (so ASI / Epic Boon slots exist for the solver).
  // Never fill a feat slot if the sheet had a missing feat (do not swap missing features!).
  const hasCapstoneOn = (a) => {
    const res = engine.resolve(build, catalog);
    return res.sources.some((s) => s.grants.ability_bonuses.some((b) => b.ability === a));
  };
  const needHighScore = ABILITIES.some((a) => targetScores[a] > catalog.creation.max_score_at_creation && !hasCapstoneOn(a));

  for (let i = 0; i < 64; i++) {
    const res = engine.resolve(build, catalog);
    const open = res.choices.find(
      (c) => c.fixed === null && !c.replaces && res.selected(c).length < res.required(c)
        && (c.definition.kind === 'subclass' || (c.definition.kind === 'feat' && !missingCategories.has(choiceCategory(c)))),
    );
    if (!open) break;
    const picked = res.selected(open);
    const next = pickDefault(open, build, catalog, coverage, needHighScore);
    if (!next) break;
    const optName = labelForOption(open, next, res);
    build = builder.setChoice(build, catalog, open.key, [...picked, next]).build;
    filled.push(`${open.label}: ${optName}`);
  }

  // --- Phase 3: Solve exact ability scores ---------------------------------------------------

  const solved = solveAbilityScores(build, catalog, targetScores);
  if (!solved) {
    problems.push(`Ability scores ${ABILITIES.map((a) => `${a.toUpperCase()} ${targetScores[a]}`).join(', ')} cannot be legally reached by this build.`);
  } else {
    build = solved;
  }

  // --- Phase 4: Fill remaining open choices (using fillHero when no category was left short by missing entries) ---

  const beforeChoices = JSON.parse(JSON.stringify(build.choices));
  const beforeForms = [...(build.forms ?? [])];

  if (missingCategories.size === 0) {
    const resBefore = engine.resolve(build, catalog);
    const filledHero = fillHero(build, {}, catalog, coverage);
    build = filledHero.build;
    // Record every choice newly filled by fillHero (skipping equipment choices since sheet items replace starting equipment).
    const resAfter = engine.resolve(build, catalog);
    for (const c of resAfter.choices) {
      if (c.fixed !== null || c.replaces || c.definition.id === 'equipment') continue;
      if (c.definition.kind === 'ability_increase') continue;
      const prev = beforeChoices[c.key] ?? [];
      const cur = build.choices[c.key] ?? [];
      const added = cur.slice(prev.length);
      if (added.length) {
        const labels = added.map((v) => labelForOption(c, v, resBefore.choice(c.key) ? resBefore : resAfter));
        filled.push(`${c.label}: ${labels.join(', ')}`);
      }
    }
    if (druidLevel >= 2) {
      const moon = engine.computeSheet(build, catalog).rules.includes('circle_forms');
      const maxForms = engine.formsKnown(druidLevel);
      const merged = [...new Set([...beforeForms, ...bestForms(catalog, druidLevel, moon)])].slice(0, maxForms);
      if (JSON.stringify(merged) !== JSON.stringify(build.forms ?? [])) {
        build = engine.updateBuild(build, { forms: merged });
      }
      if (merged.length > beforeForms.length) {
        const addedForms = merged.filter((f) => !beforeForms.includes(f));
        filled.push(`Wild Shape forms: ${addedForms.map((f) => catalog.monsters[f]?.name ?? f).join(', ')}`);
      }
    }
  } else {
    // Fill only open choices whose category had NO missing items (never swap a missing spell/feat/skill/etc.).
    const filledByChoice = new Map();
    for (let i = 0; i < 400; i++) {
      const res = engine.resolve(build, catalog);
      const open = res.choices.find(
        (c) => c.fixed === null && !c.replaces && c.definition.kind !== 'ability_increase'
          && res.selected(c).length < res.required(c)
          && !missingCategories.has(choiceCategory(c)),
      );
      if (!open) break;
      const picked = res.selected(open);
      const next = pickDefault(open, build, catalog, coverage, needHighScore);
      if (!next) break;
      const optName = labelForOption(open, next, res);
      build = builder.setChoice(build, catalog, open.key, [...picked, next]).build;
      if (open.definition.id !== 'equipment') {
        const list = filledByChoice.get(open.label) ?? [];
        list.push(optName);
        filledByChoice.set(open.label, list);
      }
    }
    for (const [label, vals] of filledByChoice) filled.push(`${label}: ${vals.join(', ')}`);
    if (druidLevel >= 2 && !missingCategories.has('forms') && !(build.forms?.length)) {
      const moon = engine.computeSheet(build, catalog).rules.includes('circle_forms');
      const forms = bestForms(catalog, druidLevel, moon).slice(0, engine.formsKnown(druidLevel));
      if (forms.length) {
        build = engine.updateBuild(build, { forms });
        filled.push(`Wild Shape forms: ${forms.map((f) => catalog.monsters[f]?.name ?? f).join(', ')}`);
      }
    }
  }

  // Re-verify final ability scores match sheet.scores after filling defaults.
  if (solved) {
    const finalScores = engine.computeSheet(build, catalog).scores;
    if (!ABILITIES.every((a) => finalScores[a] === targetScores[a])) {
      problems.push(`Final ability scores do not match the sheet (${ABILITIES.map((a) => `${a.toUpperCase()} ${finalScores[a]} vs ${targetScores[a]}`).join(', ')}).`);
    }
  }

  // --- Phase 5: Build play state (`items` + `now` + rolled `maxHp`) --------------------------

  // Start with NO starting equipment: only what is on the sheet!
  let state = engine.parseState({ starting_equipment: true });

  // 5a. Items
  const worn = []; // what is worn or held, with what it became in the state
  for (const entry of rawItems) {
    const resItem = resolveItem(entry.item, catalog);
    if (resItem.missing) {
      addMissing(missing, 'item', entry.item);
      continue;
    }
    if (resItem.problem) {
      problems.push(resItem.problem);
      continue;
    }
    const { item, variant, base } = resItem;
    const count = isInt(entry.count) && entry.count >= 1 ? entry.count : 1;
    try {
      state = engine.applyAction(build, state, catalog, {
        type: 'add_item',
        item,
        qty: count,
        ...(variant ? { variant } : {}),
        ...(base ? { base } : {}),
      }).state;
    } catch (error) {
      problems.push(error instanceof engine.PlayError ? error.messages.join(' ') : error.message);
      continue;
    }
    const added = state.inventory.at(-1);
    if (entry.worn === true) {
      try {
        state = engine.applyAction(build, state, catalog, { type: 'equip', id: added.id, equipped: true }).state;
        worn.push({ id: added.id, name: entry.item });
      } catch (error) {
        problems.push(error instanceof engine.PlayError ? error.messages.join(' ') : error.message);
      }
    }
    if (entry.attuned === true) {
      try {
        state = engine.applyAction(build, state, catalog, { type: 'attune', id: added.id, attuned: true }).state;
      } catch (error) {
        problems.push(error instanceof engine.PlayError ? error.messages.join(' ') : error.message);
      }
    }
    if (entry.chargesLeft !== undefined && isInt(entry.chargesLeft) && entry.chargesLeft >= 0) {
      const magic = catalog.magic_items[item];
      const gear = catalog.gear[item];
      const maxCharges = magic?.charges ?? gear?.stabilizes ?? null;
      if (maxCharges === null) {
        problems.push(`Item "${entry.item}" does not have charges.`);
      } else if (entry.chargesLeft > maxCharges) {
        problems.push(`Item "${entry.item}" has at most ${maxCharges} charges (got ${entry.chargesLeft} left).`);
      } else {
        const spent = maxCharges - entry.chargesLeft;
        if (magic?.charges != null) {
          state = engine.applyAction(build, state, catalog, { type: 'set_charges', id: added.id, spent }).state;
        } else {
          state = engine.parseState({
            ...state,
            inventory: state.inventory.map((x) => (x.id === added.id ? { ...x, charges_spent: spent } : x)),
          });
        }
      }
    }
  }

  // The engine takes off what can't be worn along with something later in the list.
  for (const { id: its, name: what } of worn) {
    if (!state.inventory.some((x) => x.id === its && x.equipped)) problems.push(`"${what}" can't be worn together with the rest. Leave out "worn" where it is only carried.`);
  }

  // 5b. Long-Rest default for Heroic Inspiration (Human Resourceful, Luck Blade), overridden by now.inspiration.
  const wornMagic = state.inventory.filter((x) => x.equipped).map((x) => catalog.magic_items[x.item]).filter(Boolean);
  const longRestInspiration = [...engine.resolve(build, catalog).sources, ...wornMagic].some(
    ({ grants }) => grants.on_long_rest.includes('heroic_inspiration'),
  );
  const inspiration = nowIn?.inspiration !== undefined ? Boolean(nowIn.inspiration) : longRestInspiration;
  if (inspiration) {
    state = engine.applyAction(build, state, catalog, { type: 'set_inspiration', value: true }).state;
  }

  // 5c. Lasting spells (apply AFTER equip and BEFORE hp/maxHp so Mage Armor & Aid work properly).
  for (const entry of nowIn?.lasting ?? []) {
    if (!isPlainObject(entry) || typeof entry.spell !== 'string' || !entry.spell.trim()) continue;
    const spell = resolveInTable(entry.spell, catalog.spells);
    if (!spell || !spell.mechanics?.lasts) {
      addMissing(missing, 'spell', entry.spell);
      continue;
    }
    const slotLevel = entry.level ?? spell.level;
    if (isInt(slotLevel) && slotLevel < spell.level) {
      problems.push(`${spell.name} cannot be cast at level ${slotLevel} (minimum level ${spell.level}).`);
      continue;
    }
    if (isInt(slotLevel) && slotLevel >= spell.level && slotLevel <= 9) {
      try {
        state = engine.applyAction(build, state, catalog, {
          type: 'add_lasting',
          spell: spell.id,
          slot_level: slotLevel,
          ...(isInt(entry.rolled) && entry.rolled >= 1 ? { rolled: entry.rolled } : {}),
        }).state;
      } catch (error) {
        problems.push(error instanceof engine.PlayError ? error.messages.join(' ') : error.message);
      }
    }
  }

  // 5d. Rolled Hit Points from expect.maxHp.
  if (isPlainObject(sheet.expect) && isInt(sheet.expect.maxHp)) {
    build = applyExpectedMaxHp(build, state, catalog, sheet.expect.maxHp, problems);
  }

  // 5e. Remaining `now` fields.
  const playSheet = engine.computePlaySheet(build, state, catalog);
  const maxHp = playSheet.play.hp.max;
  const patch = {};

  if (nowIn) {
    // Exhaustion
    if (isInt(nowIn.exhaustion) && nowIn.exhaustion >= 0 && nowIn.exhaustion <= 6) {
      state = engine.applyAction(build, state, catalog, { type: 'set_exhaustion', level: nowIn.exhaustion }).state;
    }

    // Conditions
    for (const condRaw of Array.isArray(nowIn.conditions) ? nowIn.conditions : []) {
      if (typeof condRaw !== 'string' || !condRaw.trim()) continue;
      const cond = resolveInTable(condRaw, catalog.conditions);
      if (!cond) {
        addMissing(missing, 'condition', condRaw);
        continue;
      }
      if (cond.id === 'exhaustion') continue;
      try {
        state = engine.applyAction(build, state, catalog, { type: 'add_condition', condition: cond.id }).state;
      } catch (error) {
        problems.push(error instanceof engine.PlayError ? error.messages.join(' ') : error.message);
      }
    }

    // HP, Temp HP, Dead, Stable, Death Saves
    const effectiveDead = nowIn.isDead === true || state.dead;
    const effectiveHp = nowIn.hp !== undefined ? nowIn.hp : (effectiveDead ? 0 : maxHp);

    if (nowIn.hp !== undefined && isInt(nowIn.hp) && nowIn.hp >= 0) {
      if (nowIn.hp > maxHp) {
        problems.push(`Hit Points (${nowIn.hp}) cannot exceed maximum Hit Points (${maxHp}).`);
      } else {
        patch.hp = { current: nowIn.hp >= maxHp ? null : nowIn.hp, temp: state.hp.temp };
      }
    }
    if (nowIn.tempHp !== undefined && isInt(nowIn.tempHp) && nowIn.tempHp >= 0) {
      patch.hp = { current: patch.hp ? patch.hp.current : state.hp.current, temp: nowIn.tempHp };
    }
    if (nowIn.isDead === true) {
      if (nowIn.hp !== undefined && isInt(nowIn.hp) && nowIn.hp > 0) {
        problems.push(`A dead character cannot have ${nowIn.hp} Hit Points.`);
      } else {
        patch.dead = true;
        patch.stable = false;
        patch.hp = { current: 0, temp: patch.hp ? patch.hp.temp : state.hp.temp };
        patch.death_saves = { successes: 0, failures: 0 };
      }
    }
    if (nowIn.isStable === true) {
      if (isInt(effectiveHp) && effectiveHp > 0) {
        problems.push(`A character with ${effectiveHp} Hit Points is not Stable at 0 Hit Points.`);
      } else if (!effectiveDead) {
        patch.stable = true;
        patch.death_saves = { successes: 0, failures: 0 };
      }
    }
    if (isPlainObject(nowIn.deathSaves)) {
      const successes = nowIn.deathSaves.successes ?? 0;
      const failures = nowIn.deathSaves.failures ?? 0;
      if (isInt(successes) && isInt(failures) && successes >= 0 && successes <= 3 && failures >= 0 && failures <= 3) {
        if ((successes > 0 || failures > 0) && isInt(effectiveHp) && effectiveHp > 0) {
          problems.push('Death saves only apply when Hit Points are 0.');
        } else if (!effectiveDead && !(nowIn.isStable === true)) {
          patch.death_saves = { successes, failures };
          if (failures >= 3) patch.dead = true;
          else if (successes >= 3) patch.stable = true;
        }
      }
    }
    // SRD p. 18: at 0 Hit Points (and not dead), the character is Unconscious.
    const finalHp = patch.hp ? (patch.hp.current ?? maxHp) : (state.hp.current ?? maxHp);
    const finalDead = patch.dead ?? state.dead;
    if (finalHp === 0 && !finalDead && !state.conditions.includes('unconscious')) {
      patch.conditions = [...state.conditions, 'unconscious'];
    }

    // Spell slots left
    if (isPlainObject(nowIn.slots)) {
      const spentArr = [...state.spell_slots_spent];
      for (const [lvlKey, left] of Object.entries(nowIn.slots)) {
        if (!/^[1-9]$/.test(lvlKey) || !isInt(left) || left < 0) continue;
        const lvl = Number(lvlKey);
        const slot = playSheet.play.spell_slots.find((s) => s.level === lvl);
        const total = slot?.total ?? 0;
        if (left > total) {
          problems.push(`Level ${lvl} spell slots: ${left} left is more than the maximum of ${total}.`);
        } else {
          spentArr[lvl - 1] = total - left;
          for (let i = 0; i < spentArr.length; i++) spentArr[i] ??= 0;
        }
      }
      patch.spell_slots_spent = spentArr;
    }

    // Pact Magic slots left
    if (nowIn.pactSlots !== undefined && isInt(nowIn.pactSlots) && nowIn.pactSlots >= 0) {
      const total = playSheet.play.pact_magic?.slots ?? 0;
      if (nowIn.pactSlots > total) {
        problems.push(`Pact Magic slots: ${nowIn.pactSlots} left is more than the maximum of ${total}.`);
      } else {
        patch.pact_slots_spent = total - nowIn.pactSlots;
      }
    }

    // Hit Dice left
    if (isPlainObject(nowIn.hitDice)) {
      const spentMap = { ...state.hit_dice_spent };
      for (const [dieKey, left] of Object.entries(nowIn.hitDice)) {
        const m = /^d?(4|6|8|10|12)$/i.exec(dieKey);
        if (!m || !isInt(left) || left < 0) continue;
        const dieNum = Number(m[1]);
        const pool = playSheet.play.hit_dice.find((d) => d.die === dieNum);
        const total = pool?.total ?? 0;
        if (left > total) {
          problems.push(`Hit Dice (d${dieNum}): ${left} left is more than the maximum of ${total}.`);
        } else {
          spentMap[String(dieNum)] = total - left;
        }
      }
      patch.hit_dice_spent = spentMap;
    }

    // Apply direct state patches before action-based checks (concentration & uses).
    if (Object.keys(patch).length) {
      state = engine.parseState({ ...state, ...patch });
    }

    // Feature uses left
    if (isPlainObject(nowIn.uses)) {
      let catalogResources = null;
      for (const [useName, left] of Object.entries(nowIn.uses)) {
        if (!isInt(left) || left < 0) continue;
        const match = resolveUse(useName, playSheet.play.uses);
        if (!match) {
          catalogResources ??= knownResourceNames(catalog);
          if (catalogResources.has(slug(useName)) || catalogResources.has(plainly(useName))) {
            problems.push(`This character does not have the feature "${useName}".`);
          } else {
            addMissing(missing, 'feature', useName);
          }
          continue;
        }
        if (left > match.max) {
          problems.push(`${match.name}: ${left} left is more than the maximum of ${match.max}.`);
        } else if (left < match.max) {
          try {
            state = engine.applyAction(build, state, catalog, { type: 'use', key: match.key, amount: match.max - left }).state;
          } catch (error) {
            problems.push(error instanceof engine.PlayError ? error.messages.join(' ') : error.message);
          }
        }
      }
    }

    // Concentration
    if (typeof nowIn.concentration === 'string' && nowIn.concentration.trim()) {
      const spell = resolveInTable(nowIn.concentration, catalog.spells);
      if (!spell) {
        addMissing(missing, 'spell', nowIn.concentration);
      } else {
        try {
          state = engine.applyAction(build, state, catalog, { type: 'set_concentration', spell: spell.name }).state;
        } catch (error) {
          problems.push(error instanceof engine.PlayError ? error.messages.join(' ') : error.message);
        }
      }
    }

    // Foretold dice (Portent, Prescience, Omens, Threads in Hand)
    if (Array.isArray(nowIn.foretold) && nowIn.foretold.every((d) => isInt(d) && d >= 1 && d <= 20)) {
      state = engine.parseState({ ...state, foretold: [...nowIn.foretold] });
    }
    if (isInt(nowIn.inkedMarks) && nowIn.inkedMarks > 0 && nowIn.inkedMarks <= 6) state = engine.parseState({ ...state, inked: nowIn.inkedMarks });
    if (isDebt(nowIn.debt)) {
      const { balance, loan: kind, saved } = nowIn.debt;
      state = engine.parseState({ ...state, debt: balance ? { balance } : { loan: { kind, die: 6, called: true, ...(saved ? { saved } : {}) } } });
    }
    if (isWound(nowIn.openWound)) state = engine.parseState({ ...state, open_wound: { ...nowIn.openWound } });
  }

  // What the simulator knows, but found no place for. Without this it would be gone without a word.
  const placed = placedIn(build, catalog);
  const tell = (kind, names, table) => {
    for (const raw of Array.isArray(names) ? names : []) {
      if (typeof raw !== 'string') continue;
      const found = kind === 'feat' ? resolveFeat(raw, catalog)?.feat : resolveInTable(raw, table);
      if (found && !placed.has(found.id)) missing.push({ kind, name: raw, why: "this character can't have it, or has no room for it" });
    }
  };
  tell('skill', sheet.skills, SKILL_TABLE);
  tell('feat', sheet.feats);
  tell('spell', sheet.cantrips, catalog.spells);
  tell('spell', sheet.spellbook, catalog.spells);
  // A spell that is only in the book isn't prepared, and one that isn't in it either is told once.
  const ready = placedIn(build, catalog, (c) => !SPELLBOOK_CHOICE_IDS.has(c.definition.id));
  for (const raw of sheet.prepared ?? []) {
    const found = resolveInTable(raw, catalog.spells);
    if (found && !ready.has(found.id) && !missing.some((m) => m.name === raw)) missing.push({ kind: 'prepared spell', name: raw, why: "this character can't have it, or has no room for it" });
  }
  const chosen = (kind) => new Set(engine.resolve(build, catalog).choices.filter((c) => c.definition.kind === kind).flatMap((c) => build.choices[c.key] ?? []));
  for (const [kind, key, table, what] of [['expertise', 'expertise', SKILL_TABLE, 'expertise'], ['weapon_mastery', 'masteries', catalog.weapons, 'weapon mastery']]) {
    const has = chosen(kind);
    for (const raw of sheet[key] ?? []) {
      const found = resolveInTable(raw, table);
      if (found && !has.has(found.id)) missing.push({ kind: what, name: raw, why: "this character can't have it, or has no room for it" });
    }
  }
  for (const raw of wantedChoseRaw) {
    const isTold = matchedChoseRaw.has(raw) || missing.some((m) => m.name.toLowerCase() === raw.trim().toLowerCase());
    if (!isTold && !placed.has(slug(raw))) missing.push({ kind: 'choice', name: raw, why: "this character can't have it, or has no room for it" });
  }
  if (sheet.forms?.length && druidLevel < 2) {
    for (const raw of sheet.forms) missing.push({ kind: 'form', name: raw, why: 'only a Druid of level 2 or higher has Wild Shape' });
  }

  // --- Phase 6: Final legality evaluation & expect comparison --------------------------------

  const ev = engine.evaluate(build, catalog);
  for (const issue of ev.report.issues) {
    if (issue.severity === 'error' && !problems.includes(issue.message)) {
      problems.push(issue.message);
    }
  }

  if (problems.length) {
    return { id, name, build: null, state: null, filled, missing, differs: [], problems };
  }

  // Compare `expect` numbers against the final play sheet.
  if (isPlainObject(sheet.expect)) {
    const finalPlay = engine.computePlaySheet(build, state, catalog);
    const compare = (what, expected, actual) => {
      if (expected !== undefined && expected !== actual) {
        differs.push({ what, sheet: expected, simulator: actual });
      }
    };
    compare('maxHp', sheet.expect.maxHp, finalPlay.play.hp.max);
    compare('ac', sheet.expect.ac, finalPlay.armor_class.total);
    compare('initiative', sheet.expect.initiative, finalPlay.initiative.total);
    compare('speed', sheet.expect.speed, finalPlay.speed.total);
    if (sheet.expect.spellSaveDc !== undefined) {
      const sc = finalPlay.spellcasting.filter((s) => s.save_dc !== null);
      if (!sc.some((s) => s.save_dc === sheet.expect.spellSaveDc)) {
        const primary = sc.find((s) => s.source.startsWith('class:')) ?? sc[0];
        differs.push({ what: 'spellSaveDc', sheet: sheet.expect.spellSaveDc, simulator: primary?.save_dc ?? 0 });
      }
    }
    if (sheet.expect.spellAttack !== undefined) {
      const sc = finalPlay.spellcasting.filter((s) => s.attack_bonus !== null);
      if (!sc.some((s) => s.attack_bonus === sheet.expect.spellAttack)) {
        const primary = sc.find((s) => s.source.startsWith('class:')) ?? sc[0];
        differs.push({ what: 'spellAttack', sheet: sheet.expect.spellAttack, simulator: primary?.attack_bonus ?? 0 });
      }
    }
  }

  return { id, name, build, state, filled, missing, differs, problems: [] };
}

/**
 * The other way round: how a character is, in the format of `now` and `items`, with everything in it,
 * also what is full. After a fight the simulator compares the one before with the one after.
 * @param {object} build
 * @param {object} state a play state, such as afterFight gives
 * @param {object} catalog
 * @returns {{ now: object, items: object[] }}
 */
export function sheetNow(build, state, catalog) {
  const ps = engine.computePlaySheet(build, state, catalog);
  const p = ps.play;

  const slots = {};
  for (const s of p.spell_slots) {
    if (s.total > 0) slots[String(s.level)] = Math.max(0, s.total - s.spent);
  }

  const hitDice = {};
  for (const d of p.hit_dice) {
    hitDice[`d${d.die}`] = Math.max(0, d.total - d.spent);
  }

  const uses = {};
  const seenUseNames = new Set();
  for (const u of p.uses) {
    const label = seenUseNames.has(u.name) ? u.key : u.name;
    seenUseNames.add(u.name);
    uses[label] = Math.max(0, u.max - u.spent);
  }

  const lasting = (state.lasting ?? []).map(({ spell, slot_level, rolled }) => ({
    spell: catalog.spells[spell]?.name ?? spell,
    level: slot_level,
    ...(rolled !== undefined ? { rolled } : {}),
  }));

  const now = {
    hp: p.hp.current,
    tempHp: p.hp.temp,
    exhaustion: p.exhaustion,
    isStable: p.stable,
    isDead: p.dead,
    inspiration: p.heroic_inspiration,
    deathSaves: {
      successes: p.death_saves.successes,
      failures: p.death_saves.failures,
    },
    slots,
    ...(p.pact_magic && p.pact_magic.slots > 0 ? { pactSlots: Math.max(0, p.pact_magic.slots - p.pact_magic.spent) } : {}),
    hitDice,
    uses,
    conditions: [...state.conditions],
    concentration: p.concentration ?? null,
    lasting,
    ...(state.foretold !== undefined ? { foretold: [...state.foretold] } : {}),
    ...(state.inked ? { inkedMarks: state.inked } : {}),
    ...(state.debt?.balance ? { debt: { balance: state.debt.balance } }
      : state.debt?.loan ? { debt: { loan: state.debt.loan.kind, ...(state.debt.loan.saved ? { saved: state.debt.loan.saved } : {}) } } : {}),
    ...(state.open_wound ? { openWound: { ...state.open_wound } } : {}),
  };

  const items = state.inventory.map((inst) => {
    const magic = catalog.magic_items[inst.item];
    const gear = catalog.gear[inst.item];
    const maxCharges = magic?.charges ?? gear?.stabilizes ?? null;
    return {
      item: itemKeyForSheet(inst, catalog),
      count: inst.qty,
      worn: Boolean(inst.equipped),
      attuned: Boolean(inst.attuned),
      ...(maxCharges !== null ? { chargesLeft: Math.max(0, maxCharges - inst.charges_spent) } : {}),
    };
  });

  return { now, items };
}

/**
 * What to change on the sheet, in plain sentences: "Hit Points: 11, was 20.", "Level 1 spell slots: 1
 * left, was 2.", "Used up: 1 Potion of Healing."
 * @param {{ now: object, items: object[] }} before from sheetNow
 * @param {{ now: object, items: object[] }} after from sheetNow
 * @returns {string[]} empty when nothing changed
 */
export function tellChanges(before, after) {
  const changes = [];
  const b = before?.now ?? {};
  const a = after?.now ?? {};

  if (a.hp !== b.hp) {
    changes.push(`Hit Points: ${a.hp}, was ${b.hp}.`);
  }
  if ((a.tempHp ?? 0) !== (b.tempHp ?? 0)) {
    changes.push(`Temporary Hit Points: ${a.tempHp ?? 0}, was ${b.tempHp ?? 0}.`);
  }
  if (Boolean(a.isDead) !== Boolean(b.isDead)) {
    changes.push(a.isDead ? 'Status: Dead.' : 'Status: no longer Dead.');
  }
  if (Boolean(a.isStable) !== Boolean(b.isStable)) {
    changes.push(a.isStable ? 'Status: Stable.' : 'Status: no longer Stable.');
  }
  const bds = b.deathSaves ?? { successes: 0, failures: 0 };
  const ads = a.deathSaves ?? { successes: 0, failures: 0 };
  if (ads.successes !== bds.successes || ads.failures !== bds.failures) {
    changes.push(`Death saves: ${ads.successes} successes, ${ads.failures} failures (was ${bds.successes} successes, ${bds.failures} failures).`);
  }
  if ((a.exhaustion ?? 0) !== (b.exhaustion ?? 0)) {
    changes.push(`Exhaustion: ${a.exhaustion ?? 0}, was ${b.exhaustion ?? 0}.`);
  }
  if (JSON.stringify(a.debt) !== JSON.stringify(b.debt)) {
    const owes = ({ balance, loan }) => (balance ? `a balance of ${balance} Hit Points` : `the loan ${{ blow: 'A Blow', word: 'A Word', spell: 'A Spell', reprieve: 'A Reprieve' }[loan]}, called in at 6`);
    changes.push(a.debt ? `Owed to the Ledger-Keeper: ${owes(a.debt)}.` : 'Owed to the Ledger-Keeper: nothing any more.');
  }
  if (a.openWound?.name !== b.openWound?.name) {
    const { name, dc } = a.openWound ?? b.openWound;
    changes.push(a.openWound ? `${name}: it regains no Hit Points from Short or Long Rests until a DC ${dc} Wisdom (Medicine) check treats the wound.` : `${name}: treated.`);
  }
  if (Boolean(a.inspiration) !== Boolean(b.inspiration)) {
    changes.push(a.inspiration ? 'Heroic Inspiration: gained.' : 'Heroic Inspiration: spent.');
  }

  // Spell slots
  const slotLevels = [...new Set([...Object.keys(b.slots ?? {}), ...Object.keys(a.slots ?? {})])].sort((x, y) => Number(x) - Number(y));
  for (const lvl of slotLevels) {
    const bv = b.slots?.[lvl] ?? 0;
    const av = a.slots?.[lvl] ?? 0;
    if (av !== bv) changes.push(`Level ${lvl} spell slots: ${av} left, was ${bv}.`);
  }

  // Pact Magic slots
  if (b.pactSlots !== undefined || a.pactSlots !== undefined) {
    const bv = b.pactSlots ?? 0;
    const av = a.pactSlots ?? 0;
    if (av !== bv) changes.push(`Pact Magic slots: ${av} left, was ${bv}.`);
  }

  // Hit Dice
  const diceKeys = [...new Set([...Object.keys(b.hitDice ?? {}), ...Object.keys(a.hitDice ?? {})])].sort(
    (x, y) => Number(x.replace(/^d/i, '')) - Number(y.replace(/^d/i, '')),
  );
  for (const k of diceKeys) {
    const bv = b.hitDice?.[k] ?? 0;
    const av = a.hitDice?.[k] ?? 0;
    if (av !== bv) changes.push(`Hit Dice (${k}): ${av} left, was ${bv}.`);
  }

  // Limited feature uses
  const useKeys = [...new Set([...Object.keys(b.uses ?? {}), ...Object.keys(a.uses ?? {})])];
  for (const k of useKeys) {
    const bv = b.uses?.[k] ?? 0;
    const av = a.uses?.[k] ?? 0;
    if (av !== bv) changes.push(`${k}: ${av} left, was ${bv}.`);
  }

  // Conditions
  const bConds = new Set((b.conditions ?? []).map((c) => c.toLowerCase()));
  const aConds = new Set((a.conditions ?? []).map((c) => c.toLowerCase()));
  for (const c of a.conditions ?? []) {
    if (!bConds.has(c.toLowerCase())) changes.push(`Condition gained: ${titleCaseSlug(c)}.`);
  }
  for (const c of b.conditions ?? []) {
    if (!aConds.has(c.toLowerCase())) changes.push(`Condition ended: ${titleCaseSlug(c)}.`);
  }

  // Concentration
  const bConc = b.concentration ?? null;
  const aConc = a.concentration ?? null;
  if (aConc !== bConc) {
    if (!aConc) changes.push(`Concentration ended: ${bConc}.`);
    else if (!bConc) changes.push(`Concentrating on: ${aConc}.`);
    else changes.push(`Concentration: ${aConc}, was ${bConc}.`);
  }

  // Lasting spells
  const lastingKey = (x) => `${String(x.spell).toLowerCase()}@${x.level ?? ''}`;
  const bLast = new Map((b.lasting ?? []).map((x) => [lastingKey(x), x]));
  const aLast = new Map((a.lasting ?? []).map((x) => [lastingKey(x), x]));
  for (const [k, x] of bLast) {
    if (!aLast.has(k)) changes.push(`Spell ended: ${x.spell}.`);
  }
  for (const [k, x] of aLast) {
    if (!bLast.has(k)) changes.push(`Spell active: ${x.spell} (level ${x.level}).`);
  }

  // Marks of the Inked Debt
  if ((b.inkedMarks ?? 0) !== (a.inkedMarks ?? 0)) changes.push(`Inked Debt marks: ${a.inkedMarks ?? 0}, was ${b.inkedMarks ?? 0}.`);

  // Foretold dice
  if (b.foretold !== undefined || a.foretold !== undefined) {
    const bf = b.foretold ?? [];
    const af = a.foretold ?? [];
    if (bf.length !== af.length || bf.some((v, i) => v !== af[i])) {
      changes.push(`Foretold dice: ${af.length ? af.join(', ') : 'none'} (was ${bf.length ? bf.join(', ') : 'none'}).`);
    }
  }

  // Items: compare by item name, tracking count, chargesLeft, worn, attuned.
  const groupItems = (list) => {
    const map = new Map();
    for (const entry of list ?? []) {
      const key = entry.item;
      const arr = map.get(key) ?? [];
      arr.push(entry);
      map.set(key, arr);
    }
    return map;
  };
  const bItems = groupItems(before?.items);
  const aItems = groupItems(after?.items);
  const allItemKeys = [...new Set([...bItems.keys(), ...aItems.keys()])];

  for (const key of allItemKeys) {
    const bList = bItems.get(key) ?? [];
    const aList = aItems.get(key) ?? [];
    const label = prettyItemLabel(key);
    const bTotal = bList.reduce((s, x) => s + (x.count ?? 1), 0);
    const aTotal = aList.reduce((s, x) => s + (x.count ?? 1), 0);
    if (aTotal < bTotal) {
      changes.push(`Used up: ${bTotal - aTotal} ${label}.`);
    } else if (aTotal > bTotal) {
      changes.push(`Gained: ${aTotal - bTotal} ${label}.`);
    }
    const paired = Math.min(bList.length, aList.length);
    for (let i = 0; i < paired; i++) {
      const bi = bList[i];
      const ai = aList[i];
      if ((ai.chargesLeft ?? null) !== (bi.chargesLeft ?? null)) {
        changes.push(`${label}: ${ai.chargesLeft ?? 0} charges left, was ${bi.chargesLeft ?? 0}.`);
      }
      if (Boolean(ai.worn) !== Boolean(bi.worn)) {
        changes.push(`${label}: ${ai.worn ? 'worn' : 'not worn'} (was ${bi.worn ? 'worn' : 'not worn'}).`);
      }
      if (Boolean(ai.attuned) !== Boolean(bi.attuned)) {
        changes.push(`${label}: ${ai.attuned ? 'attuned' : 'not attuned'} (was ${bi.attuned ? 'attuned' : 'not attuned'}).`);
      }
    }
  }

  return changes;
}
