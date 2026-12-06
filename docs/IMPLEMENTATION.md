# Panacea Family Clinic — Implementation Guide

How every external service is wired in, how each build phase fits together, and the
specific traps that have already cost us time. Written for whoever picks this up next.

**Status as of 4 Dec 2026:** Phases 1–3 and 5–9 built and verified end to end against the
live Supabase project. Phase 4 (deploy) is the only one outstanding, blocked on a Vercel
login and the Meta dashboard configuration. Two integrations are wired but not yet live:
ILMU (no API key set, so the non-AI fallback is what currently answers FAQs) and real
WhatsApp delivery (needs a valid `WA_TOKEN`).

---

## 1. Architecture in one page

```
   WhatsApp user                          Clinic staff
        │                                      │
        │ text message                         │ browser
        ▼                                      ▼
  Meta WhatsApp Cloud API            Next.js App Router (Vercel)
  (Graph API v21.0)                  ├── /                 public landing
        │                            ├── /api/whatsapp/webhook   ← Meta posts here
        │  webhook POST              ├── /api/cron/reminders     ← cron-job.org (Phase 7)
        ▼                            └── /dashboard/*            staff UI (Phase 8)
  /api/whatsapp/webhook                       │
        │                                      │
        ├── service role client ──────────────┤
        ▼                                      ▼
              Supabase Postgres (RLS enabled on all 8 tables)
              + Supabase Auth (staff login)
              + Supabase Realtime (appointments, queue_entries)
                             │
                             └── ILMU API (optional, FAQ answers only)
```

Two trust boundaries matter:

- **Server routes** use the Supabase **service role** key and bypass RLS entirely. They are
  the only thing allowed to touch `conversations` and `message_log`.
- **Browser** code uses the **publishable** key and is fully governed by RLS. A signed-in
  user who is not in the `staff` table sees nothing at all.

---

## 2. The integrations

### 2.1 Supabase — Postgres, Auth, Realtime

**What it does here:** the entire data layer, staff authentication, and live-updating
queue/appointment views in the dashboard.

**Setup:**

1. supabase.com/dashboard → **New project**. Pick a region close to Kuala Lumpur
   (`ap-southeast-1` / Singapore is nearest; our current project is in `ap-northeast-1`,
   which adds roughly 70ms each way — not worth recreating now).
2. Save the database password somewhere permanent; it is shown once.
3. **Settings → API** for the project URL, **Settings → API Keys** for the keys.

**Env vars:**

| Name | Value format | Used by |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` | both clients |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `sb_publishable_...` | browser client |
| `SUPABASE_SERVICE_ROLE_KEY` | `sb_secret_...` | server routes only |

> **Trap that has already bitten us twice.** This project has **legacy JWT API keys
> disabled**. The old `eyJhbGci...` anon and service_role JWTs are dead. Use the
> `sb_publishable_` and `sb_secret_` formats. If you paste a legacy JWT, every server-side
> insert fails with `Legacy API keys are disabled` — and because the webhook correctly
> returns 200 regardless, you get a *silent* failure: Meta sees success, the patient gets
> no reply, and the database stays empty. Check `message_log` has rows, never trust the
> HTTP status alone.

**Code:** `lib/supabase/server.ts` (service role, server only — never import into a client
component) and `lib/supabase/client.ts` (publishable key, marked `"use client"`). Both read
env inside the function and throw on missing values, which is deliberate: it fails loudly at
call time rather than silently at build time.

**Applying the schema:** paste `supabase/migrations/001_init.sql` then `supabase/seed.sql`
into the SQL editor. Both are idempotent — safe to re-run.

**Bootstrapping the first staff user** — this one is not optional and not obvious:

```sql
-- 1. Dashboard → Authentication → Users → Add user (tick Auto Confirm User)
-- 2. then, in the SQL editor:
insert into public.staff (id, name, role)
select u.id, 'Your Name', 'admin'
from auth.users u
where u.email = 'you@example.com'
on conflict (id) do update set role = 'admin', name = excluded.name;
```

It **must** run in the SQL editor, which executes as `postgres` and bypasses RLS. The
`staff_insert` policy requires `is_admin()`, so the very first admin row is impossible to
create through the app — by design, otherwise anyone who signed up could grant themselves
staff access.

**Realtime:** `appointments` and `queue_entries` are in the `supabase_realtime` publication
with `replica identity full`, so update events carry previous row values. Subscribe from the
browser with the publishable key; RLS still applies to realtime payloads.

### 2.2 Meta WhatsApp Cloud API (Graph API v21.0)

**What it does here:** receives patient messages and sends replies.

**Setup:**

1. developers.facebook.com → create an app → add the **WhatsApp** product.
2. From **API Setup**, copy the **Phone number ID** and a **temporary access token**
   (24-hour). For anything beyond testing, create a System User token that does not expire.
3. **App Settings → Basic → App Secret** for `WA_APP_SECRET`.
4. Invent `WA_VERIFY_TOKEN` yourself — any long random string. It is a shared secret between
   your env and the Meta dashboard, nothing more.
5. **WhatsApp → Configuration → Webhook → Edit**: callback URL
   `https://<domain>/api/whatsapp/webhook`, plus the verify token. Click Verify and save.
