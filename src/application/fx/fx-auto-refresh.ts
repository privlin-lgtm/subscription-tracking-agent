import type { Clock } from "@/domain/ports";
import type { ExchangeRateRepository } from "@/domain/repositories";
import type { FxRateJob, FxRefreshResult } from "@/application/fx/fx-rate.job";

const HOUR_MS = 60 * 60 * 1000;

export type FxAutoRefreshOutcome =
  | { status: "fresh" }
  | { status: "busy" }
  | { status: "refreshed"; result: FxRefreshResult };

export class FxAutoRefresh {
  private running = false;

  constructor(
    private readonly job: FxRateJob,
    private readonly rates: ExchangeRateRepository,
    private readonly clock: Clock,
    private readonly baseCurrency: string,
    private readonly minHoursBetweenFetches: number,
  ) {}

  async runIfDue(): Promise<FxAutoRefreshOutcome> {
    if (this.running) {
      return { status: "busy" };
    }
    this.running = true;
    try {
      const last = await this.rates.latestFetchedAt(this.baseCurrency);
      if (last && this.clock.now().getTime() - last.getTime() < this.minHoursBetweenFetches * HOUR_MS) {
        return { status: "fresh" };
      }
      return { status: "refreshed", result: await this.job.run() };
    } finally {
      this.running = false;
    }
  }
}
