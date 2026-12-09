import { appConfig } from "@/shared/config";

const MAX_LENGTH = 64;

export function clientIp(headers: Headers | undefined, trustedProxyHops = appConfig.trustedProxyHops): string {
  const chain = (headers?.get("x-forwarded-for") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const candidate = trustedProxyHops > 0 ? chain[chain.length - trustedProxyHops] : undefined;
  return (candidate ?? "unknown").slice(0, MAX_LENGTH);
}
