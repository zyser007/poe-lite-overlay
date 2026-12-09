import { loadLeagues, ninjaGet } from "../api";
import type { Game } from "../parser";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { detectLang, getLang, setLang, tx, type Lang } from "../i18n";
import { RateLimitedError } from "../ratelimit";
import {
  fetchStash,
  loadHistory,
  saveHistory,
  sessionClear,
  sessionSet,
  sessionStatus,
  stashRemaining,
  type History,
} from "./api";
import { lineChart } from "./chart";
import { buildPriceBook, summarize, type ApiItem, type Snapshot, type StashTabInfo } from "./pricing";

// ---------- state ----------
interface State {
  game: Game;
  league: string;
  leagues: string[];
  account: string;
  hasSession: boolean;
  tabs: StashTabInfo[];
  selected: Set<string>;
  history: History;
  busy: boolean;
  progress: string;
  error: string;
  autoMinutes: number; // 0 = off
}

const app = document.getElementById("app")!;
const s: State = {
  game: (load("stash:game") as Game) || "poe1",
  league: "",
  leagues: [],
  account: load("stash:account") ?? "",
  hasSession: false,
  tabs: [],
  selected: new Set(),
  history: { version: 1, snapshots: [] },
  busy: false,
  progress: "",
  error: "",
  autoMinutes: Number(load("stash:auto") ?? 0),
};

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

const selKey = () => `stash:tabs:${s.game}:${s.league}`;
function loadSelection() {
  try {
    s.selected = new Set(JSON.parse(load(selKey()) ?? "[]"));
  } catch {
    s.selected = new Set();
  }
}
const saveSelection = () => save(selKey(), JSON.stringify([...s.selected]));

// ---------- DOM helper ----------
type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { class: cls, ...rest } = props;
  if (cls) el.className = cls;
  Object.assign(el, rest);
  for (const c of children) if (c) el.append(c);
  return el;
}

