import { formatMinorAmount } from "@/domain/value-objects/money";

export type PriceChangeDisplay = {
  oldAmountCents: number;
  newAmountCents: number;
  /** Currency of the new amount. */
  currency: string;
  /** Currency of the old amount; null when the currency did not change. */
  oldCurrency: string | null;
};

/** One history line, e.g. "10.00 → 12.00 USD", or "10.00 USD → 9.00 EUR" when the currency changed. */
export function formatPriceChange(change: PriceChangeDisplay): string {
  const next = `${formatMinorAmount(change.newAmountCents, change.currency)} ${change.currency}`;
  if (change.oldCurrency && change.oldCurrency !== change.currency) {
    return `${formatMinorAmount(change.oldAmountCents, change.oldCurrency)} ${change.oldCurrency} → ${next}`;
  }
  return `${formatMinorAmount(change.oldAmountCents, change.currency)} → ${next}`;
}
