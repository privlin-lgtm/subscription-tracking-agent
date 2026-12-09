import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import {
  CredentialsLoginService,
  LOGIN_LIMITS,
  type PasswordCompare,
} from "@/application/auth/credentials-login.service";
import { BCRYPT_COST } from "@/application/auth/password-policy";
import { InMemoryRateLimiter } from "@/application/auth/in-memory-rate-limiter";
import { RateLimitedError } from "@/domain/errors";

const PASSWORD = "correct-horse-battery";
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);

type StoredUser = { id: string; email: string; passwordHash: string | null };

function setup(stored: StoredUser[] = [{ id: "user_1", email: "paul@example.com", passwordHash: PASSWORD_HASH }]) {
  let now = new Date("2026-12-08T12:00:00.000Z").getTime();
  const compared: Array<{ password: string; hash: string }> = [];
  const compare: PasswordCompare = async (password, hash) => {
    compared.push({ password, hash });
    // The cost-12 stand-in hash is skipped here for speed and checked for real in its own test.
    return hash === PASSWORD_HASH ? bcrypt.compare(password, hash) : false;
  };
  const lookups: string[] = [];
  const users = {
    findByEmail: async (email: string) => {
      lookups.push(email);
      return stored.find((user) => user.email === email) ?? null;
    },
  };
  const limiter = new InMemoryRateLimiter({ now: () => new Date(now) });
  const service = new CredentialsLoginService(users, limiter, compare);
  return {
    service,
    compared,
    lookups,
    // A different IP each time, so only the per-email limit can be what trips.
    failUntilEmailLocked: async (email = "paul@example.com") => {
      for (let attempt = 0; attempt < LOGIN_LIMITS.perEmail.limit; attempt += 1) {
        await service.authenticate({ email, password: "wrong", ip: `10.0.0.${attempt}` });
      }
    },
    advanceSeconds: (seconds: number) => {
      now += seconds * 1000;
    },
  };
}