6. **Webhook fields → Manage → tick `messages`.**

**Env vars:** `WA_TOKEN`, `WA_PHONE_NUMBER_ID`, `WA_VERIFY_TOKEN`, `WA_APP_SECRET`.

> **Ticking `messages` is the most-missed step.** Verification succeeding does not mean
> messages flow. Without that subscription Meta saves your URL happily and then never sends
> anything. If the handshake passed but nothing arrives, check this first.

Other things worth knowing:

- While the app is in development mode, you can only message numbers on the
  **allowed recipients** list. Add your own number there.
- Meta cannot reach `localhost`. Use the deployed URL, or `npx ngrok http 3000`.
- Meta compares the handshake response **byte-for-byte**. Return the raw `hub.challenge`
  as `text/plain` — no JSON wrapper, no quotes, no trailing newline.
- Meta retries any non-200 with backoff and disables the subscription after repeated
  failures. Our route therefore returns 200 for everything except a bad signature (401).

**Code:** `lib/whatsapp.ts` (`sendWhatsApp`) and `app/api/whatsapp/webhook/route.ts`.

### 2.3 shadcn/ui + Tailwind 4

**What it does here:** all dashboard UI primitives.

Config is `components.json` (style `base-nova`, `neutral` base colour, lucide icons).
Installed components live in `components/ui/`: button, input, table, card, badge, dialog,
select.

Add more with `npx shadcn@latest add <component>`.

Two notes specific to this version: it is built on `@base-ui/react`, not Radix — so there is
no `@radix-ui/*` in `package.json` and that is correct, not a missing dependency. And
`lib/utils.ts` re-exports `cn` from the official `cn` package (`shadcn-ui/cn`) rather than
the older `clsx` + `tailwind-merge` pair. That package requires **Node ≥ 22**.

### 2.4 ILMU API — AI for FAQ answers

**What it does here:** natural-language FAQ answers only. Nothing else.

OpenAI-compatible, so any OpenAI client works by overriding the base URL:

- Base URL: `https://api.ilmu.ai/v1`
- Model: `ilmu-glm-5.3-flash`
- Env var: `ILMU_API_KEY`

> **Hard rule 5: booking, queue and reminders must never depend on the AI call.** Wrap every
> ILMU call in a try/catch with a non-AI fallback — serve the matching `faqs` row verbatim if
> the model is unavailable. A dead ILMU key during the demo must degrade FAQ phrasing, not
> break appointments.

Not yet implemented or tested. Phase 9.

### 2.5 cron-job.org — reminder scheduling

**What it does here:** calls `/api/cron/reminders` every 15 minutes, since the free Vercel
plan does not give fine-grained cron.

Setup once the route exists (Phase 7): create a job pointing at
`https://<domain>/api/cron/reminders`, interval every 15 minutes, and add a header or query
parameter carrying `CRON_SECRET`. The route must reject any request without it — an unguarded
cron endpoint lets anyone on the internet spam your patients with reminders.

The 15-minute granularity is why `appointments` has `reminder_24h_at` and `reminder_1h_at`
columns: each run claims the rows whose reminder time has passed and whose reminder column is
still null, then stamps it. That makes the job idempotent and safe to run twice.

### 2.6 Vercel — hosting

Import the GitHub repo; Next.js is auto-detected. Paste the whole `.env.local` into the env
var screen (it accepts bulk `.env` paste) rather than adding rows one at a time.

Three deploy-specific traps:

