import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  getCurrency,
  getNinjaPrice,
  getUniqueInfo,
  loadGameData,
  logPriceCheck,
  searchExchange,
  searchListings,
  searchWaitMs,
  type GameData,
  type SearchResult,
  type UniqueInfo,
} from "./api";
import type { NinjaPrice } from "./ninja";
import { previewOf, type ListingItem } from "./preview";
import { MAX_QUALITY, weaponDps } from "./dps";
import { parseItemText, type Game, type ParsedItem } from "./parser";
import { comboFromEvent, DEFAULT_HOTKEY, heldModifiers, hotkeyProblem } from "./hotkey";
import { detectLang, getLang, setLang, t, type Lang } from "./i18n";
import { RateLimitedError } from "./ratelimit";
import { matchMods, resolveTradeType, rollFraction, type MatchedMod } from "./stats";
import {
  applyMode,
  buildQuery,
  createSearchState,
  estimate,
  exchangePayOptions,
  formatValue,
  INDEXED_OPTIONS,
  PRICE_OPTIONS,
  otherMapInfluences,
  RARITY_OPTIONS,
  sortRowsByBase,
  STATUS_OPTIONS,
  timeAgo,
  toBase,
  type Estimate,
  type PriceRow,
  type PropFilter,
  type Rates,
  type SearchState,
  type Status,
  type Tri,
} from "./trade";

interface Session {
  game: Game;
  raw: string;
  item: ParsedItem;
  data: GameData;
  league: string;
  status: Status;
  /** "exchange" = bulk exchange for currency-like items; "items" = normal trade search. */
  mode: "items" | "exchange";
  wantId?: string;
  /** Exchange: the currency we pay with (null = both main ones). */
  have: string | null;
  state?: SearchState;
  /** Mod lines we could not turn into a trade filter. */
  unmatched: string[];
  showHidden: boolean;
  /** Weapons: the DPS calculator under the properties is open. */
  showDps?: boolean;
  rates?: Rates;
  icons: Map<string, string>;
  ninja?: NinjaPrice | null;
  result?: SearchResult;
  error?: string;
  searching: boolean;
  dirty: boolean;
  /** Unidentified unique: the uniques that exist on this base (the user picks one). */
  candidates?: string[];
  /** Art (poe.ninja) and drop status (wiki) for the candidates, by name. */
  uniqueInfo?: Map<string, UniqueInfo>;
  /** The "Select item" grid is on screen. */
  picking?: boolean;
}

const panel = document.getElementById("panel")!;
let session: Session | null = null;
let searchSeq = 0;

// ---------- tiny DOM helper (textContent only, never innerHTML) ----------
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

const SVGNS = "http://www.w3.org/2000/svg";
const rarityKey = (r: string) => r.toLowerCase().replace(/\s+/g, "-");

