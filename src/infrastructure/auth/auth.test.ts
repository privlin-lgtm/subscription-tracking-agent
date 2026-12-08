import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOGIN_LIMITS } from "@/application/auth/credentials-login.service";
import { InMemoryRateLimiter } from "@/application/auth/in-memory-rate-limiter";

// next-auth cannot be imported outside Next.js, so the framework is replaced with a stub
// that hands back the config auth.ts built. Everything under test (the authorize callback,
// CredentialsLoginService, the limiter rules) is the real code.
type Authorize = (credentials: Record<string, unknown>, request: Request) => Promise<unknown>;
const captured: { authorize?: Authorize } = {};
const PASSWORD = "correct-horse-battery";
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);
let limiter = new InMemoryRateLimiter();

vi.mock("next-auth", () => ({
  default: (config: { providers: Array<{ authorize?: Authorize }> }) => {
    captured.authorize = config.providers.find((provider) => provider.authorize)?.authorize;
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() };
  },
  CredentialsSignin: class CredentialsSignin extends Error {
    code = "credentials";
  },
}));
vi.mock("next-auth/providers/credentials", () => ({ default: (options: unknown) => options }));
vi.mock("next-auth/providers/google", () => ({ default: (options: unknown) => options }));
vi.mock("@/infrastructure/db/repositories", () => ({
  PrismaUserRepository: class {
    async findByEmail(email: string) {
      return email === "paul@example.com" ? { id: "user_1", email, passwordHash: PASSWORD_HASH } : null;
    }
  },
}));
vi.mock("@/infrastructure/auth/prisma-rate-limiter", () => ({
  PrismaRateLimiter: class {
    consume(key: string, limit: number, windowSeconds: number) {
      return limiter.consume(key, limit, windowSeconds);
    }
    reset(key: string) {
      return limiter.reset(key);
    }
  },
}));

await import("@/infrastructure/auth/auth");

function authorize(email: string, password: string, ip: string) {
  const request = new Request("http://localhost/api/auth/callback/credentials", {
    method: "POST",
    headers: { "x-forwarded-for": ip },
  });
  return captured.authorize!({ email, password }, request);
}

beforeEach(() => {
  limiter = new InMemoryRateLimiter();
});

describe("credentials authorize", () => {
  it("signs in with the right password", async () => {
    expect(await authorize("Paul@Example.com", PASSWORD, "203.0.113.1")).toEqual({
      id: "user_1",
      email: "paul@example.com",
    });
  });

  it("returns null for a wrong password", async () => {
    expect(await authorize("paul@example.com", "wrong", "203.0.113.1")).toBeNull();
  });

  it("fails with the rate_limited code once the email is locked, even with the right password", async () => {
    for (let attempt = 0; attempt < LOGIN_LIMITS.perEmail.limit; attempt += 1) {
      await authorize("paul@example.com", "wrong", `203.0.113.${attempt}`);
    }
    await expect(authorize("paul@example.com", PASSWORD, "203.0.113.200")).rejects.toMatchObject({
      code: "rate_limited",
    });
  });

  it("limits by the caller's forwarded IP address", async () => {
    // Use up one address's allowance on other emails, so the per-email limit is not involved.
    for (let attempt = 0; attempt < LOGIN_LIMITS.perIp.limit; attempt += 1) {
      await authorize(`guess${attempt}@example.com`, "wrong", "198.51.100.9");
    }
    await expect(authorize("paul@example.com", PASSWORD, "198.51.100.9")).rejects.toMatchObject({
      code: "rate_limited",
    });
    expect(await authorize("paul@example.com", PASSWORD, "198.51.100.10")).not.toBeNull();
  }, 20_000);
});
