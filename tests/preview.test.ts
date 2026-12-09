import { describe, expect, it } from "vitest";
import { previewOf, propertyText, rollOf, socketText, stripMarkup, type ListingItem } from "../src/preview";
import { listingsToRows, type Listing } from "../src/trade";

// Trimmed from real /api/trade/fetch answers (Covens, December 2026).
const RING: ListingItem = {
  fractured: true,
  name: "Behemoth Knot",
  typeLine: "Topaz Ring",
  baseType: "Topaz Ring",
  rarity: "Rare",
  ilvl: 85,
  identified: true,
  note: "~b/o 1 exalted",
  requirements: [{ name: "Level", values: [["64", 0]], displayMode: 0 }],
  implicitMods: [{ description: "+30% to Lightning Resistance", domain: "implicit", mods: [{}] }],
  explicitMods: [
    { description: "22% increased Damage", flags: { fractured: true }, domain: "fractured", mods: [{ name: "Leo's", tier: "P0" }] },
    { description: "+74 to maximum Life", domain: "explicit", mods: [{ name: "Robust", tier: "P3" }] },
    { description: "+33% to [PlayerItemRarity|Item Rarity]", domain: "explicit", mods: [{ name: "of Excavation", tier: "S1" }] },
    { description: "+14% to Fire and Chaos Resistances", flags: { crafted: true }, domain: "crafted", mods: [{ name: "of Craft", tier: "S0" }] },
  ],
  frameTypeId: "Rare",
};

const LENS: ListingItem = {
  name: "",
  typeLine: "Facetor's Lens",
  ilvl: 0,
  identified: true,
  note: "~b/o 45 chaos",
  properties: [{ name: "Stored Experience: {0}", values: [["102195879", 0]], displayMode: 3 }],
  explicitMods: [{ description: "Adds stored experience to a gem, up to its maximum level" }],
  frameTypeId: "Currency",
};

const SVALINN: ListingItem = {
  sockets: [
    { group: 0, sColour: "G" },
    { group: 0, sColour: "W" },
    { group: 1, sColour: "R" },
  ],
  name: "Svalinn",
  typeLine: "Girded Tower Shield",
  rarity: "Unique",
  ilvl: 85,
  identified: true,
  corrupted: true,
  properties: [
    { name: "Quality", values: [["+20%", 1]], displayMode: 0 },
    { name: "Chance to Block", values: [["23%", 0]], displayMode: 0 },
  ],
  requirements: [
    { name: "Level", values: [["51", 0]], displayMode: 0 },
    { name: "Str", values: [["123", 0]], displayMode: 1 },
  ],
  implicitMods: [{ description: "+18 to maximum Life" }],
  explicitMods: [{ description: "Chance to Block is Lucky" }],
  frameTypeId: "Unique",
};

