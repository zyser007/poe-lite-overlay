// poe.ninja economy data (documented at https://poe.ninja/docs/api).
// Base unit: chaos for PoE1, divine for PoE2 (each game's "core.primary").

import type { Game, ParsedItem } from "./parser";
import type { Rates } from "./trade";

export const NINJA = "https://poe.ninja";

/** Exchange overview types, most common first. */
export const EXCHANGE_TYPES: Record<Game, string[]> = {
  poe1: [
    "Currency", "Fragment", "DivinationCard", "Scarab", "Essence", "Fossil", "Resonator", "Oil",
    "DeliriumOrb", "Omen", "Tattoo", "Runegraft", "AllflameEmber", "Artifact", "DjinnCoin",
    "Ducat", "EnshroudingCrystal", "Astrolabe", "Thread",
  ],
  poe2: [
    "Currency", "Fragments", "Essences", "Runes", "SoulCores", "Ritual", "Expedition", "Delirium",
    "Breach", "Abyss", "UncutGems", "LineageSupportGems", "Idols", "Verisium",
  ],
};

/** Hints to try a likely type first, by item class / rarity. */
function exchangeTypeOrder(game: Game, item: ParsedItem): string[] {
  const all = EXCHANGE_TYPES[game];
  const first: string[] = [];
  const cls = item.itemClass ?? "";
  if (item.rarity === "Divination Card") first.push("DivinationCard");
  if (/Fragment/.test(cls)) first.push(game === "poe1" ? "Fragment" : "Fragments", "Scarab");
  if (/Omen/.test(cls) || /^Omen of/.test(item.typeLine)) first.push(game === "poe1" ? "Omen" : "Ritual");
  if (/Essence/.test(item.typeLine)) first.push(game === "poe1" ? "Essence" : "Essences");
  if (/Fossil/.test(item.typeLine)) first.push("Fossil");
  if (/Resonator/.test(item.typeLine)) first.push("Resonator");
  if (/ Oil$/.test(item.typeLine)) first.push("Oil");
  if (/Rune|Soul Core|Talisman/.test(cls)) first.push("Runes", "SoulCores");
  return [...new Set([...first.filter((t) => all.includes(t)), ...all])];
}

export const UNIQUE_TYPES: Record<Game, [RegExp, string][]> = {
  poe1: [
    [/Rings|Amulets|Belts|Trinkets/, "UniqueAccessory"],
    [/Flasks/, "UniqueFlask"],
    [/Abyss Jewels|Jewels/, "UniqueJewel"],
    [/Tinctures/, "UniqueTincture"],
    [/Maps/, "UniqueMap"],
    [/Relics/, "UniqueRelic"],
    [/Body Armours|Boots|Gloves|Helmets|Shields|Quivers/, "UniqueArmour"],
    [/.*/, "UniqueWeapon"],
  ],
  poe2: [
    [/Rings|Amulets|Belts/, "UniqueAccessories"],
    [/Charms/, "UniqueCharms"],
    [/Flasks/, "UniqueFlasks"],
    [/Jewels/, "UniqueJewels"],
    [/Relics/, "UniqueSanctumRelics"],
    [/Tablet/, "UniqueTablets"],
    [/Body Armours|Boots|Gloves|Helmets|Shields|Quivers|Foci|Bucklers/, "UniqueArmours"],
    [/.*/, "UniqueWeapons"],
  ],
};

export interface ExchangeOverview {
  core?: { primary: string; items?: { id: string; name: string; image?: string }[]; rates?: Record<string, number> };
  lines: {
    id: string;
    primaryValue: number;
    volumePrimaryValue?: number;
    sparkline?: { totalChange?: number; data?: (number | null)[] };
  }[];
  items: { id: string; name: string; image?: string; detailsId?: string }[];
}

/** GGG's image CDN; poe.ninja hands out "/gen/image/..." paths on it. */
export const POE_CDN = "https://web.poecdn.com";
/**
 * Art URL on GGG's CDN, or undefined. Other hosts are dropped (the overlay's CSP only allows
 * web.poecdn.com): poe.ninja's PoE2 data now points at assets.poe.ninja, which drew a
 * broken image; callers fall back to the trade site's own art or a text label.
 */
export const cdnImage = (path?: string) => {
  if (!path) return undefined;
  const url = path.startsWith("http") ? path : `${POE_CDN}${path}`;
  return url.startsWith(`${POE_CDN}/`) ? url : undefined;
};

