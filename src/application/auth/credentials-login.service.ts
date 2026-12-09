import bcrypt from "bcryptjs";
import { RateLimitedError } from "@/domain/errors";
import type { AttemptLimit, RateLimiter } from "@/domain/ports";
import type { UserRepository } from "@/domain/repositories";

export const LOGIN_LIMITS = {
  perEmail: { limit: 5, windowSeconds: 15 * 60 },
  perIp: { limit: 20, windowSeconds: 15 * 60 },
} satisfies Record<string, AttemptLimit>;

export type PasswordCompare = (password: string, hash: string) => Promise<boolean>;

// bcrypt hash (BCRYPT_COST) of a discarded random value: unknown emails are compared against
// it so they take as long to reject as a wrong password.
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

    const { perIp, perEmail } = LOGIN_LIMITS;
    const byIp = await this.limiter.consume(`login:ip:${attempt.ip}`, perIp.limit, perIp.windowSeconds);
    if (!byIp.allowed) {
      throw new RateLimitedError(byIp.retryAfterSeconds);
    }
    const emailKey = `login:email:${email}`;
    const [byEmail, user] = await Promise.all([
      this.limiter.consume(emailKey, perEmail.limit, perEmail.windowSeconds),
      this.users.findByEmail(email),
    ]);
    if (!byEmail.allowed) {
      throw new RateLimitedError(byEmail.retryAfterSeconds);
    }

    const ok = await this.compare(attempt.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user?.passwordHash || !ok) {
      return null;
    }
    await this.limiter.reset(emailKey);
    return { id: user.id, email: user.email };
  }
}
