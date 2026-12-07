"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BellRing } from "lucide-react";
import { createBrowserClient } from "@/lib/supabase/client";
import { staffAction } from "@/lib/staff-api";
import { formatKLDate, formatKLTime, klToday } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import {
  APPOINTMENT_STATUS,
  AppointmentStatus,
  VISIT_TYPES,
} from "@/components/appointment-status";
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
  patient_id: string;
  doctor_id: string | null;
  visit_type: string | null;
  patients: { name: string; phone: string } | null;
}

interface Doctor {
  id: string;
  name: string;
  is_active: boolean;
}

const inputClass =
  "h-9 rounded-md border border-[var(--panacea-line)] bg-white px-2 text-sm text-[var(--panacea-navy)]";

const cellSelect =
  "h-8 max-w-40 rounded-md border border-[var(--panacea-line)] bg-white px-1.5 text-sm text-[var(--panacea-navy)] disabled:opacity-60";

export default function AppointmentsPage() {
  const [rows, setRows] = useState<AppointmentRow[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [from, setFrom] = useState(klToday());
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // When the list was last loaded; past appointments can't be reminded.
  const [loadedAt, setLoadedAt] = useState(0);

  const load = useCallback(async () => {
    const supabase = createBrowserClient();
    const [{ data, error: queryError }, { data: doctorData }] = await Promise.all([
      supabase
        .from("appointments")
        .select(
          "id, slot_start, status, patient_id, doctor_id, visit_type, patients ( name, phone )"
        )
        .gte("slot_start", `${from}T00:00:00+08:00`)
        .order("slot_start", { ascending: true })
        .limit(500),
      supabase.from("doctors").select("id, name, is_active").order("name"),
    ]);

    setError(queryError ? queryError.message : null);
    setRows((data ?? []) as unknown as AppointmentRow[]);
    setDoctors((doctorData ?? []) as Doctor[]);
    setLoadedAt(Date.now());
    setLoading(false);
  }, [from]);

  useEffect(() => {
    // Load on mount and whenever the date filter changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    const supabase = createBrowserClient();
    const channel = supabase
      .channel("appointments-page")
      .on("postgres_changes", { event: "*", schema: "public", table: "appointments" }, () =>
        void load()
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [load]);

  async function sendReminder(row: AppointmentRow) {
    const name = row.patients?.name ?? "this patient";
    const when = `${formatKLDate(row.slot_start)} at ${formatKLTime(row.slot_start)}`;
    if (!window.confirm(`Send a WhatsApp reminder to ${name} for ${when}?`)) return;

    setBusyId(row.id);
    setNotice(null);
    const result = await staffAction({ action: "send_reminder", id: row.id });
    setBusyId(null);
    if (!result.ok) {
      setError(result.error ?? "Could not send the reminder");
      return;
    }
    setError(null);
    setNotice(`Reminder sent to ${name}.`);
  }

  async function setStatus(id: string, status: string) {
    setBusyId(id);
    const result = await staffAction({ action: "appointment_status", id, status });
    if (!result.ok) setError(result.error ?? "Update failed");
    setBusyId(null);
    void load();
  }

  /** Set an appointment's doctor or visit type (a plain update, allowed for all staff). */
  async function setDetail(id: string, patch: { doctor_id?: string | null; visit_type?: string | null }) {
    setBusyId(id);
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    const supabase = createBrowserClient();
    const { error: updateError } = await supabase.from("appointments").update(patch).eq("id", id);
    if (updateError) setError(updateError.message);
    setBusyId(null);
    if (updateError) void load();
  }

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (!q) return true;
      const name = r.patients?.name?.toLowerCase() ?? "";
      const phone = r.patients?.phone ?? "";
      return name.includes(q) || phone.includes(q);
    });
  }, [rows, statusFilter, search]);

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-[var(--panacea-ink-muted)]">
        All booked appointments. Updates automatically when bookings change.
      </p>

      {error ? (
        <p className="rounded-md border border-[var(--chart-no-show)] bg-red-50 px-3 py-2 text-sm text-[var(--chart-no-show)]">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="rounded-md border border-[var(--chart-completed)] bg-green-50 px-3 py-2 text-sm text-[var(--panacea-navy)]">
          {notice}
        </p>
      ) : null}

      <Panel
        title="Appointment list"
        description={`${visible.length} of ${rows.length} appointments from ${from} onwards. Cancelling notifies the patient on WhatsApp.`}
        action={
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-[var(--panacea-ink-muted)]">
              Search
              <input
                type="search"
                placeholder="Name or phone"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`${inputClass} w-44`}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[var(--panacea-ink-muted)]">
              Status
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className={inputClass}
              >
                <option value="all">All</option>
                {Object.entries(APPOINTMENT_STATUS).map(([key, s]) => (
                  <option key={key} value={key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-[var(--panacea-ink-muted)]">
              From
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className={inputClass}
              />
            </label>
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
              {loading ? "Loading…" : "Refresh"}
            </Button>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Time</TableHead>
                <TableHead>Doctor</TableHead>
                <TableHead>Patient</TableHead>
                <TableHead>Visit type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.length === 0 && !loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-[var(--panacea-ink-muted)]">
                    No appointments match these filters.
                  </TableCell>
                </TableRow>
              ) : null}
              {visible.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-nowrap text-[var(--panacea-navy)]">
                    {formatKLDate(row.slot_start)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-[var(--panacea-navy)]">
                    {formatKLTime(row.slot_start)}
                  </TableCell>
                  <TableCell>
                    <select
                      aria-label="Doctor"
                      value={row.doctor_id ?? ""}
                      disabled={busyId === row.id}
                      onChange={(e) =>
                        void setDetail(row.id, { doctor_id: e.target.value || null })
                      }
                      className={cellSelect}
                    >
                      <option value="">Unassigned</option>
                      {doctors
                        .filter((d) => d.is_active || d.id === row.doctor_id)
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                    </select>
                  </TableCell>
                  <TableCell>
                    <div className="font-medium text-[var(--panacea-navy)]">
                      {row.patients?.name ?? "—"}
                    </div>
                    <div className="text-xs whitespace-nowrap text-[var(--panacea-ink-muted)]">
                      {row.patients?.phone ?? "—"}
                    </div>
                  </TableCell>
                  <TableCell>
                    <select
                      aria-label="Visit type"
                      value={row.visit_type ?? ""}
                      disabled={busyId === row.id}
                      onChange={(e) =>
                        void setDetail(row.id, { visit_type: e.target.value || null })
                      }
                      className={cellSelect}
                    >
                      <option value="">Not set</option>
                      {Object.entries(VISIT_TYPES).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </TableCell>
                  <TableCell>
                    <AppointmentStatus status={row.status} />
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-wrap justify-end gap-1">
                      <Link
                        href={`/dashboard/patients/${row.patient_id}`}
                        className="inline-flex h-8 items-center rounded-md bg-[var(--panacea-cyan-deep)] px-3 text-sm font-medium text-white hover:opacity-90"
                      >
                        View record
                      </Link>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          busyId === row.id ||
                          !row.patients?.phone ||
                          (row.status !== "booked" && row.status !== "confirmed") ||
                          new Date(row.slot_start).getTime() < loadedAt
                        }
                        title="Send a WhatsApp reminder now"
                        onClick={() => void sendReminder(row)}
                      >
                        <BellRing size={14} /> Send reminder
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === row.id || row.status !== "booked"}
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
                        disabled={
                          busyId === row.id ||
                          row.status === "cancelled" ||
                          row.status === "completed"
                        }
                        onClick={() => {
                          const name = row.patients?.name ?? "this patient";
                          const when = `${formatKLDate(row.slot_start)} at ${formatKLTime(row.slot_start)}`;
                          if (
                            !window.confirm(
                              `Cancel ${name}'s appointment on ${when}? They will be notified on WhatsApp.`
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
              ))}
            </TableBody>
          </Table>
        </div>
      </Panel>
    </div>
  );
}
