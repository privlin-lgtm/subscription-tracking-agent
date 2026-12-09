import { beforeEach, describe, expect, it, vi } from "vitest";
import { REGISTER_LIMIT, RegisterService } from "@/application/auth/register.service";
import { InMemoryRateLimiter } from "@/application/auth/in-memory-rate-limiter";
import type { UserRepository } from "@/domain/repositories";

const created: string[] = [];
const users = {
  findByEmail: async (email: string) => (created.includes(email) ? { id: email, email, passwordHash: "x" } : null),
  create: async (email: string) => {
    created.push(email);
    return { id: `id_${created.length}`, email };
  },
} as unknown as UserRepository;
let registerService: RegisterService;

vi.mock("@/infrastructure/auth/auth", () => ({ auth: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/infrastructure/composition", () => ({
  app: {
    get registerService() {
      return registerService;
    },
  },
}));

const { POST } = await import("@/app/api/auth/register/route");

function register(email: string, ip: string) {
  return POST(
    new Request("http://localhost/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify({ email, password: "super-secret-password" }),
    }),
  );
}

beforeEach(() => {
  created.length = 0;
  registerService = new RegisterService(users, new InMemoryRateLimiter(), 4);
});

describe("POST /api/auth/register", () => {
  it("creates an account", async () => {
    const response = await register("new@example.com", "203.0.113.1");
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: "id_1", email: "new@example.com" });
  });

  it("answers 429 with Retry-After once the caller's forwarded IP has used up its registrations", async () => {
    await register("taken@example.com", "203.0.113.1");
    for (let attempt = 1; attempt < REGISTER_LIMIT.limit; attempt += 1) {
      expect((await register("taken@example.com", "203.0.113.1")).status).toBe(409);
    }
    const refused = await register("one-too-many@example.com", "203.0.113.1");
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await refused.json()).toMatchObject({ code: "RATE_LIMITED" });
    expect(created).not.toContain("one-too-many@example.com");
    expect((await register("other@example.com", "203.0.113.2")).status).toBe(201);
  });
});
