import { createServerClient } from "@/lib/supabase/server";
import { isDemoPhone } from "@/lib/demo";

// Normalise Meta's digit-only `from` (e.g. "60111000001") to E.164 ("+60111000001").
export function normalisePhone(raw: string): string {
  return raw.startsWith("+") ? raw : `+${raw}`;
}

interface GraphSendResponse {
  messages?: { id?: string }[];
}

/** Send a text message. Never throws; resolves true only if Meta accepted it. */
export async function sendWhatsApp(to: string, body: string): Promise<boolean> {
  // Web demo numbers are not on WhatsApp: record the message so the /try-bot
  // page shows it (bot replies, staff replies, queue calls), but never call Meta.
  if (isDemoPhone(to)) {
    const { error } = await createServerClient()
      .from("message_log")
      .insert({ wa_message_id: null, phone: to, direction: "out", body });
    if (error) console.error("[sendWhatsApp] demo message_log insert failed", error.message);
    return !error;
  }

  let accepted = false;
  try {
    const token = process.env.WA_TOKEN;
    const phoneNumberId = process.env.WA_PHONE_NUMBER_ID;
    if (!token || !phoneNumberId) {
      throw new Error("Missing WA_TOKEN or WA_PHONE_NUMBER_ID");
    }

    const res = await fetch(
      `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          type: "text",
          text: { body },
        }),
      }
    );

    let waMessageId: string | null = null;
    if (res.ok) {
      accepted = true;
      const json = (await res.json()) as GraphSendResponse;
      waMessageId = json.messages?.[0]?.id ?? null;
    } else {
      console.error(
        "[sendWhatsApp] Graph API error",
        res.status,
        await res.text().catch(() => "<unreadable>")
      );
    }

    try {
      const supabase = createServerClient();
      const { error } = await supabase.from("message_log").insert({
        wa_message_id: waMessageId,
        phone: to,
        direction: "out",
        body,
      });
      if (error) {
        console.error("[sendWhatsApp] message_log insert failed", error.message);
      }
    } catch (logError) {
      console.error("[sendWhatsApp] message_log insert threw", logError);
    }
  } catch (err) {
    console.error("[sendWhatsApp] send failed", err);
  }
  return accepted;
}

/**
 * Template parameters may not contain newlines or tabs, nor more than four
 * spaces in a row; Meta rejects the whole message otherwise.
 */
function templateParam(value: string): string {
  const flat = value.replace(/[\r\n\t]+/g, " · ").replace(/ {4,}/g, "   ").trim();
  return flat.length > 900 ? `${flat.slice(0, 897)}...` : flat || "-";
}

/**
 * Send an approved template message. Unlike free text, WhatsApp delivers these
 * outside the 24-hour window. `logBody` is what message_log records, since the
 * template's wording lives in Meta. Never throws; true only if Meta accepted it.
 */
export async function sendWhatsAppTemplate(
  to: string,
  template: { name: string; language: string },
  params: string[],
  logBody: string
): Promise<boolean> {
  try {
    const token = process.env.WA_TOKEN;
    const phoneNumberId = process.env.WA_PHONE_NUMBER_ID;
    if (!token || !phoneNumberId) throw new Error("Missing WA_TOKEN or WA_PHONE_NUMBER_ID");

    const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: template.name,
          language: { code: template.language },
          components: [
            {
              type: "body",
              parameters: params.map((p) => ({ type: "text", text: templateParam(p) })),
            },
          ],
        },
      }),
    });

    if (!res.ok) {
      console.error(
        "[sendWhatsAppTemplate] Graph API error",
        res.status,
        await res.text().catch(() => "<unreadable>")
      );
      return false;
    }

    const json = (await res.json()) as GraphSendResponse;
    const { error } = await createServerClient().from("message_log").insert({
      wa_message_id: json.messages?.[0]?.id ?? null,
      phone: to,
      direction: "out",
      body: logBody,
    });
    if (error) console.error("[sendWhatsAppTemplate] message_log insert failed", error.message);
    return true;
  } catch (err) {
    console.error("[sendWhatsAppTemplate] send failed", err);
    return false;
  }
}
