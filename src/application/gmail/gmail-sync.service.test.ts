import { EmailClassification } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { AiKeyMissingError, GmailAuthError, GmailRateLimitError, GmailTokenUnreadableError } from "@/domain/errors";
import type { Clock, GmailClient, GmailMessage, GmailMessageMeta, HistorySyncResult, TokenEncryptor } from "@/domain/ports";
import type {
  AuditRecord,
  AuditRepository,
  NotificationRepository,
  ProcessedEmailRepository,
  UserRepository,
} from "@/domain/repositories";
import { GmailSyncService } from "@/application/gmail/gmail-sync.service";
import type { SubscriptionPipelineService } from "@/application/subscriptions/subscription-pipeline.service";

const USER_ID = "user_1";

function messageMeta(overrides: Partial<GmailMessageMeta> = {}): GmailMessageMeta {
  return {
    id: "msg_1",
    historyId: "99",
    threadId: "t1",
    subject: "Your Netflix receipt",
    sender: "info@netflix.com",
    snippet: "subscription renewed",
    ...overrides,
  };
}

function fullMessage(overrides: Partial<GmailMessage> = {}): GmailMessage {
  return {
    ...messageMeta(),
    bodyText: "You were billed $15.49",
    internalDate: new Date("2026-09-01"),
    ...overrides,
  };
}

function createHarness(options?: {
  historyId?: string | null;
  history?: HistorySyncResult;
  metadata?: GmailMessageMeta[];
  alreadyProcessed?: string[];
  listRelevant?: string[];
  failAuth?: boolean;
  aiKeyConfigured?: boolean;
  extractionFails?: string[];
  listHistoryError?: Error;
  auditRows?: AuditRecord[];
  decryptError?: Error;
}) {
  const processed = new Set(options?.alreadyProcessed ?? []);
  const fullGets: string[] = [];
  const metaGets: string[] = [];
  const users: UserRepository = {
    findByEmail: vi.fn(),
    findOrCreateByEmail: vi.fn(),
    findById: vi.fn(async () => ({
      id: USER_ID,
      email: "paul@example.com",
      gmailConnected: true,
      gmailRefreshToken: "enc:token",
      gmailHistoryId: options?.historyId ?? "10",
    })),
    create: vi.fn(),
    updateGmailConnection: vi.fn(async () => undefined),
    updateHistoryId: vi.fn(async () => undefined),
    listConnectedUserIds: vi.fn(async () => [USER_ID]),
    deleteAccount: vi.fn(async () => undefined),
  };
  const processedEmails: ProcessedEmailRepository = {
    exists: vi.fn(async (_userId, id) => processed.has(id)),
    record: vi.fn(async (input) => {
      processed.add(input.gmailMessageId);
    }),
  };
  const gmail: GmailClient = {
    listHistory: vi.fn(async () => {
      if (options?.listHistoryError) {
        throw options.listHistoryError;
      }
      return options?.history ?? { messageIds: ["msg_1"], latestHistoryId: "20", expired: false };
    }),
    listRelevantMessages: vi.fn(async () => options?.listRelevant ?? ["msg_lookback"]),
    getMetadata: vi.fn(async (_token, id) => {
      metaGets.push(id);
      return options?.metadata?.find((item) => item.id === id) ?? messageMeta({ id });
    }),
    getMessage: vi.fn(async (_token, id) => {
      if (options?.failAuth) {
        throw new GmailAuthError();
      }
      fullGets.push(id);
      return fullMessage({ id });
    }),
    getProfileHistoryId: vi.fn(async () => "50"),
    revokeRefreshToken: vi.fn(async () => undefined),
  };
  const encryptor: TokenEncryptor = {
    encrypt: (value) => `enc:${value}`,
    decrypt: (value) => {
      if (options?.decryptError) {
        throw options.decryptError;
      }
      return value.replace(/^enc:/, "");
    },
  };
  const pipeline = {
    processMessage: vi.fn(async (_userId: string, message: GmailMessage) =>
      options?.extractionFails?.includes(message.id) ? "extraction_failed" : undefined,
    ),
  } as unknown as SubscriptionPipelineService;
  const notifications: NotificationRepository = {
    createIfAbsent: vi.fn(async () => true),
    listByUser: vi.fn(async () => []),
    markRead: vi.fn(async () => undefined),
  };
  const audit: AuditRepository = {
    record: vi.fn(async () => undefined),
    listByUser: vi.fn(async () => []),
    latestByActions: vi.fn(
      async (_userId: string, actions: string[]) =>
        (options?.auditRows ?? []).find((row) => actions.includes(row.action)) ?? null,
    ),
    purgeOlderThan: vi.fn(async () => 0),
  };
  const clock: Clock = { now: () => new Date("2026-09-02T00:00:00Z") };

  const service = new GmailSyncService(
    users,
    processedEmails,
    gmail,
    encryptor,
    pipeline,
    notifications,
    audit,
    clock,
    12,
    500,
    options?.aiKeyConfigured ?? true,
  );

  return { service, users, processedEmails, gmail, pipeline, notifications, audit, fullGets, metaGets };
}

