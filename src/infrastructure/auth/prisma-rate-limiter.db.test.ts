import { afterAll, beforeEach, describe } from "vitest";
import { describeRateLimiterContract } from "@/application/auth/rate-limiter.contract";

// Runs the same contract as the in-memory limiter against a real Postgres. Needs a migrated
// database in TEST_DATABASE_URL (CI provides one); skipped otherwise. It empties the
// RateLimitBucket table, so never point it at a database whose counters matter.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("PrismaRateLimiter (Postgres)", async () => {
  if (!url) {
    return;
  }
  process.env.DATABASE_URL = url;
  const { prisma } = await import("@/infrastructure/db/prisma");
  const { PrismaRateLimiter } = await import("@/infrastructure/auth/prisma-rate-limiter");

  beforeEach(async () => {
    await prisma.rateLimitBucket.deleteMany();
  });
  afterAll(async () => {
    await prisma.rateLimitBucket.deleteMany();
    await prisma.$disconnect();
  });

  describeRateLimiterContract(async () => ({
    limiter: new PrismaRateLimiter(),
    // The limiter reads Postgres's clock, so "time passing" is moving every window back.
    advanceSeconds: async (seconds) => {
      await prisma.$executeRaw`
        UPDATE "RateLimitBucket"
        SET "windowStart" = "windowStart" - make_interval(secs => ${seconds}::double precision)`;
    },
  }));
});
