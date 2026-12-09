// Talks to the Rust stash commands. The session cookie never passes through here:
// Rust reads it from Windows Credential Manager and builds the URL itself.

import { invoke } from "@tauri-apps/api/core";
import { tx } from "../i18n";
import type { Game } from "../parser";
import { RateLimiter } from "../ratelimit";
import type { ApiItem, StashTabInfo } from "./pricing";
import type { Snapshot } from "./pricing";

interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

// Measured from the live endpoint (X-Rate-Limit-Ip: 30:60:120,90:1800:600,180:7200:3600).
// Going over locks the IP out for up to an hour, so be strict; the server's own
// counters (X-Rate-Limit-Ip-State) are merged in after every response.
const limiter = new RateLimiter(
  {
    stash: [
      { hits: 30, periodSec: 60 },
      { hits: 90, periodSec: 1800 },
      { hits: 180, periodSec: 7200 },
    ],
  },
  () => Date.now(),
  90_000,
);

export class StashError extends Error {}

export const stashRemaining = () => limiter.remaining("stash");

export async function fetchStash(
  account: string,
  game: Game,
  league: string,
  tabs: boolean,
  tabIndex: number,
): Promise<{ tabs?: StashTabInfo[]; items: ApiItem[] }> {
  await limiter.acquire("stash");
  const resp = await invoke<HttpResponse>("stash_fetch", {
    account,
    realm: game === "poe1" ? "pc" : "poe2",
    league,
    tabs,
    tabIndex,
  });
  limiter.update("stash", resp.headers, resp.status);
  if (resp.status === 403 || resp.status === 401) {
    throw new StashError(tx({ th: "เข้าถึง stash ไม่ได้: POESESSID หมดอายุ/ไม่ถูกต้อง หรือ account name ผิด (ต้องมี #1234 ต่อท้าย)", en: "Can't read the stash: POESESSID expired or wrong, or the account name is wrong (it needs the #1234 ending)." }));
  }
  if (resp.status === 429) throw new StashError(tx({ th: "โดน rate limit ของ GGG รอสักพักแล้วลองใหม่", en: "Rate limited by GGG. Wait a while and try again." }));
  if (resp.status === 404) throw new StashError(tx({ th: "ไม่พบ account หรือ league นี้", en: "Account or league not found." }));
  let json: { tabs?: StashTabInfo[]; items?: ApiItem[]; error?: { message?: string } };
  try {
    json = JSON.parse(resp.body);
  } catch {
    throw new StashError(tx({ th: "GGG ตอบกลับมาไม่ใช่ JSON (HTTP {s})", en: "GGG did not answer with JSON (HTTP {s})" }, { s: resp.status }));
  }
  if (json.error) throw new StashError(json.error.message ?? tx({ th: "GGG ตอบ error", en: "GGG returned an error" }));
  if (resp.status >= 400) throw new StashError(`HTTP ${resp.status}`);
  return { ...(json.tabs ? { tabs: json.tabs } : {}), items: json.items ?? [] };
}

export const sessionStatus = () => invoke<boolean>("stash_session_status");
export const sessionSet = (value: string) => invoke<void>("stash_session_set", { value });
export const sessionClear = () => invoke<void>("stash_session_clear");

export interface History {
  version: 1;
  snapshots: Snapshot[];
}

const MAX_SNAPSHOTS = 3000;

export async function loadHistory(): Promise<History> {
  const raw = await invoke<string>("stash_history_load");
  if (!raw) return { version: 1, snapshots: [] };
  try {
    const parsed = JSON.parse(raw) as History;
    return Array.isArray(parsed.snapshots) ? parsed : { version: 1, snapshots: [] };
  } catch {
    return { version: 1, snapshots: [] };
  }
}

export async function saveHistory(history: History): Promise<void> {
  const trimmed = { ...history, snapshots: history.snapshots.slice(-MAX_SNAPSHOTS) };
  await invoke("stash_history_save", { json: JSON.stringify(trimmed) });
}
