import { NextResponse } from "next/server";
import { jsonError, requireUserId } from "@/infrastructure/http/api";
import { app } from "@/infrastructure/composition";
import { DomainError } from "@/domain/errors";
import { describeSyncFailure, describeSyncResult, syncFailureReason } from "@/application/gmail/sync-report";

export async function POST() {
  const userId = await requireUserId();
  if (userId instanceof NextResponse) {
    return userId;
  }
  try {
    const result = await app.locks.withUserLock(userId, () => app.gmailSync.syncUser(userId));
    if (!result) {
      return NextResponse.json({
        processed: 0,
        skipped: true,
        reason: "lock_not_acquired",
        message: describeSyncFailure("sync_running"),
      });
    }
    return NextResponse.json({ ...result, message: describeSyncResult(result) });
  } catch (error) {
    const response = jsonError(error);
    const reason = syncFailureReason(error);
    if (reason === "unexpected" && error instanceof DomainError) {
      return response;
    }
    return NextResponse.json(
      { error: describeSyncFailure(reason), code: reason },
      { status: response.status, headers: response.headers },
    );
  }
}