// ---------- settings (best effort) ----------
function loadSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function saveSetting(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

function pickLeague(game: Game, leagues: string[]): string {
  const saved = loadSetting(`league:${game}`);
  if (saved && leagues.includes(saved)) return saved;
  return leagues[0] ?? "Standard";
}

function pickStatus(): Status {
  const saved = loadSetting("status") as Status | null;
  return saved && STATUS_OPTIONS.some((o) => o.id === saved) ? saved : "securable";
}

// ---------- flow ----------
/** Opened with the DPS hotkey: the weapon's DPS only. Parsing only, no requests at all. */
let dpsItem: ParsedItem | null = null;

function onDpsCheck(text: string, game: Game) {
  const item = parseItemText(text, game);
  settings = null;
  session = null;
  searchSeq++; // drop whatever a price check was still waiting for
  dpsItem = item ?? null;
  if (!item) {
    panel.hidden = false;
    renderMessage(t("readFail", { key: dpsHotkey ?? hotkey }), true);
    return;
  }
  renderDps(item);
}

function renderDps(item: ParsedItem) {
  const d = weaponDps(item);
  const lines = h("div", { class: "flines" });
  lines.append(d ? dpsTable(d) : h("div", { class: "status" }, t("notWeapon")));
  panel.replaceChildren(
    titleBar(null),
    h("div", { class: "body" }, h("section", { class: `frame dps-only ${rarityKey(item.rarity)}` }, headerFor(item), lines)),
  );
  panel.hidden = false;
  fitWindow();
}

async function onPriceCheck(text: string, game: Game) {
  const item = parseItemText(text, game);
  panel.hidden = false;
  settings = null;
  dpsItem = null;
  searchSeq++;
  if (!item) {
    renderMessage(t("readFail", { key: hotkey }), true);
    return;
  }
  session = null;
  renderMessage(t("loadingData"), false, item);
  let data: GameData;
  try {
    data = await loadGameData(game);
  } catch (err) {
    renderMessage(errorText(err), true, item);
    return;
  }

  const name = item.name ?? item.typeLine;
  const wantId =
    item.rarity !== "Unique" && item.rarity !== "Gem" && item.itemLevel === undefined
      ? data.staticIds.get(name)
      : undefined;
  const s: Session = {
    game,
    raw: text,
    item,
    data,
    league: pickLeague(game, data.leagues),
    status: pickStatus(),
    mode: wantId ? "exchange" : "items",
    ...(wantId ? { wantId } : {}),
    have: null,
    unmatched: [],
    showHidden: false,
    icons: new Map(),
    searching: false,
    dirty: false,
  };
  session = s;
  // An unidentified unique only shows its base: ask which unique it is (like PoE Overlay).
  if (!wantId && item.rarity === "Unique" && !item.identified && !item.name) {
    const names = data.bases.uniques.get(item.typeLine) ?? [];
    if (names.length > 1) {
      s.candidates = names;
      s.picking = true;
      renderPicker();
      void loadPickerIcons(s);
      return;
    }
    if (names.length === 1) item.name = names[0];
  }
  if (!wantId) prepareSearch(s);
  render();
  void loadPrices(s);
  await runSearch();
}

/** Search state (filters, matched mods) for the session's item. */
function prepareSearch(s: Session) {
  const item = s.item;
  // Magic names and "Map (Tier 16)" hold the base type inside a longer line.
  const isMap = item.itemClass === "Maps";
  const decorated = isMap || item.rarity === "Normal" || item.rarity === "Magic" || item.rarity === "Rare";
  const tt =
    item.rarity === "Unique" && !isMap ? { type: item.typeLine } : resolveTradeType(s.data.bases, item.typeLine, decorated);
  // Unidentified items still show their implicits, which are worth matching.
  const wantsMods = item.rarity !== "Gem";
  const matched: MatchedMod[] = wantsMods ? matchMods(s.data.stats, item) : [];
  s.state = createSearchState(item, tt.type, matched, s.data.categories, tt.disc);
  const matchedParts = new Set(matched.flatMap((m) => m.line.split(" / ")));
  s.unmatched = wantsMods ? item.modLines.map((l) => l.text).filter((x) => !matchedParts.has(x)) : [];
}

async function loadPickerIcons(s: Session) {
  s.uniqueInfo = await getUniqueInfo(s.game, s.league, s.item.itemClass ?? "", s.item.typeLine, s.candidates ?? []);
  if (session === s && s.picking && !settings) renderPicker();
}

/** The user picked which unique an unidentified item is: search for that one. */
function pickUnique(name: string) {
  const s = session;
  if (!s) return;
  s.item = { ...s.item, name };
  s.picking = false;
  s.result = undefined;
  s.ninja = undefined;
  s.showHidden = false;
  prepareSearch(s);
  render();
  void loadPrices(s);
  void runSearch();
}

/** "Select item" grid: every unique that exists on this base. */
function renderPicker() {
  const s = session;
  if (!s?.candidates) return;
  const grid = h("div", { class: "pick-grid" });
  for (const name of s.candidates) {
    const info = s.uniqueInfo?.get(name);
    const retired = info?.dropEnabled === false;
    grid.append(
      h(
        "button",
        { class: retired ? "pick-tile retired" : "pick-tile", title: name, onclick: () => pickUnique(name) },
        info?.icon ? h("img", { class: "pick-icon", src: info.icon, alt: "" }) : h("div", { class: "pick-icon" }),
        h("div", { class: "pick-name" }, name),
        h("div", { class: "pick-base" }, retired ? t("noLongerDrops") : s.item.typeLine),
      ),
    );
  }
  const body = h(
    "div",
    { class: "body" },
    h("section", { class: "picker" }, h("h2", {}, t("selectItem")), h("div", { class: "pick-hint" }, t("selectItemHint")), grid),
  );
  panel.replaceChildren(titleBar(null), body);
  panel.hidden = false;
  fitWindow();
}

/** poe.ninja rates/icons + price; runs alongside the trade search and fills in when ready. */
async function loadPrices(s: Session) {
  s.ninja = undefined;
  try {
    const c = await getCurrency(s.game, s.league, s.data);
    s.rates = c.rates;
    s.icons = c.icons;
  } catch {
    s.rates = undefined;
  }
  try {
    s.ninja = (await getNinjaPrice(s.game, s.league, s.item, s.mode === "exchange")) ?? null;
  } catch {
    s.ninja = null;
  }
  if (session === s) {
    renderEstimate();
    renderResults();
  }
}

async function runSearch() {
  const s = session;
  if (!s) return;
  const seq = ++searchSeq;
  s.searching = true;
  s.error = undefined;
  s.dirty = false;
  renderSearchButton();
  renderEstimate();
  renderResults();
  try {
    const result =
      s.mode === "exchange"
        ? await searchExchange(s.game, s.league, s.wantId!, s.have)
        : await searchListings(s.game, s.league, buildQuery(s.state!, s.status));
    if (seq !== searchSeq) return; // a newer search started meanwhile
    s.result = result;
  } catch (err) {
    if (seq !== searchSeq) return;
    s.result = undefined;
    s.error = errorText(err);
  }
  s.searching = false;
  renderSearchButton();
  renderEstimate();
  renderResults();
  log(s);
}

function log(s: Session) {
  logPriceCheck({
    at: new Date().toISOString(),
    game: s.game,
    league: s.league,
    rarity: s.item.rarity,
    mode: s.mode,
    raw: s.raw,
    unmatched: s.unmatched,
    query: s.mode === "items" && s.state ? buildQuery(s.state, s.status) : { want: s.wantId, have: s.have },
    total: s.result?.total,
    estimate: s.rates && s.result ? estimate(s.result.rows, s.rates, s.result.total) : undefined,
    ninja: s.ninja ?? undefined,
    error: s.error,
  });
}

function markDirty() {
  if (!session) return;
  session.dirty = true;
  renderSearchButton();
}

function errorText(err: unknown): string {
  if (err instanceof RateLimitedError) {
    return t("rateLimited", { s: Math.ceil(err.waitMs / 1000) });
  }
  return t("error", { msg: err instanceof Error ? err.message : String(err) });
}

function close() {
  void invoke("hide_overlay");
}

/**
 * Resizes the window to the content's natural height (Rust caps it to the screen).
 * Measured with the scroll/height limits lifted for one synchronous layout pass.
 */
let lastHeight = 0;
let fitQueued = false;
/** Same cap as Rust's overlay_resize: 1000px, never taller than the screen. */
const maxWindowHeight = () => Math.max(300, Math.min(1000, window.screen.availHeight - 40));
/** When everything can't fit, the results list keeps at least this much (≈ 5 rows). */
const MIN_RESULTS = 200;

function fitWindow() {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => {
    fitQueued = false;
    const top = panel.querySelector<HTMLElement>(".top");
    const results = panel.querySelector<HTMLElement>(".results");
    if (top) top.style.maxHeight = "";
    panel.classList.add("measure");
    const height = Math.ceil(panel.getBoundingClientRect().height);
    const topH = top?.getBoundingClientRect().height ?? 0;
    const resultsH = results?.getBoundingClientRect().height ?? 0;
    panel.classList.remove("measure");

    // Too tall for the screen: the item frame stays whole, the results list gives way
    // first (down to ~5 rows), and only then does the frame scroll as well.
    const max = maxWindowHeight();
    if (top && height > max) {
      const keepResults = Math.min(resultsH, MIN_RESULTS);
      const topMax = max - (height - topH - resultsH) - keepResults;
      if (topH > topMax) top.style.maxHeight = `${Math.max(120, topMax)}px`;
    }
    if (Math.abs(height - lastHeight) < 2) return;
    lastHeight = height;
    try {
      void invoke("overlay_resize", { height }).catch(() => undefined);
    } catch {
      /* not inside Tauri (dev preview) */
    }
  });
}

// ---------- title bar (drag to move; double-click to go back to "next to the cursor") ----------
function titleBar(s: Session | null): HTMLElement {
  const bar = h("div", {
    class: "titlebar",
    title: t("dragHint"),
  });
  bar.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("select,button")) return;
    if (e.detail === 2) {
      void invoke("overlay_unpin");
      return;
    }
    void invoke("overlay_drag_start").then(() => getCurrentWindow().startDragging());
  });

  bar.append(h("span", { class: "app" }, t("appTitle")));
  if (s) {
    const league = h("select", {
      class: "league",
      title: t("league"),
      onchange: () => {
        s.league = league.value;
        saveSetting(`league:${s.game}`, s.league);
        void loadPrices(s);
        void runSearch();
      },
    });
    for (const l of s.data.leagues) league.append(h("option", { value: l, selected: l === s.league }, l));
    bar.append(h("span", { class: "paren" }, "("), league, h("span", { class: "paren" }, ")"), h("span", { class: "game" }, s.game === "poe2" ? "PoE2" : "PoE1"));
  }
  bar.append(
    h("button", { class: "gear", title: t("settingsButton"), onclick: openSettings }, "⚙"),
    h("button", { class: "close", title: t("closeButton"), onclick: close }, "×"),
  );
  return bar;
}

