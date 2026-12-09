// The community wikis (poewiki.net / poe2wiki.net), read through the Cargo API they offer
// for tools: which uniques still drop, for the "which unique is it?" picker.
// Art comes from GGG's CDN via poe.ninja instead: the wikis put browser requests (and so
// <img> loads from the overlay) behind a bot check, and their bandwidth is donated.

import type { Getter } from "./ninja";
import type { Game } from "./parser";

export const WIKI: Record<Game, string> = {
  poe1: "https://www.poewiki.net",
  poe2: "https://www.poe2wiki.net",
};

interface CargoResponse {
  cargoquery?: { title: Record<string, string | null | undefined> }[];
}

export function wikiUniquesUrl(game: Game, baseType: string): string {
  const where = `items.base_item="${baseType.replace(/["\\]/g, "")}" AND items.rarity="Unique"`;
  const params = new URLSearchParams({
    action: "cargoquery",
    format: "json",
    tables: "items",
    fields: "items.name,items.drop_enabled",
    where,
    limit: "200",
  });
  return `${WIKI[game]}/w/api.php?${params}`;
}

/** Cargo hands back HTML-escaped text ("Aul&#039;s Uprising"). */
export function unescapeHtml(s: string): string {
  return s
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * Unique name -> whether it still drops, for every unique on a base type. Variants
 * (Impresence, Aul's Uprising) repeat a name: it drops if any of them does.
 */
export async function wikiDropEnabled(get: Getter, game: Game, baseType: string): Promise<Map<string, boolean>> {
  const data = await get<CargoResponse>(wikiUniquesUrl(game, baseType));
  const out = new Map<string, boolean>();
  for (const { title } of data.cargoquery ?? []) {
    const name = title.name ? unescapeHtml(title.name) : "";
    if (!name) continue;
    out.set(name, out.get(name) === true || title["drop enabled"] !== "0");
  }
  return out;
}
