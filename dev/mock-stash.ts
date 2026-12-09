// Dev-only preview of the stash window in a normal browser (no Tauri, no account access).
import { mockIPC } from "@tauri-apps/api/mocks";

const json = (body: unknown) => ({ status: 200, headers: {}, body: JSON.stringify(body) });
const day = 86_400_000;
const t0 = Date.parse("2026-12-01T12:00:00Z");
const totals = [41000, 43800, 43100, 47900, 52600, 51800, 58200, 63950];
const snapshots = totals.map((total, i) => ({
  at: new Date(t0 + i * 0.8 * day).toISOString(),
  game: "poe1",
  league: "Covens",
  total,
  divine: 195,
  tabs: [
    { id: "a", name: "Currency", value: total * 0.62, items: 64, priced: 61 },
    { id: "b", name: "Uniques", value: total * 0.25, items: 120, priced: 88 },
    { id: "c", name: "Cards", value: total * 0.13, items: 40, priced: 40 },
  ],
  top: [
    { key: "Divine Orb", name: "Divine Orb", quantity: 120 + i * 9, unit: 195, total: (120 + i * 9) * 195, icon: "" },
    { key: "Mageblood", name: "Mageblood", quantity: 1, unit: 9750, total: 9750, icon: "" },
    { key: "The Apothecary", name: "The Apothecary", quantity: 2, unit: 2400, total: 4800, icon: "" },
    { key: "Chaos Orb", name: "Chaos Orb", quantity: 2210, unit: 1, total: 2210, icon: "" },
    { key: "Empower Support 4/20", name: "Empower Support 4/20", quantity: 1, unit: 1500, total: 1500, icon: "" },
  ],
}));

try {
  localStorage.setItem("stash:account", "Exile#1234");
  localStorage.setItem("stash:tabs:poe1:Covens", JSON.stringify(["a", "b", "c"]));
} catch {
  /* ignore */
}

mockIPC((cmd, args: any) => {
  if (cmd === "stash_session_status") return true;
  if (cmd === "stash_history_load") return JSON.stringify({ version: 1, snapshots });
  if (cmd === "poe_request" && String(args.url).includes("/data/leagues")) {
    return json({ result: [{ id: "Covens" }, { id: "Hardcore Covens" }, { id: "Standard" }] });
  }
  if (cmd === "stash_fetch") {
    return json({
      tabs: [
        { n: "Currency", i: 0, id: "a", type: "CurrencyStash", colour: { r: 200, g: 170, b: 110 } },
        { n: "Uniques", i: 1, id: "b", type: "QuadStash", colour: { r: 175, g: 96, b: 37 } },
        { n: "Cards", i: 2, id: "c", type: "DivinationCardStash", colour: { r: 79, g: 195, b: 247 } },
        { n: "Dump 1", i: 3, id: "d", type: "PremiumStash" },
        { n: "Maps", i: 4, id: "e", type: "MapStash" },
      ],
      items: [],
    });
  }
  return json({ lines: [], items: [] });
});

await import("../src/stash/main");
