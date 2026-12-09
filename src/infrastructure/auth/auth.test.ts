import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CredentialsLoginService, LOGIN_LIMITS } from "@/application/auth/credentials-login.service";
import { InMemoryRateLimiter } from "@/application/auth/in-memory-rate-limiter";

// next-auth cannot be imported outside Next.js, so the framework is replaced with a stub
// that hands back the config auth.ts built.
type Authorize = (credentials: Record<string, unknown>, request: Request) => Promise<unknown>;
const captured: { authorize?: Authorize } = {};
const PASSWORD = "correct-horse-battery";
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);
const users = { findByEmail: async (email: string) => ({ id: "user_1", email, passwordHash: PASSWORD_HASH }) };
let credentialsLogin: CredentialsLoginService;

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
vi.mock("@/infrastructure/composition", () => ({
  app: {
    users,
    get credentialsLogin() {
      return credentialsLogin;
    },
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
  credentialsLogin = new CredentialsLoginService(users, new InMemoryRateLimiter());
});

describe("credentials authorize", () => {
  it("signs in with the right password and returns null for a wrong one", async () => {
    expect(await authorize("Paul@Example.com", PASSWORD, "203.0.113.1")).toEqual({
      id: "user_1",
      email: "paul@example.com",
    });
    expect(await authorize("paul@example.com", "wrong", "203.0.113.1")).toBeNull();
  });

  it("fails with the rate_limited code once the caller's forwarded IP is over its limit", async () => {
    for (let attempt = 0; attempt < LOGIN_LIMITS.perIp.limit; attempt += 1) {
      await authorize(`user${attempt}@example.com`, "wrong", "198.51.100.9");
    }
    await expect(authorize("paul@example.com", PASSWORD, "198.51.100.9")).rejects.toMatchObject({
      code: "rate_limited",
    });
    expect(await authorize("paul@example.com", PASSWORD, "198.51.100.10")).not.toBeNull();
  });
});
