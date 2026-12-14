-- Roll back the Picomps schema only if no linked-format competition has been created.
-- If this refuses, roll the web app back separately and leave the schema and round data intact.
begin;
set local lock_timeout = '5s';
lock table public.events, public.comps, public.athletes, public.results, public.comp_format_rounds, public.comp_format_promotions in share row exclusive mode nowait;
do $$
begin
  if exists (select from public.events where status='live') or exists (select from public.comps where is_active) then
    raise exception 'Wait for the live competition to finish';
  end if;
  if exists (select from public.comp_format_rounds) or exists (select from public.comp_format_promotions)
    or exists (select from public.athletes where format_dns or format_prior_rank is not null) then
    raise exception 'Comp Formats has saved data. Leave the schema in place and roll the app back separately.';
  end if;
end $$;
drop trigger comp_format_on_score on public.results;
drop trigger comp_format_on_class_open on public.comps;
drop trigger comp_format_on_event_status on public.events;
drop function public.comp_format_on_score();
drop function public.comp_format_on_class_open();
drop function public.comp_format_on_event_status();
drop function public.comp_format_advanced(uuid);
drop function public.admin_set_format_dns(uuid,boolean);
drop function public.admin_comp_format_advance(uuid,text,uuid[]);
drop function public.comp_format_scores(uuid);
drop function public.admin_set_linked_class_open(uuid,boolean);
drop function public.admin_set_linked_round_state(uuid,text);
drop function public.admin_edit_comp_format(uuid,boolean);
drop function public.admin_set_comp_format_rules(uuid,integer,boolean);
drop function public.admin_create_comp_format(text,integer,jsonb,boolean);
drop table public.comp_format_promotions, public.comp_format_rounds;
alter table public.athletes drop column format_prior_rank, drop column format_dns;
notify pgrst, 'reload schema';
commit;
