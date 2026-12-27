import { describe, expect, it } from "vitest";
import { cdnImage, loadRates, ninjaExchangePrice, ninjaUniqueIcons, ninjaUniquePrice, pickPair, type Getter } from "../src/ninja";
import { indexStatics } from "../src/api";
import { parseItemText, parseModHeader, stripRanges, type ParsedItem } from "../src/parser";
import { wikiDropEnabled, wikiUniquesUrl } from "../src/wiki";
import { RateLimiter, RateLimitedError, parseRestriction, parseRules } from "../src/ratelimit";
import {
  broadMin,
  buildBaseTypeIndex,
  buildPseudoMods,
  buildStatIndex,
  fuzzyKey,
  statFilterFor,
  computePseudo,
  matchMods,
  resolveBaseType,
  resolveTradeType,
  suggestMin,
  PSEUDO,
  type StatsApiResponse,
} from "../src/stats";
import {
  alternateValue,
  applyMode,
  estimate,
  buildExchangeQuery,
  buildQuery,
  createSearchState,
  ENDPOINTS,
  exchangePayOptions,
  exchangeToRows,
  PRICE_OPTIONS,
  formatValue,
  listingsToRows,
  medianBase,
  toBase,
  type ExchangeResponse,
  type Listing,
  type Rates,
} from "../src/trade";
import * as S from "./samples";

// A small slice shaped like /api/trade/data/stats.
const STATS: StatsApiResponse = {
  result: [
    {
      label: "Explicit",
      entries: [
        { id: "explicit.stat_3299347043", text: "+# to maximum Life", type: "explicit" },
        { id: "explicit.stat_3372524247", text: "+#% to Fire Resistance", type: "explicit" },
        { id: "explicit.stat_4220027924", text: "+#% to Cold Resistance", type: "explicit" },
        { id: "explicit.stat_2923486259", text: "+#% to Chaos Resistance", type: "explicit" },
        { id: "explicit.stat_2866361420", text: "#% increased Armour", type: "explicit" },
        { id: "explicit.stat_1062208444", text: "#% increased Armour (Local)", type: "explicit" },
        { id: "explicit.stat_2250533757", text: "#% increased Movement Speed", type: "explicit" },
        { id: "explicit.stat_3917489142", text: "#% increased Rarity of Items found", type: "explicit" },
        { id: "explicit.stat_1940865751", text: "Adds # to # Physical Damage (Local)", type: "explicit" },
        { id: "explicit.stat_960081730", text: "Adds # to # Physical Damage", type: "explicit" },
        { id: "explicit.stat_3032590688", text: "Adds # to # Physical Damage to Attacks", type: "explicit" },
        { id: "explicit.stat_210067635", text: "#% increased Attack Speed (Local)", type: "explicit" },
        { id: "explicit.stat_681332047", text: "#% increased Attack Speed", type: "explicit" },
        { id: "explicit.stat_4080418644", text: "+# to Strength", type: "explicit" },
        { id: "explicit.stat_1", text: "Line one #\nLine two #", type: "explicit" },
      ],
    },
    {
      label: "Implicit",
      entries: [
        { id: "implicit.stat_2901986750", text: "+#% to all Elemental Resistances", type: "implicit" },
        { id: "implicit.stat_4220027924", text: "+#% to Cold Resistance", type: "implicit" },
        { id: "implicit.stat_2923486259", text: "+#% to Chaos Resistance", type: "implicit" },
        { id: "implicit.stat_1792283443|2", text: "Area is influenced by The Elder", type: "implicit" },
        { id: "implicit.stat_1792283443|1", text: "Area is influenced by The Shaper", type: "implicit" },
        { id: "implicit.stat_2696470877", text: "Area is Influenced by the Originator's Memories", type: "implicit" },
      ],
    },
    {
      label: "Crafted",
      entries: [
        { id: "crafted.stat_4080418644", text: "+# to Strength", type: "crafted" },
        { id: "crafted.stat_3261801346", text: "+# to Dexterity", type: "crafted" },
      ],
    },
    {
      label: "Fractured",
      entries: [{ id: "fractured.stat_3299347043", text: "+# to maximum Life", type: "fractured" }],
    },
  ],
};

const ITEMS = {
  result: [
    { label: "Flasks", entries: [{ type: "Divine Life Flask" }, { type: "Life Flask" }] },
    { label: "Armour", entries: [{ type: "Astral Plate" }, { type: "Plate" }] },
  ],
};

const CATEGORIES = new Set(["accessory.ring", "armour.chest", "weapon.bow", "armour.shield"]);
const index = buildStatIndex(STATS);

describe("parseItemText", () => {
  it("parses a PoE1 rare body armour", () => {
    const item = parseItemText(S.POE1_RARE_ARMOUR, "poe1")!;
    expect(item.rarity).toBe("Rare");
    expect(item.name).toBe("Doom Shell");
    expect(item.typeLine).toBe("Astral Plate");
    expect(item.itemLevel).toBe(84);
    expect(item.quality).toBe(20);
    expect(item.armour).toBe(1042);
    expect(item.links).toBe(6); // "R-R-R-B-G-R" is fully linked
    expect(item.sockets).toBe(6);
    expect(item.gemLevel).toBeUndefined();
    expect(item.hasLocalProperties).toBe(true);
    expect(item.advanced).toBe(false);
    expect(item.modLines.map((m) => m.text)).toContain("+12% to all Elemental Resistances");
    expect(item.modLines.find((m) => m.text === "+18 to Strength")?.type).toBe("crafted");
  });

  it("parses uniques, gems, currency and unidentified items", () => {
    const unique = parseItemText(S.POE1_UNIQUE, "poe1")!;
    expect([unique.name, unique.typeLine, unique.corrupted]).toEqual(["Andvarius", "Gold Ring", true]);

    const gem = parseItemText(S.POE1_GEM, "poe1")!;
    expect([gem.rarity, gem.gemLevel, gem.quality, gem.modLines.length]).toEqual(["Gem", 20, 20, 0]);

    const cur = parseItemText(S.POE1_CURRENCY, "poe1")!;
    expect([cur.rarity, cur.typeLine, cur.stackSize]).toEqual(["Currency", "Divine Orb", 3]);

    const unid = parseItemText(S.POE1_UNID_RARE, "poe1")!;
    expect([unid.identified, unid.name, unid.typeLine]).toEqual([false, undefined, "Sapphire Ring"]);
  });

  it("parses a PoE2 weapon and computes DPS", () => {
    const item = parseItemText(S.POE2_RARE_WEAPON, "poe2")!;
    expect(item.typeLine).toBe("Gemini Bow");
    // (59+111)/2 * 1.10 = 93.5
    expect(item.physDps).toBe(93.5);
    expect(item.modLines.map((m) => m.text)).toContain("Adds 21 to 37 Physical Damage");
  });

  it("reads advanced copy: tiers, ranges stripped, reminder text dropped", () => {
    const item = parseItemText(S.POE1_ADV_RARE_RING, "poe1")!;
    expect(item.advanced).toBe(true);
    const life = item.modLines.find((m) => m.text === "+82 to maximum Life")!;
    expect(life).toMatchObject({ type: "explicit", tier: 1, generation: "prefix" });
    expect(item.modLines.find((m) => m.text.startsWith("Adds"))!.text).toBe("Adds 7 to 12 Physical Damage to Attacks");
    expect(item.modLines.find((m) => m.text === "+17% to Chaos Resistance")!.type).toBe("implicit");
    expect(item.modLines.find((m) => m.text === "+10 to Dexterity")!.type).toBe("crafted");
    expect(item.modLines.some((m) => m.text.startsWith("("))).toBe(false);
    // every advanced mod has its own group
    expect(new Set(item.modLines.map((m) => m.group)).size).toBe(item.modLines.length);
  });

  it("parses advanced headers", () => {
    expect(parseModHeader('{ Fractured Prefix Modifier "Hale" (Tier: 3) — Life }', "poe2")).toEqual({
      type: "fractured",
      generation: "prefix",
      tier: 3,
    });
    expect(parseModHeader("{ Corrupted Implicit Modifier — Life }", "poe2").type).toBe("enchant");
    expect(parseModHeader("{ Corrupted Implicit Modifier — Life }", "poe1").type).toBe("implicit");
  });

  it("returns null for text that is not an item, and handles CRLF", () => {
    expect(parseItemText(S.NOT_AN_ITEM, "poe1")).toBeNull();
    expect(parseItemText("", "poe1")).toBeNull();
    expect(parseItemText(S.POE1_UNIQUE.replace(/\n/g, "\r\n"), "poe1")!.name).toBe("Andvarius");
  });
});

describe("stat matching", () => {
  it("matches explicit, implicit, crafted, negative and reduced mods", () => {
    const mods = matchMods(index, parseItemText(S.POE1_RARE_ARMOUR, "poe1")!);
    const byId = Object.fromEntries(mods.map((m) => [m.stat.id, m]));
    expect(byId["explicit.stat_3299347043"]).toMatchObject({ value: 94, min: 84 });
    // Negative values: "broad" goes 10% further down (-9 -> -10), like PoE Overlay.
    expect(byId["explicit.stat_4220027924"]).toMatchObject({ value: -9, min: -10 });
    expect(byId["explicit.stat_2250533757"].value).toBe(-10);
    expect(byId["explicit.stat_1062208444"]).toBeDefined(); // local Armour on an armour piece
    expect(byId["explicit.stat_2866361420"]).toBeUndefined();
  });

  it("uses the average for 'Adds # to #' and local stats on weapons", () => {
    const mods = matchMods(index, parseItemText(S.POE2_RARE_WEAPON, "poe2")!);
    expect(mods.find((m) => m.line.startsWith("Adds"))).toMatchObject({ stat: { id: "explicit.stat_1940865751" }, value: 29 });
  });

  it("matches multi-line stats that share a header", () => {
    const text = `Item Class: Jewels\nRarity: Rare\nX\nCobalt Jewel\n--------\nItem Level: 80\n--------\n{ Prefix Modifier "A" (Tier: 1) }\nLine one 5\nLine two 6\n`;
    const mods = matchMods(index, parseItemText(text, "poe1")!);
    expect(mods).toHaveLength(1);
    expect(mods[0]).toMatchObject({ stat: { id: "explicit.stat_1" }, line: "Line one 5 / Line two 6", tier: 1 });
  });

  it("matches PoE2 stat texts, which have no leading '+'", () => {
    const poe2 = buildStatIndex({
      result: [
        {
          label: "Explicit",
          entries: [
            { id: "explicit.stat_3299347043", text: "# to maximum Life", type: "explicit" },
            { id: "explicit.stat_4220027924", text: "#% to Cold Resistance", type: "explicit" },
          ],
        },
        { label: "Fractured", entries: [{ id: "fractured.stat_3299347043", text: "# to maximum Life", type: "fractured" }] },
      ],
    });
    const text = `Item Class: Rings\nRarity: Rare\nX\nPrismatic Ring\n--------\nItem Level: 81\n--------\n+60 to maximum Life (fractured)\n-9% to Cold Resistance\n`;
    const mods = matchMods(poe2, parseItemText(text, "poe2")!);
    expect(mods.map((m) => [m.stat.id, m.value])).toEqual([
      ["fractured.stat_3299347043", 60],
      ["explicit.stat_4220027924", -9],
    ]);
  });

  it("suggests a min about 10% below the rolled value", () => {
    expect([suggestMin(100), suggestMin(5), suggestMin(-5), suggestMin(undefined)]).toEqual([90, 4.5, undefined, undefined]);
  });
});

