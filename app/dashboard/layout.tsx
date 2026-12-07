"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CalendarCheck,
  CalendarDays,
  ChevronDown,
  ListOrdered,
  LogOut,
  LayoutDashboard,
  BellRing,
  MessagesSquare,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import { createBrowserClient } from "@/lib/supabase/client";
import { klToday, weekdayFor } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { useHandoffAlerts } from "./handoff-alerts";

/**
 * Client-side auth gate. RLS is the real enforcement: an unauthenticated or
 * non-staff session reads zero rows from every table, so this gate is about
 * showing a sensible screen rather than about security.
 */

export interface StaffProfile {
  id: string;
  name: string;
  role: string;
}

const NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/dashboard/queue", label: "Walk-in queue", icon: ListOrdered },
  { href: "/dashboard/appointments", label: "Appointments", icon: CalendarCheck },
  { href: "/dashboard/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/dashboard/patients", label: "Past patients", icon: Users },
  { href: "/dashboard/admin", label: "Admin", icon: Settings },
  { href: "/dashboard/messages", label: "Messages", icon: MessagesSquare },
];

/** Sub-pages (e.g. /dashboard/patients/<id>) belong to their section's tab. */
function isActive(href: string, pathname: string): boolean {
  return pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));
}

function pageTitle(pathname: string): string {
  if (/^\/dashboard\/patients\/[^/]+/.test(pathname)) return "Patient record";
  return NAV.find((item) => isActive(item.href, pathname))?.label ?? "Dashboard";
}

