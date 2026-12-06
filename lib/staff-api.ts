"use client";

import { createBrowserClient } from "@/lib/supabase/client";

export interface Handoff {
  phone: string;
  reason: string;
  since: string | null;
  name: string | null;
}

export interface StaffActionResult {
  ok: boolean;
  error?: string;
  number?: number;
  ahead?: number;
  handoffs?: Handoff[];
  /** list_feedback: phone (E.164) → when feedback was last sent (ISO). */
  feedback?: Record<string, string>;
  reminders?: SentReminder[];
  /** list_conversations: recent chats, newest first. */
  conversations?: Conversation[];
  /** list_messages: the conversation, oldest first. */
  messages?: ChatMessage[];
  /** list_messages: when the patient last messaged (ISO), or null. */
  last_in_at?: string | null;
}

export interface Conversation {
  phone: string;
  name: string | null;
  lastAt: string;
  lastBody: string;
  lastDirection: string;
  /** The bot is paused and the patient is waiting for a person. */
  waiting: boolean;
}

export interface ChatMessage {
  id: string;
  created_at: string;
  /** "in" from the patient, "out" from the clinic number (bot or staff). */
  direction: string;
  body: string;
}

export interface SentReminder {
  id: string;
  phone: string;
  name: string | null;
  sent_at: string;
  kind: "24h" | "1h" | "manual";
}

/** Call the authenticated staff API, attaching the current Supabase access token. */
export async function staffAction(
  body: Record<string, unknown>
): Promise<StaffActionResult> {
  const supabase = createBrowserClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "Not signed in" };

  try {
    const res = await fetch("/api/staff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    const json = (await res.json().catch(() => ({}))) as StaffActionResult & {
      error?: string;
    };
    if (!res.ok) return { ok: false, error: json.error ?? `HTTP ${res.status}` };
    return {
      ok: true,
      number: json.number,
      ahead: json.ahead,
      handoffs: json.handoffs,
      feedback: json.feedback,
      reminders: json.reminders,
      conversations: json.conversations,
      messages: json.messages,
      last_in_at: json.last_in_at,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Request failed" };
  }
}
