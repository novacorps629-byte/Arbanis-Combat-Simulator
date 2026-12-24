// "sim ask": answers questions about a finished batch from its saved results. Nothing is played
// again. The questions about everyone come from the totals in the summary. Counting particular
// uses of an ability, or particular events, reads the saved events.

import { listing, slug } from './names.js';
import { average, count, damageRanking, details, fewWarning, foes, headline, healingOf, members, mine, ownedBy, percent, pets, sumOf, thousands } from './report.js';
import { findResult, readFights } from './results.js';
import { joinTallies, tallyFight } from './tally.js';

const inOrder = (table) => Object.entries(table).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
const most = (table, all, unit) => inOrder(table).map(([name, n]) => `${name} ${average(n, all)}${unit ?? ''}`).join(', ');

/** These creatures, and the familiars of each, whose doings count as theirs. */
const withPets = (totals, entries) => [...new Map(entries.flatMap(([id, c]) => [[id, c], ...pets(totals, id)]))];

/** Everything that can be asked with --about: what it is about, and how it is answered. */
export const TOPICS = {
  result: {
    is: 'who won',
    answer: ({ summary, name }) => ({ sentence: headline(summary), lines: details(summary, name), cases: summary.fights }),
  },
  rounds: {
    is: 'how long it lasted',
    answer: ({ totals, each }) => ({ sentence: `A ${each} lasted ${average(totals.rounds, totals.fights)} rounds on average.`, lines: [], cases: totals.fights }),
  },
  hp: {
    is: 'Hit Points left at the end',
    answer({ totals, each, chosen }) {
      const all = chosen(mine(totals));
      // A familiar is listed, but it doesn't count for the party (D49).
      const counted = all.length === 1 ? all : chosen(members(totals));
      const [left, max] = ['hp', 'max'].map((key) => counted.reduce((sum, [, c]) => sum + c[key], 0));
      return {
        sentence: `${all.length === 1 ? all[0][1].name : 'The party'} had ${percent(left, max)} of all Hit Points left at the end of a ${each} on average.`,
        lines: all.map(([, c]) => `${c.name}: ${average(c.hp, c.fights)} of ${average(c.max, c.fights)}`),
        cases: totals.fights,
      };
    },
  },
  dropped: {
    is: 'who fell to 0 Hit Points, and who died',
    answer({ totals, each, chosen }) {
      const all = chosen(mine(totals)).sort(([, a], [, b]) => b.dropped / b.fights - a.dropped / a.fights);
      const [, first] = all[0];
      const deaths = all.filter(([, c]) => c.died).map(([, c], i) => `${c.name}${i ? '' : ' died'} in ${percent(c.died, c.fights)}`);
      return {
        sentence: `${first.dropped ? `${first.name} fell${all.length > 1 ? ' most often' : ''}, in ${percent(first.dropped, first.fights)} of the ${each}s` : 'Nobody fell'}. ${deaths.length ? listing(deaths) : 'Nobody died'}.`,
        lines: all.map(([, c]) => `${c.name}: fell to 0 in ${percent(c.dropped, c.fights)}, died in ${percent(c.died, c.fights)}`),
        cases: totals.fights,
      };
    },
  },
  'turns-lost': {
    is: 'enemy turns that were lost completely, and because of whom',
    answer({ totals, chosen }) {
      const turns = foes(totals).reduce((sum, [, c]) => sum + c.turns, 0);
      const by = withPets(totals, chosen(mine(totals))).map(([id, c]) => ({ name: c.name, lost: ownedBy(totals.turnsLost, id), held: ownedBy(totals.turnsHeld, id) }));
      const lost = by.reduce((sum, x) => sum + sumOf(x.lost), 0);
      return {
        sentence: `Enemies lost ${percent(lost, turns)} of their turns to ${chosen(mine(totals)).length === 1 ? by[0].name : 'the party'}.`,
        lines: [
          `Of ${thousands(turns)} enemy turns, ${thousands(lost)} were lost completely.`,
          ...by.filter((x) => sumOf(x.lost)).map((x) => `${x.name}: ${thousands(sumOf(x.lost))} (${inOrder(x.lost).map(([cause, n]) => `${cause} ${thousands(n)}`).join(', ')})`),
          ...by.filter((x) => sumOf(x.held)).map((x) => `${x.name} also held back ${thousands(sumOf(x.held))} turns, when an enemy could act but did nothing (${inOrder(x.held).map(([cause, n]) => `${cause} ${thousands(n)}`).join(', ')})`),
        ],
        cases: turns,
        what: 'enemy turn',
      };
    },
  },
  missed: {
    is: 'enemy attacks that missed because of an ability',
    answer({ totals, each, chosen }) {
      const by = withPets(totals, chosen(mine(totals))).map(([id, c]) => ({ name: c.name, missed: ownedBy(totals.missed, id) }));
      const all = by.reduce((sum, x) => sum + sumOf(x.missed), 0);
      return {
        sentence: `${all ? thousands(all) : 'No'} enemy attack${all === 1 ? '' : 's'} missed because of ${chosen(mine(totals)).length === 1 ? by[0].name : 'the party'}${all ? `, about ${average(all, totals.fights)} in each ${each}` : ''}.`,
        lines: by.filter((x) => sumOf(x.missed)).map((x) => `${x.name}: ${thousands(sumOf(x.missed))} (${inOrder(x.missed).map(([cause, n]) => `${cause} ${thousands(n)}`).join(', ')})`),
        cases: totals.fights,
      };
    },
  },
  damage: {
    is: 'damage by each character, familiars counted with their owner and also apart',
    answer({ totals, each, who }) {
      const all = damageRanking(totals).filter(({ id }) => !who || id === who || pets(totals, id).some(([pet]) => pet === who));
      if (!all.length) return { sentence: 'There is no damage to report.', lines: [], cases: totals.fights };
      const n = totals.fights;
      const total = damageRanking(totals).reduce((sum, x) => sum + x.damage, 0);
      return {
        sentence: `${all[0].name} dealt ${who ? '' : 'the most damage, '}${average(all[0].damage, n)}${who ? ' damage' : ''} in each ${each}, ${percent(all[0].damage, total)} of the party's.`,
        lines: all.flatMap((x) => [
          `${x.name}: ${average(x.damage, n)} (${most(x.by, n)})`,
          ...x.others.map((pet) => `  of which ${pet.name}: ${average(pet.damage, n)}`),
        ]),
        cases: n,
      };
    },
  },
  healing: {
    is: 'Hit Points healed by brews, and by everything else',
    answer({ totals, each, chosen }) {
      const { brews, others, resting, causes } = healingOf(totals);
      const n = totals.fights;
      const active = brews + others;
      return {
        sentence: active
          ? `The party healed ${average(active, n)} Hit Points in each ${each}, ${brews ? `${percent(brews, active)} of it with brews` : 'none of it with brews'}.`
          : `The party healed nothing.`,
        lines: [
          `Brews: ${average(brews, n)}. Everything else: ${average(others, n)}.${resting ? ` Resting gave ${average(resting, n)} more, which isn't in those.` : ''}`,
          ...(active ? [`By what: ${most(causes, n)}`] : []),
          ...chosen(mine(totals)).filter(([, c]) => sumOf(c.healing)).map(([, c]) => `${c.name}: ${most(c.healing, n)}`),
        ],
        cases: n,
      };
    },
  },
  resources: {
    is: 'the round when each resource ran out',
    answer({ totals, each, chosen }) {
      const all = chosen(mine(totals));
      const rows = all.flatMap(([, c]) =>
        inOrder(Object.fromEntries(Object.keys(c.left).map((what) => [what, c.ranOut[what]?.times ?? 0]))).map(([what, times]) => ({ c, what, times, rounds: c.ranOut[what]?.rounds ?? 0 })));
      const first = rows.filter(({ times }) => times).sort((a, b) => b.times / b.c.fights - a.times / a.c.fights)[0];
      return {
        sentence: first
          ? `${first.c.name} ran out of ${first.what} most often, in ${percent(first.times, first.c.fights)} of the ${each}s, in round ${average(first.rounds, first.times)} on average.`
          : `Nobody ran out of anything.`,
        lines: rows.map(({ c, what, times, rounds }) =>
          `${c.name}, ${what}: ${times ? `ran out in ${percent(times, c.fights)}, in round ${average(rounds, times)} on average` : 'never ran out'}. ${average(c.left[what], c.fights)} left at the end.`),
        cases: totals.fights,
      };
    },
  },
  'empty-turns': {
    is: 'turns when someone had nothing worth doing',
    answer({ totals, chosen, each }) {
      const all = chosen(mine(totals)).sort(([, a], [, b]) => b.empty / (b.turns || 1) - a.empty / (a.turns || 1));
      const [, first] = all[0];
      return {
        sentence: first.empty
          ? `${first.name} had nothing worth doing on ${percent(first.empty, first.turns)} of ${all.length > 1 ? 'their turns, the most of anyone' : 'their turns'}.`
          : `${all.length > 1 ? 'Everyone' : first.name} always had something worth doing.`,
        lines: all.map(([, c]) => `${c.name}: ${thousands(c.empty)} of ${count(c.turns, 'turn')}. Two or more in a row in ${percent(c.emptyTwice, c.fights)} of the ${each}s.`),
        cases: all.reduce((sum, [, c]) => sum + c.turns, 0),
        what: 'turn',
      };
    },
  },
  abilities: {
    is: 'how often each ability was used, and whether it changed the result',
    answer({ totals, each, who }) {
      const all = Object.values(totals.abilities)
        .filter((x) => x.kind === 'ability' && (who ? x.who === who : totals.creatures[x.who]?.side === totals.side))
        .sort((a, b) => b.uses - a.uses || (a.name < b.name ? -1 : 1));
      if (!all.length) return { sentence: 'No abilities were used.', lines: [], cases: totals.fights };
      const [first] = all;
      return {
        sentence: `${first.name} was used most, ${average(first.uses, totals.fights)} times in each ${each} by ${totals.creatures[first.who].name}.`,
        lines: all.map((x) => `${totals.creatures[x.who].name}, ${x.name}: ${usesOf(x)}`),
        cases: totals.fights,
      };
    },
  },
};

