// Search state with sensible defaults (modelled on what Sidekick / Exiled Exchange 2 do),
// trade API query building for PoE1 and PoE2, bulk exchange, and price summaries.

import type { Game, ParsedItem } from "./parser";
import type { ListingItem } from "./preview";
import { t, type TKey } from "./i18n";
import { buildPseudoMods, isLocalStat, statFilterFor, type MatchedMod } from "./stats";

const SITE = "https://www.pathofexile.com";
const enc = encodeURIComponent;

export const ENDPOINTS: Record<
  Game,
  {
    api: string;
    search: (league: string) => string;
    fetch: (ids: string[], queryId: string) => string;
    exchange: (league: string) => string;
    site: (league: string, queryId: string) => string;
    exchangeSite: (league: string, queryId: string) => string;
  }
> = {
  poe1: {
    api: `${SITE}/api/trade`,
    search: (league) => `${SITE}/api/trade/search/${enc(league)}`,
    fetch: (ids, q) => `${SITE}/api/trade/fetch/${ids.join(",")}?query=${q}`,
    exchange: (league) => `${SITE}/api/trade/exchange/${enc(league)}`,
    site: (league, q) => `${SITE}/trade/search/${enc(league)}/${q}`,
    exchangeSite: (league, q) => `${SITE}/trade/exchange/${enc(league)}/${q}`,
  },
  poe2: {
    api: `${SITE}/api/trade2`,
    search: (league) => `${SITE}/api/trade2/search/poe2/${enc(league)}`,
    fetch: (ids, q) => `${SITE}/api/trade2/fetch/${ids.join(",")}?query=${q}&realm=poe2`,
    exchange: (league) => `${SITE}/api/trade2/exchange/poe2/${enc(league)}`,
    site: (league, q) => `${SITE}/trade2/search/poe2/${enc(league)}/${q}`,
    exchangeSite: (league, q) => `${SITE}/trade2/exchange/poe2/${enc(league)}/${q}`,
  },
};

export type Status = "securable" | "available" | "online" | "onlineleague" | "any";
/** Option labels are i18n keys (see i18n.ts). */
export const STATUS_OPTIONS: { id: Status; label: TKey }[] = [
  { id: "securable", label: "status.securable" },
  { id: "available", label: "status.available" },
  { id: "online", label: "status.online" },
  { id: "onlineleague", label: "status.onlineleague" },
  { id: "any", label: "status.any" },
];

export type PropKey =
  | "ilvl"
  | "links"
  | "sockets"
  | "quality"
  | "gemLevel"
  | "gemSockets"
  | "mapTier"
  | "dps"
  | "pdps"
  | "edps"
  | "armour"
  | "evasion"
  | "es"
  | "ward"
  | "block"
  | "storedExp"
  | "areaLevel"
  | "heistWings"
  | "heistMaxWings"
  | "reqLevel";

export interface PropFilter {
  key: PropKey;
  label: string;
  value: number;
  enabled: boolean;
  min: number | undefined;
  max?: number | undefined;
  /** Also send max = min (map tier). */
  exact?: boolean;
}

export type Tri = "any" | "yes" | "no";
export type MatchMode = "exact" | "broad";

/** Listed-within options of the trade site ("indexed"), null = any time. */
export const INDEXED_OPTIONS: { id: string | null; label: TKey }[] = [
  { id: null, label: "indexed.any" },
  { id: "1day", label: "indexed.1day" },
  { id: "3days", label: "indexed.3days" },
  { id: "1week", label: "indexed.1week" },
  { id: "2weeks", label: "indexed.2weeks" },
];

/** "Price in" options: null = any currency; *_divine = "equivalent" in the main currencies. */
/** type_filters.rarity options (same ids in PoE1 and PoE2, from /data/filters). */
export const RARITY_OPTIONS: { id: string | null; label: string }[] = [
  { id: null, label: "Any" },
  { id: "normal", label: "Normal" },
  { id: "magic", label: "Magic" },
  { id: "rare", label: "Rare" },
  { id: "unique", label: "Unique" },
  { id: "uniquefoil", label: "Unique (Foil)" },
  { id: "nonunique", label: "Any Non-Unique" },
];

export const PRICE_OPTIONS: Record<Game, { id: string | null; label: TKey }[]> = {
  poe1: [
    { id: "chaos_divine", label: "price.chaos_divine" },
    { id: null, label: "price.any" },
    { id: "chaos", label: "price.chaos" },
    { id: "divine", label: "price.divine" },
  ],
  poe2: [
    { id: "exalted_divine", label: "price.exalted_divine" },
    { id: null, label: "price.any" },
    { id: "exalted", label: "price.exalted" },
    { id: "divine", label: "price.divine" },
    { id: "chaos", label: "price.chaos" },
    // Not in the trade site's own list, but its search accepts the id (checked live, Dec 2026).
    { id: "chance", label: "price.chance" },
  ],
};

