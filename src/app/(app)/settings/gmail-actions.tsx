"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Outcome = { ok: boolean; text: string };

async function readOutcome(response: Response, fallback: string): Promise<Outcome> {
  const body = (await response.json().catch(() => null)) as { message?: unknown; error?: unknown } | null;
  if (response.ok) {
    return { ok: true, text: typeof body?.message === "string" ? body.message : fallback };
  }
  return { ok: false, text: typeof body?.error === "string" ? body.error : `Request failed (${response.status}).` };
}

export function GmailActions({ connected }: { connected: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function run(url: string, fallback: string) {
    setPending(true);
    setOutcome(null);
    try {
      setOutcome(await readOutcome(await fetch(url, { method: "POST" }), fallback));
    } catch {
      setOutcome({ ok: false, text: "Could not reach the app. Check that it is still running, then try again." });
    }
    setPending(false);
    router.refresh();
  }

  return (
    <div className="mt-4">
      <div className="flex gap-2">
        {connected ? (
          <>
            <button
              className="rounded-lg bg-accent-500 px-3 py-2 text-sm text-white disabled:opacity-60"
              disabled={pending}
              onClick={() => run("/api/gmail/sync", "Sync finished.")}
              type="button"
            >
              {pending ? "Working…" : "Sync now"}
            </button>
            <button
              className="rounded-lg border px-3 py-2 text-sm disabled:opacity-60"
              disabled={pending}
              onClick={() => run("/api/gmail/disconnect", "Gmail disconnected.")}
              type="button"
            >
              Disconnect
            </button>
          </>
        ) : (
          <a className="rounded-lg bg-accent-500 px-3 py-2 text-sm text-white" href="/api/gmail/connect">
            Connect Gmail
          </a>
        )}
      </div>
      {outcome ? (
        <p className={`mt-3 text-sm ${outcome.ok ? "text-green-700" : "text-red-700"}`} role="status">
          {outcome.text}
        </p>
      ) : null}
    </div>
  );
}