describe("pseudo stats", () => {
  it("totals resistances, life and attributes with their sources", () => {
    const mods = matchMods(index, parseItemText(S.POE1_ADV_RARE_RING, "poe1")!);
    const t = computePseudo(mods);
    expect(t.res).toEqual({ fire: 44, cold: 20, lightning: 0, chaos: 17 });
    expect(t.life).toBe(82);
    expect(t.attr.strength).toBe(15);
    const pseudo = buildPseudoMods(mods);
    expect(pseudo.map((p) => [p.stat.id, p.value])).toEqual([
      [PSEUDO.elemental, 64],
      [PSEUDO.chaos, 17],
      [PSEUDO.life, 82],
    ]);
  });

  it("counts 'all Elemental Resistances' three times", () => {
    const mods = matchMods(index, parseItemText(S.POE1_RARE_ARMOUR, "poe1")!);
    const t = computePseudo(mods);
    // +12 all ele (x3 sources), +42 fire, -9 cold
    expect(t.res.fire).toBe(54);
    expect(t.res.cold).toBe(3);
    expect(t.res.lightning).toBe(12);
  });
});

describe("default search state", () => {
  it("rare with advanced copy: pseudo on, covered mods off, top tiers on, category for rings", () => {
    const item = parseItemText(S.POE1_ADV_RARE_RING, "poe1")!;
    const state = createSearchState(item, "Amethyst Ring", matchMods(index, item), CATEGORIES);
    const on = state.mods.filter((m) => m.enabled).map((m) => m.stat.id);
    expect(new Set(on)).toEqual(new Set([PSEUDO.elemental, PSEUDO.chaos, PSEUDO.life, "explicit.stat_3032590688"]));
    expect(state.mods.find((m) => m.line === "+15 to Strength")!.enabled).toBe(false); // T7
    expect(state.mods.find((m) => m.modType === "crafted")!.enabled).toBe(false);
    expect(state.useCategory).toBe(true);
    expect(state.category).toBe("accessory.ring");
    // Item level is for crafting bases; a finished rare is not searched by it.
    expect(state.props.find((p) => p.key === "ilvl")).toMatchObject({ enabled: false, min: 84 });
    expect(state.corrupted).toBe("any");
  });

  it("rare gear is searched by category, never by its base type (PoE Overlay default)", () => {
    const item = parseItemText(S.POE1_RARE_ARMOUR, "poe1")!;
    const state = createSearchState(item, "Astral Plate", matchMods(index, item), CATEGORIES);
    expect(state.mods.filter((m) => m.enabled).every((m) => m.modType === "pseudo")).toBe(true);
    expect(state.useCategory).toBe(true);
    const q = buildQuery(state, "securable");
    expect(q.query.type).toBeUndefined();
    expect(q.query.filters).toMatchObject({ type_filters: { filters: { category: { option: "armour.chest" } } } });
    expect(JSON.stringify(q)).not.toContain('"ilvl"');
    expect(state.props.find((p) => p.key === "links")).toMatchObject({ enabled: true, min: 6 });
    expect(state.props.find((p) => p.key === "armour")!.enabled).toBe(false);
    expect(state.props.find((p) => p.key === "reqLevel")).toMatchObject({ enabled: false, max: 62 });
  });

  it("does not auto-tick local defence mods or a hybrid's second line (real 6L armour: 1 -> 105 results)", () => {
    const text = `Item Class: Body Armours\nRarity: Rare\nVictory Keep\nNecrotic Armour\n--------\nEvasion Rating: 2274 (augmented)\nEnergy Shield: 457 (augmented)\n--------\nSockets: B-G-G-B-W-W \n--------\nItem Level: 85\n--------\n{ Prefix Modifier "Vigorous" (Tier: 3) — Life }\n+150(145-159) to maximum Life\n{ Prefix Modifier "Unreal" (Tier: 3) — Defences }\n87(80-91)% increased Evasion and Energy Shield\n{ Prefix Modifier "Hummingbird's" (Tier: 1) — Defences }\n41(39-42)% increased Evasion and Energy Shield\n17(16-17)% increased Stun and Block Recovery\n{ Suffix Modifier "of Abjuration" (Tier: 2) }\n+18(17-19)% chance to Suppress Spell Damage\n`;
    const idx = buildStatIndex({
      result: [
        {
          label: "Explicit",
          entries: [
            { id: "explicit.life", text: "+# to maximum Life", type: "explicit" },
            { id: "explicit.evES", text: "#% increased Evasion and Energy Shield (Local)", type: "explicit" },
            { id: "explicit.stun", text: "#% increased Stun and Block Recovery", type: "explicit" },
            { id: "explicit.supp", text: "+#% chance to Suppress Spell Damage", type: "explicit" },
          ],
        },
      ],
    });
    const item = parseItemText(text, "poe1")!;
    const state = createSearchState(item, "Necrotic Armour", matchMods(idx, item), CATEGORIES);
    const on = state.mods.filter((m) => m.enabled).map((m) => m.stat.id);
    expect(new Set(on)).toEqual(new Set(["explicit.supp", PSEUDO.life]));
    expect(state.mods.find((m) => m.stat.id === "explicit.stun")!.secondary).toBe(true);
    expect(state.props.find((p) => p.key === "links")).toMatchObject({ enabled: true, min: 6 });
    expect(state.props.filter((p) => ["evasion", "es"].includes(p.key)).every((p) => !p.enabled)).toBe(true);
  });

  it("PoE2 Hand of Wisdom and Action (real log): 'per 20 Dexterity' is not the 'per 10' stat", () => {
    const text = `Item Class: Gloves\r\nRarity: Unique\r\nHand of Wisdom and Action\r\nSpiral Wraps\r\n--------\r\nEvasion Rating: 43\r\nEnergy Shield: 15\r\n--------\r\nRequires: Level 33, 24 Dex, 24 Int\r\n--------\r\nItem Level: 81\r\n--------\r\n{ Unique Modifier — Attribute }\n+15(15-25) to Dexterity\r\n{ Unique Modifier — Attribute }\n+19(15-25) to Intelligence\r\n{ Unique Modifier — Attack, Speed }\n1% increased Attack Speed per 20 Dexterity\r\n{ Unique Modifier — Elemental, Lightning, Attack }\nAdds 1 to 10 Lightning Damage to Attacks per 20 Intelligence\r\n--------\r\nShe thinks and we act.\r\n`;
    const idx = buildStatIndex({
      result: [
        {
          label: "Explicit",
          entries: [
            { id: "explicit.stat_3261801346", text: "# to Dexterity", type: "explicit" },
            { id: "explicit.stat_328541901", text: "# to Intelligence", type: "explicit" },
            { id: "explicit.stat_889691035", text: "#% increased Attack Speed per 10 Dexterity", type: "explicit" },
            { id: "explicit.stat_3111921451", text: "Adds # to # Lightning Damage to Attacks per 20 Intelligence", type: "explicit" },
            { id: "explicit.stat_720908147", text: "#% increased Attack Speed per 20 Dexterity", type: "explicit" },
            { id: "explicit.stat_2241560081", text: "#% increased Attack Speed per 25 Dexterity", type: "explicit" },
          ],
        },
      ],
    });
    const item = parseItemText(text, "poe2")!;
    const mods = matchMods(idx, item);
    const by = (re: RegExp) => mods.find((m) => re.test(m.line))!;
    expect(by(/Attack Speed per 20/)).toMatchObject({ stat: { id: "explicit.stat_720908147" }, value: 1 });
    expect(by(/Lightning Damage/)).toMatchObject({ stat: { id: "explicit.stat_3111921451" }, value: 5.5 });
    expect(by(/to Dexterity/).stat.id).toBe("explicit.stat_3261801346");
  });

  it("Replica Dragonfang's Flight (real advanced copy): gem mod, catalyst quality, 'reduced' as max", () => {
    const text = `Item Class: Amulets\nRarity: Unique\nReplica Dragonfang's Flight\nOnyx Amulet\n--------\nQuality (Attribute Modifiers): +20% (augmented)\n--------\nRequirements:\nLevel: 56\n--------\nItem Level: 85\n--------\nAllocates Safeguard (enchant)\n--------\n{ Implicit Modifier — Attribute  — 20% Increased }\n+16(10-16) to all Attributes\n(Attributes are Strength, Dexterity, and Intelligence)\n--------\n{ Unique Modifier }\n+3 to Level of all Exsanguinate(...) Gems\n{ Unique Modifier — Elemental, Resistance }\n+8(5-10)% to all Elemental Resistances\n{ Unique Modifier }\n10(5-10)% increased Reservation Efficiency of Skills\n{ Unique Modifier }\nItems and Gems have 9(10-5)% reduced Attribute Requirements\n`;
    const idx = buildStatIndex({
      result: [
        {
          label: "Explicit",
          entries: [
            { id: "explicit.indexable_skill_238", text: "+# to Level of all Exsanguinate Gems", type: "explicit" },
            { id: "explicit.stat_2901986750", text: "+#% to all Elemental Resistances", type: "explicit" },
            { id: "explicit.stat_2587176568", text: "#% increased Reservation Efficiency of Skills", type: "explicit" },
            { id: "explicit.stat_752930724", text: "Items and Gems have #% increased Attribute Requirements", type: "explicit" },
          ],
        },
        { label: "Implicit", entries: [{ id: "implicit.stat_1379411836", text: "+# to all Attributes", type: "implicit" }] },
      ],
    });
    const item = parseItemText(text, "poe1")!;
    expect(item.modLines.map((l) => l.text)).toContain("+3 to Level of all Exsanguinate Gems");
    // Catalyst quality: the trade site indexes 16 * 1.2 = 19.
    expect(item.modLines.find((l) => l.type === "implicit")).toMatchObject({ text: "+19 to all Attributes", ranges: [[12, 19]] });

    const state = createSearchState(item, "Onyx Amulet", matchMods(idx, item), CATEGORIES);
    const byId = Object.fromEntries(state.mods.map((m) => [m.stat.id, m]));
    expect(byId["explicit.indexable_skill_238"]).toMatchObject({ enabled: true, value: 3, min: 3 });
    expect(byId["explicit.stat_752930724"]).toMatchObject({ enabled: true, value: -9, min: undefined, max: -9 });
    applyMode(state, "broad");
    expect(byId["explicit.stat_752930724"]).toMatchObject({ min: undefined, max: -8 });

    const filters = (buildQuery(state, "securable").query.stats as { filters: { id: string; value?: object }[] }[])[0].filters;
    expect(filters.find((f) => f.id === "explicit.stat_752930724")!.value).toEqual({ max: -8 });
    expect(filters.find((f) => f.id === "explicit.indexable_skill_238")!.value).toEqual({ min: 3 });
  });

  it("caster weapons do not get the DPS filter ticked; 'slower' matches '#% faster'", () => {
    const dagger = `Item Class: Rune Daggers\nRarity: Rare\nGlyph Thirst\nBoot Blade\n--------\nPhysical Damage: 15-59\nAttacks per Second: 1.40\n--------\nItem Level: 83\n--------\n{ Prefix Modifier "Magister's" (Tier: 1) — Caster, Gem }\n+1 to Level of all Spell Skill Gems\n`;
    const idx = buildStatIndex({
      result: [
        {
          label: "Explicit",
          entries: [
            { id: "explicit.spellgems", text: "+# to Level of all Spell Skill Gems", type: "explicit" },
            { id: "explicit.bleed", text: "Bleeding on you expires #% faster while Moving", type: "explicit" },
          ],
        },
      ],
    });
    const item = parseItemText(dagger, "poe1")!;
    const state = createSearchState(item, "Boot Blade", matchMods(idx, item), new Set(["weapon.runedagger"]));
    expect(state.props.find((p) => p.key === "dps")!.enabled).toBe(false);

    const boots = `Item Class: Boots\nRarity: Unique\nThe Infinite Pursuit\nTitan Greaves\n--------\nItem Level: 83\n--------\n{ Unique Modifier }\nBleeding on you expires 75% slower while Moving\n`;
    expect(matchMods(idx, parseItemText(boots, "poe1")!)[0]).toMatchObject({ stat: { id: "explicit.bleed" }, value: -75 });
  });

  it("unique flasks: enchants are listed but not ticked", () => {
    const text = `Item Class: Utility Flasks\nRarity: Unique\nTaste of Hate\nSapphire Flask\n--------\nItem Level: 84\n--------\nUsed when Charges reach full (enchant)\n--------\n{ Unique Modifier }\n30(20-30)% of Physical Damage taken as Cold Damage\n`;
    const idx = buildStatIndex({
      result: [
        { label: "Enchant", entries: [{ id: "enchant.full", text: "Used when Charges reach full", type: "enchant" }] },
        { label: "Explicit", entries: [{ id: "explicit.cold", text: "#% of Physical Damage taken as Cold Damage", type: "explicit" }] },
      ],
    });
    const item = parseItemText(text, "poe1")!;
    const state = createSearchState(item, "Sapphire Flask", matchMods(idx, item), CATEGORIES);
    expect(state.mods.map((m) => [m.stat.id, m.enabled])).toEqual([
      ["enchant.full", false],
      ["explicit.cold", true],
    ]);
  });

  it("fixed-value mods keep their own value as min (no 1.8 for 'Chain 2')", () => {
    const text = `Item Class: Gloves\nRarity: Rare\nX\nAssassin's Mitts\n--------\nItem Level: 85\n--------\n{ Suffix Modifier "of Infamy" (Tier: 1) }\nSkills used by your Traps and Mines Chain 2 additional times\n{ Prefix Modifier "Virile" (Tier: 2) — Life }\n+101(100-114) to maximum Life\n`;
    const idx = buildStatIndex({
      result: [
        {
          label: "Explicit",
          entries: [
            { id: "explicit.chain", text: "Skills used by your Traps and Mines Chain # additional times", type: "explicit" },
            { id: "explicit.life", text: "+# to maximum Life", type: "explicit" },
          ],
        },
      ],
    });
    const item = parseItemText(text, "poe1")!;
    const state = createSearchState(item, "Assassin's Mitts", matchMods(idx, item), new Set(["armour.gloves"]));
    expect(state.mode).toBe("exact"); // exact match is the default for every item
    expect(state.mods.find((m) => m.stat.id === "explicit.chain")!.min).toBe(2);
    expect(state.mods.find((m) => m.stat.id === "explicit.life")!.min).toBe(101);
    applyMode(state, "broad");
    expect(state.mods.find((m) => m.stat.id === "explicit.chain")!.min).toBe(2); // fixed value
    expect(state.mods.find((m) => m.stat.id === "explicit.life")!.min).toBe(100); // bottom of its tier
  });

  it("collects Shaper/Elder/Conqueror influences in order (not eldritch ones)", () => {
    const text = `Item Class: Rune Daggers\nRarity: Rare\nGlyph Thirst\nBoot Blade\n--------\nItem Level: 83\n--------\n+1 to Level of all Spell Skill Gems\n--------\nSearing Exarch Item\nRedeemer Item\nHunter Item\n`;
    const item = parseItemText(text, "poe1")!;
    expect(item.influences).toEqual(["redeemer", "hunter"]);
    expect(item.flags).toContain("Searing Exarch Item");
    expect(item.modLines.map((l) => l.text)).toEqual(["+1 to Level of all Spell Skill Gems"]);
  });

  it("marks Foulborn (mutated) mod lines so they get the game's colour", () => {
    const text = `Item Class: Rings\nRarity: Unique\nFoulborn Thief's Torment\nPrismatic Ring\n--------\nItem Level: 84\n--------\n+80 to maximum Life\n20% of Physical Damage from Hits taken as Chaos Damage (mutated)\n`;
    const item = parseItemText(text, "poe1")!;
    expect(item.foulborn).toBe(true);
    expect(item.modLines.map((l) => [l.text, l.mutated ?? false])).toEqual([
      ["+80 to maximum Life", false],
      ["20% of Physical Damage from Hits taken as Chaos Damage", true],
    ]);
    expect(parseModHeader("{ Foulborn Unique Modifier }", "poe1").mutated).toBe(true);
  });

  it("Foulborn uniques: name without the prefix, searched with Foulborn: Yes", () => {
    const text = `Item Class: Shields\nRarity: Unique\nFoulborn Svalinn\nGirded Tower Shield\n--------\nItem Level: 85\n--------\n15% Chance to Block Spell Damage\n`;
    const item = parseItemText(text, "poe1")!;
    expect(item).toMatchObject({ name: "Svalinn", foulborn: true });
    const q = buildQuery(createSearchState(item, item.typeLine, [], CATEGORIES), "securable");
    expect(q.query.name).toBe("Svalinn");
    expect(q.query.filters).toMatchObject({ misc_filters: { filters: { mutated: { option: "true" } } } });
    const normal = parseItemText(S.POE1_TABULA, "poe1")!;
    expect(buildQuery(createSearchState(normal, normal.typeLine, [], CATEGORIES), "any").query.filters).toMatchObject({
      misc_filters: { filters: { mutated: { option: "false" } } },
    });
  });

  it("tablets are searched by their own rarity, other gear by any non-unique", () => {
    const rarityOf = (cls: string, rarity: string, names: string) => {
      const item = parseItemText(`Item Class: ${cls}\nRarity: ${rarity}\n${names}\n--------\nItem Level: 79\n`, "poe2")!;
      const q = buildQuery(createSearchState(item, item.typeLine, [], CATEGORIES), "securable");
      return (q.query.filters as any).type_filters.filters.rarity.option;
    };
    expect(rarityOf("Tablet", "Normal", "Breach Tablet")).toBe("normal");
    expect(rarityOf("Tablet", "Magic", "Collector's Breach Tablet")).toBe("magic");
    expect(rarityOf("Tablet", "Rare", "Doom Sign\nBreach Tablet")).toBe("rare");
    expect(rarityOf("Tablet", "Unique", "Wraeclast Besieged\nBreach Tablet")).toBe("unique");
    expect(rarityOf("Rings", "Rare", "Doom Loop\nAmethyst Ring")).toBe("nonunique");
  });

  it("normal gear is searched by its own base, rarity and item level", () => {
    // Searched as "any belt, any non-unique" a ~5 ex Heavy Belt was priced at 1 ex.
    const text = `Item Class: Belts\nRarity: Normal\nHeavy Belt\n--------\nRequires: Level 50\n--------\nItem Level: 79\n--------\n20% increased Stun Threshold (implicit)\nHas 2 Charm Slots (implicit)\n`;
    const item = parseItemText(text, "poe2")!;
    const state = createSearchState(item, "Heavy Belt", [], new Set(["accessory.belt"]));
    const q = buildQuery(state, "securable").query;
    expect(q.type).toBe("Heavy Belt");
    expect((q.filters as any).type_filters.filters).toEqual({ rarity: { option: "normal" }, ilvl: { min: 79 } });
    // Maps are rarity Normal too, but sell by tier: still any non-unique.
    const map = parseItemText(`Item Class: Maps\nRarity: Normal\nMap (Tier 16)\n--------\nItem Level: 84\n`, "poe1")!;
    expect(createSearchState(map, "Map", [], CATEGORIES).rarity).toBe("nonunique");
    // "Any base in Belts" is still one click away.
    state.useCategory = true;
    expect(buildQuery(state, "securable").query.type).toBeUndefined();
  });

  it("PoE2 can search by chaos and Orb of Chance prices", () => {
    expect(PRICE_OPTIONS.poe2.map((o) => o.id)).toEqual(expect.arrayContaining(["chaos", "chance"]));
    expect(PRICE_OPTIONS.poe1.map((o) => o.id)).not.toContain("chance");
    expect(exchangePayOptions("poe2", "vaal")).toEqual(["exalted", "divine", "chaos", "chance"]);
    expect(exchangePayOptions("poe2", "chaos")).toEqual(["exalted", "divine", "chance"]);
    expect(exchangePayOptions("poe1", "vaal")).toEqual(["chaos", "divine"]);
    // The default search still pays with the main pair only.
    expect(buildExchangeQuery("poe2", "vaal").query.have).toEqual(["exalted", "divine"]);
  });

  it("PoE2 exceptional bases are searched by rune sockets", () => {
    const state = (cls: string, rarity: string, sockets: string) => {
      const names = rarity === "Rare" ? "Doom Shell\nVile Robe" : "Vile Robe";
      const text = `Item Class: ${cls}\nRarity: ${rarity}\n${names}\n--------\nEnergy Shield: 180\n--------\nRequires: Level 65\n--------\nSockets: ${sockets} \n--------\nItem Level: 80\n`;
      const known = new Set(["armour.chest", "armour.boots"]);
      return createSearchState(parseItemText(text, "poe2")!, "Vile Robe", [], known);
    };
    const ticked = (s: ReturnType<typeof state>) => s.props.find((p) => p.key === "sockets")?.enabled;
    const exceptional = state("Body Armours", "Normal", "S S S");
    expect(buildQuery(exceptional, "securable").query.filters).toMatchObject({
      equipment_filters: { filters: { rune_sockets: { min: 3 } } },
      misc_filters: { filters: { corrupted: { option: "false" } } },
    });
    applyMode(exceptional, "broad");
    expect(exceptional.props.find((p) => p.key === "sockets")!.min).toBe(3);
    expect(ticked(state("Body Armours", "Normal", "S S"))).toBe(false); // anyone can add two
    expect(ticked(state("Boots", "Normal", "S S"))).toBe(true);
    expect(ticked(state("Boots", "Normal", "S"))).toBe(false);
    expect(ticked(state("Body Armours", "Rare", "S S S"))).toBe(false);
  });

  it("an Exceptional trap is searched as a white base with 3 sockets", () => {
    // Was searched as any non-unique Arsonist's Trap by DPS: 1 ex, rares included.
    const text = (cls: string) =>
      `Item Class: ${cls}\nRarity: Normal\nExceptional Arsonist's Trap\n--------\nPhysical Damage: 38-63\nFire Damage: 20-34\nCritical Hit Chance: 5.00%\nAttacks per Second: 1.65\n--------\nRequires: Level 75\n--------\nSockets: S S S \n--------\nItem Level: 80\n`;
    const bases = buildBaseTypeIndex({ result: [{ id: "weapon", label: "Weapons", entries: [{ type: "Arsonist's Trap" }] }] });
    // "Some New Class": a class missing from the category table must still work.
    for (const cls of ["Traps", "Some New Class"]) {
      const item = parseItemText(text(cls), "poe2")!;
      const type = resolveTradeType(bases, item.typeLine, true).type;
      const q = buildQuery(createSearchState(item, type, [], new Set(["weapon.trap"])), "securable").query;
      expect(q.type).toBe("Arsonist's Trap");
      expect(q.filters).toMatchObject({
        type_filters: { filters: { rarity: { option: "normal" }, ilvl: { min: 80 } } },
        equipment_filters: { filters: { rune_sockets: { min: 3 } } },
      });
      expect((q.filters as any).equipment_filters.filters.dps).toBeUndefined();
    }
  });

  it("Mageblood's mods are matched (PoE2 legacies, PoE1 flask line)", () => {
    expect(stripRanges("Legacy of Ruby(Amethyst-Topaz)")).toEqual({ text: "Legacy of Ruby", ranges: [] });
    expect(stripRanges("Legacy of Ruby(Amethyst—Topaz)").text).toBe("Legacy of Ruby");
    expect(stripRanges("94(90-99)% increased Damage (Local)")).toEqual({ text: "94% increased Damage (Local)", ranges: [[90, 99]] });
    const idx = buildStatIndex({
      result: [
        {
          label: "Explicit",
          entries: [
            { id: "explicit.stat_264262054|9", text: "Legacy of Ruby", type: "explicit" },
            { id: "explicit.stat_264262054|11", text: "Legacy of Silver", type: "explicit" },
            { id: "explicit.stat_2388347909", text: "Leftmost # Magic Utility Flask constantly applies its Flask Effect to you", type: "explicit" },
          ],
        },
      ],
    });
    const mods = (game: "poe1" | "poe2", lines: string) => {
      const text = `Item Class: Belts\nRarity: Unique\nMageblood\nUtility Belt\n--------\nItem Level: 82\n--------\n${lines}\n`;
      const item = parseItemText(text, game)!;
      return buildQuery(createSearchState(item, "Utility Belt", matchMods(idx, item), CATEGORIES), "securable").query.stats;
    };
    const unique = "{ Unique Modifier }\n";
    expect(mods("poe2", `${unique}Legacy of Ruby(Amethyst-Topaz)\n${unique}Legacy of Silver(Amethyst-Topaz)`)).toMatchObject([
      { filters: [{ id: "explicit.stat_264262054|9" }, { id: "explicit.stat_264262054|11" }] },
    ]);
    expect(mods("poe1", `${unique}Leftmost 4 Magic Utility Flasks constantly apply their Flask Effects to you`)).toMatchObject([
      { filters: [{ id: "explicit.stat_2388347909", value: { min: 4 } }] },
    ]);
  });

  it("a tablet's remaining uses are ticked", () => {
    const idx = buildStatIndex({
      result: [{ label: "Implicit", entries: [{ id: "implicit.stat_2219129443", text: "Adds an Otherworldy Breach to a Map \n# use remaining", type: "implicit" }] }],
    });
    for (const uses of [10, 1]) {
      const text = `Item Class: Tablet\nRarity: Normal\nBreach Tablet\n--------\nItem Level: 79\n--------\n{ Implicit Modifier }\nAdds an Otherworldy Breach to a Map \n${uses} use${uses > 1 ? "s" : ""} remaining (implicit)\n`;
      const item = parseItemText(text, "poe2")!;
      const q = buildQuery(createSearchState(item, "Breach Tablet", matchMods(idx, item), CATEGORIES), "securable");
      expect(q.query.stats).toMatchObject([{ filters: [{ id: "implicit.stat_2219129443", value: { min: uses } }] }]);
    }
  });

  it("magic gear is searched by its own base and rarity (real log: magic Amethyst Ring from 1 div)", () => {
    const text = `Item Class: Rings\r\nRarity: Magic\r\nMagmatic Amethyst Ring of the Rainbow\r\n--------\r\nRequires: Level 60\r\n--------\r\nItem Level: 80\r\n--------\r\n{ Implicit Modifier — Chaos, Resistance }\n+8(7-13)% to Chaos Resistance\r\n--------\r\n{ Prefix Modifier "Magmatic" (Tier: 1) — Damage, Elemental, Fire }\n39(35-40)% increased Fire Damage\r\n{ Suffix Modifier "of the Rainbow" (Tier: 1) — Elemental, Fire, Cold, Lightning, Resistance }\n+15(15-16)% to all Elemental Resistances\r\n`;
    const idx = buildStatIndex({
      result: [
        {
          label: "Explicit",
          entries: [
            { id: "explicit.stat_3962278098", text: "#% increased Fire Damage", type: "explicit" },
            { id: "explicit.stat_2901986750", text: "#% to all Elemental Resistances", type: "explicit" },
          ],
        },
      ],
    });
    const item = parseItemText(text, "poe2")!;
    const state = createSearchState(item, "Amethyst Ring", matchMods(idx, item), new Set(["accessory.ring"]));
    const q = buildQuery(state, "securable").query as any;
    expect(q.type).toBe("Amethyst Ring");
    expect(q.filters.type_filters.filters.rarity).toEqual({ option: "magic" });
    expect(q.filters.type_filters.filters.category).toBeUndefined();
    expect(q.filters.misc_filters.filters.corrupted).toEqual({ option: "false" });
    expect(q.stats[0].filters.map((f: any) => f.id)).toEqual(["explicit.stat_3962278098", "explicit.stat_2901986750"]);
    // Rares are one click away.
    state.rarity = "nonunique";
    expect((buildQuery(state, "securable").query as any).filters.type_filters.filters.rarity).toEqual({ option: "nonunique" });
  });

  it("PoE2 gems are searched by their own level, and by sockets above the usual two (real log: Repulsion)", () => {
    const text = `Item Class: Skill Gems\nRarity: Gem\nRepulsion\n--------\nSpell, Attack, Trigger, AoE, Physical, Duration, Curse, Repeatable\nLevel: 13\nCost: 19 Ward\nCast Time: 0.50s\n--------\nRequires: Level 52 (unmet)\n--------\nSockets: G G \n--------\nRepulsion\n--------\nCurse does not apply to enemies above level 66\n`;
    const misc = (raw: string, game: "poe1" | "poe2" = "poe2") => {
      const state = createSearchState(parseItemText(raw, game)!, "Repulsion", [], CATEGORIES);
      return { state, filters: () => (buildQuery(state, "securable").query.filters as any).misc_filters.filters };
    };
    const two = misc(text);
    expect(two.filters()).toEqual({ gem_level: { min: 13, max: 13 }, corrupted: { option: "false" } });
    expect(two.state.props.find((p) => p.key === "gemSockets")).toMatchObject({ value: 2, enabled: false });
    applyMode(two.state, "broad");
    expect(two.filters().gem_level).toEqual({ min: 13, max: 13 });
    expect(misc(text.replace("G G ", "G G G G ")).filters().gem_sockets).toEqual({ min: 4 });
    // PoE1 gems keep "this level or higher".
    expect(misc(text, "poe1").filters().gem_level).toEqual({ min: 13 });
  });

  it("Wombgifts are searched by their exact item level, with an editable min and max", () => {
    const text = `Item Class: Wombgifts\nRarity: Currency\nBanded Wombgift\n--------\nItem Level: 65\nRequires 846 Hiveblood\n--------\nCan grow into a Belt on the Genesis Tree\n`;
    const state = createSearchState(parseItemText(text, "poe2")!, "Banded Wombgift", [], CATEGORIES);
    const ilvl = () => (buildQuery(state, "securable").query.filters as any).type_filters?.filters.ilvl;
    expect(buildQuery(state, "securable").query.type).toBe("Banded Wombgift");
    expect(ilvl()).toEqual({ min: 65, max: 65 });
    applyMode(state, "broad");
    expect(ilvl()).toEqual({ min: 65, max: 65 });
    const p = state.props.find((x) => x.key === "ilvl")!;
    p.min = undefined;
    p.max = 70;
    expect(ilvl()).toEqual({ max: 70 });
    p.enabled = false;
    expect(ilvl()).toBeUndefined();
  });

  it("Inscribed Ultimatum is searched by area level and trial hint", () => {
    const text = `Item Class: Inscribed Ultimatum\nRarity: Currency\nInscribed Ultimatum\n--------\nArea Level: 79\nNumber of Trials: 10\nCowardly\n--------\nItem Level: 79\n--------\nTake this item to The Temple of Chaos to participate in a Trial of Chaos.\n`;
    const item = parseItemText(text, "poe2")!;
    expect(item).toMatchObject({ areaLevel: 79, ultimatumHint: "Cowardly" });
    const state = createSearchState(item, item.typeLine, [], CATEGORIES);
    expect(buildQuery(state, "securable").query).toMatchObject({
      type: "Inscribed Ultimatum",
      filters: { misc_filters: { filters: { area_level: { min: 79 } } }, map_filters: { filters: { ultimatum_hint: { option: "Cowardly" } } } },
    });
    state.ultimatumHint = false;
    expect(JSON.stringify(buildQuery(state, "securable"))).not.toContain("ultimatum_hint");
    // A low-level key has no hint.
    const low = parseItemText(text.replace("Cowardly\n", ""), "poe2")!;
    expect(createSearchState(low, low.typeLine, [], CATEGORIES).ultimatumHint).toBeUndefined();
  });

  it("Facetor's Lens is searched by its stored experience", () => {
    // Real copy: searched by name only it priced a 750M lens like an empty one (43c vs 75c).
    const text = `Item Class: Stackable Currency\r\nRarity: Currency\r\nFacetor's Lens\r\n--------\r\nStored Experience: 750,000,000\r\n--------\r\nAdds stored experience to a gem, up to its maximum level\r\n--------\r\nRight click this item then left click a gem to apply it.\r\n`;
    const item = parseItemText(text, "poe1")!;
    expect(item.storedExperience).toBe(750_000_000);
    const state = createSearchState(item, item.typeLine, [], CATEGORIES);
    expect(buildQuery(state, "securable").query.filters).toMatchObject({
      misc_filters: { filters: { stored_experience: { min: 750_000_000 } } },
    });
    applyMode(state, "broad");
    expect(state.props[0].min).toBe(675_000_000);
  });

  it("fractured mods are ticked; weapons get a DPS filter", () => {
    const ring = parseItemText(S.POE2_ADV_FRACTURED, "poe2")!;
    const s1 = createSearchState(ring, "Prismatic Ring", matchMods(index, ring), CATEGORIES);
    expect(s1.mods.find((m) => m.modType === "fractured")).toBeDefined();
    expect(s1.props.find((p) => p.key === "ilvl")!.enabled).toBe(false); // 81 < 82 in PoE2
    expect(s1.corrupted).toBe("yes");

    const bow = parseItemText(S.POE2_RARE_WEAPON, "poe2")!;
    const s2 = createSearchState(bow, "Gemini Bow", matchMods(index, bow), CATEGORIES);
    expect(s2.props.find((p) => p.key === "dps")).toMatchObject({ enabled: true, value: 93.5, min: 93.5 });
  });

  it("gems and uniques set the corrupted filter from the item", () => {
    const gem = parseItemText(S.POE1_GEM, "poe1")!;
    const gs = createSearchState(gem, "Fireball", [], CATEGORIES);
    expect(gs.corrupted).toBe("no");
    expect(gs.props.find((p) => p.key === "gemLevel")).toMatchObject({ enabled: true, min: 20 });
  });
});

