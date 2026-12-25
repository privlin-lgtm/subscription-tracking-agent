import { describe, expect, it } from "vitest";
import {
  AI_KEY_MISSING_MESSAGE,
  AiKeyMissingError,
  GmailRateLimitError,
  GmailTokenUnreadableError,
  ValidationError,
} from "@/domain/errors";
import {
  describeSyncFailure,
  isSyncFailureReason,
  describeSyncResult,
  syncFailureReason,
} from "@/application/gmail/sync-report";

describe("sync report wording", () => {
  it("says when there was nothing new", () => {
    expect(describeSyncResult({ processed: 0, skipped: 0 })).toBe("Sync finished. No new emails since the last sync.");
  });

  it("counts billing emails and skipped emails", () => {
    expect(describeSyncResult({ processed: 1, skipped: 2 })).toBe(
      "Sync finished. 1 billing email read, 2 other emails skipped.",
    );
    expect(describeSyncResult({ processed: 3, skipped: 1 })).toBe(
      "Sync finished. 3 billing emails read, 1 other email skipped.",
    );
  });

  it("says how many emails the AI could not read and where they went", () => {
    expect(describeSyncResult({ processed: 3, skipped: 0, extractionFailed: 2 })).toBe(
      "Sync finished. 3 billing emails read, 0 other emails skipped. The AI could not read 2 of them, so they are waiting in Reviews. If this keeps happening, check LLM_API_KEY and the AI account.",
    );
  });

  it("explains a disconnect", () => {
    expect(describeSyncResult({ processed: 0, skipped: 0, disconnected: true })).toMatch(/Connect Gmail again/);
  });

  it("maps errors to a reason", () => {
    expect(syncFailureReason(new AiKeyMissingError())).toBe("ai_key_missing");
    expect(syncFailureReason(new GmailRateLimitError())).toBe("gmail_rate_limit");
    expect(syncFailureReason(new GmailTokenUnreadableError())).toBe("token_unreadable");
    expect(syncFailureReason(new ValidationError("Gmail is not connected"))).toBe("unexpected");
    expect(syncFailureReason(new Error("boom"))).toBe("unexpected");
  });

  it("has plain words for every reason", () => {
    expect(describeSyncFailure("ai_key_missing")).toBe(AI_KEY_MISSING_MESSAGE);
    expect(describeSyncFailure("gmail_rate_limit")).toMatch(/Gmail is limiting requests/);
    expect(describeSyncFailure("token_unreadable")).toBe(new GmailTokenUnreadableError().message);
    expect(describeSyncFailure("token_unreadable")).toMatch(/Disconnect Gmail and connect it again/);
    expect(describeSyncFailure("sync_running")).toMatch(/already running/);
    expect(describeSyncFailure("unexpected")).toMatch(/^Sync stopped before it finished\. Emails already read are kept/);
  });

  it("recognises only known reasons", () => {
    expect(isSyncFailureReason("gmail_rate_limit")).toBe(true);
    expect(isSyncFailureReason("toString")).toBe(false);
    expect(isSyncFailureReason(7)).toBe(false);
  });

  it("uses the error's own message for an AI key error", () => {
    expect(new AiKeyMissingError().message).toBe(AI_KEY_MISSING_MESSAGE);
  });
});