// PoE1 map influence implicits (/api/trade/data/stats). "Area is influenced by The Shaper"
// and "... The Elder" are one option stat; a "not" group needs each option spelled out
// (the id alone excludes nothing), checked against the live trade site.
// A map can carry the Originator's influence and Shaper's/Elder's at once.
const MAP_SHAPER_ELDER = "implicit.stat_1792283443";
const MAP_ORIGINATOR = "implicit.stat_2696470877";
const MAP_INFLUENCE_IDS = new Set([MAP_SHAPER_ELDER, MAP_ORIGINATOR]);
const MAP_INFLUENCES: { name: string; statId: string; filter: { id: string; value?: { option: number } } }[] = [
  { name: "Shaper", statId: `${MAP_SHAPER_ELDER}|1`, filter: { id: MAP_SHAPER_ELDER, value: { option: 1 } } },
  { name: "Elder", statId: `${MAP_SHAPER_ELDER}|2`, filter: { id: MAP_SHAPER_ELDER, value: { option: 2 } } },
  { name: "Originator", statId: MAP_ORIGINATOR, filter: { id: MAP_ORIGINATOR } },
];

/** The map influences an item does not have ("Shaper", "Elder", "Originator"). */
export function otherMapInfluences(mods: MatchedMod[]) {
  const own = new Set(mods.map((m) => m.stat.id));
  return MAP_INFLUENCES.filter((i) => !own.has(i.statId));
}

export interface SearchState {
  game: Game;
  item: ParsedItem;
  baseType: string;
  /** Trade "discriminator" the base type needs (maps: "map", transfigured gems: "alt_x"). */
  discriminator?: string;
  /** Trade category id for the item class, when the game has one. */
  category?: string;
  useCategory: boolean;
  corrupted: Tri;
  /** Foulborn (mutated) uniques are a different, usually cheaper, market. */
  foulborn: Tri;
  /**
   * Trade rarity filter id ("nonunique", "magic", "unique", ...); null = Any.
   * Undefined for items that have no rarity choice (currency, gems, cards).
   */
  rarity?: string | null;
  /**
   * Heist blueprints/contracts: an "always Enchanted Armaments"-style enchant pins the
   * target and makes them cheap (4-5c) while clean ones sell for ~70c.
   */
  enchanted: Tri;
  /** Inscribed Ultimatum: search only keys with the same trial hint. Unset for other items. */
  ultimatumHint?: boolean;
  /** "yes" = only unidentified copies (the trade site's Identified: No). */
  unidentified: Tri;
  /**
   * PoE1 maps: leave out maps with an influence this one lacks (default on). A plain map
   * then finds only plain maps, an Originator map only Originator maps without Shaper/Elder.
   * Unset for other items.
   */
  noOtherInfluence?: boolean;
  mods: MatchedMod[];
  props: PropFilter[];
  mode: MatchMode;
  priceOption: string | null;
  indexed: string | null;
}

// Item class (as copied in-game) -> trade category id. Validated against /data/filters at runtime.
const CLASS_TO_CATEGORY: Record<string, string> = {
  "Body Armours": "armour.chest",
  Boots: "armour.boots",
  Gloves: "armour.gloves",
  Helmets: "armour.helmet",
  Shields: "armour.shield",
  Quivers: "armour.quiver",
  Foci: "armour.focus",
  Bucklers: "armour.buckler",
  Rings: "accessory.ring",
  Amulets: "accessory.amulet",
  Belts: "accessory.belt",
  Trinkets: "accessory.trinket",
  Bows: "weapon.bow",
  Crossbows: "weapon.crossbow",
  Wands: "weapon.wand",
  Sceptres: "weapon.sceptre",
  Staves: "weapon.staff",
  Warstaves: "weapon.warstaff",
  Quarterstaves: "weapon.warstaff",
  Claws: "weapon.claw",
  Daggers: "weapon.dagger",
  "Rune Daggers": "weapon.runedagger",
  "One Hand Swords": "weapon.onesword",
  "Thrusting One Hand Swords": "weapon.rapier",
  "Two Hand Swords": "weapon.twosword",
  "One Hand Axes": "weapon.oneaxe",
  "Two Hand Axes": "weapon.twoaxe",
  "One Hand Maces": "weapon.onemace",
  "Two Hand Maces": "weapon.twomace",
  Spears: "weapon.spear",
  Flails: "weapon.flail",
  Talismans: "weapon.talisman",
  Traps: "weapon.trap", // PoE2
  Jewels: "jewel",
  "Abyss Jewels": "jewel.abyss",
  "Life Flasks": "flask",
  "Mana Flasks": "flask",
  "Hybrid Flasks": "flask",
  "Utility Flasks": "flask",
  Charms: "flask.charm",
};

/** Most rune sockets a PoE2 item can be crafted to; only "exceptional" bases drop with more. */
const TWO_SOCKET_CLASSES = new Set(["Body Armours", "Bows", "Crossbows", "Staves", "Quarterstaves", "Two Hand Maces", "Two Hand Axes", "Two Hand Swords", "Talismans", "Traps"]);
const usualSockets = (itemClass?: string) => (TWO_SOCKET_CLASSES.has(itemClass ?? "") ? 2 : 1);

export function categoryFor(item: ParsedItem, known: Set<string>): string | undefined {
  if (!item.itemClass) return undefined;
  let cat = CLASS_TO_CATEGORY[item.itemClass];
  if (!cat) return undefined;
  // PoE2 splits flasks into life/mana.
  if (cat === "flask" && item.game === "poe2") {
    if (item.itemClass === "Life Flasks") cat = "flask.life";
    if (item.itemClass === "Mana Flasks") cat = "flask.mana";
  }
  return known.has(cat) ? cat : undefined;
}

