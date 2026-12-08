import bcrypt from "bcryptjs";
import { RateLimitedError } from "@/domain/errors";
import type { RateLimiter } from "@/domain/ports";
import type { UserRepository } from "@/domain/repositories";

export type AttemptLimit = { limit: number; windowSeconds: number };

/**
 * Sign-in attempts allowed per fixed window. Per email: stops guessing one account's password
 * from many addresses. Per IP: stops one address from trying many accounts. The per-IP number
 * is higher because several people can share an address (an office, a mobile carrier).
 */
export const LOGIN_LIMITS = {
  perEmail: { limit: 5, windowSeconds: 15 * 60 },
  perIp: { limit: 20, windowSeconds: 15 * 60 },
} satisfies Record<string, AttemptLimit>;

export type PasswordCompare = (password: string, hash: string) => Promise<boolean>;

/**
 * A bcrypt hash (cost 12, same as RegisterService) of a random value nobody knows. Compared
 * against when the email has no account or no password, so that answer takes as long as a
 * wrong password for a real account and response time does not reveal which emails exist.
 */
const DUMMY_PASSWORD_HASH = "$2a$12$sq6rPsWtjmsLroDIu2DBzehw3J94XuZtAnEdYVRnoaHQm.D9g.d8G";

export type LoginAttempt = { email: string; password: string; ip: string };

export class CredentialsLoginService {
  constructor(
    private readonly users: Pick<UserRepository, "findByEmail">,
    private readonly limiter: RateLimiter,
    private readonly limits: typeof LOGIN_LIMITS = LOGIN_LIMITS,
    private readonly compare: PasswordCompare = (password, hash) => bcrypt.compare(password, hash),
  ) {}

  /**
   * The user for a correct email and password, null for a wrong one. Throws RateLimitedError
   * when the email or the IP has used up its attempts; the password is not checked then, so
   * a locked email stays locked even for the right password until the window ends.
   */
  async authenticate(attempt: LoginAttempt): Promise<{ id: string; email: string } | null> {
    const email = attempt.email.trim().toLowerCase();
    if (!email || !attempt.password) {
      return null;
    }

    // Every attempt is counted before the password check, not only failures after it:
    // counting afterwards would let a burst of parallel guesses all pass the check first.
    const emailKey = `login:email:${email}`;
    const [byIp, byEmail] = await Promise.all([
      this.limiter.consume(`login:ip:${attempt.ip}`, this.limits.perIp.limit, this.limits.perIp.windowSeconds),
      this.limiter.consume(emailKey, this.limits.perEmail.limit, this.limits.perEmail.windowSeconds),
    ]);
    const refused = [byIp, byEmail].filter((decision) => !decision.allowed);
    if (refused.length > 0) {
      throw new RateLimitedError(Math.max(...refused.map((decision) => decision.retryAfterSeconds)));
    }

    const user = await this.users.findByEmail(email);
    const ok = await this.compare(attempt.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user?.passwordHash || !ok) {
      return null;
    }
    await this.limiter.reset(emailKey);
    return { id: user.id, email: user.email };
  }
}
