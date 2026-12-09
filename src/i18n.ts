// UI text in Thai and English. Game terms (mod lines, "Corrupted", rarities, currency
// names) stay in English in both, the way they appear in the game client.

export type Lang = "th" | "en";

const DICT = {
  // ---- overlay: flow and errors ----
  readFail: { th: "อ่านข้อมูลไอเทมไม่ได้ ลองชี้เมาส์ที่ไอเทมแล้วกด {key} อีกครั้ง", en: "Couldn't read the item. Hover over it and press {key} again." },
  loadingData: { th: "กำลังโหลดข้อมูล stat/ลีก…", en: "Loading stats and leagues…" },
  rateLimited: { th: "GGG จำกัดจำนวนครั้งที่ค้นหาได้ ลองใหม่ใน {s} วินาที", en: "GGG search limit reached. Try again in {s}s." },
  rateLimitedShort: { th: "โดน rate limit จาก GGG รอสักครู่แล้วลองใหม่", en: "Rate limited by GGG. Wait a moment and try again." },
  error: { th: "เกิดข้อผิดพลาด: {msg}", en: "Error: {msg}" },

  // ---- title bar ----
  appTitle: { th: "⚖ PoE Lite — ประเมินราคา", en: "⚖ PoE Lite — Price check" },
  dragHint: {
    th: "ลากเพื่อย้าย (จะเปิดที่ตำแหน่งนี้ครั้งต่อไป) · ดับเบิลคลิกเพื่อกลับไปเปิดข้างเมาส์",
    en: "Drag to move (opens here next time) · Double-click to open next to the cursor again",
  },
  league: { th: "ลีก", en: "League" },
  settingsButton: { th: "ตั้งค่า", en: "Settings" },
  closeButton: { th: "ปิด (Esc)", en: "Close (Esc)" },

  // ---- settings ----
  settings: { th: "ตั้งค่า", en: "Settings" },
  hotkeyName: { th: "ปุ่มเช็คราคา", en: "Price check key" },
  languageName: { th: "ภาษา", en: "Language" },
  priceLogName: { th: "บันทึก log การเช็คราคา", en: "Price-check log" },
  priceLogHint: {
    th: "เปิดไว้เมื่ออยากส่งปัญหาราคาผิดให้ผู้พัฒนา: เก็บไฟล์ไว้ในเครื่องเท่านั้น (%APPDATA%\\com.poelite.overlay\\) ปิดแล้วไฟล์จะถูกลบ",
    en: "Turn on to report a wrong price: kept on this PC only (%APPDATA%\\com.poelite.overlay\\). Turning it off deletes the file.",
  },
  on: { th: "เปิด", en: "On" },
  off: { th: "ปิด", en: "Off" },
  pressKey: { th: "กดปุ่มที่ต้องการ…", en: "Press a key…" },
  change: { th: "เปลี่ยน", en: "Change" },
  cancel: { th: "ยกเลิก", en: "Cancel" },
  defaultKey: { th: "ค่าเริ่มต้น ({key})", en: "Default ({key})" },
  captureHint: { th: "กดปุ่มลัดใหม่ เช่น Ctrl+D, Alt+Q, Ctrl+Shift+F หรือ F2 · Esc = ยกเลิก", en: "Press the new key, e.g. Ctrl+D, Alt+Q, Ctrl+Shift+F or F2 · Esc = cancel" },
  idleHint: { th: "ชี้เมาส์ที่ไอเทมในเกมแล้วกดปุ่มนี้เพื่อเช็คราคา", en: "Hover over an item in game and press this key to price check it." },
  hotkeySaved: { th: "บันทึกแล้ว ใช้ {key} เช็คราคาได้เลย", en: "Saved. Press {key} to price check." },
  backToPrices: { th: "← กลับไปหน้าราคา", en: "← Back to prices" },
  versionLine: { th: "เวอร์ชัน {v}", en: "Version {v}" },
  checkUpdates: { th: "ตรวจสอบอัปเดต", en: "Check for updates" },

  // ---- hotkey problems ----
  hkNoSuper: { th: "ใช้ปุ่ม Windows ไม่ได้", en: "The Windows key can't be used." },
  hkNeedsModifier: {
    th: "ต้องกด Ctrl หรือ Alt ร่วมด้วย (ยกเว้นปุ่ม F1–F24) ไม่งั้นพิมพ์แชทในเกมแล้วจะไปกดปุ่มนี้",
    en: "Add Ctrl or Alt (F1–F24 can be used alone), or typing in the game chat would trigger it.",
  },
  hkCopyKey: { th: "Ctrl+C / Ctrl+Alt+C เป็นปุ่ม copy ไอเทมที่โปรแกรมส่งให้เกม", en: "Ctrl+C / Ctrl+Alt+C is the item copy key the app sends to the game." },
  hkAltF4: { th: "Alt+F4 ใช้ปิดโปรแกรม", en: "Alt+F4 closes programs." },

  // ---- item frame ----
  clickToToggle: { th: "คลิกเพื่อสลับ", en: "Click to toggle" },
  raritySearched: { th: "Rarity ที่ค้นหา", en: "Rarity to search for" },
  anyBaseIn: { th: "ทุก base ใน {cls}", en: "Any base in {cls}" },
  thisClass: { th: "หมวดนี้", en: "this class" },
  onlyBase: { th: "เฉพาะ {base}", en: "Only {base}" },
  hideUnmatched: { th: "⌃ ซ่อน mod ที่ค้นหาไม่ได้", en: "⌃ Hide unsearchable mods" },
  showUnmatched: { th: "⌄ แสดง {n} mod ที่ซ่อน", en: "⌄ Show {n} hidden mods" },
  exact: { th: "ตรงตัว (Exact)", en: "Exact" },
  broad: { th: "กว้าง (-10%)", en: "Broad (-10%)" },
  search: { th: "ค้นหา", en: "Search" },
  searching: { th: "กำลังค้นหา…", en: "Searching…" },
  searchAgain: { th: "ค้นหาใหม่", en: "Search again" },

  // ---- unidentified uniques ----
  selectItem: { th: "เลือกไอเทม", en: "Select item" },
  selectItemHint: { th: "ยังไม่ได้ identify — เลือกว่าเป็น unique ตัวไหน", en: "Unidentified — pick which unique it is" },
  pickAnother: { th: "⇄ เลือก unique ตัวอื่น", en: "⇄ Pick another unique" },
  noLongerDrops: { th: "ดรอปไม่ได้แล้ว", en: "No longer drops" },

  // ---- estimate ----
  estimate: { th: "ราคาประเมิน", en: "Estimated price" },
  estimating: { th: "กำลังประเมินราคา…", en: "Estimating…" },
  range: { th: "ช่วง: ", en: "Range: " },
  confidence: { th: "ความน่าเชื่อถือ: ", en: "Confidence: " },
  "rel.high": { th: "สูง", en: "high" },
  "rel.moderate": { th: "ปานกลาง", en: "moderate" },
  "rel.low": { th: "ต่ำ", en: "low" },
  "rel.very low": { th: "ต่ำมาก", en: "very low" },
  last7days: { th: "7 วันล่าสุด", en: "last 7 days" },

  // ---- results ----
  resultsFrom: { th: "ผลจาก ", en: "Results from " },
  refresh: { th: "ค้นหาอีกครั้ง", en: "Search again" },
  payEither: { th: "จ่ายด้วย: ทั้งสองแบบ", en: "Pay with: either" },
  payWith: { th: "จ่ายด้วย {c}", en: "Pay with {c}" },
  listingCurrency: { th: "สกุลเงินที่ตั้งราคา", en: "Listing currency" },
  sellerStatus: { th: "สถานะผู้ขาย", en: "Seller status" },
  listedWithin: { th: "ช่วงเวลาที่ลงขาย", en: "Listed within" },
  noBulk: { th: "ไม่มีรายการใน bulk exchange ตอนนี้ (ดูราคา poe.ninja ด้านบนแทน)", en: "Nothing on the bulk exchange right now (see the poe.ninja price above)." },
  noResults: {
    th: "ไม่พบรายการขาย ลองคลิกเอาบางบรรทัดออก หรือสลับเป็น \"กว้าง (-10%)\" แล้วกดค้นหาใหม่",
    en: "No listings found. Untick some lines or switch to \"Broad (-10%)\" and search again.",
  },
  colPrice: { th: "↑ ราคา", en: "↑ Price" },
  colListed: { th: "ลงเมื่อ", en: "Listed" },
  justNow: { th: "เมื่อกี้", en: "just now" },
  minutesAgo: { th: "{n} นาที", en: "{n}m" },
  hoursAgo: { th: "{n} ชม.", en: "{n}h" },
  daysAgo: { th: "{n} วัน", en: "{n}d" },

  // ---- filter options ----
  "status.securable": { th: "ซื้อทันที (Instant Buyout)", en: "Instant Buyout" },
  "status.available": { th: "ซื้อทันที + เทรดตัวต่อตัว", en: "Instant Buyout + in person" },
  "status.online": { th: "เทรดตัวต่อตัว (ออนไลน์)", en: "In person (online)" },
  "status.onlineleague": { th: "เทรดตัวต่อตัว (อยู่ในลีก)", en: "In person (in league)" },
  "status.any": { th: "ทั้งหมด", en: "Any" },
  "indexed.any": { th: "ทุกช่วงเวลา", en: "Any time" },
  "indexed.1day": { th: "ลงใน 1 วัน", en: "Up to a day ago" },
  "indexed.3days": { th: "ลงใน 3 วัน", en: "Up to 3 days ago" },
  "indexed.1week": { th: "ลงใน 1 สัปดาห์", en: "Up to a week ago" },
  "indexed.2weeks": { th: "ลงใน 2 สัปดาห์", en: "Up to 2 weeks ago" },
  "price.any": { th: "ทุกสกุลเงิน", en: "Any currency" },
  "price.chaos_divine": { th: "Chaos Orb Equivalent", en: "Chaos Orb Equivalent" },
  "price.exalted_divine": { th: "Exalted Orb Equivalent", en: "Exalted Orb Equivalent" },
  "price.chaos": { th: "Chaos Orb เท่านั้น", en: "Chaos Orb only" },
  "price.exalted": { th: "Exalted Orb เท่านั้น", en: "Exalted Orb only" },
  "price.divine": { th: "Divine Orb เท่านั้น", en: "Divine Orb only" },

  // ---- updates ----
  updateAvailable: { th: "มีเวอร์ชันใหม่ {v} — คลิกเพื่ออัปเดต", en: "Version {v} is available — click to update" },
  updating: { th: "กำลังดาวน์โหลดอัปเดต…", en: "Downloading the update…" },
  upToDate: { th: "เป็นเวอร์ชันล่าสุดแล้ว", en: "You have the latest version." },
  updateFailed: { th: "อัปเดตไม่สำเร็จ: {msg}", en: "Update failed: {msg}" },
} as const;

export type TKey = keyof typeof DICT;

let lang: Lang = detectLang();

/** Thai when Windows lists Thai among the user's languages, else English. */
export function detectLang(): Lang {
  const langs = typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : [];
  return langs.some((l) => l?.toLowerCase().startsWith("th")) ? "th" : "en";
}

export function getLang(): Lang {
  return lang;
}

export function setLang(l: Lang) {
  lang = l;
  if (typeof document !== "undefined") document.documentElement.lang = l;
}

/** Translated text; "{name}" placeholders are filled from vars. */
export function t(key: TKey, vars: Record<string, string | number> = {}): string {
  const text: string = DICT[key][lang];
  return text.replace(/\{(\w[\w ]*)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

/** For texts defined next to their feature (the stash page): pick the current language. */
export function tx(text: { th: string; en: string }, vars: Record<string, string | number> = {}): string {
  return text[lang].replace(/\{(\w[\w ]*)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}
