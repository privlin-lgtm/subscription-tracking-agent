import { EmailClassification } from "@prisma/client";
import {
  AiKeyMissingError,
  GmailAuthError,
  GmailTokenUnreadableError,
  NotFoundError,
  ValidationError,
} from "@/domain/errors";
import type { Clock, GmailClient, GmailMessage, TokenEncryptor } from "@/domain/ports";
import type {
  AuditRepository,
  NotificationRepository,
  ProcessedEmailRepository,
  UserRepository,
} from "@/domain/repositories";
import { passesSubscriptionPrefilter } from "@/application/gmail/gmail-prefilter";
import {
  isSyncFailureReason,
  syncFailureReason,
  type GmailSyncResult,
  type SyncFailureReason,
} from "@/application/gmail/sync-report";
import { SubscriptionPipelineService } from "@/application/subscriptions/subscription-pipeline.service";

export type LastSync =
  | { ok: true; at: Date; result: GmailSyncResult }
  | { ok: false; at: Date; reason: SyncFailureReason };

const SYNC_OK = "gmail.sync";
const SYNC_FAILED = "gmail.sync_failed";

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

export class GmailSyncService {
  constructor(
    private readonly users: UserRepository,
    private readonly processedEmails: ProcessedEmailRepository,
    private readonly gmail: GmailClient,
    private readonly encryptor: TokenEncryptor,
    private readonly pipeline: SubscriptionPipelineService,
    private readonly notifications: NotificationRepository,
    private readonly audit: AuditRepository,
    private readonly clock: Clock,
    private readonly lookbackMonths: number,
    private readonly maxLookbackMessages: number,
    private readonly aiKeyConfigured: boolean,
  ) {}

  async connect(userId: string, refreshToken: string): Promise<void> {
    const encrypted = this.encryptor.encrypt(refreshToken);
    const historyId = await this.gmail.getProfileHistoryId(refreshToken);
    await this.users.updateGmailConnection(userId, {
      gmailRefreshToken: encrypted,
      gmailConnected: true,
      gmailHistoryId: historyId,
      gmailDisconnectedAt: null,
    });
    await this.audit.record({
      userId,
      action: "gmail.connect",
      actor: "user",
      details: { scope: "gmail.readonly" },
    });
  }

  async disconnect(userId: string): Promise<void> {
    const user = await this.users.findById(userId);
    if (user?.gmailRefreshToken) {
      try {
        await this.gmail.revokeRefreshToken(this.encryptor.decrypt(user.gmailRefreshToken));
      } catch {
        // Already revoked or unreachable; still clear local credentials.
      }
    }
    await this.markDisconnected(userId);
  }

  async syncUser(userId: string): Promise<GmailSyncResult> {
    const user = await this.users.findById(userId);
    if (!user) {
      throw new NotFoundError("User", userId);
    }
    if (!user.gmailConnected || !user.gmailRefreshToken) {
      throw new ValidationError("Gmail is not connected");
    }
    if (!this.aiKeyConfigured) {
      throw new AiKeyMissingError();
    }

    let refreshToken: string;
    try {
      refreshToken = this.encryptor.decrypt(user.gmailRefreshToken);
    } catch (error) {
      await this.recordFailure(userId, "token_unreadable");
      throw new GmailTokenUnreadableError(error);
    }

    try {
      const { messageIds, checkpoint } = await this.collectMessageIds(refreshToken, user.gmailHistoryId);
      let processed = 0;
      let skipped = 0;
      let extractionFailed = 0;

      for (const messageId of messageIds) {
        const result = await this.processOne(userId, refreshToken, messageId, checkpoint);
        if (result === "skipped") {
          skipped += 1;
        } else {
          processed += 1;
          if (result === "extraction_failed") {
            extractionFailed += 1;
          }
        }
      }

      if (checkpoint) {
        await this.users.updateHistoryId(userId, checkpoint);
      }

      const result: GmailSyncResult = {
        processed,
        skipped,
        ...(extractionFailed > 0 ? { extractionFailed } : {}),
      };
      await this.audit.record({
        userId,
        action: SYNC_OK,
        actor: "system",
        details: result,
      });

      return result;
    } catch (error) {
      if (error instanceof GmailAuthError) {
        await this.markDisconnected(userId);
        return { processed: 0, skipped: 0, disconnected: true };
      }
      await this.recordFailure(userId, syncFailureReason(error));
      throw error;
    }
  }

