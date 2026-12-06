"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { staffAction } from "@/lib/staff-api";

const POLL_MS = 15_000;

/** Two short tones. Generated, so there is no audio file to ship. */
function chime() {
  try {
    const ctx = new AudioContext();
    void ctx.resume();
    [0, 0.22].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = i === 0 ? 880 : 1175;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + offset + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.2);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    // Browsers block audio until the page has been clicked once; the badge
    // and the tab title still show the alert.
  }
}

export type NotifyPermission = NotificationPermission | "unsupported";

/**
 * Watches for patients asking for a person, for as long as any dashboard page
 * is open. A new one rings, shows a browser notification (once allowed) and
 * puts the count in the tab title, so the clerk notices from another tab.
 * This does not depend on WhatsApp delivering anything to the clerk's phone.
 */
export function useHandoffAlerts(enabled: boolean) {
  const router = useRouter();
  const [count, setCount] = useState(0);
  const [permission, setPermission] = useState<NotifyPermission>("unsupported");
  const known = useRef<Set<string> | null>(null);

  const poll = useCallback(async () => {
    const result = await staffAction({ action: "list_handoffs" });
    if (!result.ok) return;
    const handoffs = result.handoffs ?? [];
    setCount(handoffs.length);

    const phones = new Set(handoffs.map((h) => h.phone));
    // The first poll only learns who is already waiting; it doesn't alert.
    if (known.current) {
      const fresh = handoffs.filter((h) => !known.current!.has(h.phone));
      if (fresh.length > 0) {
        chime();
        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
          const who = fresh.map((h) => h.name ?? h.phone).join(", ");
          const n = new Notification("Patient waiting for staff", {
            body: `${who} — open Messages to reply.`,
            tag: "panacea-handoff",
          });
          n.onclick = () => {
            window.focus();
            router.push(`/dashboard/messages?phone=${encodeURIComponent(fresh[0].phone)}`);
          };
        }
      }
    }
    known.current = phones;
  }, [router]);

  useEffect(() => {
    if (!enabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPermission(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, poll]);

  // "(2) Panacea…" in the tab title while patients are waiting.
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, "");
    document.title = count > 0 ? `(${count}) ${base}` : base;
  }, [count]);

  async function requestPermission() {
    if (typeof Notification === "undefined") return;
    setPermission(await Notification.requestPermission());
    chime(); // also unlocks audio, since this runs from a click
  }

  return { count, permission, requestPermission };
}
