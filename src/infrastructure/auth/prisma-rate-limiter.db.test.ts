import { createHash } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { describeRateLimiterContract } from "@/test/rate-limiter.contract";

// Needs a migrated database in TEST_DATABASE_URL (CI provides one); skipped otherwise. It
// empties the RateLimitBucket table, so never point it at a database whose counters matter.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("PrismaRateLimiter (Postgres)", async () => {
  if (!url) {
    return;
  }
  process.env.DATABASE_URL = url;
  const { prisma } = await import("@/infrastructure/db/prisma");
  const { PrismaRateLimiter } = await import("@/infrastructure/auth/prisma-rate-limiter");
  const limiter = new PrismaRateLimiter("test-secret");

  // The limiter reads Postgres's clock, so "time passing" is moving every window back.
  async function advanceSeconds(seconds: number) {
    await prisma.$executeRaw`
      UPDATE "RateLimitBucket"
      SET "windowStart" = "windowStart" - make_interval(secs => ${seconds}::double precision)`;
  }

  beforeEach(async () => {
    await prisma.rateLimitBucket.deleteMany();
  });
  afterAll(async () => {
    await prisma.rateLimitBucket.deleteMany();
    await prisma.$disconnect();
  });

  describeRateLimiterContract(async () => ({ limiter, advanceSeconds }));

  it("stores keys so that a guessed email cannot be confirmed without the secret", async () => {
    await limiter.consume("login:email:paul@example.com", 5, 60);
    const rows = await prisma.rateLimitBucket.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.key).not.toContain("paul");
    expect(rows[0]?.key).not.toBe(createHash("sha256").update("login:email:paul@example.com").digest("hex"));
  });

  it("purgeExpired removes only windows older than the given age", async () => {
    await limiter.consume("old", 5, 60);
    await advanceSeconds(120);
    await limiter.consume("fresh", 2, 600);
    expect(await limiter.purgeExpired(100)).toBe(1);
    expect((await limiter.consume("fresh", 2, 600)).allowed).toBe(true);
    expect((await limiter.consume("fresh", 2, 600)).allowed).toBe(false);
  });
});