  async lastSync(userId: string): Promise<LastSync | null> {
    const row = await this.audit.latestByActions(userId, [SYNC_OK, SYNC_FAILED]);
    if (!row) {
      return null;
    }
    const details = (typeof row.details === "object" && row.details !== null ? row.details : {}) as Record<
      string,
      unknown
    >;
    if (row.action === SYNC_FAILED) {
      return {
        ok: false,
        at: row.createdAt,
        reason: isSyncFailureReason(details.reason) ? details.reason : "unexpected",
      };
    }
    const extractionFailed = count(details.extractionFailed);
    return {
      ok: true,
      at: row.createdAt,
      result: {
        processed: count(details.processed),
        skipped: count(details.skipped),
        ...(extractionFailed > 0 ? { extractionFailed } : {}),
      },
    };
  }

  private async recordFailure(userId: string, reason: SyncFailureReason): Promise<void> {
    try {
      await this.audit.record({ userId, action: SYNC_FAILED, actor: "system", details: { reason } });
    } catch (error) {
      console.error(
        `could not record the failed sync (${reason}): ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }

  async markDisconnected(userId: string): Promise<void> {
    await this.users.updateGmailConnection(userId, {
      gmailConnected: false,
      gmailRefreshToken: null,
      gmailHistoryId: null,
      gmailDisconnectedAt: this.clock.now(),
    });
    await this.notifications.createIfAbsent({
      userId,
      type: "GMAIL_DISCONNECTED",
      title: "Gmail disconnected",
      body: "Reconnect Gmail to resume subscription scanning.",
      idempotencyKey: `gmail-disconnected:${userId}:${this.clock.now().toISOString().slice(0, 10)}`,
    });
    await this.audit.record({
      userId,
      action: "gmail.disconnect",
      actor: "system",
      details: {},
    });
  }

  private async collectMessageIds(
    refreshToken: string,
    storedHistoryId: string | null,
  ): Promise<{ messageIds: string[]; checkpoint: string }> {
    if (storedHistoryId) {
      const history = await this.gmail.listHistory(refreshToken, storedHistoryId);
      if (!history.expired) {
        return { messageIds: history.messageIds, checkpoint: history.latestHistoryId };
      }
    }

    const after = new Date(this.clock.now());
    after.setMonth(after.getMonth() - this.lookbackMonths);
    const messageIds = await this.gmail.listRelevantMessages(refreshToken, after, this.maxLookbackMessages);
    const checkpoint = await this.gmail.getProfileHistoryId(refreshToken);
    return { messageIds, checkpoint };
  }

  private async processOne(
    userId: string,
    refreshToken: string,
    messageId: string,
    historyId: string,
  ): Promise<"processed" | "skipped" | "extraction_failed"> {
    if (await this.processedEmails.exists(userId, messageId)) {
      return "skipped";
    }

    const metadata = await this.gmail.getMetadata(refreshToken, messageId);
    if (
      !passesSubscriptionPrefilter({
        subject: metadata.subject,
        sender: metadata.sender,
        snippet: metadata.snippet,
      })
    ) {
      await this.processedEmails.record({
        userId,
        gmailMessageId: messageId,
        gmailHistoryId: historyId,
        classification: EmailClassification.NOT_SUBSCRIPTION,
      });
      return "skipped";
    }

    const message: GmailMessage = await this.gmail.getMessage(refreshToken, messageId);
    const outcome = await this.pipeline.processMessage(userId, message, historyId);
    return outcome === "extraction_failed" ? "extraction_failed" : "processed";
  }
}