- **`NEXT_PUBLIC_*` vars are inlined at build time.** Set them *before* the first build or
  redeploy after adding them, otherwise the client bundle ships `undefined`.
- **Deployment Protection.** If Vercel Authentication is on for production, Meta's webhook
  receives an HTML login page and verification fails for a reason nothing in your logs
  explains.
- **Use the production domain for the Meta webhook**, never a preview URL — preview URLs
  change on every deployment.

Vercel's default Node is 24, which satisfies the `cn` package's `engines.node >= 22`.

### 2.7 Next.js 16 configuration constraints

`next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`. One
consequence is discovered, verified, and worth writing down:

> **Route segment configs `runtime` and `dynamic` are both rejected under
> `cacheComponents`.** `export const dynamic = "force-dynamic"` fails the build with
> *"Route segment config 'dynamic' is not compatible with nextConfig.cacheComponents"*, and
> `export const runtime = "nodejs"` fails identically. Both were tested.

This is fine for route handlers: reading `req.url` or `req.text()` makes them request-time
anyway, and the build output confirms `ƒ /api/whatsapp/webhook` is Dynamic. Node is already
the default runtime, so nothing is lost.

It will matter more for the dashboard. A server component reading live Supabase data under
Cache Components needs explicit `use cache` / `Suspense` / `connection()` handling or the
build errors. **If Phase 8 throws confusing prerender errors, turning these two flags off is
the first thing to try** — they are optimisations, not requirements.

---

## 3. The build phases

Each phase ends with a stop: summarise, list files changed, suggest a commit message, and
wait before starting the next.

### Phase 1 — Scaffold ✅ complete (`6d4f934`)

Next.js App Router + TypeScript + Tailwind + ESLint, no `src/`. shadcn/ui with the seven
components listed above. `.env.example` tracked with names only. `.env.local` gitignored. Both
Supabase clients. Landing page.

**Done when:** `npm run build` passes.

### Phase 2 — Database ✅ complete (`3ff346c`)

`supabase/migrations/001_init.sql` and `supabase/seed.sql`.

Eight tables: `staff`, `clinic_settings`, `faqs`, `patients`, `appointments`,
`queue_entries`, `conversations`, `message_log`. RLS enabled on all eight. Realtime on
`appointments` and `queue_entries`.

The RLS model:

| Table | Staff | Admin only |
|---|---|---|
| `patients`, `appointments`, `queue_entries` | select, insert, update | — |
| `faqs`, `clinic_settings` | select | insert, update, delete |
| `staff` | select | insert, update |
| `conversations`, `message_log` | **no access** | **no access** |

Access is decided by two `security definer` helpers, `public.is_staff()` and
`public.is_admin()`, both `stable` with `search_path` pinned to `public, pg_temp`.

> **Why security definer is mandatory here:** a policy on `staff` that queries `staff`
> directly causes infinite recursion and Postgres aborts the query. The definer function
> breaks the cycle. Do not "simplify" these into inline subqueries.

`conversations` and `message_log` have RLS enabled with **zero policies** on purpose. They
are bot plumbing reached only via the service role key, which bypasses RLS. RLS-on with
no-policies denies all anon and authenticated access, which is exactly right. The Supabase
advisor flags this as INFO — accepted, not a bug. Do not "fix" it by adding a policy.

Seed data: clinic settings (open daily 08:00–22:00 including Sunday, 15-minute slots,
`max_per_slot` 1), six mock patients on `+6011` numbers, five placeholder FAQs.

**Done when:** the SQL runs cleanly on a fresh project.

### Phase 3 — WhatsApp webhook, echo ✅ complete (`524b10e`)

`lib/whatsapp.ts` and `app/api/whatsapp/webhook/route.ts`.

`GET` handles Meta's verification handshake. `POST` verifies the signature, dedupes, and
echoes. The order of operations in `POST` is load-bearing:

1. `const raw = await req.text()` — **once**
2. HMAC-SHA256 over that exact string, compared to the `x-hub-signature-256` header
3. `JSON.parse(raw)` — the same variable

> **Never call `req.json()` here.** It consumes the body stream so a later `req.text()`
> returns empty, and parsing then re-stringifying changes key order, whitespace and unicode
> escaping, producing a digest that can never match Meta's. Every genuine webhook would be
> rejected as forged — a failure that looks exactly like a wrong app secret, so you waste
> hours re-pasting credentials.

