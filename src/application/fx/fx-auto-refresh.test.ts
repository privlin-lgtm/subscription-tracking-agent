import { describe, expect, it } from "vitest";
import { FxAutoRefresh } from "@/application/fx/fx-auto-refresh";
import { FxRateJob } from "@/application/fx/fx-rate.job";
import { InMemoryCurrencyUsage, InMemoryExchangeRates } from "@/application/fx/in-memory-fx";
import { FakeFxRateProvider } from "@/infrastructure/fx/fake-fx-rate.provider";

const NOW = new Date("2026-11-09T12:00:00Z");
const HOUR = 60 * 60 * 1000;

function build(lastFetchedAt: Date | null) {
  const provider = new FakeFxRateProvider({ USD: 0.31 }, "2026-11-09");
  const rates = new InMemoryExchangeRates();
  rates.lastFetchedAt = lastFetchedAt;
  const job = new FxRateJob(provider, rates, new InMemoryCurrencyUsage(["USD"]), { now: () => NOW }, "ILS");
  const auto = new FxAutoRefresh(job, rates, { now: () => NOW }, "ILS", 20);
  return { provider, rates, auto };
}

describe("FxAutoRefresh", () => {
  it("fetches rates when none were ever stored", async () => {
    const { provider, rates, auto } = build(null);

    const result = await auto.runIfDue();

    expect(result?.stored).toBe(1);
    expect(provider.calls).toHaveLength(1);
    expect(rates.lastFetchedAt).toEqual(NOW);
  });

  it("fetches rates when the stored ones are older than the limit", async () => {
    const { provider, auto } = build(new Date(NOW.getTime() - 21 * HOUR));
    expect(await auto.runIfDue()).not.toBeNull();
    expect(provider.calls).toHaveLength(1);
  });

  it("does nothing while the stored rates are recent", async () => {
    const { provider, auto } = build(new Date(NOW.getTime() - 19 * HOUR));
    expect(await auto.runIfDue()).toBeNull();
    expect(provider.calls).toHaveLength(0);
  });

  it("lets a provider failure through and can run again afterwards", async () => {
    const { provider, auto } = build(null);
    provider.failWith = new Error("fetch failed");
    await expect(auto.runIfDue()).rejects.toThrow("fetch failed");
    provider.failWith = null;
    expect(await auto.runIfDue()).not.toBeNull();
  });
});
