// The id each member of a setup has in the fight, as createFight gives them: "tough-1" and
// "tough-2" when there are several, or just "tough".

/** @returns {Map<object, string>} the id of each member */
export function idsIn({ sides }) {
  const all = sides.flatMap(({ members }) => members);
  const count = {};
  return new Map(all.map((member) => {
    const { use } = member;
    count[use] = (count[use] ?? 0) + 1;
    return [member, all.filter((x) => x.use === use).length > 1 ? `${use}-${count[use]}` : use];
  }));
}
