const MAX_LENGTH = 64;

/**
 * The address to rate-limit a request by: the first entry of X-Forwarded-For, else
 * X-Real-IP, else "unknown". Those headers are only trustworthy behind a reverse proxy that
 * sets them (the planned deployment); a client talking to the app directly can send any
 * value, which is why sign-in is also limited per email. See docs/phase8-security-review.md, S10.
 */
export function clientIp(headers: Headers | undefined): string {
  const forwarded = headers?.get("x-forwarded-for")?.split(",")[0]?.trim();
  const candidate = forwarded || headers?.get("x-real-ip")?.trim() || "unknown";
  return candidate.slice(0, MAX_LENGTH);
}
