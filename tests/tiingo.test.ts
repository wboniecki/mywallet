import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTiingoHistory, parseTiingoPrices, tiingoAvailable, tiingoTicker } from "@/lib/tiingo";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Tiingo", () => {
  it("ticker tylko dla instrumentów z USA", () => {
    expect(tiingoTicker("KO", "USD")).toBe("KO");
    expect(tiingoTicker("brk-b", "USD")).toBe("BRK-B");
    expect(tiingoTicker("VUSA.L", "USD")).toBeNull();
    expect(tiingoTicker("^GSPC", "USD")).toBeNull();
    expect(tiingoTicker("PKN.WA", "PLN")).toBeNull();
    expect(tiingoTicker(null, "USD")).toBeNull();
  });

  it("bez klucza źródło jest niedostępne", () => {
    vi.stubEnv("TIINGO_API_KEY", "");
    expect(tiingoAvailable("KO", "USD")).toBe(false);
    vi.stubEnv("TIINGO_API_KEY", "test");
    expect(tiingoAvailable("KO", "USD")).toBe(true);
    expect(tiingoAvailable("PKN.WA", "PLN")).toBe(false);
  });

  it("bierze surowe zamknięcie, nie skorygowane", () => {
    const rows = [
      { date: "2025-03-04T00:00:00.000Z", close: 21, adjClose: 10.5, splitFactor: 1 },
      { date: "2025-03-03T00:00:00.000Z", close: 20, adjClose: 10, splitFactor: 1 },
      { date: "2025-03-05T00:00:00.000Z", close: 0 },
    ];
    expect(parseTiingoPrices(rows)).toEqual([{ date: "2025-03-03", close: 20 }, { date: "2025-03-04", close: 21 }]);
    expect(() => parseTiingoPrices({ detail: "x" })).toThrow(/nieoczekiwana/);
  });

  it("klucz idzie w nagłówku, a błędy są czytelne", async () => {
    vi.stubEnv("TIINGO_API_KEY", "tajny");
    const calls: { url: string; auth: string }[] = [];
    let status = 200;
    vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string> }) => {
      calls.push({ url, auth: init.headers.Authorization });
      const body = url.includes("/prices") ? [{ date: "2025-03-03T00:00:00.000Z", close: 20 }] : { name: "Spółka X" };
      return new Response(JSON.stringify(body), { status });
    });
    expect(await fetchTiingoHistory("KO", "2025-03-01", "2025-03-31")).toEqual({ name: "KO, Spółka X", points: [{ date: "2025-03-03", close: 20 }] });
    expect(calls[1].url).toContain("/KO/prices?startDate=2025-03-01&endDate=2025-03-31");
    expect(calls.every((c) => c.auth === "Token tajny" && !c.url.includes("tajny"))).toBe(true);
    status = 401;
    await expect(fetchTiingoHistory("KO", "2025-03-01", "2025-03-31")).rejects.toThrow(/klucz/);
    status = 404;
    await expect(fetchTiingoHistory("KO", "2025-03-01", "2025-03-31")).rejects.toThrow(/nie zna/);
  });
});
