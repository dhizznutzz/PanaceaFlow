/**
 * The /try-bot web demo talks to the real bot with made-up phone numbers, so
 * judges can try it without WhatsApp. Every demo number is +60990 followed by
 * seven digits: a range no Malaysian mobile uses, so a demo chat can never
 * touch a real patient's conversation, and nothing is ever sent to Meta for it.
 */
export const DEMO_PHONE_PATTERN = /^\+60990\d{7}$/;

export function isDemoPhone(phone: string): boolean {
  return DEMO_PHONE_PATTERN.test(phone);
}
