// What a lasting effect does to whoever is under it, in a few words for the log: "Stagger" alone
// doesn't say that its target can't take Reactions. Only what matters while the fight goes on is
// told, and nothing that isn't in the effect itself.

const ROLLS = { attack: 'attack roll', save: 'saving throw', check: 'ability check' };
const ABILITIES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const listing = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const signed = (n) => (n < 0 ? `${n}` : `+${n}`);

/**
 * @param {object} modifier what the engine keeps for the effect
 * @returns {string|undefined} such as "Speed 0, no Reactions"
 */
export function meaningOf(modifier) {
  const m = modifier ?? {};
  const said = [];
  if (m.speed_zero) said.push('Speed 0');
  else if (m.speed) said.push(`${signed(m.speed)} feet of Speed`);
  if (m.speed_times) said.push(m.speed_times < 1 ? 'half Speed' : 'double Speed');
  if (m.no_fly) said.push("can't fly");
  if (m.ac) said.push(`${signed(m.ac)} AC`);
  if (m.sundered) said.push(`-${m.sundered} AC`);
  if (m.no_reactions) said.push('no Reactions');
  if (m.no_legendary) said.push('no Legendary Actions');
  if (m.no_bonus) said.push('no Bonus Action');
  if (m.no_spells) said.push("can't cast spells");
  if (m.one_attack) said.push('one attack at most');
  if (m.action_or_bonus) said.push('an action or a Bonus Action, not both');
  if (m.move_or_action) said.push('a move or an action, not both');
  const rolls = (m.rolls ?? []).map((roll) => `${m.abilities?.length && roll !== 'attack' ? `${listing(m.abilities.map((x) => ABILITIES[x]))} ` : ''}${ROLLS[roll]}${m.once ? '' : 's'}`);
  if (rolls.length && (m.mode || m.dice || m.bonus)) {
    const what = `${m.once ? `${m.against ? 'the' : 'its'} next ` : ''}${m.once ? rolls.join(' or ') : listing(rolls)}${m.against ? ' against it' : ''}`;
    const down = m.sign === 'subtract' || (!m.dice && m.bonus < 0);
    const amount = [m.dice, m.bonus ? Math.abs(m.bonus) : null].filter(Boolean).join(' + ');
    said.push(m.mode ? `${m.mode === 'advantage' ? 'Advantage' : 'Disadvantage'} on ${what}` : `${down ? '-' : '+'}${amount} on ${what}`);
  }
  if (m.concentration_saves) said.push(`${m.concentration_saves === 'advantage' ? 'Advantage' : 'Disadvantage'} on saves to keep Concentration`);
  if (m.concentration_dc) said.push(`+${m.concentration_dc} to the DC to keep Concentration`);
  if (m.resists?.length) said.push(m.resists.includes('all') ? 'Resistance to all damage' : `Resistance to ${listing(m.resists)} damage`);
  if (m.weapon_damage) said.push(`+${m.weapon_damage.dice} ${m.weapon_damage.type} damage with weapons`);
  if (m.melee_damage) said.push(`+${m.melee_damage.dice} ${m.melee_damage.type} damage in melee`);
  return said.length ? said.join(', ') : undefined;
}
