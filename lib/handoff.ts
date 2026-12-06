import { createServerClient } from "@/lib/supabase/server";
import { sendWhatsApp } from "@/lib/whatsapp";
import { patientName } from "@/lib/clinic";
import { getMessages } from "@/lib/messages";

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
  const clerk = clerkNumber();
  if (clerk) {
    const prefix = alreadyWaiting ? "Follow-up from" : "New hand-off from";
    await sendWhatsApp(
      clerk,
      `${prefix} ${name} (${phone}) — ${REASON_LABEL[reason]}.\n\n` +
        `Message: ${detail}\n\n` +
        "Reply from the staff dashboard, so the patient hears from the clinic number. " +
        "The bot is paused for this patient until staff return them to the bot."
    );
  } else {
    console.error("[handoff] CLERK_WHATSAPP_NUMBER not set; clerk was not notified");
  }

  if (alreadyWaiting) return null;

  const msg = await getMessages();
  return msg.handoff_ack;
}

/** Forward a message from a patient who is already waiting on staff. */
export async function forwardToClerk(phone: string, body: string): Promise<void> {
  const clerk = clerkNumber();
  if (!clerk) {
    console.error("[handoff] CLERK_WHATSAPP_NUMBER not set; message not forwarded");
    return;
  }
  const name = (await patientName(phone)) ?? "A patient";
  await sendWhatsApp(
    clerk,
    `${name} (${phone}) says:\n\n${body}\n\nReply from the staff dashboard.`
  );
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