function prop(key: PropKey, label: string, value: number, enabled: boolean, min = value, exact = false): PropFilter {
  return { key, label, value, enabled, min, ...(exact ? { exact } : {}) };
}

/**
 * Builds the default search: which mods and properties are ticked when the overlay opens.
 * Defaults follow PoE Overlay (MIT, PoE-Overlay-Community-Fork evaluate-query-item.provider):
 * - rare/magic gear is searched by item category, never by its base type;
 * - normal gear is a crafting base: its own base type, rarity and item level (this differs
 *   from PoE Overlay, whose category search priced a 5 ex Heavy Belt at 1 ex);
 * - magic gear is a crafting base too: its own base type and rarity, so rares don't set its price;
 * - uniques select every non-implicit stat with an exact match, plus corrupted/Foulborn state;
 * - rares select pseudo totals; we add tier 1-2 and fractured mods from advanced copy.
 */
export function createSearchState(
  item: ParsedItem,
  baseType: string,
  matched: MatchedMod[],
  knownCategories: Set<string>,
  discriminator?: string,
): SearchState {
  const gear = item.rarity === "Rare" || item.rarity === "Magic" || item.rarity === "Normal";
  // Maps and heist items sell by tier / area level / wings, not by their random mods:
  // ticking "Monsters have 50% increased Accuracy Rating" on a blueprint gave 0 results.
  const heist = item.itemClass === "Blueprints" || item.itemClass === "Contracts";
  const byProps = heist || item.itemClass === "Maps";
  const isWeapon = item.physDps !== undefined || item.eleDps !== undefined;

  // ----- mods -----
  let mods: MatchedMod[] = matched.map((m) => ({ ...m, enabled: false }));
  if (item.rarity === "Rare" && item.identified) {
    const pseudo = buildPseudoMods(mods);
    for (const p of pseudo) p.enabled = true;
    const covered = new Set(pseudo.flatMap((p) => p.coversIds ?? []));
    for (const m of mods) {
      if (covered.has(m.stat.id)) continue; // the pseudo total already searches this
      // Local defence/damage mods are already in the item's armour/evasion/ES/DPS values,
      // and a hybrid's second line is not a separate affix: ticking them over-narrows
      // the search (a real 6L body armour went from 105 results to 1).
      if (isLocalStat(m) || m.secondary) continue;
      // Without advanced copy we can't tell good rolls from bad ones: keep them off.
      const goodTier = m.tier !== undefined && m.tier <= 2;
      m.enabled = (m.modType === "explicit" && goodTier) || m.modType === "fractured";
    }
    mods = [...mods, ...pseudo];
  } else if (item.rarity === "Magic" && item.identified) {
    for (const m of mods) {
      m.enabled = m.modType === "explicit" && !m.secondary && !isLocalStat(m) && (m.tier === undefined || m.tier <= 2);
    }
  } else if (item.rarity === "Unique" && item.identified) {
    // Every stat except implicits (which every copy has), unless the item is corrupted.
    // Enchants ("Used when Charges reach full" on flasks, ...) are left off: they barely
    // change the price and cut the results (a Taste of Hate went from 42 to 14).
    for (const m of mods) m.enabled = (m.modType !== "implicit" || item.corrupted) && m.modType !== "enchant";
    // A total row like PoE Overlay's "20 total maximum life", shown but not searched.
    mods = [...mods, ...buildPseudoMods(mods)];
  } else if (item.rarity === "Unique") {
    // Unidentified: the implicit roll is all there is to compare (PoE Overlay ticks it).
    for (const m of mods) m.enabled = m.modType === "implicit";
  }

  if (byProps) for (const m of mods) m.enabled = false;
  // An enchanted blueprint is priced by which target it is pinned to.
  const heistEnchant = heist && mods.some((m) => m.modType === "enchant");
  if (heistEnchant) for (const m of mods) if (m.modType === "enchant") m.enabled = true;

  // Option stats (cluster jewel "Added Small Passive Skills grant: X", anoints, a map's
  // "Area is influenced by The Elder") define what the item *is*, so they are always searched.
  for (const m of mods) if (m.stat.id.includes("|")) m.enabled = true;
  // A map's influence sets its price (an Originator T16 ~20c, a plain one ~2c).
  if (item.itemClass === "Maps") for (const m of mods) if (MAP_INFLUENCE_IDS.has(m.stat.id.split("|")[0])) m.enabled = true;

  // A tablet is worth what it has left: half-used ones are the cheapest listings.
  const tablet = /Tablet/.test(item.itemClass ?? "");
  if (tablet) for (const m of mods) if (/\buses? remaining\b/i.test(m.line)) m.enabled = true;

  // White equipment is a crafting base; maps, heist items etc. stay as they were. Weapon and
  // defence values count too, so a class the table above doesn't know (as PoE2's traps once
  // were) is not priced like every rare on the base.
  const category = categoryFor(item, knownCategories);
  const equipment = category !== undefined || isWeapon || !!(item.armour || item.evasion || item.energyShield || item.ward || item.blockChance);
  const craftingBase = item.rarity === "Normal" && equipment;
  // Magic gear is bought to craft on, and a good one costs more than a finished rare (live,
  // Dec 2026: a magic Amethyst Ring with 39% fire damage and 15% all res from 1 div; with
  // rares in the search it showed under 0.02 div). Its base matters too (the implicit).
  const magicBase = item.rarity === "Magic" && equipment;

  // ----- properties, in tooltip order -----
  const props: PropFilter[] = [];
  const ilvlThreshold = item.game === "poe1" ? 80 : 82;
  // Item level matters for crafting bases, not for finished rares.
  if (item.itemLevel !== undefined && item.mapTier === undefined && !heist && (gear || item.rarity === "Unique")) {
    // Live, Dec 2026: normal Heavy Belts go for 2 ex (any), 4-5 ex (ilvl 79+), 1 div (ilvl 82).
    const ticked = craftingBase || (item.rarity !== "Rare" && gear && item.itemLevel >= ilvlThreshold);
    props.push(prop("ilvl", "Item Level", item.itemLevel, ticked));
  }
  // A Wombgift sells by its exact level, and higher is not better (live, Dec 2026, Banded:
  // 50 ex at level 65, 4-7 ex at 79), so it gets a maximum too. Both can be edited.
  if (item.itemClass === "Wombgifts" && item.itemLevel !== undefined) {
    props.push({ ...prop("ilvl", "Item Level", item.itemLevel, true), max: item.itemLevel });
  }
  if (item.requiredLevel !== undefined && item.rarity !== "Gem") {
    props.push({ key: "reqLevel", label: "Requires Level", value: item.requiredLevel, enabled: false, min: undefined, max: item.requiredLevel });
  }
  if (item.game === "poe1" && item.sockets !== undefined && item.sockets >= 6 && (item.links ?? 0) < 5) {
    props.push(prop("sockets", "Sockets", item.sockets, true));
  } else if (item.sockets !== undefined && item.game === "poe1") {
    props.push(prop("sockets", "Sockets", item.sockets, false));
  } else if (item.sockets && equipment) {
    // Live, Dec 2026 (normal, ilvl 79+): a Vile Robe is 1 ex, one with 3 sockets 3-4 div.
    // Up to the usual count anyone can add them, so those are shown but not searched.
    const exceptional = (item.rarity === "Normal" || item.rarity === "Magic") && item.sockets > usualSockets(item.itemClass);
    props.push(prop("sockets", "Rune Sockets", item.sockets, exceptional));
  }
  if (item.links !== undefined && item.links > 1) props.push(prop("links", "Links", item.links, item.links >= 5));
  if (item.rarity === "Gem") {
    // PoE2 gems sell by their own level, and higher is not always better: level 20 Repulsions
    // are the cheapest (9 ex, live, Dec 2026) and hid the price of a level 13.
    if (item.gemLevel !== undefined) {
      props.push({ ...prop("gemLevel", "Level", item.gemLevel, true), ...(item.game === "poe2" ? { max: item.gemLevel } : {}) });
    }
    // Two sockets is the usual count, so only more than that is searched (live, Dec 2026,
    // Repulsion level 20: 9 ex with 2, 50 ex with 4, 2 div with 5).
    if (item.game === "poe2" && item.sockets) props.push(prop("gemSockets", "Gem Sockets", item.sockets, item.sockets > 2));
    props.push(prop("quality", "Quality", item.quality ?? 0, item.quality !== undefined));
  } else if (item.quality !== undefined && item.quality > 0) {
    props.push(prop("quality", "Quality", item.quality, item.quality > 20));
  }
  if (item.mapTier !== undefined) props.push(prop("mapTier", "Map Tier", item.mapTier, true, item.mapTier, true));
  // PoE2 trial keys (Ultimatum, Barya) sell by area level, which also sets their trial count.
  const trialKey = item.game === "poe2" && item.rarity === "Currency";
  if ((heist || trialKey) && item.areaLevel !== undefined) props.push(prop("areaLevel", "Area Level", item.areaLevel, true));
  // Total wings is what a blueprint is bought for; revealed wings can be raised by the buyer.
  if (item.heistWings !== undefined) props.push(prop("heistWings", "Wings Revealed", item.heistWings, false));
  if (item.heistMaxWings !== undefined) props.push(prop("heistMaxWings", "Total Wings", item.heistMaxWings, true));
  if (isWeapon) {
    const total = round1((item.physDps ?? 0) + (item.eleDps ?? 0));
    // Caster weapons (any "Spell" mod) are not priced by their attack DPS:
    // ticking it turned a +1/+1 spell rune dagger search into 0 results.
    const caster = mods.some((m) => /\bSpells?\b|Spell Skill Gems/.test(m.line));
    // A white weapon's DPS is just its base and quality, and the base is already searched.
    props.push(prop("dps", "DPS", total, gear && !caster && !craftingBase));
    if (item.physDps) props.push(prop("pdps", "Physical DPS", item.physDps, false));
    if (item.eleDps) props.push(prop("edps", "Elemental DPS", item.eleDps, false));
  }
  if (item.blockChance) props.push(prop("block", "Chance to Block", item.blockChance, false));
  if (item.armour) props.push(prop("armour", "Armour", item.armour, false));
  if (item.evasion) props.push(prop("evasion", "Evasion Rating", item.evasion, false));
  if (item.energyShield) props.push(prop("es", "Energy Shield", item.energyShield, false));
  if (item.ward) props.push(prop("ward", "Ward", item.ward, false));
  // Facetor's Lens is worth what it stores: an empty one and a 750M one share a name.
  if (item.storedExperience !== undefined)
    props.push(prop("storedExp", "Stored Experience", item.storedExperience, true));

  // Corrupted maps can't be rolled or upgraded any more and sell cheaper (live, Covens: an
  // Originator T16 from 19c corrupted vs 25c not), so an uncorrupted map compares with its kind.
  // Nor can a crafting base (3-socket Vile Robes: 1 div corrupted, 3-4 div not).
  const pinCorruption = item.rarity === "Unique" || item.rarity === "Gem" || item.itemClass === "Maps" || craftingBase || magicBase;
  const corrupted: Tri = item.corrupted ? "yes" : pinCorruption ? "no" : "any";

  // Tablets and normal/magic gear are sold by rarity: a normal tablet is bought to craft on and can cost more than a
  // finished rare (live, Dec 2026: Breach Tablets ~48 ex normal vs ~19 ex rare).
  const ownRarity = tablet || craftingBase || magicBase;
  const rarity = item.rarity === "Unique" ? "unique" : ownRarity ? item.rarity.toLowerCase() : "nonunique";

  const state: SearchState = {
    game: item.game,
    item,
    baseType,
    ...(discriminator ? { discriminator } : {}),
    ...(category ? { category } : {}),
    // PoE Overlay drops the base type and searches the category; normal and magic gear keep their base.
    useCategory: category !== undefined && gear && !craftingBase && !magicBase,
    corrupted,
    foulborn: item.rarity === "Unique" ? (item.foulborn ? "yes" : "no") : "any",
    ...(item.rarity === "Unique" || gear ? { rarity } : {}),
    enchanted: heist ? (heistEnchant ? "yes" : "no") : "any",
    unidentified: item.identified ? "any" : "yes",
    ...(item.ultimatumHint ? { ultimatumHint: true } : {}),
    ...(item.itemClass === "Maps" && item.game === "poe1" ? { noOtherInfluence: true } : {}),
    mods,
    props,
    // Exact match by default for everything (user preference); "Broad (-10%)" is one click away.
    mode: "exact",
    priceOption: PRICE_OPTIONS[item.game][0].id,
    indexed: null,
  };
  applyMode(state, state.mode);
  return state;
}