// ---------- settings (price-check hotkey) ----------
interface SettingsView {
  /** Waiting for the user to press the new hotkey (the old one is released meanwhile). */
  capturing: boolean;
  /** Modifiers held so far while recording ("Ctrl+Alt"). */
  preview: string;
  message?: { text: string; error: boolean };
  /** Which hotkey is being recorded / the message belongs to. */
  target: HotkeyTarget;
  /** "Check for updates" state: a newer version, progress, last result. */
  update?: { available?: string; busy?: boolean; message?: string; error?: boolean };
}
type HotkeyTarget = "price" | "dps";
let hotkey = DEFAULT_HOTKEY;
/** Optional second hotkey that only shows weapon DPS; null = off. */
let dpsHotkey: string | null = null;
let appVersion = "";
/** Local price-check log (settings, off by default). */
let priceLog = false;
let settings: SettingsView | null = null;

/** What the backend keeps in settings.json (language null = not chosen yet). */
interface AppSettings {
  hotkey: string;
  dps_hotkey?: string | null;
  language: Lang | null;
  version: string;
  price_log?: boolean;
}

async function setPriceLog(on: boolean) {
  priceLog = on;
  renderSettings();
  await tauriCall("price_log_set", { enabled: on }).catch(() => undefined);
}

/** Re-draws whatever is on screen in the current language. */
function rerender() {
  if (settings) renderSettings();
  else if (dpsItem) renderDps(dpsItem);
  else if (session?.picking) renderPicker();
  else if (session) render();
}

async function changeLanguage(l: Lang) {
  setLang(l);
  rerender();
  // Saves it and relabels the tray menu; the stash window follows via "language-changed".
  await tauriCall("language_set", { language: l }).catch(() => undefined);
}

async function checkUpdate() {
  if (!settings) return;
  settings.update = { busy: true };
  renderSettings();
  try {
    const v = await tauriCall<string | null>("update_check");
    settings.update = v ? { available: v } : { message: t("upToDate") };
  } catch (err) {
    settings.update = { message: t("updateFailed", { msg: String(err) }), error: true };
  }
  renderSettings();
}

async function installUpdate() {
  if (!settings?.update?.available) return;
  settings.update = { ...settings.update, busy: true };
  renderSettings();
  try {
    await tauriCall("update_install"); // the app restarts into the new version
  } catch (err) {
    settings.update = { available: settings.update.available, message: t("updateFailed", { msg: String(err) }), error: true };
    renderSettings();
  }
}

function tauriCall<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return invoke<T>(cmd, args);
  } catch (err) {
    return Promise.reject(err); // not inside Tauri (dev preview)
  }
}

function openSettings() {
  settings = { capturing: false, preview: "", target: "price" };
  renderSettings();
}

function setCapturing(on: boolean) {
  if (!settings) return;
  settings.capturing = on;
  settings.preview = "";
  void tauriCall("hotkey_capture", { active: on }).catch(() => undefined);
}

/** Sets the price-check or DPS hotkey; an empty combo turns the DPS one off. */
async function applyHotkey(combo: string, target: HotkeyTarget = settings?.target ?? "price") {
  if (!settings) return;
  settings.target = target;
  const problem = combo ? hotkeyProblem(combo) : null;
  if (problem) {
    settings.message = { text: `${combo}: ${problem}`, error: true };
    renderSettings();
    return;
  }
  settings.capturing = false;
  settings.preview = "";
  try {
    const key = await tauriCall<string>("hotkey_set", { hotkey: combo, target });
    if (target === "dps") {
      dpsHotkey = key || null;
      settings.message = { text: dpsHotkey ? t("dpsHotkeySaved", { key: dpsHotkey }) : t("dpsHotkeyOff"), error: false };
    } else {
      hotkey = key;
      settings.message = { text: t("hotkeySaved", { key: hotkey }), error: false };
    }
  } catch (err) {
    void tauriCall("hotkey_capture", { active: false }).catch(() => undefined);
    settings.message = { text: String(err), error: true };
  }
  renderSettings();
}

/** A settings card: a small title, then rows. */
function settingCard(title: string, ...rows: (HTMLElement | null)[]): HTMLElement {
  return h("div", { class: "set-card" }, h("div", { class: "set-card-title" }, title), ...rows);
}

/** Label on the left, controls on the right; an optional note spans below. */
function settingRow(label: string, controls: HTMLElement[], note?: HTMLElement | null, wide = false): HTMLElement {
  return h(
    "div",
    { class: `set-row${wide ? " wide" : ""}` },
    h("div", { class: "set-label" }, label),
    h("div", { class: "set-controls" }, ...controls),
    note ? h("div", { class: "set-note" }, note) : null,
  );
}

function switchButton(on: boolean, label: string, onChange: (v: boolean) => void): HTMLElement {
  const b = h("button", { class: `switch${on ? " on" : ""}`, title: label, onclick: () => onChange(!on) }, h("span", { class: "knob" }));
  b.setAttribute("role", "switch");
  b.setAttribute("aria-checked", String(on));
  b.setAttribute("aria-label", label);
  return b;
}

function renderSettings() {
  const st = settings;
  if (!st) return;

  // --- hotkeys: price check, and the optional DPS-only one ---
  const keyRow = (target: HotkeyTarget) => {
    const current = target === "dps" ? dpsHotkey : hotkey;
    const recording = st.capturing && st.target === target;
    const keyBox = h(
      "kbd",
      { class: `hotkey${recording ? " capturing" : ""}${current || recording ? "" : " off"}` },
      recording ? (st.preview ? `${st.preview}+…` : t("pressKey")) : current ?? t("hotkeyOff"),
    );
    const change = h(
      "button",
      {
        class: `btn${recording ? "" : " primary"}`,
        disabled: st.capturing && !recording,
        onclick: () => {
          st.target = target;
          setCapturing(!recording);
          st.message = undefined;
          renderSettings();
        },
      },
      recording ? t("cancel") : current ? t("change") : t("setKey"),
    );
    const extra =
      recording ? null
      : target === "price" && hotkey !== DEFAULT_HOTKEY
        ? h("button", { class: "link-btn", onclick: () => void applyHotkey(DEFAULT_HOTKEY, "price") }, t("defaultKey", { key: DEFAULT_HOTKEY }))
      : target === "dps" && dpsHotkey
        ? h("button", { class: "link-btn", onclick: () => void applyHotkey("", "dps") }, t("turnOff"))
        : null;
    const mine = st.target === target;
    const note = h(
      "span",
      {},
      mine && st.message
        ? h("span", { class: `set-msg${st.message.error ? " error" : ""}` }, st.message.text)
        : recording ? t("captureHint")
        : target === "dps" ? t("dpsIdleHint")
        : t("idleHint"),
      extra ? " " : null,
      extra,
    );
    return settingRow(target === "dps" ? t("dpsKeyLabel") : t("keyLabel"), [keyBox, change], note);
  };

  // --- language ---
  const seg = h("div", { class: "segmented" });
  for (const [l, label] of [
    ["th", "ไทย"],
    ["en", "English"],
  ] as [Lang, string][]) {
    seg.append(h("button", { class: getLang() === l ? "active" : "", onclick: () => void changeLanguage(l) }, label));
  }

  // --- version / update ---
  const update = st.update;
  const updateBtn = update?.available
    ? h("button", { class: "btn primary", disabled: update.busy, onclick: () => void installUpdate() }, update.busy ? t("updating") : t("updateTo", { v: update.available }))
    : h("button", { class: "btn", disabled: update?.busy, onclick: () => void checkUpdate() }, update?.busy ? t("checking") : t("checkUpdates"));
  const updateNote = update?.message ? h("span", { class: `set-msg${update.error ? " error" : ""}` }, update.message) : null;

  // --- price log ---
  const logNote = h("span", { title: "%APPDATA%\\com.poelite.overlay\\price-checks.jsonl" }, t("priceLogHint"));

  const back = session || dpsItem
    ? h(
        "button",
        {
          class: "link-btn back",
          onclick: () => {
            if (st.capturing) setCapturing(false);
            settings = null;
            if (dpsItem) renderDps(dpsItem);
            else render();
          },
        },
        t("backToPrices"),
      )
    : null;

  const body = h(
    "div",
    { class: "body" },
    h(
      "section",
      { class: "settings" },
      h("div", { class: "set-head" }, h("h2", {}, t("settings")), back),
      settingCard(t("hotkeyName"), keyRow("price"), keyRow("dps")),
      settingCard(
        t("generalName"),
        settingRow(t("languageName"), [seg]),
        settingRow(t("versionName"), [h("span", { class: "set-value" }, appVersion || "?"), updateBtn], updateNote),
      ),
      settingCard(t("troubleshootName"), settingRow(t("priceLogName"), [switchButton(priceLog, t("priceLogName"), (v) => void setPriceLog(v))], logNote, true)),
    ),
  );
  panel.replaceChildren(titleBar(null), body);
  panel.hidden = false;
  fitWindow();
}