describe("buildQuery", () => {
  it("a twice-corrupted unique searches twice-corrupted copies, implicits ticked", () => {
    // Real copy (Covens): it was searched as Not Corrupted, without its implicits.
    const text = `Item Class: Helmets\nRarity: Unique\nHeatshiver\nLeather Hood\n--------\nItem Level: 83\n--------\n{ Corruption Implicit Modifier — Elemental, Cold, Resistance }\n+20(10-20)% to Cold Resistance\n--------\n{ Unique Modifier — Elemental, Fire, Resistance }\n+22(20-30)% to Fire Resistance\n--------\nGive of your heated passions.\n--------\nTwice Corrupted\n--------\nNote: ~b/o 60 chaos\n`;
    const item = parseItemText(text, "poe1")!;
    expect(item).toMatchObject({ corrupted: true, twiceCorrupted: true });
    expect(item.modLines.map((l) => l.text)).not.toContain("Twice Corrupted");
    expect(item.modLines.map((l) => l.text).some((t) => t.startsWith("Note:"))).toBe(false);
    const state = createSearchState(item, "Leather Hood", matchMods(index, item), CATEGORIES);
    expect(state.corrupted).toBe("yes");
    const q = buildQuery(state, "securable");
    expect((q.query.filters as any).misc_filters.filters).toMatchObject({ corrupted: { option: "true" }, twice_corrupted: { option: "true" } });
    const ids = (q.query.stats as { filters: { id: string }[] }[])[0].filters.map((f) => f.id);
    expect(ids).toContain("implicit.stat_4220027924");
    // Plain "Corrupted": no twice-corrupted filter.
    const once = parseItemText(text.replace("Twice Corrupted", "Corrupted"), "poe1")!;
    const q1 = buildQuery(createSearchState(once, "Leather Hood", matchMods(index, once), CATEGORIES), "securable");
    expect((q1.query.filters as any).misc_filters.filters.twice_corrupted).toBeUndefined();
  });

  it("rare (PoE1): category, pseudo stats, ilvl in misc_filters when ticked", () => {
    const item = parseItemText(S.POE1_ADV_RARE_RING, "poe1")!;
    const state = createSearchState(item, "Amethyst Ring", matchMods(index, item), CATEGORIES);
    state.props.find((p) => p.key === "ilvl")!.enabled = true;
    const q = buildQuery(state, "securable");
    expect(q.query.type).toBeUndefined();
    expect(q.query.status).toEqual({ option: "securable" });
    expect(q.query.filters).toMatchObject({
      type_filters: { filters: { category: { option: "accessory.ring" }, rarity: { option: "nonunique" } } },
      misc_filters: { filters: { ilvl: { min: 84 } } },
    });
    const ids = (q.query.stats as { filters: { id: string }[] }[])[0].filters.map((f) => f.id);
    expect(ids).toContain(PSEUDO.elemental);
    expect(ids).not.toContain("explicit.stat_3372524247");
  });

  it("PoE2 puts ilvl/quality in type_filters and DPS in equipment_filters", () => {
    const bow = parseItemText(S.POE2_RARE_WEAPON, "poe2")!;
    const state = createSearchState(bow, "Gemini Bow", [], CATEGORIES);
    state.props.find((p) => p.key === "ilvl")!.enabled = true;
    const q = buildQuery(state, "online");
    expect(q.query.filters).toMatchObject({
      type_filters: { filters: { category: { option: "weapon.bow" }, ilvl: { min: 79 } } },
      equipment_filters: { filters: { dps: { min: 93.5 } } },
    });
    expect(JSON.stringify(q)).not.toContain("weapon_filters");
  });

  it("unique: name + type + corrupted + links", () => {
    const item = parseItemText(S.POE1_TABULA, "poe1")!;
    const q = buildQuery(createSearchState(item, item.typeLine, [], CATEGORIES), "any");
    expect(q.query).toMatchObject({
      name: "Tabula Rasa",
      type: "Simple Robe",
      filters: {
        type_filters: { filters: { rarity: { option: "unique" } } },
        socket_filters: { filters: { links: { min: 6 } } },
        misc_filters: { filters: { corrupted: { option: "false" } } },
      },
    });
  });

  it("unidentified items search identified=false", () => {
    const item = parseItemText(S.POE1_UNID_RARE, "poe1")!;
    const q = buildQuery(createSearchState(item, item.typeLine, [], CATEGORIES), "online");
    expect(q.query.filters).toMatchObject({ misc_filters: { filters: { identified: { option: "false" } } } });
  });

  it("uses the right endpoints per game", () => {
    expect(ENDPOINTS.poe1.search("Hardcore Settlers")).toContain("/api/trade/search/Hardcore%20Settlers");
    expect(ENDPOINTS.poe2.search("Standard")).toBe("https://www.pathofexile.com/api/trade2/search/poe2/Standard");
    expect(ENDPOINTS.poe2.exchange("Forbidden Rites")).toBe(
      "https://www.pathofexile.com/api/trade2/exchange/poe2/Forbidden%20Rites",
    );
  });
});

