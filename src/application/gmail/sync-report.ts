import {
  AI_KEY_MISSING_MESSAGE,
  AiKeyMissingError,
  GMAIL_TOKEN_UNREADABLE_MESSAGE,
  GmailRateLimitError,
  GmailTokenUnreadableError,
} from "@/domain/errors";

export type GmailSyncResult = {
  processed: number;
  skipped: number;
  extractionFailed?: number;
  disconnected?: boolean;
};

const FAILURE_MESSAGES = {
  ai_key_missing: AI_KEY_MISSING_MESSAGE,
  token_unreadable: GMAIL_TOKEN_UNREADABLE_MESSAGE,
  gmail_rate_limit: "Gmail is limiting requests right now, so the sync stopped. Wait a few minutes and try again.",
  sync_running: "A sync is already running. Give it a minute, then try again.",
  unexpected:
    "Sync stopped before it finished. Emails already read are kept. Try again; if it keeps failing, the window running the app shows the error.",
} satisfies Record<string, string>;

export type SyncFailureReason = keyof typeof FAILURE_MESSAGES;

export function isSyncFailureReason(value: unknown): value is SyncFailureReason {
  return typeof value === "string" && Object.hasOwn(FAILURE_MESSAGES, value);
}

export function syncFailureReason(error: unknown): SyncFailureReason {
  if (error instanceof AiKeyMissingError) {
    return "ai_key_missing";
  }
  if (error instanceof GmailTokenUnreadableError) {
    return "token_unreadable";
  }
  if (error instanceof GmailRateLimitError) {
    return "gmail_rate_limit";
  }
  return "unexpected";
}

export function describeSyncFailure(reason: SyncFailureReason): string {
  return FAILURE_MESSAGES[reason];
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export function describeSyncResult(result: GmailSyncResult): string {
  if (result.disconnected) {
    return "Gmail refused access, so Gmail was disconnected. Connect Gmail again to carry on.";
  }
  if (result.processed === 0 && result.skipped === 0) {
    return "Sync finished. No new emails since the last sync.";
  }
  const failed = result.extractionFailed ?? 0;
  return (
    `Sync finished. ${plural(result.processed, "billing email")} read, ${plural(result.skipped, "other email")} skipped.` +
    (failed > 0
      ? ` The AI could not read ${failed} of them, so they are waiting in Reviews. If this keeps happening, check LLM_API_KEY and the AI account.`
      : "")
  );
}