const DID = {
  damage: ['point of damage', 'points of damage'], healing: ['Hit Point healed', 'Hit Points healed'],
  madeMiss: ['hit turned into a miss', 'hits turned into misses'], madeHit: ['miss turned into a hit', 'misses turned into hits'],
  madeSave: ['save made', 'saves made'], madeFail: ['save spoiled', 'saves spoiled'],
  failed: ['save failed by its target', 'saves failed by its targets'], saved: ['save made against it', 'saves made against it'],
  ownFailed: ['save failed by its own side', 'saves failed by its own side'],
  turns: ['turn lost', 'turns lost'], conditions: ['condition given', 'conditions given'],
  hits: ['hit', 'hits'], misses: ['miss', 'misses'], criticals: ['Critical Hit', 'Critical Hits'], rolls: ['roll touched', 'rolls touched'],
};
const didOf = (did) => Object.entries(did).filter(([what]) => DID[what]).map(([what, n]) => count(n, ...DID[what])).join(', ');
const usesOf = ({ uses, changed, measured, did }) =>
  `${count(uses, 'use')}, ${measured ? `changed the result in ${percent(changed, measured)}` : "and whether it changed anything can't be told from the log"}${Object.keys(did).length ? ` (${didOf(did)})` : ''}`;

/** The conditions of --where, as a test. */
function filterOf(texts, totals) {
  const tests = texts.map((text) => {
    const [key, ...rest] = text.split('=');
    const value = rest.join('=');
    if (key === 'changed-result') return ({ changed }) => changed === (value !== 'no' && value !== 'false');
    if (!rest.length) throw new Error(`"--where ${text}" isn't clear. Write "changed-result", or a name and a value such as "round=1" or "who=halvard".`);
    if (key === 'won') return (_, { tally }) => (tally.winner === totals.side) === ['yes', 'true'].includes(value);
    if (key === 'who' || key === 'target') return (x) => matchesCreature(totals, x[key], value);
    return (x, { fight }) => {
      const have = key === 'fight' ? fight : key.split('.').reduce((at, step) => at?.[step], x);
      return Array.isArray(have) ? have.map(String).includes(value) : String(have ?? '') === value || (typeof have === 'string' && slug(have) === slug(value));
    };
  });
  return (x, about) => tests.every((passes) => passes(x, about));
}
/** Someone by id, by kind ("tough" is every Tough), by name or by side. */
const matchesCreature = (totals, id, said) => {
  if (id === undefined || id === null) return false;
  const c = totals.creatures[id];
  return id === said || id.replace(/-\d+$/, '') === said || (c && (slug(c.name) === slug(said) || c.side === said));
};

