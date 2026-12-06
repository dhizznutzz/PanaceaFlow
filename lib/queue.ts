import { createServerClient } from "@/lib/supabase/server";
import { klToday } from "@/lib/clinic";

export interface QueueEntry {
  id: string;
  queue_date: string;
  number: number;
  name: string;
  phone: string | null;
  status: string;
}

export type JoinResult =
  | { ok: true; number: number; ahead: number }
  | { ok: false; reason: "already_waiting" | "error"; number?: number; ahead?: number };

/** Allocate the next queue number for today and insert a waiting entry.
 *  The unique (queue_date, number) constraint is the lock: on a 23505 collision
 *  we simply retry with a freshly read maximum. */
export async function joinQueue(name: string, phone: string | null): Promise<JoinResult> {
  const supabase = createServerClient();
  const date = klToday();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    // Checked on every attempt, not once: with the one-waiting-ticket-per-phone
    // index (migration 005), a 23505 can also mean this phone's own concurrent
    // message just took a number, and then the answer is that ticket.
    if (phone) {
      const existing = await waitingNumber(date, phone);
      if (existing !== null) {
        return {
          ok: false,
          reason: "already_waiting",
          number: existing,
          ahead: await aheadOf(date, existing),
        };
      }
    }

    const { data: last } = await supabase
      .from("queue_entries")
      .select("number")
      .eq("queue_date", date)
      .order("number", { ascending: false })
      .limit(1);

    const next = ((last?.[0] as { number: number } | undefined)?.number ?? 0) + 1;

    const { error } = await supabase
      .from("queue_entries")
      .insert({ queue_date: date, number: next, name, phone, status: "waiting" });

    if (!error) return { ok: true, number: next, ahead: await aheadOf(date, next) };
    if (error.code !== "23505") {
      console.error("[queue] insert failed", error.message);
      return { ok: false, reason: "error" };
    }
    // 23505 means another entry claimed this number first; loop and retry.
  }

  return { ok: false, reason: "error" };
}

async function aheadOf(date: string, number: number): Promise<number> {
  const supabase = createServerClient();
  const { count } = await supabase
    .from("queue_entries")
    .select("id", { count: "exact", head: true })
    .eq("queue_date", date)
    .eq("status", "waiting")
    .lt("number", number);
  return count ?? 0;
}

/**
 * The number this phone is waiting on today, or null.
 *
 * Not maybeSingle(): that errors when two rows match, the error was ignored,
 * and "error" read as "not in the queue" — so one duplicate ticket made every
 * later "2" create another. The earliest waiting ticket is the one that counts.
 */
async function waitingNumber(date: string, phone: string): Promise<number | null> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("queue_entries")
    .select("number")
    .eq("queue_date", date)
    .eq("phone", phone)
    .eq("status", "waiting")
    .order("number", { ascending: true })
    .limit(1);
  if (error) throw new Error(`[queue] lookup failed: ${error.message}`);
  return (data?.[0] as { number: number } | undefined)?.number ?? null;
}

export type TodayTicket =
  | { status: "waiting"; number: number; ahead: number }
  | { status: "called"; number: number; name: string }
  | { status: "closed"; number: number }
  | null;

/**
 * Where this phone stands in today's queue, whatever the ticket's status.
 *
 * "2" means "join, or tell me where I am". Looking only at waiting tickets made
 * a patient who had just been called, or whose ticket staff had closed, get a
 * brand-new number at the back when all they wanted was their position.
 */
export async function todayTicketFor(phone: string): Promise<TodayTicket> {
  const supabase = createServerClient();
  const date = klToday();
  const { data, error } = await supabase
    .from("queue_entries")
    .select("number, name, status")
    .eq("queue_date", date)
    .eq("phone", phone)
    .order("number", { ascending: true });
  if (error) throw new Error(`[queue] lookup failed: ${error.message}`);

  const rows = (data ?? []) as { number: number; name: string; status: string }[];
  const waiting = rows.find((r) => r.status === "waiting");
  if (waiting) {
    return { status: "waiting", number: waiting.number, ahead: await aheadOf(date, waiting.number) };
  }
  const called = rows.findLast((r) => r.status === "called");
  if (called) return { status: "called", number: called.number, name: called.name };
  const last = rows.at(-1);
  return last ? { status: "closed", number: last.number } : null;
}