describe("CredentialsLoginService", () => {
  it("returns the user for the right password, with the email normalized", async () => {
    const { service } = setup();
    expect(await service.authenticate({ email: "  Paul@Example.com ", password: PASSWORD, ip: "1.1.1.1" })).toEqual({
      id: "user_1",
      email: "paul@example.com",
    });
  });

  it("returns null for a wrong password", async () => {
    const { service } = setup();
    expect(await service.authenticate({ email: "paul@example.com", password: "wrong", ip: "1.1.1.1" })).toBeNull();
  });

  it("returns null without counting an attempt when the email or password is missing", async () => {
    const { service, compared } = setup();
    for (let attempt = 0; attempt < LOGIN_LIMITS.perEmail.limit + 2; attempt += 1) {
      expect(await service.authenticate({ email: "paul@example.com", password: "", ip: "1.1.1.1" })).toBeNull();
      expect(await service.authenticate({ email: "", password: "x", ip: "1.1.1.1" })).toBeNull();
    }
    expect(compared).toHaveLength(0);
    expect(await service.authenticate({ email: "paul@example.com", password: PASSWORD, ip: "1.1.1.1" })).not.toBeNull();
  });

  it("refuses further attempts for one email after too many failures, even with the right password", async () => {
    const { service, failUntilEmailLocked } = setup();
    await failUntilEmailLocked();
    const refused = service.authenticate({ email: "paul@example.com", password: PASSWORD, ip: "10.0.1.1" });
    await expect(refused).rejects.toBeInstanceOf(RateLimitedError);
    await expect(refused).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("does not check the password at all once an email is locked", async () => {
    const { service, compared, failUntilEmailLocked } = setup();
    await failUntilEmailLocked();
    const before = compared.length;
    await service.authenticate({ email: "paul@example.com", password: PASSWORD, ip: "10.0.1.1" }).catch(() => null);
    expect(compared.length).toBe(before);
  });

  it("locks an email no matter how it is cased or padded", async () => {
    const { service, failUntilEmailLocked } = setup();
    await failUntilEmailLocked(" PAUL@example.com");
    await expect(
      service.authenticate({ email: "paul@example.com", password: PASSWORD, ip: "10.0.1.1" }),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  it("lets the email sign in again after the window has passed", async () => {
    const { service, advanceSeconds, failUntilEmailLocked } = setup();
    await failUntilEmailLocked();
    advanceSeconds(LOGIN_LIMITS.perEmail.windowSeconds + 1);
    expect(
      await service.authenticate({ email: "paul@example.com", password: PASSWORD, ip: "10.0.1.1" }),
    ).not.toBeNull();
  });

  it("clears the email's failure count on a successful sign-in", async () => {
    const { service } = setup();
    for (let round = 0; round < 3; round += 1) {
      for (let attempt = 0; attempt < LOGIN_LIMITS.perEmail.limit - 1; attempt += 1) {
        await service.authenticate({ email: "paul@example.com", password: "wrong", ip: `10.${round}.0.${attempt}` });
      }
      expect(
        await service.authenticate({ email: "paul@example.com", password: PASSWORD, ip: `10.${round}.1.1` }),
      ).not.toBeNull();
    }
  });

  it("refuses further attempts from one IP after too many, across different emails", async () => {
    const { service } = setup();
    for (let attempt = 0; attempt < LOGIN_LIMITS.perIp.limit; attempt += 1) {
      await service.authenticate({ email: `guess${attempt}@example.com`, password: "wrong", ip: "6.6.6.6" });
    }
    await expect(
      service.authenticate({ email: "paul@example.com", password: PASSWORD, ip: "6.6.6.6" }),
    ).rejects.toBeInstanceOf(RateLimitedError);
    expect(await service.authenticate({ email: "paul@example.com", password: PASSWORD, ip: "7.7.7.7" })).not.toBeNull();
  });

  it("does not count attempts the IP limit refused against the email, or look the user up", async () => {
    const { service, lookups } = setup();
    for (let attempt = 0; attempt < LOGIN_LIMITS.perIp.limit; attempt += 1) {
      await service.authenticate({ email: `guess${attempt}@example.com`, password: "wrong", ip: "6.6.6.6" });
    }
    const before = lookups.length;
    for (let attempt = 0; attempt < LOGIN_LIMITS.perEmail.limit + 1; attempt += 1) {
      await service.authenticate({ email: "paul@example.com", password: "wrong", ip: "6.6.6.6" }).catch(() => null);
    }
    expect(lookups.length).toBe(before);
    expect(await service.authenticate({ email: "paul@example.com", password: PASSWORD, ip: "7.7.7.7" })).not.toBeNull();
  });

  it("runs a bcrypt compare for an unknown email, against a real bcrypt hash", async () => {
    const { service, compared } = setup();
    expect(await service.authenticate({ email: "nobody@example.com", password: "whatever", ip: "1.1.1.1" })).toBeNull();
    expect(compared).toHaveLength(1);
    expect(compared[0]?.password).toBe("whatever");
    expect(bcrypt.getRounds(compared[0]?.hash ?? "")).toBe(BCRYPT_COST);
  });

  it("refuses an unknown email with the real bcrypt compare", async () => {
    const service = new CredentialsLoginService({ findByEmail: async () => null }, new InMemoryRateLimiter());
    expect(await service.authenticate({ email: "nobody@example.com", password: "whatever", ip: "1.1.1.1" })).toBeNull();
  });

  it("runs a bcrypt compare for a Google-only account with no password, and refuses it", async () => {
    const { service, compared } = setup([{ id: "user_g", email: "google@example.com", passwordHash: null }]);
    expect(await service.authenticate({ email: "google@example.com", password: "whatever", ip: "1.1.1.1" })).toBeNull();
    expect(compared).toHaveLength(1);
  });
});
