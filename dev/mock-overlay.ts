// Dev-only preview of the price-check overlay in a normal browser, with canned API data.
// Pick the sample with ?item=paw | svalinn | currency | rare | unique | foulborn | influenced | blueprint | weapon | tablet | ultimatum | belt | robe | trap | wombgift | magicring | gem (default paw).
// ?dps=1 opens it the way the DPS hotkey does (weapon DPS only, no requests).
// ?limit=1 answers searches with a 30 s rate limit (429) to show the Search countdown.
// Stats/filters are the real PoE1 trade data (dev/data, not committed), so matching is real.
import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import * as S from "../tests/samples";
import filters from "./data/filters-poe1.json";
import stats from "./data/stats-poe1.json";
import { CATACLYSM_PAW, SVALINN } from "./real-items";

const CHAOS = "/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lSZXJvbGxSYXJlIiwic2NhbGUiOjF9XQ/46a2347805/CurrencyRerollRare.png";
const DIVINE = "/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lNb2RWYWx1ZXMiLCJzY2FsZSI6MX1d/ec48896769/CurrencyModValues.png";
const OMEN = "/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQXptZXJpL1Zvb2Rvb09tZW5zMUJsdWUiLCJzY2FsZSI6MX1d/7af7f24083/VoodooOmens1Blue.png";

const OMEN_TEXT = `Item Class: Stackable Currency
Rarity: Currency
Omen of Amelioration
--------
Stack Size: 1/10
--------
While this item is active in your inventory your next Orb of Annulment will...
`;

const FOULBORN_CORRUPTED = `Item Class: Rings
Rarity: Unique
Foulborn Thief's Torment
Prismatic Ring
--------
Requirements:
Level: 30
--------
Item Level: 84
--------
{ Implicit Modifier — Elemental, Resistance }
+10(8-10)% to all Elemental Resistances (implicit)
--------
{ Unique Modifier — Life }
+80(70-80) to maximum Life
{ Foulborn Unique Modifier }
20% of Physical Damage from Hits taken as Chaos Damage (mutated)
--------
Corrupted
`;

const INFLUENCED = `Item Class: Rune Daggers
Rarity: Rare
Glyph Thirst
Boot Blade
--------
Physical Damage: 15-59
Attacks per Second: 1.40
--------
Item Level: 83
--------
{ Prefix Modifier "Magister's" (Tier: 1) — Caster, Gem }
+1 to Level of all Spell Skill Gems
{ Suffix Modifier "of Destruction" (Tier: 1) — Damage, Critical }
+37(35-38)% to Global Critical Strike Multiplier
--------
Redeemer Item
`;

const BLUEPRINT = `Item Class: Blueprints
Rarity: Magic
Instantaneous Blueprint: Tunnels of Miring
--------
Area Level: 83
Wings Revealed: 1/4
Escape Routes Revealed: 1/8
Reward Rooms Revealed: 3/28
Requires Brute Force (Level 1)
--------
Item Level: 85
--------
{ Prefix Modifier "Instantaneous" (Tier: 1) }
Lockdown occurs immediately when Alert Level is full — Unscalable Value
{ Suffix Modifier "of Miring" (Tier: 1) — Attack }
Monsters have 50% increased Accuracy Rating
`;

const UNID_ONYX = `Item Class: Amulets
Rarity: Unique
Onyx Amulet
--------
Item Level: 85
--------
{ Implicit Modifier — Attribute }
+14(10-16) to all Attributes
(Attributes are Strength, Dexterity, and Intelligence)
--------
Unidentified
`;
const ONYX_UNIQUES = ["Ashes of the Stars", "Astramentis", "Aul's Uprising", "Carnage Heart", "Crystallised Omniscience", "Eye of Chayula", "Hinekora's Sight", "Impresence", "Leadership's Price", "Presence of Chayula", "Replica Dragonfang's Flight", "Replica Hinekora's Sight", "Solstice Vigil", "Stranglegasp", "The Eternal Struggle", "Yoke of Suffering"];

