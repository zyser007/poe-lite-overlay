// Turns a trade listing's item (from /api/trade/fetch) into tooltip lines for the
// hover preview in the results list (like PoE Overlay's eye icon).

/** A mod as the trade API sends it: an object now, a plain string in older answers. */
export type TradeMod =
  | string
  | {
      description?: string;
      domain?: string;
      flags?: { crafted?: boolean; fractured?: boolean };
      /** One entry per affix behind the line (two when a prefix and a suffix add up). */
      mods?: { name?: string; tier?: string; magnitudes?: TradeMagnitude[] | "" }[];
    };

/** The roll range of one number in the line ("min"/"max" come as strings). */
export interface TradeMagnitude {
  min: string | number;
  max: string | number;
}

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
  /** Where the roll sits in its range, 0..1 (like the % beside the item's own mods). */
  roll?: number;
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

const NUMBER = /[+-]?\d+(?:\.\d+)?/g;

/**
 * Roll quality of a line, 0..1: each number against its range from the API (summed over
 * the affixes behind the line), averaged over the numbers that can roll. Undefined when
 * nothing rolls (fixed values) or the numbers don't line up with the ranges.
 */
export function rollOf(m: TradeMod): number | undefined {
  if (typeof m === "string" || !m.description || !m.mods?.length) return undefined;
  const ranges: { lo: number; hi: number }[] = [];
  for (const affix of m.mods) {
    if (!Array.isArray(affix.magnitudes)) return undefined;
    affix.magnitudes.forEach((g, i) => {
      const lo = Number(g.min);
      const hi = Number(g.max);
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return;
      const r = (ranges[i] ??= { lo: 0, hi: 0 });
      r.lo += lo;
      r.hi += hi;
    });
  }
  const values = (stripMarkup(m.description).match(NUMBER) ?? []).map(Number);
  if (ranges.length === 0 || values.length !== ranges.length) return undefined;
  const fractions: number[] = [];
  ranges.forEach((r, i) => {
    if (r.hi === r.lo) return;
    let v = values[i];
    // "10% reduced X" is stored as -10: compare like with like.
    if (v > 0 && r.lo < 0 && r.hi < 0) v = -v;
    fractions.push(Math.min(1, Math.max(0, (v - r.lo) / (r.hi - r.lo))));
  });
  if (fractions.length === 0) return undefined;
  return fractions.reduce((a, b) => a + b, 0) / fractions.length;
}

function mods(list: TradeMod[] | undefined, kind: PreviewModKind): PreviewMod[] {
  const out: PreviewMod[] = [];
  for (const m of list ?? []) {
    // One description can span lines ("Monsters gain an Endurance Charge\nwhen hit").
    const lines = modText(m).split("\n").filter((l) => l.trim());
    const tier = typeof m === "string" ? undefined : m.mods?.[0]?.tier;
    // A two-line mod's numbers belong to both lines: show its roll once, on the first.
    const roll = rollOf(m);
    lines.forEach((text, i) => {
      out.push({
        text,
        kind: modKind(m, kind),
        ...(tier && i === 0 ? { tier } : {}),
        ...(roll !== undefined && i === 0 ? { roll } : {}),
      });
    });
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
