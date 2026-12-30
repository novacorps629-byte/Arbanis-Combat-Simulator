// The tactics of the Ledger-Keeper Patron, Allen's own Warlock subclass: when a loan is worth its
// price, when to pay, whom to sell a debt to, and when to open an account.
//
// A loan is paid in Hit Points, usually on the next turn, when its die is 1 higher. So what it brings
// is weighed against losing that many (`harm`), which weighs more the fewer are left.

import { TURNS, harm, price, shareLost, worth, worthOn } from './score.js';

/** What a condition that keeps someone from acting costs them, and any other one, as a part of what they are worth. */
const HELPLESS = ['paralyzed', 'stunned', 'unconscious', 'petrified', 'incapacitated'];
const OPENS = { 'A Blow': 1, 'A Word': 1, 'A Reprieve': 4 };
/** What it is worth to have no debt, so that the next loan can be taken. */
const FREE = 1.5;

/** What a loan will cost: with a turn of interest, or, on an account, what it adds to the total. */
const costOf = (scene, opens) => {
  const { ledger } = scene.me;
  return harm(scene, (opens + 1) * ledger.each);
};

/** Whether so many Hit Points could be paid and leave enough to fight on. */
const affords = ({ me }, opens) => me.left > 2 * (opens + 1) * me.ledger.each + (me.ledger.account?.total ?? 0) * me.ledger.each;

/** What a failed save costs whoever failed it. */
function lossOf(x, { against = [], deals = 0, spell }) {
  const life = Math.max(1, x.left);
  if (spell === 'Death Saving Throw') return 0.4 * worth({ power: Math.max(x.power, 4) });
  const held = against.some((id) => HELPLESS.includes(id)) ? 0.6 : against.length ? 0.2 : 0;
  return (shareLost(deals, life, x.max) + held) * worth({ power: Math.max(x.power, 4) });
}

function lends(scene, asked, yes) {
  const { me, foes, friends, profile } = scene;
  const opens = OPENS[asked.feature];
  if (!affords(scene, opens)) return null;
  const cost = costOf(scene, opens);
  if (asked.feature === 'A Word') return asked.recommended ? yes : null;
  if (asked.feature === 'A Blow') {
    const foe = foes.find(({ id }) => id === asked.target);
    if (!foe || foe.down) return null;
    const does = { roll: 'none', damage: { dice: asked.expects ?? 0, flat: 0, types: [] }, range: 1000 };
    return worthOn(scene, does, foe) > cost ? yes : null;
  }
  const saved = asked.target === me.id ? me : friends.find(({ id }) => id === asked.target);
  if (!saved) return null;
  // Whoever is saved can pay a part of it, except on an account.
  const shared = saved !== me && !me.ledger.account ? 0.7 : 1;
  const care = saved === me ? 1 : 0.5 + 0.5 * profile.teamwork;
  return care * lossOf(saved, asked) > shared * cost ? yes : null;
}

/**
 * What to answer to a question about the subclass.
 * @returns {object | null | undefined} the option, null for none, undefined for another question
 */
export function ledgerAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice') return undefined;
  const { me } = scene;
  const { feature, amount = 0 } = asked;
  if (Object.hasOwn(OPENS, feature)) return me.ledger ? lends(scene, asked, ways[0]) : undefined;
  // Half of it, unless whoever was saved is badly hurt itself.
  if (feature === 'Sharing the price') return me.left - amount / 2 > 0.3 * me.max ? ways[0] : null;
  if (feature === 'Pact slot toward the price') {
    const less = Math.max(0, amount - 3 * me.ledger.each);
    return amount >= me.left || harm(scene, amount) - harm(scene, less) > price(scene, { pactSlot: true, level: 1 }) ? ways[0] : null;
  }
  // The engine puts first the fewest slots that keep it well on its feet, or else on its feet at all.
  if (feature === 'Pact slots toward the account') return asked.recommended ? ways[0] : null;
  return undefined;
}

/** How many rounds the enemies would last against its whole side. */
const roundsLeft = ({ standing, friends }) => {
  const power = friends.filter((x) => !x.down).reduce((sum, x) => sum + x.power, 0);
  return standing.reduce((sum, x) => sum + x.left, 0) / Math.max(1, power);
};