const WEAPON = `Item Class: One Hand Swords
Rarity: Rare
Doom Edge
Jewelled Foil
--------
One Hand Sword
Quality: +10% (augmented)
Physical Damage: 60-110 (augmented)
Elemental Damage: 10-20 (augmented)
Critical Strike Chance: 5.50%
Attacks per Second: 1.60
--------
Requirements:
Level: 68
Dex: 212
--------
Item Level: 84
--------
+25% to Global Critical Strike Multiplier (implicit)
--------
100% increased Physical Damage
Adds 10 to 20 Cold Damage
`;

const TABLET = `Item Class: Tablet
Rarity: Normal
Breach Tablet
--------
Item Level: 79
--------
{ Implicit Modifier }
Adds an Otherworldy Breach to a Map
10 uses remaining (implicit)
--------
Can be used in a personal Map Device to add modifiers to a Map.
`;

const MAGIC_RING = `Item Class: Rings
Rarity: Magic
Magmatic Amethyst Ring of the Rainbow
--------
Requires: Level 60
--------
Item Level: 80
--------
{ Implicit Modifier — Chaos, Resistance }
+8(7-13)% to Chaos Resistance
--------
{ Prefix Modifier "Magmatic" (Tier: 1) — Damage, Elemental, Fire }
39(35-40)% increased Fire Damage
{ Suffix Modifier "of the Rainbow" (Tier: 1) — Elemental, Fire, Cold, Lightning, Resistance }
+15(15-16)% to all Elemental Resistances
`;

const GEM = `Item Class: Skill Gems
Rarity: Gem
Repulsion
--------
Spell, Attack, Trigger, AoE, Physical, Duration, Curse, Repeatable
Level: 13
Cost: 19 Ward
Cast Time: 0.50s
--------
Requires: Level 52 (unmet)
--------
Sockets: G G 
--------
Repulsion
--------
Curse does not apply to enemies above level 66
`;

const WOMBGIFT = `Item Class: Wombgifts
Rarity: Currency
Banded Wombgift
--------
Item Level: 65
Requires 846 Hiveblood
--------
Can grow into a Belt on the Genesis Tree
--------
Place this item into the belt womb on the Genesis Tree. Right click to retrieve from the Genesis Tree.
`;

const ULTIMATUM = `Item Class: Inscribed Ultimatum
Rarity: Currency
Inscribed Ultimatum
--------
Area Level: 79
Number of Trials: 10
Cowardly
--------
Item Level: 79
--------
Take this item to The Temple of Chaos to participate in a Trial of Chaos.
`;

const BELT = `Item Class: Belts
Rarity: Normal
Heavy Belt
--------
Requires: Level 50
--------
Item Level: 79
--------
{ Implicit Modifier }
20(20-30)% increased Stun Threshold
{ Implicit Modifier }
Has 2(1-3) Charm Slots
`;

const ROBE = `Item Class: Body Armours
Rarity: Normal
Vile Robe
--------
Energy Shield: 180
--------
Requires: Level 65, 121 Int
--------
Sockets: S S S 
--------
Item Level: 80
`;

const TRAP = `Item Class: Traps
Rarity: Normal
Exceptional Arsonist's Trap
--------
Physical Damage: 38-63
Fire Damage: 20-34
Critical Hit Chance: 5.00%
Attacks per Second: 1.65
--------
Requires: Level 75
--------
Sockets: S S S 
--------
Item Level: 80
`;

const samples: Record<string, string> = {
  trap: TRAP,
  robe: ROBE,
  belt: BELT,
  ultimatum: ULTIMATUM,
  wombgift: WOMBGIFT,
  gem: GEM,
  magicring: MAGIC_RING,
  tablet: TABLET,
  weapon: WEAPON,
  unid: UNID_ONYX,
  blueprint: BLUEPRINT,
  influenced: INFLUENCED,
  foulborn: FOULBORN_CORRUPTED,
  paw: CATACLYSM_PAW,
  svalinn: SVALINN,
  currency: OMEN_TEXT,
  rare: S.POE1_ADV_RARE_RING,
  unique: S.POE1_TABULA,
};
const which = new URLSearchParams(location.search).get("item") ?? "paw";

