-- Panacea Family Clinic — WhatsApp Bot + Clinic Web System
-- Phase 2: seed data (mock trial data only)
-- Safe to re-run: every insert uses on conflict do nothing.
-- No sensitive fields anywhere: patients are name + phone + appointment time only.

insert into public.clinic_settings (id, clinic_name, open_hours, slot_minutes, max_per_slot)
values (
  1,
  'Panacea Family Clinic',
  '{
    "monday":    {"open": "08:00", "close": "22:00"},
    "tuesday":   {"open": "08:00", "close": "22:00"},
    "wednesday": {"open": "08:00", "close": "22:00"},
    "thursday":  {"open": "08:00", "close": "22:00"},
    "friday":    {"open": "08:00", "close": "22:00"},
    "saturday":  {"open": "08:00", "close": "22:00"},
    "sunday":    {"open": "08:00", "close": "22:00"}
  }'::jsonb,
  15,
  1
)
on conflict (id) do nothing;

-- Mock patients: obviously fake names and +6011 test numbers (E.164).
insert into public.patients (name, phone) values
  ('Aisyah Binti Contoh', '+60111000001'),
  ('Balachandran Muthu Sample', '+60111000002'),
  ('Chong Wei Mock', '+60111000003'),
  ('Devika A/P Periasamy Demo', '+60111000004'),
  ('Farid Bin Anuar Test', '+60111000005'),
  ('Grace Lim Placeholder', '+60111000006')
on conflict (phone) do nothing;

-- Placeholder FAQs: the clinic will replace these answers with real wording later.
-- Matched on question text rather than "on conflict do nothing": faqs.id is a fresh
-- uuid on every run and faqs.question has no unique constraint, so a conflict can
-- never fire and a bare "on conflict" would duplicate every row on re-run.
insert into public.faqs (question, answer, is_active)
select v.question, v.answer, true
from (values
  ('What are your opening hours?', 'We are open every day, Monday to Sunday, 8:00am to 10:00pm. (Placeholder answer to be replaced by the clinic.)'),
  ('How much is a consultation fee?', 'A standard consultation is RM30, subject to change. (Placeholder answer to be replaced by the clinic.)'),
  ('Which insurance panels do you accept?', 'We accept major panels; please contact us to confirm your provider. (Placeholder answer to be replaced by the clinic.)'),
  ('Do you accept walk-ins?', 'Yes, walk-ins are welcome. You can also join the queue via WhatsApp and we will alert you when your turn is near. (Placeholder answer to be replaced by the clinic.)'),
  ('Where are you located?', 'We are located in Kuala Lumpur; exact address to be added. (Placeholder answer to be replaced by the clinic.)'),
  ('Is there parking at the clinic?', 'Yes, there is parking available near the clinic. Details on parking bays and rates to be added. (Placeholder answer to be replaced by the clinic.)'),
  ('What payment methods do you accept?', 'We accept cash, debit and credit cards, and major e-wallets such as Touch ''n Go and DuitNow QR. (Placeholder answer to be replaced by the clinic.)'),
  ('Can I get a medical certificate (MC)?', 'Yes, our doctors can issue a medical certificate after a consultation when it is clinically appropriate. (Placeholder answer to be replaced by the clinic.)'),
  ('What services do you offer?', 'We offer general consultations, minor procedures, vaccinations and health screenings for the whole family. (Placeholder answer to be replaced by the clinic.)'),
  ('Do you offer vaccinations?', 'Yes, we offer common vaccinations for adults and children. Please contact us to check availability of a specific vaccine. (Placeholder answer to be replaced by the clinic.)'),
  ('Do you do health screenings or blood tests?', 'Yes, we offer basic health screenings and blood tests. Some tests may need fasting, so please ask our staff when booking. (Placeholder answer to be replaced by the clinic.)'),
  ('Do you see children and babies?', 'Yes, we are a family clinic and see patients of all ages, including children and babies. (Placeholder answer to be replaced by the clinic.)'),
  ('Do you have a female doctor?', 'We have female doctors on some shifts. Please send *staff* to check who is on duty. (Placeholder answer to be replaced by the clinic.)'),
  ('How do I book an appointment?', 'You can book right here on WhatsApp: send *menu* and choose the booking option to pick a time slot. (Placeholder answer to be replaced by the clinic.)'),
  ('How do I cancel an appointment?', 'Send *staff* on WhatsApp and our team will help you cancel or change your appointment. (Placeholder answer to be replaced by the clinic.)'),
  ('How long is the usual waiting time?', 'Waiting time depends on how busy we are. You can join the queue on WhatsApp and we will alert you when your turn is near. (Placeholder answer to be replaced by the clinic.)'),
  ('Are you open on public holidays?', 'We are usually open on public holidays, but hours may differ. Please check with us before your visit. (Placeholder answer to be replaced by the clinic.)'),
  ('Do you have a pharmacy or dispense medicine?', 'Yes, medicine prescribed by our doctors is dispensed at the clinic after your consultation. (Placeholder answer to be replaced by the clinic.)'),
  ('What languages do your staff speak?', 'Our staff speak English, Bahasa Malaysia, Mandarin and Tamil. (Placeholder answer to be replaced by the clinic.)'),
  ('Is the clinic wheelchair accessible?', 'Yes, the clinic is wheelchair accessible. Please let us know if you need any assistance on arrival. (Placeholder answer to be replaced by the clinic.)')
) as v(question, answer)
where not exists (
  select 1 from public.faqs f where f.question = v.question
);

-- No appointments, queue entries, conversations or message_log rows are seeded.