export interface QueueBoard {
  date: string;
  /** Highest number staff have called today (called, done or skipped), or null. */
  lastCalled: number | null;
  /** Tickets still waiting today. */
  waiting: number;
  /** The ticket asked about, when a number was given and exists today. */
  ticket: { number: number; status: string; ahead: number } | null;
}

/**
 * Today's queue at a glance, for the public /queue page. Counts and numbers
 * only — never names or phone numbers, since the page needs no login.
 */
export async function queueBoard(number: number | null): Promise<QueueBoard> {
  const supabase = createServerClient();
  const date = klToday();

  const [called, waitingCount, own] = await Promise.all([
    supabase
      .from("queue_entries")
      .select("number")
      .eq("queue_date", date)
      .neq("status", "waiting")
      .order("number", { ascending: false })
      .limit(1),
    supabase
      .from("queue_entries")
      .select("id", { count: "exact", head: true })
      .eq("queue_date", date)
      .eq("status", "waiting"),
    number === null
      ? Promise.resolve({ data: null, error: null })
      : supabase
          .from("queue_entries")
          .select("number, status")
          .eq("queue_date", date)
          .eq("number", number)
          .maybeSingle(),
  ]);
  const failed = called.error ?? waitingCount.error ?? own.error;
  if (failed) throw new Error(`[queue] board failed: ${failed.message}`);

  const row = own.data as { number: number; status: string } | null;
  return {
    date,
    lastCalled: (called.data?.[0] as { number: number } | undefined)?.number ?? null,
    waiting: waitingCount.count ?? 0,
    ticket: row
      ? {
          number: row.number,
          status: row.status,
          ahead: row.status === "waiting" ? await aheadOf(date, row.number) : 0,
        }
      : null,
  };
}

/**
 * Link to the live queue page, personalised with a ticket number.
 * NEXT_PUBLIC_SITE_URL wins; on Vercel the production domain is used. Null if
 * neither is known, so messages simply leave the link out.
 */
export function queueLink(number: number): string | null {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const base = explicit || (vercel ? `https://${vercel}` : null);
  return base ? `${base}/queue?n=${number}` : null;
}

export interface CallNextResult {
  called: QueueEntry | null;
  /** Patient now two places from the front, worth a heads-up message. */
  nearAlert: QueueEntry | null;
}

export async function callNext(): Promise<CallNextResult> {
  const supabase = createServerClient();
  const date = klToday();

  const { data: waiting } = await supabase
    .from("queue_entries")
    .select("id, queue_date, number, name, phone, status")
    .eq("queue_date", date)
    .eq("status", "waiting")
    .order("number", { ascending: true })
    .limit(3);

  const queue = (waiting ?? []) as QueueEntry[];
  if (queue.length === 0) return { called: null, nearAlert: null };

  const next = queue[0];
  const { error } = await supabase
    .from("queue_entries")
    .update({ status: "called" })
    .eq("id", next.id)
    .eq("status", "waiting");
  if (error) {
    console.error("[queue] call next failed", error.message);
    return { called: null, nearAlert: null };
  }

  // queue[2] is now two away from the front.
  const upcoming = queue[2] ?? null;
  if (upcoming?.phone) {
    await supabase
      .from("queue_entries")
      .update({ near_alert_at: new Date().toISOString() })
      .eq("id", upcoming.id)
      .is("near_alert_at", null);
  }

  return { called: next, nearAlert: upcoming?.phone ? upcoming : null };
}

export async function setQueueStatus(id: string, status: string): Promise<boolean> {
  const supabase = createServerClient();
  const { error } = await supabase.from("queue_entries").update({ status }).eq("id", id);
  if (error) {
    console.error("[queue] status update failed", error.message);
    return false;
  }
  return true;
}
