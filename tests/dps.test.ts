import { describe, expect, it } from "vitest";
import { parseItemText } from "../src/parser";
import { localPhysIncrease, weaponDps } from "../src/dps";

const SWORD = `Item Class: One Hand Swords
Rarity: Rare
Doom Edge
Jewelled Foil
--------
One Hand Sword
Quality: +10% (augmented)
Physical Damage: 60-110 (augmented)
Elemental Damage: 10-20 (augmented)
Chaos Damage: 5-15 (augmented)
Critical Strike Chance: 5.50%
Attacks per Second: 1.60
--------
Requirements:
Level: 68
Dex: 212
--------
Item Level: 84
--------
+25% to Global Critical Strike Multiplier (implicit)
--------
100% increased Physical Damage
Adds 10 to 20 Cold Damage
`;

describe("weapon DPS", () => {
  it("reads APS, crit and chaos damage from the copy", () => {
    const item = parseItemText(SWORD, "poe1")!;
    expect(item.aps).toBe(1.6);
    expect(item.critChance).toBe(5.5);
    expect(item.physDps).toBe(136);
    expect(item.eleDps).toBe(24);
    expect(item.chaosDps).toBe(16);
    expect(localPhysIncrease(item)).toBe(100);
  });

  it("works out DPS at 20% quality through the shared increased pool", () => {
    const d = weaponDps(parseItemText(SWORD, "poe1")!)!;
    expect(d.total).toBe(176);
    // 136 * (100 + 100 + 20) / (100 + 100 + 10)
    expect(d.q20).toEqual({ phys: 142.5, total: 182.5 });
  });

  it("skips Q20 for corrupted weapons and ones already at 20%", () => {
    expect(weaponDps(parseItemText(SWORD + "--------\nCorrupted\n", "poe1")!)!.q20).toBeUndefined();
    const q20 = SWORD.replace("Quality: +10%", "Quality: +20%");
    expect(weaponDps(parseItemText(q20, "poe1")!)!.q20).toBeUndefined();
  });

  it("is undefined for non-weapons", () => {
    const ring = `Item Class: Rings\nRarity: Rare\nStorm Loop\nAmethyst Ring\n--------\nItem Level: 84\n--------\n+30 to maximum Life\n`;
    expect(weaponDps(parseItemText(ring, "poe1")!)).toBeUndefined();
  });
});