> **Check buffer lengths before `crypto.timingSafeEqual`.** It throws `RangeError` on length
> mismatch, which would turn a forged request into a 500 that Meta retries.

> **Dedupe by insert, not select-then-insert.** Attempt the `message_log` insert and treat
> Postgres error `23505` (unique violation on `wa_message_id`) as "already processed". Meta
> retries concurrently; a check-then-insert race sends the patient duplicate replies. Let the
> unique constraint be the lock.

Status updates (`value.statuses`) and non-text messages are ignored. Phone numbers are
normalised from Meta's digit-only `from` to E.164 with a leading `+`.

**Done when:** build passes and the GET handshake responds correctly to right and wrong
tokens. See §5 for the verification commands actually used.

### Phase 4 — Deploy 🔄 in progress

No new features. Push to GitHub (done), import to Vercel, set env vars, configure the Meta
webhook URL and verify token, subscribe to `messages`. See §2.6 and §2.2.

### Phase 5 — Conversation state machine ✅ built

`lib/conversation.ts`. State lives in the `conversations` table (`phone` primary key,
`state`, `context` jsonb). Six states: `idle`, `await_name`, `book_date`, `book_slot`,
`faq`, `cancel_confirm`. `context` carries only the next step's needs — intent, collected
name, chosen date, offered slots, the id of the appointment being cancelled. Nothing
sensitive is ever stored there.

`menu`, `hi`, `hello`, `start` and `hey` reset to the main menu from any state, so a
confused patient is never stuck. `0` is not a reset: in a numbered step, a number outside
the options gets an error and the same options again.

The webhook now calls `handleMessage()` instead of echoing. Signature verification, dedupe
and always-200 behaviour are untouched, and the `handleMessage` call is itself wrapped so a
state-machine throw still returns 200 with an apology rather than a 500.

### Phase 6 — Booking and queue ✅ built

`lib/clinic.ts` and `lib/queue.ts`.

Booking reads `open_hours` and `slot_minutes`, generates candidate slots in KL local time,
drops anything in the past (five minutes of slack), and excludes slots already holding
`max_per_slot` non-cancelled appointments. Capacity is re-checked at commit time, because
the patient may have taken minutes to choose — if the slot went while they were deciding,
they get the refreshed list rather than a double booking. `reminder_24h_at` and
`reminder_1h_at` are stamped at insert.

Queue numbers are allocated per `queue_date` using the `unique (queue_date, number)`
constraint as the lock: on a `23505` collision it re-reads the maximum and retries, up to
five times. Re-joining when already waiting returns the existing position instead of
creating a second entry. Position is the count of `waiting` entries with a lower number.

Neither path calls the AI.

### Phase 7 — Reminders cron ✅ built

`app/api/cron/reminders/route.ts`, accepts GET and POST, authorised by `CRON_SECRET` via
either an `Authorization: Bearer` header or a `?secret=` query parameter (cron-job.org finds
the latter easier).

Idempotency without an extra column: `reminder_24h_at` / `reminder_1h_at` hold the time a
reminder is *due*, and the row is **claimed by setting that column to null before sending**.
Overlapping runs therefore cannot double-send. Verified: a run that sent one reminder,
repeated immediately, sent zero.

The trade-off is deliberate — if the send fails after the claim, that reminder is skipped
rather than retried forever. A duplicate reminder is worse than a missed one.

### Phase 8 — Staff dashboard ✅ built

`app/login/page.tsx`, `app/dashboard/layout.tsx` and three screens: appointments, walk-in
queue, admin.

**Architectural decision:** the dashboard is entirely **client-side**, using the browser
client and the publishable key. RLS is the enforcement — a non-staff session reads zero rows
from every table — so there is no server-component data fetching to reconcile with Cache
Components, and no `@supabase/ssr` dependency. The layout's auth gate exists to show a
sensible screen, not to provide security.

Reads and non-notifying writes go straight to Postgres under RLS. Actions that must send
WhatsApp messages go through `app/api/staff/route.ts`, because `WA_TOKEN` is server-only.
That route checks authorisation twice over: the bearer token must resolve to a real auth
user, and that user must have a `staff` row.

Realtime subscriptions on `appointments` and `queue_entries` refresh the tables live.

### Phase 9 — AI FAQ answers ✅ built, not yet live

