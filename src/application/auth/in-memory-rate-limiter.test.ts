import { describe } from "vitest";
import { InMemoryRateLimiter } from "@/application/auth/in-memory-rate-limiter";
import { describeRateLimiterContract } from "@/application/auth/rate-limiter.contract";

describe("InMemoryRateLimiter", () => {
  describeRateLimiterContract(async () => {
    let now = new Date("2026-12-08T12:00:00.000Z").getTime();
    return {
      limiter: new InMemoryRateLimiter({ now: () => new Date(now) }),
      advanceSeconds: async (seconds) => {
        now += seconds * 1000;
      },
    };
  });
});
