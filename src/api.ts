// Network layer: every request goes through the Rust backend (poe_request) and the rate limiter.

import { invoke } from "@tauri-apps/api/core";
import { t } from "./i18n";
import { cdnImage, loadCurrency, loadRates, ninjaExchangePrice, ninjaUniqueIcons, ninjaUniquePrice, type Getter, type NinjaPrice } from "./ninja";
import type { Game, ParsedItem } from "./parser";
import { RateLimiter } from "./ratelimit";
import { wikiDropEnabled } from "./wiki";
import {
  buildBaseTypeIndex,
  buildStatIndex,
  type BaseTypeIndex,
  type ItemsApiResponse,
  type StatIndex,
  type StatsApiResponse,
} from "./stats";
import {
  buildExchangeQuery,
  ENDPOINTS,
  exchangeToRows,
  listingsToRows,
  type ExchangeResponse,
  type FetchResponse,
  type Listing,
  type PriceRow,
  type Rates,
  type SearchResponse,
  type TradeQuery,
} from "./trade";

interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

type Kind = "search" | "fetch" | "exchange" | "data" | "ninja" | "wiki";

// Conservative defaults until the first response tells us the real limits.
const limiter = new RateLimiter({
  search: [
    { hits: 5, periodSec: 10 },
    { hits: 15, periodSec: 60 },
  ],
  fetch: [{ hits: 10, periodSec: 5 }],
  exchange: [
    { hits: 5, periodSec: 10 },
    { hits: 15, periodSec: 60 },
  ],
  data: [{ hits: 6, periodSec: 10 }],
  ninja: [{ hits: 10, periodSec: 10 }],
  wiki: [{ hits: 4, periodSec: 10 }],
});

export class ApiError extends Error {}

/** How long a new search would have to wait for GGG's rate limit, in ms (0 = go now). */
export function searchWaitMs(mode: "items" | "exchange"): number {
  return limiter.waitTime(mode === "exchange" ? "exchange" : "search");
}

async function request<T>(kind: Kind, method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
  await limiter.acquire(kind);
  const resp = await invoke<HttpResponse>("poe_request", {
    method,
    url,
    body: body === undefined ? null : JSON.stringify(body),
  });
  limiter.update(kind, resp.headers, resp.status);
  if (resp.status === 429) throw new ApiError(t("rateLimitedShort"));
  if (resp.status >= 400) {
    let message = `HTTP ${resp.status}`;
    try {
      message = JSON.parse(resp.body)?.error?.message ?? message;
    } catch {
      /* body was not JSON */
    }
    throw new ApiError(message);
  }
  return JSON.parse(resp.body) as T;
}

export const ninjaGet: Getter = <T>(url: string) => request<T>("ninja", "GET", url);
const wikiGet: Getter = <T>(url: string) => request<T>("wiki", "GET", url);

/** League ids from the trade site (current temp league first). */
export async function loadLeagues(game: Game): Promise<string[]> {
  const r = await request<{ result: { id: string }[] }>("data", "GET", `${ENDPOINTS[game].api}/data/leagues`);
  return r.result.map((l) => l.id);
}

export interface GameData {
  stats: StatIndex;
  bases: BaseTypeIndex;
  leagues: string[];
  categories: Set<string>;
  /** Display name -> static trade id ("Divine Orb" -> "divine"). */
  staticIds: Map<string, string>;
  /** Static trade id -> its art on GGG's CDN (from the trade site's own data). */
  staticImages: Map<string, string>;
}

interface StaticResponse {
  result: { id: string; entries: { id: string; text: string; image?: string }[] }[];
}
interface FiltersResponse {
  result: { id: string; filters: { id: string; option?: { options: { id: string | null }[] } }[] }[];
}

/** Names and art of everything with a static trade id (currency, fragments, ...). */
export function indexStatics(statics: StaticResponse): { staticIds: Map<string, string>; staticImages: Map<string, string> } {
  const staticIds = new Map<string, string>();
  const staticImages = new Map<string, string>();
  for (const group of statics.result) {
    for (const e of group.entries) {
      if (e.text && !staticIds.has(e.text)) staticIds.set(e.text, e.id);
      const image = cdnImage(e.image);
      if (image && !staticImages.has(e.id)) staticImages.set(e.id, image);
    }
  }
  return { staticIds, staticImages };
}

const cache = new Map<Game, Promise<GameData>>();

export function loadGameData(game: Game): Promise<GameData> {
  let p = cache.get(game);
  if (!p) {
    const api = ENDPOINTS[game].api;
    p = (async () => {
      const [stats, items, leagues, filters, statics] = await Promise.all([
        request<StatsApiResponse>("data", "GET", `${api}/data/stats`),
        request<ItemsApiResponse>("data", "GET", `${api}/data/items`),
        request<{ result: { id: string }[] }>("data", "GET", `${api}/data/leagues`),
        request<FiltersResponse>("data", "GET", `${api}/data/filters`),
        request<StaticResponse>("data", "GET", `${api}/data/static`),
      ]);
      const categories = new Set<string>();
      const typeFilters = filters.result.find((g) => g.id === "type_filters");
      for (const o of typeFilters?.filters.find((f) => f.id === "category")?.option?.options ?? []) {
        if (o.id) categories.add(o.id);
      }
      const { staticIds, staticImages } = indexStatics(statics);
      return {
        stats: buildStatIndex(stats),
        bases: buildBaseTypeIndex(items),
        leagues: leagues.result.map((l) => l.id),
        categories,
        staticIds,
        staticImages,
      };
    })();
    // Don't cache failures: let the next price check retry.
    p.catch(() => cache.delete(game));
    cache.set(game, p);
  }
  return p;
}