// Recording a new hotkey: runs before every other key handler.
document.addEventListener(
  "keydown",
  (e) => {
    if (!settings?.capturing) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.code === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      setCapturing(false);
      renderSettings();
      return;
    }
    const combo = comboFromEvent(e);
    if (!combo) {
      settings.preview = heldModifiers(e);
      renderSettings();
      return;
    }
    void applyHotkey(combo);
  },
  true,
);
document.addEventListener(
  "keyup",
  (e) => {
    if (!settings?.capturing) return;
    e.preventDefault();
    settings.preview = heldModifiers(e);
    renderSettings();
  },
  true,
);

// ---------- item frame ----------
function headerFor(item: ParsedItem): HTMLElement {
  // Foulborn uniques are named "Foulborn X" in game; the search uses plain "X".
  const shownName = item.foulborn && item.rarity === "Unique" && item.name ? `Foulborn ${item.name}` : item.name;
  const title = shownName ?? item.typeLine;
  const double = shownName !== undefined && shownName !== item.typeLine;
  const kind =
    item.rarity === "Divination Card" ? "card"
    : item.rarity === "Other" ? "currency"
    : rarityKey(item.rarity);
  // Influence symbols sit on both ends of the header, like in game:
  // one influence on both sides, two influences left/right.
  const [first, second] = item.influences;
  // Our own badges (a coloured letter), not GGG's symbol art, so the app can be shared.
  const icon = (inf: string | undefined, side: "left" | "right") =>
    inf ? h("span", { class: `influence ${side} inf-${inf}`, title: `${inf[0].toUpperCase()}${inf.slice(1)} Item` }, inf[0].toUpperCase()) : null;
  return h(
    "header",
    { class: `frame-header ${kind}${double ? " double" : ""}${first ? " has-influence" : ""}${item.foulborn && item.rarity === "Unique" ? " foulborn" : ""}` },
    icon(first, "left"),
    h("div", { class: "name" }, title),
    double && h("div", { class: "name" }, item.typeLine),
    icon(second ?? first, "right"),
  );
}

function separator(item: ParsedItem): HTMLElement {
  return h("div", { class: `frame-sep ${rarityKey(item.rarity)}` });
}

function renderMessage(message: string, isError: boolean, item?: ParsedItem) {
  panel.replaceChildren(
    titleBar(null),
    h(
      "div",
      { class: "body" },
      item ? h("section", { class: "frame" }, headerFor(item)) : null,
      h("div", { class: `status${isError ? " error" : ""}` }, message),
    ),
  );
  fitWindow();
}

function render() {
  const s = session;
  if (!s) return;
  // The item frame scrolls on its own if it is very tall; the mode bar and the
  // estimated value stay visible, and the results list below gets the rest.
  const top = h("div", { class: "top" });
  top.append(h("div", { class: "frame-scroll" }, s.mode === "exchange" ? exchangeFrame(s) : evaluateFrame(s)));
  if (s.mode === "items") top.append(modeBar(s));
  top.append(h("section", { class: "estimate", id: "estimate" }));
  const body = h(
    "div",
    { class: "body" },
    top,
    resultsHead(s),
    filtersRow(s),
    // Only this part scrolls.
    h("div", { class: "results", id: "results" }),
  );
  panel.replaceChildren(titleBar(s), body);
  renderSearchButton();
  renderEstimate();
  renderResults();
  fitWindow();
}

/** One line of the frame, with its min/max inputs in the column outside the frame. */
function line(content: Node, opts: { gutter?: Child; target?: { enabled: boolean; min: number | undefined; max?: number | undefined }; cls?: string; inputs?: "minmax" | "none" } = {}): HTMLElement {
  const row = h("div", { class: `fline ${opts.cls ?? ""}` });
  const cell = h("div", { class: "fcell" }, h("span", { class: "gutter" }, opts.gutter), h("div", { class: "fcontent" }, content), h("span", { class: "gutter" }));
  const values = h("div", { class: "fvalues" });
  const t = opts.target;
  if (t) {
    const q = content instanceof HTMLElement ? content : null;
    const sync = () => q?.classList.toggle("active", t.enabled);
    sync();
    q?.classList.add("q");
    q?.addEventListener("click", () => {
      t.enabled = !t.enabled;
      sync();
      markDirty();
    });
    if (opts.inputs !== "none") {
      values.append(
        numberInput(t.min, "min", (v) => {
          t.min = v;
          if (!t.enabled) {
            t.enabled = true;
            sync();
          }
        }),
        numberInput(t.max, "max", (v) => {
          t.max = v;
          if (!t.enabled) {
            t.enabled = true;
            sync();
          }
        }),
      );
    }
  }
  row.append(cell, values);
  return row;
}

function numberInput(value: number | undefined, placeholder: string, onValue: (v: number | undefined) => void): HTMLInputElement {
  const input = h("input", {
    type: "number",
    class: "num",
    placeholder,
    value: value === undefined ? "" : String(value),
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        input.blur();
        void runSearch();
      }
    },
  });
  input.addEventListener("change", () => {
    const v = parseFloat(input.value);
    onValue(Number.isFinite(v) ? v : undefined);
    markDirty();
  });
  return input;
}