/** Counts the uses of an ability, or the events of a kind, that pass the --where conditions. */
async function countThem({ result, summary, part }, wanted, where) {
  const { totals } = summary;
  const passes = filterOf(where, totals);
  const ability = slug(wanted);
  const isAbility = Object.values(totals.abilities).some((x) => x.ability === ability);
  const found = { all: 0, passed: 0, measured: 0, changed: 0, inFights: 0, did: {}, by: {}, name: wanted };
  let events = 0;
  for await (const { fight, parts } of readFights(result)) {
    const chosen = part ? [parts[part - 1] ?? []] : parts;
    const tallies = chosen.map(tallyFight);
    const about = { fight, tally: tallies.length === 1 ? tallies[0] : joinTallies(tallies) };
    const list = isAbility ? tallies.flatMap(({ uses }) => uses.filter((use) => use.ability === ability)) : chosen.flat().filter(({ type }) => type === ability);
    events += list.length;
    let here = 0;
    for (const x of list) {
      found.all++;
      if (isAbility) found.name = x.name;
      if (!passes(x, about)) continue;
      found.passed++;
      here++;
      if (x.changed !== null) found.measured++;
      if (x.changed === true) found.changed++;
      const name = totals.creatures[x.who]?.name ?? x.who;
      if (name) found.by[name] = (found.by[name] ?? 0) + 1;
      for (const [what, n] of Object.entries(isAbility ? x.did ?? {} : {})) found.did[what] = (found.did[what] ?? 0) + n;
    }
    if (here) found.inFights++;
  }
  if (!isAbility && !events) {
    const known = [...new Set(Object.values(totals.abilities).map((x) => x.ability))].sort();
    return {
      sentence: `Nothing called ${wanted} happened in these ${count(summary.fights, 'fight')}.`,
      lines: [`What was used: ${known.join(', ')}`],
      cases: null,
      data: { count: 0, of: 0 },
    };
  }
  const each = summary.kind === 'day' ? 'day' : 'fight';
  const wasFiltered = where.length > 0;
  const things = isAbility ? `${found.name} was used` : `There were`;
  const sentence = isAbility
    ? where.join() === 'changed-result'
      ? found.changed || Object.values(totals.abilities).some((x) => x.ability === ability && x.measured)
        ? `${found.name} changed the result in ${thousands(found.passed)} of ${count(found.all, 'use')}, ${percent(found.passed, found.all)}.`
        : `Whether ${found.name} changed the result can't be told from the log.`
      : wasFiltered
      ? `${found.name}: ${thousands(found.passed)} of ${count(found.all, 'use')} fit, ${percent(found.passed, found.all)}.`
      : `${things} ${thousands(found.all)} times in ${count(summary.fights, each)}${found.measured ? `, and changed the result ${percent(found.changed, found.measured)} of the time` : ''}.`
    : `${things} ${thousands(found.passed)} events of the kind "${ability}"${wasFiltered ? ` that fit, of ${thousands(found.all)}` : ''}, in ${count(summary.fights, each)}.`;
  return {
    sentence,
    lines: [
      `In ${percent(found.inFights, summary.fights)} of the ${each}s, ${average(found.passed, summary.fights)} in each.`,
      ...(isAbility && found.passed && !found.measured ? ["Whether it changed the result can't be told from the log."] : []),
      ...(Object.keys(found.did).length ? [`What it did: ${didOf(found.did)}.`] : []),
      ...(Object.keys(found.by).length ? [`By: ${inOrder(found.by).map(([name, n]) => `${name} ${thousands(n)}`).join(', ')}.`] : []),
    ],
    cases: found.all,
    what: isAbility ? 'use' : 'event',
    data: { count: found.passed, of: found.all, changed: found.changed, measured: found.measured, inFights: found.inFights, did: found.did, by: found.by },
  };
}

