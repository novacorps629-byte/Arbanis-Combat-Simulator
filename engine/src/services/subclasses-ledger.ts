/**
 * The Ledger-Keeper Patron, a Warlock subclass of Allen's own (our addition), from his outline as
 * saved on 29 December 2026: On Credit, Stand Surety, Sell the Debt and Open Account. What is owed
 * after a fight is kept in the character's state (`debt`), and what only matters during one on the
 * combatant (`ledger`). `subclasses.ts` passes these on to `encounter.ts`.
 */

import type { SpellDef } from "../models/content";
import type { Encounter, EncounterCombatant } from "../models/encounter";
import type { CharacterState, Debt } from "../models/state";
import { type Combatant, decision, type DecisionAbout } from "../rules/combatant";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import type { computePlaySheet } from "./play";
import type { SubclassTools } from "./subclasses";
import { isWarlocks } from "./subclasses-fifth";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;
type Sheet = ReturnType<typeof computePlaySheet>;
type Loan = NonNullable<Debt["loan"]>["kind"];

/** What each loan opens at, and its name. */
export const LOANS: Readonly<Record<Loan, { opens: number; name: string }>> = {
  blow: { opens: 1, name: "A Blow" },
  word: { opens: 1, name: "A Word" },
  spell: { opens: 3, name: "A Spell" },
  reprieve: { opens: 4, name: "A Reprieve" },
};
/** What a Pact Magic slot takes off a die, or off the total of an account. */
const DISCOUNT = 3;
const HIGHEST = 6;
/** "for up to 1 minute". */
const ROUNDS = 10;
const FEET = 60;

export interface LedgerTools {
  /** Whether nobody keeps what happens now. */
  readonly trial: boolean;
  debtOf(c: C): Debt | null;
  /** What stops it from dropping to 0 Hit Points, once: it has 1 left (Death Ward). */
  wards(c: C): { label: string; end: () => void } | null;
}

/** Whose turn it is, in which round: "you can't do this on the turn you borrowed". */
const turnOf = (e: Encounter): string => `${e.round}:${e.order[e.turn] ?? ""}`;

/** Whether a loan that comes back with a rest can still be taken. */
const left = ({ play }: Pick<Sheet, "play">, id: "a-reprieve" | "a-spell"): boolean =>
  play.uses.some(({ key, spent, max }) => key.endsWith(`:${id}`) && spent < max);

/** Whether the Ledger-Keeper lends it this now. */
export function lends(
  e: Encounter,
  c: C,
  sheet: Pick<Sheet, "rules" | "play" | "proficiency_bonus">,
  debt: Debt | null | undefined,
  kind: Loan,
): boolean {
  const { rules, play, proficiency_bonus: bonus } = sheet;
  if (e.round === 0 || !rules.includes(kind === "reprieve" ? "stand_surety" : "on_credit"))
    return false;
  if (debt?.loan || debt?.balance) return false;
  // "Once you take this loan, you can't take it again until you finish a Short or Long Rest", also
  // with an open account.
  if (kind === "reprieve" && !left(sheet, "a-reprieve")) return false;
  const account = c.ledger?.account;
  if (account) {
    const total = account.total + LOANS[kind].opens;
    // The credit limit: the total times the Proficiency Bonus can't exceed half the Hit Point maximum (D271).
    return c.ledger?.borrowed !== turnOf(e) && 2 * total * bonus <= play.hp.max;
  }
  return kind !== "spell" || left(sheet, "a-spell");
}

/** The level A Spell casts this one at, or `null` when it can't be borrowed for. */
export function lendsSpell(
  e: Encounter,
  c: C,
  sheet: Sheet,
  debt: Debt | null | undefined,
  spell: Pick<SpellDef, "id" | "level">,
): number | null {
  const pact = sheet.play.pact_magic;
  if (!pact || spell.level < 1 || spell.level > pact.slot_level) return null;
  return isWarlocks(sheet, spell.id) && lends(e, c, sheet, debt, "spell") ? pact.slot_level : null;
}

