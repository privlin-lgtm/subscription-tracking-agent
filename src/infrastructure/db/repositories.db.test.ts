import { afterAll, describe, expect, it } from "vitest";
import { ConflictError } from "@/domain/errors";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("PrismaUserRepository (Postgres)", async () => {
  if (!url) {
    return;
  }
  process.env.DATABASE_URL = url;
  const { prisma } = await import("@/infrastructure/db/prisma");
  const { PrismaAuditRepository, PrismaExchangeRateRepository, PrismaUserRepository } = await import(
    "@/infrastructure/db/repositories"
  );
  const users = new PrismaUserRepository();
  const email = `race-${Date.now()}@example.com`;
  const auditEmail = `audit-${Date.now()}@example.com`;

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: [email, auditEmail] } } });
    await prisma.exchangeRate.deleteMany({ where: { baseCurrency: "XTS" } });
    await prisma.$disconnect();
  });

  it("answers a second create for the same email with ConflictError, not a raw database error", async () => {
    const results = await Promise.allSettled([users.create(email, "hash"), users.create(email, "hash")]);
    const rejected = results.filter((result) => result.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(ConflictError);
    expect(await prisma.user.count({ where: { email } })).toBe(1);
  });

  it("finds the newest audit row among the given actions", async () => {
    const audit = new PrismaAuditRepository();
    const user = await users.create(auditEmail, "hash");
    expect(await audit.latestByActions(user.id, ["gmail.sync", "gmail.sync_failed"])).toBeNull();

    const at = (iso: string, action: string) =>
      prisma.auditLog.create({ data: { userId: user.id, action, actor: "system", details: {}, createdAt: new Date(iso) } });
    await at("2026-12-01T10:00:00Z", "gmail.sync");
    await at("2026-12-02T10:00:00Z", "gmail.sync_failed");
    await at("2026-12-03T10:00:00Z", "subscription.update");

    const latest = await audit.latestByActions(user.id, ["gmail.sync", "gmail.sync_failed"]);
    expect(latest?.action).toBe("gmail.sync_failed");
  });

  it("reports when rates for a base were last fetched", async () => {
    const rates = new PrismaExchangeRateRepository();
    expect(await rates.latestFetchedAt("XTS")).toBeNull();

    const row = (quote: string) => ({ base: "XTS", quote, rate: 2, rateDate: "2026-12-01", source: "test" });
    await rates.saveRates([row("USD")], new Date("2026-12-01T06:00:00Z"));
    await rates.saveRates([row("EUR")], new Date("2026-12-02T06:00:00Z"));

    expect(await rates.latestFetchedAt("XTS")).toEqual(new Date("2026-12-02T06:00:00Z"));
  });
});