/** Number 10% further from "better" (rounded down; whole numbers stay whole). */
export function lower10(value: number): number {
  const v = value - Math.abs(value) * 0.1;
  return Number.isInteger(value) ? Math.floor(v) : Math.floor(v * 10) / 10;
}

/**
 * Bounds for a mod in a mode.
 * - exact: the item's own value;
 * - broad: 10% worse, but never past the mod's roll range (so it stays the same tier);
 * - fixed-value mods (advanced copy shows no range, e.g. "Chain 2 additional times") always
 *   use their own value: there is nothing in between to be "broad" about;
 * - negative values ("9% reduced Attribute Requirements" = -9, "-10% to maximum Block")
 *   are searched as a maximum, "at least this much": PoE Overlay does the same
 *   (item-search-filters-stats.service.ts turns a negative min into a max).
 */
export function modBounds(m: MatchedMod, mode: MatchMode, advanced: boolean): { min?: number; max?: number } {
  if (m.value === undefined) return {};
  const fixed = advanced && !m.range && m.modType !== "pseudo";
  if (m.value < 0) {
    if (mode === "exact" || fixed) return { max: m.value };
    let max = -lower10(-m.value); // -9 -> -8
    if (m.range) max = Math.min(max, m.range[1]);
    return { max: Math.max(max, m.value) };
  }
  if (mode === "exact" || fixed) return { min: m.value };
  let min = lower10(m.value);
  if (m.range) min = Math.max(min, m.range[0]);
  return { min: Math.min(min, m.value) };
}