/** What a debt that waits comes to: a loan that was open when the fight ended is called in. */
export function calledIn(state: Pick<CharacterState, "debt" | "dead">): Debt | null {
  const { debt, dead } = state;
  if (!debt?.loan) return debt ?? null;
  const { called: _, waits: __, ...loan } = debt.loan;
  // "If you die with a loan open, it waits. If you return to life, it is called in."
  return {
    ...debt,
    loan: dead ? { ...loan, waits: true } : { ...loan, die: HIGHEST, called: true },
  };
}

export function ledgerSubclass(tools: SubclassTools, kit: SubclassKit) {
  const { e, rng } = tools;
  const { knows, apart, up, ask, fails } = kit;

  const find = (id: string | null | undefined): C | undefined =>
    e.combatants.find((x) => x.id === id);
  const bonusOf = (c: C): number => tools.view(c.id).proficiency_bonus;
  const hpOf = (c: C): number => tools.view(c.id).hp;
  const slotsOf = (c: C): number => {
    const pact = tools.sheetOf(c)?.play.pact_magic;
    return pact ? Math.max(0, pact.slots - pact.spent) : 0;
  };
  /** The Hit Points lost since the last thing that was told. */
  let lost: { id: string; from: number; to: number }[] = [];
  const tell = (c: C, does: string): void => {
    tools.notes.push(message("subclass.ledger", { name: c.name, does }));
    rng.note?.({ kind: "ledger", by: c.id, dice: [], does, paid: lost });
    lost = [];
  };
  const owe = (c: C, debt: Debt | null): void =>
    tools.play(c, { type: "set_debt", debt: debt?.loan || debt?.balance ? debt : null });
  const canBorrow = (c: C, kind: Loan): boolean => {
    const sheet = c.character === null ? null : tools.sheetOf(c);
    return !!sheet && lends(e, c, sheet, tools.debtOf(c), kind);
  };
  /** Whether it would have the Hit Points for a loan at this number now, with some to spare. */
  const easy = (c: C, die: number): boolean =>
    die * bonusOf(c) <= (tools.view(c.id).max_hp ?? 0) / 4 && die * bonusOf(c) * 2 < hpOf(c);
  const question = (c: C, loan: Loan, wise: boolean, about: Partial<DecisionAbout>): boolean => {
    const feature = LOANS[loan].name;
    const on = find(about.target)?.name ?? "none";
    return tools.decide(
      decision(
        "feature_choice",
        tools.view(c.id),
        message("decision.feature", { name: c.name, feature, target: on }),
        wise,
        {
          about: {
            moment: "attack_rolled",
            by: c.id,
            target: null,
            feature,
            ...about,
          },
        },
      ),
    );
  };

  // --- borrowing --------------------------------------------------------------------------------
  const borrow = (c: C, kind: Loan, saved?: C): void => {
    const { opens, name } = LOANS[kind];
    const account = c.ledger?.account;
    c.ledger = { ...c.ledger, borrowed: turnOf(e) };
    if (account) {
      account.total += opens;
      c.ledger.account = account;
      tell(c, `borrows ${name} on the open account, which stands at ${account.total}`);
      return;
    }
    const loan = { kind, die: opens, ...(saved && saved !== c ? { saved: saved.id } : {}) };
    owe(c, { loan });
    tell(c, `borrows ${name} from the Ledger-Keeper: the die shows ${opens}`);
  };

  /** A Blow: an attack roll that misses hits instead. `expects` is its damage on average. */
  const blow = (
    attacker: Combatant,
    target: Combatant,
    total: number,
    d20: number,
    expects: number,
  ): boolean => {
    const c = find(attacker.id);
    if (!c || tools.trial || d20 === 1 || !canBorrow(c, "blow")) return false;
    const t = find(target.id);
    const wise = !!t && !tools.allied(t.id, c) && expects >= 2 * bonusOf(c) && easy(c, 3);
    const about = { target: target.id ?? null, total, expects: Math.floor(expects) };
    if (!question(c, "blow", wise, about)) return false;
    borrow(c, "blow");
    return true;
  };

  /** A Word: 1d10 on an ability check that fails, owed either way. */
  const word = (roller: Combatant, total: number, dc: number): number => {
    const c = find(roller.id);
    if (!c || tools.trial || !canBorrow(c, "word")) return 0;
    const wise = dc - total <= 5 && easy(c, 3);
    const about = { moment: "check_rolled", total } as const;
    if (!question(c, "word", wise, about)) return 0;
    borrow(c, "word");
    const rolled = rng.int(1, 10);
    rng.note?.({ kind: "bonus_die", by: c.id, dice: [rolled], total: rolled, why: "A Word" });
    return rolled;
  };

  /** A Spell: at the level it is cast, without a slot. Refuses when it can't be. */
  const spell = (c: C, x: SpellDef, level: number | undefined, pact: boolean): void => {
    const sheet = tools.sheetOf(c);
    const at = sheet && lendsSpell(e, c, sheet, tools.debtOf(c), x);
    if (!at || !pact || level !== at)
      tools.fail(message("refusal.no_loan", { name: c.name, loan: "A Spell" }));
    if (!c.ledger?.account) {
      const use = sheet?.play.uses.find((u) => u.key.endsWith(":a-spell"));
      if (use) tools.play(c, { type: "use", key: use.key });
    }
    borrow(c, "spell");
  };

  /** A Reprieve: a Reaction that turns a failed save into a success. */
  const reprieve = (
    roller: Combatant,
    total: number,
    how: { against?: readonly string[]; deals?: number; why?: string } = {},
  ): string | null => {
    const t = find(roller.id);
    if (!t || tools.trial || e.round === 0) return null;
    for (const c of [t, ...e.combatants.filter((x) => x !== t)]) {
      if (c.character === null || !up(c) || !tools.hasReaction(c)) continue;
      if (c !== t && (!tools.allied(t.id, c) || apart(c, t) > FEET || !tools.sees(c, t))) continue;
      if (!canBorrow(c, "reprieve")) continue;
      const about = {
        moment: "save_rolled",
        target: t.id,
        total,
        ...(how.against ? { against: how.against } : {}),
        ...(how.deals === undefined ? {} : { deals: how.deals }),
        ...(how.why ? { spell: how.why } : {}),
      } as const;
      const wise = easy(c, 5) && (!!how.against?.length || (how.deals ?? 0) >= 5 * bonusOf(c));
      if (!question(c, "reprieve", wise, about)) continue;
      c.used.reaction = true;
      const use = tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(":a-reprieve"));
      if (use) tools.play(c, { type: "use", key: use.key });
      borrow(c, "reprieve", t);
      return LOANS.reprieve.name;
    }
    return null;
  };

  // --- paying -----------------------------------------------------------------------------------
  /** "You lose these Hit Points; you don't take damage." Never the last one. */
  const loses = (c: C, amount: number): void => {
    if (amount <= 0) return;
    const from = hpOf(c);
    const left = from - amount;
    lost.push({ id: c.id, from, to: left });
    if (c.character === null) c.hp = left;
    else tools.play(c, { type: "set_hp", current: left });
  };
  /** How much whoever was saved can put toward the price of A Reprieve. */
  const helper = (c: C, debt: Debt): { by: C; most: number } | null => {
    const by = debt.loan?.kind === "reprieve" ? find(debt.loan.saved) : undefined;
    if (!by || by === c || !up(by) || by.away || apart(c, by) > FEET) return null;
    return { by, most: hpOf(by) - 1 };
  };
  const priceOf = (c: C, die: number, slot: boolean): number =>
    Math.max(0, die - (slot ? DISCOUNT : 0)) * bonusOf(c);
  /** Whether a loan can be paid in full now, alone or with whoever was saved. */
  const canPay = (c: C, debt: Debt, slot: boolean): boolean => {
    if (!debt.loan || (slot && !slotsOf(c))) return false;
    const hp = hpOf(c);
    return hp > 0 && priceOf(c, debt.loan.die, slot) <= hp - 1 + (helper(c, debt)?.most ?? 0);
  };
  /** Pays the loan at once and closes it. False when whoever was saved doesn't help enough. */
  const pays = (c: C, debt: Debt, slot: boolean): boolean => {
    if (!debt.loan) return false;
    const price = priceOf(c, debt.loan.die, slot);
    const help = price > 0 ? helper(c, debt) : null;
    const needed = Math.max(0, price - (hpOf(c) - 1));
    let share = 0;
    if (help && help.most > 0) {
      const most = Math.min(price, help.most);
      const half = Math.min(most, Math.max(needed, Math.floor(price / 2)));
      const ways = [...new Set([half, most, needed])].filter((x) => x > 0);
      const picked = ask(
        help.by,
        "Sharing the price",
        c,
        true,
        ways.map((x) => ({ id: String(x), label: `${x} of ${price} Hit Points` })),
        "attack_hits",
        { amount: price },
      );
      share = Number(picked ?? 0);
    }
    if (share < needed) {
      tell(c, "can't pay the full price, so nothing is paid");
      return false;
    }
    if (slot) tools.play(c, { type: "spend_pact_slot" });
    loses(c, price - share);
    if (help) loses(help.by, share);
    owe(c, null);
    const with_slot = slot ? " and a Pact Magic slot" : "";
    const helped = share && help ? ` (${share} of them from ${help.by.name})` : "";
    tell(c, `pays ${price} Hit Points${helped}${with_slot} and closes the loan`);
    return true;
  };
  /** Pays toward the outstanding balance of an account. */
  const paysOff = (c: C, balance: number, amount: number, slot: boolean): void => {
    const less = slot ? Math.min(balance, DISCOUNT * bonusOf(c)) : 0;
    if (slot) tools.play(c, { type: "spend_pact_slot" });
    loses(c, amount);
    const left = balance - less - amount;
    owe(c, left > 0 ? { balance: left } : null);
    const how = `${amount} Hit Points${slot ? " and a Pact Magic slot" : ""}`;
    tell(c, `pays ${how} toward the balance${left > 0 ? `: ${left} left` : " and is out of debt"}`);
  };
  /** "The Keeper tries to collect a called-in loan once in each combat." */
  const collects = (c: C): void => {
    const debt = tools.debtOf(c);
    if (!debt || (!debt.balance && !debt.loan?.called)) return;
    const hp = hpOf(c);
    const { balance = 0 } = debt;
    const plain = balance ? hp > balance : canPay(c, debt, false);
    const reduced = Math.max(0, balance - DISCOUNT * bonusOf(c));
    const cheaper = slotsOf(c) > 0 && (balance ? hp > reduced : canPay(c, debt, true));
    const price = balance || priceOf(c, debt.loan?.die ?? 0, false);
    const slot =
      cheaper &&
      !!ask(c, "Pact slot toward the price", null, !plain || 3 * price > hp, undefined, undefined, {
        amount: price,
      });
    if (!slot && !plain) tell(c, "can't pay the Ledger-Keeper, who takes nothing");
    else if (balance) paysOff(c, balance, slot ? reduced : balance, slot);
    else pays(c, debt, slot);
  };

  // --- Open Account -----------------------------------------------------------------------------
  const closes = (c: C, why: string): void => {
    const account = c.ledger?.account;
    if (!account) return;
    delete c.ledger?.account;
    tell(c, `closes the account at ${account.total}, because ${why}`);
    const { total } = account;
    if (!total) return;
    const bonus = bonusOf(c);
    const dead = tools.isDead(c);
    const hp = dead ? 0 : hpOf(c);
    const most = dead ? 0 : Math.min(slotsOf(c), Math.ceil(total / DISCOUNT));
    const after = (n: number): number => Math.max(0, total - DISCOUNT * n) * bonus;
    let slots = 0;
    if (most) {
      const counts = Array.from({ length: most + 1 }, (_, n) => n);
      const max = tools.view(c.id).max_hp ?? hp;
      const wise =
        counts.find((n) => hp - after(n) > max / 2) ??
        counts.find((n) => hp > after(n)) ??
        most;
      const ways = [wise, ...counts.filter((n) => n !== wise)].filter((n) => n > 0);
      const picked = ask(
        c,
        "Pact slots toward the account",
        null,
        wise > 0,
        ways.map((n) => ({ id: String(n), label: `${n}, which leaves ${after(n)} Hit Points` })),
        "attack_hits",
        { amount: total * bonus },
      );
      slots = Number(picked ?? 0);
    }
    for (let i = 0; i < slots; i++) tools.play(c, { type: "spend_pact_slot" });
    const price = after(slots);
    const spent = slots ? ` and ${slots} Pact Magic slot${slots > 1 ? "s" : ""}` : "";
    let paid = Math.min(price, hp);
    if (price && price < hp) loses(c, price);
    else if (price && hp) {
      const ward = tools.wards(c);
      if (ward) {
        // "the target instead drops to 1 Hit Point": that one isn't lost.
        paid = hp - 1;
        loses(c, paid);
        ward.end();
        tell(c, `stays up with 1 Hit Point (${ward.label})`);
      } else {
        // Not damage: Temporary Hit Points take none of it, and no more than its last goes.
        const { temp_hp: temp } = tools.view(c.id);
        if (temp) tools.play(c, { type: "set_temp_hp", amount: 0, replace: true });
        tools.play(c, { type: "damage", amount: hp });
        lost.push({ id: c.id, from: hp, to: 0 });
        if (temp) tools.play(c, { type: "set_temp_hp", amount: temp });
      }
    }
    const left = price - paid;
    if (left) owe(c, { balance: left });
    tell(c, `pays ${paid} Hit Points${spent}${left ? `, and still owes ${left}` : ""}`);
  };

  // --- features used in a turn ------------------------------------------------------------------
  const settles = (c: C, f: FeatureActionLine, slot: boolean, amount?: number): void => {
    const debt = tools.debtOf(c);
    const nothing = () => tools.fail(message("refusal.nothing_owed", { name: c.name }));
    const short = () => tools.fail(message("refusal.cant_pay", { name: c.name, feature: f.name }));
    if (slot && !slotsOf(c)) short();
    if (debt?.balance) {
      const rest = Math.max(0, debt.balance - (slot ? DISCOUNT * bonusOf(c) : 0));
      const most = Math.min(rest, hpOf(c) - 1);
      const hp = amount ?? most;
      if (hp > most || (!hp && !slot)) short();
      paysOff(c, debt.balance, hp, slot);
      return;
    }
    if (!debt?.loan) return nothing();
    if (c.ledger?.borrowed === turnOf(e))
      tools.fail(message("refusal.borrowed_now", { name: c.name, feature: f.name }));
    if (!canPay(c, debt, slot)) short();
    pays(c, debt, slot);
  };
  const sells = (c: C, t: C, f: FeatureActionLine): void => {
    const debt = tools.debtOf(c);
    if (!debt?.loan) return tools.fail(message("refusal.nothing_owed", { name: c.name }));
    if (c.ledger?.borrowed === turnOf(e))
      tools.fail(message("refusal.borrowed_now", { name: c.name, feature: f.name }));
    if (t === c || tools.allied(t.id, c))
      tools.fail(message("refusal.not_an_enemy", { feature: f.name }));
    const dc = tools.sheetOf(c)?.spellcasting.find((x) => x.list === "warlock")?.save_dc ?? 10;
    const { loan } = debt;
    const amount = priceOf(c, loan.die, false);
    if (!fails(c, t, "cha", dc, f.name)) {
      owe(c, { loan: { ...loan, die: HIGHEST } });
      tell(c, `can't sell the debt: the die shows ${HIGHEST}`);
      return;
    }
    tell(c, `sells the debt to ${t.name} and closes the loan`);
    owe(c, null);
    tools.hurt(c, t, [{ amount, type: "force" }], f.name);
  };
  const feature = (c: C, t: C, f: FeatureActionLine, amount: number | undefined): boolean => {
    if (f.subclass === "settle_up") settles(c, f, false, amount);
    else if (f.subclass === "settle_up_with_slot") settles(c, f, true, amount);
    else if (f.subclass === "sell_the_debt") sells(c, t, f);
    else if (f.subclass === "open_account") {
      const debt = tools.debtOf(c);
      if (e.round === 0 || debt?.loan || debt?.balance || c.ledger?.account)
        tools.fail(message("refusal.no_account", { name: c.name }));
      // One loan "on any individual turn" goes for those while it is open.
      const { borrowed: _, ...rest } = c.ledger ?? {};
      c.ledger = { ...rest, account: { total: 0, left: ROUNDS } };
      tell(c, "opens an account with the Ledger-Keeper");
    } else if (f.subclass === "close_account") {
      if (!c.ledger?.account) tools.fail(message("refusal.no_open_account", { name: c.name }));
      closes(c, "it wants to");
    } else return false;
    return true;
  };

  // --- as time goes by --------------------------------------------------------------------------
  /** A loan that waited for its dead borrower is called in once it lives again. */
  const wakes = (c: C): void => {
    const debt = tools.debtOf(c);
    if (!debt?.loan) return;
    const dead = tools.isDead(c);
    if (dead === !!debt.loan.waits) return;
    owe(c, calledIn({ debt, dead }));
    if (!dead) tell(c, "lives again, and the loan is called in");
  };
  const turnBegins = (c: C): void => {
    if (c.character === null || !knows(c, "on_credit")) return;
    wakes(c);
    if (tools.isDead(c)) return;
    const account = c.ledger?.account;
    if (account) {
      account.left -= 1;
      if (account.left <= 0) closes(c, "the minute is over");
      else if (account.total > 0) {
        account.total += 1;
        tell(c, `owes more on the account: ${account.total}`);
      }
    }
    const debt = tools.debtOf(c);
    if (debt?.loan && !debt.loan.called && debt.loan.die < HIGHEST) {
      const die = debt.loan.die + 1;
      owe(c, { loan: { ...debt.loan, die } });
      tell(c, `owes more interest: the die shows ${die}`);
    }
    if (c.ledger?.collected) return;
    c.ledger = { ...c.ledger, collected: true };
    if (!account) collects(c);
  };
  /** After each action. True when an account has closed, which can take its last Hit Point. */
  const settle = (): boolean => {
    let changed = false;
    for (const c of e.combatants) {
      if (c.character === null) continue;
      wakes(c);
      if (!c.ledger?.account) continue;
      const dead = tools.isDead(c);
      if (!dead && hpOf(c) > 0 && !tools.conditionsOf(c).has("incapacitated")) continue;
      closes(c, dead ? "it is dead" : "it is Incapacitated");
      changed = true;
    }
    return changed;
  };
  /** The fight is over for `c`: its account closes, and a loan that is still open is called in. */
  const ends = (c: C): void => {
    if (c.character === null) return;
    if (c.ledger?.account) closes(c, "the fight is over");
    delete c.ledger;
    const debt = tools.debtOf(c);
    if (!debt?.loan || debt.loan.called) return;
    owe(c, calledIn({ debt, dead: tools.isDead(c) }));
    if (!tools.isDead(c)) tell(c, `hasn't paid, and the loan is called in at ${HIGHEST}`);
  };

  return { blow, ends, feature, reprieve, settle, spell, turnBegins, word };
}
