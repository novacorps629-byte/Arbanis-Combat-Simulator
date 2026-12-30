// The tactics of the Bard (College of Lore) and the Warlock (Fiend Patron and Eldritch
// Invocations) (SRD 5.2.1 pages 31 to 35 and 71 to 75, Build Plan P26):
//
//   - Bardic Inspiration: hands the die to the ally who benefits most when the Bonus Action is free
//   - Font of Inspiration: converts a low spell slot into a Bardic Inspiration use when empty
//   - Compulsion: uses the Bonus Action to steer Charmed enemies away from the party
//   - Peerless Skill: always adds the die on a missed attack or failed check (expended only on success)
//   - Countercharm: always rerolls a failed Charmed or Frightened save with Advantage
//   - Hellish Rebuke: retaliates with Fire when hurt by a visible enemy within 60 feet
//   - Dark One's Own Luck: adds 1d10 to a failed save or check when 10 or less could turn it
//   - Hurl Through Hell Restore: trades a Pact slot to reload Hurl Through Hell against a tough foe
//   - Investment of the Chain Master Resistance: halves damage dealt to the familiar

import { distance } from '../core/grid.js';
import { price, worth, worthOn } from './score.js';

const DIRECTIONS = {
  north: [0, -1], northeast: [1, -1], east: [1, 0], southeast: [1, 1],
  south: [0, 1], southwest: [-1, 1], west: [-1, 0], northwest: [-1, -1],
};

/**
 * Reactions and post-roll decisions for Bard and Warlock features and spells.
 * Returns the chosen option, `null` to explicitly decline, or `undefined` to let react.js handle it.
 */
export function bardWarlockAnswer(scene, ways) {
  const { asked } = scene.view;
  const { me, foes, friends } = scene;
  const [yes] = ways;

  // Peerless Skill (College of Lore L14, SRD p. 35): only expends Bardic Inspiration if the roll succeeds.
  if (asked?.kind === 'peerless_skill') return yes;

  // Dark One's Own Luck (Fiend Patron L6, SRD p. 76): add 1d10 when +10 could actually turn the failure.
  if (asked?.kind === 'dark_ones_own_luck') {
    return asked.recommended !== false ? yes : null;
  }

  // Countercharm (Bard L7, SRD p. 33): Reaction to reroll a failed Charmed/Frightened save with Advantage.
  if (asked?.kind === 'roll_reaction' && asked.feature === 'Countercharm') {
    const roller = [...friends, ...foes].find((x) => x.id === asked.by);
    return !roller || roller.friend ? yes : null;
  }

  // Investment of the Chain Master (SRD p. 73): Reaction to give familiar Resistance to damage.
  if (asked?.kind === 'chain_resistance') return yes;

  // Hellish Rebuke (SRD p. 140): Reaction when damaged by a visible enemy within 60 feet.
  const rebukes = ways.filter(({ id }) => id.startsWith('hellish-rebuke:'));
  if (rebukes.length && rebukes.length === ways.length) {
    const target = foes.find(({ id }) => id === rebukes[0].target);
    if (!target || target.down) return null;
    let best = null;
    for (const option of rebukes) {
      const slot = option.slot ?? 1;
      const does = {
        roll: 'save', ability: 'dex', dc: option.dc, half: true,
        damage: { dice: (1 + slot) * 5.5, flat: 0, types: ['fire'] },
      };
      const value = worthOn(scene, does, target) - price(scene, option.loan ? { points: true, pays: 4 * me.ledger.each } : { level: option.pact ? 1 : slot });
      if (value > 0 && (!best || value > best.value)) best = { option, value };
    }
    return best?.option ?? null;
  }

  // Hurl Through Hell, Eldritch Smite and Lifedrinker, after a hit on someone else's turn.
  if (ways.every(({ id }) => id.startsWith('on-hit:'))) {
    let best = null;
    for (const option of ways) {
      const target = foes.find(({ id }) => id === option.target);
      if (!target || target.down) continue;
      const value = worthOn(scene, option.does, target) - (option.does.limited ? price(scene, { limited: true }) : 0);
      if (value > 0 && (!best || value > best.value)) best = { option, value };
    }
    return best?.option ?? null;
  }

  return undefined;
}

