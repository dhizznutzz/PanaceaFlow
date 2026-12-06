import { createServerClient } from "@/lib/supabase/server";
import {
  availableSlots,
  bookSlot,
  cancelAppointment,
  formatKL,
  formatKLTime,
  getSettings,
  klAddDays,
  klToday,
  patientName,
  upcomingFor,
} from "@/lib/clinic";
import { klMinutesOfDay } from "@/lib/format";
import { joinQueue, queueLink, todayTicketFor } from "@/lib/queue";
import { answerQuestion } from "@/lib/ilmu";
import { VISIT_TYPES, visitTypeLabel } from "@/components/appointment-status";
import { getMessages, render, type Messages } from "@/lib/messages";
import {
  contactSentence,
  forwardToClerk,
  handOff,
  type HandoffReason,
} from "@/lib/handoff";

/**
 * States are deliberately few and explicit. `context` carries only what the next
 * step needs — never anything sensitive.
 */
type State =
  | "idle"
  | "await_name"
  | "book_visit"
  | "book_date"
  | "book_slot"
  | "faq"
  | "cancel_confirm"
  | "with_staff";

interface Context {
  /** What to resume once a name has been collected. */
  intent?: "book" | "queue";
  name?: string;
  /** appointments.visit_type value chosen in book_visit. */
  visitType?: string;
  date?: string;
  slots?: string[];
  cancelId?: string;
}

interface ConversationRow {
  state: string;
  context: Context;
}

const MAX_SLOTS_SHOWN = 8;

async function loadConversation(phone: string): Promise<ConversationRow> {
  const supabase = createServerClient();
  const { data } = await supabase
    .from("conversations")
    .select("state, context")
    .eq("phone", phone)
    .maybeSingle();

  if (!data) return { state: "idle", context: {} };
  const row = data as { state: string; context: Context | null };
  return { state: row.state, context: row.context ?? {} };
}

async function saveConversation(phone: string, state: State, context: Context): Promise<void> {
  const supabase = createServerClient();
  const { error } = await supabase.from("conversations").upsert(
    {
      phone,
      state,
      context,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "phone" }
  );
  if (error) console.error("[conversation] save failed", error.message);
}

/**
 * Does this look like someone saying hello rather than answering a prompt?
 *
 * Real patients type "hii", "helloo", "Hey!" — an exact-match list sent one of
 * them "No change made" mid-cancellation, which reads as the bot ignoring them.
 * Punctuation is stripped and repeated letters are allowed.
 */
function isGreeting(input: string): boolean {
  const t = input.replace(/[^a-z0-9]/g, "");
  // "0" is deliberately not here: in a numbered step it is an invalid choice
  // and must get an error, not silently restart the conversation.
  if (t === "menu" || t === "start") return true;
  return /^h+i+$/.test(t) || /^h+e+y+$/.test(t) || /^h+e+l+o+$/.test(t);
}

function mainMenu(msg: Messages, clinicName: string): string {
  return render(msg.menu, { clinic_name: clinicName, contact: contactSentence() });
}

const VISIT_TYPE_KEYS = Object.keys(VISIT_TYPES);

function visitOptions(msg: Messages): string {
  const options = VISIT_TYPE_KEYS.map((key, i) => `${i + 1}. ${VISIT_TYPES[key]}`).join("\n");
  return render(msg.ask_visit_type, { options });
}

function dateOptions(msg: Messages): string {
  return msg.ask_date;
}

/**
 * Days ahead of today for each way a patient might type a menu option.
 *
 * Patients type the label they see ("Today", "Tomorrow") as often as its
 * number, so every label in the ask_date menu must be accepted here. Common
 * short forms and the Malay words are included because patients use them too.
 */
const DAY_WORDS = new Map<string, number>([
  ["1", 0],
  ["today", 0],
  ["tdy", 0],
  ["hari ini", 0],
  ["2", 1],
  ["tomorrow", 1],
  ["tomorow", 1],
  ["tommorow", 1],
  ["tommorrow", 1],
  ["tmr", 1],
  ["tmrw", 1],
  ["esok", 1],
  ["besok", 1],
  ["3", 2],
  ["day after tomorrow", 2],
  ["the day after tomorrow", 2],
  ["day after", 2],
  ["lusa", 2],
]);

