// Post-visit feedback message. Server-only callers (it is sent from /api/staff),
// but the file is pure so the dashboard can show the same wording as a preview.

/**
 * Fixed phrase every feedback message contains. /api/staff searches the
 * outgoing message_log for it to show when feedback was last sent, so do not
 * remove it from the template.
 */
export const FEEDBACK_MARKER = "How was your visit";

export function feedbackMessage(name: string, clinicName: string, visitDate: string): string {
  return (
    `Hi ${name} 👋, thank you for visiting ${clinicName} on ${visitDate} 🏥. ` +
    `${FEEDBACK_MARKER}? 😊 We would love to hear about your experience. ` +
    "Your feedback helps us improve 💙🙏"
  );
}
