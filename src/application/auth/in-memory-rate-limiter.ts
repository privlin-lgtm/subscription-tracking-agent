import type { Clock, RateLimitDecision, RateLimiter } from "@/domain/ports";

type Bucket = { count: number; windowStartMs: number };

export class InMemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly clock: Clock = { now: () => new Date() }) {}

  async consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitDecision> {
    const nowMs = this.clock.now().getTime();
    const windowMs = windowSeconds * 1000;
    const existing = this.buckets.get(key);
    const bucket =
      existing && nowMs - existing.windowStartMs < windowMs
        ? { count: existing.count + 1, windowStartMs: existing.windowStartMs }
        : { count: 1, windowStartMs: nowMs };
    this.buckets.set(key, bucket);
    return {
      allowed: bucket.count <= limit,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.windowStartMs + windowMs - nowMs) / 1000)),
    };
  }

  async reset(key: string): Promise<void> {
    this.buckets.delete(key);
  }
}
