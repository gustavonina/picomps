-- Removes the optional competition date added by 005-event-date.sql. Nothing else is touched.
begin;
alter table public.events drop column if exists event_date;
commit;
