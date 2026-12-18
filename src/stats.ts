// Matches item mod lines to trade API stat ids (from /data/stats), computes pseudo totals,
// and resolves base types (from /data/items).

import type { Game, ModLine, ModType, ParsedItem } from "./parser";

export interface StatEntry {
  id: string;
  text: string;
  type: string;
}

export interface StatsApiResponse {
  result: { id?: string; label: string; entries: StatEntry[] }[];
}

export interface ItemsApiResponse {
  result: {
    id?: string;
    label: string;
    entries: { name?: string; type: string; text?: string; disc?: string; flags?: { unique?: boolean } }[];
  }[];
}

export interface StatIndex {
  /** key: `${type}|${template}` */
  byKey: Map<string, StatEntry>;
  /** key: `${type}|${fuzzyKey(text)}`, last-resort matching. */
  fuzzy: Map<string, StatEntry>;
}

export type ModKind = ModType | "pseudo";

export interface MatchedMod {
  /** Display text (multi-line mods joined with " / "). */
  line: string;
  modType: ModKind;
  stat: StatEntry;
  /** Value in the stat's own direction (e.g. "10% reduced" on an "increased" stat is -10). */
  value: number | undefined;
  tier?: number;
  generation?: ModLine["generation"];
  /** Roll range of the value (advanced copy), in the same direction as `value`. */
  range?: [number, number];
  enabled: boolean;
  min: number | undefined;
  max?: number | undefined;
  /** For pseudo mods: true when this pseudo replaces the individual mods it sums. */
  coversIds?: string[];
  /** Second+ line of a hybrid mod (one affix, several stats): never auto-ticked. */
  secondary?: boolean;
  /** Foulborn (mutated) replacement mod. */
  mutated?: boolean;
}

/** Local stats ("... (Local)") are already counted in the item's own armour/evasion/ES/DPS. */
export const isLocalStat = (m: MatchedMod) => m.stat.text.endsWith("(Local)");

const NUMBER = /\d+(?:\.\d+)?/g;

