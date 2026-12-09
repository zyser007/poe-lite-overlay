// Smoke test against the LIVE trade API: builds queries with the real app code for sample
// items (PoE1 + PoE2) and checks the trade site accepts them. Sends ~15 requests, spaced out.
// Run: npx vite-node scripts/live-check.ts [poe1League] [poe2League]
import { parseItemText, type Game } from "../src/parser";
import { buildStatIndex, matchMods } from "../src/stats";
import { buildExchangeQuery, buildQuery, createSearchState, ENDPOINTS } from "../src/trade";
import * as S from "../tests/samples";

const UA = "PoeLiteOverlay/0.1.0 (personal desktop tool)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string): Promise<any> {
  const r = await fetch(url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return r.json();
}
async function post(url: string, body: unknown) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": UA },
    body: JSON.stringify(body),
  });
  const j: any = await r.json().catch(() => ({}));
  return { status: r.status, total: j.total as number | undefined, error: j.error?.message as string | undefined };
}

async function gameData(game: Game, league?: string) {
  const api = ENDPOINTS[game].api;
  const stats = buildStatIndex(await get(`${api}/data/stats`));
  const filters = await get(`${api}/data/filters`);
  const leagues: string[] = (await get(`${api}/data/leagues`)).result.map((l: any) => l.id);
  const categories = new Set<string>(
    filters.result
      .find((r: any) => r.id === "type_filters")
      .filters.find((f: any) => f.id === "category")
      .option.options.map((o: any) => o.id)
      .filter(Boolean),
  );
  return { stats, categories, league: league ?? leagues[0] };
}

const POE2_UNIQUE = `Item Class: Amulets
Rarity: Unique
Astramentis
Stellar Amulet
--------
Item Level: 79
--------
+12 to all Attributes (implicit)
--------
+92 to all Attributes
`;

const cases: [string, string, Game][] = [
  ["PoE1 adv rare ring", S.POE1_ADV_RARE_RING, "poe1"],
  ["PoE1 rare armour", S.POE1_RARE_ARMOUR, "poe1"],
  ["PoE1 Tabula 6L", S.POE1_TABULA, "poe1"],
  ["PoE1 gem", S.POE1_GEM, "poe1"],
  ["PoE1 unid rare", S.POE1_UNID_RARE, "poe1"],
  ["PoE2 rare bow", S.POE2_RARE_WEAPON, "poe2"],
  ["PoE2 fractured ring", S.POE2_ADV_FRACTURED, "poe2"],
  ["PoE2 unique", POE2_UNIQUE, "poe2"],
];

const data = {
  poe1: await gameData("poe1", process.argv[2]),
  poe2: await gameData("poe2", process.argv[3]),
};
console.log(`leagues: poe1=${data.poe1.league} poe2=${data.poe2.league}`);

let failed = 0;
for (const [label, text, game] of cases) {
  const item = parseItemText(text, game)!;
  const mods = item.rarity === "Gem" ? [] : matchMods(data[game].stats, item);
  const state = createSearchState(item, item.typeLine, mods, data[game].categories);
  const r = await post(ENDPOINTS[game].search(data[game].league), buildQuery(state, "securable"));
  const on = state.mods.filter((m) => m.enabled).map((m) => m.stat.id);
  if (r.status !== 200) failed++;
  console.log(
    `${r.status === 200 ? "ok  " : "FAIL"} ${label.padEnd(20)} total=${r.total ?? "-"} ${r.error ?? ""}\n     matched=${mods.length}/${item.modLines.length} ticked=[${on.join(", ")}]`,
  );
  await sleep(2500);
}
for (const [game, want] of [
  ["poe1", "the-doctor"],
  ["poe2", "chaos"],
] as [Game, string][]) {
  const r = await post(ENDPOINTS[game].exchange(data[game].league), buildExchangeQuery(game, want));
  if (r.status !== 200) failed++;
  console.log(`${r.status === 200 ? "ok  " : "FAIL"} exchange ${game} ${want} total=${r.total ?? "-"} ${r.error ?? ""}`);
  await sleep(2500);
}
process.exit(failed ? 1 : 0);
