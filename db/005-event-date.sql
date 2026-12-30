-- CDM Comps: a competition can carry the date it was actually held.
-- Until now every list showed the row's created_at, so a comp set up today for 5 January showed today.
-- Safe to run twice. Existing rows keep null and fall back to created_at, so nothing changes until a date is set.
begin;
set local lock_timeout='5s';
alter table public.events add column if not exists event_date date;
comment on column public.events.event_date is 'Date the competition was held. Null means the app shows created_at.';
commit;
