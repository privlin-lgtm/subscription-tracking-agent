import { describe, expect, it } from "vitest";
import { formatPriceChange } from "@/application/subscriptions/price-change-format";

describe("formatPriceChange", () => {
  it("shows one currency code when the currency did not change", () => {
    expect(formatPriceChange({ oldAmountCents: 1000, newAmountCents: 1200, currency: "USD", oldCurrency: null })).toBe(
      "10.00 → 12.00 USD",
    );
  });

  it("labels the old amount with the old currency when the currency changed", () => {
    expect(formatPriceChange({ oldAmountCents: 1000, newAmountCents: 900, currency: "EUR", oldCurrency: "USD" })).toBe(
      "10.00 USD → 9.00 EUR",
    );
  });

  it("converts the old amount with the old currency's own minor units", () => {
    expect(formatPriceChange({ oldAmountCents: 1500, newAmountCents: 1000, currency: "USD", oldCurrency: "JPY" })).toBe(
      "1500 JPY → 10.00 USD",
    );
  });

  it("treats an old currency equal to the new one as no currency change", () => {
    expect(formatPriceChange({ oldAmountCents: 1000, newAmountCents: 1200, currency: "USD", oldCurrency: "USD" })).toBe(
      "10.00 → 12.00 USD",
    );
  });
});
