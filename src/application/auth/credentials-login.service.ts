import bcrypt from "bcryptjs";
import { RateLimitedError } from "@/domain/errors";
import type { AttemptLimit, RateLimiter } from "@/domain/ports";
import type { UserRepository } from "@/domain/repositories";

// The per-IP number is higher because several people can share an address.
export const LOGIN_LIMITS = {
  perEmail: { limit: 5, windowSeconds: 15 * 60 },
  perIp: { limit: 20, windowSeconds: 15 * 60 },
} satisfies Record<string, AttemptLimit>;

export type PasswordCompare = (password: string, hash: string) => Promise<boolean>;

// A bcrypt hash at BCRYPT_COST of a random value nobody knows. Compared against when the
// email has no account or no password, so that answer takes as long as a wrong password
// and response time does not reveal which emails exist.
export const DUMMY_PASSWORD_HASH = "$2a$12$sq6rPsWtjmsLroDIu2DBzehw3J94XuZtAnEdYVRnoaHQm.D9g.d8G";

export type LoginAttempt = { email: string; password: string; ip: string };

export class CredentialsLoginService {
  constructor(
    private readonly users: Pick<UserRepository, "findByEmail">,
    private readonly limiter: RateLimiter,
    private readonly compare: PasswordCompare = (password, hash) => bcrypt.compare(password, hash),
  ) {}

  async authenticate(attempt: LoginAttempt): Promise<{ id: string; email: string } | null> {
    const email = attempt.email.trim().toLowerCase();
    if (!email || !attempt.password) {
      return null;
    }

    // Every attempt is counted before the password check, not only failures after it:
    // counting afterwards would let a burst of parallel guesses all pass the check first.
    const emailKey = `login:email:${email}`;
    const { perIp, perEmail } = LOGIN_LIMITS;
    const [byIp, byEmail, user] = await Promise.all([
      this.limiter.consume(`login:ip:${attempt.ip}`, perIp.limit, perIp.windowSeconds),
      this.limiter.consume(emailKey, perEmail.limit, perEmail.windowSeconds),
      this.users.findByEmail(email),
    ]);
    if (!byIp.allowed || !byEmail.allowed) {
      throw new RateLimitedError(
        Math.max(byIp.allowed ? 0 : byIp.retryAfterSeconds, byEmail.allowed ? 0 : byEmail.retryAfterSeconds),
      );
    }

    const ok = await this.compare(attempt.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user?.passwordHash || !ok) {
      return null;
    }
    await this.limiter.reset(emailKey);
    return { id: user.id, email: user.email };
  }
}