describe("bulk exchange and prices", () => {
  const rates1: Rates = new Map([
    ["chaos", 1],
    ["divine", 200],
  ]);
  const rates2: Rates = new Map([
    ["divine", 1],
    ["exalted", 0.0025],
  ]);

  it("pays with the main currencies, never the item itself", () => {
    expect(buildExchangeQuery("poe1", "divine").query.have).toEqual(["chaos"]);
    expect(buildExchangeQuery("poe1", "the-doctor").query.have).toEqual(["chaos", "divine"]);
    expect(buildExchangeQuery("poe2", "chaos").query).toMatchObject({ have: ["exalted", "divine"], status: { option: "online" } });
  });

  it("turns bulk offers into unit prices", () => {
    const resp: ExchangeResponse = {
      id: "Q",
      total: 2,
      result: {
        a: { listing: { indexed: "2026-12-07T00:00:00Z", offers: [{ exchange: { currency: "chaos", amount: 800 }, item: { currency: "divine", amount: 4, stock: 40 } }] } },
        b: { listing: { indexed: "2026-12-07T00:00:00Z", offers: [{ exchange: { currency: "chaos", amount: 195 }, item: { currency: "divine", amount: 1, stock: 3 } }] } },
      },
    };
    expect(exchangeToRows(resp).map((r) => [r.amount, r.stock])).toEqual([
      [200, 40],
      [195, 3],
    ]);
  });

  it("groups same account + price and computes a median in base units", () => {
    const mk = (amount: number, currency: string, account: string): Listing => ({
      id: Math.random().toString(),
      listing: { indexed: "2026-12-07T00:00:00Z", account: { name: account }, price: { type: "~b/o", amount, currency } },
      item: {},
    });
    const rows = listingsToRows([mk(1, "divine", "a"), mk(1, "divine", "a"), mk(150, "chaos", "b"), mk(2, "divine", "c")]);
    expect(rows.map((r) => r.count)).toEqual([2, 1, 1]);
    // values: 150, 200, 200, 400 -> median 200
    expect(medianBase(rows, rates1)).toBe(200);
  });

  it("shows listings in the other main currency, never the same one again", () => {
    expect(alternateValue("poe1", "chaos", 85, rates1)).toBeNull();
    expect(alternateValue("poe1", "divine", 200, rates1)).toBe("200 c");
    expect(alternateValue("poe2", "divine", 1, rates2)).toBe("400 ex");
    expect(alternateValue("poe2", "exalted", 0.05, rates2)).toBe("0.05 div");
  });

  it("formats values in the most readable unit", () => {
    expect(formatValue("poe1", 150, rates1)).toBe("150 c");
    expect(formatValue("poe1", 300, rates1)).toBe("1.5 div");
    expect(formatValue("poe2", 2.5, rates2)).toBe("2.5 div");
    expect(formatValue("poe2", 0.05, rates2)).toBe("20 ex");
  });
});

