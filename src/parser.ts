// Parses the text the game puts on the clipboard for Ctrl+C / Ctrl+Alt+C on an item.
// Works for both PoE1 and PoE2 (same overall layout: sections split by "--------").
// Advanced copy (Ctrl+Alt+C) adds "{ Prefix Modifier "X" (Tier: 1) — Tags }" headers
// and roll ranges like "+94(90-99) to maximum Life"; both are understood here.

export type Game = "poe1" | "poe2";

export type Rarity =
  | "Normal"
  | "Magic"
  | "Rare"
  | "Unique"
  | "Currency"
  | "Gem"
  | "Divination Card"
  | "Other";

export type ModType =
  | "explicit"
  | "implicit"
  | "crafted"
  | "enchant"
  | "fractured"
  | "rune"
  | "desecrated"
  | "scourge";

export type Influence = "shaper" | "elder" | "crusader" | "hunter" | "redeemer" | "warlord";

export interface ModLine {
  text: string;
  type: ModType;
  /** Lines under the same advanced-copy header share a group (multi-line / hybrid mods). */
  group: number;
  /** 1 = best, from advanced copy. */
  tier?: number;
  generation?: "prefix" | "suffix" | "unique" | "corrupted";
  /** Roll ranges from advanced copy, one per number in the line: "+82(80-89)" -> [80, 89]. */
  ranges?: [number, number][];
  /** A Foulborn (mutated) unique's replaced mod — shown in the game's Foulborn colour. */
  mutated?: boolean;
}

export interface ParsedItem {
  game: Game;
  itemClass?: string;
  rarity: Rarity;
  /** Unique/rare name, or the full name of a magic item. */
  name?: string;
  /** The last header line: base type for rares/uniques/normals, full name for magic items. */
  typeLine: string;
  identified: boolean;
  corrupted: boolean;
  /** "Twice Corrupted" (two corruption implicits); `corrupted` is set too. */
  twiceCorrupted?: boolean;
  itemLevel?: number;
  gemLevel?: number;
  quality?: number;
  stackSize?: number;
  mapTier?: number;
  /** PoE1: largest linked group. */
  links?: number;
  /** PoE1: socket count. PoE2: rune/augment socket count. */
  sockets?: number;
  armour?: number;
  evasion?: number;
  energyShield?: number;
  ward?: number;
  blockChance?: number;
  /** Facetor's Lens: experience stored in it (the lens is priced by this). */
  storedExperience?: number;
  /** Blighted / Blight-ravaged map (searched as "Map" + a blight flag). */
  blighted?: "yes" | "uber";
  /** Heist blueprints/contracts, PoE2 trial keys (Inscribed Ultimatum, Djinn Barya). */
  areaLevel?: number;
  /** PoE2 Inscribed Ultimatum: the hint line under "Number of Trials". */
  ultimatumHint?: string;
  heistWings?: number;
  heistMaxWings?: number;
  requiredLevel?: number;
  /** PoE1 Foulborn / PoE2 mutated unique (name starts with "Foulborn" or has "(mutated)" mods). */
  foulborn: boolean;
  /** Influence and similar flag lines ("Searing Exarch Item", "Shaper Item", ...). */
  flags: string[];
  /** Shaper/Elder/Conqueror influences in copy order (drawn on the tooltip header). */
  influences: Influence[];
  /** Property names whose value is "(augmented)" (shown blue in game). */
  augmented: string[];
  physDps?: number;
  eleDps?: number;
  chaosDps?: number;
  /** Weapons: attacks per second and critical hit chance (%), as shown on the item. */
  aps?: number;
  critChance?: number;
  /** True when the item has local defence/weapon properties (prefer "(Local)" stats). */
  hasLocalProperties: boolean;
  /** True when the text came from advanced copy (tiers available). */
  advanced: boolean;
  /** Every line after the item level section; non-mods are dropped later by stat matching. */
  modLines: ModLine[];
}

const SEPARATOR = "--------";
const KNOWN_RARITIES: Rarity[] = [
  "Normal",
  "Magic",
  "Rare",
  "Unique",
  "Currency",
  "Gem",
  "Divination Card",
];
const MOD_SUFFIX =
  /\s\((implicit|enchant|crafted|fractured|rune|desecrated|scourge|mutated)\)$/;
const LOCAL_PROPERTY =
  /^(Armour|Evasion Rating|Evasion|Energy Shield|Ward|Physical Damage|Elemental Damage|Attacks per Second|Critical Strike Chance|Critical Hit Chance|Chance to Block|Block chance|Reload Time):/;
