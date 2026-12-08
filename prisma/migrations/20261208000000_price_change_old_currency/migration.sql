-- Currency of PriceChange.oldAmountCents. NULL means "same as currency" (every row written
-- before this migration, and every later change that kept the currency).
ALTER TABLE "PriceChange" ADD COLUMN "oldCurrency" TEXT;
