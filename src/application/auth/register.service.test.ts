import { describe, expect, it, vi } from "vitest";
import { InMemoryRateLimiter } from "@/application/auth/in-memory-rate-limiter";
import { REGISTER_LIMITS, RegisterService } from "@/application/auth/register.service";
import { ConflictError, RateLimitedError, ValidationError } from "@/domain/errors";
import type { UserRepository } from "@/domain/repositories";

function users(existing: { id: string; email: string; passwordHash: string | null } | null = null): UserRepository {
  return {
    findByEmail: vi.fn(async () => existing),
    findById: vi.fn(),
    create: vi.fn(async (email) => ({ id: "user_1", email })),
    findOrCreateByEmail: vi.fn(),
    updateGmailConnection: vi.fn(),
    updateHistoryId: vi.fn(),
    listConnectedUserIds: vi.fn(async () => []),
    deleteAccount: vi.fn(async () => undefined),
  };
}

function serviceFor(repo: UserRepository) {
  // Cost 4 instead of the production 12 keeps the suite fast.
  return new RegisterService(repo, new InMemoryRateLimiter(), REGISTER_LIMITS, 4);
}

describe("RegisterService", () => {
  it("creates an account with a normalized email", async () => {
    const repo = users();
    const service = serviceFor(repo);
    const created = await service.register("  Paul@Example.com ", "super-secret-password", "1.1.1.1");
    expect(created.email).toBe("paul@example.com");
    expect(repo.create).toHaveBeenCalled();
  });

  it("rejects invalid emails and short passwords", async () => {
    const service = serviceFor(users());
    await expect(service.register("not-an-email", "super-secret-password", "1.1.1.1")).rejects.toBeInstanceOf(ValidationError);
    await expect(service.register("paul@example.com", "short", "1.1.1.1")).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects a duplicate email", async () => {
    const service = serviceFor(users({ id: "user_1", email: "paul@example.com", passwordHash: "x" }));
    await expect(service.register("paul@example.com", "super-secret-password", "1.1.1.1")).rejects.toBeInstanceOf(ConflictError);
  });

  it("refuses registrations from one IP after the limit, before touching the user table", async () => {
    const repo = users();
    const service = serviceFor(repo);
    for (let attempt = 0; attempt < REGISTER_LIMITS.perIp.limit; attempt += 1) {
      await service.register(`user${attempt}@example.com`, "super-secret-password", "9.9.9.9");
    }
    const lookups = vi.mocked(repo.findByEmail).mock.calls.length;
    await expect(service.register("late@example.com", "super-secret-password", "9.9.9.9")).rejects.toBeInstanceOf(
      RateLimitedError,
    );
    expect(vi.mocked(repo.findByEmail).mock.calls.length).toBe(lookups);
    expect(repo.create).toHaveBeenCalledTimes(REGISTER_LIMITS.perIp.limit);
  });

  it("does not count requests that fail validation", async () => {
    const service = serviceFor(users());
    for (let attempt = 0; attempt < REGISTER_LIMITS.perIp.limit + 3; attempt += 1) {
      await service.register("not-an-email", "super-secret-password", "9.9.9.9").catch(() => null);
    }
    await expect(service.register("ok@example.com", "super-secret-password", "9.9.9.9")).resolves.toMatchObject({
      email: "ok@example.com",
    });
  });
});