describe("poe.ninja", () => {
  const fake = (responses: Record<string, unknown>): Getter =>
    (async (url: string) => {
      for (const [k, v] of Object.entries(responses)) if (url.includes(k)) return v;
      return { lines: [], items: [] };
    }) as Getter;

  it("finds currency-like items across exchange types and builds rates by name", async () => {
    const get = fake({
      "type=Currency": {
        lines: [
          { id: "divine", primaryValue: 195 },
          { id: "chaos", primaryValue: 1 },
        ],
        items: [
          { id: "divine", name: "Divine Orb" },
          { id: "chaos", name: "Chaos Orb" },
        ],
      },
      "type=DivinationCard": {
        lines: [{ id: "the-doctor", primaryValue: 9000, volumePrimaryValue: 3 }],
        items: [{ id: "the-doctor", name: "The Doctor" }],
      },
    });
    const card = parseItemText(S.POE1_DIV_CARD, "poe1")!;
    const p = await ninjaExchangePrice(get, "poe1", "LeagueA", card);
    expect(p).toMatchObject({ value: 9000, volume: 3 });
    const rates = await loadRates(get, "poe1", "LeagueA", new Map([["Divine Orb", "divine"]]));
    expect(rates.get("divine")).toBe(195);
    expect(rates.get("chaos")).toBe(1);
  });

  it("prices PoE2 lineage gems from poe.ninja, asking only for their page", async () => {
    const asked: string[] = [];
    const get: Getter = async <T,>(url: string) => {
      asked.push(url);
      if (!url.includes("type=LineageSupportGems") || url.includes("/details")) throw new Error("404");
      return {
        core: { primary: "divine", rates: { exalted: 380 } },
        lines: [{ id: "uruks-smelting", primaryValue: 0.03354, volumePrimaryValue: 19.17 }],
        items: [{ id: "uruks-smelting", name: "Uruk's Smelting" }],
      } as T;
    };
    const gem = (name: string) => parseItemText(`Item Class: Support Gems\nRarity: Gem\n${name}\n--------\nSupport, Lineage\n--------\nRequires: Level 65\n`, "poe2")!;
    expect(await ninjaExchangePrice(get, "poe2", "LeagueLineage", gem("Uruk's Smelting"))).toMatchObject({ value: 0.03354, source: "poe.ninja LineageSupportGems" });
    expect(await ninjaExchangePrice(get, "poe2", "LeagueLineage", gem("Rapid Attacks I"))).toBeUndefined();
    expect(asked.every((u) => u.includes("type=LineageSupportGems"))).toBe(true);
  });

  it("converts poe.ninja's PoE2 exalted-based values to divines", async () => {
    // Shape of poe.ninja's PoE2 data since Dec 2026: primary is exalted, not divine.
    const get = fake({
      "type=Currency": {
        core: {
          primary: "exalted",
          secondary: "divine",
          rates: { divine: 1 / 32, chaos: 0.5 },
          items: [
            { id: "exalted", name: "Exalted Orb" },
            { id: "divine", name: "Divine Orb" },
            { id: "chaos", name: "Chaos Orb" },
          ],
        },
        lines: [
          { id: "exalted", primaryValue: 1 },
          { id: "divine", primaryValue: 32 },
          { id: "chaos", primaryValue: 2 },
        ],
        items: [],
      },
      "type=UniqueWeapon": {
        core: { primary: "exalted", rates: {} },
        lines: [{ name: "Shiversting", baseType: "Bastard Sword", primaryValue: 8 }],
      },
    });
    const ids = new Map([
      ["Exalted Orb", "exalted"],
      ["Divine Orb", "divine"],
      ["Chaos Orb", "chaos"],
    ]);
    const rates = await loadRates(get, "poe2", "LeagueC", ids);
    expect(rates.get("divine")).toBe(1);
    expect(rates.get("exalted")).toBeCloseTo(1 / 32);
    expect(rates.get("chaos")).toBeCloseTo(2 / 32);
    // 5 exalted must read as 5 ex, never "5 div".
    expect(formatValue("poe2", toBase({ amount: 5, currency: "exalted" }, rates)!, rates)).toBe("5 ex");

    const sword = { rarity: "Unique", name: "Shiversting", typeLine: "Bastard Sword", itemClass: "One Hand Swords" } as ParsedItem;
    const p = await ninjaUniquePrice(get, "poe2", "LeagueC", sword);
    expect(p?.value).toBeCloseTo(8 / 32);
  });

  it("matches PoE1 uniques by name and link count", async () => {
    const get = fake({
      "type=UniqueArmour": {
        lines: [
          { name: "Tabula Rasa", baseType: "Simple Robe", links: 6, chaosValue: 4 },
          { name: "Kaom's Heart", baseType: "Glorious Plate", chaosValue: 300 },
        ],
      },
    });
    const tabula = parseItemText(S.POE1_TABULA, "poe1")!;
    expect(await ninjaUniquePrice(get, "poe1", "LeagueB", tabula)).toMatchObject({ value: 4 });
  });

  it("takes picker icons the league lacks from Standard", async () => {
    const urls: string[] = [];
    const inner = fake({
      "league=Standard&type=UniqueWeapon": {
        lines: [
          { name: "Dreadsurge", baseType: "Cleaver", icon: "/gen/image/surge.png" },
          { name: "Dreadarc", baseType: "Cleaver", icon: "/gen/image/arc-old.png" },
        ],
      },
      "type=UniqueWeapon": { lines: [{ name: "Dreadarc", baseType: "Cleaver", icon: "/gen/image/arc.png" }] },
    });
    const get = (async (url: string) => (urls.push(url), inner(url))) as Getter;
    const icons = await ninjaUniqueIcons(get, "poe1", "LeagueC", "One Hand Axes", ["Dreadarc", "Dreadsurge"]);
    expect(icons.get("Dreadarc")).toBe("https://web.poecdn.com/gen/image/arc.png");
    expect(icons.get("Dreadsurge")).toBe("https://web.poecdn.com/gen/image/surge.png");
    // Nothing missing: no second request.
    urls.length = 0;
    await ninjaUniqueIcons(get, "poe1", "LeagueD", "One Hand Axes", ["Dreadarc"]);
    expect(urls.filter((u) => u.includes("Standard"))).toEqual([]);
  });
});