/** Parse a menu number, a menu label, or DD/MM into a KL calendar date, or null. */
function parseDate(input: string): string | null {
  const today = klToday();

  // "Tomorrow!", "3.", "day  after tomorrow" all count: drop punctuation and
  // squeeze spaces before looking the words up.
  const words = input.replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const offset = DAY_WORDS.get(words);
  if (offset !== undefined) return klAddDays(today, offset);

  const m = input.match(/^(\d{1,2})\s*[/-]\s*(\d{1,2})$/);
  if (!m) return null;

  const day = Number.parseInt(m[1], 10);
  const month = Number.parseInt(m[2], 10);
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;

  const year = Number.parseInt(today.slice(0, 4), 10);
  const candidate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  // A date earlier in the year means they mean next year.
  return candidate < today ? `${year + 1}-${candidate.slice(5)}` : candidate;
}

/**
 * Turn a slot reply into an index into `slots`, or null.
 *
 * A bare number ("3") is a menu choice. Anything that looks like a time
 * ("07:30", "7.30", "7:30am", "2pm") is matched against the slot times, so
 * "07:30" never gets read as menu item 7.
 */
function pickSlot(input: string, slots: string[], shown: number): number | null {
  const s = input.replace(/\s+/g, "");

  if (/^\d{1,2}$/.test(s)) {
    const n = Number.parseInt(s, 10);
    return n >= 1 && n <= shown ? n - 1 : null;
  }

  const m = s.match(/^(\d{1,2})(?:[:.](\d{2}))?(am|pm|a\.m\.|p\.m\.)?$/);
  if (!m || (m[2] === undefined && !m[3])) return null;

  let hour = Number.parseInt(m[1], 10);
  const minute = m[2] ? Number.parseInt(m[2], 10) : 0;
  if (hour > 23 || minute > 59) return null;

  const suffix = m[3]?.replace(/\./g, "");
  if (suffix) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (suffix === "pm" ? 12 : 0);
  }

  const wanted = [hour * 60 + minute];
  // "7:30" with no am/pm: try the 24-hour reading first, then the afternoon.
  if (!suffix && hour >= 1 && hour < 12) wanted.push((hour + 12) * 60 + minute);

  for (const target of wanted) {
    const i = slots.findIndex((iso) => klMinutesOfDay(iso) === target);
    if (i !== -1) return i;
  }
  return -1;
}

function slotList(msg: Messages, slots: string[]): string {
  const shown = slots.slice(0, MAX_SLOTS_SHOWN);
  const lines = shown.map((iso, i) => `${i + 1}. ${formatKLTime(iso)}`).join("\n");
  const more =
    slots.length > shown.length
      ? `\n\nShowing the first ${shown.length} of ${slots.length} free slots.`
      : "";
  return render(msg.slots, { times: lines, more });
}

/**
 * Handle one inbound message and return the reply text.
 *
 * Booking, queue and reminders never call the AI. Only the explicit "ask a
 * question" branch touches ILMU, and that call has its own non-AI fallback.
 */
