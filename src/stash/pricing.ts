// Prices stash items with poe.ninja and turns a set of tabs into a snapshot.

import {
  cached,
  EXCHANGE_TYPES,
  exchangeUrl,
  itemOverviewUrl,
  primaryInBase,
  UNIQUE_TYPES,
  type ExchangeOverview,
  type Getter,
  type UniqueOverview,
} from "../ninja";
import type { Game } from "../parser";

/** The parts of the website's item JSON we use (same shape as the official API Item). */
export interface ApiItem {
  name?: string;
  typeLine: string;
  baseType?: string;
  frameType?: number;
  frameTypeId?: string;
  stackSize?: number;
  identified?: boolean;
  corrupted?: boolean;
  icon?: string;
  sockets?: { group: number }[];
  properties?: { name: string; values: [string, number][] }[];
}

export interface StashTabInfo {
  /** Display name */
  n: string;
  /** Index used by tabIndex= */
  i: number;
  id: string;
  type: string;
  hidden?: boolean;
  colour?: { r: number; g: number; b: number };
}

export interface PriceBook {
  game: Game;
  /** Name -> value of one unit, for anything on poe.ninja's exchange pages. */
  exchange: Map<string, { value: number; icon?: string }>;
  /** `${name}|${baseType}` -> variants by link count. */
  uniques: Map<string, { links?: number; value: number; icon?: string }[]>;
  /** PoE1 gems: name -> variants. */
  gems: Map<string, { level: number; quality: number; corrupted: boolean; value: number; icon?: string }[]>;
  /** Value of one divine in the base unit (chaos for PoE1, 1 for PoE2). */
  divine: number;
}

const NINJA_IMAGE = "https://web.poecdn.com";

export async function buildPriceBook(
  get: Getter,
  game: Game,
  league: string,
  onProgress?: (done: number, total: number) => void,
): Promise<PriceBook> {
  const exchangeTypes = EXCHANGE_TYPES[game];
  const uniqueTypes = [...new Set(UNIQUE_TYPES[game].map(([, t]) => t))];
  const gemTypes = game === "poe1" ? ["SkillGem"] : [];
  const total = exchangeTypes.length + uniqueTypes.length + gemTypes.length;
  let done = 0;
  const tick = () => onProgress?.(++done, total);

  const book: PriceBook = { game, exchange: new Map(), uniques: new Map(), gems: new Map(), divine: 1 };

  // Sequential on purpose: poe.ninja asks clients to be gentle, and results are cached for 30 min.
  for (const type of exchangeTypes) {
    try {
      const data = await cached<ExchangeOverview>(get, exchangeUrl(game, league, type));
      const f = await primaryInBase(get, game, league, data.core);
      if (f === undefined) throw new Error("no base unit");
      const values = new Map(data.lines.map((l) => [l.id, l.primaryValue * f]));
      for (const item of data.items ?? []) {
        const value = values.get(item.id);
        if (value !== undefined && !book.exchange.has(item.name)) {
          book.exchange.set(item.name, { value, ...(item.image ? { icon: absoluteIcon(item.image) } : {}) });
        }
      }
    } catch {
      /* one missing category should not fail the snapshot */
    }
    tick();
  }
  for (const type of uniqueTypes) {
    try {
      const data = await cached<UniqueOverview>(get, itemOverviewUrl(game, league, type));
      const f = game === "poe1" ? 1 : await primaryInBase(get, game, league, data.core);
      if (f === undefined) throw new Error("no base unit");
      for (const l of data.lines) {
        const value = game === "poe1" ? l.chaosValue : l.primaryValue === undefined ? undefined : l.primaryValue * f;
        if (value === undefined) continue;
        const key = `${l.name}|${l.baseType ?? ""}`;
        const list = book.uniques.get(key) ?? [];
        list.push({ ...(l.links ? { links: l.links } : {}), value, ...(l.icon ? { icon: l.icon } : {}) });
        book.uniques.set(key, list);
      }
    } catch {
      /* skip */
    }
    tick();
  }
  for (const type of gemTypes) {
    try {
      const data = await cached<UniqueOverview>(get, itemOverviewUrl(game, league, type));
      for (const l of data.lines) {
        if (l.chaosValue === undefined || l.gemLevel === undefined) continue;
        const list = book.gems.get(l.name) ?? [];
        list.push({
          level: l.gemLevel,
          quality: l.gemQuality ?? 0,
          corrupted: !!l.corrupted,
          value: l.chaosValue,
          ...(l.icon ? { icon: l.icon } : {}),
        });
        book.gems.set(l.name, list);
      }
    } catch {
      /* skip */
    }
    tick();
  }

  book.divine = game === "poe1" ? book.exchange.get("Divine Orb")?.value ?? 0 : 1;
  return book;
}