describe("currency art", () => {
  it("only uses GGG's CDN (the overlay's CSP blocks other hosts)", () => {
    expect(cdnImage("/gen/image/abc/Exalted.png")).toBe("https://web.poecdn.com/gen/image/abc/Exalted.png");
    expect(cdnImage("https://web.poecdn.com/gen/image/x.png")).toBe("https://web.poecdn.com/gen/image/x.png");
    // poe.ninja's PoE2 data (December 2026) drew a broken image here.
    expect(cdnImage("https://assets.poe.ninja/poe2/items/stackablecurrency/currencyaddmodtorare.webp")).toBeUndefined();
    expect(cdnImage(undefined)).toBeUndefined();
  });

  it("takes art from the trade site's static data", () => {
    const { staticIds, staticImages } = indexStatics({
      result: [{ id: "Currency", entries: [{ id: "exalted", text: "Exalted Orb", image: "/gen/image/WzI1/ad7c/CurrencyAddModToRare.png" }, { id: "chaos", text: "Chaos Orb" }] }],
    });
    expect(staticIds.get("Exalted Orb")).toBe("exalted");
    expect(staticImages.get("exalted")).toBe("https://web.poecdn.com/gen/image/WzI1/ad7c/CurrencyAddModToRare.png");
    expect(staticImages.has("chaos")).toBe(false);
  });
});

