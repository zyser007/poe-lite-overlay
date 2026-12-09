// Turns a trade listing's item (from /api/trade/fetch) into tooltip lines for the
// hover preview in the results list (like PoE Overlay's eye icon).

/** A mod as the trade API sends it: an object now, a plain string in older answers. */
export type TradeMod =
  | string
  | {
      description?: string;
      domain?: string;
      flags?: { crafted?: boolean; fractured?: boolean };
      mods?: { name?: string; tier?: string }[];
    };

export interface TradeProperty {
  name: string;
  values: [string, number][];
  displayMode?: number;
}

/** The parts of a listed item the preview uses. */
export interface ListingItem {
  name?: string;
  typeLine?: string;
  baseType?: string;
  rarity?: string;
  frameTypeId?: string;
  ilvl?: number;
  identified?: boolean;
  corrupted?: boolean;
  mutated?: boolean;
  fractured?: boolean;
  synthesised?: boolean;
  properties?: TradeProperty[];
  requirements?: TradeProperty[];
  sockets?: { group: number; sColour?: string }[];
  enchantMods?: TradeMod[];
  implicitMods?: TradeMod[];
  fracturedMods?: TradeMod[];
  explicitMods?: TradeMod[];
  craftedMods?: TradeMod[];
  mutatedMods?: TradeMod[];
  note?: string;
}

export type PreviewModKind = "enchant" | "implicit" | "explicit" | "crafted" | "fractured" | "mutated";

export interface PreviewMod {
  text: string;
  kind: PreviewModKind;
  /** Advanced-copy style tier, e.g. "P1" / "S0", when the API gives one. */
  tier?: string;
}

export interface ItemPreview {
  /** One or two header lines (name, base). */
  title: string[];
  /** CSS rarity key: normal, magic, rare, unique, gem, currency, card. */
  rarity: string;
  props: string[];
  requirements?: string;
  sockets?: string;
  itemLevel?: number;
  /** Mod blocks in tooltip order; empty blocks are left out. */
  blocks: PreviewMod[][];
  corrupted: boolean;
  unidentified: boolean;
  note?: string;
}

/** "[PlayerItemRarity|Item Rarity]" -> "Item Rarity", "[Shaper]" -> "Shaper". */
export function stripMarkup(s: string): string {
  return s.replace(/\[([^\]|]*)\|([^\]]*)\]/g, "$2").replace(/\[([^\]]*)\]/g, "$1");
}

export function propertyText(p: TradeProperty): string {
  const name = stripMarkup(p.name);
  const values = (p.values ?? []).map((v) => stripMarkup(String(v[0])));
  // "Stored Experience: {0}" style names carry their own placeholders.
  if (/\{\d+\}/.test(name)) return name.replace(/\{(\d+)\}/g, (_, i) => values[Number(i)] ?? "");
  if (values.length === 0) return name;
  if (p.displayMode === 1) return `${values.join(", ")} ${name}`;
  return `${name}: ${values.join(", ")}`;
}

function modText(m: TradeMod): string {
  return stripMarkup(typeof m === "string" ? m : (m.description ?? ""));
}

function modKind(m: TradeMod, fallback: PreviewModKind): PreviewModKind {
  if (typeof m === "string") return fallback;
  if (m.flags?.fractured || m.domain === "fractured") return "fractured";
  if (m.flags?.crafted || m.domain === "crafted") return "crafted";
  return fallback;
}

function mods(list: TradeMod[] | undefined, kind: PreviewModKind): PreviewMod[] {
  const out: PreviewMod[] = [];
  for (const m of list ?? []) {
    // One description can span lines ("Monsters gain an Endurance Charge\nwhen hit").
    for (const text of modText(m).split("\n")) {
      if (!text.trim()) continue;
      const tier = typeof m === "string" ? undefined : m.mods?.[0]?.tier;
      out.push({ text, kind: modKind(m, kind), ...(tier ? { tier } : {}) });
    }
  }
  return out;
}

const RARITY_KEYS: Record<string, string> = {
  Normal: "normal",
  Magic: "magic",
  Rare: "rare",
  Unique: "unique",
  Gem: "gem",
  Currency: "currency",
  DivinationCard: "card",
};

/** "R-G-B W": linked sockets joined with "-", groups apart. */
export function socketText(sockets: ListingItem["sockets"]): string | undefined {
  if (!sockets?.length) return undefined;
  const groups: string[][] = [];
  for (const s of sockets) (groups[s.group] ??= []).push(s.sColour ?? "?");
  return groups
    .filter(Boolean)
    .map((g) => g.join("-"))
    .join(" ");
}

export function previewOf(item: ListingItem): ItemPreview {
  const name = stripMarkup(item.name ?? "");
  const type = stripMarkup(item.typeLine ?? item.baseType ?? "");
  const rarity = RARITY_KEYS[item.frameTypeId ?? item.rarity ?? ""] ?? RARITY_KEYS[item.rarity ?? ""] ?? "normal";
  // In game: "Requires Level 51, 123 Str" (no colons).
  const reqs = (item.requirements ?? []).map((r) => propertyText(r).replace(/^([^:]+): /, "$1 "));
  const explicit = mods(item.explicitMods, "explicit");
  // Older answers list crafted/fractured separately; newer ones flag them inside explicitMods.
  const fractured = mods(item.fracturedMods, "fractured");
  const crafted = mods(item.craftedMods, "crafted");
  const blocks = [
    mods(item.enchantMods, "enchant"),
    mods(item.implicitMods, "implicit"),
    [...fractured, ...explicit, ...crafted, ...mods(item.mutatedMods, "mutated")],
  ].filter((b) => b.length > 0);
  const note = item.note?.trim();
  return {
    title: name ? [name, type] : [type],
    rarity,
    props: (item.properties ?? []).map(propertyText),
    ...(reqs.length ? { requirements: `Requires ${reqs.join(", ")}` } : {}),
    ...(socketText(item.sockets) ? { sockets: socketText(item.sockets) } : {}),
    ...(item.ilvl ? { itemLevel: item.ilvl } : {}),
    blocks,
    corrupted: item.corrupted === true,
    unidentified: item.identified === false,
    ...(note ? { note } : {}),
  };
}
