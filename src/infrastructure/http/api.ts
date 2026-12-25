import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { ZodError } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { DomainError, RateLimitedError } from "@/domain/errors";

export async function requireUserId(): Promise<string | NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return session.user.id;
}

export function jsonError(error: unknown): NextResponse {
  if (error instanceof DomainError) {
    const status =
      error.code === "NOT_FOUND"
        ? 404
        : error.code === "CONFLICT"
          ? 409
          : error.code === "FORBIDDEN"
            ? 403
            : error.code === "GMAIL_AUTH"
              ? 401
              : error.code === "GMAIL_RATE_LIMIT" || error.code === "RATE_LIMITED"
                ? 429
                : error.code === "AI_KEY_MISSING"
                  ? 503
                  : 400;
    const headers = error instanceof RateLimitedError ? { "Retry-After": String(error.retryAfterSeconds) } : undefined;
    return NextResponse.json({ error: error.message, code: error.code }, { status, headers });
  }
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  }
  // Log only the message, never the raw error object: client libraries for third-party APIs
  // (notably Gaxios/googleapis, used for Gmail) commonly attach the full outgoing request —
  // including Authorization headers and request bodies — to error.config/error.response, so
  // console.error(error) risks writing access/refresh tokens straight into server logs.
  console.error(error instanceof Error ? error.message : "unknown error");
  // Sentry captures the Error's own name/message/stack, not arbitrary properties like the
  // Gaxios .config/.response mentioned above, and every Sentry.init passes
  // MINIMAL_DATA_COLLECTION (no bodies, headers, cookies, query data or local variables),
  // so this doesn't reopen that leak. Only reaches
  // here for genuinely unexpected errors -- DomainError/ZodError (expected, 4xx) both return above.
  Sentry.captureException(error);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

