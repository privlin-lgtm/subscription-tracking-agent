import { describe, expect, it } from "vitest";
import { clientIp } from "@/infrastructure/http/client-ip";

function headers(init: Record<string, string>) {
  return new Headers(init);
}

describe("clientIp", () => {
  it("takes the first address in X-Forwarded-For", () => {
    expect(clientIp(headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1, 10.0.0.2" }))).toBe("203.0.113.7");
  });

  it("falls back to X-Real-IP", () => {
    expect(clientIp(headers({ "x-real-ip": " 198.51.100.4 " }))).toBe("198.51.100.4");
  });

  it("returns \"unknown\" when no header names the client, so those requests share one bucket", () => {
    expect(clientIp(headers({}))).toBe("unknown");
    expect(clientIp(headers({ "x-forwarded-for": "  " }))).toBe("unknown");
    expect(clientIp(undefined)).toBe("unknown");
  });

  it("caps the length so a made-up header cannot store an arbitrarily long key", () => {
    expect(clientIp(headers({ "x-forwarded-for": "9".repeat(500) })).length).toBeLessThanOrEqual(64);
  });
});
