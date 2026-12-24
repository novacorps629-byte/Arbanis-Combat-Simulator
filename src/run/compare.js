// "sim compare": two results side by side, and whether the difference is more than chance.

import { average, changesOf, foes, healedBy, lostBySide, members, mine, percent, points, sumOf, thousands } from './report.js';
import { findResult } from './results.js';
import { limitsOf } from './totals.js';

/** What differs between two results besides what was meant to: these decide if they may be compared. */
function differences(a, b) {
  const rules = [...new Set([...Object.keys(a.rules), ...Object.keys(b.rules)])]
    // A map that only one of them used isn't a changed version.
    .filter((name) => a.rules[name] !== b.rules[name] && !(name.startsWith('map:') && (a.rules[name] === undefined || b.rules[name] === undefined)));
  return [
    ...rules.map((name) => `The rules "${name}" are ${a.rules[name] ?? 'not used'} in the first and ${b.rules[name] ?? 'not used'} in the second.`),
    ...(a.simulator === b.simulator ? [] : [`The simulator was version ${a.simulator} in the first and ${b.simulator} in the second.`]),
    ...(a.tactics.used === b.tactics.used ? [] : [`The first used the ${a.tactics.used} tactics and the second the ${b.tactics.used} ones.`]),
  ];
}

/** @returns {{ sentence: string, lines: string[], difference: number, margin: number, clear: boolean, warnings: string[] }} */
export function compareResults(first, second, root) {
  const a = findResult(first, root);
  const b = findResult(second, root);
  if (a.folder === b.folder) throw new Error(`Both names mean the same result, ${a.name}.`);
  const share = ({ summary: { totals } }) => totals.won / totals.fights;
  const difference = share(b) - share(a);
  // Newcombe's way for the difference of two shares, made from each one's own Wilson limits.
  const limits = [a, b].map(({ summary: { totals } }) => limitsOf(totals.won, totals.fights));
  const down = Math.hypot(share(b) - limits[1].low, limits[0].high - share(a));
  const up = Math.hypot(limits[1].high - share(b), share(a) - limits[0].low);
  const clear = difference - down > 0 || difference + up < 0;
  const margin = Math.max(down, up);
  const warnings = differences(a.summary, b.summary);
  const label = ({ summary: { plan } }) => `${plan.name}${changesOf(plan)}`;
  const size = Math.round(100 * Math.abs(difference));
  const chances = `${percent(b.summary.totals.won, b.summary.totals.fights)} against ${percent(a.summary.totals.won, a.summary.totals.fights)}`;
  const isRules = warnings.some((text) => text.startsWith('The rules'));
  const sentence = [
    ...(isRules ? ['These two used different versions of the rules, so be careful comparing them.'] : []),
    difference === 0
      ? `Both were won equally often, ${percent(a.summary.totals.won, a.summary.totals.fights)} of the time.`
      : `The second was won ${difference > 0 ? 'more' : 'less'} often, ${chances}, ${clear ? 'and that is more than chance' : 'but that could be chance'}.`,
    ...([a, b].some(({ summary }) => summary.fights < 30) ? ['At least one of them has fewer than 30 fights, too few to rely on.'] : []),
  ].join(' ');

  const row = (name, value) => `${name}: ${value(a.summary)} and ${value(b.summary)}`;
  const per = (key) => ({ totals }) => average((['damage', 'healing'].includes(key) ? mine : members)(totals).reduce((sum, [, c]) => sum + (key === 'damage' ? sumOf(c.damage) : key === 'healing' ? healedBy(c) : c[key]), 0), totals.fights);
  return {
    sentence,
    lines: [
      ...warnings,
      `First: ${a.name}. ${label(a)}. ${thousands(a.summary.fights)} times.`,
      `Second: ${b.name}. ${label(b)}. ${thousands(b.summary.fights)} times.`,
      `Difference: ${size} points, give or take ${points(margin)}.`,
      'On average, first and second:',
      ...[
        row('Rounds', ({ totals }) => average(totals.rounds, totals.fights)),
        row("The party's Hit Points left", per('hp')),
        row('Party members who fell', per('dropped')),
        row('Party members who died', per('died')),
        row('Damage by the party', per('damage')),
        row('Hit Points healed by the party', per('healing')),
        row('Enemy turns lost', ({ totals }) => percent(lostBySide(totals), foes(totals).reduce((sum, [, c]) => sum + c.turns, 0))),
      ].map((text) => `  ${text}`),
    ],
    first: a.name,
    second: b.name,
    difference,
    margin,
    clear,
    warnings,
  };
}
