import bcrypt from "bcryptjs";
import { ConflictError, RateLimitedError, ValidationError } from "@/domain/errors";
import type { RateLimiter } from "@/domain/ports";
import type { UserRepository } from "@/domain/repositories";
import type { AttemptLimit } from "@/application/auth/credentials-login.service";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Registration attempts allowed per IP per fixed window. Registration still answers "an
 * account with that email already exists" (there is no email channel to confirm an address
 * out of band), so this limit is what bounds using it to test which emails have accounts.
 * See docs/phase8-security-review.md, S10.
 */
export const REGISTER_LIMITS = {
  perIp: { limit: 5, windowSeconds: 60 * 60 },
} satisfies Record<string, AttemptLimit>;

export class RegisterService {
  constructor(
    private readonly users: UserRepository,
    private readonly limiter: RateLimiter,
    private readonly limits: typeof REGISTER_LIMITS = REGISTER_LIMITS,
    private readonly bcryptCost = 12,
  ) {}

  async register(email: string, password: string, ip: string): Promise<{ id: string; email: string }> {
    const normalized = email.trim().toLowerCase();
    if (!EMAIL_RE.test(normalized)) {
      throw new ValidationError("Invalid email");
    }
    if (password.length < 10) {
      throw new ValidationError("Password must be at least 10 characters");
    }
    const decision = await this.limiter.consume(
      `register:ip:${ip}`,
      this.limits.perIp.limit,
      this.limits.perIp.windowSeconds,
    );
    if (!decision.allowed) {
      throw new RateLimitedError(decision.retryAfterSeconds);
    }
    const existing = await this.users.findByEmail(normalized);
    if (existing) {
      throw new ConflictError("An account with that email already exists");
    }
    const passwordHash = await bcrypt.hash(password, this.bcryptCost);
    return this.users.create(normalized, passwordHash);
  }
}
