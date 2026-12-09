const MAX_LENGTH = 64;

// Only trustworthy behind a reverse proxy that sets these headers; a client talking to the
// app directly can send any value, which is why sign-in is also limited per email.
export function clientIp(headers: Headers | undefined): string {
  const forwarded = headers?.get("x-forwarded-for")?.split(",")[0]?.trim();
  const candidate = forwarded || headers?.get("x-real-ip")?.trim() || "unknown";
  return candidate.slice(0, MAX_LENGTH);
}