const json = (body: unknown) => ({ status: 200, headers: {}, body: JSON.stringify(body) });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const listing = (amount: number, currency: string, account: string, min: number, ilvl: number, q: number) => ({
  id: Math.random().toString(36),
  listing: { indexed: ago(min), account: { name: account }, price: { type: "~b/o", amount, currency } },
  // Shaped like a real /fetch item (mods as objects, markup, fractured/crafted flags).
  item: {
    name: "Mock Knot",
    typeLine: "Topaz Ring",
    frameTypeId: "Rare",
    rarity: "Rare",
    ilvl,
    identified: true,
    corrupted: q > 0,
    note: `~b/o ${amount} ${currency}`,
    properties: [{ name: "Quality", values: [[`+${q}%`, 1]], displayMode: 0 }],
    requirements: [{ name: "Level", values: [["64", 0]], displayMode: 0 }],
    implicitMods: [{ description: "+30% to Lightning Resistance", domain: "implicit", mods: [{ magnitudes: [{ min: "20", max: "30" }] }] }],
    explicitMods: [
      { description: "22% increased Damage", flags: { fractured: true }, domain: "fractured", mods: [{ tier: "P0", magnitudes: [{ min: "20", max: "23" }] }] },
      { description: "+74 to maximum Life", domain: "explicit", mods: [{ tier: "P3", magnitudes: [{ min: "70", max: "84" }] }] },
      {
        description: "+33% to [PlayerItemRarity|Item Rarity]",
        domain: "explicit",
        mods: [
          { tier: "S1", magnitudes: [{ min: "21", max: "26" }] },
          { tier: "P4", magnitudes: [{ min: "8", max: "12" }] },
        ],
      },
      { description: "+14% to Fire and Chaos Resistances", flags: { crafted: true }, domain: "crafted", mods: [{ tier: "S0", magnitudes: [{ min: "13", max: "15" }] }] },
      { description: "Chance to Block is Lucky", domain: "explicit", mods: [{ magnitudes: [] }] },
    ],
  },
});
const accounts = Array.from({ length: 10 }, (_, i) => `Exile_${String.fromCharCode(65 + i)}#${1000 + i * 7}`); // made-up sellers
const prices: [number, string][] =
  which === "svalinn"
    ? [[20, "divine"], [21, "divine"], [22, "divine"], [22, "divine"], [22, "divine"], [24, "divine"], [25, "divine"], [27, "divine"], [30, "divine"], [32, "divine"]]
    : [[30, "chaos"], [45, "chaos"], [148, "chaos"], [1, "divine"], [2, "divine"], [3, "divine"], [3, "divine"], [5, "divine"], [8, "divine"], [12, "divine"]];