/** poe.ninja gives "/gen/image/..." paths, which live on GGG's image CDN. */
function absoluteIcon(image: string): string {
  return image.startsWith("http") ? image : `${NINJA_IMAGE}${image}`;
}

const isUnique = (i: ApiItem) => i.frameType === 3 || i.frameTypeId === "unique";
const isGem = (i: ApiItem) => i.frameType === 4 || i.frameTypeId === "gem";

function propertyNumber(item: ApiItem, name: string): number | undefined {
  const p = item.properties?.find((x) => x.name === name);
  const raw = p?.values?.[0]?.[0];
  if (raw === undefined) return undefined;
  const m = raw.match(/-?\d+/);
  return m ? Number(m[0]) : undefined;
}

export function linkCount(item: ApiItem): number {
  const groups = new Map<number, number>();
  for (const s of item.sockets ?? []) groups.set(s.group, (groups.get(s.group) ?? 0) + 1);
  return Math.max(0, ...groups.values());
}

export interface PricedItem {
  key: string;
  name: string;
  quantity: number;
  unit: number;
  total: number;
  icon?: string;
}

/** Prices one item; undefined when poe.ninja has no price for it (rares, bases, ...). */
export function priceItem(item: ApiItem, book: PriceBook): PricedItem | undefined {
  const quantity = item.stackSize ?? 1;

  if (isUnique(item)) {
    if (!item.name || item.identified === false) return undefined;
    const variants = book.uniques.get(`${item.name}|${item.baseType ?? item.typeLine}`);
    if (!variants) return undefined;
    const links = linkCount(item);
    const wanted = links >= 5 ? links : undefined;
    const v = variants.find((x) => x.links === wanted) ?? (wanted === undefined ? undefined : variants.find((x) => !x.links));
    if (!v) return undefined;
    return { key: `${item.name}${wanted ? ` ${wanted}L` : ""}`, name: item.name, quantity: 1, unit: v.value, total: v.value, icon: item.icon ?? v.icon };
  }

  if (isGem(item) && book.gems.size > 0) {
    const variants = book.gems.get(item.typeLine);
    if (!variants) return undefined;
    const level = propertyNumber(item, "Level") ?? 1;
    const quality = propertyNumber(item, "Quality") ?? 0;
    const corrupted = !!item.corrupted;
    const same = variants.filter((g) => g.level === level && g.corrupted === corrupted);
    // Best match: highest listed quality that does not exceed ours.
    const v =
      same.filter((g) => g.quality <= quality).sort((a, b) => b.quality - a.quality)[0] ??
      same.sort((a, b) => a.quality - b.quality)[0];
    if (!v) return undefined;
    const key = `${item.typeLine} ${level}/${quality}${corrupted ? "c" : ""}`;
    return { key, name: key, quantity: 1, unit: v.value, total: v.value, icon: item.icon ?? v.icon };
  }

  const ex = book.exchange.get(item.typeLine) ?? (item.baseType ? book.exchange.get(item.baseType) : undefined);
  if (ex) {
    return {
      key: item.typeLine,
      name: item.typeLine,
      quantity,
      unit: ex.value,
      total: ex.value * quantity,
      icon: item.icon ?? ex.icon,
    };
  }
  return undefined;
}

export interface TabValue {
  id: string;
  name: string;
  value: number;
  items: number;
  priced: number;
}

export interface Snapshot {
  at: string;
  game: Game;
  league: string;
  /** Total in the base unit (chaos for PoE1, divine for PoE2). */
  total: number;
  /** Value of one divine in the base unit at snapshot time. */
  divine: number;
  tabs: TabValue[];
  /** Top items by total value. */
  top: PricedItem[];
}

export function summarize(
  game: Game,
  league: string,
  book: PriceBook,
  tabs: { info: StashTabInfo; items: ApiItem[] }[],
  topN = 40,
  at = new Date().toISOString(),
): Snapshot {
  const byKey = new Map<string, PricedItem>();
  const tabValues: TabValue[] = [];
  let total = 0;
  for (const { info, items } of tabs) {
    let tabTotal = 0;
    let priced = 0;
    for (const item of items) {
      const p = priceItem(item, book);
      if (!p) continue;
      priced++;
      tabTotal += p.total;
      const prev = byKey.get(p.key);
      if (prev) {
        prev.quantity += p.quantity;
        prev.total += p.total;
      } else {
        byKey.set(p.key, { ...p });
      }
    }
    total += tabTotal;
    tabValues.push({ id: info.id, name: info.n, value: round2(tabTotal), items: items.length, priced });
  }
  const top = [...byKey.values()]
    .sort((a, b) => b.total - a.total)
    .slice(0, topN)
    .map((p) => ({ ...p, total: round2(p.total), unit: round2(p.unit) }));
  return { at, game, league, total: round2(total), divine: book.divine, tabs: tabValues, top };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
