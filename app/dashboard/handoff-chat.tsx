"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { staffAction, type ChatMessage } from "@/lib/staff-api";
import { formatKL } from "@/lib/format";
import { Button } from "@/components/ui/button";

/** message_log is service-role only, so realtime can't see it: poll instead. */
const POLL_MS = 5000;
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The conversation with a patient waiting for a person, and a box to reply.
 * Replies go out from the clinic's WhatsApp number, so the patient stays in the
 * same chat they were having with the bot.
 */
export function HandoffChat({
  phone,
  canReply = true,
  readOnlyNote,
}: {
  phone: string;
  /** False while the bot still owns the chat: show the history only. */
  canReply?: boolean;
  /** Shown in place of the reply box when canReply is false. */
  readOnlyNote?: React.ReactNode;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [lastInAt, setLastInAt] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const result = await staffAction({ action: "list_messages", phone });
    if (!result.ok) {
      setError(result.error ?? "Could not load the conversation");
      return;
    }
    setMessages(result.messages ?? []);
    setLastInAt(result.last_in_at ?? null);
    setLoaded(true);
  }, [phone]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Keep the newest message in view when one arrives.
  const lastId = messages.at(-1)?.id;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "nearest" });
  }, [lastId]);

  // Checked on render against the latest poll; re-polled every 5 s anyway.
  // eslint-disable-next-line react-hooks/purity
  const windowClosed = loaded && (!lastInAt || Date.now() - new Date(lastInAt).getTime() > REPLY_WINDOW_MS);

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    const result = await staffAction({ action: "send_staff_reply", phone, body: text });
    if (result.ok) {
      setDraft("");
      await load();
    } else {
      setError(result.error ?? "Could not send");
    }
    setSending(false);
  }

  return (
    <div className="mt-2 w-full rounded-lg border border-[var(--panacea-line)] bg-white">
      <div className="flex max-h-80 flex-col gap-1.5 overflow-y-auto p-3">
        {!loaded ? (
          <p className="text-sm text-[var(--panacea-ink-muted)]">Loading conversation…</p>
        ) : messages.length === 0 ? (
          <p className="text-sm text-[var(--panacea-ink-muted)]">No messages yet.</p>
        ) : (
          messages.map((m) => {
            const fromPatient = m.direction === "in";
            return (
              <div
                key={m.id}
                className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${
                  fromPatient
                    ? "self-start bg-[var(--panacea-tint)] text-[var(--panacea-navy)]"
                    : "self-end bg-[var(--panacea-navy)] text-white"
                }`}
              >
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p
                  className={`mt-1 text-[11px] ${
                    fromPatient ? "text-[var(--panacea-ink-muted)]" : "text-white/70"
                  }`}
                >
                  {fromPatient ? "Patient" : "Clinic"} · {formatKL(m.created_at)}
                </p>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <div className="border-t border-[var(--panacea-line)] p-3">
        {!canReply ? (
          readOnlyNote
        ) : windowClosed ? (
          <p className="text-sm text-[var(--panacea-ink-muted)]">
            The patient&apos;s last message was over 24 hours ago, so WhatsApp will not deliver a
            reply. Call them, or wait for them to message again.
          </p>
        ) : (
          <div className="flex items-end gap-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={2}
              maxLength={4000}
              placeholder="Reply from the clinic number… (Enter to send, Shift+Enter for a new line)"
              className="min-h-[2.5rem] flex-1 resize-y rounded-md border border-[var(--panacea-line)] px-3 py-2 text-sm outline-none focus:border-[var(--panacea-navy)]"
            />
            <Button size="sm" disabled={sending || !draft.trim()} onClick={() => void send()}>
              {sending ? "Sending…" : "Send"}
            </Button>
          </div>
        )}
        {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
      </div>
    </div>
  );
}