export interface UniqueOverview {
  lines: {
    name: string;
    baseType?: string;
    links?: number;
    variant?: string;
    chaosValue?: number;
    primaryValue?: number;
    listingCount?: number;
    gemLevel?: number;
    gemQuality?: number;
    corrupted?: boolean;
    icon?: string;
  }[];
}

export type Getter = <T>(url: string) => Promise<T>;

const TTL_MS = 30 * 60_000;
const cache = new Map<string, { at: number; data: Promise<unknown> }>();

export function cached<T>(get: Getter, url: string): Promise<T> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data as Promise<T>;
  const data = get<T>(url);
  data.catch(() => cache.delete(url));
  cache.set(url, { at: Date.now(), data });
  return data;
}

const q = encodeURIComponent;

export function exchangeUrl(game: Game, league: string, type: string) {
  return `${NINJA}/${game}/api/economy/exchange/current/overview?league=${q(league)}&type=${type}`;
}

export function exchangeDetailsUrl(game: Game, league: string, type: string, id: string) {
  return `${NINJA}/${game}/api/economy/exchange/current/details?league=${q(league)}&type=${type}&id=${q(id)}`;
}

export function itemOverviewUrl(game: Game, league: string, type: string) {
  return `${NINJA}/${game}/api/economy/stash/current/item/overview?league=${q(league)}&type=${type}`;
}

export interface NinjaPrice {
  /** In the game's base unit. */
  value: number;
  /** Listings or trade volume, as a confidence hint. */
  volume?: number;
  source: string;
  /** % change over the last 7 days, and the daily points behind it. */
  change?: number;
  spark?: number[];
  icon?: string;
  /**
   * The direct exchange pair to display ("1 ⇄ 121 chaos"): what you actually get selling
   * for that currency, from poe.ninja's per-pair details. `primaryValue` is instead derived
   * from the highest-volume pair (often divine), so it can differ by 10%+.
   */
  pair?: { currency: string; rate: number; change?: number; spark?: number[] };
}

interface ExchangeDetails {
  pairs: { id: string; rate: number; volumePrimaryValue?: number; history?: { timestamp: string; rate: number }[] }[];
}

/**
 * Picks the pair to show: chaos (PoE1) / exalted (PoE2) for things worth under a divine,
 * divine for more expensive ones; falls back to the highest-volume pair.
 * The 7-day change compares the latest daily rate with the one 7 days earlier.
 */
export function pickPair(game: Game, baseValue: number, divineInBase: number, details: ExchangeDetails): NinjaPrice["pair"] {
  const cheap = game === "poe1" ? baseValue < divineInBase * 0.95 : baseValue < 0.95;
  const wanted = cheap ? (game === "poe1" ? "chaos" : "exalted") : "divine";
  const pairs = details.pairs ?? [];
  const p =
    pairs.find((x) => x.id === wanted) ??
    [...pairs].sort((a, b) => (b.volumePrimaryValue ?? 0) - (a.volumePrimaryValue ?? 0))[0];
  if (!p || !(p.rate > 0)) return undefined;
  const hist = (p.history ?? []).slice(0, 8); // newest first, daily
  const oldest = hist[hist.length - 1]?.rate;
  const change = hist.length > 1 && oldest ? ((hist[0].rate - oldest) / oldest) * 100 : undefined;
  const spark = hist.map((x) => x.rate).reverse();
  return {
    currency: p.id,
    rate: p.rate,
    ...(change !== undefined ? { change: Math.round(change * 10) / 10 } : {}),
    ...(spark.length > 1 ? { spark } : {}),
  };
}

/** Price of a currency-like item (anything on poe.ninja's exchange pages) by its name. */
export async function ninjaExchangePrice(
  get: Getter,
  game: Game,
  league: string,
  item: ParsedItem,
): Promise<NinjaPrice | undefined> {
  const name = item.name ?? item.typeLine;
  for (const type of exchangeTypeOrder(game, item)) {
    const data = await cached<ExchangeOverview>(get, exchangeUrl(game, league, type));
    const entry = data.items?.find((i) => i.name === name);
    if (!entry) continue;
    const line = data.lines.find((l) => l.id === entry.id);
    if (!line) continue;
    const spark = line.sparkline?.data?.filter((v): v is number => typeof v === "number");
    const price: NinjaPrice = {
      value: line.primaryValue,
      volume: line.volumePrimaryValue,
      source: `poe.ninja ${type}`,
      ...(line.sparkline?.totalChange !== undefined ? { change: line.sparkline.totalChange } : {}),
      ...(spark && spark.length > 1 ? { spark } : {}),
      ...(entry.image ? { icon: cdnImage(entry.image) } : {}),
    };
    try {
      const details = await cached<ExchangeDetails>(get, exchangeDetailsUrl(game, league, type, entry.detailsId ?? entry.id));
      // core.rates.divine is divines per chaos (PoE1), so one divine = 1 / that, in chaos.
      const divineInBase = game === "poe1" ? 1 / (data.core?.rates?.divine ?? 1 / 200) : 1;
      const pair = pickPair(game, line.primaryValue, divineInBase, details);
      if (pair) price.pair = pair;
    } catch {
      /* details are a nicety; the overview value is still right */
    }
    return price;
  }
  return undefined;
}

