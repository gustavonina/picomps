-- Picomps only. Take a fresh backup before installing. No competition is deleted by installation.
begin;
set local lock_timeout='5s';
create function public.admin_delete_competition(p_id uuid, p_legacy boolean, p_expected text default null, p_name text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  series uuid; events uuid[]; classes uuid[]; entries uuid[]; rocks uuid[];
  summary jsonb; token text; canonical_name text; is_live boolean;
begin
  if public.coach_ok() is distinct from true then raise exception 'Admin access required' using errcode='42501'; end if;
  if p_expected is not null then
    lock table public.events, public.comps, public.athletes, public.results, public.comp_format_rounds, public.comp_format_promotions, public.boulders, public.class_boulders, public.event_judge_codes in share row exclusive mode nowait;
  end if;
  if p_legacy then
    select c.name,array[c.id] into canonical_name,classes from public.comps c where c.id=p_id and c.event_id is null;
    events := '{}'::uuid[];
  else
    select f.series_id into series from public.comp_format_rounds f where f.event_id=p_id;
    if series is null then
      select e.name,array[e.id] into canonical_name,events from public.events e where e.id=p_id;
    else
      select array_agg(e.id order by f.position), (array_agg(e.name order by f.position))[1] into events,canonical_name
      from public.events e join public.comp_format_rounds f on f.event_id=e.id where f.series_id=series;
    end if;
    select coalesce(array_agg(c.id order by c.id),'{}'::uuid[]) into classes from public.comps c where c.event_id=any(events);
  end if;
  if canonical_name is null then raise exception 'Competition no longer exists. Refresh Comps.'; end if;
  select coalesce(array_agg(a.id order by a.id),'{}'::uuid[]) into entries from public.athletes a where a.comp_id=any(classes);
  select coalesce(array_agg(b.id order by b.id),'{}'::uuid[]) into rocks from public.boulders b where b.event_id=any(events) or b.comp_id=any(classes);
  if exists (select from public.class_boulders l where l.boulder_id=any(rocks) and not coalesce(l.comp_id=any(classes),false)) then
    raise exception 'A boulder is shared with another competition. Nothing was deleted.';
  end if;
  if exists (select from public.results r where (r.athlete_id=any(entries) or r.boulder_id=any(rocks)) and not coalesce(r.comp_id=any(classes),false))
    or exists (select from public.comp_format_promotions pr where pr.source_id=any(entries) and not pr.destination_id=any(entries)) then
    raise exception 'Another competition is linked to this data. Nothing was deleted.';
  end if;
  is_live := exists(select from public.comps c where c.id=any(classes) and c.is_active) or exists(select from public.events e where e.id=any(events) and e.status='live');
  summary := jsonb_build_object('name',canonical_name,'live',is_live,
    'rounds',case when p_legacy then (select jsonb_build_array(c.round) from public.comps c where c.id=p_id)
        else (select jsonb_agg(e.round order by n.pos) from unnest(events) with ordinality n(id,pos) join public.events e on e.id=n.id) end,
    'classes',cardinality(classes),'entries',cardinality(entries),'boulders',cardinality(rocks),
    'scores',(select count(*) from public.results r where r.comp_id=any(classes)));
  token := pg_catalog.md5(jsonb_build_array(summary,events,classes,entries,rocks,
    (select jsonb_agg(to_jsonb(r) order by r.id) from public.results r where r.comp_id=any(classes)))::text);
  if p_expected is null or p_expected<>token then
    return summary || jsonb_build_object('status',case when p_expected is null then 'preview' else 'stale' end,'token',token);
  end if;
  if p_name is distinct from canonical_name then raise exception 'Type the exact competition name.'; end if;
  delete from public.results r where r.comp_id=any(classes);
  delete from public.class_boulders l where l.comp_id=any(classes);
  delete from public.comp_format_promotions pr where pr.destination_id=any(entries);
  delete from public.athletes a where a.id=any(entries);
  delete from public.boulders b where b.id=any(rocks);
  delete from public.event_judge_codes j where j.event_id=any(events);
  delete from public.comps c where c.id=any(classes);
  delete from public.events e where e.id=any(events);
  return summary || jsonb_build_object('status','deleted');
end $$;
revoke all on function public.admin_delete_competition(uuid,boolean,text,text) from public,anon,authenticated;
grant execute on function public.admin_delete_competition(uuid,boolean,text,text) to anon,authenticated;
notify pgrst, 'reload schema';
commit;
