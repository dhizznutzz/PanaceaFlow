# Panacea Family Clinic — WhatsApp Bot + Clinic Web System

A WhatsApp bot for patients of Panacea Family Clinic (Kuala Lumpur) that handles appointment booking, reminders, walk-in queue position and FAQ answers. A web dashboard for clinic staff to manage bookings, view and add walk-ins, call the next patient in the queue, and edit admin settings and FAQs.

## Stack

- Next.js App Router + TypeScript on Vercel
- Tailwind + shadcn/ui
- Supabase (Postgres, Auth, Realtime)
- Meta WhatsApp Cloud API (Graph API v21.0)
- ILMU API for AI
- cron-job.org for reminders: calls `/api/cron/reminders` every 15 minutes with `CRON_SECRET`

## Getting started

Requires Node 22+.

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run check-env            # tells you exactly what is missing and where to get it
npm run dev
```

Open http://localhost:3000.

## Onboarding a new developer

`.env.local` is gitignored and must stay that way, so a fresh clone has no
credentials. **Do not pass secrets around in chat.** Each developer gets their own
access to each source instead:

**Supabase (the three variables you actually need to develop)** — ask the project
owner to invite you to the Supabase organisation. Then read them yourself from
**Project Settings > API** and **Project Settings > API Keys**:

- `NEXT_PUBLIC_SUPABASE_URL` — Project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — the publishable key (`sb_publishable_...`)
- `SUPABASE_SERVICE_ROLE_KEY` — create your own secret key (`sb_secret_...`)

The whole team shares one Supabase project, so you will see each other's test
bookings. That is intended — it keeps the schema from drifting.

**WhatsApp** — ask to be added to the Meta app under **App Roles > Roles** as a
developer. You can then read the App Secret and generate your own token. Your phone
number also has to be on the allowed-recipients list to receive anything.

**The rest** — `CRON_SECRET` is any random string you pick locally.
`CLERK_WHATSAPP_NUMBER` is just a phone number, not a secret. `ILMU_API_KEY` is
optional; without it FAQ answers fall back to keyword matching.

**If the project is on a Vercel Pro team**, `vercel link && vercel env pull .env.local`
fetches everything in one command and is by far the easiest route. On a Hobby
account collaborators are not supported, so use the per-source access above.

### What runs without credentials

- No variables at all: the landing page works. Nothing else does.
- Supabase variables only: sign-in, the dashboard, appointments, queue and admin
  all work. The WhatsApp bot cannot send.
- Everything except `ILMU_API_KEY`: fully working; FAQ answers use the non-AI
  fallback.

Run `npm run check-env` at any point to see which group you are in.

## Database

The schema lives in `supabase/migrations/001_init.sql` and mock trial data in
`supabase/seed.sql`. Both are idempotent and safe to re-run. Apply them in order
via the Supabase SQL editor on a fresh project.

The first staff account has to be bootstrapped from the SQL editor, because the
`staff` insert policy requires an existing admin:

```sql
insert into public.staff (id, name, role)
select u.id, 'Your Name', 'admin'
from auth.users u
where u.email = 'you@example.com'
on conflict (id) do update set role = 'admin', name = excluded.name;
```

## Security notes

- `.env.local` is gitignored and must never be committed.
- `SUPABASE_SERVICE_ROLE_KEY` is server-only and must never be used in a client component.

## Data notes

The trial uses mock patient data only. The system stores no sensitive fields: no IC number, visit reason, symptoms, diagnosis or medication. A patient record is name + phone + appointment time, nothing more.
