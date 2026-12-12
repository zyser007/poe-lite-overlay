// Weapon DPS as shown on the item, and what it would be at 20% quality.
// Pure maths on the copied text: no trade requests.

import type { ParsedItem } from "./parser";

export interface WeaponDps {
  aps: number;
  critChance?: number;
  quality: number;
  phys: number;
  ele: number;
  chaos: number;
  total: number;
  /** At 20% quality, when the item can still be improved (not corrupted / mirrored, has physical damage). */
  q20?: { phys: number; total: number };
}

export const MAX_QUALITY = 20;

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Sum of the weapon's local "X% increased Physical Damage" mods. Quality adds to the same
 * "increased" pool, so the Q20 value is phys * (100 + inc + 20) / (100 + inc + quality).
 */
export function localPhysIncrease(item: ParsedItem): number {
  let inc = 0;
  for (const m of item.modLines) {
    const hit = m.text.match(/^(\d+)(?:\([^)]*\))?% increased Physical Damage$/);
    if (hit) inc += Number(hit[1]);
  }
  return inc;
}

export function weaponDps(item: ParsedItem): WeaponDps | undefined {
  if (item.aps === undefined) return undefined;
  const phys = item.physDps ?? 0;
  const ele = item.eleDps ?? 0;
  const chaos = item.chaosDps ?? 0;
  if (phys + ele + chaos <= 0) return undefined;
  const quality = item.quality ?? 0;
  const out: WeaponDps = {
    aps: item.aps,
    ...(item.critChance !== undefined ? { critChance: item.critChance } : {}),
    quality,
    phys,
    ele,
    chaos,
    total: round1(phys + ele + chaos),
  };
  const locked = item.corrupted || item.modLines.some((m) => m.text === "Mirrored");
  if (phys > 0 && quality < MAX_QUALITY && !locked) {
    const inc = localPhysIncrease(item);
    const p20 = round1((phys * (100 + inc + MAX_QUALITY)) / (100 + inc + quality));
    out.q20 = { phys: p20, total: round1(p20 + ele + chaos) };
  }
  return out;
}