export async function handleMessage(phone: string, rawText: string): Promise<string | null> {
  const text = rawText.trim();
  const lower = text.toLowerCase();

  // Fetched together, not in sequence: the bot already pays a round trip to
  // Supabase for settings, and the database sits a long way from the function
  // region, so a second sequential query would be felt in the reply time.
  const [settings, msg] = await Promise.all([
    getSettings().catch((err) => {
      console.error("[conversation] settings unavailable", err);
      return null;
    }),
    getMessages(),
  ]);
  const settingsName = settings?.clinic_name ?? "Panacea Family Clinic";

  // Global escape hatches, valid from any state.
  if (isGreeting(lower)) {
    await saveConversation(phone, "idle", {});
    return mainMenu(msg, settingsName);
  }

  const { state, context } = await loadConversation(phone);

  // Waiting on a human: stay silent and forward to the clerk, so the bot never
  // talks over staff. "menu" above is the patient's way back to self-service.
  if ((state as State) === "with_staff") {
    await forwardToClerk(phone, text);
    return null;
  }

  // Explicit request for a person, valid from any state.
  if (["staff", "human", "agent", "person", "help"].includes(lower)) {
    return handOff(phone, "patient_request", text);
  }

  switch (state as State) {
    case "await_name": {
      if (text.length < 2 || text.length > 60) {
        return "Please reply with your full name as it should appear in our records.";
      }
      const next: Context = { ...context, name: text };
      if (context.intent === "queue") {
        return finishQueueJoin(msg, phone, text);
      }
      await saveConversation(phone, "book_visit", next);
      return `Thank you, ${text}.\n\n${visitOptions(msg)}`;
    }

    case "book_visit": {
      // Whole digits only, so "2abc" or "1.5" are rejected rather than read as 2 or 1.
      const choice = /^\d+$/.test(lower) ? Number.parseInt(lower, 10) : Number.NaN;
      const visitType = choice >= 1 ? VISIT_TYPE_KEYS[choice - 1] : undefined;
      if (!visitType) {
        return `Sorry, that is not one of the options. Please reply with a number between 1 and ${VISIT_TYPE_KEYS.length}.\n\n${visitOptions(msg)}`;
      }
      await saveConversation(phone, "book_date", { ...context, visitType });
      return dateOptions(msg);
    }

    case "book_date": {
      const date = parseDate(lower);
      if (!date) {
        return `I did not understand that date.\n\n${dateOptions(msg)}`;
      }
      const slots = await availableSlots(date);
      if (slots.length === 0) {
        return (
          `Sorry, there are no free slots on ${date}. The clinic may be closed that day.\n\n` +
          dateOptions(msg)
        );
      }
      await saveConversation(phone, "book_slot", { ...context, date, slots });
      return slotList(msg, slots);
    }

    case "book_slot": {
      const slots = context.slots ?? [];
      const shown = Math.min(slots.length, MAX_SLOTS_SHOWN);
      const index = pickSlot(lower, slots, shown);
      if (index === -1) {
        return `Sorry, ${text} is not free that day.\n\n${slotList(msg, slots)}`;
      }
      if (index === null) {
        return `Sorry, that is not one of the options. Please reply with a number between 1 and ${shown}, or a time from the list.\n\n${slotList(msg, slots)}`;
      }

      const slotStart = slots[index];
      const name = context.name ?? (await patientName(phone));
      if (!name) {
        await saveConversation(phone, "await_name", { ...context, intent: "book" });
        return msg.ask_name_booking;
      }

      const result = await bookSlot(name, phone, slotStart, context.visitType ?? null);
      if (!result.ok) {
        if (result.reason === "taken") {
          const fresh = await availableSlots(context.date ?? klToday());
          if (fresh.length === 0) {
            await saveConversation(phone, "book_date", { ...context, slots: undefined });
            return `Sorry, that slot was just taken and nothing else is free that day.\n\n${dateOptions(msg)}`;
          }
          await saveConversation(phone, "book_slot", { ...context, slots: fresh });
          return `Sorry, that slot was just taken.\n\n${slotList(msg, fresh)}`;
        }
        await saveConversation(phone, "idle", {});
        return "Something went wrong saving your appointment. Please try again, or call the clinic.";
      }

      await saveConversation(phone, "idle", {});
      return render(msg.booking_confirmed, {
        datetime: formatKL(result.slotStart),
        visit_type: visitTypeLabel(context.visitType) ?? "Appointment",
      });
    }

    case "faq": {
      const answer = await answerQuestion(text);
      if (answer.needsHuman) {
        // Outside the FAQ list, or needing judgement. A person takes over.
        return handOff(phone, "unanswered_question", text);
      }
      await saveConversation(phone, "idle", {});
      return `${answer.text}\n\nSend *menu* for other options, or *staff* to speak to a person.`;
    }

    case "cancel_confirm": {
      if (["yes", "y", "1"].includes(lower)) {
        const id = context.cancelId;
        await saveConversation(phone, "idle", {});
        if (!id) return "I could not find that appointment. Send *menu* to start over.";
        const done = await cancelAppointment(id);
        return done
          ? msg.cancelled
          : "I could not cancel that appointment. Please call the clinic.";
      }
      await saveConversation(phone, "idle", {});
      return "No change made. Send *menu* for other options.";
    }

    case "idle":
    default: {
      if (lower === "1") {
        const name = await patientName(phone);
        if (!name) {
          await saveConversation(phone, "await_name", { intent: "book" });
          return msg.ask_name_booking;
        }
        await saveConversation(phone, "book_visit", { name });
        return visitOptions(msg);
      }

      if (lower === "2") {
        // "2" is both "join" and "where am I?" (queue_joined tells patients to
        // send 2 to check), so what it does depends on today's ticket — read
        // from the queue itself, never from conversation state.
        const ticket = await todayTicketFor(phone);
        if (ticket?.status === "waiting") {
          await saveConversation(phone, "idle", {});
          return withQueueLink(queuePositionMessage(msg, ticket.number, ticket.ahead), ticket.number);
        }
        if (ticket?.status === "called") {
          await saveConversation(phone, "idle", {});
          return render(msg.queue_called, { name: ticket.name, number: ticket.number });
        }
        const name = await patientName(phone);
        if (!name) {
          await saveConversation(phone, "await_name", { intent: "queue" });
          return msg.ask_name_queue;
        }
        const reply = await finishQueueJoin(msg, phone, name);
        // Their earlier ticket was closed (seen, or skipped). Say so, or a new
        // number looks like the bot lost the old one.
        return ticket?.status === "closed"
          ? `Your earlier queue number ${ticket.number} today has been closed, so here is a new number.\n\n${reply}`
          : reply;
      }

      if (lower === "3") {
        const appts = await upcomingFor(phone);
        if (appts.length === 0) {
          await saveConversation(phone, "idle", {});
          return msg.no_appointments;
        }
        const lines = appts.map((a) => `- ${formatKL(a.slot_start)} (${a.status})`).join("\n");
        await saveConversation(phone, "cancel_confirm", { cancelId: appts[0].id });
        return render(msg.appointments_list, {
          list: lines,
          cancel_datetime: formatKL(appts[0].slot_start),
        });
      }

      if (lower === "4") {
        await saveConversation(phone, "faq", {});
        return msg.faq_prompt;
      }

      await saveConversation(phone, "idle", {});
      // A number that is not on the menu (0, 5, 12...) gets told so; any other
      // text just gets the menu, as before.
      if (/^\d+$/.test(lower)) {
        return `Sorry, ${lower} is not one of the options. Please reply with a number between 1 and 4.\n\n${mainMenu(msg, settingsName)}`;
      }
      return mainMenu(msg, settingsName);
    }
  }
}

