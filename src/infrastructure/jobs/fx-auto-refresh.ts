import * as Sentry from "@sentry/nextjs";
import { app } from "@/infrastructure/composition";
import { appConfig } from "@/shared/config";

const FIRST_CHECK_AFTER_MS = 15 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;

const state = globalThis as typeof globalThis & { fxAutoRefreshTimer?: NodeJS.Timeout };

async function check(): Promise<void> {
  try {
    const outcome = await app.fxAutoRefresh.runIfDue();
    if (outcome.status === "refreshed") {
      const { stored, requested, base, missing } = outcome.result;
      console.log(
        `fx auto refresh: stored ${stored}/${requested.length} rates against ${base}` +
          (missing.length > 0 ? ` (no rate for: ${missing.join(", ")})` : ""),
      );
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