function initials(name: string | undefined): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** Today's opening hours from clinic settings, e.g. "Open today 08:00–22:00". */
function todayHoursLabel(openHours: Record<string, { open: string; close: string } | null>): string {
  const window = openHours[weekdayFor(klToday())];
  return window ? `Open today ${window.open}–${window.close}` : "Closed today";
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  // usePathname is deliberately NOT called here. Under cacheComponents, reading
  // URL data in a client component that wraps a dynamic route (/patients/[id])
  // fails prerendering unless it sits inside a Suspense boundary. It lives in
  // NavLinks and PageHeading below, each wrapped in Suspense.
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "not_staff">("loading");
  const [hours, setHours] = useState<string | null>(null);
  const [todayLabel, setTodayLabel] = useState("");
  const alerts = useHandoffAlerts(status === "ready");

  const load = useCallback(async () => {
    const supabase = createBrowserClient();
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      router.replace("/login");
      return;
    }

    const { data } = await supabase
      .from("staff")
      .select("id, name, role")
      .eq("id", sessionData.session.user.id)
      .maybeSingle();

    if (!data) {
      setStatus("not_staff");
      return;
    }
    setStaff(data as StaffProfile);
    setStatus("ready");

    setTodayLabel(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kuala_Lumpur",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(new Date())
    );
    const { data: settings } = await supabase
      .from("clinic_settings")
      .select("open_hours")
      .eq("id", 1)
      .maybeSingle();
    if (settings) {
      setHours(
        todayHoursLabel(
          (settings as { open_hours: Record<string, { open: string; close: string } | null> })
            .open_hours
        )
      );
    }
  }, [router]);

  useEffect(() => {
    // Load once on mount. The rule cannot see that every setState here runs in an
    // async continuation after an await, not synchronously in the effect body.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function signOut() {
    const supabase = createBrowserClient();
    await supabase.auth.signOut();
    router.replace("/login");
  }

  if (status === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--panacea-tint)]">
        <div className="flex flex-col items-center gap-3">
          <Image src="/logo.jpg" alt="" width={56} height={56} className="rounded-lg" />
          <p className="text-sm text-[var(--panacea-ink-muted)]">Loading…</p>
        </div>
      </main>
    );
  }

  if (status === "not_staff") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--panacea-tint)] p-6">
        <div className="max-w-md rounded-xl border border-[var(--panacea-line)] bg-white p-8 text-center shadow-sm">
          <Image
            src="/logo.jpg"
            alt="Panacea Family Clinic"
            width={64}
            height={64}
            className="mx-auto rounded-lg"
          />
          <h1 className="mt-4 text-xl font-semibold text-[var(--panacea-navy)]">
            No staff access
          </h1>
          <p className="mt-2 text-sm text-[var(--panacea-ink-muted)]">
            You are signed in, but this account has no row in the staff table, so every
            record is hidden by row level security. An admin needs to add you.
          </p>
          <Button variant="outline" className="mt-5" onClick={signOut}>
            Sign out
          </Button>
        </div>
      </main>
    );
  }

  const nav = NAV.filter(
    (item) => item.href !== "/dashboard/admin" || staff?.role === "admin"
  );

  return (
    <div className="min-h-screen bg-[var(--panacea-tint)] md:flex">
      {/* Side tabs on desktop; collapses to a top bar on small screens. */}
      <aside className="border-b border-[var(--panacea-line)] bg-white md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:h-full md:flex-col md:flex-nowrap md:items-stretch md:gap-6 md:py-5">
          <Link href="/dashboard" className="flex items-center gap-2.5 md:px-1">
            <Image
              src="/logo.jpg"
              alt="Panacea Family Clinic"
              width={38}
              height={38}
              className="rounded-md"
              priority
            />
            <span className="leading-tight">
              <span className="block text-sm font-semibold tracking-wide text-[var(--panacea-navy)]">
                PANACEA FAMILY CLINIC
              </span>
              <span className="block text-[11px] uppercase tracking-wider text-[var(--panacea-ink-muted)]">
                ECOSKY
              </span>
            </span>
          </Link>

          <nav className="flex flex-wrap items-center gap-1 md:flex-col md:items-stretch">
            <Suspense fallback={null}>
              <NavLinks nav={nav} badges={{ "/dashboard/messages": alerts.count }} />
            </Suspense>
          </nav>

          {alerts.permission === "default" ? (
            <button
              type="button"
              onClick={() => void alerts.requestPermission()}
              className="flex items-center gap-2 rounded-md border border-[var(--panacea-line)] px-3 py-1.5 text-xs font-medium text-[var(--panacea-navy)] hover:bg-[var(--panacea-tint)] md:mt-auto"
            >
              <BellRing size={15} aria-hidden className="text-[var(--panacea-cyan-deep)]" />
              Turn on staff alerts
            </button>
          ) : null}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Page name and today's date on the left; signed-in user on the right. */}
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-[var(--panacea-line)] bg-white px-4 py-2.5 sm:px-6">
          <div className="min-w-0">
            {/* The page's main heading; patient records add the patient's name below. */}
            <h1 className="truncate text-base font-semibold text-[var(--panacea-navy)]">
              <Suspense fallback="Dashboard">
                <PageHeading />
              </Suspense>
            </h1>
            <p className="truncate text-xs text-[var(--panacea-ink-muted)]">
              {todayLabel}
              {hours ? (
                <>
                  <span aria-hidden> · </span>
                  <span
                    className={
                      hours === "Closed today"
                        ? "font-medium text-[var(--chart-no-show)]"
                        : "font-medium text-[var(--chart-completed)]"
                    }
                  >
                    {hours}
                  </span>
                </>
              ) : null}
            </p>
          </div>
          <AccountMenu staff={staff} onSignOut={signOut} />
        </header>

        <main className="mx-auto w-full max-w-6xl min-w-0 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}

/** Nav links with their active state. Reads the pathname, so it must stay behind
 *  a Suspense boundary — see the note in DashboardLayout. */
function NavLinks({
  nav,
  badges,
}: {
  nav: { href: string; label: string; icon: LucideIcon }[];
  /** Red count beside a link, e.g. patients waiting on Messages. */
  badges: Record<string, number>;
}) {
  const pathname = usePathname();
  return (
    <>
      {nav.map((item) => {
        const active = isActive(item.href, pathname);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm font-medium md:py-2 ${
              active
                ? "bg-[var(--panacea-cyan-deep)] text-white"
                : "text-[var(--panacea-navy)] transition-colors hover:bg-[var(--panacea-tint)]"
            }`}
          >
            <Icon
              size={17}
              aria-hidden
              className={active ? "shrink-0" : "shrink-0 text-[var(--panacea-cyan-deep)]"}
            />
            {item.label}
            {badges[item.href] ? (
              <span
                className="ml-auto rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white"
                aria-label={`${badges[item.href]} waiting`}
              >
                {badges[item.href]}
              </span>
            ) : null}
          </Link>
        );
      })}
    </>
  );
}

/** The page's heading, derived from the pathname. Same Suspense requirement. */
function PageHeading() {
  return <>{pageTitle(usePathname())}</>;
}

/** Initials button that opens a small menu with the user's name, role and sign out. */
function AccountMenu({
  staff,
  onSignOut,
}: {
  staff: StaffProfile | null;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative ml-auto shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${staff?.name ?? "user"}`}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-full p-0.5 pr-1.5 transition-colors hover:bg-[var(--panacea-tint)]"
      >
        <span className="flex size-9 items-center justify-center rounded-full bg-[var(--panacea-navy)] text-sm font-semibold text-white">
          {initials(staff?.name)}
        </span>
        <ChevronDown size={15} className="text-[var(--panacea-ink-muted)]" aria-hidden />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-56 rounded-lg border border-[var(--panacea-line)] bg-white p-1.5 shadow-lg"
        >
          <div className="px-2.5 py-2">
            <p className="truncate text-sm font-semibold text-[var(--panacea-navy)]">
              {staff?.name}
            </p>
            <span
              className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide ${
                staff?.role === "admin"
                  ? "bg-[var(--panacea-navy)] text-white"
                  : "bg-[var(--panacea-tint)] text-[var(--panacea-navy)]"
              }`}
            >
              {staff?.role}
            </span>
          </div>
          <div className="my-1 h-px bg-[var(--panacea-line)]" />
          <button
            type="button"
            role="menuitem"
            onClick={onSignOut}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-[var(--panacea-navy)] hover:bg-[var(--panacea-tint)]"
          >
            <LogOut size={15} aria-hidden /> Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}