export interface SearchResult {
  queryId: string;
  total: number;
  rows: PriceRow[];
  /** Trade-site URL to open the same search in a browser. */
  siteUrl: string;
}

/** Item search: fetches the 20 cheapest listings (2 fetch calls of 10). */
export async function searchListings(game: Game, league: string, query: TradeQuery): Promise<SearchResult> {
  const ep = ENDPOINTS[game];
  const search = await request<SearchResponse>("search", "POST", ep.search(league), query);
  const listings: Listing[] = [];
  for (const chunk of [search.result.slice(0, 10), search.result.slice(10, 20)]) {
    if (chunk.length === 0) break;
    const fetched = await request<FetchResponse>("fetch", "GET", ep.fetch(chunk, search.id));
    listings.push(...fetched.result.filter((l): l is Listing => l !== null));
  }
  return {
    queryId: search.id,
    total: search.total,
    rows: listingsToRows(listings),
    siteUrl: ep.site(league, search.id),
  };
}

/** Bulk exchange search for anything with a static trade id. */
export async function searchExchange(
  game: Game,
  league: string,
  wantId: string,
  have: string | null = null,
): Promise<SearchResult> {
  const ep = ENDPOINTS[game];
  const resp = await request<ExchangeResponse>("exchange", "POST", ep.exchange(league), buildExchangeQuery(game, wantId, have));
  return {
    queryId: resp.id,
    total: resp.total,
    rows: exchangeToRows(resp),
    siteUrl: ep.exchangeSite(league, resp.id),
  };
}

export function getRates(game: Game, league: string, data: GameData): Promise<Rates> {
  return loadRates(ninjaGet, game, league, data.staticIds);
}

/** Rates from poe.ninja; currency art from the trade site's data (GGG's CDN) first. */
export async function getCurrency(game: Game, league: string, data: GameData) {
  const c = await loadCurrency(ninjaGet, game, league, data.staticIds);
  for (const [id, url] of data.staticImages) c.icons.set(id, url);
  return c;
}

/** Writes one line to the local price-check log (best effort; never throws). */
export function logPriceCheck(entry: Record<string, unknown>) {
  try {
    void invoke("price_log_append", { line: JSON.stringify(entry) }).catch(() => undefined);
  } catch {
    /* not running inside Tauri */
  }
}

export interface UniqueInfo {
  /** Art on GGG's CDN, via poe.ninja. */
  icon?: string;
  /** From the wiki; false for uniques that no longer drop. Unknown if the wiki is unreachable. */
  dropEnabled?: boolean;
}

// Wiki answers change only with patches: keep them for the app's lifetime.
const wikiCache = new Map<string, Promise<Map<string, boolean>>>();

async function dropStatus(game: Game, baseType: string): Promise<Map<string, boolean>> {
  const key = `${game}|${baseType}`;
  let pending = wikiCache.get(key);
  if (!pending) {
    pending = wikiDropEnabled(wikiGet, game, baseType);
    wikiCache.set(key, pending);
  }
  try {
    return await pending;
  } catch {
    wikiCache.delete(key); // try again next time
    return new Map();
  }
}

/** Art (poe.ninja) and drop status (wiki) of the picker's uniques; either may be missing. */
export async function getUniqueInfo(
  game: Game,
  league: string,
  itemClass: string,
  baseType: string,
  names: string[],
): Promise<Map<string, UniqueInfo>> {
  const [icons, drops] = await Promise.all([
    ninjaUniqueIcons(ninjaGet, game, league, itemClass, names).catch(() => new Map<string, string>()),
    dropStatus(game, baseType),
  ]);
  const out = new Map<string, UniqueInfo>();
  for (const name of names) {
    const icon = icons.get(name);
    const dropEnabled = drops.get(name);
    out.set(name, { ...(icon ? { icon } : {}), ...(dropEnabled !== undefined ? { dropEnabled } : {}) });
  }
  return out;
}

/** poe.ninja price for currency-like items and uniques; undefined when poe.ninja has none. */
export async function getNinjaPrice(game: Game, league: string, item: ParsedItem, exchangeable: boolean): Promise<NinjaPrice | undefined> {
  if (exchangeable) return ninjaExchangePrice(ninjaGet, game, league, item);
  if (item.rarity === "Unique") return ninjaUniquePrice(ninjaGet, game, league, item);
  // Lineage gems never have listings on the trade site (11 of 11 real checks found 0, Dec 2026).
  if (item.rarity === "Gem" && item.itemClass === "Support Gems") return ninjaExchangePrice(ninjaGet, game, league, item);
  return undefined;
}
