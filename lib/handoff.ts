import { createServerClient } from "@/lib/supabase/server";
import { sendWhatsApp, sendWhatsAppTemplate } from "@/lib/whatsapp";
import { patientName } from "@/lib/clinic";
import { getMessages } from "@/lib/messages";
import { isDemoPhone } from "@/lib/demo";

/**
 * Handing a conversation to a human.
 *
 * CLERK_WHATSAPP_NUMBER is the clinic clerk's WhatsApp number. It is used for
 * two things: it is quoted to patients as the number to reach a person on, and
 * it receives the notification when a conversation needs human attention.
 *
 * While a conversation sits in the `with_staff` state the bot stays silent and
 * simply forwards what the patient says to the clerk, so the clerk and the bot
 * are never talking over each other. The patient gets exactly one
 * acknowledgement, not one per message.
 */

export type HandoffReason = "media" | "unanswered_question" | "patient_request";

const REASON_LABEL: Record<HandoffReason, string> = {
  media: "sent a photo or voice message",
  unanswered_question: "asked something outside the FAQ list",
  patient_request: "asked to speak to a person",
};

export function clerkNumber(): string | null {
  const raw = process.env.CLERK_WHATSAPP_NUMBER?.trim();
  return raw && raw.length > 0 ? raw : null;
}

/** Phrase for patient-facing messages. Falls back to generic wording when the
 *  clerk number is not configured, so messages never contain "undefined". */
export function contactSentence(): string {
  const clerk = clerkNumber();
  return clerk
    ? `You can also reach our clerk on WhatsApp at ${clerk}.`
    : "You can also contact the clinic directly for help.";
}

export async function isWithStaff(phone: string): Promise<boolean> {
  const supabase = createServerClient();
  const { data } = await supabase
    .from("conversations")
    .select("state")
    .eq("phone", phone)
    .maybeSingle();
  return data ? (data as { state: string }).state === "with_staff" : false;
}

/**
 * Move a conversation to the clerk and notify them.
 * Returns the acknowledgement to send the patient, or null if they have already
 * been acknowledged for this hand-off.
 */
export async function handOff(
  phone: string,
  reason: HandoffReason,
  detail: string
): Promise<string | null> {
  const supabase = createServerClient();
  const alreadyWaiting = await isWithStaff(phone);

  const { error } = await supabase.from("conversations").upsert(
    {
      phone,
      state: "with_staff",
      context: { reason, since: new Date().toISOString() },
      updated_at: new Date().toISOString(),
    },
    { onConflict: "phone" }
  );
  if (error) console.error("[handoff] state save failed", error.message);

  const name = (await patientName(phone)) ?? "A patient";
  const prefix = alreadyWaiting ? "Follow-up from" : "New hand-off from";
  await alertClerk(
    name,
    phone,
    `${REASON_LABEL[reason]}. Message: ${detail}`,
    `${prefix} ${name} (${phone}) — ${REASON_LABEL[reason]}.\n\n` +
      `Message: ${detail}\n\n` +
      "Reply from the staff dashboard (Messages), so the patient hears from the clinic number. " +
      "The bot is paused for this patient until staff return them to the bot."
  );

  if (alreadyWaiting) return null;

  const msg = await getMessages();
  return msg.handoff_ack;
}

/** Forward a message from a patient who is already waiting on staff. */
export async function forwardToClerk(phone: string, body: string): Promise<void> {
  const name = (await patientName(phone)) ?? "A patient";
  await alertClerk(
    name,
    phone,
    `Sent: ${body}`,
    `${name} (${phone}) says:\n\n${body}\n\nReply from the staff dashboard (Messages).`
  );
}

/**
 * Tell the clerk's WhatsApp that a patient needs a person.
 *
 * Free text only reaches the clerk within 24 hours of the clerk last messaging
 * the clinic number; after that WhatsApp accepts the send and silently drops
 * it. So when CLERK_ALERT_TEMPLATE names an approved template, that is used —
 * templates are delivered any time. Its body takes three variables:
 * {{1}} patient name, {{2}} patient phone, {{3}} what happened.
 * Free text is the fallback when no template is set or Meta refuses it.
 */