/**
 * Answers one question about a saved result.
 * @param {string} [said] the result: its name, "latest", or the name of its fight
 * @param {{ about?: string, count?: string, where?: string[], who?: string, part?: number, root?: string }} [question]
 * @returns {Promise<{ sentence: string, lines: string[] }>}
 */
export async function askResult(said, { about, count: counted, where = [], who: named, part, root } = {}) {
  const result = findResult(said, root);
  let { summary } = result;
  if (part !== undefined) {
    const chosen = summary.parts?.[part - 1];
    if (!chosen?.totals) throw new Error(`${result.name} has no fight that is part ${part}. ${summary.parts ? `The fights are parts ${listing(summary.parts.flatMap(({ totals }, i) => (totals ? String(i + 1) : [])))}.` : 'It is a single fight.'}`);
    summary = { ...summary, kind: 'fight', plan: { ...summary.plan, name: chosen.name }, fights: chosen.totals.fights, totals: chosen.totals };
  }
  const { totals } = summary;
  const found = named === undefined ? [] : Object.keys(totals.creatures).filter((id) => matchesCreature(totals, id, named));
  if (named !== undefined && !found.length) throw new Error(`Nobody called "${named}" was in it. There were ${listing(Object.keys(totals.creatures))}.`);
  let answer;
  if (counted !== undefined) {
    answer = await countThem({ result, summary, part }, counted, [...where, ...(named === undefined ? [] : [`who=${named}`])]);
  } else {
    const topic = TOPICS[about ?? 'result'];
    if (!topic) throw new Error(`"${about}" isn't something that can be asked about. Ask about ${listing(Object.keys(TOPICS), 'or')}.`);
    if (where.length) throw new Error('"--where" goes with "--count".');
    const chosen = (entries) => (named === undefined ? entries : entries.filter(([id]) => found.includes(id)));
    if (named !== undefined && !chosen(mine(totals)).length) throw new Error(`${named} isn't on the side this is about. For the others, use --count.`);
    answer = topic.answer({ summary, totals, name: result.name, each: summary.kind === 'day' ? 'day' : 'fight', chosen, who: named === undefined ? undefined : found[0] });
    if (!about) answer.lines.push('', 'You can ask with --about:', ...Object.entries(TOPICS).map(([id, { is }]) => `  ${id.padEnd(12)} ${is}`));
  }
  const few = answer.cases === null || about === 'result' || !about && counted === undefined ? null : fewWarning(answer.cases, answer.what ?? (summary.kind === 'day' ? 'day' : 'fight'));
  return { result: result.name, ...(about || counted ? { asked: about ?? counted } : {}), ...answer, sentence: few ? `${answer.sentence} ${few}` : answer.sentence };
}