`lib/ilmu.ts`. `answerQuestion()` never throws and never returns empty. With no
`ILMU_API_KEY` it goes straight to the fallback; if the call errors, times out (8s) or
returns empty, it falls back too. The fallback scores keyword overlap against the `faqs`
table and returns the best match verbatim, or lists the answerable topics.

The system prompt constrains the model to the FAQ list, caps it at three sentences, and
forbids medical advice, diagnosis, and asking for an IC number or any medical detail.

**Currently answering via the fallback**, because no API key is set. This is hard rule 5
working as designed rather than a failure.

---

## 4. Hard rules

1. Secrets only via `process.env`. Never hardcoded. `.env.local` gitignored.
   `.env.example` carries **names only** — no values, ever.
2. **No sensitive fields anywhere.** No IC number, visit reason, symptoms, diagnosis or
   medication. A patient is name + phone + appointment time. If a column seems useful but is
   on this list, leave it out.
3. Service role key in server code only. Never in a client component.
4. The webhook returns 200 fast and dedupes on `wa_message_id`.
5. Booking, queue and reminders never depend on the AI call.
6. Work in small steps. Stop at the end of each phase and wait.

Trial uses mock patient data only.

---

## 5. Verification recipes

Reusable checks. All of these have been run against the real project.

**Build and lint**

```bash
npm run build   # expect: Compiled successfully, TypeScript clean
npm run lint    # expect: no output
```

**GET handshake** (replace the token with your `WA_VERIFY_TOKEN`)

```bash
# correct token → 200, body is exactly the challenge, Content-Type text/plain
curl -s -w "\nHTTP=%{http_code}\n" \
  "http://localhost:3000/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=YOUR_TOKEN&hub.challenge=abc123"

# wrong token → 403
curl -s -w "\nHTTP=%{http_code}\n" \
  "http://localhost:3000/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123"
```

**POST with a valid signature** — sign the exact bytes you send:

```bash
SECRET="$WA_APP_SECRET"
SIG=$(node -e "const c=require('crypto'),f=require('fs');\
process.stdout.write(c.createHmac('sha256',process.argv[1])\
.update(f.readFileSync(process.argv[2])).digest('hex'))" "$SECRET" body.json)

curl -s -w "\nHTTP=%{http_code}\n" -X POST \
  http://localhost:3000/api/whatsapp/webhook \
  -H "X-Hub-Signature-256: sha256=$SIG" \
  --data-binary @body.json
```

Expected: no signature → 401. Wrong signature → 401 (never 500). Valid → 200. Replaying the
same `wa_message_id` → 200 with **no** new `message_log` rows.

**Testing RLS as a real role** — impersonate inside a transaction and roll back:

```sql
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"<auth.users.id>","role":"authenticated"}';

select public.is_staff(), public.is_admin();
select count(*) from public.patients;   -- 0 if not staff

rollback;
```

Swap `authenticated` for `anon` to check the anonymous path. Everything should return 0 rows.

**Schema audit**

```sql
select c.relname, c.relrowsecurity as rls,
       (select count(*) from pg_policies p
         where p.schemaname='public' and p.tablename=c.relname) as policies
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind='r'
order by c.relname;
```

Expected: 8 rows, `rls` true everywhere, 20 policies total — 3 each on `staff`, `patients`,
`appointments`, `queue_entries`; 4 each on `faqs`, `clinic_settings`; 0 on `conversations`
and `message_log`.

---

## 6. Gotchas log

Real failures hit on this project, with the fix. Read this before debugging anything.

| Symptom | Cause | Fix |
|---|---|---|
| Webhook returns 200 but no reply and `message_log` empty | `SUPABASE_SERVICE_ROLE_KEY` is a legacy JWT; legacy keys are disabled | Use the `sb_secret_...` key |
| Migration fails `42601 syntax error at or near "for"` | `CREATE POLICY` had `TO` before `FOR` | Grammar is fixed-order: `AS` → `FOR` → `TO` → `USING` → `WITH CHECK` |
| Build fails: segment config not compatible with `cacheComponents` | `export const dynamic` or `runtime` in a route | Delete them; reading `req.url`/`req.text()` already forces request-time |
| Re-running the seed duplicates FAQs | `on conflict do nothing` can't fire — fresh uuid `id`, no unique constraint on `question` | Insert via `select ... where not exists` matched on question text |
| Dashboard renders empty tables, no error | No `staff` row, so `is_staff()` is false for everyone | Bootstrap an admin row from the SQL editor (§2.1) |
| Every real webhook rejected as forged | `req.json()` used, or body re-stringified before hashing | One `req.text()`, hash it, `JSON.parse` the same string |
| Forged request returns 500 instead of 401 | `timingSafeEqual` threw on length mismatch | Compare buffer lengths first |
| README title shows a `�` | File written as CP1252, not UTF-8 | Rewrite as UTF-8 |
| `npm run dev -- --port 3100` starts in the wrong directory | npm flag passthrough mangles it into a positional arg | Use `npx next dev --port 3100` |
| Second `next dev` exits immediately | Next allows one dev server per directory | Use the running one, or `npx next start` on another port |