function propText(name: string, value: string, augmented = false): HTMLElement {
  return h("span", {}, h("span", { class: "pname" }, `${name}: `), h("span", { class: augmented ? "pval aug" : "pval" }, value));
}

const PROP_VALUE: Partial<Record<string, (v: number) => string>> = {
  quality: (v) => `+${v}%`,
  block: (v) => `${v}%`,
  storedExp: (v) => v.toLocaleString("en-US"),
};

/** Tooltip property name of a prop, for "(augmented)" lookup. */
const PROP_SOURCE: Partial<Record<string, string>> = {
  quality: "Quality",
  armour: "Armour",
  evasion: "Evasion Rating",
  es: "Energy Shield",
  ward: "Ward",
  block: "Chance to Block",
};

function propLine(item: ParsedItem, p: PropFilter): HTMLElement {
  const value = PROP_VALUE[p.key]?.(p.value) ?? String(p.value);
  const aug = PROP_SOURCE[p.key] !== undefined && item.augmented.includes(PROP_SOURCE[p.key]!);
  return line(propText(p.label, value, aug), { target: p, cls: "prop" });
}

function gutterFor(s: Session, m: MatchedMod): Child {
  if (s.item.rarity === "Unique" || m.modType === "pseudo") {
    const f = rollFraction(m);
    return f === undefined ? null : h("span", { class: "g-roll" }, `${Math.round(f * 100)}%`);
  }
  if (m.modType === "implicit") return h("span", { class: "g-imp" }, "I");
  if (m.modType === "enchant") return h("span", { class: "g-imp" }, "E");
  const letter = m.generation === "prefix" ? "P" : m.generation === "suffix" ? "S" : m.modType === "fractured" ? "F" : "";
  if (!letter) return null;
  const good = m.tier !== undefined && m.tier <= 2;
  return h("span", { class: `g-${letter === "S" ? "suffix" : "prefix"}${good ? " good" : ""}`, title: m.tier !== undefined ? `Tier ${m.tier}` : m.modType }, `${letter}${m.tier ?? ""}`);
}

function modLine(s: Session, m: MatchedMod): HTMLElement {
  const text = h("span", { class: `mod mod-${m.modType}${m.mutated ? " mutated" : ""}` }, m.line);
  return line(text, { gutter: gutterFor(s, m), target: m });
}

/**
 * A three-state flag line (any / yes / no). `kind` gives the "yes" state the game's colour:
 * Corrupted in red, Foulborn in its magenta.
 */
function triLine(
  value: Tri,
  labels: Record<Tri, string>,
  kind: "corrupted" | "foulborn" | "enchanted",
  onChange: (v: Tri) => void,
  cycle: Tri[] = ["any", "yes", "no"],
): HTMLElement {
  const next = (v: Tri) => cycle[(cycle.indexOf(v) + 1) % cycle.length];
  let current = value;
  const text = h("span", { class: "flag q", title: t("clickToToggle") });
  const paint = () => {
    text.textContent = labels[current];
    text.classList.toggle("active", current !== "any");
    text.classList.toggle(kind, current === "yes");
  };
  paint();
  text.addEventListener("click", () => {
    current = next(current);
    paint();
    onChange(current);
    markDirty();
  });
  return line(text);
}

function evaluateFrame(s: Session): HTMLElement {
  const state = s.state!;
  const item = s.item;
  const frame = h("section", { class: `frame evaluate ${rarityKey(item.rarity)}` });
  const lines = h("div", { class: "flines" });

  // Header, with the rarity filter beside it in the outside column (like PoE Overlay).
  const rarityCell = h("div", { class: "fvalues head-values" });
  if (state.rarity !== undefined) {
    const sel = h("select", {
      class: "rarity-select",
      title: t("raritySearched"),
      onchange: () => {
        state.rarity = sel.value || null;
        markDirty();
      },
    });
    for (const o of RARITY_OPTIONS) sel.append(h("option", { value: o.id ?? "", selected: o.id === state.rarity }, o.label));
    rarityCell.append(sel);
  }
  frame.append(h("div", { class: "fline head" }, headerFor(item), rarityCell));
  lines.append(line(propText("Item Rarity", item.rarity === "Divination Card" ? "Divination Card" : item.rarity), { cls: `rarity r-${rarityKey(item.rarity)}` }));
  // Picked from the "Select item" grid: let the user go back and pick another.
  if (s.candidates && s.candidates.length > 1) {
    lines.append(line(h("span", { class: "hidden-toggle", onclick: () => { s.picking = true; renderPicker(); } }, t("pickAnother"))));
  }

  // Category (rares/magic/normal): the frame header of PoE Overlay is clickable for this.
  if (state.category && (item.rarity === "Rare" || item.rarity === "Magic" || item.rarity === "Normal")) {
    const cat = h("span", { class: `flag q${state.useCategory ? " active" : ""}` });
    const label = () => (state.useCategory ? t("anyBaseIn", { cls: item.itemClass ?? t("thisClass") }) : t("onlyBase", { base: state.baseType }));
    cat.textContent = label();
    cat.addEventListener("click", () => {
      state.useCategory = !state.useCategory;
      cat.textContent = label();
      cat.classList.toggle("active", state.useCategory);
      markDirty();
    });
    lines.append(line(cat));
  }

  for (const p of state.props) lines.append(propLine(item, p));
  // Weapons: DPS now vs at 20% quality, worked out locally (no trade request).
  const dps = weaponDps(item);
  if (dps) {
    const toggle = h(
      "span",
      {
        class: "hidden-toggle",
        onclick: () => {
          s.showDps = !s.showDps;
          render();
        },
      },
      s.showDps ? t("hideDps") : t("showDps"),
    );
    lines.append(line(toggle));
    if (s.showDps) lines.append(line(dpsTable(dps)));
  }
  // Maps: leave out ones with an influence this map lacks ("No Shaper / Elder" on an Originator map).
  if (state.noOtherInfluence !== undefined) {
    const others = otherMapInfluences(state.mods).map((i) => i.name);
    if (others.length > 0) {
      const plain = others.length === 3;
      const on = plain ? "Not Influenced" : `No ${others.join(" / ")}`;
      const off = plain ? "Influenced: Any" : `${others.join(" / ")}: Any`;
      lines.append(
        triLine(state.noOtherInfluence ? "no" : "any", { any: off, yes: off, no: on }, "enchanted", (v) => (state.noOtherInfluence = v === "no"), ["any", "no"]),
      );
    }
  }
  // Inscribed Ultimatum: the hint (Cowardly / Deadly / Victorious), click to search any.
  if (state.ultimatumHint !== undefined) {
    const hint = item.ultimatumHint!;
    lines.append(
      triLine(state.ultimatumHint ? "yes" : "any", { any: "Trial Hint: Any", yes: hint, no: hint }, "enchanted", (v) => (state.ultimatumHint = v === "yes"), ["any", "yes"]),
    );
  }
  if (state.props.length > 0) lines.append(separatorLine(item));
  // Heist: clean blueprints/contracts are a different (pricier) market than enchanted ones.
  if (item.itemClass === "Blueprints" || item.itemClass === "Contracts") {
    lines.append(triLine(state.enchanted, { any: "Enchanted: Any", yes: "Enchanted", no: "Not Enchanted" }, "enchanted", (v) => (state.enchanted = v)));
    lines.append(separatorLine(item));
  }

  const own = state.mods.filter((m) => m.modType !== "pseudo");
  const pseudo = state.mods.filter((m) => m.modType === "pseudo");
  const implicits = own.filter((m) => m.modType === "implicit" || m.modType === "enchant");
  const explicits = own.filter((m) => !(m.modType === "implicit" || m.modType === "enchant"));
  for (const m of implicits) lines.append(modLine(s, m));
  if (implicits.length && (explicits.length || pseudo.length)) lines.append(separatorLine(item));
  for (const m of explicits) lines.append(modLine(s, m));
  for (const m of pseudo) lines.append(modLine(s, m));

  if (s.unmatched.length > 0) {
    const toggle = h(
      "span",
      {
        class: "hidden-toggle",
        onclick: () => {
          s.showHidden = !s.showHidden;
          render();
        },
      },
      s.showHidden ? t("hideUnmatched") : t("showUnmatched", { n: s.unmatched.length }),
    );
    lines.append(line(toggle));
    if (s.showHidden) for (const t of s.unmatched) lines.append(line(h("span", { class: "mod unsearchable" }, t)));
  }

  // Currency and cards can't be corrupted: a "Corrupted: Any" row there is noise.
  if (item.rarity !== "Currency" && item.rarity !== "Divination Card") {
    lines.append(separatorLine(item));
    if (!item.identified) {
      lines.append(triLine(state.unidentified, { any: "Unidentified: Any", yes: "Unidentified", no: "Identified" }, "corrupted", (v) => (state.unidentified = v)));
    }
    if (item.rarity === "Unique") {
      lines.append(triLine(state.foulborn, { any: "Foulborn: Any", yes: "Foulborn", no: "Not Foulborn" }, "foulborn", (v) => (state.foulborn = v)));
    }
    const corruptedLabel = item.twiceCorrupted ? "Twice Corrupted" : "Corrupted";
    lines.append(triLine(state.corrupted, { any: "Corrupted: Any", yes: corruptedLabel, no: "Not Corrupted" }, "corrupted", (v) => (state.corrupted = v)));
  }
  frame.append(lines);
  return frame;
}

