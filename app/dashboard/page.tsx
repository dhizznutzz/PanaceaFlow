"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, CalendarDays, Clock, MessageSquareWarning, UserCheck } from "lucide-react";
import { createBrowserClient } from "@/lib/supabase/client";
import { staffAction, type Handoff } from "@/lib/staff-api";
import { formatKL, formatKLTime, klAddDays, klToday } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { HandoffChat } from "./handoff-chat";
import { StatTile } from "@/components/charts/stat-tile";
import { BarChart, type Bar } from "@/components/charts/bar-chart";
import { StatusBars, type StatusDatum } from "@/components/charts/status-bars";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface AppointmentRow {
  id: string;
  slot_start: string;
  status: string;
  source: string;
  patients: { name: string; phone: string } | null;
}

const STATUS_STYLE: Record<string, { label: string; color: string }> = {
  booked: { label: "Booked", color: "var(--chart-booked)" },
  confirmed: { label: "Confirmed", color: "var(--chart-confirmed)" },
  completed: { label: "Completed", color: "var(--chart-completed)" },
  cancelled: { label: "Cancelled", color: "var(--chart-cancelled)" },
  no_show: { label: "No show", color: "var(--chart-no-show)" },
};

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function OverviewPage() {
  const [rows, setRows] = useState<AppointmentRow[]>([]);
  const [waiting, setWaiting] = useState(0);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  /** Phone whose hand-off chat is open, if any. */
  const [openChat, setOpenChat] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const today = klToday();

  const load = useCallback(async () => {
    const supabase = createBrowserClient();

    const { data, error: queryError } = await supabase
      .from("appointments")
      .select("id, slot_start, status, source, patients ( name, phone )")
      .gte("slot_start", `${today}T00:00:00+08:00`)
      .order("slot_start", { ascending: true })
      .limit(300);

    setError(queryError ? queryError.message : null);
    setRows((data ?? []) as unknown as AppointmentRow[]);

    const { count } = await supabase
      .from("queue_entries")
      .select("id", { count: "exact", head: true })
      .eq("queue_date", today)
      .eq("status", "waiting");
    setWaiting(count ?? 0);

    // conversations is service-role only, so hand-offs come via /api/staff.
    const handoffResult = await staffAction({ action: "list_handoffs" });
    setHandoffs(handoffResult.handoffs ?? []);

    setLoading(false);
  }, [today]);

  useEffect(() => {
    // Load once on mount, and again whenever the date filter changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    const supabase = createBrowserClient();
    const channel = supabase
      .channel("overview")
      .on("postgres_changes", { event: "*", schema: "public", table: "appointments" }, () =>
        void load()
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "queue_entries" }, () =>
        void load()
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [load]);

  async function setStatus(id: string, status: string) {
    setBusyId(id);
    const result = await staffAction({ action: "appointment_status", id, status });
    if (!result.ok) setError(result.error ?? "Update failed");
    setBusyId(null);
    void load();
  }

  async function resume(phone: string) {
    setBusyId(phone);
    const result = await staffAction({ action: "resume_bot", phone });
    if (!result.ok) setError(result.error ?? "Could not resume the bot");
    setBusyId(null);
    void load();
  }

  const active = useMemo(
    () => rows.filter((r) => r.status !== "cancelled" && r.status !== "no_show"),
    [rows]
  );

  // Must compare KL calendar days, not the UTC prefix of the stored instant:
  // a 9pm KL appointment is stored as 13:00 UTC the same day, but a 7am one is
  // 23:00 UTC the day before.
  const todayRows = useMemo(
    () => active.filter((r) => klDayOf(r.slot_start) === today),
    [active, today]
  );

  /** Every appointment today, cancelled ones included, for the day's list. */
  const todayAll = useMemo(
    () => rows.filter((r) => klDayOf(r.slot_start) === today),
    [rows, today]
  );

  /** Next seven KL days, counting only appointments that are still going ahead. */
  const sevenDays: Bar[] = useMemo(() => {
    const out: Bar[] = [];
    for (let i = 0; i < 7; i += 1) {
      const date = klAddDays(today, i);
      const count = active.filter((r) => klDayOf(r.slot_start) === date).length;
      const weekday = DAY_NAMES[new Date(`${date}T12:00:00Z`).getUTCDay()];
      out.push({
        label: i === 0 ? "Today" : weekday,
        sublabel: date.slice(8) + "/" + date.slice(5, 7),
        value: count,
      });
    }
    return out;
  }, [active, today]);

  const statusData: StatusDatum[] = useMemo(
    () =>
      Object.entries(STATUS_STYLE).map(([key, s]) => ({
        label: s.label,
        color: s.color,
        value: rows.filter((r) => r.status === key).length,
      })),
    [rows]
  );

  const completedToday = rows.filter(
    (r) => r.status === "completed" && klDayOf(r.slot_start) === today
  ).length;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-[var(--panacea-ink-muted)]">
        Live clinic activity. Updates automatically as bookings and the queue change.
      </p>

      {error ? (
        <p className="rounded-md border border-[var(--chart-no-show)] bg-red-50 px-3 py-2 text-sm text-[var(--chart-no-show)]">
          {error}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Today's appointments"
          value={todayRows.length}
          note={todayRows.length > 0 ? `Next at ${formatKLTime(todayRows[0].slot_start)}` : "Nothing booked yet"}
          accent="cyan"
          icon={<CalendarDays size={20} />}
        />
        <StatTile
          label="Waiting in queue"
          value={waiting}
          note={waiting === 0 ? "Queue is clear" : "Walk-ins waiting now"}
          accent="navy"
          icon={<Clock size={20} />}
        />
        <StatTile
          label="Completed today"
          value={completedToday}
          note="Seen and closed"
          accent="green"
          icon={<UserCheck size={20} />}
        />
        <StatTile
          label="Awaiting staff reply"
          value={handoffs.length}
          note={handoffs.length === 0 ? "No hand-offs open" : "Bot paused for these patients"}
          accent={handoffs.length > 0 ? "red" : "cyan"}
          icon={<MessageSquareWarning size={20} />}
        />
      </div>

      {handoffs.length > 0 ? (
        <Panel
          title="Patients waiting for a person"
          description="The bot is paused for these numbers. Reply here; messages go from the clinic's WhatsApp number. Return them to the bot when done."
        >
          <div className="flex flex-col gap-2">
            {handoffs.map((h) => (
              <div
                key={h.phone}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--panacea-line)] bg-[var(--panacea-tint)] px-3 py-2"
              >
                <span className="font-medium text-[var(--panacea-navy)]">
                  {h.name ?? "Unknown patient"}
                </span>
                <span className="text-sm text-[var(--panacea-ink-muted)]">{h.phone}</span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-[var(--panacea-navy)]">
                  {h.reason.replace(/_/g, " ")}
                </span>
                {h.since ? (
                  <span className="text-xs text-[var(--panacea-ink-muted)]">
                    since {formatKL(h.since)}
                  </span>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-auto"
                  onClick={() => setOpenChat(openChat === h.phone ? null : h.phone)}
                >
                  {openChat === h.phone ? "Close chat" : "Open chat"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyId === h.phone}
                  onClick={() => void resume(h.phone)}
                >
                  Return to bot
                </Button>
                {openChat === h.phone ? <HandoffChat phone={h.phone} /> : null}
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <Panel
          title="Appointments over the next 7 days"
          description="Cancellations and no-shows excluded, so this is the real workload."
        >
          <BarChart data={sevenDays} />
        </Panel>

        <Panel
          title="Status breakdown"
          description={`All ${rows.length} appointments from today onwards.`}
        >
          <StatusBars data={statusData} />
        </Panel>
      </div>

      <Panel
        title="Today's appointments"
        description="Cancelling notifies the patient on WhatsApp and clears their reminders."
        action={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
              {loading ? "Loading…" : "Refresh"}
            </Button>
            <Link
              href="/dashboard/appointments"
              className="inline-flex h-8 items-center gap-1 rounded-md bg-[var(--panacea-cyan-deep)] px-3 text-sm font-medium text-white hover:opacity-90"
            >
              See all <ArrowRight size={14} />
            </Link>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Patient</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {todayAll.length === 0 && !loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-[var(--panacea-ink-muted)]">
                    No appointments today.
                  </TableCell>
                </TableRow>
              ) : null}
              {todayAll.map((row) => {
                const style = STATUS_STYLE[row.status];
                return (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap text-[var(--panacea-navy)]">
                      {formatKLTime(row.slot_start)}
                    </TableCell>
                    <TableCell>{row.patients?.name ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {row.patients?.phone ?? "—"}
                    </TableCell>
                    <TableCell className="capitalize">{row.source}</TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1.5 text-sm text-[var(--panacea-navy)]">
                        <span
                          aria-hidden
                          className="inline-block size-2.5 rounded-sm"
                          style={{ backgroundColor: style?.color ?? "var(--panacea-cyan-deep)" }}
                        />
                        {style?.label ?? row.status}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === row.id || row.status === "confirmed"}
                          onClick={() => void setStatus(row.id, "confirmed")}
                        >
                          Confirm
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === row.id || row.status === "completed"}
                          onClick={() => void setStatus(row.id, "completed")}
                        >
                          Done
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === row.id || row.status === "no_show"}
                          onClick={() => void setStatus(row.id, "no_show")}
                        >
                          No show
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={busyId === row.id || row.status === "cancelled"}
                          onClick={() => {
                            const name = row.patients?.name ?? "this patient";
                            if (
                              !window.confirm(
                                `Cancel ${name}'s appointment today at ${formatKLTime(row.slot_start)}? They will be notified on WhatsApp.`
                              )
                            )
                              return;
                            void setStatus(row.id, "cancelled");
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Panel>
    </div>
  );
}

/** KL calendar date (YYYY-MM-DD) for a stored UTC instant. */
function klDayOf(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}
