import { connection } from "next/server";
import { createServerClient } from "@/lib/supabase/server";
import { handleMessage } from "@/lib/conversation";
import { sendWhatsApp } from "@/lib/whatsapp";
import { isDemoPhone } from "@/lib/demo";

/**
 * Public, no login: the /try-bot web chat.
 *
 * It runs the exact state machine the WhatsApp webhook runs, but only for demo
 * numbers (+60990…), so it can never read or drive a real patient's chat.
 * Replies go through sendWhatsApp, which logs demo messages instead of calling
 * Meta, so staff replies and queue calls from the dashboard show up here too.
 *
 * POST { phone, text }   → run one patient message through the bot
 * GET  ?phone=+60990…    → the chat so far, oldest first
 */

const MAX_TEXT = 500;
const MAX_HISTORY = 200;

/** Light per-instance throttle so a stuck client cannot hammer the bot. */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 30;
const recent = new Map<string, number[]>();

function throttled(phone: string): boolean {
  const now = Date.now();
  const hits = (recent.get(phone) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  hits.push(now);
  recent.set(phone, hits);
  return hits.length > RATE_MAX;
}

export async function GET(req: Request): Promise<Response> {
  await connection();

  const phone = new URL(req.url).searchParams.get("phone") ?? "";
  if (!isDemoPhone(phone)) {
    return Response.json({ error: "Not a demo number" }, { status: 400 });
  }

  try {
    const { data, error } = await createServerClient()
      .from("message_log")
      .select("id, direction, body, created_at")
      .eq("phone", phone)
      .order("created_at", { ascending: false })
      .limit(MAX_HISTORY);
    if (error) throw new Error(error.message);
    return Response.json(
      { messages: (data ?? []).reverse() },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[try-bot] history failed", err);
    return Response.json({ error: "Chat is unavailable right now" }, { status: 503 });
  }
}

export async function POST(req: Request): Promise<Response> {
  let phone = "";
  let text = "";
  try {
    const body = (await req.json()) as { phone?: unknown; text?: unknown };
    phone = typeof body.phone === "string" ? body.phone : "";
    text = typeof body.text === "string" ? body.text.trim() : "";
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }

  if (!isDemoPhone(phone)) {
    return Response.json({ error: "Not a demo number" }, { status: 400 });
  }
  if (!text) return Response.json({ error: "Message is empty" }, { status: 400 });
  if (text.length > MAX_TEXT) {
    return Response.json({ error: `Keep messages under ${MAX_TEXT} characters` }, { status: 400 });
  }
  if (throttled(phone)) {
    return Response.json({ error: "Slow down a little and try again" }, { status: 429 });
  }

  try {
    const { error } = await createServerClient()
      .from("message_log")
      .insert({ wa_message_id: null, phone, direction: "in", body: text });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[try-bot] message_log insert failed", err);
    return Response.json({ error: "Chat is unavailable right now" }, { status: 503 });
  }

  // Same contract as the webhook: a null reply means stay silent (with staff).
  let reply: string | null;
  try {
    reply = await handleMessage(phone, text);
  } catch (err) {
    console.error("[try-bot] conversation failed", err);
    reply = "Sorry, something went wrong on our side. Please try again, or call the clinic.";
  }
  if (reply) await sendWhatsApp(phone, reply);

  return Response.json({ ok: true });
}