/** Applies a mode to every mod and property; ticked state is left alone. */
export function applyMode(state: SearchState, mode: MatchMode) {
  state.mode = mode;
  for (const m of state.mods) {
    const b = modBounds(m, mode, state.item.advanced);
    m.min = b.min;
    m.max = b.max;
  }
  for (const p of state.props) {
    if (p.key === "reqLevel") continue; // a maximum, set at creation
    if (p.exact || ["ilvl", "links", "sockets", "gemLevel", "gemSockets", "areaLevel", "heistWings", "heistMaxWings"].includes(p.key)) {
      p.min = p.value;
      continue;
    }
    p.min = mode === "exact" ? p.value : lower10(p.value);
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface TradeQuery {
  query: Record<string, unknown>;
  sort: { price: "asc" };
}

type FilterGroups = Record<string, Record<string, unknown>>;

/** Where each property filter lives, per game (from /api/trade{,2}/data/filters). */
const PROP_LOCATION: Record<Game, Record<PropKey, [group: string, id: string]>> = {
  poe1: {
    ilvl: ["misc_filters", "ilvl"],
    quality: ["misc_filters", "quality"],
    gemLevel: ["misc_filters", "gem_level"],
    gemSockets: ["misc_filters", "gem_sockets"], // PoE2 only; never created for PoE1
    links: ["socket_filters", "links"],
    sockets: ["socket_filters", "sockets"],
    mapTier: ["map_filters", "map_tier"],
    dps: ["weapon_filters", "dps"],
    pdps: ["weapon_filters", "pdps"],
    edps: ["weapon_filters", "edps"],
    armour: ["armour_filters", "ar"],
    evasion: ["armour_filters", "ev"],
    es: ["armour_filters", "es"],
    ward: ["armour_filters", "ward"],
    block: ["armour_filters", "block"],
    storedExp: ["misc_filters", "stored_experience"],
    areaLevel: ["map_filters", "area_level"],
    heistWings: ["heist_filters", "heist_wings"],
    heistMaxWings: ["heist_filters", "heist_max_wings"],
    reqLevel: ["req_filters", "lvl"],
  },
  poe2: {
    ilvl: ["type_filters", "ilvl"],
    quality: ["type_filters", "quality"],
    gemLevel: ["misc_filters", "gem_level"],
    gemSockets: ["misc_filters", "gem_sockets"],
    links: ["equipment_filters", "rune_sockets"], // PoE2 has no links; never created
    sockets: ["equipment_filters", "rune_sockets"],
    mapTier: ["map_filters", "map_tier"],
    dps: ["equipment_filters", "dps"],
    pdps: ["equipment_filters", "pdps"],
    edps: ["equipment_filters", "edps"],
    armour: ["equipment_filters", "ar"],
    evasion: ["equipment_filters", "ev"],
    es: ["equipment_filters", "es"],
    ward: ["equipment_filters", "ward"],
    block: ["equipment_filters", "block"],
    // PoE1-only items; never created for PoE2.
    storedExp: ["misc_filters", "stored_experience"],
    heistWings: ["heist_filters", "heist_wings"],
    heistMaxWings: ["heist_filters", "heist_max_wings"],
    areaLevel: ["misc_filters", "area_level"],
    reqLevel: ["req_filters", "lvl"],
  },
};

export function buildQuery(state: SearchState, status: Status): TradeQuery {
  const { item } = state;
  const query: Record<string, unknown> = { status: { option: status } };
  const groups: FilterGroups = {};
  const put = (group: string, id: string, value: unknown) => {
    (groups[group] ??= {})[id] = value;
  };

  const type = state.discriminator ? { option: state.baseType, discriminator: state.discriminator } : state.baseType;
  if (item.rarity === "Unique") {
    // Unidentified uniques get a name once the user picks one in the "Select item" grid.
    if (item.name) query.name = item.name;
    query.type = type;
  } else if (item.rarity === "Rare" || item.rarity === "Magic" || item.rarity === "Normal") {
    if (state.useCategory && state.category) put("type_filters", "category", { option: state.category });
    else query.type = type;
  } else {
    query.type = type;
  }
  // The rarity dropdown next to the header (default: Unique / Any Non-Unique, own rarity for tablets and normals).
  if (state.rarity) put("type_filters", "rarity", { option: state.rarity });
  // "Blighted Map (Tier 16)" is a "Map" with the blighted flag.
  if (item.blighted) put("map_filters", item.blighted === "uber" ? "map_uberblighted" : "map_blighted", { option: "true" });

  const stats = state.mods
    .filter((m) => m.enabled)
    .map((m) => {
      const { id, option } = statFilterFor(m.stat.id, state.game);
      const value: Record<string, unknown> = {};
      if (option !== undefined) value.option = option;
      if (m.min !== undefined) value.min = m.min;
      if (m.max !== undefined) value.max = m.max;
      return { id, disabled: false, ...(Object.keys(value).length ? { value } : {}) };
    });
  const statGroups: Record<string, unknown>[] = [];
  if (stats.length > 0) statGroups.push({ type: "and", filters: stats });
  const others = state.noOtherInfluence ? otherMapInfluences(state.mods) : [];
  if (others.length > 0) statGroups.push({ type: "not", filters: others.map((i) => i.filter) });
  if (statGroups.length > 0) query.stats = statGroups;

  for (const p of state.props) {
    if (!p.enabled || (p.min === undefined && p.max === undefined)) continue;
    const [group, id] = PROP_LOCATION[state.game][p.key];
    const range: Record<string, number> = {};
    if (p.min !== undefined) range.min = p.min;
    if (p.exact && p.min !== undefined) range.max = p.min;
    else if (p.max !== undefined) range.max = p.max;
    put(group, id, range);
  }
  if (state.corrupted !== "any") {
    put("misc_filters", "corrupted", { option: state.corrupted === "yes" ? "true" : "false" });
  }
  // A twice-corrupted item (two corruption implicits) sells against its own kind.
  if (state.corrupted === "yes" && item.twiceCorrupted && state.game === "poe1") {
    put("misc_filters", "twice_corrupted", { option: "true" });
  }
  if (state.foulborn !== "any") {
    put("misc_filters", "mutated", { option: state.foulborn === "yes" ? "true" : "false" });
  }
  if (state.enchanted !== "any") {
    put("misc_filters", "enchanted", { option: state.enchanted === "yes" ? "true" : "false" });
  }
  if (state.ultimatumHint && item.ultimatumHint) put("map_filters", "ultimatum_hint", { option: item.ultimatumHint });
  if (state.unidentified !== "any") {
    put("misc_filters", "identified", { option: state.unidentified === "yes" ? "false" : "true" });
  }
  if (state.priceOption) put("trade_filters", "price", { option: state.priceOption });
  if (state.indexed) put("trade_filters", "indexed", { option: state.indexed });
  // One listing per seller, like the trade site's "collapse" toggle.
  put("trade_filters", "collapse", { option: "true" });

  const filters: Record<string, unknown> = {};
  for (const [group, fs] of Object.entries(groups)) filters[group] = { filters: fs };
  if (Object.keys(filters).length > 0) query.filters = filters;

  return { query, sort: { price: "asc" } };
}

// ---------------------------------------------------------------------------
// Bulk exchange (currency, cards, fragments, essences ... anything with a static trade id)

export interface ExchangeQuery {
  engine: "new";
  query: { status: { option: "online" }; have: string[]; want: string[]; minimum?: number };
  sort: { have: "asc" };
}

/** Currencies we pay with: the two most common in each game, minus the item itself. */
export function exchangeHave(game: Game, wantId: string): string[] {
  const pool = game === "poe1" ? ["chaos", "divine"] : ["exalted", "divine"];
  const have = pool.filter((c) => c !== wantId);
  return have.length > 0 ? have : pool;
}

/** "Pay with" choices: the default pair, plus other currencies people trade in (PoE2). */
export function exchangePayOptions(game: Game, wantId: string): string[] {
  const extra = game === "poe2" ? ["chaos", "chance"].filter((c) => c !== wantId) : [];
  return [...new Set([...exchangeHave(game, wantId), ...extra])];
}

export function buildExchangeQuery(game: Game, wantId: string, have: string | null = null): ExchangeQuery {
  // Bulk exchange only accepts online/any statuses.
  return {
    engine: "new",
    query: { status: { option: "online" }, have: have ? [have] : exchangeHave(game, wantId), want: [wantId] },
    sort: { have: "asc" },
  };
}

export interface ExchangeResponse {
  id: string;
  total: number;
  result: Record<
    string,
    {
      listing: {
        indexed: string;
        account?: { name?: string };
        whisper?: string;
        offers: {
          exchange: { currency: string; amount: number; whisper?: string };
          item: { currency: string; amount: number; stock: number; whisper?: string };
        }[];
      };
    }
  >;
}

/** Fills the trade site's whisper templates ("{0}") for a bulk offer. */
function exchangeWhisper(listing: ExchangeResponse["result"][string]["listing"]): string | undefined {
  const o = listing.offers[0];
  if (!listing.whisper || !o?.item.whisper || !o.exchange.whisper) return undefined;
  const fill = (tpl: string, n: number) => tpl.replace("{0}", String(n));
  return listing.whisper
    .replace("{0}", fill(o.item.whisper, o.item.amount))
    .replace("{1}", fill(o.exchange.whisper, o.exchange.amount));
}

// ---------------------------------------------------------------------------
// Results

export interface SearchResponse {
  id: string;
  result: string[];
  total: number;
}

export interface Listing {
  id: string;
  listing: {
    indexed: string;
    account?: { name?: string };
    price?: { type: string; amount: number; currency: string };
    whisper?: string;
  };
  item: ListingItem & {
    stackSize?: number;
    icon?: string;
  };
}

function listingQuality(l: Listing): number | undefined {
  const q = l.item.properties?.find((p) => p.name === "Quality")?.values?.[0]?.[0];
  const m = q?.match(/\d+/);
  return m ? Number(m[0]) : undefined;
}

export interface FetchResponse {
  result: (Listing | null)[];
}

/** One price row in the UI, already normalised to a unit price. */
export interface PriceRow {
  amount: number;
  currency: string;
  /** How many listings share this account + price. */
  count: number;
  account?: string;
  indexed: string;
  /** Bulk: how many the seller has. */
  stock?: number;
  ilvl?: number;
  quality?: number;
  whisper?: string;
  /** The listed item (first of the grouped listings), for the hover preview. */
  item?: ListingItem;
}

export function listingsToRows(listings: Listing[]): PriceRow[] {
  const rows: PriceRow[] = [];
  for (const l of listings) {
    const p = l.listing.price;
    if (!p) continue;
    const account = l.listing.account?.name;
    const prev = rows.find((r) => r.account === account && r.amount === p.amount && r.currency === p.currency);
    if (prev) {
      prev.count++;
      continue;
    }
    const quality = listingQuality(l);
    rows.push({
      amount: p.amount,
      currency: p.currency,
      count: 1,
      account,
      indexed: l.listing.indexed,
      ...(l.item.ilvl !== undefined ? { ilvl: l.item.ilvl } : {}),
      ...(quality !== undefined ? { quality } : {}),
      ...(l.listing.whisper ? { whisper: l.listing.whisper } : {}),
      item: l.item,
    });
  }
  return rows;
}

export function exchangeToRows(resp: ExchangeResponse): PriceRow[] {
  const rows: PriceRow[] = [];
  for (const r of Object.values(resp.result)) {
    const offer = r.listing.offers[0];
    if (!offer || offer.item.amount <= 0) continue;
    const whisper = exchangeWhisper(r.listing);
    rows.push({
      amount: offer.exchange.amount / offer.item.amount,
      currency: offer.exchange.currency,
      count: 1,
      account: r.listing.account?.name,
      indexed: r.listing.indexed,
      stock: offer.item.stock,
      ...(whisper ? { whisper } : {}),
    });
  }
  return rows;
}

export type Reliability = "high" | "moderate" | "low" | "very low";

export interface Estimate {
  value: number;
  low: number;
  high: number;
  reliability: Reliability;
}

/**
 * Estimated value from listings, in base units. The very cheapest listings are often
 * price-fixers or mistakes, so the estimate is the median of the cheapest ~third (at most 8),
 * and the range spans the 1st..(2n)th cheapest. Reliability grows with listings and shrinks
 * with spread.
 */
export function estimate(rows: PriceRow[], rates: Rates, total?: number): Estimate | undefined {
  const values: number[] = [];
  for (const r of rows) {
    const v = toBase(r, rates);
    if (v !== undefined && v > 0) values.push(v);
  }
  values.sort((a, b) => a - b);
  if (values.length === 0) return undefined;
  const n = Math.max(1, Math.min(8, Math.ceil(values.length / 3)));
  const head = values.slice(0, n);
  const mid = Math.floor(head.length / 2);
  const value = head.length % 2 ? head[mid] : (head[mid - 1] + head[mid]) / 2;
  const low = values[0];
  const high = values[Math.min(values.length - 1, n * 2 - 1)];
  const count = Math.max(total ?? 0, values.length);
  const spread = high / Math.max(low, 1e-9);
  const reliability: Reliability =
    count >= 20 && spread <= 2 ? "high" : count >= 10 && spread <= 4 ? "moderate" : count >= 4 ? "low" : "very low";
  return { value, low, high, reliability };
}

/** Value of one unit of each currency id, in the game's base unit (chaos for PoE1, divine for PoE2). */
export type Rates = Map<string, number>;

export function toBase(row: { amount: number; currency: string }, rates: Rates): number | undefined {
  const r = rates.get(row.currency);
  return r === undefined ? undefined : row.amount * r;
}

/** Median of the cheapest `n` rows (counting duplicates), in base units. */
export function medianBase(rows: PriceRow[], rates: Rates, n = 10): number | undefined {
  const values: number[] = [];
  for (const row of rows) {
    const v = toBase(row, rates);
    if (v === undefined) continue;
    for (let i = 0; i < row.count; i++) values.push(v);
  }
  values.sort((a, b) => a - b);
  const top = values.slice(0, n);
  if (top.length === 0) return undefined;
  const mid = Math.floor(top.length / 2);
  return top.length % 2 ? top[mid] : (top[mid - 1] + top[mid]) / 2;
}

export function sortRowsByBase(rows: PriceRow[], rates: Rates): PriceRow[] {
  return [...rows].sort((a, b) => (toBase(a, rates) ?? Infinity) - (toBase(b, rates) ?? Infinity));
}

/** Formats a base-unit value as the nicest currency: "1.4 div", "85 c", "12 ex". */
export function formatValue(game: Game, base: number, rates: Rates): string {
  const divine = rates.get("divine");
  if (game === "poe1") {
    if (divine && base >= divine * 0.95) return `${trim(base / divine)} div`;
    return `${trim(base)} c`;
  }
  // PoE2: base is divine.
  const exalted = rates.get("exalted");
  if (base >= 0.95 || !exalted) return `${trim(base)} div`;
  return `${trim(base / exalted)} ex`;
}

/**
 * The same value in the *other* main currency, so a listing shows something new:
 * PoE1 divine -> chaos, chaos -> nothing; PoE2 divine -> exalted, exalted -> divine.
 * Anything else (annul, alch, ...) -> the most readable main unit.
 */
export function alternateValue(game: Game, currency: string, base: number, rates: Rates): string | null {
  if (game === "poe1") {
    if (currency === "chaos") return null;
    if (currency === "divine") return `${trim(base)} c`;
    return formatValue(game, base, rates);
  }
  const exalted = rates.get("exalted");
  if (currency === "divine") return exalted ? `${trim(base / exalted)} ex` : null;
  if (currency === "exalted") return `${trim(base)} div`;
  return formatValue(game, base, rates);
}

function trim(n: number): string {
  if (n >= 100) return String(Math.round(n));
  if (n >= 10) return n.toFixed(1).replace(/\.0$/, "");
  return n.toFixed(2).replace(/\.?0+$/, "");
}

export function timeAgo(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (mins < 1) return t("justNow");
  if (mins < 60) return t("minutesAgo", { n: mins });
  const hours = Math.round(mins / 60);
  if (hours < 48) return t("hoursAgo", { n: hours });
  return t("daysAgo", { n: Math.round(hours / 24) });
}
