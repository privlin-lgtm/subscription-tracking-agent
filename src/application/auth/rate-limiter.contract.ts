import { expect, it } from "vitest";
import type { RateLimiter } from "@/domain/ports";

export type RateLimiterHarness = {
  limiter: RateLimiter;
  /** Moves time forward for this limiter (a fake clock, or rewinding the stored window). */
  advanceSeconds(seconds: number): Promise<void>;
};

/** Behaviour every RateLimiter must have. Run against the in-memory one and the Postgres one. */
export function describeRateLimiterContract(setup: () => Promise<RateLimiterHarness>): void {
  it("allows attempts up to the limit and refuses the next one", async () => {
    const { limiter } = await setup();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect((await limiter.consume("k", 3, 60)).allowed).toBe(true);
    }
    const refused = await limiter.consume("k", 3, 60);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThan(0);
    expect(refused.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it("keeps refusing for the rest of the window, counted from the first attempt", async () => {
    const { limiter, advanceSeconds } = await setup();
    await limiter.consume("k", 1, 60);
    await advanceSeconds(30);
    const refused = await limiter.consume("k", 1, 60);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeLessThanOrEqual(30);
  });

  it("allows attempts again once the window has passed", async () => {
    const { limiter, advanceSeconds } = await setup();
    await limiter.consume("k", 1, 60);
    expect((await limiter.consume("k", 1, 60)).allowed).toBe(false);
    await advanceSeconds(61);
    expect((await limiter.consume("k", 1, 60)).allowed).toBe(true);
  });

  it("counts attempts made at the same moment exactly once each", async () => {
    const { limiter } = await setup();
    const decisions = await Promise.all(Array.from({ length: 20 }, () => limiter.consume("k", 5, 60)));
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(5);
  });

  it("counts each key on its own", async () => {
    const { limiter } = await setup();
    await limiter.consume("a", 1, 60);
    expect((await limiter.consume("a", 1, 60)).allowed).toBe(false);
    expect((await limiter.consume("b", 1, 60)).allowed).toBe(true);
  });

  it("reset clears one key and leaves the others", async () => {
    const { limiter } = await setup();
    await limiter.consume("a", 1, 60);
    await limiter.consume("b", 1, 60);
    await limiter.reset("a");
    expect((await limiter.consume("a", 1, 60)).allowed).toBe(true);
    expect((await limiter.consume("b", 1, 60)).allowed).toBe(false);
  });

  it("purgeExpired removes only windows older than the given age", async () => {
    const { limiter, advanceSeconds } = await setup();
    await limiter.consume("old", 5, 60);
    await advanceSeconds(120);
    await limiter.consume("fresh", 5, 600);
    expect(await limiter.purgeExpired(100)).toBe(1);
    // "fresh" kept its count: a second attempt is attempt 2 of 2, a third is refused.
    expect((await limiter.consume("fresh", 2, 600)).allowed).toBe(true);
    expect((await limiter.consume("fresh", 2, 600)).allowed).toBe(false);
  });
}
