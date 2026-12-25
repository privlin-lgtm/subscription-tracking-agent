import type { Clock } from "@/domain/ports";
import type { ExchangeRateRepository } from "@/domain/repositories";
import type { FxRateJob, FxRefreshResult } from "@/application/fx/fx-rate.job";

const HOUR_MS = 60 * 60 * 1000;

export class FxAutoRefresh {
  constructor(
    private readonly job: FxRateJob,
    private readonly rates: ExchangeRateRepository,
    private readonly clock: Clock,
    private readonly baseCurrency: string,
    private readonly minHoursBetweenFetches: number,
  ) {}

  async runIfDue(): Promise<FxRefreshResult | null> {
    const last = await this.rates.latestFetchedAt(this.baseCurrency);
    if (last && this.clock.now().getTime() - last.getTime() < this.minHoursBetweenFetches * HOUR_MS) {
      return null;
    }
    return this.job.run();
  }
}
