import { createHash } from "node:crypto";
import type { RateLimitDecision, RateLimiter } from "@/domain/ports";
import { prisma } from "@/infrastructure/db/prisma";

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export class PrismaRateLimiter implements RateLimiter {
  async consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitDecision> {
    // One statement, so concurrent attempts on the same key cannot both read the old count.
    // Time is Postgres's clock, shared by every process of the app.
    const rows = await prisma.$queryRaw<Array<{ count: number; retryAfterSeconds: number }>>`
      WITH w AS (SELECT make_interval(secs => ${windowSeconds}::double precision) AS len)
      INSERT INTO "RateLimitBucket" AS b ("key", "count", "windowStart")
      VALUES (${hashKey(key)}, 1, now())
      ON CONFLICT ("key") DO UPDATE SET ("count", "windowStart") = (
        SELECT
          CASE WHEN expired THEN 1 ELSE b."count" + 1 END,
          CASE WHEN expired THEN now() ELSE b."windowStart" END
        FROM (SELECT b."windowStart" <= now() - w.len AS expired FROM w) e
      )
      RETURNING
        b."count" AS "count",
        ceil(extract(epoch FROM (b."windowStart" + (SELECT len FROM w) - now())))::int AS "retryAfterSeconds"`;
    const row = rows[0];
    if (!row) {
      throw new Error("Rate limit counter did not return a row");
    }
    return { allowed: row.count <= limit, retryAfterSeconds: Math.max(1, row.retryAfterSeconds) };
  }

  async reset(key: string): Promise<void> {
    await prisma.rateLimitBucket.deleteMany({ where: { key: hashKey(key) } });
  }

  async purgeExpired(olderThanSeconds: number): Promise<number> {
    return prisma.$executeRaw`
      DELETE FROM "RateLimitBucket"
      WHERE "windowStart" < now() - make_interval(secs => ${olderThanSeconds}::double precision)`;
  }
}