// ---------- formatting ----------
function fmt(game: Game, base: number, divine: number): string {
  if (game === "poe2") return `${trim(base)} div`;
  if (divine > 0 && base >= divine * 0.95) return `${trim(base / divine)} div`;
  return `${trim(base)} c`;
}
function trim(n: number): string {
  if (Math.abs(n) >= 100) return Math.round(n).toLocaleString();
  if (Math.abs(n) >= 10) return n.toFixed(1).replace(/\.0$/, "");
  return n.toFixed(2).replace(/\.?0+$/, "");
}
const inDivine = (snap: Snapshot) => (snap.game === "poe2" ? snap.total : snap.divine > 0 ? snap.total / snap.divine : 0);
const when = (iso: string) =>
  new Date(iso).toLocaleString(getLang() === "th" ? "th-TH" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const snapshotsHere = () => s.history.snapshots.filter((x) => x.game === s.game && x.league === s.league);

// ---------- actions ----------
async function init() {
  // Same language as the overlay (saved in settings.json); follow changes made there.
  try {
    const st = await invoke<{ language: Lang | null }>("app_settings_get");
    setLang(st?.language ?? detectLang());
  } catch {
    /* dev preview */
  }
  void listen<Lang>("language-changed", (e) => {
    setLang(e.payload);
    render();
  }).catch(() => undefined);
  render();
  try {
    s.hasSession = await sessionStatus();
    s.history = await loadHistory();
  } catch (e) {
    s.error = msg(e);
  }
  await changeGame(s.game);
  setInterval(autoTick, 60_000);
}

async function changeGame(game: Game) {
  s.game = game;
  save("stash:game", game);
  s.tabs = [];
  s.leagues = [];
  render();
  try {
    s.leagues = await loadLeagues(game);
  } catch (e) {
    s.error = tx({ th: "โหลดรายชื่อลีกไม่ได้: {m}", en: "Couldn't load the league list: {m}" }, { m: msg(e) });
  }
  const saved = load(`stash:league:${game}`);
  s.league = saved && s.leagues.includes(saved) ? saved : s.leagues[0] ?? "Standard";
  loadSelection();
  render();
}

async function loadTabs() {
  if (!ready()) return;
  s.busy = true;
  s.error = "";
  s.progress = tx({ th: "กำลังโหลดรายการ tab…", en: "Loading the tab list…" });
  render();
  try {
    const r = await fetchStash(s.account, s.game, s.league, true, 0);
    s.tabs = (r.tabs ?? []).filter((t) => !t.hidden);
    // Drop selections for tabs that no longer exist.
    const ids = new Set(s.tabs.map((t) => t.id));
    s.selected = new Set([...s.selected].filter((id) => ids.has(id)));
    saveSelection();
    s.progress = "";
  } catch (e) {
    s.error = msg(e);
    s.progress = "";
  }
  s.busy = false;
  render();
}

async function snapshot() {
  if (!ready() || s.busy) return;
  if (s.selected.size === 0) {
    s.error = tx({ th: "ยังไม่ได้เลือก tab ที่จะนับ", en: "No tabs selected to count." });
    render();
    return;
  }
  s.busy = true;
  s.error = "";
  render();
  try {
    setProgress(tx({ th: "กำลังโหลดราคาจาก poe.ninja…", en: "Loading poe.ninja prices…" }));
    const book = await buildPriceBook(ninjaGet, s.game, s.league, (d, total) => setProgress(tx({ th: "โหลดราคา poe.ninja {d}/{n}", en: "Loading poe.ninja prices {d}/{n}" }, { d, n: total })));

    // Re-read the tab list: indexes change when tabs are moved in game.
    setProgress(tx({ th: "กำลังอ่านรายการ tab…", en: "Reading tabs…" }));
    const first = await fetchStash(s.account, s.game, s.league, true, 0);
    s.tabs = (first.tabs ?? []).filter((t) => !t.hidden);
    const wanted = s.tabs.filter((t) => s.selected.has(t.id));
    const results: { info: StashTabInfo; items: ApiItem[] }[] = [];
    for (const [n, info] of wanted.entries()) {
      setProgress(tx({ th: "อ่าน tab \"{name}\" ({i}/{n}) · โควต้าเหลือ {left}", en: "Reading tab \"{name}\" ({i}/{n}) · {left} requests left" }, { name: info.n, i: n + 1, n: wanted.length, left: stashRemaining() }));
      const items = info.i === 0 ? first.items : (await fetchStash(s.account, s.game, s.league, false, info.i)).items;
      results.push({ info, items });
    }
    const snap = summarize(s.game, s.league, book, results);
    s.history.snapshots.push(snap);
    await saveHistory(s.history);
    save("stash:last", snap.at);
    s.progress = tx({ th: "บันทึก snapshot แล้ว {at}", en: "Snapshot saved {at}" }, { at: when(snap.at) });
  } catch (e) {
    // Never save a partial snapshot: it would show a fake drop in net worth.
    s.error = tx({ th: "{m} (ไม่ได้บันทึก snapshot นี้)", en: "{m} (this snapshot was not saved)" }, { m: msg(e) });
    s.progress = "";
  }
  s.busy = false;
  render();
}

function autoTick() {
  if (s.autoMinutes <= 0 || s.busy || !ready(false)) return;
  const last = snapshotsHere().at(-1);
  const due = !last || Date.now() - Date.parse(last.at) >= s.autoMinutes * 60_000;
  if (due) void snapshot();
}

function ready(report = true): boolean {
  const problem = !s.account.includes("#")
    ? tx({ th: "ใส่ account name ให้ครบ เช่น Name#1234", en: "Enter the full account name, e.g. Name#1234" })
    : !s.hasSession
      ? tx({ th: "ยังไม่ได้ตั้งค่า POESESSID", en: "POESESSID is not set" })
      : !s.league
        ? tx({ th: "ยังไม่ได้เลือกลีก", en: "No league selected" })
        : "";
  if (problem && report) {
    s.error = problem;
    render();
  }
  return !problem;
}

function setProgress(text: string) {
  s.progress = text;
  const el = document.getElementById("progress");
  if (el) el.textContent = text;
}

function msg(e: unknown): string {
  if (e instanceof RateLimitedError) return tx({ th: "ต้องรอ rate limit อีก {n} นาที", en: "Rate limited: wait {n} more minutes" }, { n: Math.ceil(e.waitMs / 60_000) });
  return e instanceof Error ? e.message : String(e);
}

// ---------- rendering ----------
function render() {
  app.replaceChildren(sidebar(), mainPanel());
}

function sidebar(): HTMLElement {
  const game = h("select", {
    onchange: () => void changeGame(game.value as Game),
  });
  for (const [id, label] of [["poe1", "Path of Exile 1"], ["poe2", "Path of Exile 2"]] as const) {
    game.append(h("option", { value: id, selected: s.game === id }, label));
  }

  const league = h("select", {
    disabled: s.leagues.length === 0,
    onchange: () => {
      s.league = league.value;
      save(`stash:league:${s.game}`, s.league);
      s.tabs = [];
      loadSelection();
      render();
    },
  });
  for (const l of s.leagues) league.append(h("option", { value: l, selected: l === s.league }, l));

  const account = h("input", {
    type: "text",
    value: s.account,
    placeholder: "Name#1234",
    spellcheck: false,
    onchange: () => {
      s.account = account.value.trim();
      save("stash:account", s.account);
    },
  });

  const sessionInput = h("input", { type: "password", placeholder: tx({ th: "วาง POESESSID ที่นี่", en: "Paste POESESSID here" }), autocomplete: "off" });
  const sessionBox = h(
    "div",
    { class: "field" },
    h("label", {}, "POESESSID ", h("span", { class: s.hasSession ? "ok" : "warn" }, s.hasSession ? tx({ th: "ตั้งค่าแล้ว", en: "set" }) : tx({ th: "ยังไม่ได้ตั้ง", en: "not set" }))),
    h(
      "div",
      { class: "row" },
      sessionInput,
      h(
        "button",
        {
          onclick: async () => {
            try {
              await sessionSet(sessionInput.value);
              sessionInput.value = "";
              s.hasSession = true;
              s.error = "";
            } catch (e) {
              s.error = msg(e);
            }
            render();
          },
        },
        tx({ th: "บันทึก", en: "Save" }),
      ),
    ),
    s.hasSession &&
      h(
        "button",
        {
          class: "link",
          onclick: async () => {
            await sessionClear();
            s.hasSession = false;
            render();
          },
        },
        tx({ th: "ลบ POESESSID ออกจากเครื่อง", en: "Remove POESESSID from this PC" }),
      ),
    h(
      "p",
      { class: "note" },
      tx({ th: "เก็บใน Windows Credential Manager และส่งไปที่ pathofexile.com เท่านั้น ", en: "Stored in Windows Credential Manager and sent only to pathofexile.com. " }),
      tx({ th: "วิธีหา: ล็อกอิน pathofexile.com ในเบราว์เซอร์ → F12 → Application → Cookies → POESESSID. ", en: "To find it: log in to pathofexile.com in your browser → F12 → Application → Cookies → POESESSID. " }),
      tx({ th: "ห้ามให้ค่านี้กับคนอื่น (เข้าบัญชีได้เกือบทั้งหมด) ถ้ารั่วให้ logout จากเว็บเพื่อเปลี่ยนค่า", en: "Never share it: it gives access to almost your whole account. If it leaks, log out on the website to change it." }),
    ),
  );

  const auto = h("select", {
    onchange: () => {
      s.autoMinutes = Number(auto.value);
      save("stash:auto", String(s.autoMinutes));
    },
  });
  for (const [m, label] of [[0, tx({ th: "ปิด", en: "Off" })], [30, tx({ th: "ทุก 30 นาที", en: "Every 30 min" })], [60, tx({ th: "ทุก 1 ชม.", en: "Every hour" })], [120, tx({ th: "ทุก 2 ชม.", en: "Every 2 hours" })]] as const) {
    auto.append(h("option", { value: String(m), selected: s.autoMinutes === m }, label));
  }

  return h(
    "aside",
    { class: "sidebar" },
    h("h1", {}, "Stash Tracker ", h("span", { class: "beta" }, "beta")),
    h("p", { class: "note beta-note" }, tx({ th: "ยังอยู่ในช่วงทดลอง ตัวเลขอาจคลาดเคลื่อน ถ้าเจออะไรแปลกบอกคนทำได้เลย", en: "Still in testing: numbers may be off. Report anything odd." })),
    h("div", { class: "field" }, h("label", {}, tx({ th: "เกม", en: "Game" })), game),
    h("div", { class: "field" }, h("label", {}, tx({ th: "ลีก", en: "League" })), league),
    h("div", { class: "field" }, h("label", {}, "Account name"), account),
    sessionBox,
    h("div", { class: "field" }, h("label", {}, tx({ th: "Snapshot อัตโนมัติ (ตอนหน้าต่างนี้เปิดอยู่)", en: "Auto snapshot (while this window is open)" })), auto),
    tabPicker(),
  );
}

function tabPicker(): HTMLElement {
  const box = h(
    "div",
    { class: "field tabs" },
    h(
      "div",
      { class: "row space" },
      h("label", {}, tx({ th: "Tab ที่จะนับ ({n})", en: "Tabs to count ({n})" }, { n: s.selected.size })),
      h("button", { class: "link", disabled: s.busy, onclick: () => void loadTabs() }, s.tabs.length ? tx({ th: "โหลดใหม่", en: "Reload" }) : tx({ th: "โหลดรายการ tab", en: "Load tabs" })),
    ),
  );
  if (s.tabs.length === 0) {
    box.append(h("p", { class: "note" }, tx({ th: "กด \"โหลดรายการ tab\" แล้วเลือกเฉพาะ tab ที่มีของมีค่า (currency, card, fragment, unique, gem)", en: "Press \"Load tabs\" and pick only tabs with valuables (currency, cards, fragments, uniques, gems)." })));
    return box;
  }
  const list = h("div", { class: "tablist" });
  for (const t of s.tabs) {
    const box2 = h("input", {
      type: "checkbox",
      checked: s.selected.has(t.id),
      onchange: () => {
        if (box2.checked) s.selected.add(t.id);
        else s.selected.delete(t.id);
        saveSelection();
        render();
      },
    });
    const swatch = h("span", { class: "swatch" });
    if (t.colour) swatch.style.background = `rgb(${t.colour.r},${t.colour.g},${t.colour.b})`;
    list.append(h("label", { class: "tab" }, box2, swatch, t.n, h("span", { class: "muted" }, ` ${t.type.replace("Stash", "")}`)));
  }
  box.append(list);
  const cost = s.selected.size + 1;
  box.append(
    h(
      "p",
      { class: cost > 29 ? "note warn" : "note" },
      tx({ th: "1 snapshot ใช้ {cost} request · GGG ให้ 90 ครั้งต่อ 30 นาที", en: "1 snapshot uses {cost} requests · GGG allows 90 per 30 minutes" }, { cost }),
      cost > 29 ? tx({ th: " · เลือกเยอะเกิน snapshot จะช้ามาก", en: " · too many tabs: snapshots will be very slow" }) : "",
    ),
  );
  return box;
}

function mainPanel(): HTMLElement {
  const snaps = snapshotsHere();
  const last = snaps.at(-1);
  const prev = snaps.at(-2);

  const top = h(
    "div",
    { class: "topbar" },
    h("button", { class: "primary", disabled: s.busy, onclick: () => void snapshot() }, s.busy ? tx({ th: "กำลังทำงาน…", en: "Working…" }) : tx({ th: "Snapshot ตอนนี้", en: "Snapshot now" })),
    h("span", { id: "progress", class: "muted" }, s.progress),
  );
  const parts: Child[] = [top];
  if (s.error) parts.push(h("div", { class: "error" }, s.error));

  if (!last) {
    parts.push(h("div", { class: "empty" }, tx({ th: "ยังไม่มี snapshot ของลีกนี้ ตั้งค่าทางซ้าย เลือก tab แล้วกด \"Snapshot ตอนนี้\"", en: "No snapshots for this league yet. Fill in the settings on the left, pick tabs and press \"Snapshot now\"." })));
    return h("main", { class: "main" }, ...parts);
  }

  const change = prev ? inDivine(last) - inDivine(prev) : 0;
  const hours = prev ? (Date.parse(last.at) - Date.parse(prev.at)) / 3_600_000 : 0;
  parts.push(
    h(
      "div",
      { class: "cards" },
      card(tx({ th: "มูลค่ารวม", en: "Total value" }), fmt(last.game, last.total, last.divine), when(last.at)),
      card(
        tx({ th: "เปลี่ยนจาก snapshot ก่อน", en: "Change since the last snapshot" }),
        prev ? `${change >= 0 ? "+" : ""}${trim(change)} div` : "–",
        prev && hours > 0 ? tx({ th: "≈ {v} div/ชม.", en: "≈ {v} div/h" }, { v: trim(change / hours) }) : "",
        change >= 0 ? "up" : "down",
      ),
      card(
        tx({ th: "ตั้งแต่ snapshot แรก", en: "Since the first snapshot" }),
        snaps.length > 1 ? `${inDivine(last) - inDivine(snaps[0]) >= 0 ? "+" : ""}${trim(inDivine(last) - inDivine(snaps[0]))} div` : "–",
        `${snaps.length} snapshot`,
      ),
    ),
  );

  parts.push(
    h(
      "section",
      { class: "panel" },
      h("h2", {}, tx({ th: "มูลค่ารวมตามเวลา (divine)", en: "Total value over time (divine)" })),
      lineChart(
        snaps.map((x) => ({ t: Date.parse(x.at), v: inDivine(x), label: `${when(x.at)} · ${fmt(x.game, x.total, x.divine)}` })),
        "div",
      ),
    ),
  );

  const itemsTable = h("table", { class: "items" });
  itemsTable.append(h("tr", {}, h("th", {}, ""), h("th", {}, tx({ th: "ไอเทม", en: "Item" })), h("th", {}, tx({ th: "จำนวน", en: "Qty" })), h("th", {}, tx({ th: "ต่อชิ้น", en: "Each" })), h("th", {}, tx({ th: "รวม", en: "Total" }))));
  for (const p of last.top) {
    const icon = p.icon ? h("img", { src: p.icon, alt: "", loading: "lazy" }) : null;
    itemsTable.append(
      h(
        "tr",
        {},
        h("td", { class: "icon" }, icon),
        h("td", {}, p.name),
        h("td", { class: "num" }, p.quantity.toLocaleString()),
        h("td", { class: "num" }, fmt(last.game, p.unit, last.divine)),
        h("td", { class: "num strong" }, fmt(last.game, p.total, last.divine)),
      ),
    );
  }

  const tabsTable = h("table", { class: "items" });
  tabsTable.append(h("tr", {}, h("th", {}, "Tab"), h("th", {}, tx({ th: "ตีราคาได้", en: "Priced" })), h("th", {}, tx({ th: "มูลค่า", en: "Value" }))));
  for (const t of [...last.tabs].sort((a, b) => b.value - a.value)) {
    tabsTable.append(
      h(
        "tr",
        {},
        h("td", {}, t.name),
        h("td", { class: "num muted" }, `${t.priced}/${t.items}`),
        h("td", { class: "num strong" }, fmt(last.game, t.value, last.divine)),
      ),
    );
  }

  parts.push(
    h(
      "div",
      { class: "split" },
      h("section", { class: "panel" }, h("h2", {}, tx({ th: "ของมีค่าที่สุด", en: "Most valuable" })), itemsTable),
      h(
        "section",
        { class: "panel" },
        h("h2", {}, tx({ th: "แยกตาม tab", en: "By tab" })),
        tabsTable,
        h("p", { class: "note" }, tx({ th: "นับเฉพาะของที่ poe.ninja มีราคา: currency, card, fragment, essence, unique และ gem (PoE1) ส่วน rare กับ base ยังไม่นับ", en: "Only counts what poe.ninja prices: currency, cards, fragments, essences, uniques and gems (PoE1). Rares and bases aren't counted yet." })),
      ),
    ),
  );
  return h("main", { class: "main" }, ...parts);
}

function card(label: string, value: string, sub: string, tone = ""): HTMLElement {
  return h("div", { class: `card ${tone}` }, h("div", { class: "label" }, label), h("div", { class: "value" }, value), h("div", { class: "sub" }, sub));
}

void init();
