// Pure date/time helpers for Kuala Lumpur. No Supabase import, so this file is
// safe to use from client components as well as server code.
//
// Malaysia is UTC+8 year round with no daylight saving, so a fixed offset is
// correct and avoids a timezone dependency.

export const KL_TZ = "Asia/Kuala_Lumpur";
export const KL_OFFSET = "+08:00";

const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

/** Weekday key for a KL calendar date (YYYY-MM-DD). Noon UTC keeps the calendar
 *  date stable regardless of the running machine's timezone. */
export function weekdayFor(date: string): string {
  return WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
}

/** Today in Kuala Lumpur as YYYY-MM-DD. */
export function klToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: KL_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function klAddDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function formatKL(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: KL_TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

export function formatKLTime(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: KL_TZ,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

/** Minutes since midnight in KL for an instant, e.g. 07:30 KL → 450. */
export function klMinutesOfDay(iso: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: KL_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => Number.parseInt(parts.find((p) => p.type === t)?.value ?? "0", 10);
  return get("hour") * 60 + get("minute");
}

export function formatKLDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: KL_TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(iso));
}

export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((n) => Number.parseInt(n, 10));
  return h * 60 + m;
}