function dpsTable(d: NonNullable<ReturnType<typeof weaponDps>>): HTMLElement {
  const n = (v: number) => v.toFixed(1);
  const q20 = d.q20;
  const head = h("tr", {}, h("th", {}, ""), h("th", {}, t("dpsNow", { q: d.quality })), q20 ? h("th", {}, `Q${MAX_QUALITY}`) : null);
  const row = (label: string, now: number, at20?: number, cls = "") =>
    h(
      "tr",
      { class: cls },
      h("td", {}, label),
      h("td", {}, n(now)),
      q20 ? h("td", { class: at20 !== undefined && at20 > now ? "up" : "" }, n(at20 ?? now)) : null,
    );
  const rows = [head];
  if (d.phys) rows.push(row("Physical", d.phys, q20?.phys));
  if (d.ele) rows.push(row("Elemental", d.ele));
  if (d.chaos) rows.push(row("Chaos", d.chaos));
  rows.push(row("Total", d.total, q20?.total, "total"));
  const meta = [`${d.aps.toFixed(2)} APS`, d.critChance !== undefined ? `Crit ${d.critChance.toFixed(2)}%` : null].filter(Boolean).join(" · ");
  return h(
    "div",
    { class: "dps-calc" },
    h("table", {}, ...rows),
    h("div", { class: "dps-meta" }, meta, q20 || d.quality >= MAX_QUALITY || !d.phys ? null : h("span", { class: "muted" }, ` · ${t("dpsNoQuality")}`)),
  );
}

function separatorLine(item: ParsedItem): HTMLElement {
  const row = h("div", { class: "fline" });
  row.append(h("div", { class: "fcell sepcell" }, separator(item)), h("div", { class: "fvalues" }));
  return row;
}

function modeBar(s: Session): HTMLElement {
  const state = s.state!;
  const option = (mode: "exact" | "broad", label: string) =>
    h(
      "label",
      { class: "radio" },
      h("input", {
        type: "radio",
        name: "match-mode",
        checked: state.mode === mode,
        onchange: () => {
          applyMode(state, mode);
          s.dirty = true;
          render();
        },
      }),
      label,
    );
  return h(
    "div",
    { class: "modebar" },
    option("exact", t("exact")),
    option("broad", t("broad")),
    h("button", { class: "search", id: "search-btn", onclick: () => void runSearch() }, t("search")),
  );
}

let searchWaitTimer: number | undefined;

/**
 * Search button state. While GGG's rate limit is in force it counts down ("Wait 23s") and
 * can't be pressed, so mashing it doesn't stretch the lockout; it re-enables at zero.
 */
function renderSearchButton() {
  window.clearTimeout(searchWaitTimer);
  searchWaitTimer = undefined;
  const btn = document.getElementById("search-btn") as HTMLButtonElement | null;
  if (!btn || !session) return;
  const wait = session.searching ? 0 : searchWaitMs(session.mode);
  const waiting = wait >= 1000;
  btn.disabled = session.searching || waiting;
  btn.classList.toggle("dirty", session.dirty && !waiting);
  btn.classList.toggle("waiting", waiting);
  btn.textContent = session.searching
    ? t("searching")
    : waiting
      ? t("searchWait", { s: Math.ceil(wait / 1000) })
      : session.dirty
        ? t("searchAgain")
        : t("search");
  // Tick on the next whole second of the countdown.
  if (waiting) searchWaitTimer = window.setTimeout(renderSearchButton, wait % 1000 || 1000);
}

// ---------- exchange frame ----------
function exchangeFrame(s: Session): HTMLElement {
  const frame = h("section", { class: `frame ${rarityKey(s.item.rarity)}` }, headerFor(s.item));
  const lines = h("div", { class: "flines" });
  lines.append(line(propText("Stock", String(s.item.stackSize ?? 1))));
  frame.append(lines);
  return frame;
}

// ---------- estimate ----------

function currencyIcon(s: Session, id: string): Node {
  const src = s.icons.get(id);
  return src ? h("img", { class: "cur", src, alt: id, title: id }) : h("span", { class: "cur-text" }, id);
}

/** Value in the nicest unit, as [number text, currency id]. */
function niceParts(s: Session, base: number): [string, string] {
  const text = s.rates ? formatValue(s.game, base, s.rates) : String(base);
  const [n, unit] = text.split(" ");
  const id = unit === "div" ? "divine" : unit === "ex" ? "exalted" : "chaos";
  return [n, id];
}