describe("wiki", () => {
  it("asks the Cargo API for the uniques on a base", () => {
    const url = new URL(wikiUniquesUrl("poe1", "Cleaver"));
    expect(url.origin + url.pathname).toBe("https://www.poewiki.net/w/api.php");
    expect(url.searchParams.get("where")).toBe('items.base_item="Cleaver" AND items.rarity="Unique"');
    expect(wikiUniquesUrl("poe2", "Gold Amulet")).toMatch(/^https:\/\/www\.poe2wiki\.net\/w\/api\.php\?/);
  });

  it("reads which uniques still drop, unescaped and de-duplicated", async () => {
    // Shape of a real poewiki.net answer.
    const get = (async () => ({
      cargoquery: [
        { title: { name: "Dreadarc", "drop enabled": "1" } },
        { title: { name: "Dreadsurge", "drop enabled": "0" } },
        { title: { name: "Aul&#039;s Uprising", "drop enabled": "0" } },
        { title: { name: "Aul&#039;s Uprising", "drop enabled": "1" } },
      ],
    })) as Getter;
    const u = await wikiDropEnabled(get, "poe1", "Cleaver");
    expect([...u]).toEqual([
      ["Dreadarc", true],
      ["Dreadsurge", false],
      ["Aul's Uprising", true],
    ]);
  });
});

describe("matching upgrades", () => {
  const optIndex = buildStatIndex({
    result: [
      {
        label: "Enchant",
        entries: [
          { id: "enchant.stat_3948993189|9", text: "Added Small Passive Skills grant: 10% increased Attack Damage", type: "enchant" },
          { id: "enchant.stat_2954116742|27491", text: "Allocates Whispers of Doom", type: "enchant" },
        ],
      },
      { label: "Explicit", entries: [{ id: "explicit.stat_3885405204", text: "Bow Attacks fire # additional Arrows", type: "explicit" }] },
    ],
  });
  const cluster = `Item Class: Jewels\nRarity: Rare\nX\nLarge Cluster Jewel\n--------\nItem Level: 84\n--------\nAdded Small Passive Skills grant: 10% increased Attack Damage (enchant)\n--------\nBow Attacks fire an additional Arrow\n`;

  it("matches option stats by exact text and searches them by option", () => {
    const item = parseItemText(cluster, "poe1")!;
    const mods = matchMods(optIndex, item);
    const opt = mods.find((m) => m.modType === "enchant")!;
    expect(opt.stat.id).toBe("enchant.stat_3948993189|9");
    expect(statFilterFor(opt.stat.id, "poe1")).toEqual({ id: "enchant.stat_3948993189", option: 9 });
    // Ticked by default: the enchant decides what kind of cluster jewel this is.
    const q = buildQuery(createSearchState(item, "Large Cluster Jewel", [opt], CATEGORIES), "online");
    expect((q.query.stats as { filters: unknown[] }[])[0].filters).toEqual([
      { id: "enchant.stat_3948993189", disabled: false, value: { option: 9 } },
    ]);
  });

  it("falls back to a loose match for 'an additional Arrow'", () => {
    const mods = matchMods(optIndex, parseItemText(cluster, "poe1")!);
    expect(mods.find((m) => m.modType === "explicit")).toMatchObject({ stat: { id: "explicit.stat_3885405204" }, value: 1 });
    expect(fuzzyKey("Bow Attacks fire # additional Arrows")).toBe(fuzzyKey("Bow Attacks fire an additional Arrow"));
  });

  it("keeps roll ranges and never sets min below the tier's range", () => {
    expect(stripRanges("+82(80-89) to maximum Life")).toEqual({ text: "+82 to maximum Life", ranges: [[80, 89]] });
    const mods = matchMods(index, parseItemText(S.POE1_ADV_RARE_RING, "poe1")!);
    const life = mods.find((m) => m.line === "+82 to maximum Life")!;
    expect(life.range).toEqual([80, 89]);
    expect(life.min).toBe(80); // 90% would be 73, below the T1 range
    expect(broadMin(100, [60, 110])).toBe(90);
    const adds = mods.find((m) => m.line.startsWith("Adds"))!;
    expect(adds.range).toEqual([8, 9.5]); // average of (5-7) and (11-12)
  });

  it("uniques tick every stat with an exact match; broad goes 10% down within the roll range", () => {
    const flask = `Item Class: Utility Flasks\nRarity: Unique\nBottled Faith\nSulphur Flask\n--------\nItem Level: 85\n--------\n{ Unique Modifier }\n121(100-150)% increased Critical Strike Chance\n{ Unique Modifier }\n9(7-10)% increased Damage\n`;
    const idx = buildStatIndex({
      result: [
        {
          label: "Explicit",
          entries: [
            { id: "explicit.a", text: "#% increased Critical Strike Chance", type: "explicit" },
            { id: "explicit.b", text: "#% increased Damage", type: "explicit" },
          ],
        },
      ],
    });
    const item = parseItemText(flask, "poe1")!;
    const state = createSearchState(item, "Sulphur Flask", matchMods(idx, item), CATEGORIES);
    expect(state.mode).toBe("exact");
    expect(state.mods.map((m) => [m.stat.id, m.enabled, m.min])).toEqual([
      ["explicit.a", true, 121],
      ["explicit.b", true, 9],
    ]);
    applyMode(state, "broad");
    expect(state.mods.map((m) => m.min)).toEqual([108, 8]);
  });

  it("adds trade filters: currency, listed time and one listing per seller", () => {
    const item = parseItemText(S.POE1_TABULA, "poe1")!;
    const state = createSearchState(item, item.typeLine, [], CATEGORIES);
    state.indexed = "3days";
    const q = buildQuery(state, "securable");
    expect(q.query.filters).toMatchObject({
      trade_filters: { filters: { price: { option: "chaos_divine" }, indexed: { option: "3days" }, collapse: { option: "true" } } },
    });
  });
});

describe("estimate", () => {
  const rates: Rates = new Map([
    ["chaos", 1],
    ["divine", 200],
  ]);
  const row = (amount: number, currency = "chaos") => ({ amount, currency, count: 1, indexed: "" });

  it("ignores the single cheapest outlier and rates reliability", () => {
    const rows = [row(1), ...Array.from({ length: 19 }, (_, i) => row(100 + i))];
    const e = estimate(rows, rates, 250)!;
    // n = ceil(20/3) = 7 -> median of [1,100..105] = 102
    expect(e.value).toBe(102);
    expect(e.low).toBe(1);
    expect(e.reliability).not.toBe("high"); // spread 1 -> 112 is huge
    const tight = estimate(Array.from({ length: 20 }, (_, i) => row(100 + i)), rates, 300)!;
    expect(tight.reliability).toBe("high");
    expect(estimate([row(1, "divine")], rates)!.reliability).toBe("very low");
    expect(estimate([], rates)).toBeUndefined();
  });
});

describe("poe.ninja exchange pairs", () => {
  // Real shape of /exchange/current/details for Decaying Fragment (Covens, 2026-12-07).
  const details = {
    pairs: [
      {
        id: "chaos",
        rate: 123.7,
        volumePrimaryValue: 154408,
        history: [123.7, 111.5, 130.4, 130.9, 124.6, 121.8, 131.3, 101.8].map((rate, i) => ({ timestamp: `d${i}`, rate })),
      },
      { id: "divine", rate: 0.6959, volumePrimaryValue: 231259, history: [] },
    ],
  };

  it("shows the direct chaos pair for things under a divine (like PoE Overlay)", () => {
    const pair = pickPair("poe1", 137, 197, details)!;
    expect(pair.currency).toBe("chaos");
    expect(pair.rate).toBe(123.7);
    expect(pair.change).toBe(21.5); // 123.7 vs 101.8 seven days earlier
    expect(pair.spark![0]).toBe(101.8); // oldest first for the chart
  });

  it("uses the divine pair for expensive items and falls back to the busiest pair", () => {
    expect(pickPair("poe1", 400, 197, details)!.currency).toBe("divine");
    expect(pickPair("poe2", 0.2, 1, details)!.currency).toBe("divine"); // no exalted pair -> highest volume
  });
});