describe("gmail sync service", () => {
  it("uses incremental history and only fetches full bodies for relevant mail", async () => {
    const harness = createHarness({
      history: { messageIds: ["keep", "drop"], latestHistoryId: "21", expired: false },
      metadata: [
        messageMeta({ id: "keep", subject: "Your receipt", snippet: "subscription renewed" }),
        messageMeta({ id: "drop", subject: "Lunch", sender: "friend@gmail.com", snippet: "see you" }),
      ],
    });

    const result = await harness.service.syncUser(USER_ID);

    expect(result).toEqual({ processed: 1, skipped: 1 });
    expect(harness.fullGets).toEqual(["keep"]);
    expect(harness.pipeline.processMessage).toHaveBeenCalledTimes(1);
    expect(harness.users.updateHistoryId).toHaveBeenCalledWith(USER_ID, "21");
    expect(harness.processedEmails.record).toHaveBeenCalledWith(
      expect.objectContaining({ gmailMessageId: "drop", classification: EmailClassification.NOT_SUBSCRIPTION }),
    );
  });

  it("falls back to a bounded relevant-message lookback when historyId expired", async () => {
    const harness = createHarness({
      history: { messageIds: [], latestHistoryId: "10", expired: true },
      listRelevant: ["msg_new"],
      metadata: [messageMeta({ id: "msg_new" })],
    });

    await harness.service.syncUser(USER_ID);

    expect(harness.gmail.listRelevantMessages).toHaveBeenCalled();
    expect(harness.gmail.getProfileHistoryId).toHaveBeenCalled();
    expect(harness.users.updateHistoryId).toHaveBeenCalledWith(USER_ID, "50");
  });

  it("skips messages already in the processed-email ledger", async () => {
    const harness = createHarness({
      alreadyProcessed: ["msg_1"],
      history: { messageIds: ["msg_1"], latestHistoryId: "22", expired: false },
    });

    const result = await harness.service.syncUser(USER_ID);
    expect(result.skipped).toBe(1);
    expect(harness.gmail.getMetadata).not.toHaveBeenCalled();
    expect(harness.fullGets).toEqual([]);
  });

  it("clears stored tokens when Gmail reports an auth failure", async () => {
    const harness = createHarness({ failAuth: true });
    const result = await harness.service.syncUser(USER_ID);
    expect(result.disconnected).toBe(true);
    expect(harness.users.updateGmailConnection).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ gmailConnected: false, gmailRefreshToken: null }),
    );
    expect(harness.notifications.createIfAbsent).toHaveBeenCalled();
  });

  it("stores an encrypted refresh token on connect", async () => {
    const harness = createHarness();
    await harness.service.connect(USER_ID, "plain-refresh");
    expect(harness.users.updateGmailConnection).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ gmailConnected: true, gmailRefreshToken: "enc:plain-refresh" }),
    );
  });

  it("revokes and clears credentials on disconnect", async () => {
    const harness = createHarness();
    await harness.service.disconnect(USER_ID);
    expect(harness.gmail.revokeRefreshToken).toHaveBeenCalledWith("token");
    expect(harness.users.updateGmailConnection).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ gmailConnected: false, gmailRefreshToken: null }),
    );
  });

  it("rejects sync for an unknown user", async () => {
    const harness = createHarness();
    harness.users.findById = vi.fn(async () => null);
    await expect(harness.service.syncUser(USER_ID)).rejects.toThrow(/was not found/);
  });

  it("still disconnects when token revoke fails", async () => {
    const harness = createHarness();
    harness.gmail.revokeRefreshToken = vi.fn(async () => {
      throw new Error("already revoked");
    });
    await harness.service.disconnect(USER_ID);
    expect(harness.users.updateGmailConnection).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ gmailConnected: false }),
    );
  });

  it("rejects sync when Gmail is not connected", async () => {
    const harness = createHarness();
    harness.users.findById = vi.fn(async () => ({
      id: USER_ID,
      email: "paul@example.com",
      gmailConnected: false,
      gmailRefreshToken: null,
      gmailHistoryId: null,
    }));
    await expect(harness.service.syncUser(USER_ID)).rejects.toThrow(/not connected/);
  });

  it("refuses to sync without an AI key and leaves the mail unread for later", async () => {
    const harness = createHarness({ aiKeyConfigured: false });

    await expect(harness.service.syncUser(USER_ID)).rejects.toBeInstanceOf(AiKeyMissingError);

    expect(harness.gmail.listHistory).not.toHaveBeenCalled();
    expect(harness.processedEmails.record).not.toHaveBeenCalled();
    expect(harness.users.updateHistoryId).not.toHaveBeenCalled();
    expect(harness.audit.record).not.toHaveBeenCalled();
  });

  it("counts the emails the AI could not read", async () => {
    const harness = createHarness({
      history: { messageIds: ["good", "bad"], latestHistoryId: "21", expired: false },
      extractionFails: ["bad"],
    });

    const result = await harness.service.syncUser(USER_ID);

    expect(result).toEqual({ processed: 2, skipped: 0, extractionFailed: 1 });
    expect(harness.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "gmail.sync", details: { processed: 2, skipped: 0, extractionFailed: 1 } }),
    );
  });

  it("records why a sync failed, without the raw error text, and still throws", async () => {
    const harness = createHarness({ listHistoryError: new Error("Bearer ya29.secret-token rejected") });

    await expect(harness.service.syncUser(USER_ID)).rejects.toThrow(/rejected/);

    expect(harness.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "gmail.sync_failed", details: { reason: "unexpected" } }),
    );
    expect(harness.users.updateHistoryId).not.toHaveBeenCalled();
  });

  it("still reports the real failure when the failure note cannot be saved", async () => {
    const harness = createHarness({ listHistoryError: new GmailRateLimitError() });
    harness.audit.record = vi.fn(async () => {
      throw new Error("database unreachable");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(harness.service.syncUser(USER_ID)).rejects.toBeInstanceOf(GmailRateLimitError);

    expect(logged).toHaveBeenCalledWith(expect.stringContaining("database unreachable"));
    logged.mockRestore();
  });

  it("records a Gmail rate limit as its own reason", async () => {
    const harness = createHarness({ listHistoryError: new GmailRateLimitError() });

    await expect(harness.service.syncUser(USER_ID)).rejects.toBeInstanceOf(GmailRateLimitError);

    expect(harness.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "gmail.sync_failed", details: { reason: "gmail_rate_limit" } }),
    );
  });

  it("says so when the saved Gmail token cannot be decrypted", async () => {
    const harness = createHarness({ decryptError: new Error("Invalid encrypted token format") });

    await expect(harness.service.syncUser(USER_ID)).rejects.toBeInstanceOf(GmailTokenUnreadableError);

    expect(harness.gmail.listHistory).not.toHaveBeenCalled();
    expect(harness.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "gmail.sync_failed", details: { reason: "token_unreadable" } }),
    );
  });

  it("reports the last sync from the audit log", async () => {
    const at = new Date("2026-09-01T10:00:00Z");
    const row = (action: string, details: unknown): AuditRecord => ({
      id: "a1",
      userId: USER_ID,
      action,
      actor: "system",
      details,
      createdAt: at,
    });

    expect(await createHarness().service.lastSync(USER_ID)).toBeNull();
    expect(
      await createHarness({ auditRows: [row("gmail.sync", { processed: 3, skipped: 4 })] }).service.lastSync(USER_ID),
    ).toEqual({ ok: true, at, result: { processed: 3, skipped: 4 } });
    expect(
      await createHarness({ auditRows: [row("gmail.sync_failed", { reason: "gmail_rate_limit" })] }).service.lastSync(
        USER_ID,
      ),
    ).toEqual({ ok: false, at, reason: "gmail_rate_limit" });
    expect(
      await createHarness({ auditRows: [row("gmail.sync_failed", { reason: "<script>" })] }).service.lastSync(USER_ID),
    ).toEqual({ ok: false, at, reason: "unexpected" });
    expect(await createHarness({ auditRows: [row("gmail.sync", "garbage")] }).service.lastSync(USER_ID)).toEqual({
      ok: true,
      at,
      result: { processed: 0, skipped: 0 },
    });
  });
});
