<div align="center">

<img src="lib/PanaceaFlow-banner.png" alt="PanaceaFlow — Panacea Family Clinic" width="100%" />

# PanaceaFlow

**A WhatsApp assistant and staff dashboard for Panacea Family Clinic, Kuala Lumpur**

Patients book appointments, join the walk-in queue and get answers on WhatsApp.
Staff run the day from one live dashboard.

![Next.js](https://img.shields.io/badge/Next.js_16-000000?logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?logo=supabase&logoColor=white)
![WhatsApp](https://img.shields.io/badge/WhatsApp_Cloud_API-25D366?logo=whatsapp&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind_4-06B6D4?logo=tailwindcss&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-000000?logo=vercel&logoColor=white)

**[🚀 Live demo: panaceaflow.vercel.app](https://panaceaflow.vercel.app/login)** · **[💬 Try the WhatsApp bot](https://panaceaflow.vercel.app/try-bot)**

</div>

---

## 🧑‍⚖️ For judges: try it out

### 💬 Chat with the WhatsApp bot (no WhatsApp needed)

Open **https://panaceaflow.vercel.app/try-bot** and say *Hi*. This is the real bot, running in your browser as a test patient with a made-up phone number, so you don't need to be on our WhatsApp test list. Book an appointment, join the queue or ask a question, then watch it appear in the staff dashboard below. Send *staff* to hand the chat to a person, then reply to it from the dashboard's **Messages** page and the reply shows up in your chat.

### 🖥️ Staff dashboard

Sign in to the staff dashboard with this test account:

| | |
|---|---|
| **URL** | https://panaceaflow.vercel.app/login (or http://localhost:3000/login when running locally) |
| **Email** | `test.staff@panacea.test` |
| **Password** | `abc123` |

This is a **staff** account. You can use appointments, calendar, the walk-in queue, patients and the messages inbox. The Admin page is read-only for this role.

> All patient data in the system is **mock trial data**. No real patient information is stored.

### Things to try

1. **Appointments.** See today's bookings and change a booking's status (confirmed, completed, no-show, cancelled).
2. **Calendar.** Browse appointments by day and send a reminder manually.
3. **Walk-in queue.** Add a walk-in, then press **Call next**. The live board updates instantly.
4. **Public queue board.** Open `/queue?n=1` in another tab. This is the page walk-in patients get on WhatsApp to track their place, with no login.
5. **Messages.** The WhatsApp inbox, where staff take over a chat from the bot and reply to the patient directly.
6. **Patients.** Past visits, plus sending a post-visit feedback request.
7. **Admin.** See how clinic hours, doctors, FAQs and every bot message are edited with no code change.

---

## ✨ What it does

### For patients (on WhatsApp)

```
Welcome to Panacea Family Clinic.

1. Book an appointment
2. Join the walk-in queue
3. My appointments
4. Ask a question

Reply with a number, or send *staff* to speak to a person.
```

| Feature | How it works |
|---|---|
| 📅 **Book appointments** | Pick a visit type, a day and a free time slot. Capacity is re-checked at booking time, so a slot can't be double-booked. |
| 🎟️ **Walk-in queue** | Get a queue number and a live link showing how many people are ahead. WhatsApp alerts you when it's your turn. |
| 🔔 **Reminders** | Automatic WhatsApp reminders 24 hours and 1 hour before each appointment. |
| ❌ **View and cancel** | See upcoming appointments and cancel from the chat. |
| 🤖 **AI FAQ answers** | Ask in your own words ("are you open Sunday?", "boleh dapat MC?"). Answered by the ILMU AI, using only the clinic's own FAQ list. |
| 🙋 **Talk to a human** | Send *staff* at any time. Medical questions, complaints and anything the FAQs don't cover go straight to a person. |

### For clinic staff (web dashboard)

- **Live appointments and calendar**, updating in real time
- **Walk-in queue control**: add walk-ins, call the next patient (they get a WhatsApp message automatically)
- **WhatsApp inbox**: see every bot conversation, take over, and reply from the clinic number. A sound and badge alert fire when a patient is waiting for a human.
- **Patients and feedback**: visit history, one-click feedback requests
- **Admin**: opening hours, slot length, doctors, FAQs, and the wording of every bot message, all editable without a redeploy

---

## 🏗️ Architecture

```mermaid
flowchart LR
    P([📱 Patient]) <-->|WhatsApp| META[Meta WhatsApp<br/>Cloud API]
    META -->|webhook| WH["/api/whatsapp/webhook"]
    WH --> BOT[Bot state machine<br/>booking · queue · FAQ]
    BOT -->|reply| META
    BOT -.->|FAQ only, optional| ILMU[🤖 ILMU AI]
    BOT --> DB[(Supabase<br/>Postgres · Auth · Realtime)]

    CRON[⏰ cron-job.org<br/>every 15 min] --> REM["/api/cron/reminders"] --> META
    REM --> DB

    S([🧑‍⚕️ Staff]) --> DASH[Next.js dashboard]
    DASH <-->|RLS + realtime| DB
    DASH --> STAFF["/api/staff"] --> META

    P -->|live queue link| QB["/queue board"] --> DB
```

**Design principles**

- 🛡️ **The AI is never on the critical path.** Booking, the queue and reminders never call the AI. FAQ answers fall back to keyword matching if ILMU is unavailable, so a dead API key only makes answers less natural.
- 🔒 **Privacy by design.** A patient is name + phone + appointment time. No IC numbers, symptoms, diagnoses or medication are ever stored, and the bot never gives medical advice.
- 🧱 **Row Level Security on every table.** The browser dashboard can only read data if the signed-in user is staff. Bot conversation logs are server-only.
- ✅ **Reliable messaging.** Webhook signatures are verified (HMAC-SHA256), messages are de-duplicated, and reminders are claimed before sending, so nothing is sent twice.

---

## 🧰 Tech stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router) + TypeScript |
| UI | Tailwind CSS 4 + shadcn/ui |
| Database, auth and realtime | Supabase (Postgres) |
| Messaging | Meta WhatsApp Cloud API (Graph API v21.0) |
| AI | ILMU API (`ilmu-glm-5.3-flash`), FAQ answers only |
| Scheduling | cron-job.org → `/api/cron/reminders` |
| Hosting | Vercel |

---

## 🚀 Running locally

Requires **Node 22+**.

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run check-env            # shows exactly what is missing and where to get it
npm run dev
```

Open http://localhost:3000.

### What runs with which credentials

| Variables set | What works |
|---|---|
| None | Landing page only |
| Supabase only | Sign-in, dashboard, appointments, queue, admin. The bot can't send. |
| Everything except `ILMU_API_KEY` | Fully working. FAQ answers use the non-AI fallback. |
| Everything | Fully working with AI FAQ answers |

<details>
<summary><b>Environment variables</b></summary>

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable key (`sb_publishable_...`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret key (`sb_secret_...`), server only |
| `WA_TOKEN`, `WA_PHONE_NUMBER_ID` | Sending WhatsApp messages |
| `WA_VERIFY_TOKEN`, `WA_APP_SECRET` | Webhook handshake and signature check |
| `ILMU_API_KEY` | Optional: AI FAQ answers |
| `CLERK_WHATSAPP_NUMBER` | Optional: clerk alerts on hand-off |
| `CRON_SECRET` | Protects the reminders endpoint |

</details>

<details>
<summary><b>Onboarding a new developer</b></summary>

`.env.local` is gitignored, so a fresh clone has no credentials. **Do not pass secrets around in chat.** Each developer gets their own access:

- **Supabase.** Ask to be invited to the Supabase organisation, then read the URL and keys from **Project Settings > API** and **API Keys**. Create your own `sb_secret_...` key. The team shares one project, so you will see each other's test bookings.
- **WhatsApp.** Ask to be added to the Meta app under **App Roles > Roles**. Your number must be on the allowed-recipients list to receive messages.
- **The rest.** `CRON_SECRET` is any random string. `CLERK_WHATSAPP_NUMBER` is just a phone number. `ILMU_API_KEY` is optional.
- **On a Vercel Pro team**, `vercel link && vercel env pull .env.local` fetches everything in one go.

</details>

<details>
<summary><b>Database setup</b></summary>

The schema lives in `supabase/migrations/` and mock data in `supabase/seed.sql`. All are idempotent. Apply them in order in the Supabase SQL editor.

The first admin must be created from the SQL editor, because the `staff` insert policy requires an existing admin:

```sql
insert into public.staff (id, name, role)
select u.id, 'Your Name', 'admin'
from auth.users u
where u.email = 'you@example.com'
on conflict (id) do update set role = 'admin', name = excluded.name;
```

</details>

---

## 📁 Project structure

```
app/
  api/whatsapp/webhook/   WhatsApp webhook (verify, dedupe, run bot)
  api/cron/reminders/     reminder sender (CRON_SECRET-guarded)
  api/staff/              staff actions that send WhatsApp
  api/queue/status/       public queue numbers (no personal data)
  dashboard/              staff dashboard (appointments, calendar, queue, patients, messages, admin)
  queue/                  public live queue board
lib/
  conversation.ts         the bot state machine
  clinic.ts · queue.ts    booking and queue logic
  ilmu.ts                 AI FAQ answers with non-AI fallback
  handoff.ts              hand-off to a human
  messages.ts             editable bot message templates
supabase/                 migrations + seed data
docs/IMPLEMENTATION.md    full technical guide
```

For the full technical write-up, including every integration, design decision and gotcha, see **[docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md)**.

---

<div align="center">
<sub>Built for Panacea Family Clinic · Trial uses mock patient data only</sub>
</div>
