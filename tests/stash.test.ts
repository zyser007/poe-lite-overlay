import { describe, expect, it } from "vitest";
import type { Getter } from "../src/ninja";
import { RateLimiter } from "../src/ratelimit";
import { niceStep } from "../src/stash/chart";
import { buildPriceBook, linkCount, priceItem, summarize, type ApiItem, type StashTabInfo } from "../src/stash/pricing";

// Fake poe.ninja: answers by URL fragment, empty for everything else.
const ninja: Getter = (async (url: string) => {
  if (url.includes("exchange") && url.includes("type=Currency")) {
    return {
      lines: [
        { id: "divine", primaryValue: 200 },
        { id: "chaos", primaryValue: 1 },
      ],
      items: [
        { id: "divine", name: "Divine Orb", image: "/gen/image/divine.png" },
        { id: "chaos", name: "Chaos Orb" },
      ],
    };
  }
  if (url.includes("type=DivinationCard")) {
    return { lines: [{ id: "doc", primaryValue: 9000 }], items: [{ id: "doc", name: "The Doctor" }] };
  }
  if (url.includes("type=UniqueArmour")) {
    return {
      lines: [
        { name: "Tabula Rasa", baseType: "Simple Robe", links: 6, chaosValue: 4 },
        { name: "Kaom's Heart", baseType: "Glorious Plate", chaosValue: 300 },
      ],
    };
  }
  if (url.includes("type=SkillGem")) {
    return {
      lines: [
        { name: "Empower Support", gemLevel: 4, gemQuality: 0, chaosValue: 1000 },
        { name: "Empower Support", gemLevel: 4, gemQuality: 20, chaosValue: 1500 },
        { name: "Empower Support", gemLevel: 4, gemQuality: 20, corrupted: true, chaosValue: 900 },
      ],
    };
  }
  return { lines: [], items: [] };
}) as Getter;

const divine = (n: number): ApiItem => ({ typeLine: "Divine Orb", frameType: 5, stackSize: n, icon: "https://x/div.png" });

describe("stash pricing", () => {
  it("builds a price book from poe.ninja and reports progress", async () => {
    const seen: number[] = [];
    const book = await buildPriceBook(ninja, "poe1", "L", (d) => seen.push(d));
    expect(book.divine).toBe(200);
    expect(book.exchange.get("The Doctor")?.value).toBe(9000);
    expect(book.exchange.get("Divine Orb")?.icon).toBe("https://web.poecdn.com/gen/image/divine.png");
    expect(seen.at(-1)).toBe(seen.length); // progress ends at total
  });

  it("prices stacks, cards, uniques by links and gems by level/quality", async () => {
    const book = await buildPriceBook(ninja, "poe1", "L");
    expect(priceItem(divine(3), book)).toMatchObject({ quantity: 3, unit: 200, total: 600 });
    expect(priceItem({ typeLine: "The Doctor", frameType: 6, stackSize: 2 }, book)?.total).toBe(18000);

    const tabula: ApiItem = {
      name: "Tabula Rasa",
      typeLine: "Simple Robe",
      baseType: "Simple Robe",
      frameType: 3,
      sockets: [0, 0, 0, 0, 0, 0].map((group) => ({ group })),
    };
    expect(linkCount(tabula)).toBe(6);
    expect(priceItem(tabula, book)).toMatchObject({ key: "Tabula Rasa 6L", total: 4 });
    // A 4-link Tabula has no matching variant on poe.ninja.
    expect(priceItem({ ...tabula, sockets: [0, 0, 1, 1, 2, 2].map((group) => ({ group })) }, book)).toBeUndefined();

    const gem = (q: number, corrupted = false): ApiItem => ({
      typeLine: "Empower Support",
      frameType: 4,
      corrupted,
      properties: [
        { name: "Level", values: [["4 (Max)", 0]] },
        { name: "Quality", values: [[`+${q}%`, 1]] },
      ],
    });
    expect(priceItem(gem(20), book)?.total).toBe(1500);
    expect(priceItem(gem(10), book)?.total).toBe(1000);
    expect(priceItem(gem(20, true), book)?.total).toBe(900);

    expect(priceItem({ typeLine: "Gold Ring", frameType: 2 }, book)).toBeUndefined();
    expect(priceItem({ name: "", typeLine: "Simple Robe", frameType: 3, identified: false }, book)).toBeUndefined();
  });

  it("summarizes tabs into a snapshot", async () => {
    const book = await buildPriceBook(ninja, "poe1", "L");
    const tab = (id: string, n: string): StashTabInfo => ({ id, n, i: 0, type: "CurrencyStash" });
    const snap = summarize(
      "poe1",
      "L",
      book,
      [
        { info: tab("a", "Currency"), items: [divine(10), { typeLine: "Chaos Orb", frameType: 5, stackSize: 50 }, { typeLine: "Rare Thing", frameType: 2 }] },
        { info: tab("b", "Dump"), items: [divine(1)] },
      ],
      40,
      "2026-12-07T00:00:00.000Z",
    );
    expect(snap.total).toBe(2250);
    expect(snap.tabs).toEqual([
      { id: "a", name: "Currency", value: 2050, items: 3, priced: 2 },
      { id: "b", name: "Dump", value: 200, items: 1, priced: 1 },
    ]);
    // Divine stacks from both tabs merge into one row.
    expect(snap.top[0]).toMatchObject({ key: "Divine Orb", quantity: 11, total: 2200 });
  });
});

describe("rate limiter sync from server state", () => {
  it("adopts the server's hit counts so a restart cannot overshoot", async () => {
    const now = 1_000_000;
    const rl = new RateLimiter({ stash: [{ hits: 90, periodSec: 1800 }] }, () => now, 90_000);
    expect(rl.remaining("stash")).toBe(89);
    rl.update(
      "stash",
      { "x-rate-limit-rules": "Ip", "x-rate-limit-ip": "30:60:120,90:1800:600", "x-rate-limit-ip-state": "5:60:0,80:1800:0" },
      200,
    );
    // 80 of 90 used in the 30-minute window, one kept spare.
    expect(rl.remaining("stash")).toBe(9);
  });
});

describe("chart", () => {
  it("picks round axis steps", () => {
    expect(niceStep(100)).toBe(50);
    expect(niceStep(7)).toBe(2);
    expect(niceStep(0)).toBe(1);
  });
});
