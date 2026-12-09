import bcrypt from "bcryptjs";
import { BCRYPT_COST } from "@/application/auth/password-policy";
import { ConflictError, RateLimitedError, ValidationError } from "@/domain/errors";
import type { AttemptLimit, RateLimiter } from "@/domain/ports";
import type { UserRepository } from "@/domain/repositories";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Registration still answers "already exists" (no email channel to confirm an address out
// of band), so this limit is what bounds probing for accounts. docs/phase8-security-review.md, S10.
export const REGISTER_LIMIT: AttemptLimit = { limit: 5, windowSeconds: 60 * 60 };

export class RegisterService {
  constructor(
    private readonly users: UserRepository,
    private readonly limiter: RateLimiter,
    private readonly bcryptCost = BCRYPT_COST,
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
      REGISTER_LIMIT.limit,
      REGISTER_LIMIT.windowSeconds,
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
