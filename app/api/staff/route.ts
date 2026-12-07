import { createServerClient } from "@/lib/supabase/server";
import { formatKL, getSettings } from "@/lib/clinic";
import { formatKLDate } from "@/lib/format";
import { FEEDBACK_MARKER, feedbackMessage } from "@/lib/feedback";
import { MANUAL_REMINDER_MARKER, manualReminderMessage } from "@/lib/reminder-message";
import { sendWhatsApp } from "@/lib/whatsapp";
import { callNext, joinQueue, queueLink, setQueueStatus } from "@/lib/queue";
import {
  contactSentence,
  isWithStaff,
  listConversations,
  listHandoffs,
  resumeBot,
  takeOver,
} from "@/lib/handoff";
import { getMessages, render } from "@/lib/messages";

/**
 * Staff actions that must run server-side, because they send WhatsApp messages
 * and WA_TOKEN is server-only. Plain reads and non-notifying writes are done
 * straight from the dashboard under RLS.
 *
 * Authorisation is checked twice over: the bearer token must resolve to a real
 * auth user, and that user must have a row in `staff`.
 */

interface StaffIdentity {
  userId: string;
  role: string;
}

async function requireStaff(req: Request): Promise<StaffIdentity | null> {
  const header = req.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return null;

  const supabase = createServerClient();
  const { data: userData, error } = await supabase.auth.getUser(token);
  if (error || !userData.user) return null;

  const { data: staff } = await supabase
    .from("staff")
    .select("role")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (!staff) return null;

  return { userId: userData.user.id, role: (staff as { role: string }).role };
}

interface Body {
  action?: string;
  id?: string;
  status?: string;
  name?: string;
  phone?: string | null;
  visited_at?: string;
  from?: string;
  to?: string;
  body?: string;
}

interface ChatRow {
  id: string;
  created_at: string;
  direction: string;
  body: string;
}

/** WhatsApp's customer-service window for free-text replies. */
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** When the patient last messaged the clinic, or null if never. */
async function lastInboundAt(phone: string): Promise<string | null> {
  const supabase = createServerClient();
  const { data } = await supabase
    .from("message_log")
    .select("created_at")
    .eq("phone", phone)
    .eq("direction", "in")
    .order("created_at", { ascending: false })
    .limit(1);
  return (data?.[0] as { created_at: string } | undefined)?.created_at ?? null;
}

