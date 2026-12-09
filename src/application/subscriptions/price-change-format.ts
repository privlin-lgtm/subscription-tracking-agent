import type { PriceChangeRecord } from "@/domain/repositories";
import { formatMinorAmount } from "@/domain/value-objects/money";

type PriceChangeDisplay = Pick<PriceChangeRecord, "oldAmountCents" | "newAmountCents" | "currency" | "oldCurrency">;

export function formatPriceChange(change: PriceChangeDisplay): string {
  const next = `${formatMinorAmount(change.newAmountCents, change.currency)} ${change.currency}`;
  if (change.oldCurrency && change.oldCurrency !== change.currency) {
    return `${formatMinorAmount(change.oldAmountCents, change.oldCurrency)} ${change.oldCurrency} → ${next}`;
  }
  return `${formatMinorAmount(change.oldAmountCents, change.currency)} → ${next}`;
}
