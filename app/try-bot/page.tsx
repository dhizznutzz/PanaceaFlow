import type { Metadata } from "next";
import { BotChat } from "./bot-chat";

export const metadata: Metadata = {
  title: "Try the WhatsApp bot · PanaceaFlow",
  description: "Chat with the Panacea Family Clinic WhatsApp assistant in your browser.",
};

/**
 * Public web demo of the WhatsApp bot, for anyone who is not on the Meta test
 * number's allowed list. Same bot, same database, fake phone number.
 */
export default function TryBotPage() {
  return (
    <main className="flex min-h-screen flex-col items-center bg-[var(--panacea-tint)] px-4 py-6">
      <BotChat />
    </main>
  );
}
