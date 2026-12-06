"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { staffAction, type Conversation } from "@/lib/staff-api";
import { formatKL } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { HandoffChat } from "../handoff-chat";

const REFRESH_MS = 10_000;

/**
 * Every WhatsApp chat from the last 7 days. Patients waiting for a person are
 * listed first; staff reply to them here, from the clinic number. Chats the bot
 * is handling can be read, and taken over if a person should step in.
 */
export default function MessagesPage() {
  // useSearchParams needs a Suspense boundary under Cache Components.
  return (
    <Suspense fallback={<p className="text-sm text-[var(--panacea-ink-muted)]">Loading…</p>}>
      <Messages />
    </Suspense>
  );
}

function Messages() {
  const router = useRouter();
  const pathname = usePathname();
  const selected = useSearchParams().get("phone");

  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await staffAction({ action: "list_conversations" });
    if (!result.ok) {
      setError(result.error ?? "Could not load conversations");
      return;
    }
    setError(null);
    setConversations(result.conversations ?? []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  function select(phone: string | null) {
    router.replace(phone ? `${pathname}?phone=${encodeURIComponent(phone)}` : pathname, {
      scroll: false,
    });
  }

  async function act(action: "take_over" | "resume_bot", phone: string) {
    setBusy(true);
    const result = await staffAction({ action, phone });
    if (!result.ok) setError(result.error ?? "Something went wrong");
    setBusy(false);
    await load();
  }

  // Patients waiting for a person first, then newest message first.
  const sorted = [...(conversations ?? [])].sort(
    (a, b) => Number(b.waiting) - Number(a.waiting) || b.lastAt.localeCompare(a.lastAt)
  );
  const current = sorted.find((c) => c.phone === selected) ?? null;

  return (
    <div className="grid gap-4 md:grid-cols-[19rem_1fr]">
      <section
        className={`flex flex-col gap-1.5 ${current ? "hidden md:flex" : ""}`}
        aria-label="Conversations"
      >
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        {conversations === null ? (
          <p className="text-sm text-[var(--panacea-ink-muted)]">Loading conversations…</p>
        ) : sorted.length === 0 ? (
          <p className="text-sm text-[var(--panacea-ink-muted)]">No WhatsApp messages in the last 7 days.</p>
        ) : (
          sorted.map((c) => (
            <button
              key={c.phone}
              type="button"
              onClick={() => select(c.phone)}
              className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                c.phone === selected
                  ? "border-[var(--panacea-cyan-deep)] bg-white"
                  : "border-[var(--panacea-line)] bg-white hover:border-[var(--panacea-cyan)]"
              }`}
            >
              <span className="flex items-center gap-2">
                <span className="truncate font-medium text-[var(--panacea-navy)]">
                  {c.name ?? c.phone}
                </span>
                {c.waiting ? (
                  <span className="shrink-0 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-semibold uppercase text-white">
                    Waiting
                  </span>
                ) : null}
                <span className="ml-auto shrink-0 text-[11px] text-[var(--panacea-ink-muted)]">
                  {formatKL(c.lastAt)}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-sm text-[var(--panacea-ink-muted)]">
                {c.lastDirection === "in" ? "" : "Clinic: "}
                {c.lastBody}
              </span>
            </button>
          ))
        )}
      </section>

      <section className={current ? "" : "hidden md:block"} aria-label="Chat">
        {current ? (
          <div className="rounded-xl border border-[var(--panacea-line)] bg-white p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" className="md:hidden" onClick={() => select(null)}>
                Back
              </Button>
              <span className="font-semibold text-[var(--panacea-navy)]">
                {current.name ?? "Unknown patient"}
              </span>
              <span className="text-sm text-[var(--panacea-ink-muted)]">{current.phone}</span>
              {current.waiting ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto"
                  disabled={busy}
                  onClick={() => void act("resume_bot", current.phone)}
                >
                  Return to bot
                </Button>
              ) : null}
            </div>
            <HandoffChat
              key={current.phone}
              phone={current.phone}
              canReply={current.waiting}
              readOnlyNote={
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-[var(--panacea-ink-muted)]">
                    The bot is handling this chat. Take it over to reply yourself; the bot stays
                    quiet until you return it.
                  </p>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void act("take_over", current.phone)}
                  >
                    Take over
                  </Button>
                </div>
              }
            />
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-[var(--panacea-line)] p-10 text-center text-sm text-[var(--panacea-ink-muted)]">
            Choose a conversation to read it.
          </div>
        )}
      </section>
    </div>
  );
}
