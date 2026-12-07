import crypto from "node:crypto";
import { createServerClient } from "@/lib/supabase/server";
import { normalisePhone, sendWhatsApp } from "@/lib/whatsapp";
import { handleMedia, handleMessage } from "@/lib/conversation";

// cacheComponents in next.config.ts forbids the `runtime`/`dynamic` segment
// configs here. The Node.js runtime is the default, and reading req.url /
// req.text() keeps both handlers request-time (never statically optimised).

interface WebhookTextMessage {
  id: string;
  from: string;
  type: string;
  text?: { body?: string };
}

interface WebhookStatus {
  status?: string;
  recipient_id?: string;
  errors?: { code?: number; title?: string; error_data?: { details?: string } }[];
}

interface WebhookValue {
  messages?: WebhookTextMessage[];
  statuses?: unknown[];
}

interface WebhookChange {
  value?: WebhookValue;
}

interface WebhookEntry {
  changes?: WebhookChange[];
}

interface WebhookPayload {
  entry?: WebhookEntry[];
}

export async function GET(req: Request): Promise<Response> {
  const params = new URL(req.url).searchParams;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");
  const verifyToken = process.env.WA_VERIFY_TOKEN;

  if (mode === "subscribe" && verifyToken && token === verifyToken && challenge !== null) {
    return new Response(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  return new Response("Forbidden", {
    status: 403,
    headers: { "Content-Type": "text/plain" },
  });
}

function verifySignature(raw: string, signatureHeader: string | null): boolean {
  const appSecret = process.env.WA_APP_SECRET;
  if (!signatureHeader || !appSecret) return false;

  const received = signatureHeader.startsWith("sha256=")
    ? signatureHeader.slice("sha256=".length)
    : "";
  if (!received) return false;

  const expected = crypto
    .createHmac("sha256", appSecret)
    .update(raw, "utf8")
    .digest("hex");

  const receivedBuf = Buffer.from(received, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (receivedBuf.length !== expectedBuf.length) return false;

  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

export async function POST(req: Request): Promise<Response> {
  // 1. Read the raw body once; hash exactly this string, then parse the same variable.
  const raw = await req.text();

  // 2. Verify the X-Hub-Signature-256 header against the raw body.
  const signature = req.headers.get("x-hub-signature-256");
  const signatureOk = verifySignature(raw, signature);

  // Observability: a silent 401 is indistinguishable from "Meta never called us",
  // so record that a delivery arrived and whether it authenticated. No secrets and
  // no message content are logged — only shapes and lengths.
  console.log(
    `[webhook] POST received bytes=${raw.length} hasSignature=${signature !== null} ` +
      `appSecretSet=${Boolean(process.env.WA_APP_SECRET)} signatureOk=${signatureOk}`
  );

  if (!signatureOk) {
    return new Response("Invalid signature", {
      status: 401,
      headers: { "Content-Type": "text/plain" },
    });
  }

  // 3. Parse JSON from the exact string that was hashed. Malformed JSON still
  // returns 200 so Meta does not disable the webhook with retries.
  let payload: WebhookPayload;
  try {
    payload = JSON.parse(raw) as WebhookPayload;
  } catch {
    return new Response("OK", { status: 200 });
  }

  // 4-7. Process messages; never let a thrown error escape as a 500.
  try {
    const totalMessages = (payload.entry ?? []).reduce(
      (n, e) =>
        n + (e.changes ?? []).reduce((m, c) => m + (c.value?.messages?.length ?? 0), 0),
      0
    );
    console.log(`[webhook] parsed messages=${totalMessages}`);

    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;

        // Meta accepts a send and reports a failed delivery later, here. Without
        // this, a message dropped outside the 24-hour window (code 131047)
        // vanishes silently — which is how missed clerk alerts went unnoticed.
        for (const s of (value?.statuses ?? []) as WebhookStatus[]) {
          if (s.status !== "failed") continue;
          const err = s.errors?.[0];
          console.error(
            `[webhook] delivery failed to …${(s.recipient_id ?? "").slice(-4)}: ` +
              `${err?.code ?? "?"} ${err?.title ?? ""} ${err?.error_data?.details ?? ""}`.trim()
          );
        }

        if (!value?.messages) continue;

        for (const message of value.messages) {
          if (!message.id || !message.from) continue;

          const isText = message.type === "text";
          const text = message.text?.body;
          if (isText && text === undefined) continue;

          const phone = normalisePhone(message.from);

          // Non-text messages are logged by type only. We never store or fetch the
          // media itself: it could contain anything, and the no-sensitive-fields
          // rule means the clinic reads it in WhatsApp, not here.
          const logBody = isText ? (text as string) : `[${message.type}]`;

          // Dedupe by insert: the unique constraint on wa_message_id is the lock.
          const supabase = createServerClient();
          const { error } = await supabase.from("message_log").insert({
            wa_message_id: message.id,
            phone,
            direction: "in",
            body: logBody,
          });

          if (error) {
            if (error.code === "23505") continue; // already processed
            console.error("[webhook] message_log insert failed", error.message);
            continue;
          }

          // The state machine owns the reply. It never depends on the AI call for
          // booking, queue or reminders. A null reply means stay silent — the
          // patient is mid-conversation with a human.
          let reply: string | null;
          try {
            reply = isText
              ? await handleMessage(phone, text as string)
              : await handleMedia(phone, message.type);
          } catch (replyError) {
            console.error("[webhook] conversation failed", replyError);
            reply =
              "Sorry, something went wrong on our side. Please try again, or call the clinic.";
          }
          if (reply) await sendWhatsApp(phone, reply);
        }
      }
    }
  } catch (err) {
    console.error("[webhook] message processing failed", err);
  }

  return new Response("OK", { status: 200 });
}
