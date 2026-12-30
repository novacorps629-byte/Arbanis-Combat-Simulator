// Hellish Rebuke (SRD 5.2.1 page 140): "Reaction, which you take in response to taking damage from
// a creature that you can see within 60 feet of yourself." The attacker makes a Dexterity saving
// throw, taking 2d10 Fire damage (+1d10 per slot level above 1) on a failed save, or half on a
// successful one.
//
// Listens to the `hurt { who, by }` moment raised by retaliation.js whenever a creature takes
// damage from an enemy.

import * as engine from '../../engine/dist/index.js';
import { around, engineCheck, isDown, memberOf, viewOf } from '../rules/fight.js';
import { addReaction } from '../rules/moments.js';
import { feetBetween, spaceOf } from '../rules/movement.js';
import { canReact, canSee, isCharmedBy } from '../rules/senses.js';

const dcOf = (state, who) => {
  const { spellcasting } = viewOf(state, who);
  return (spellcasting.find(({ list }) => list === 'warlock') ?? spellcasting[0])?.save_dc ?? 10;
};

function answers(state, who, { by }) {
  const [me, them] = [memberOf(state, who), memberOf(state, by)];
  if (!me || me.character === null || !them?.position || !me.position || isDown(state, me) || isDown(state, them)) return [];
  if (isCharmedBy(state, who, by) || !canReact(state, who) || !canSee(state, who, by)) return [];
  if (feetBetween(state, spaceOf(state, who), spaceOf(state, by)) > 60) return [];
  const { build, state: now } = state.characters[me.character];
  const sheet = engine.computePlaySheet(build, now, around(state).catalog);
  if (!sheet.spells.some((s) => s.id === 'hellish-rebuke')) return [];
  const { slot_levels: levels, pact_slot: pact } = engine.spellSlots(1, sheet.play);
  const options = [];
  if (pact !== null) {
    const action = { type: 'cast', id: who, spell: 'hellish-rebuke', targets: [by], slot_level: pact, pact: true };
    if (!engineCheck(state, action).length) {
      options.push({
        id: `hellish-rebuke:pact:${pact}`,
        label: `Hellish Rebuke (level ${pact} Pact slot) at ${them.name}`,
        slot: pact,
        pact: true,
        action,
      });
    }
  }
  // Without a slot, A Spell of the Ledger-Keeper.
  const lent = pact === null && !levels.length ? engine.lendsSpell(state.encounter, me, sheet, now.debt, around(state).catalog.spells['hellish-rebuke']) : null;
  if (lent !== null) {
    const action = { type: 'cast', id: who, spell: 'hellish-rebuke', targets: [by], slot_level: lent, pact: true, loan: true };
    if (!engineCheck(state, action).length) {
      options.push({ id: `hellish-rebuke:loan:${lent}`, label: `Hellish Rebuke (level ${lent}, borrowed) at ${them.name}`, slot: lent, pact: true, loan: true, action });
    }
  }
  for (const level of levels) {
    const action = { type: 'cast', id: who, spell: 'hellish-rebuke', targets: [by], slot_level: level };
    if (!engineCheck(state, action).length) {
      options.push({
        id: `hellish-rebuke:${level}`,
        label: `Hellish Rebuke (level ${level}) at ${them.name}`,
        slot: level,
        pact: false,
        action,
      });
    }
  }
  return options;
}

addReaction({
  id: 'hellish-rebuke',
  moment: 'hurt',
  choices: (state, who, moment) => (who !== moment.who ? [] : answers(state, who, moment).map(({ id, label, slot, pact, loan }) => ({
    id, label, target: moment.by, slot, pact, ...(loan ? { loan } : {}), dc: dcOf(state, who),
  }))),
  take: (work, who, moment, choice) => {
    const picked = answers(work.state, who, moment).find(({ id }) => id === choice);
    if (picked) work.act(picked.action);
  },
});