function sparkline(points: number[], up: boolean): SVGSVGElement {
  const W = 90;
  const H = 22;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", `spark ${up ? "up" : "down"}`);
  const poly = document.createElementNS(SVGNS, "polyline");
  poly.setAttribute(
    "points",
    points.map((v, i) => `${((i / (points.length - 1)) * W).toFixed(1)},${(H - 2 - ((v - min) / (max - min || 1)) * (H - 4)).toFixed(1)}`).join(" "),
  );
  svg.append(poly);
  return svg;
}

function renderEstimate() {
  const s = session;
  const el = document.getElementById("estimate");
  if (!s || !el) return;
  const parts: Node[] = [];

  if (s.mode === "exchange" && s.ninja && (s.ninja.pair || s.rates)) {
    // "1 ⇄ 121 [chaos]" from the direct pair (what selling for chaos really gives),
    // or "50 ⇄ 1" for cheap things, with that pair's 7-day trend.
    const pair = s.ninja.pair;
    let amount: number;
    let cur: string;
    if (pair) {
      amount = pair.rate;
      cur = pair.currency;
    } else {
      const [n, c] = niceParts(s, s.ninja.value);
      amount = Number(n);
      cur = c;
    }
    const cheap = amount < 1;
    const itemIcon = s.ninja.icon ?? (s.wantId ? s.data.staticImages.get(s.wantId) : undefined);
    const rate = h(
      "div",
      { class: "rate" },
      cheap ? `${trimNum(1 / amount)} ` : "1 ",
      itemIcon ? h("img", { class: "cur", src: itemIcon, alt: "" }) : null,
      h("span", { class: "swap" }, " ⇄ "),
      cheap ? "1 " : `${trimNum(amount)} `,
      currencyIcon(s, cur),
    );
    const spark = pair?.spark ?? s.ninja.spark;
    const change = pair ? pair.change : s.ninja.change;
    const trend =
      spark && change !== undefined
        ? h(
            "div",
            { class: "trend" },
            sparkline(spark, change >= 0),
            h("div", {}, h("div", { class: change >= 0 ? "up" : "down" }, `${change >= 0 ? "+" : ""}${change.toFixed(1)}%`), h("div", { class: "muted" }, t("last7days"))),
          )
        : null;
    parts.push(h("div", { class: "exchange-rate" }, rate, trend));
  } else if (s.mode === "items") {
    const est = s.rates && s.result ? estimate(s.result.rows, s.rates, s.result.total) : undefined;
    if (est) parts.push(estimateBlock(s, est));
    else if (s.searching) parts.push(h("div", { class: "muted" }, t("estimating")));
    if (s.ninja && s.rates) {
      const [n, cur] = niceParts(s, s.ninja.value);
      parts.push(h("div", { class: "src" }, h("span", { class: "muted" }, "poe.ninja ≈ "), `${n} `, currencyIcon(s, cur)));
    }
  }
  el.replaceChildren(...parts);
  el.hidden = parts.length === 0;
  fitWindow();
}

function estimateBlock(s: Session, est: Estimate): HTMLElement {
  const [n, cur] = niceParts(s, est.value);
  const short = (base: number) => {
    const [v, c] = niceParts(s, base);
    return `${v}${c === "divine" ? "div" : c === "exalted" ? "ex" : "c"}`;
  };
  const lo = short(est.low);
  const hi = short(est.high);
  const unit = (t: string) => t.match(/[a-z]+$/)?.[0];
  const range = unit(lo) === unit(hi) ? `${lo.replace(/[a-z]+$/, "")}–${hi}` : `${lo} – ${hi}`;
  return h(
    "div",
    {},
    h("div", { class: "est-label" }, t("estimate")),
    h("div", { class: "est-value" }, `≈ ${n} `, currencyIcon(s, cur)),
    h(
      "div",
      { class: "est-meta" },
      h("span", {}, t("range"), h("b", {}, range)),
      h("span", {}, t("confidence"), h("b", { class: `rel rel-${est.reliability.replace(" ", "-")}` }, t(`rel.${est.reliability}`))),
    ),
  );
}

// ---------- results ----------
function resultsHead(s: Session): HTMLElement {
  return h(
    "div",
    { class: "results-head" },
    h("span", { id: "count", class: "count" }),
    h(
      "span",
      { class: "from" },
      t("resultsFrom"),
      h(
        "a",
        {
          href: "#",
          onclick: (e: MouseEvent) => {
            e.preventDefault();
            if (s.result) void invoke("open_url", { url: s.result.siteUrl });
          },
        },
        "pathofexile.com/trade",
      ),
    ),
    h("button", { class: "icon-btn", title: t("refresh"), onclick: () => void runSearch() }, "↻"),
  );
}

function filtersRow(s: Session): HTMLElement {
  const row = h("div", { class: "filters" });
  if (s.mode === "exchange") {
    const have = h("select", {
      onchange: () => {
        s.have = have.value || null;
        void runSearch();
      },
    });
    have.append(h("option", { value: "", selected: s.have === null }, t("payEither")));
    for (const c of exchangePayOptions(s.game, s.wantId!)) have.append(h("option", { value: c, selected: s.have === c }, t("payWith", { c })));
    row.append(have);
    return row;
  }
  const state = s.state!;
  const price = h("select", {
    title: t("listingCurrency"),
    onchange: () => {
      state.priceOption = price.value || null;
      void runSearch();
    },
  });
  for (const o of PRICE_OPTIONS[s.game]) price.append(h("option", { value: o.id ?? "", selected: state.priceOption === o.id }, t(o.label)));
  const status = h("select", {
    title: t("sellerStatus"),
    onchange: () => {
      s.status = status.value as Status;
      saveSetting("status", s.status);
      void runSearch();
    },
  });
  for (const o of STATUS_OPTIONS) status.append(h("option", { value: o.id, selected: o.id === s.status }, t(o.label)));
  const indexed = h("select", {
    title: t("listedWithin"),
    onchange: () => {
      state.indexed = indexed.value || null;
      void runSearch();
    },
  });
  for (const o of INDEXED_OPTIONS) indexed.append(h("option", { value: o.id ?? "", selected: state.indexed === o.id }, t(o.label)));
  row.append(price, status, indexed);
  return row;
}

function renderResults() {
  renderResultsInner();
  fitWindow();
}

// ---------- listing preview (hover the eye in a results row) ----------
const previewBox = h("div", { class: "item-preview", hidden: true });
document.body.append(previewBox);

function hidePreview() {
  previewBox.hidden = true;
}