async function alertClerk(
  name: string,
  phone: string,
  summary: string,
  fullText: string
): Promise<void> {
  // Web demo chats still show up in the dashboard inbox with its sound and
  // badge alert, but must not ping the real clerk's phone during judging.
  if (isDemoPhone(phone)) return;

  const clerk = clerkNumber();
  if (!clerk) {
    console.error("[handoff] CLERK_WHATSAPP_NUMBER not set; clerk was not alerted");
    return;
  }

  const template = process.env.CLERK_ALERT_TEMPLATE?.trim();
  if (template) {
    const sent = await sendWhatsAppTemplate(
      clerk,
      { name: template, language: process.env.CLERK_ALERT_TEMPLATE_LANG?.trim() || "en" },
      [name, phone, summary],
      fullText
    );
    if (sent) return;
    console.error("[handoff] clerk alert template refused; falling back to free text");
  }
  await sendWhatsApp(clerk, fullText);
}

/**
 * Staff take a chat over from the bot without the patient asking: the bot goes
 * quiet for this number and staff can reply from the dashboard. No message is
 * sent; the patient just starts hearing from a person.
 */
export async function takeOver(phone: string): Promise<boolean> {
  const supabase = createServerClient();
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("conversations")
    .upsert(
      { phone, state: "with_staff", context: { reason: "staff_takeover", since: now }, updated_at: now },
      { onConflict: "phone" }
    );
  if (error) console.error("[handoff] take over failed", error.message);
  return !error;
}

export interface Conversation {
  phone: string;
  name: string | null;
  lastAt: string;
  lastBody: string;
  lastDirection: string;
  waiting: boolean;
}

/**
 * Recent WhatsApp conversations for the Messages page, newest first, with the
 * ones waiting for a person marked. The clerk's own number is left out: its
 * "conversation" is just the alerts sent to it.
 */
export async function listConversations(days = 7, max = 60): Promise<Conversation[]> {
  const supabase = createServerClient();
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const { data, error } = await supabase
    .from("message_log")
    .select("phone, direction, body, created_at")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(3000);
  if (error) throw new Error(`[handoff] conversations failed: ${error.message}`);

  const clerk = clerkNumber();
  const latest = new Map<string, { direction: string; body: string; created_at: string }>();
  for (const row of (data ?? []) as {
    phone: string;
    direction: string;
    body: string;
    created_at: string;
  }[]) {
    if (row.phone === clerk || latest.has(row.phone)) continue;
    latest.set(row.phone, row);
    if (latest.size >= max) break;
  }
  if (latest.size === 0) return [];

  const phones = [...latest.keys()];
  const [{ data: patients }, { data: waitingRows }] = await Promise.all([
    supabase.from("patients").select("name, phone").in("phone", phones),
    supabase.from("conversations").select("phone").eq("state", "with_staff").in("phone", phones),
  ]);
  const names = new Map(
    ((patients ?? []) as { name: string; phone: string }[]).map((p) => [p.phone, p.name])
  );
  const waiting = new Set(((waitingRows ?? []) as { phone: string }[]).map((r) => r.phone));

  return phones.map((phone) => {
    const row = latest.get(phone)!;
    return {
      phone,
      name: names.get(phone) ?? null,
      lastAt: row.created_at,
      lastBody: row.body,
      lastDirection: row.direction,
      waiting: waiting.has(phone),
    };
  });
}

export interface Handoff {
  phone: string;
  reason: string;
  since: string | null;
  name: string | null;
}

/** Conversations currently waiting on a human, for the dashboard. */
export async function listHandoffs(): Promise<Handoff[]> {
  const supabase = createServerClient();
  const { data } = await supabase
    .from("conversations")
    .select("phone, context, updated_at")
    .eq("state", "with_staff")
    .order("updated_at", { ascending: true });

  const rows = (data ?? []) as {
    phone: string;
    context: { reason?: string; since?: string } | null;
    updated_at: string;
  }[];
  if (rows.length === 0) return [];

  const { data: patients } = await supabase
    .from("patients")
    .select("name, phone")
    .in(
      "phone",
      rows.map((r) => r.phone)
    );
  const names = new Map(
    ((patients ?? []) as { name: string; phone: string }[]).map((p) => [p.phone, p.name])
  );

  return rows.map((r) => ({
    phone: r.phone,
    reason: r.context?.reason ?? "unknown",
    since: r.context?.since ?? r.updated_at,
    name: names.get(r.phone) ?? null,
  }));
}

/** Put a patient back on the bot and tell them so. */
export async function resumeBot(phone: string): Promise<boolean> {
  const supabase = createServerClient();
  const { error } = await supabase
    .from("conversations")
    .upsert(
      { phone, state: "idle", context: {}, updated_at: new Date().toISOString() },
      { onConflict: "phone" }
    );
  if (error) {
    console.error("[handoff] resume failed", error.message);
    return false;
  }

  const msg = await getMessages();
  await sendWhatsApp(phone, msg.handoff_resumed);
  return true;
}