export async function POST(req: Request): Promise<Response> {
  const staff = await requireStaff(req);
  if (!staff) return Response.json({ error: "unauthorised" }, { status: 401 });

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }

  const supabase = createServerClient();

  switch (body.action) {
    case "call_next": {
      const { called, nearAlert } = await callNext();
      if (!called) return Response.json({ ok: true, called: null });

      const queueMsg = await getMessages();
      if (called.phone) {
        await sendWhatsApp(
          called.phone,
          render(queueMsg.queue_called, { name: called.name, number: called.number })
        );
      }
      if (nearAlert?.phone) {
        await sendWhatsApp(
          nearAlert.phone,
          render(queueMsg.queue_near, { name: nearAlert.name })
        );
      }
      return Response.json({ ok: true, called });
    }

    case "add_walk_in": {
      const name = body.name?.trim();
      if (!name) return Response.json({ error: "name required" }, { status: 400 });

      const phone = body.phone?.trim() ? body.phone.trim() : null;
      if (phone && !/^\+[1-9][0-9]{7,14}$/.test(phone)) {
        return Response.json(
          { error: "phone must be E.164, e.g. +60111000001" },
          { status: 400 }
        );
      }

      const result = await joinQueue(name, phone);
      if (!result.ok && result.reason === "error") {
        return Response.json({ error: "could not add to queue" }, { status: 500 });
      }

      if (result.ok && phone) {
        const link = queueLink(result.number);
        await sendWhatsApp(
          phone,
          `${name}, you have been added to the walk-in queue at Panacea Family Clinic. ` +
            `You are number ${result.number} with ${result.ahead} ahead of you.` +
            (link ? `\n\nFollow the queue live: ${link}` : "")
        );
      }
      return Response.json({ ok: true, number: result.number, ahead: result.ahead });
    }

    case "queue_status": {
      if (!body.id || !body.status) {
        return Response.json({ error: "id and status required" }, { status: 400 });
      }
      if (!["waiting", "called", "done", "skipped"].includes(body.status)) {
        return Response.json({ error: "invalid status" }, { status: 400 });
      }
      const ok = await setQueueStatus(body.id, body.status);
      return Response.json({ ok }, { status: ok ? 200 : 500 });
    }

    case "appointment_status": {
      if (!body.id || !body.status) {
        return Response.json({ error: "id and status required" }, { status: 400 });
      }
      if (
        !["booked", "confirmed", "cancelled", "completed", "no_show"].includes(body.status)
      ) {
        return Response.json({ error: "invalid status" }, { status: 400 });
      }

      const { data: appt } = await supabase
        .from("appointments")
        .select("slot_start, patients ( name, phone )")
        .eq("id", body.id)
        .maybeSingle();

      const patch: Record<string, string | null> = { status: body.status };
      if (body.status === "cancelled") {
        patch.reminder_24h_at = null;
        patch.reminder_1h_at = null;
      }

      const { error } = await supabase.from("appointments").update(patch).eq("id", body.id);
      if (error) {
        console.error("[staff] appointment update failed", error.message);
        return Response.json({ error: "update failed" }, { status: 500 });
      }

      if (body.status === "cancelled" && appt) {
        const row = appt as unknown as {
          slot_start: string;
          patients: { name: string; phone: string } | null;
        };
        if (row.patients?.phone) {
          const cancelMsg = await getMessages();
          await sendWhatsApp(
            row.patients.phone,
            render(cancelMsg.appointment_cancelled_by_clinic, {
              name: row.patients.name,
              datetime: formatKL(row.slot_start),
            })
          );
        }
      }

      return Response.json({ ok: true });
    }

    case "send_feedback": {
      const phone = body.phone?.trim();
      const name = body.name?.trim();
      if (!phone || !name || !body.visited_at) {
        return Response.json(
          { error: "phone, name and visited_at required" },
          { status: 400 }
        );
      }
      if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) {
        return Response.json({ error: "invalid phone number" }, { status: 400 });
      }
      const visited = new Date(body.visited_at);
      if (Number.isNaN(visited.getTime())) {
        return Response.json({ error: "invalid visited_at" }, { status: 400 });
      }

      let clinicName = "Panacea Family Clinic";
      try {
        clinicName = (await getSettings()).clinic_name;
      } catch (err) {
        console.error("[staff] clinic settings unavailable, using default name", err);
      }

      const sent = await sendWhatsApp(
        phone,
        feedbackMessage(name, clinicName, formatKLDate(visited.toISOString()))
      );
      if (!sent) {
        return Response.json(
          { error: "WhatsApp did not accept the message. Check the WhatsApp settings." },
          { status: 502 }
        );
      }
      return Response.json({ ok: true });
    }

    case "list_feedback": {
      // message_log is service-role only; return just phone + when feedback was
      // last sent, newest first, so the dashboard can show "Sent <date>".
      const { data, error } = await supabase
        .from("message_log")
        .select("phone, created_at")
        .eq("direction", "out")
        .ilike("body", `%${FEEDBACK_MARKER}%`)
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) {
        console.error("[staff] list_feedback failed", error.message);
        return Response.json({ error: "could not load feedback history" }, { status: 500 });
      }
      const feedback: Record<string, string> = {};
      for (const row of (data ?? []) as { phone: string; created_at: string }[]) {
        feedback[row.phone] ??= row.created_at;
      }
      return Response.json({ ok: true, feedback });
    }

    case "send_reminder": {
      if (!body.id) return Response.json({ error: "id required" }, { status: 400 });

      const { data: appt, error: apptError } = await supabase
        .from("appointments")
        .select("slot_start, status, patients ( name, phone )")
        .eq("id", body.id)
        .maybeSingle();
      if (apptError || !appt) {
        return Response.json({ error: "appointment not found" }, { status: 404 });
      }
      const row = appt as unknown as {
        slot_start: string;
        status: string;
        patients: { name: string; phone: string } | null;
      };
      if (row.status !== "booked" && row.status !== "confirmed") {
        return Response.json(
          { error: "only waiting or confirmed appointments can be reminded" },
          { status: 400 }
        );
      }
      if (new Date(row.slot_start).getTime() < Date.now()) {
        return Response.json({ error: "this appointment has already passed" }, { status: 400 });
      }
      if (!row.patients?.phone) {
        return Response.json({ error: "patient has no phone number" }, { status: 400 });
      }

      let clinicName = "Panacea Family Clinic";
      try {
        clinicName = (await getSettings()).clinic_name;
      } catch (err) {
        console.error("[staff] clinic settings unavailable, using default name", err);
      }

      const sent = await sendWhatsApp(
        row.patients.phone,
        manualReminderMessage(
          row.patients.name,
          clinicName,
          formatKL(row.slot_start),
          contactSentence()
        )
      );
      if (!sent) {
        return Response.json(
          { error: "WhatsApp did not accept the message. Check the WhatsApp settings." },
          { status: 502 }
        );
      }
      return Response.json({ ok: true });
    }

    case "list_reminders": {
      // Reminders already sent. The cron job nulls reminder_*_at once it sends,
      // so the outgoing message_log (service-role only) is the only record left.
      const from = body.from ? new Date(body.from) : null;
      const to = body.to ? new Date(body.to) : null;
      if (!from || !to || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
        return Response.json({ error: "from and to required" }, { status: 400 });
      }

      const { data, error } = await supabase
        .from("message_log")
        .select("id, phone, body, created_at")
        .eq("direction", "out")
        .like("body", "Reminder:%")
        .gte("created_at", from.toISOString())
        .lt("created_at", to.toISOString())
        .order("created_at", { ascending: true })
        .limit(2000);
      if (error) {
        console.error("[staff] list_reminders failed", error.message);
        return Response.json({ error: "could not load sent reminders" }, { status: 500 });
      }

      const rows = (data ?? []) as { id: string; phone: string; body: string; created_at: string }[];
      const phones = [...new Set(rows.map((r) => r.phone))];
      const names = new Map<string, string>();
      if (phones.length > 0) {
        const { data: people } = await supabase
          .from("patients")
          .select("name, phone")
          .in("phone", phones);
        for (const p of (people ?? []) as { name: string; phone: string }[]) {
          names.set(p.phone, p.name);
        }
      }

      const reminders = rows.map((r) => ({
        id: r.id,
        phone: r.phone,
        name: names.get(r.phone) ?? null,
        sent_at: r.created_at,
        kind: r.body.includes(MANUAL_REMINDER_MARKER)
          ? "manual"
          : r.body.includes("in about an hour")
            ? "1h"
            : "24h",
      }));
      return Response.json({ ok: true, reminders });
    }

    case "list_handoffs": {
      // conversations has RLS with no policies, so the dashboard cannot read it
      // directly. This route is the only way in.
      const handoffs = await listHandoffs();
      return Response.json({ ok: true, handoffs });
    }

    case "resume_bot": {
      const phone = body.phone?.trim();
      if (!phone) return Response.json({ error: "phone required" }, { status: 400 });
      const ok = await resumeBot(phone);
      return Response.json({ ok }, { status: ok ? 200 : 500 });
    }

    case "list_conversations": {
      try {
        return Response.json({ ok: true, conversations: await listConversations() });
      } catch (err) {
        console.error("[staff] list_conversations", err);
        return Response.json({ error: "Could not load conversations" }, { status: 500 });
      }
    }

    case "take_over": {
      const phone = body.phone?.trim();
      if (!phone) return Response.json({ error: "phone required" }, { status: 400 });
      const ok = await takeOver(phone);
      return Response.json({ ok }, { status: ok ? 200 : 500 });
    }

    case "list_messages": {
      // message_log is service-role only, like conversations.
      const phone = body.phone?.trim();
      if (!phone) return Response.json({ error: "phone required" }, { status: 400 });

      const { data, error } = await supabase
        .from("message_log")
        .select("id, created_at, direction, body")
        .eq("phone", phone)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) return Response.json({ error: error.message }, { status: 500 });

      const messages = ((data ?? []) as ChatRow[]).reverse();
      return Response.json({ ok: true, messages, last_in_at: await lastInboundAt(phone) });
    }

    case "send_staff_reply": {
      const phone = body.phone?.trim();
      const text = body.body?.trim();
      if (!phone) return Response.json({ error: "phone required" }, { status: 400 });
      if (!text) return Response.json({ error: "message is empty" }, { status: 400 });
      if (text.length > 4000) {
        return Response.json({ error: "message is too long (4000 characters max)" }, { status: 400 });
      }

      // Only patients waiting on a person, so this can't message arbitrary numbers.
      if (!(await isWithStaff(phone))) {
        return Response.json(
          { error: "This patient is no longer waiting for a person" },
          { status: 409 }
        );
      }

      // Meta only delivers free text within 24 h of the patient's last message.
      const lastIn = await lastInboundAt(phone);
      if (!lastIn || Date.now() - new Date(lastIn).getTime() > REPLY_WINDOW_MS) {
        return Response.json(
          {
            error:
              "The patient's last message was over 24 hours ago, so WhatsApp will not deliver " +
              "a reply. Call them, or wait for them to message again.",
          },
          { status: 409 }
        );
      }

      const sent = await sendWhatsApp(phone, text);
      if (!sent) {
        return Response.json({ error: "WhatsApp did not accept the message" }, { status: 502 });
      }
      return Response.json({ ok: true });
    }

    default:
      return Response.json({ error: "unknown action" }, { status: 400 });
  }
}
