import * as Sentry from "@sentry/nextjs";
import { describeFxRefresh } from "@/application/fx/fx-rate.job";
import { app } from "@/infrastructure/composition";
import { appConfig } from "@/shared/config";

const FIRST_CHECK_AFTER_MS = 15 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;

const state = globalThis as typeof globalThis & { fxAutoRefreshTimer?: NodeJS.Timeout };

async function check(): Promise<void> {
  try {
    const result = await app.fxAutoRefresh.runIfDue();
    if (result) {
      console.log(`fx auto refresh: ${describeFxRefresh(result)}`);
    }
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
    console.error(`fx auto refresh failed: ${error instanceof Error ? error.message : "unknown"}${cause}`);
    Sentry.captureException(error, { tags: { job: "fx auto refresh" } });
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