/** "94(90-99)" -> "94", also handles negatives and en/em dashes. */
const ROLL_RANGE = /(\d+(?:\.\d+)?)\((-?\d+(?:\.\d+)?)(?:\s*[-–—]\s*(-?\d+(?:\.\d+)?))?\)/g;
/** "Legacy of Ruby(Amethyst-Topaz)": a roll picked from a list of names (PoE2's Mageblood). */
const NAME_RANGE = /(?<=[A-Za-z])\([A-Z][A-Za-z' ]*\s*[-–—]\s*[A-Z][A-Za-z' ]*\)/g;

/** Strips advanced-copy roll ranges and returns the numeric ones in order of appearance. */
export function stripRanges(line: string): { text: string; ranges: [number, number][] } {
  const ranges: [number, number][] = [];
  const text = line.replace(ROLL_RANGE, (_m, value: string, lo: string, hi?: string) => {
    const a = Math.abs(Number(lo));
    const b = hi === undefined ? a : Math.abs(Number(hi));
    ranges.push([Math.min(a, b), Math.max(a, b)]);
    return value;
  }).replace(NAME_RANGE, "");
  return { text, ranges };
}

function toNumber(s: string): number {
  return Number(s.replace(/[,\s]/g, ""));
}

/** Sum of the averages of every "a-b" range in a property value like "10-20, 5-50 (augmented)". */
function averageDamage(value: string): number {
  let total = 0;
  for (const m of value.matchAll(/(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)/g)) {
    total += (Number(m[1]) + Number(m[2])) / 2;
  }
  return total;
}

export function splitSections(raw: string): string[][] {
  const lines = raw.replace(/\r/g, "").split("\n").map((l) => l.trim());
  const sections: string[][] = [[]];
  for (const line of lines) {
    if (line === SEPARATOR) {
      sections.push([]);
    } else if (line !== "") {
      sections[sections.length - 1].push(line);
    }
  }
  return sections.filter((s) => s.length > 0);
}

interface ModHeader {
  type?: ModType;
  tier?: number;
  generation?: ModLine["generation"];
  /** "— 20% Increased": catalyst quality scales this mod; advanced copy shows unscaled numbers. */
  increased?: number;
  /** "{ Foulborn Unique Modifier }" / mutated mods. */
  mutated?: boolean;
}

/** Parses an advanced-copy header such as `{ Fractured Prefix Modifier "Hale" (Tier: 1) — Life }`. */
export function parseModHeader(line: string, game: Game): ModHeader {
  const inner = line.slice(1, -1).split("—")[0].trim();
  const header: ModHeader = {};
  if (/^Fractured /.test(inner)) header.type = "fractured";
  else if (/^Desecrated /.test(inner)) header.type = "desecrated";
  else if (/Master Crafted|^Crafted /.test(inner)) header.type = "crafted";
  else if (/Corrupted Implicit/.test(inner)) header.type = game === "poe2" ? "enchant" : "implicit";
  else if (/Implicit Modifier/.test(inner)) header.type = "implicit";
  else if (/^Enchant/.test(inner)) header.type = "enchant";

  if (/Prefix Modifier/.test(inner)) header.generation = "prefix";
  else if (/Suffix Modifier/.test(inner)) header.generation = "suffix";
  else if (/Unique Modifier/.test(inner)) header.generation = "unique";
  else if (/Corrupt(?:ed|ion)/.test(inner)) header.generation = "corrupted";

  const tier = inner.match(/\(Tier: (\d+)\)/);
  if (tier) header.tier = Number(tier[1]);
  const increased = line.match(/—\s*(\d+)% Increased\s*\}?$/);
  if (increased) header.increased = Number(increased[1]);
  if (/Foulborn|Mutated/i.test(inner)) header.mutated = true;
  return header;
}

/** Applies catalyst quality ("20% Increased") the way the game does: value * 1.2, rounded down. */
function scaleNumbers(text: string, increased: number): string {
  return text.replace(/\d+(?:\.\d+)?/g, (n) => {
    const v = Number(n) * (1 + increased / 100);
    return String(n.includes(".") ? Math.floor(v * 100) / 100 : Math.floor(v));
  });
}

