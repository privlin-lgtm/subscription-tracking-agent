import { describe, expect, it } from "vitest";
import { clientIp } from "@/infrastructure/http/client-ip";

function forwarded(value: string) {
  return new Headers({ "x-forwarded-for": value });
}

describe("clientIp", () => {
  it("takes the entry the one trusted proxy appended, not what the client sent before it", () => {
    expect(clientIp(forwarded("6.6.6.6, 203.0.113.7"), 1)).toBe("203.0.113.7");
    expect(clientIp(forwarded("203.0.113.7"), 1)).toBe("203.0.113.7");
  });

  it("counts back from the right by the number of trusted proxies", () => {
    expect(clientIp(forwarded("6.6.6.6, 203.0.113.7, 10.0.0.1"), 2)).toBe("203.0.113.7");
  });

  it("ignores the header when no proxy is trusted", () => {
    expect(clientIp(forwarded("203.0.113.7"), 0)).toBe("unknown");
  });

  it("returns \"unknown\" when the header is missing, empty or shorter than the trusted chain", () => {
    expect(clientIp(new Headers(), 1)).toBe("unknown");
    expect(clientIp(forwarded("  "), 1)).toBe("unknown");
    expect(clientIp(forwarded("203.0.113.7"), 2)).toBe("unknown");
    expect(clientIp(undefined, 1)).toBe("unknown");
  });

  it("does not trust X-Real-IP, which a direct client can set", () => {
    expect(clientIp(new Headers({ "x-real-ip": "198.51.100.4" }), 1)).toBe("unknown");
  });

  it("caps the length so a made-up header cannot store an arbitrarily long key", () => {
    expect(clientIp(forwarded("9".repeat(500)), 1).length).toBeLessThanOrEqual(64);
  });
});