function previewElement(item: ListingItem): HTMLElement[] {
  const p = previewOf(item);
  const sep = () => h("div", { class: `frame-sep ${p.rarity}` });
  const out: HTMLElement[] = [
    h(
      "header",
      { class: `frame-header ${p.rarity}${p.title.length > 1 ? " double" : ""}` },
      ...p.title.map((n) => h("div", { class: "name" }, n)),
    ),
  ];
  const head: HTMLElement[] = p.props.map((x) => h("div", { class: "pv-prop" }, x));
  if (p.requirements) head.push(h("div", { class: "pv-prop" }, p.requirements));
  if (p.sockets) head.push(h("div", { class: "pv-prop" }, `Sockets: ${p.sockets}`));
  if (p.itemLevel) head.push(h("div", { class: "pv-prop" }, `Item Level: ${p.itemLevel}`));
  const body: HTMLElement[] = [];
  if (head.length) body.push(...head);
  for (const block of p.blocks) {
    if (body.length) body.push(sep());
    for (const m of block) {
      body.push(
        h(
          "div",
          { class: `mod mod-${m.kind}` },
          m.roll !== undefined ? h("span", { class: "pv-roll" }, `${Math.round(m.roll * 100)}%`) : null,
          m.tier ? h("span", { class: "pv-tier" }, m.tier) : null,
          m.text,
        ),
      );
    }
  }
  if (p.unidentified || p.corrupted) {
    if (body.length) body.push(sep());
    if (p.unidentified) body.push(h("div", { class: "pv-flag unid" }, "Unidentified"));
    if (p.corrupted) body.push(h("div", { class: "pv-flag corrupted" }, "Corrupted"));
  }
  if (p.note) body.push(sep(), h("div", { class: "pv-note" }, p.note));
  out.push(h("div", { class: "pv-body" }, ...body));
  return out;
}

/**
 * Shows the listing's item in the top-left of the box, just under the title bar: always the
 * same place, over the item frame, so the rows you're moving along stay uncovered. If it is
 * so tall that it would reach the hovered row, it moves below the row instead.
 */
function showPreview(row: HTMLElement, item: ListingItem) {
  previewBox.replaceChildren(...previewElement(item));
  previewBox.hidden = false;
  const vals = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--vals")) || 118;
  const box = panel.getBoundingClientRect();
  const bar = panel.querySelector<HTMLElement>(".titlebar")?.getBoundingClientRect().bottom ?? box.top;
  const r = row.getBoundingClientRect();
  previewBox.style.left = `${box.left + 6}px`;
  previewBox.style.width = `${box.width - vals - 12}px`;
  const height = previewBox.getBoundingClientRect().height;
  let top = bar + 4;
  if (top + height > r.top - 2) top = Math.min(r.bottom + 4, window.innerHeight - height - 4);
  previewBox.style.top = `${Math.max(4, top)}px`;
}

function renderResultsInner() {
  const s = session;
  const el = document.getElementById("results");
  const count = document.getElementById("count");
  hidePreview();
  if (!s || !el) return;
  if (count) count.textContent = s.result ? `${s.result.rows.length}/${s.result.total.toLocaleString()}` : "";

  if (s.searching) {
    el.replaceChildren(h("div", { class: "status" }, t("searching")));
    return;
  }
  if (s.error) {
    el.replaceChildren(h("div", { class: "status error" }, s.error));
    return;
  }
  if (!s.result) {
    el.replaceChildren();
    return;
  }
  if (s.result.rows.length === 0) {
    el.replaceChildren(
      h(
        "div",
        { class: "status" },
        s.mode === "exchange"
          ? t("noBulk")
          : t("noResults"),
      ),
    );
    return;
  }

  const exchange = s.mode === "exchange";
  const table = h("table", { class: "listings" });
  table.append(
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        exchange ? null : h("th", { class: "eye" }),
        h("th", { class: "price" }, t("colPrice")),
        exchange ? h("th", {}, "Stock") : h("th", {}, "iLvl"),
        exchange ? null : h("th", {}, "Q%"),
        h("th", { class: "acc" }, "Account"),
        h("th", {}, t("colListed")),
      ),
    ),
  );
  const tbody = h("tbody");
  const rows = s.rates ? sortRowsByBase(s.result.rows, s.rates) : s.result.rows;
  for (const r of rows) tbody.append(listingRow(s, r, exchange));
  table.append(tbody);
  el.replaceChildren(table);
}

function listingRow(s: Session, r: PriceRow, exchange: boolean): HTMLElement {
  const base = s.rates ? toBase(r, s.rates) : undefined;
  const title = base !== undefined && s.rates ? `≈ ${formatValue(s.game, base, s.rates)}` : "";
  let eye: HTMLElement | null = null;
  if (!exchange) {
    eye = h("td", { class: "eye" });
    const item = r.item;
    if (item) {
      eye.append(eyeIcon());
      eye.addEventListener("mouseenter", () => showPreview(eye!.parentElement!, item));
      eye.addEventListener("mouseleave", hidePreview);
    }
  }
  return h(
    "tr",
    {},
    eye,
    h("td", { class: "price", title }, h("span", { class: "amt" }, `${trimNum(r.amount)} ×`), currencyIcon(s, r.currency)),
    exchange ? h("td", { class: "num stock" }, (r.stock ?? 0).toLocaleString()) : h("td", { class: "num" }, r.ilvl ? String(r.ilvl) : "–"),
    exchange ? null : h("td", { class: "num" }, r.quality !== undefined ? `${r.quality}%` : "0%"),
    h("td", { class: "acc", title: r.account ?? "" }, r.account ?? "–"),
    h("td", { class: "when" }, timeAgo(r.indexed)),
  );
}

function eyeIcon(): SVGElement {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "eye-icon");
  svg.innerHTML =
    '<path d="M12 5C6.5 5 2.7 9.2 1.5 12c1.2 2.8 5 7 10.5 7s9.3-4.2 10.5-7C21.3 9.2 17.5 5 12 5z" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
    '<circle cx="12" cy="12" r="3.2" fill="currentColor"/>';
  return svg;
}

function trimNum(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return n >= 10 ? n.toFixed(1) : n.toFixed(2).replace(/\.?0+$/, "");
}

// ---------- wiring ----------
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") close();
});

// The min/max strip outside the box is see-through, but Windows still counts it as our
// window: a click on its empty parts closes the overlay, like clicking the game would.
document.addEventListener("mousedown", (e) => {
  const t = e.target as HTMLElement;
  if (e.button !== 0 || t.closest("input,select,button,option")) return;
  if (e.offsetX >= t.clientWidth) return; // on a scrollbar
  const vals = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--vals")) || 118;
  const boxRight = panel.getBoundingClientRect().right - vals;
  const below = e.clientY > panel.getBoundingClientRect().bottom;
  if (e.clientX > boxRight || below) close();
});

void listen("open-settings", () => openSettings());
void listen<Lang>("language-changed", (e) => {
  if (e.payload !== getLang()) {
    setLang(e.payload);
    rerender();
  }
});
void tauriCall<AppSettings>("app_settings_get")
  .then((s) => {
    if (!s) return;
    hotkey = s.hotkey || hotkey;
    dpsHotkey = s.dps_hotkey || null;
    appVersion = s.version;
    priceLog = s.price_log === true;
    setLang(s.language ?? detectLang());
  })
  .catch(() => undefined);

void listen<{ text: string; game: Game; dps?: boolean }>("price-check", (e) => {
  if (e.payload.dps) onDpsCheck(e.payload.text, e.payload.game);
  else void onPriceCheck(e.payload.text, e.payload.game);
});