mockWindows("overlay");
mockIPC(
  (cmd, args: any) => {
    const url = String(args?.url ?? "");
    // Emulate the Tauri window being resized to the content height.
    if (cmd === "overlay_resize") {
      const h = Math.min(Number(args.height), 1000);
      document.documentElement.style.height = document.body.style.height = `${h}px`;
      console.log("RESIZE", h);
      return null;
    }
    if (cmd === "app_settings_get") return { hotkey: "Ctrl+D", language: new URLSearchParams(location.search).get("lang"), version: "0.2.0", price_log: false, dps_hotkey: new URLSearchParams(location.search).get("dpskey") };
    if (cmd === "price_log_set") {
      console.log("PRICE_LOG", args.enabled);
      return null;
    }
    if (cmd === "language_set") { console.log("LANG", args.language); return null; }
    if (cmd === "update_check") return "0.2.1";
    if (cmd === "update_install") throw "demo: no installer in the preview";
    if (cmd === "hotkey_set") {
      console.log("HOTKEY_SET", args.hotkey);
      if (args.hotkey === "Ctrl+Alt+K") throw "ใช้ Ctrl+Alt+K ไม่ได้ (โปรแกรมอื่นอาจใช้อยู่)";
      return args.hotkey;
    }
    if (cmd === "hotkey_capture") {
      console.log("CAPTURE", args.active);
      return null;
    }
    if (cmd !== "poe_request") return null;
    if (url.includes("/data/stats")) return json(stats);
    if (url.includes("/data/items"))
      return json({ result: [{ id: "accessory", label: "Accessories", entries: [{ type: "Onyx Amulet" }, ...ONYX_UNIQUES.map((name) => ({ type: "Onyx Amulet", name, text: `${name} Onyx Amulet`, flags: { unique: true } }))] }] });
    if (url.includes("poe.ninja") && url.includes("UniqueAccessory"))
      // The league lists only some (nobody sells the rest); Standard has them all.
      return json({ lines: (url.includes("league=Standard") ? ONYX_UNIQUES : ONYX_UNIQUES.slice(0, 5)).map((name) => ({ name, baseType: "Onyx Amulet", chaosValue: 50, icon: OMEN })) });
    // The wiki: one unique that no longer drops.
    if (url.includes("poewiki.net/w/api.php"))
      return json({
        cargoquery: ONYX_UNIQUES.map((name, i) => ({
          title: { name: name.replace(/'/g, "&#039;"), "drop enabled": i === 1 ? "0" : "1" },
        })),
      });
    if (url.includes("/data/leagues")) return json({ result: [{ id: "Covens" }, { id: "Standard" }] });
    if (url.includes("/data/filters")) return json(filters);
    if (url.includes("/data/static"))
      return json({ result: [{ id: "Currency", entries: [{ id: "divine", text: "Divine Orb" }, { id: "chaos", text: "Chaos Orb" }, { id: "omen-of-amelioration", text: "Omen of Amelioration" }] }] });
    if (url.includes("poe.ninja") && url.includes("type=Currency"))
      return json({
        core: { items: [{ id: "chaos", name: "Chaos Orb", image: CHAOS }, { id: "divine", name: "Divine Orb", image: DIVINE }] },
        lines: [{ id: "divine", primaryValue: 195 }],
        items: [],
      });
    if (url.includes("poe.ninja") && url.includes("type=Omen"))
      return json({
        lines: [{ id: "omen-of-amelioration", primaryValue: 105.6, volumePrimaryValue: 79116, sparkline: { totalChange: 38.56, data: [22.78, 24.52, 20.77, 17.98, 24, 35.77, 38.56] } }],
        items: [{ id: "omen-of-amelioration", name: "Omen of Amelioration", image: OMEN }],
      });
    if (url.includes("/exchange/")) {
      const offers: Record<string, unknown> = {};
      [[1, 1], [2, 3], [3, 1], [5, 1], [15, 2], [20, 1], [20, 8], [25, 1], [30, 1], [45, 1]].forEach(([price, stock], i) => {
        offers[`r${i}`] = {
          listing: {
            indexed: ago(i * 37 + 5),
            account: { name: accounts[i % accounts.length] },
            offers: [{ exchange: { currency: "chaos", amount: price }, item: { currency: "omen-of-amelioration", amount: 1, stock } }],
          },
        };
      });
      return json({ id: "ex1", total: 24, result: offers });
    }
    if (url.includes("/search/")) {
      console.log("SEARCH", args.body);
      if (new URLSearchParams(location.search).get("limit"))
        return { status: 429, headers: { "retry-after": "30" }, body: JSON.stringify({ error: { message: "Rate limit exceeded" } }) };
      return json({ id: "abc", total: which === "svalinn" ? 32 : 57, result: Array.from({ length: 10 }, (_, i) => `id${i}`) });
    }
    if (url.includes("/fetch/"))
      return json({ result: prices.map(([a, c], i) => listing(a, c, accounts[i], [0, 4, 600, 300, 660, 1440, 5760, 25000, 14400, 720][i], 84 + (i % 3), i % 2 ? 20 : 0)) });
    return json({ lines: [], items: [] });
  },
  { shouldMockEvents: true },
);

document.documentElement.style.background = "#3a4a3a"; // stand-in for the game behind the overlay
await import("../src/main");
const panel = document.getElementById("panel")!;
panel.style.width = "560px";
await emit("price-check", { text: samples[which] ?? samples.paw, game: new URLSearchParams(location.search).get("game") ?? "poe1", dps: !!new URLSearchParams(location.search).get("dps") });
