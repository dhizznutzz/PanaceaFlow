"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { formatKLTime } from "@/lib/format";

const STORAGE_KEY = "panaceaflow-demo-phone";
// Picks up staff replies and "your turn" queue calls sent from the dashboard.
const POLL_MS = 3_000;
const QUICK_REPLIES = ["Hi", "1", "2", "3", "4", "staff", "menu"];

interface ChatMessage {
  id: string;
  direction: "in" | "out";
  body: string | null;
  created_at: string;
}

/** Same range lib/demo.ts accepts: +60990 and seven random digits. */
function newDemoPhone(): string {
  const digits = Array.from(crypto.getRandomValues(new Uint8Array(7)), (b) => b % 10).join("");
  return `+60990${digits}`;
}

/** WhatsApp-style *bold* and clickable links, without using innerHTML. */
function formatBody(body: string): ReactNode {
  return body.split(/(https?:\/\/\S+|\*[^*\n]+\*)/g).map((part, i) => {
    if (/^https?:\/\//.test(part)) {
      return (
        <a key={i} href={part} target="_blank" rel="noreferrer" className="break-all text-[var(--panacea-cyan-deep)] underline">
          {part}
        </a>
      );
    }
    if (/^\*[^*\n]+\*$/.test(part)) return <strong key={i}>{part.slice(1, -1)}</strong>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

export function BotChat() {
  const [phone, setPhone] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stored = localStorage.getItem(STORAGE_KEY);
    if (!stored || !/^\+60990\d{7}$/.test(stored)) {
      stored = newDemoPhone();
      localStorage.setItem(STORAGE_KEY, stored);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPhone(stored);
  }, []);

  const load = useCallback(async () => {
    if (!phone) return;
    try {
      const res = await fetch(`/api/try-bot?phone=${encodeURIComponent(phone)}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { messages: ChatMessage[] };
      setMessages((prev) =>
        prev.length === json.messages.length && prev.at(-1)?.id === json.messages.at(-1)?.id
          ? prev
          : json.messages
      );
    } catch {
      setError("Could not reach the clinic. Retrying…");
    }
  }, [phone]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  async function send(text: string) {
    const body = text.trim();
    if (!phone || !body || sending) return;
    setSending(true);
    setError(null);
    setDraft("");
    // Show the patient's message straight away; the reload replaces it.
    setMessages((prev) => [
      ...prev,
      { id: `local-${Date.now()}`, direction: "in", body, created_at: new Date().toISOString() },
    ]);
    try {
      const res = await fetch("/api/try-bot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, text: body }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setError(json.error ?? "Message not sent. Please try again.");
      }
    } catch {
      setError("Message not sent. Please check your connection.");
    } finally {
      await load();
      setSending(false);
    }
  }

  function startOver() {
    const fresh = newDemoPhone();
    localStorage.setItem(STORAGE_KEY, fresh);
    setMessages([]);
    setError(null);
    setPhone(fresh);
  }

  return (
    <div className="flex h-[calc(100dvh-3rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-sm">
      <header className="flex items-center gap-3 bg-[var(--panacea-navy)] px-4 py-3 text-white">
        <Image src="/logo.jpg" alt="" width={40} height={40} className="rounded-full bg-white" priority />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">Panacea Family Clinic</p>
          <p className="truncate text-xs text-white/70">
            {sending ? "typing…" : "WhatsApp assistant · web demo"}
          </p>
        </div>
        <button
          type="button"
          onClick={startOver}
          className="rounded-lg px-2 py-1 text-xs text-white/80 hover:bg-white/10 hover:text-white"
        >
          New chat
        </button>
      </header>

      <p className="border-b border-[var(--panacea-line)] bg-[var(--panacea-tint)] px-4 py-2 text-xs text-[var(--panacea-ink-muted)]">
        This is the real bot, running in your browser as a test patient
        {phone ? <> (<span className="font-mono">{phone}</span>)</> : null}. Bookings and queue numbers
        appear in the staff dashboard. Please use made-up names.
      </p>

      <div className="flex-1 space-y-2 overflow-y-auto bg-[#efeae2] px-3 py-4">
        {messages.length === 0 && !sending ? (
          <p className="mt-10 text-center text-sm text-[var(--panacea-ink-muted)]">
            Say <strong>Hi</strong> to start.
          </p>
        ) : null}
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.direction === "in" ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-sm shadow-sm ${
                m.direction === "in" ? "rounded-tr-sm bg-[#d9fdd3]" : "rounded-tl-sm bg-white"
              }`}
            >
              {formatBody(m.body ?? "")}
              <span className="ml-2 inline-block translate-y-1 text-[10px] text-[var(--panacea-ink-muted)]">
                {formatKLTime(m.created_at)}
              </span>
            </div>
          </div>
        ))}
        {sending ? (
          <div className="flex justify-start">
            <div className="rounded-xl rounded-tl-sm bg-white px-3 py-2 text-sm text-[var(--panacea-ink-muted)] shadow-sm">
              …
            </div>
          </div>
        ) : null}
        <div ref={endRef} />
      </div>

      {error ? <p className="bg-red-50 px-4 py-1 text-xs text-red-700">{error}</p> : null}

      <div className="flex gap-2 overflow-x-auto border-t border-[var(--panacea-line)] px-3 py-2">
        {QUICK_REPLIES.map((q) => (
          <button
            key={q}
            type="button"
            disabled={sending || !phone}
            onClick={() => void send(q)}
            className="shrink-0 rounded-full border border-[var(--panacea-line)] px-3 py-1 text-xs text-[var(--panacea-navy)] hover:bg-[var(--panacea-tint)] disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      <form
        className="flex gap-2 px-3 pb-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={500}
          placeholder="Type a message"
          aria-label="Message"
          className="min-w-0 flex-1 rounded-full border border-[var(--panacea-line)] px-4 py-2 text-sm outline-none focus:border-[var(--panacea-cyan)]"
        />
        <button
          type="submit"
          disabled={sending || !phone || !draft.trim()}
          className="rounded-full bg-[var(--panacea-cyan-deep)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </div>
  );
}
