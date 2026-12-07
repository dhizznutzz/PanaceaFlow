// Reminder sent by staff from the Appointments page (as opposed to the
// automatic 1-day / 1-hour reminders in app/api/cron/reminders/route.ts).

/**
 * Phrase only the staff-sent reminder contains. /api/staff's list_reminders
 * looks for it to label the reminder "sent by staff" on the calendar, so keep it
 * in the template. Like the automatic ones, the message must start "Reminder:".
 */
export const MANUAL_REMINDER_MARKER = "this is a reminder of your appointment";

export function manualReminderMessage(
  name: string,
  clinicName: string,
  when: string,
  contact: string
): string {
  return (
    `Reminder: 🔔\n\n` +
    `Hi ${name}, ${MANUAL_REMINDER_MARKER}:\n\n` +
    `🏥 ${clinicName}\n` +
    `📅 ${when}\n\n` +
    `Send *3* to view or cancel it or *staff* to speak to a person\n\n` +
    `${contact}`
  ).trim();
}