describe("base types", () => {
  it("finds the longest base type inside a magic name", () => {
    const bases = buildBaseTypeIndex(ITEMS);
    expect(resolveBaseType(bases, "Seething Divine Life Flask of Staunching")).toBe("Divine Life Flask");
    expect(resolveBaseType(bases, "Unknown Thing")).toBe("Unknown Thing");
  });

  // Shaped like the live /api/trade/data/items entries.
  const DISC_ITEMS = {
    result: [
      { id: "map", label: "Maps", entries: [{ type: "Map", disc: "map" }, { type: "Map", text: "Mao Kun Map", name: "Mao Kun", disc: "map" }] },
      { id: "gem", label: "Gems", entries: [{ type: "Arc" }, { type: "Arc", text: "Arc of Surging", disc: "alt_x" }] },
      { id: "heistmission", label: "Heist", entries: [{ type: "Blueprint: Tunnels" }] },
    ],
  };

  it("maps and transfigured gems are searched with a discriminator", () => {
    const bases = buildBaseTypeIndex(DISC_ITEMS);
    // Plain "Map" returns 0 results on the trade site; it needs discriminator "map".
    expect(resolveTradeType(bases, "Map (Tier 16)", true)).toEqual({ type: "Map", disc: "map" });
    expect(resolveTradeType(bases, "Arc of Surging", false)).toEqual({ type: "Arc", disc: "alt_x" });
    expect(resolveTradeType(bases, "Arc", false)).toEqual({ type: "Arc" });
  });

  it("a tier 16 map: type Map + discriminator, tier filter, no item level", () => {
    // Real copy (Covens): searched as type "Map" + ilvl 83 it found nothing.
    const text = `Item Class: Maps\nRarity: Normal\nMap (Tier 16)\n--------\nItem Level: 83\n--------\nMonster Level: 83\n--------\n{ Implicit Modifier }\nArea is influenced by The Elder — Unscalable Value\nMap is occupied by The Enslaver(...) — Unscalable Value\n--------\nTravel to a Map of this tier or lower by using this in a personal Map Device. Maps can only be used once.\n`;
    const item = parseItemText(text, "poe1")!;
    expect(item.mapTier).toBe(16);
    const bases = buildBaseTypeIndex(DISC_ITEMS);
    const t = resolveTradeType(bases, item.typeLine, true);
    const q = buildQuery(createSearchState(item, t.type, [], CATEGORIES, t.disc), "securable");
    expect(q.query.type).toEqual({ option: "Map", discriminator: "map" });
    expect(q.query.filters).toMatchObject({ map_filters: { filters: { map_tier: { min: 16, max: 16 } } } });
    // No item level; only uncorrupted maps (corrupted ones sell cheaper).
    expect((q.query.filters as any).misc_filters.filters).toEqual({ corrupted: { option: "false" } });
  });

  // Real copy (Covens): with the implicit off it was priced as a plain T16 (2c), not ~20c.
  const ORIGINATOR_MAP = `Item Class: Maps\nRarity: Normal\nMap (Tier 16)\n--------\nItem Level: 85\n--------\nMonster Level: 83\n--------\n{ Implicit Modifier }\nArea is Influenced by the Originator's Memories — Unscalable Value\n--------\nTravel to a Map of this tier or lower by using this in a personal Map Device. Maps can only be used once. \n`;
  const PLAIN_MAP = `Item Class: Maps\nRarity: Normal\nMap (Tier 16)\n--------\nItem Level: 85\n--------\nMonster Level: 83\n--------\nTravel to a Map of this tier or lower by using this in a personal Map Device. Maps can only be used once. \n`;

  // Live: a stat id alone in a "not" group excluded nothing; each option must be listed.
  const SHAPER = { id: "implicit.stat_1792283443", value: { option: 1 } };
  const ELDER = { id: "implicit.stat_1792283443", value: { option: 2 } };
  const ORIGINATOR = { id: "implicit.stat_2696470877" };
  const mapState = (text: string) => {
    const item = parseItemText(text, "poe1")!;
    const t = resolveTradeType(buildBaseTypeIndex(DISC_ITEMS), item.typeLine, true);
    return createSearchState(item, t.type, matchMods(index, item), CATEGORIES, t.disc);
  };

  it("an Originator map: its influence, and no Shaper/Elder", () => {
    const state = mapState(ORIGINATOR_MAP);
    expect(state.noOtherInfluence).toBe(true);
    expect(buildQuery(state, "securable").query.stats).toEqual([
      { type: "and", filters: [{ id: "implicit.stat_2696470877", disabled: false }] },
      { type: "not", filters: [SHAPER, ELDER] },
    ]);
    state.noOtherInfluence = false;
    expect(buildQuery(state, "securable").query.stats).toEqual([
      { type: "and", filters: [{ id: "implicit.stat_2696470877", disabled: false }] },
    ]);
  });

  it("an Originator + Elder map: both influences, and no Shaper", () => {
    const text = ORIGINATOR_MAP.replace(
      "Area is Influenced by the Originator's Memories — Unscalable Value",
      "Area is influenced by The Elder — Unscalable Value\nArea is Influenced by the Originator's Memories — Unscalable Value",
    );
    const stats = buildQuery(mapState(text), "securable").query.stats as { type: string; filters: unknown[] }[];
    expect(stats[0].filters).toHaveLength(2);
    expect(stats[1]).toEqual({ type: "not", filters: [SHAPER] });
  });

  it("a plain map leaves every influenced map out", () => {
    const state = mapState(PLAIN_MAP);
    expect(buildQuery(state, "securable").query.stats).toEqual([{ type: "not", filters: [SHAPER, ELDER, ORIGINATOR] }]);
    state.noOtherInfluence = false;
    expect(buildQuery(state, "securable").query.stats).toBeUndefined();
  });

  it("a blueprint is searched by area level and total wings, not its magic mods", () => {
    const text = `Item Class: Blueprints\nRarity: Magic\nInstantaneous Blueprint: Tunnels of Miring\n--------\nArea Level: 83\nWings Revealed: 1/4\nEscape Routes Revealed: 1/8\nReward Rooms Revealed: 3/28\nRequires Brute Force (Level 1)\n--------\nItem Level: 85\n--------\n{ Suffix Modifier "of Miring" (Tier: 1) — Attack }\nMonsters have 50% increased Accuracy Rating\n`;
    const item = parseItemText(text, "poe1")!;
    expect(item).toMatchObject({ areaLevel: 83, heistWings: 1, heistMaxWings: 4 });
    const t = resolveTradeType(buildBaseTypeIndex(DISC_ITEMS), item.typeLine, true);
    expect(t).toEqual({ type: "Blueprint: Tunnels" });
    const state = createSearchState(item, t.type, matchMods(index, item), CATEGORIES);
    expect(state.mods.filter((m) => m.enabled)).toEqual([]);
    const q = buildQuery(state, "securable");
    expect(q.query.stats).toBeUndefined();
    expect(q.query.filters).toMatchObject({
      map_filters: { filters: { area_level: { min: 83 } } },
      heist_filters: { filters: { heist_max_wings: { min: 4 } } },
    });
    expect((q.query.filters as any).heist_filters.filters.heist_wings).toBeUndefined();
    // Live (Covens): clean blueprints like this sell from 70c, enchanted ones from 4c.
    expect((q.query.filters as any).misc_filters.filters).toEqual({ enchanted: { option: "false" } });
    expect(state.rarity).toBe("nonunique");
  });

  it("lists the uniques that exist on a base, for unidentified uniques", () => {
    const bases = buildBaseTypeIndex({
      result: [
        {
          id: "accessory",
          label: "Accessories",
          entries: [
            { type: "Onyx Amulet" },
            { type: "Onyx Amulet", name: "Yoke of Suffering", text: "Yoke of Suffering Onyx Amulet", flags: { unique: true } },
            { type: "Onyx Amulet", name: "Astramentis", text: "Astramentis Onyx Amulet", flags: { unique: true } },
            { type: "Onyx Amulet", name: "Astramentis", text: "Astramentis Onyx Amulet", flags: { unique: true } },
          ],
        },
      ],
    });
    expect(bases.uniques.get("Onyx Amulet")).toEqual(["Astramentis", "Yoke of Suffering"]);
    expect(bases.all.has("Onyx Amulet")).toBe(true);
  });

  it("an unidentified unique, once picked, searches that name, unidentified, implicit ticked", () => {
    // Real copy (Covens): without a name it searched every unidentified Onyx unique (1,384).
    const text = `Item Class: Amulets\nRarity: Unique\nOnyx Amulet\n--------\nItem Level: 85\n--------\n{ Implicit Modifier — Attribute }\n+14(10-16) to all Attributes\n(Attributes are Strength, Dexterity, and Intelligence)\n--------\nUnidentified\n`;
    const parsed = parseItemText(text, "poe1")!;
    expect(parsed).toMatchObject({ rarity: "Unique", identified: false, typeLine: "Onyx Amulet" });
    expect(parsed.name).toBeUndefined();
    const item = { ...parsed, name: "Yoke of Suffering" };
    const implicit = { stat: { id: "implicit.stat_1379411836", text: "+# to all Attributes", type: "implicit" }, line: "+14 to all Attributes", modType: "implicit", value: 14, range: [10, 16], enabled: false } as any;
    const state = createSearchState(item, "Onyx Amulet", [implicit], CATEGORIES);
    expect(state.unidentified).toBe("yes");
    expect(state.mods.find((m) => m.modType === "implicit")!.enabled).toBe(true);
    const q = buildQuery(state, "securable");
    expect(q.query).toMatchObject({ name: "Yoke of Suffering", type: "Onyx Amulet" });
    expect((q.query.filters as any).misc_filters.filters.identified).toEqual({ option: "false" });
    expect(q.query.stats).toEqual([{ type: "and", filters: [{ id: "implicit.stat_1379411836", disabled: false, value: { min: 14 } }] }]);
  });

  it("an enchanted blueprint is searched by its enchant", () => {
    const text = `Item Class: Blueprints\nRarity: Normal\nBlueprint: Tunnels\n--------\nArea Level: 83\nWings Revealed: 1/4\n--------\nItem Level: 85\n--------\nHeist Targets are always Enchanted Armaments (enchant)\n`;
    const item = parseItemText(text, "poe1")!;
    const enchant = { stat: { id: "enchant.stat_3709545805", text: "Heist Targets are always Enchanted Armaments", type: "enchant" }, line: "Heist Targets are always Enchanted Armaments", modType: "enchant", enabled: false } as any;
    const state = createSearchState(item, "Blueprint: Tunnels", [enchant], CATEGORIES);
    expect(state.enchanted).toBe("yes");
    const q = buildQuery(state, "securable");
    expect(q.query.stats).toEqual([{ type: "and", filters: [{ id: "enchant.stat_3709545805", disabled: false }] }]);
    expect((q.query.filters as any).misc_filters.filters.enchanted).toEqual({ option: "true" });
  });
});

describe("RateLimiter", () => {
  it("parses rule and state headers", () => {
    expect(parseRules("8:10:60,15:60:300")).toEqual([
      { hits: 8, periodSec: 10 },
      { hits: 15, periodSec: 60 },
    ]);
    expect(parseRestriction("9:10:60,3:60:0")).toBe(60);
  });

  it("waits once the budget (hits - 1) is used, and honours 429 restrictions", async () => {
    let now = 0;
    const rl = new RateLimiter({ search: [{ hits: 3, periodSec: 10 }] }, () => now);
    await rl.acquire("search");
    await rl.acquire("search");
    expect(rl.waitTime("search")).toBe(10_000);
    now = 10_001;
    expect(rl.waitTime("search")).toBe(0);
    rl.update("search", { "x-rate-limit-rules": "Ip", "x-rate-limit-ip": "12:6:60", "x-rate-limit-ip-state": "13:6:60" }, 429);
    expect(rl.waitTime("search")).toBe(60_000);
  });

  it("throws instead of sleeping for long waits", async () => {
    const rl = new RateLimiter({ search: [{ hits: 2, periodSec: 60 }] }, () => 0);
    await rl.acquire("search");
    await expect(rl.acquire("search")).rejects.toBeInstanceOf(RateLimitedError);
  });
});
