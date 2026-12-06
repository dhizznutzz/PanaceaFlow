import { connection } from "next/server";
import { queueBoard } from "@/lib/queue";

/**
 * Public, no login: today's queue for the /queue page.
 * Returns numbers and counts only — no names or phone numbers.
 *
 * GET /api/queue/status        → last called number, how many waiting
 * GET /api/queue/status?n=7    → plus ticket 7's status and how many are ahead
 */
export async function GET(req: Request): Promise<Response> {
  // Always live: never prerendered or cached (Cache Components is on).
  await connection();

  const raw = new URL(req.url).searchParams.get("n");
  const n = raw && /^\d{1,4}$/.test(raw) ? Number.parseInt(raw, 10) : null;

  try {
    const board = await queueBoard(n);
    return Response.json(board, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[queue/status]", err);
    return Response.json({ error: "Queue is unavailable right now" }, { status: 503 });
  }
}
