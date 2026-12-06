import type { Metadata } from "next";
import { Suspense } from "react";
import { QueueBoardView } from "./queue-board";

export const metadata: Metadata = {
  title: "Walk-in queue · Panacea Family Clinic",
  description: "Live walk-in queue at Panacea Family Clinic.",
};

/**
 * Public live queue page, sent to walk-in patients on WhatsApp so they can
 * check their place themselves. /queue?n=7 personalises it for ticket 7.
 */
export default function QueuePage() {
  return (
    <main className="flex min-h-screen flex-col items-center bg-[var(--panacea-tint)] px-4 py-8">
      {/* useSearchParams needs a Suspense boundary with Cache Components. */}
      <Suspense fallback={<p className="mt-20 text-[var(--panacea-ink-muted)]">Loading the queue…</p>}>
        <QueueBoardView />
      </Suspense>
    </main>
  );
}