describe("listing preview", () => {
  it("strips the trade site's markup", () => {
    expect(stripMarkup("+33% to [PlayerItemRarity|Item Rarity]")).toBe("+33% to Item Rarity");
    expect(stripMarkup("[AtlasDropScaling|Atlas Drops]")).toBe("Atlas Drops");
    expect(stripMarkup("Area is influenced by [Shaper]")).toBe("Area is influenced by Shaper");
  });

  it("formats properties, placeholders and value-first requirements", () => {
    expect(propertyText({ name: "Stored Experience: {0}", values: [["102195879", 0]], displayMode: 3 })).toBe("Stored Experience: 102195879");
    expect(propertyText({ name: "Quality", values: [["+20%", 1]], displayMode: 0 })).toBe("Quality: +20%");
    expect(propertyText({ name: "Str", values: [["123", 0]], displayMode: 1 })).toBe("123 Str");
    expect(propertyText({ name: "Map", values: [] })).toBe("Map");
  });

  it("a rare: two-line title, tiers, fractured and crafted mods told apart", () => {
    const p = previewOf(RING);
    expect(p.title).toEqual(["Behemoth Knot", "Topaz Ring"]);
    expect(p.rarity).toBe("rare");
    expect(p.requirements).toBe("Requires Level 64");
    expect(p.itemLevel).toBe(85);
    expect(p.blocks).toEqual([
      [{ text: "+30% to Lightning Resistance", kind: "implicit" }],
      [
        { text: "22% increased Damage", kind: "fractured", tier: "P0" },
        { text: "+74 to maximum Life", kind: "explicit", tier: "P3" },
        { text: "+33% to Item Rarity", kind: "explicit", tier: "S1" },
        { text: "+14% to Fire and Chaos Resistances", kind: "crafted", tier: "S0" },
      ],
    ]);
    expect(p.note).toBe("~b/o 1 exalted");
  });

  it("currency: one-line title, filled-in property, no item level 0", () => {
    const p = previewOf(LENS);
    expect(p.title).toEqual(["Facetor's Lens"]);
    expect(p.rarity).toBe("currency");
    expect(p.props).toEqual(["Stored Experience: 102195879"]);
    expect(p.itemLevel).toBeUndefined();
  });

  it("a unique: sockets, requirements, corrupted", () => {
    const p = previewOf(SVALINN);
    expect(p.sockets).toBe("G-W R");
    expect(socketText([])).toBeUndefined();
    expect(p.requirements).toBe("Requires Level 51, 123 Str");
    expect(p.corrupted).toBe(true);
    expect(p.blocks.map((b) => b.map((m) => m.text))).toEqual([["+18 to maximum Life"], ["Chance to Block is Lucky"]]);
  });

  it("roll % from the API's ranges, like the item's own mods", () => {
    // Real Svalinn / ring answers: one range per number, strings, summed over two affixes.
    expect(rollOf({ description: "+18 to maximum Life", mods: [{ magnitudes: [{ min: "10", max: "20" }] }] })).toBeCloseTo(0.8);
    expect(rollOf({ description: "+101 to Ward", mods: [{ magnitudes: [{ min: "100", max: "150" }] }] })).toBeCloseTo(0.02);
    expect(
      rollOf({
        description: "+33% to [PlayerItemRarity|Item Rarity]",
        mods: [
          { tier: "S1", magnitudes: [{ min: "21", max: "26" }] },
          { tier: "P4", magnitudes: [{ min: "8", max: "12" }] },
        ],
      }),
    ).toBeCloseTo((33 - 29) / (38 - 29));
    // Two numbers: the average of both.
    expect(rollOf({ description: "Adds 12 to 30 Fire Damage", mods: [{ magnitudes: [{ min: "10", max: "14" }, { min: "20", max: "30" }] }] })).toBeCloseTo(0.75);
    // "reduced" is stored negative.
    expect(rollOf({ description: "12% reduced Mana Cost", mods: [{ magnitudes: [{ min: "-10", max: "-15" }] }] })).toBeCloseTo(0.4);
    // Nothing rolls, no ranges (maps send ""), or numbers that don't line up: no %.
    expect(rollOf({ description: "-10% to maximum Chance to Block", mods: [{ magnitudes: [{ min: "-10", max: "-10" }] }] })).toBeUndefined();
    expect(rollOf({ description: "Monsters have 50% more Life", mods: [{ magnitudes: "" }] })).toBeUndefined();
    expect(rollOf({ description: "Chance to Block is Lucky", mods: [{ magnitudes: [] }] })).toBeUndefined();
    expect(rollOf("+18 to maximum Life")).toBeUndefined();
    // Shown on the line in the preview.
    const p = previewOf({ ...SVALINN, implicitMods: [{ description: "+18 to maximum Life", mods: [{ magnitudes: [{ min: "10", max: "20" }] }] }] });
    expect(p.blocks[0][0].roll).toBeCloseTo(0.8);
  });

  it("older answers: plain-string mods in their own lists", () => {
    const p = previewOf({ typeLine: "Ring", frameTypeId: "Rare", explicitMods: ["+1 to Strength"], craftedMods: ["+2 to Dexterity"], fracturedMods: ["+3 to Intelligence"] });
    expect(p.blocks[0].map((m) => m.kind)).toEqual(["fractured", "explicit", "crafted"]);
  });

  it("rows keep the listed item for the preview", () => {
    const listing: Listing = {
      id: "a",
      listing: { indexed: "2026-12-09T16:00:00Z", account: { name: "x#1" }, price: { type: "~b/o", amount: 45, currency: "chaos" } },
      item: LENS,
    };
    expect(listingsToRows([listing])[0].item).toBe(LENS);
  });
});
