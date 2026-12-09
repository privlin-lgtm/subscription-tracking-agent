import { afterAll, describe, expect, it } from "vitest";
import { ConflictError } from "@/domain/errors";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("PrismaUserRepository (Postgres)", async () => {
  if (!url) {
    return;
  }
  process.env.DATABASE_URL = url;
  const { prisma } = await import("@/infrastructure/db/prisma");
  const { PrismaUserRepository } = await import("@/infrastructure/db/repositories");
  const users = new PrismaUserRepository();
  const email = `race-${Date.now()}@example.com`;

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.$disconnect();
  });

  it("answers a second create for the same email with ConflictError, not a raw database error", async () => {
    const results = await Promise.allSettled([users.create(email, "hash"), users.create(email, "hash")]);
    const rejected = results.filter((result) => result.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(ConflictError);
    expect(await prisma.user.count({ where: { email } })).toBe(1);
  });
});
