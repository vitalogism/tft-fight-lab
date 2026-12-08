import type { GameData } from "../data/schema";
import type { BoardPayload } from "../engine/types";

export interface TraitTally {
  id: number;
  name: string;
  count: number;
  breakpoints: number[];
  /** Index of the active breakpoint, -1 when below the first. */
  tier: number;
  active: boolean;
  unique: boolean;
}

/** Trait counts the way the client shows them: one per distinct champion, plus emblems. */
export function tallyTraits(board: BoardPayload, data: GameData): TraitTally[] {
  const counts = new Map<number, number>();
  const seen = new Set<number>();
  const bump = (id: number) => counts.set(id, (counts.get(id) ?? 0) + 1);

  for (const unit of board.units) {
    const champ = data.champions.get(unit.champion_id);
    if (!champ) continue;
    const own = new Set(champ.traits);
    if (!seen.has(champ.id)) {
      seen.add(champ.id);
      champ.traits.forEach(bump);
    }
    for (const itemId of unit.items) {
      const granted = data.items.get(itemId)?.grants_trait;
      if (granted != null && !own.has(granted)) {
        own.add(granted);
        bump(granted);
      }
    }
  }

  const out: TraitTally[] = [];
  for (const [id, count] of counts) {
    const trait = data.traits.get(id);
    if (!trait) continue;
    let tier = -1;
    trait.breakpoints.forEach((bp, i) => {
      if (count >= bp) tier = i;
    });
    out.push({ id, name: trait.name, count, breakpoints: trait.breakpoints, tier, active: tier >= 0, unique: trait.unique });
  }
  return out.sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      Number(a.unique) - Number(b.unique) ||
      b.tier - a.tier ||
      b.count - a.count ||
      a.name.localeCompare(b.name),
  );
}