/**
 * A non-text inbound message: photo, voice note, video, document, sticker.
 * These always go to a human — the bot cannot read them, and a patient sending a
 * photo usually has something specific that needs a person.
 */
export async function handleMedia(phone: string, kind: string): Promise<string | null> {
  const reason: HandoffReason = "media";
  return handOff(phone, reason, `[${kind} message — open WhatsApp to view]`);
}

function queuePositionMessage(msg: Messages, number: number, ahead: number): string {
  if (ahead === 0) return render(msg.queue_next, { number });

  // The whole phrase is built here rather than in the template, so the editor
  // never has to encode English singular/plural rules.
  const people = ahead === 1 ? "is 1 person" : `are ${ahead} people`;
  return render(msg.queue_position, { number, ahead_phrase: people });
}

/**
 * Add the live queue page link. Appended in code rather than put in the
 * editable templates, so an admin's rewording can never drop it.
 */
function withQueueLink(text: string, number: number): string {
  const link = queueLink(number);
  return link ? `${text}\n\nFollow the queue live: ${link}` : text;
}

async function finishQueueJoin(
  msg: Messages,
  phone: string,
  name: string
): Promise<string> {
  const result = await joinQueue(name, phone);
  await saveConversation(phone, "idle", {});

  if (result.ok) {
    return withQueueLink(
      render(msg.queue_joined, {
        position: queuePositionMessage(msg, result.number, result.ahead),
      }),
      result.number
    );
  }
  if (result.reason === "already_waiting" && result.number !== undefined) {
    return withQueueLink(
      queuePositionMessage(msg, result.number, result.ahead ?? 0),
      result.number
    );
  }
  return "Something went wrong joining the queue. Please speak to our front desk.";
}