/** Loose key: no signs, numbers and "an/a additional" as #, plural "s" dropped, lower case. */
export function fuzzyKey(text: string): string {
  return text
    .toLowerCase()
    // PoE1 Mageblood: "Flasks constantly apply their ... Effects", listed as "applies its ... Effect".
    .replace(/\bapply their\b/g, "applies its")
    .replace(/\+/g, "")
    .replace(NUMBER, "#")
    .replace(/\b(an|a)\b(?= additional)/g, "#")
    .replace(/\b(\w{3,}?)s\b/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildStatIndex(data: StatsApiResponse): StatIndex {
  const byKey = new Map<string, StatEntry>();
  const fuzzy = new Map<string, StatEntry>();
  for (const group of data.result) {
    for (const entry of group.entries) {
      const key = `${entry.type}|${entry.text}`;
      // First entry wins; the API lists the common variant first.
      if (!byKey.has(key)) byKey.set(key, entry);
      const fk = `${entry.type}|${fuzzyKey(entry.text)}`;
      if (!fuzzy.has(fk)) fuzzy.set(fk, entry);
    }
  }
  return { byKey, fuzzy };
}

/**
 * Trade filter for a stat. Option stats (anoints, cluster jewel notables, ...) carry
 * their option in the id ("enchant.stat_3948993189|9"). PoE1 wants that split into id and
 * option; PoE2 wants the whole id (live, Dec 2026, Mageblood with Legacy of Ruby: 62 results
 * by "...|9", 0 by option 9).
 */
export function statFilterFor(id: string, game: Game): { id: string; option?: number | string } {
  const bar = id.indexOf("|");
  if (bar === -1 || game === "poe2") return { id };
  const opt = id.slice(bar + 1);
  return { id: id.slice(0, bar), option: /^\d+$/.test(opt) ? Number(opt) : opt };
}

/** Where `value` sits in its roll range, 0..1 (undefined without a real range). */
export function rollFraction(m: Pick<MatchedMod, "value" | "range">): number | undefined {
  if (m.value === undefined || !m.range) return undefined;
  const [lo, hi] = m.range;
  if (hi === lo) return undefined;
  return Math.min(1, Math.max(0, (m.value - lo) / (hi - lo)));
}

export function lineToTemplate(line: string): { template: string; values: number[] } {
  const values = (line.match(NUMBER) ?? []).map(Number);
  return { template: line.replace(NUMBER, "#"), values };
}

/**
 * Templates to try, each with the sign to apply to the parsed value.
 * PoE1 stat texts keep the sign ("+# to maximum Life"); PoE2 drops it ("# to maximum Life").
 */
export function variants(template: string): { template: string; sign: number }[] {
  const out: { template: string; sign: number }[] = [];
  const add = (t: string, sign: number) => {
    if (!out.some((o) => o.template === t)) out.push({ template: t, sign });
    if (t.startsWith("+#")) add(t.slice(1), sign);
  };
  add(template, 1);
  if (template.startsWith("-#")) {
    add(`+${template.slice(1)}`, -1);
    add(template.slice(1), -1);
  }
  for (const [from, to] of [
    [/\breduced\b/, "increased"],
    [/\bless\b/, "more"],
    [/\bslower\b/, "faster"], // "Bleeding on you expires 75% slower" = "#% faster" at -75
  ] as const) {
    if (from.test(template)) add(template.replace(from, to), -1);
  }
  return out;
}

/**
 * The line as a template with every number as "#", then (up to 4 numbers) each mix of numbers
 * kept as written, fewest kept first. `values` are the numbers that became "#".
 */
export function numberTemplates(line: string): { template: string; values: number[] }[] {
  const nums = [...line.matchAll(NUMBER)];
  const out = [lineToTemplate(line)];
  if (nums.length === 0 || nums.length > 4) return out;
  const masks: number[] = [];
  for (let mask = 1; mask < 1 << nums.length; mask++) masks.push(mask);
  const bits = (m: number) => m.toString(2).replace(/0/g, "").length;
  masks.sort((a, b) => bits(a) - bits(b) || a - b);
  for (const keep of masks) {
    let template = "";
    let at = 0;
    const values: number[] = [];
    nums.forEach((n, i) => {
      template += line.slice(at, n.index) + (keep & (1 << i) ? n[0] : "#");
      if (!(keep & (1 << i))) values.push(Number(n[0]));
      at = n.index! + n[0].length;
    });
    out.push({ template: template + line.slice(at), values });
  }
  return out;
}

function pickValue(template: string, values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  // "Adds # to # X Damage" is searched by the average of the two numbers.
  if (values.length === 2 && /^Adds # to #/.test(template)) return (values[0] + values[1]) / 2;
  return values[0];
}

export function suggestMin(value: number | undefined): number | undefined {
  if (value === undefined || value <= 0) return undefined;
  return value >= 10 ? Math.floor(value * 0.9) : Math.floor(value * 10 * 0.9) / 10;
}

function lookup(
  index: StatIndex,
  text: string,
  modType: ModType,
  preferLocal: boolean,
): { stat: StatEntry; value: number | undefined; sign: number } | null {
  // Fractured/desecrated mods may only be listed as explicit in some leagues.
  const types: string[] = modType === "explicit" ? ["explicit"] : [modType, "explicit"];

  // 1. Exact text: option stats ("Allocates X", "Added Small Passive Skills grant: 10% ...")
  //    keep their numbers in the stat text, so they never match as templates.
  for (const type of types) {
    const stat = index.byKey.get(`${type}|${text}`);
    if (stat && !/#/.test(stat.text)) return { stat, value: undefined, sign: 1 };
  }

  // 2. Number templates with sign / reduced / less variants. Every number as "#" first, then
  //    with some numbers kept as written: "1% increased Attack Speed per 20 Dexterity" is its
  //    own stat next to "per 10" and "per 25" ones (PoE2 Hand of Wisdom and Action).
  const { template, values } = lineToTemplate(text);
  for (const t of numberTemplates(text)) {
    for (const type of types) {
      for (const v of variants(t.template)) {
        const local = index.byKey.get(`${type}|${v.template} (Local)`);
        const global = index.byKey.get(`${type}|${v.template}`);
        const stat = preferLocal ? local ?? global : global ?? local;
        if (stat) {
          const raw = pickValue(v.template, t.values);
          return { stat, value: raw === undefined ? undefined : raw * v.sign, sign: v.sign };
        }
      }
    }
  }

  // 3. Loose match: "fire an additional Arrow" vs "fire # additional Arrows", sign-less texts.
  const fk = fuzzyKey(text);
  for (const type of types) {
    const local = index.fuzzy.get(`${type}|${fk} (local)`);
    const global = index.fuzzy.get(`${type}|${fk}`);
    const stat = preferLocal ? local ?? global : global ?? local;
    if (stat) {
      const raw = pickValue(template, values) ?? (/\b(an|a) additional\b/.test(text) ? 1 : undefined);
      return { stat, value: raw, sign: 1 };
    }
  }
  return null;
}

function toMatched(mod: Pick<ModLine, "type" | "tier" | "generation" | "ranges" | "mutated">, line: string, hit: NonNullable<ReturnType<typeof lookup>>): MatchedMod {
  // "Adds # to #" is searched by the average, so average the two ranges as well.
  let range: [number, number] | undefined;
  const rs = mod.ranges;
  if (rs && rs.length > 0 && hit.value !== undefined) {
    const r: [number, number] =
      rs.length === 2 && /^Adds /.test(line) ? [(rs[0][0] + rs[1][0]) / 2, (rs[0][1] + rs[1][1]) / 2] : rs[0];
    range = hit.sign < 0 ? [-r[1], -r[0]] : r;
  }
  return {
    line,
    modType: mod.type,
    stat: hit.stat,
    value: hit.value,
    ...(mod.tier !== undefined ? { tier: mod.tier } : {}),
    ...(mod.generation ? { generation: mod.generation } : {}),
    ...(range ? { range } : {}),
    ...(mod.mutated ? { mutated: true } : {}),
    enabled: false,
    min: broadMin(hit.value, range),
  };
}

/** "Broad" minimum: 10% under the value, but never below the bottom of its roll range (same tier). */
export function broadMin(value: number | undefined, range?: [number, number]): number | undefined {
  if (value === undefined) return undefined;
  const v = value - Math.abs(value) * 0.1;
  let m = Number.isInteger(value) ? Math.floor(v) : Math.floor(v * 10) / 10;
  if (range) m = Math.max(m, range[0]);
  return Math.min(m, value);
}

export function matchMod(index: StatIndex, mod: ModLine, preferLocal: boolean): MatchedMod | null {
  const hit = lookup(index, mod.text, mod.type, preferLocal);
  return hit ? toMatched(mod, mod.text, hit) : null;
}

/**
 * Matches all mod lines. Lines that share an advanced-copy header are first tried as one
 * multi-line stat (the API joins those with "\n"); otherwise each line is matched alone.
 */
export function matchMods(index: StatIndex, item: ParsedItem): MatchedMod[] {
  const out: MatchedMod[] = [];
  const groups = new Map<number, ModLine[]>();
  for (const mod of item.modLines) {
    const list = groups.get(mod.group) ?? [];
    list.push(mod);
    groups.set(mod.group, list);
  }
  for (const lines of groups.values()) {
    if (lines.length > 1) {
      const joined = lines.map((l) => l.text).join("\n");
      const hit = lookup(index, joined, lines[0].type, item.hasLocalProperties);
      if (hit) {
        const ranges = lines.flatMap((l) => l.ranges ?? []);
        out.push(toMatched({ ...lines[0], ranges }, lines.map((l) => l.text).join(" / "), hit));
        continue;
      }
    }
    lines.forEach((line, i) => {
      const m = matchMod(index, line, item.hasLocalProperties);
      if (!m) return;
      // A hybrid affix lists several stats under one header; only the first is "the" mod.
      if (i > 0 && line.tier !== undefined) m.secondary = true;
      out.push(m);
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pseudo stats: totals the trade site computes across all of an item's mods.
// Ids are the same in PoE1 and PoE2 (checked against /api/trade{,2}/data/stats).

type Element = "fire" | "cold" | "lightning" | "chaos";
type Attribute = "strength" | "dexterity" | "intelligence";

const RES_LINE =
  /^\+?(-?\d+(?:\.\d+)?)% to (Fire|Cold|Lightning|Chaos|all Elemental)(?: and (Fire|Cold|Lightning|Chaos))? Resistances?$/;
const ATTR_LINE = /^\+?(-?\d+) to (Strength|Dexterity|Intelligence|all Attributes)(?: and (Strength|Dexterity|Intelligence))?$/;
const LIFE_LINE = /^\+?(\d+) to maximum Life$/;
const MANA_LINE = /^\+?(\d+) to maximum Mana$/;

export const PSEUDO = {
  fire: "pseudo.pseudo_total_fire_resistance",
  cold: "pseudo.pseudo_total_cold_resistance",
  lightning: "pseudo.pseudo_total_lightning_resistance",
  chaos: "pseudo.pseudo_total_chaos_resistance",
  elemental: "pseudo.pseudo_total_elemental_resistance",
  life: "pseudo.pseudo_total_life",
  mana: "pseudo.pseudo_total_mana",
  strength: "pseudo.pseudo_total_strength",
  dexterity: "pseudo.pseudo_total_dexterity",
  intelligence: "pseudo.pseudo_total_intelligence",
} as const;

const PSEUDO_TEXT: Record<keyof typeof PSEUDO, string> = {
  fire: "+#% total to Fire Resistance",
  cold: "+#% total to Cold Resistance",
  lightning: "+#% total to Lightning Resistance",
  chaos: "+#% total to Chaos Resistance",
  elemental: "+#% total Elemental Resistance",
  life: "+# total maximum Life",
  mana: "+# total maximum Mana",
  strength: "+# total to Strength",
  dexterity: "+# total to Dexterity",
  intelligence: "+# total to Intelligence",
};

export interface PseudoTotals {
  res: Record<Element, number>;
  attr: Record<Attribute, number>;
  life: number;
  mana: number;
  /** Stat ids of the matched mods that feed each pseudo total. */
  sources: Map<keyof typeof PSEUDO, Set<string>>;
}

export function computePseudo(mods: MatchedMod[]): PseudoTotals {
  const t: PseudoTotals = {
    res: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
    attr: { strength: 0, dexterity: 0, intelligence: 0 },
    life: 0,
    mana: 0,
    sources: new Map(),
  };
  const addSource = (key: keyof typeof PSEUDO, id: string) => {
    const set = t.sources.get(key) ?? new Set<string>();
    set.add(id);
    t.sources.set(key, set);
  };
  for (const mod of mods) {
    if (mod.modType === "pseudo") continue;
    // Multi-line mods are displayed joined with " / "; check each part.
    for (const part of mod.line.split(" / ")) {
      let m: RegExpMatchArray | null;
      if ((m = part.match(RES_LINE))) {
        const v = Number(m[1]);
        const targets: Element[] =
          m[2] === "all Elemental"
            ? ["fire", "cold", "lightning"]
            : ([m[2], m[3]].filter(Boolean).map((s) => s!.toLowerCase()) as Element[]);
        for (const el of targets) {
          t.res[el] += v;
          addSource(el, mod.stat.id);
          if (el !== "chaos") addSource("elemental", mod.stat.id);
        }
      } else if ((m = part.match(ATTR_LINE))) {
        const v = Number(m[1]);
        const targets: Attribute[] =
          m[2] === "all Attributes"
            ? ["strength", "dexterity", "intelligence"]
            : ([m[2], m[3]].filter(Boolean).map((s) => s!.toLowerCase()) as Attribute[]);
        for (const a of targets) {
          t.attr[a] += v;
          addSource(a, mod.stat.id);
        }
      } else if ((m = part.match(LIFE_LINE))) {
        t.life += Number(m[1]);
        addSource("life", mod.stat.id);
      } else if ((m = part.match(MANA_LINE))) {
        t.mana += Number(m[1]);
        addSource("mana", mod.stat.id);
      }
    }
  }
  return t;
}

function pseudoMod(key: keyof typeof PSEUDO, value: number, sources: Set<string>): MatchedMod {
  const text = PSEUDO_TEXT[key];
  return {
    line: text.replace("#", String(value)),
    modType: "pseudo",
    stat: { id: PSEUDO[key], text, type: "pseudo" },
    value,
    enabled: false,
    min: suggestMin(value),
    coversIds: [...sources],
  };
}

/** Pseudo mods worth offering for this item, most useful first. */
export function buildPseudoMods(mods: MatchedMod[]): MatchedMod[] {
  const t = computePseudo(mods);
  const out: MatchedMod[] = [];
  const src = (k: keyof typeof PSEUDO) => t.sources.get(k) ?? new Set<string>();

  const ele = t.res.fire + t.res.cold + t.res.lightning;
  if (src("elemental").size > 0 && ele > 0) out.push(pseudoMod("elemental", ele, src("elemental")));
  if (t.res.chaos > 0) out.push(pseudoMod("chaos", t.res.chaos, src("chaos")));
  if (t.life > 0) out.push(pseudoMod("life", t.life, src("life")));
  for (const a of ["strength", "dexterity", "intelligence"] as const) {
    if (t.attr[a] > 0 && src(a).size > 1) out.push(pseudoMod(a, t.attr[a], src(a)));
  }
  return out;
}

// ---------------------------------------------------------------------------

export interface BaseTypeIndex {
  all: Set<string>;
  /** Longest first, so "Astral Plate" wins over "Plate". */
  byLength: string[];
  /**
   * Base types the trade site only finds with a discriminator: "Map" needs
   * `{ option: "Map", discriminator: "map" }` (plain "Map" returns 0 results).
   */
  disc: Map<string, string>;
  /** Display names that are a type + discriminator: "Arc of Surging" -> Arc / alt_x. */
  byText: Map<string, { type: string; disc: string }>;
  /** Unique names per base type ("Onyx Amulet" -> Ashes of the Stars, Astramentis, ...). */
  uniques: Map<string, string[]>;
}

export function buildBaseTypeIndex(data: ItemsApiResponse): BaseTypeIndex {
  const all = new Set<string>();
  const discs = new Map<string, Set<string>>();
  const byText = new Map<string, { type: string; disc: string }>();
  const uniques = new Map<string, string[]>();
  for (const group of data.result) {
    for (const entry of group.entries) {
      if (entry.name) {
        if (entry.flags?.unique) {
          const list = uniques.get(entry.type) ?? uniques.set(entry.type, []).get(entry.type)!;
          if (!list.includes(entry.name)) list.push(entry.name);
        }
        continue;
      }
      all.add(entry.type);
      if (!entry.disc) continue;
      if (entry.text) byText.set(entry.text, { type: entry.type, disc: entry.disc });
      else (discs.get(entry.type) ?? discs.set(entry.type, new Set()).get(entry.type)!).add(entry.disc);
    }
  }
  // Only types with a single plain variant are unambiguous ("Map" -> "map").
  const disc = new Map<string, string>();
  for (const [type, set] of discs) if (set.size === 1) disc.set(type, [...set][0]);
  const byLength = [...all].sort((a, b) => b.length - a.length);
  for (const list of uniques.values()) list.sort((a, b) => a.localeCompare(b));
  return { all, byLength, disc, byText, uniques };
}

/** Base type and discriminator to search for a non-unique item's type line. */
export function resolveTradeType(index: BaseTypeIndex, typeLine: string, decorated: boolean): { type: string; disc?: string } {
  const text = index.byText.get(typeLine);
  if (text) return text;
  const type = decorated ? resolveBaseType(index, typeLine) : typeLine;
  const disc = index.disc.get(type);
  return disc ? { type, disc } : { type };
}

/** Finds the base type inside a magic item's full name (or any decorated type line). */
export function resolveBaseType(index: BaseTypeIndex, typeLine: string): string {
  if (index.all.has(typeLine)) return typeLine;
  for (const base of index.byLength) {
    if (typeLine.includes(base)) return base;
  }
  return typeLine;
}