export function parseItemText(raw: string, game: Game): ParsedItem | null {
  const sections = splitSections(raw);
  if (sections.length === 0) return null;

  const header = sections[0];
  let itemClass: string | undefined;
  let rarityText: string | undefined;
  const nameLines: string[] = [];
  for (const line of header) {
    if (line.startsWith("Item Class: ")) itemClass = line.slice("Item Class: ".length);
    else if (line.startsWith("Rarity: ")) rarityText = line.slice("Rarity: ".length);
    else nameLines.push(line);
  }
  if (!rarityText || nameLines.length === 0) return null;

  const rarity: Rarity = (KNOWN_RARITIES as string[]).includes(rarityText)
    ? (rarityText as Rarity)
    : "Other";

  let typeLine = nameLines[nameLines.length - 1];
  let name = nameLines.length > 1 ? nameLines[0] : rarity === "Magic" ? typeLine : undefined;
  if (rarity === "Normal") typeLine = typeLine.replace(/^Superior /, "");
  // "Foulborn Svalinn" is listed on the trade site as "Svalinn" + Foulborn: Yes.
  let foulborn = false;
  if (rarity === "Unique" && name?.startsWith("Foulborn ")) {
    foulborn = true;
    name = name.slice("Foulborn ".length);
  }

  const item: ParsedItem = {
    game,
    itemClass,
    rarity,
    name: rarity === "Normal" ? undefined : name ?? (isNamedOnly(rarity) ? typeLine : undefined),
    typeLine,
    identified: true,
    corrupted: false,
    hasLocalProperties: false,
    foulborn,
    flags: [],
    influences: [],
    augmented: [],
    advanced: raw.includes("{ ") && raw.includes(" }"),
    modLines: [],
  };
  // Maps are one base now: "Map (Tier 16)", "Blighted Map (Tier 16)", magic "Chilling Map (Tier 16) of X".
  const tier = typeLine.match(/\bMap \(Tier (\d+)\)/);
  if (tier) item.mapTier = Number(tier[1]);
  if (/^Blight-ravaged Map\b/.test(typeLine)) item.blighted = "uber";
  else if (/^Blighted Map\b/.test(typeLine)) item.blighted = "yes";

  let itemLevelSection = -1;
  let aps: number | undefined;
  let physAvg = 0;
  let eleAvg = 0;
  let chaosAvg = 0;
  sections.forEach((section, idx) => {
    if (idx === 0) return;
    const isRequirements =
      section[0] === "Requirements:" || section[0].startsWith("Requires:");
    for (const line of section) {
      let m: RegExpMatchArray | null;
      if (itemLevelSection === -1 && / \(augmented\)/.test(line)) {
        const prop = line.split(":")[0];
        if (!item.augmented.includes(prop)) item.augmented.push(prop);
      }
      if (line === "Unidentified") item.identified = false;
      else if (line === "Corrupted") item.corrupted = true;
      else if (line === "Twice Corrupted") {
        item.corrupted = true;
        item.twiceCorrupted = true;
      } else if ((m = line.match(/^Item Level: (\d+)/))) {
        item.itemLevel = Number(m[1]);
        itemLevelSection = idx;
      } else if (itemLevelSection !== -1) {
        continue; // everything after the item level is handled as mods below
      } else if (isRequirements && (m = line.match(/^(?:Requires: )?Level:? (\d+)/))) {
        item.requiredLevel = Number(m[1]);
      } else if (!isRequirements && (m = line.match(/^Level: (\d+)/))) {
        item.gemLevel = Number(m[1]);
      } else if ((m = line.match(/^Quality(?: \([^)]*\))?: \+(\d+)%/))) {
        item.quality = Number(m[1]);
      } else if ((m = line.match(/^Stack Size: ([\d,.\s]+)\//))) {
        item.stackSize = toNumber(m[1]);
      } else if ((m = line.match(/^Area Level: (\d+)/))) {
        item.areaLevel = Number(m[1]);
      } else if (itemClass === "Inscribed Ultimatum" && /^(Victorious|Cowardly|Deadly)$/.test(line)) {
        item.ultimatumHint = line;
      } else if ((m = line.match(/^Wings Revealed: (\d+)\/(\d+)/))) {
        item.heistWings = Number(m[1]);
        item.heistMaxWings = Number(m[2]);
      } else if ((m = line.match(/^Stored Experience: ([\d,.\s]+)/))) {
        item.storedExperience = toNumber(m[1]);
      } else if ((m = line.match(/^(?:Map|Waystone) Tier: (\d+)/))) {
        item.mapTier = Number(m[1]);
      } else if ((m = line.match(/^Sockets: (.+)$/))) {
        parseSockets(item, m[1].trim());
      } else {
        if (LOCAL_PROPERTY.test(line)) item.hasLocalProperties = true;
        if ((m = line.match(/^Armour: (\d+)/))) item.armour = Number(m[1]);
        else if ((m = line.match(/^Evasion(?: Rating)?: (\d+)/))) item.evasion = Number(m[1]);
        else if ((m = line.match(/^Energy Shield: (\d+)/))) item.energyShield = Number(m[1]);
        else if ((m = line.match(/^Ward: (\d+)/))) item.ward = Number(m[1]);
        else if ((m = line.match(/^(?:Chance to Block|Block chance): (\d+)%/))) item.blockChance = Number(m[1]);
        else if ((m = line.match(/^Physical Damage: (.+)$/))) physAvg = averageDamage(m[1]);
        else if ((m = line.match(/^(?:Elemental|Fire|Cold|Lightning) Damage: (.+)$/))) eleAvg += averageDamage(m[1]);
        else if ((m = line.match(/^Chaos Damage: (.+)$/))) chaosAvg += averageDamage(m[1]);
        else if ((m = line.match(/^Attacks per Second: (\d+(?:\.\d+)?)/))) aps = Number(m[1]);
        else if ((m = line.match(/^Critical (?:Hit|Strike) Chance: (\d+(?:\.\d+)?)%/))) item.critChance = Number(m[1]);
      }
    }
  });

  if (aps !== undefined) {
    item.aps = aps;
    if (physAvg > 0) item.physDps = round1(physAvg * aps);
    if (eleAvg > 0) item.eleDps = round1(eleAvg * aps);
    if (chaosAvg > 0) item.chaosDps = round1(chaosAvg * aps);
  }

  if (itemLevelSection !== -1) {
    let group = 0;
    for (const section of sections.slice(itemLevelSection + 1)) {
      let current: ModHeader | null = null;
      for (const rawLine of section) {
        if (rawLine.startsWith("{") && rawLine.endsWith("}")) {
          current = parseModHeader(rawLine, game);
          group++;
          continue;
        }
        // Reminder text such as "(Bleeding deals Physical Damage...)".
        if (/^\(.*\)$/.test(rawLine)) continue;
        if (rawLine === "Corrupted" || rawLine === "Twice Corrupted" || rawLine === "Unidentified") continue;
        // The price note on your own listed items ("Note: ~b/o 60 chaos").
        if (rawLine.startsWith("Note: ")) continue;
        if (/^(Searing Exarch|Eater of Worlds|Shaper|Elder|Crusader|Hunter|Redeemer|Warlord|Synthesised|Fractured) Item$/.test(rawLine)) {
          item.flags.push(rawLine);
          const inf = rawLine.match(/^(Shaper|Elder|Crusader|Hunter|Redeemer|Warlord) Item$/);
          if (inf) item.influences.push(inf[1].toLowerCase() as Influence);
          continue;
        }
        if (!current) group++;

        // Advanced copy marks swappable text with "(...)", e.g. "all Exsanguinate(...) Gems".
        const stripped = stripRanges(rawLine.replace(/\(\.\.\.\)/g, ""));
        let text = stripped.text.replace(/\s+—\s+Unscalable Value$/, "");
        if (current?.increased) {
          text = scaleNumbers(text, current.increased);
          const f = 1 + current.increased / 100;
          stripped.ranges = stripped.ranges.map(([a, b]) => [Math.floor(a * f), Math.floor(b * f)]);
        }
        let type: ModType = current?.type ?? "explicit";
        let mutated = current?.mutated === true;
        const suffix = text.match(MOD_SUFFIX);
        if (suffix) {
          text = text.replace(MOD_SUFFIX, "");
          // "(mutated)" is a Foulborn unique's replaced mod; it is searched as explicit.
          if (suffix[1] === "mutated") mutated = true;
          else type = suffix[1] as ModType;
        }
        if (mutated) item.foulborn = true;
        item.modLines.push({
          text,
          type,
          group,
          ...(current?.tier !== undefined ? { tier: current.tier } : {}),
          ...(current?.generation ? { generation: current.generation } : {}),
          ...(stripped.ranges.length > 0 ? { ranges: stripped.ranges } : {}),
          ...(mutated ? { mutated: true } : {}),
        });
      }
    }
  }

  return item;
}

function parseSockets(item: ParsedItem, value: string) {
  if (item.game === "poe2") {
    item.sockets = value.split(/\s+/).filter(Boolean).length;
    return;
  }
  const groups = value.split(/\s+/).filter(Boolean);
  item.sockets = groups.reduce((n, g) => n + g.split("-").length, 0);
  item.links = Math.max(0, ...groups.map((g) => g.split("-").length));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function isNamedOnly(rarity: Rarity): boolean {
  return (
    rarity === "Currency" || rarity === "Gem" || rarity === "Divination Card" || rarity === "Other"
  );
}