---

### Phase 10 — Editable bot messages ✅ built

Clinic staff can reword what patients receive on WhatsApp from **Admin → WhatsApp bot
messages**, with no redeploy. This is separate from FAQ answers, which were already
editable: this covers the bot's *own* voice — the menu, booking prompts, confirmations,
queue updates, reminders and the hand-off acknowledgement.

**The defaults live in code, not the database.** `lib/message-defaults.ts` holds all 19
templates; `public.bot_messages` stores *overrides only*. `getMessages()` in
`lib/messages.ts` merges them and falls back to the code default whenever a row is
missing, blank, or the query fails. A patient can therefore never receive an empty
message because of a database edit — the same reasoning as the non-AI fallback in
`lib/ilmu.ts`.

Clearing a box, or restoring the default wording, **deletes** the override rather than
storing a blank.

Placeholders use `{braces}` and are substituted by `render()`. An unknown placeholder is
left visible rather than throwing, so a typo looks wrong to whoever typed it instead of
breaking the bot. The editor shows each message's placeholders as click-to-insert chips,
a live preview with sample values, and warns when an edit drops a placeholder.

> **Two messages contain marker phrases that must survive editing.** `/api/staff` greps
> `message_log` for `"Reminder:"` and `"How was your visit"` to tell which reminders and
> feedback requests were already sent. The editor warns if an edit removes them. If you
> add a message whose text another feature detects, declare it as `requires` in
> `lib/message-defaults.ts`.

Because `handleMessage` already awaited `getSettings()`, the messages fetch shares the
same `Promise.all` and adds no extra round trip.

## 7. Repository layout

```
app/
  layout.tsx                        root layout, metadata
  page.tsx                          landing page + staff sign-in link
  login/page.tsx                    staff email/password sign in
  dashboard/
    layout.tsx                      auth gate, nav, sign out
    page.tsx                        appointments list and status actions
    queue/page.tsx                  walk-in queue, add, call next
    admin/page.tsx                  clinic settings + FAQ editing (admin only)
  api/
    whatsapp/webhook/route.ts       GET handshake + POST handler
    cron/reminders/route.ts         CRON_SECRET-guarded reminder sender
    staff/route.ts                  authenticated staff actions that send WhatsApp
components/ui/                      shadcn primitives
docs/IMPLEMENTATION.md              this file
lib/
  supabase/server.ts                service role client — server only
  supabase/client.ts                publishable key client — browser, singleton
  whatsapp.ts                       sendWhatsApp + normalisePhone
  conversation.ts                   the bot state machine
  message-defaults.ts               all 19 message templates — pure, client-safe
  messages.ts                       server-side loader: defaults + DB overrides
  clinic.ts                         settings, slot generation, booking
  queue.ts                          queue allocation, position, call next
  ilmu.ts                           FAQ answers with non-AI fallback
  format.ts                         pure KL date helpers — safe in client code
  staff-api.ts                      client helper for /api/staff
  utils.ts                          cn re-export
supabase/
  migrations/001_init.sql           schema, RLS, realtime, grants
  seed.sql                          mock trial data
.env.example                        variable names only, never values
next.config.ts                      cacheComponents + partialPrefetching
```

**Import boundary worth preserving:** `lib/clinic.ts`, `lib/queue.ts`, `lib/ilmu.ts` and
`lib/conversation.ts` all import the service role client, so they are **server-only**.
Never import them from a client component. The pure date helpers were split into
`lib/format.ts` precisely so the dashboard can format KL times without dragging the service
role key into the browser bundle.
