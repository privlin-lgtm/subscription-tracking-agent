export class DomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "DomainError";
    this.code = code;
  }
}

export class NotFoundError extends DomainError {
  constructor(entity: string, id: string) {
    super("NOT_FOUND", `${entity} ${id} was not found`);
  }
}

export class ForbiddenError extends DomainError {
  constructor(message = "Not allowed") {
    super("FORBIDDEN", message);
  }
}

export class ConflictError extends DomainError {
  constructor(message: string) {
    super("CONFLICT", message);
  }
}

export class ValidationError extends DomainError {
  constructor(message: string) {
    super("VALIDATION", message);
  }
}

export class RateLimitedError extends DomainError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = "Too many attempts. Try again later.") {
    super("RATE_LIMITED", message);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const AI_KEY_MISSING_MESSAGE =
  "Emails can't be read yet because no AI key is set. Add LLM_API_KEY to the .env file and restart the app. Nothing was marked as read, so your emails will be picked up once the key is in place.";

export class AiKeyMissingError extends DomainError {
  constructor() {
    super("AI_KEY_MISSING", AI_KEY_MISSING_MESSAGE);
  }
}

export const GMAIL_TOKEN_UNREADABLE_MESSAGE =
  "The saved Gmail connection can't be read, most likely because TOKEN_ENCRYPTION_KEY changed. Disconnect Gmail and connect it again.";

export class GmailTokenUnreadableError extends DomainError {
  constructor(cause?: unknown) {
    super("GMAIL_TOKEN_UNREADABLE", GMAIL_TOKEN_UNREADABLE_MESSAGE);
    this.cause = cause;
  }
}

export class GmailAuthError extends DomainError {
  constructor(message = "Gmail authorization is invalid or revoked") {
    super("GMAIL_AUTH", message);
  }
}

export class GmailRateLimitError extends DomainError {
  readonly retryAfterMs: number;

  constructor(retryAfterMs = 1000, message = "Gmail rate limit exceeded") {
    super("GMAIL_RATE_LIMIT", message);
    this.retryAfterMs = retryAfterMs;
  }
}