/** Price of a unique by name (and links for PoE1 5L/6L variants). */
export async function ninjaUniquePrice(
  get: Getter,
  game: Game,
  league: string,
  item: ParsedItem,
): Promise<NinjaPrice | undefined> {
  // Unidentified uniques count too once the user picked which one it is.
  if (item.rarity !== "Unique" || !item.name) return undefined;
  const cls = item.itemClass ?? "";
  const type = UNIQUE_TYPES[game].find(([re]) => re.test(cls))![1];
  const data = await cached<UniqueOverview>(get, itemOverviewUrl(game, league, type));
  const candidates = data.lines.filter((l) => l.name === item.name && (!l.baseType || l.baseType === item.typeLine));
  if (candidates.length === 0) return undefined;
  const links = item.links !== undefined && item.links >= 5 ? item.links : undefined;
  const line =
    candidates.find((l) => (l.links ?? undefined) === links && !l.variant) ??
    candidates.find((l) => (l.links ?? undefined) === links) ??
    (links === undefined ? undefined : candidates.find((l) => !l.links));
  if (!line) return undefined;
  const value = game === "poe1" ? line.chaosValue : line.primaryValue;
  if (value === undefined) return undefined;
  return { value, volume: line.listingCount, source: `poe.ninja ${type}` };
}

/**
 * Unique name -> icon URL (on GGG's image CDN) for the item class, for the picker.
 * poe.ninja lists only uniques someone is selling in that league; for the `wanted` names it
 * lacks (e.g. nobody sells Dreadsurge in a new league), Standard usually still has the icon.
 */
export async function ninjaUniqueIcons(
  get: Getter,
  game: Game,
  league: string,
  itemClass: string,
  wanted: string[] = [],
): Promise<Map<string, string>> {
  const type = UNIQUE_TYPES[game].find(([re]) => re.test(itemClass))![1];
  const icons = new Map<string, string>();
  const add = (data: UniqueOverview) => {
    for (const l of data.lines) {
      const icon = cdnImage(l.icon);
      if (icon && !icons.has(l.name)) icons.set(l.name, icon);
    }
  };
  add(await cached<UniqueOverview>(get, itemOverviewUrl(game, league, type)));
  if (league !== STANDARD && wanted.some((n) => !icons.has(n))) {
    try {
      add(await cached<UniqueOverview>(get, itemOverviewUrl(game, STANDARD, type)));
    } catch {
      // The league's icons are still worth showing.
    }
  }
  return icons;
}

const STANDARD = "Standard";

/**
 * Rates for every currency id the trade site uses, in the base unit.
 * poe.ninja and the trade site share display names, so we join on name.
 */
export async function loadRates(
  get: Getter,
  game: Game,
  league: string,
  tradeIdsByName: Map<string, string>,
): Promise<Rates> {
  return (await loadCurrency(get, game, league, tradeIdsByName)).rates;
}

/** Rates plus an icon per trade currency id ("divine" -> CDN image url). */
export async function loadCurrency(
  get: Getter,
  game: Game,
  league: string,
  tradeIdsByName: Map<string, string>,
): Promise<{ rates: Rates; icons: Map<string, string> }> {
  const data = await cached<ExchangeOverview>(get, exchangeUrl(game, league, "Currency"));
  const rates: Rates = new Map();
  const icons = new Map<string, string>();
  const valueById = new Map(data.lines.map((l) => [l.id, l.primaryValue]));
  for (const item of [...(data.core?.items ?? []), ...(data.items ?? [])]) {
    const tradeId = tradeIdsByName.get(item.name);
    if (!tradeId) continue;
    const v = valueById.get(item.id);
    if (v !== undefined && !rates.has(tradeId)) rates.set(tradeId, v);
    const icon = cdnImage(item.image);
    if (icon && !icons.has(tradeId)) icons.set(tradeId, icon);
  }
  // The base unit is worth exactly 1 of itself.
  rates.set(game === "poe1" ? "chaos" : "divine", 1);
  return { rates, icons };
}
