"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { formatKLTime } from "@/lib/format";

const REFRESH_MS = 10_000;

interface Board {
  lastCalled: number | null;
  waiting: number;
  ticket: { number: number; status: string; ahead: number } | null;
}

function ticketLine(ticket: NonNullable<Board["ticket"]>): { headline: string; note: string } {
  switch (ticket.status) {
    case "waiting":
      return ticket.ahead === 0
        ? { headline: "You are next", note: "Please stay close to the counter." }
        : {
            headline: `${ticket.ahead} ${ticket.ahead === 1 ? "person" : "people"} ahead of you`,
            note: "This page updates by itself. We will also message you when it is your turn.",
          };
    case "called":
      return { headline: "It is your turn", note: "Please go to the counter now." };
    case "done":
      return { headline: "Visit complete", note: "Thank you for visiting. Get well soon!" };
    default:
      return {
        headline: "Your number was skipped",
        note: "Please speak to the front desk, or send 2 on WhatsApp to take a new number.",
      };
  }
}

export function QueueBoardView() {
  const raw = useSearchParams().get("n");
  const n = raw && /^\d{1,4}$/.test(raw) ? raw : null;

  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/queue/status${n ? `?n=${n}` : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setBoard((await res.json()) as Board);
      setUpdatedAt(new Date().toISOString());
      setError(null);
    } catch {
      setError("Could not reach the clinic. Retrying…");
    }
  }, [n]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    // Phones pause timers in the background: refresh as soon as the tab is back.
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const mine = board?.ticket ?? null;
  const line = mine ? ticketLine(mine) : null;

  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-5 text-center">
      <Image
        src="/logo.jpg"
        alt="Panacea Family Clinic"
        width={88}
        height={88}
        className="rounded-xl shadow-sm"
        priority
      />
      <h1 className="text-lg font-semibold text-[var(--panacea-navy)]">Walk-in queue</h1>

      {n ? (
        <section className="w-full rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-sm uppercase tracking-wide text-[var(--panacea-ink-muted)]">Your number</p>
          <p className="text-6xl font-bold text-[var(--panacea-navy)]">{n}</p>
          {board && !mine ? (
            <p className="mt-3 text-sm text-[var(--panacea-ink-muted)]">
              Number {n} is not in today&apos;s queue. Please check with the front desk.
            </p>
          ) : line ? (
            <>
              <p
                className={`mt-3 text-xl font-semibold ${
                  mine?.status === "called" ? "text-[var(--panacea-cyan-deep)]" : "text-[var(--panacea-navy)]"
                }`}
              >
                {line.headline}
              </p>
              <p className="mt-1 text-sm text-[var(--panacea-ink-muted)]">{line.note}</p>
            </>
          ) : null}
        </section>
      ) : null}

      <section className="grid w-full grid-cols-2 gap-3">
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-xs uppercase tracking-wide text-[var(--panacea-ink-muted)]">Last called</p>
          <p className="text-4xl font-bold text-[var(--panacea-navy)]">
            {board ? (board.lastCalled ?? "–") : "…"}
          </p>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-xs uppercase tracking-wide text-[var(--panacea-ink-muted)]">Waiting</p>
          <p className="text-4xl font-bold text-[var(--panacea-navy)]">{board ? board.waiting : "…"}</p>
        </div>
      </section>

      <p className="text-xs text-[var(--panacea-ink-muted)]">
        {error ?? (updatedAt ? `Updated ${formatKLTime(updatedAt)} · refreshes automatically` : "Loading…")}
      </p>
    </div>
  );
}