/**
 * Extra turn steps for Bard and Warlock features and spells that don't have a plain damage/heal score.
 * Called from decide.js alongside martialSteps, holySteps, arcaneSteps and wildSteps.
 */
export function bardWarlockSteps(scene, { options, elsewhere }) {
  const { me, friends, standing, grid } = scene;
  const steps = [];
  if (!standing.length) return steps;

  // Compulsion (SRD p. 117): Bonus Action to direct Charmed enemies away from the party.
  const directs = options.filter(({ id }) => id.startsWith('spell:again:compulsion:'));
  if (directs.length) {
    const foes = standing.filter((x) => x.conditions.includes('charmed'));
    const group = foes.length ? foes : standing;
    let best = null;
    for (const option of directs) {
      const [dx, dy] = DIRECTIONS[option.action.word] ?? [0, 0];
      // Prefer directions that carry compelled foes further from our side.
      const gain = group.reduce((sum, foe) => {
        const next = { ...foe.space, position: { x: foe.space.position.x + dx * 3, y: foe.space.position.y + dy * 3 } };
        const before = Math.min(...friends.filter((f) => !f.down && f.space).map((f) => distance(grid, f.space, foe.space)));
        const after = Math.min(...friends.filter((f) => !f.down && f.space).map((f) => distance(grid, f.space, next)));
        return sum + (after - before) * 0.1 + worth(foe) * 0.25;
      }, 0);
      if (!best || gain > best.gain) best = { option, gain };
    }
    if (best) steps.push({ first: false, value: Math.max(2, best.gain), option: best.option, why: `to herd them ${best.option.action.word}` });
  }

  // Bardic Inspiration (SRD p. 31): Bonus Action to inspire the strongest standing ally in range.
  const inspires = options.filter(({ action }) => action.type === 'feature' && action.feature === 'bard:bardic-inspiration');
  if (inspires.length) {
    const candidates = inspires
      .map((option) => ({ option, ally: friends.find((f) => f.id === option.target && !f.down && f.id !== me.id) }))
      .filter(({ ally }) => ally);
    // Whoever carries one of its verses with damage or healing can add the die to that as well.
    const keen = ({ ally }) => worth(ally) * (ally.carries === me.id ? 1.5 : 1);
    candidates.sort((a, b) => keen(b) - keen(a));
    const [top] = candidates;
    if (top) {
      const value = Math.max(1.5, 0.22 * keen(top)) - price(scene, { limited: true, share: 0.2 });
      if (value > 0) steps.push({ first: false, value, option: top.option, why: `to inspire ${top.ally.name}` });
    }
  }

  // Font of Inspiration (SRD p. 32): expend a level-1 slot when Bardic Inspiration is empty and allies are up.
  const fonts = options.filter(({ action }) => action.type === 'feature' && action.feature === 'bard:font-of-inspiration');
  if (fonts.length && friends.some((f) => f.id !== me.id && !f.down)) {
    const lowest = [...fonts].sort((a, b) => (a.action.level ?? 9) - (b.action.level ?? 9))[0];
    if ((lowest.action.level ?? 9) <= 2 && elsewhere > 0) {
      steps.push({ first: false, value: 0.8, option: lowest, why: 'to regain a Bardic Inspiration die' });
    }
  }

  // Fiend Patron L14: restore Hurl Through Hell with a Pact slot if a major non-down foe remains.
  const restoreHurl = options.find(({ action }) => action.type === 'feature' && action.feature === 'warlock:hurl-through-hell-restore');
  if (restoreHurl && standing.some((x) => worth(x) >= 35)) {
    steps.push({ first: true, value: 1.5, option: restoreHurl, why: 'to ready Hurl Through Hell again' });
  }

  return steps;
}
