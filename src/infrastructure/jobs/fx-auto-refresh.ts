import * as Sentry from "@sentry/nextjs";
import { describeFxRefresh } from "@/application/fx/fx-rate.job";
import { app } from "@/infrastructure/composition";
import { appConfig } from "@/shared/config";

const FIRST_CHECK_AFTER_MS = 15 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const RETRY_AFTER_MS = 5 * 60 * 1000;
const MAX_QUICK_RETRIES = 3;

const state = globalThis as typeof globalThis & { fxAutoRefreshTimer?: NodeJS.Timeout };

let failuresInARow = 0;
let retryPending = false;

async function check(): Promise<void> {
  try {
    const result = await app.fxAutoRefresh.runIfDue();
    failuresInARow = 0;
    if (result) {
      console.log(`fx auto refresh: ${describeFxRefresh(result)}`);
    }
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
    console.error(`fx auto refresh failed: ${error instanceof Error ? error.message : "unknown"}${cause}`);
    Sentry.captureException(error, { tags: { job: "fx auto refresh" } });
    failuresInARow += 1;
    if (failuresInARow <= MAX_QUICK_RETRIES && !retryPending) {
      retryPending = true;
      setTimeout(() => {
        retryPending = false;
        void check();
      }, RETRY_AFTER_MS).unref();
    }
  }
}

export function startFxAutoRefresh(): void {
  if (!appConfig.fx.autoRefresh || state.fxAutoRefreshTimer) {
    return;
  }
  setTimeout(() => void check(), FIRST_CHECK_AFTER_MS).unref();
  state.fxAutoRefreshTimer = setInterval(() => void check(), CHECK_EVERY_MS);
  state.fxAutoRefreshTimer.unref();
}