/**
 * What to do about its debts on its own turn: sell a dear one, pay a cheap one while there is a Bonus
 * Action for it, and close an account while it can still be paid.
 */
export function ledgerSteps(scene, { options, bonus = 0 }) {
  const { me, standing } = scene;
  const { ledger } = me;
  if (!ledger) return [];
  const steps = [];
  const all = (id) => options.filter(({ action }) => action.type === 'feature' && action.feature?.endsWith(`:${id}`));
  const { loan, each, account, slots, balance } = ledger;
  const slotCost = price(scene, { pactSlot: true, level: 1 });
  const goesOn = roundsLeft(scene) > 1.5;
  // Moving Hex comes before the attacks that it helps, and would take the Bonus Action every turn. What is
  // worth more than that comes first.
  const early = (value) => value > bonus && bonus > 0;

  if (loan) {
    const now = loan.die * each;
    const dear = harm(scene, now);
    for (const option of all('sell-the-debt')) {
      const foe = standing.find(({ id }) => id === option.target);
      if (!foe) continue;
      // What it does to the enemy already counts the chance that the save fails; so does being rid of the debt.
      const does = { roll: 'save', ability: 'cha', dc: ledger.dc, half: false, damage: { dice: now, flat: 0, types: ['force'] }, range: 60, limited: true };
      const value = worthOn(scene, does, foe) + 0.5 * dear - 0.4 * harm(scene, (6 - loan.die) * each);
      // A cheap debt is better paid, and the sale kept for a dear one.
      if (loan.die >= 4 || !goesOn) steps.push({ first: early(value), value, option, why: `to make ${foe.name} pay the debt` });
    }
    // Paid now it costs less than when it is called in at 6, but those Hit Points are gone sooner.
    const saves = 0.6 * harm(scene, (6 - loan.die) * each) + (goesOn ? FREE : 0);
    for (const [id, die, extra] of [['settle-up', loan.die, 0], ['settle-up-with-slot', Math.max(0, loan.die - 3), slotCost]]) {
      const cost = die * each;
      if (cost >= 0.5 * me.left || (extra && !slots)) continue;
      const value = saves - 0.4 * harm(scene, cost) - extra;
      for (const option of all(id)) steps.push({ first: early(value), value, option, why: 'to pay the Ledger-Keeper before it costs more' });
    }
  } else if (balance && !goesOn && balance < 0.4 * me.left) {
    // Without a balance it can borrow again. That can wait until the fight is nearly won.
    for (const option of all('settle-up')) steps.push({ value: 0.2, option, why: 'to pay toward the balance' });
  }

  if (account) {
    const owed = account.total * each;
    const least = Math.max(0, account.total - 3 * slots) * each;
    // Each turn adds interest, so it closes while paying still leaves it enough to fight on. When it no
    // longer would, it waits: those Hit Points are worth more in the fight than after it.
    const stands = me.left - least >= Math.max(0.4 * me.left, 0.25 * me.max);
    const wise = account.total > 0 && stands && (least + 2 * each >= 0.45 * me.left || (!goesOn && owed < me.left));
    const [close] = all('close-account');
    if (close && wise) steps.push({ first: true, value: harm(scene, 2 * each) + 0.1, option: close, why: 'to pay while it still can' });
  } else {
    // Several loans at once are for a long, hard fight, and for someone with Hit Points to pay with. While
    // it still has slots of its own to cast with, that can wait.
    const [open] = all('open-account');
    const hard = roundsLeft(scene) >= 3 && standing.length > 0;
    // An ordinary loan keeps the account shut, so it is opened before anything is borrowed, unless something
    // else wants the Bonus Action more.
    const value = 0.05 * TURNS * me.power + FREE - price(scene, { limited: true, share: 0.4 });
    if (open && hard && slots <= 1 && me.left > 0.6 * me.max) steps.push({ first: value > bonus, value, option: open, why: 'to borrow more than once in a hard fight' });
  }
  return steps;
}
