-- Picomps only. Take a fresh backup, then run the whole file in Supabase SQL Editor.
begin;
set local lock_timeout = '5s';
-- Do not run while a competition is live. No existing data is updated by the migration.
do $$
begin
  if exists (select from public.events where status = 'live') or exists (select from public.comps where is_active) then
    raise exception 'A competition is live. Wait until judging is finished before installing Comp Formats.';
  end if;
end $$;

create table public.comp_format_rounds (
  event_id uuid primary key references public.events(id) on delete cascade,
  series_id uuid not null,
  position integer not null check (position between 1 and 3),
  advance_to integer check (advance_to between 1 and 500),
  separate_groups boolean not null default false,
  locked boolean not null default false,
  roster_locked boolean not null default false,
  unique (series_id, position)
);
alter table public.comp_format_rounds enable row level security;
revoke all on public.comp_format_rounds from public, anon, authenticated;
grant select on public.comp_format_rounds to anon, authenticated;
create policy comp_format_rounds_read on public.comp_format_rounds for select using (
  public.coach_ok() or exists (select from public.events e where e.id = event_id and not e.hidden and e.status in ('live','past'))
);
-- DNS and the prior rank are standings fields. Keep source-to-destination entry IDs off the public API.
alter table public.athletes add column format_dns boolean not null default false,
  add column format_prior_rank integer check (format_prior_rank > 0);
create table public.comp_format_promotions (
  destination_id uuid primary key references public.athletes(id) on delete cascade,
  source_id uuid not null
);
alter table public.comp_format_promotions enable row level security;
revoke all on public.comp_format_promotions from public, anon, authenticated;

create function public.comp_format_on_event_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'live' then
    update public.comp_format_rounds as dst set locked = true
    from public.comp_format_rounds src where src.event_id = new.id and dst.series_id = src.series_id;
  end if;
  return new;
end $$;
create trigger comp_format_on_event_status after update of status on public.events
for each row when (old.status is distinct from new.status) execute function public.comp_format_on_event_status();

create function public.comp_format_on_class_open() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.is_active then
    update public.comp_format_rounds set locked = true, roster_locked = true where event_id = new.event_id;
    if found then
      update public.comp_format_rounds dst set locked = true from public.comp_format_rounds src
      where src.event_id = new.event_id and dst.series_id = src.series_id and not dst.locked;
    end if;
  end if;
  return new;
end $$;
create trigger comp_format_on_class_open after insert or update of is_active on public.comps
for each row execute function public.comp_format_on_class_open();

create function public.comp_format_on_score() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select from public.athletes a where a.id = new.athlete_id and a.format_dns) then
    raise exception 'This athlete is marked DNS. Clear DNS before recording a score.';
  end if;
  update public.comp_format_rounds f set roster_locked = true from public.comps c
  where c.id = new.comp_id and f.event_id = c.event_id and not f.roster_locked;
  return new;
end $$;
create trigger comp_format_on_score after insert or update on public.results
for each row execute function public.comp_format_on_score();
revoke all on function public.comp_format_on_event_status(), public.comp_format_on_class_open(), public.comp_format_on_score() from public, anon, authenticated;

create function public.admin_create_comp_format(p_name text, p_year integer, p_stages jsonb, p_hidden boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sid uuid := gen_random_uuid(); eid uuid; cid uuid; bid uuid; first_id uuid;
  stage jsonb; cls jsonb; stage_i int := 0; n int; max_wall int; b int;
  fmt_round text; secs int; quota int; category text; category_count int;
  categories text[]; first_categories text[];
begin
  if public.coach_ok() is distinct from true then raise exception 'Admin access required' using errcode = '42501'; end if;
  n := jsonb_array_length(p_stages);
  if p_hidden is null or p_name is null or length(trim(p_name)) not between 1 and 140 or p_year is null or p_year not between 2000 and 2100 or n is null or n not between 2 and 3 then
    raise exception 'Check the competition name, season year and format';
  end if;
  for stage in select value from jsonb_array_elements(p_stages) loop
    stage_i := stage_i + 1;
    fmt_round := case when stage_i = 1 then 'Quali' when stage_i = n then 'Final' else 'Semi' end;
    secs := case when fmt_round = 'Semi' then 300 else 240 end;
    quota := (stage->>'advance_to')::integer;
    if (stage_i < n and (quota is null or quota not between 1 and 500)) or (stage_i = n and quota is not null) then raise exception 'Check the advance numbers'; end if;
    select count(*), array_agg(x->>'category' order by x->>'category'), max((x->>'count')::integer)
      into category_count, categories, max_wall from jsonb_array_elements(stage->'classes') x;
    if category_count not between 1 and 27 or exists (select from jsonb_array_elements(stage->'classes') x where
       (x->>'category') is null or x->>'category' !~ '^(U9|U11|U13|U15|U17|U19|15[+]|Open|Masters) (M|F|Mixed)$' or
       x->>'count' is null or (x->>'count')::integer not between 0 and 30)
       or category_count <> (select count(distinct x) from unnest(categories) x) then raise exception 'Check classes and boulder counts'; end if;
    if stage_i = 1 then first_categories := categories;
    elsif categories is distinct from first_categories then raise exception 'New rounds need the same starting classes'; end if;
    insert into public.events (name, round, round_seconds, season_year, hidden, status)
    values (trim(p_name), fmt_round, secs, p_year, p_hidden, 'setup') returning id into eid;
    insert into public.comp_format_rounds(event_id, series_id, position, advance_to) values (eid, sid, stage_i, quota);
    for cls in select value from jsonb_array_elements(stage->'classes') loop
      category := cls->>'category';
      insert into public.comps(name, category, round, round_seconds, event_id, is_active)
      values (trim(p_name), category, fmt_round, secs, eid, false) returning id into cid;
      if first_id is null then first_id := cid; end if;
    end loop;
    for b in 1..max_wall loop
      insert into public.boulders(name, order_index, event_id) values ('B' || b, b-1, eid) returning id into bid;
      insert into public.class_boulders(comp_id, boulder_id)
      select c.id, bid from public.comps c join jsonb_array_elements(stage->'classes') x on x->>'category' = c.category
      where c.event_id = eid and (x->>'count')::int >= b;
    end loop;
  end loop;
  return jsonb_build_object('first_id', first_id, 'series_id', sid);
end $$;

create function public.admin_set_comp_format_rules(p_event uuid, p_advance integer, p_separate_groups boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.coach_ok() is distinct from true then raise exception 'Admin access required' using errcode = '42501'; end if;
  lock table public.events, public.comps, public.comp_format_rounds in share row exclusive mode nowait;
  update public.comp_format_rounds f set advance_to = p_advance, separate_groups = p_separate_groups
  where f.event_id = p_event and not f.locked and f.advance_to is not null and p_advance between 1 and 500
    and not exists (select from public.comp_format_rounds s join public.events e on e.id = s.event_id
      where s.series_id = f.series_id and e.status <> 'setup');
  if not found then raise exception 'Round rules are locked or the cutoff is invalid'; end if;
end $$;

-- Editing a linked preset before judging starts preserves Qualifiers and Final; the optional
-- Semi can be added or removed. Never remove a round containing entries or scores.
create function public.admin_edit_comp_format(p_event uuid, p_want_semi boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare root public.comp_format_rounds%rowtype; qual public.events%rowtype; mid uuid; f_id uuid; new_id uuid; b_id uuid; idx int;
begin
  if public.coach_ok() is distinct from true then raise exception 'Admin access required' using errcode = '42501'; end if;
  lock table public.events, public.comps, public.athletes, public.results, public.comp_format_rounds in share row exclusive mode nowait;
  select * into root from public.comp_format_rounds where event_id=p_event and position=1 and not locked;
  if not found or exists(select from public.comp_format_rounds f join public.events e on e.id=f.event_id where f.series_id=root.series_id and (f.locked or e.status<>'setup')) then raise exception 'Format changes are locked'; end if;
  select * into qual from public.events where id=p_event;
  select f.event_id into mid from public.comp_format_rounds f join public.events e on e.id=f.event_id where f.series_id=root.series_id and e.round='Semi';
  select f.event_id into f_id from public.comp_format_rounds f join public.events e on e.id=f.event_id where f.series_id=root.series_id and e.round='Final';
  if f_id is null then raise exception 'The Final is missing'; end if;
  if p_want_semi and mid is null then
    update public.comp_format_rounds set position=3 where event_id=f_id;
    insert into public.events(name,round,round_seconds,season_year,hidden,status) values(qual.name,'Semi',300,qual.season_year,qual.hidden,'setup') returning id into new_id;
    insert into public.comp_format_rounds(event_id,series_id,position,advance_to) values(new_id,root.series_id,2,6);
    insert into public.comps(event_id,name,category,round,round_seconds,is_active,hidden)
    select new_id,qual.name,c.category,'Semi',300,false,c.hidden from public.comps c where c.event_id=p_event;
    for idx in 1..4 loop
      insert into public.boulders(event_id,name,order_index) values(new_id,'B'||idx,idx-1) returning id into b_id;
      insert into public.class_boulders(comp_id,boulder_id) select id,b_id from public.comps where event_id=new_id;
    end loop;
    update public.comp_format_rounds set advance_to=10 where event_id=p_event;
  elsif not p_want_semi and mid is not null then
    if exists(select from public.comps c join public.athletes a on a.comp_id=c.id where c.event_id=mid)
      or exists(select from public.boulders where event_id=mid and image_path is not null)
      or exists(select from public.event_judge_codes where event_id=mid) then raise exception 'The semi has athletes, photos or a judge code. Nothing was removed.'; end if;
    delete from public.class_boulders where comp_id in (select id from public.comps where event_id=mid);
    delete from public.boulders where event_id=mid;
    delete from public.comps where event_id=mid;
    delete from public.events where id=mid;
    update public.comp_format_rounds set position=2 where event_id=f_id;
    update public.comp_format_rounds set advance_to=6 where event_id=p_event;
  end if;
end $$;
revoke all on function public.admin_edit_comp_format(uuid,boolean) from public, anon, authenticated;
grant execute on function public.admin_edit_comp_format(uuid,boolean) to anon, authenticated;

-- Linked rounds can be live with judging closed. Do not silently open every class.
create function public.admin_set_linked_round_state(p_event uuid, p_state text)
returns void language plpgsql security definer set search_path = '' as $$
declare current_status text; max_bib integer;
begin
  if public.coach_ok() is distinct from true then raise exception 'Admin access required' using errcode = '42501'; end if;
  lock table public.events, public.comps, public.athletes, public.results, public.comp_format_rounds in share row exclusive mode nowait;
  select e.status into current_status from public.events e join public.comp_format_rounds f on f.event_id=e.id where e.id=p_event;
  if not found then raise exception 'Linked round not found'; end if;
  if p_state='live' and current_status='setup' then
    if not exists (select from public.comps c join public.athletes a on a.comp_id=c.id where c.event_id=p_event and not c.hidden and not a.format_dns) then
      raise exception 'Add athletes to the round before setting it live';
    end if;
    select coalesce(max(a.bib),0) into max_bib from public.athletes a join public.comps c on c.id=a.comp_id where c.event_id=p_event;
    with numbered as (
      select a.id, row_number() over(order by c.created_at,c.category,a.order_index,a.id) n
      from public.athletes a join public.comps c on c.id=a.comp_id where c.event_id=p_event and a.bib is null
    ) update public.athletes a set bib=max_bib+numbered.n from numbered where a.id=numbered.id;
  elsif not ((p_state='past' and current_status='live') or (p_state='setup' and current_status='past')) then
    raise exception 'This round changed state. Refresh and try again.';
  end if;
  update public.comps set is_active=false where event_id=p_event and is_active;
  update public.events set status=p_state where id=p_event;
end $$;

create function public.admin_set_linked_class_open(p_class uuid, p_open boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.coach_ok() is distinct from true then raise exception 'Admin access required' using errcode = '42501'; end if;
  lock table public.events, public.comps, public.comp_format_rounds in share row exclusive mode nowait;
  update public.comps c set is_active=p_open from public.events e join public.comp_format_rounds f on f.event_id=e.id
  where c.id=p_class and c.event_id=e.id and e.status='live' and not c.hidden
    and (not p_open or (exists (select from public.athletes a where a.comp_id=c.id and not a.format_dns)
                       and exists (select from public.class_boulders b where b.comp_id=c.id)));
  if not found then raise exception 'Set the round live and add athletes and boulders before opening this class'; end if;
end $$;

-- One query for score/rank math, matched with the browser's existing integer-tenths score math.
create function public.comp_format_scores(p_event uuid)
returns table (entry_id uuid, category text, entry_name text, bib integer, person_id uuid,
  points numeric, place bigint, dns boolean, order_index integer)
language sql stable set search_path = '' as $$
with totals as (
  select a.id, c.category, a.name, a.bib, a.person_id, a.order_index, a.format_dns,
    case when f.position > 1 then a.format_prior_rank end as prior,
    coalesce(sum(greatest(0,
      case when r.top then 250 - greatest(0, r.attempts_to_top - 1) else 0 end,
      case when r.zone or r.top then 100 - greatest(0,
        (case when r.zone then r.attempts_to_zone else r.attempts_to_top end) - 1) else 0 end)), 0) as tenths,
    coalesce(sum(r.attempts_to_top) filter (where r.top),0) as tops,
    coalesce(sum(case when r.zone then r.attempts_to_zone else r.attempts_to_top end) filter (where r.zone or r.top),0) as zones
  from public.comps c join public.comp_format_rounds f on f.event_id = c.event_id
    join public.athletes a on a.comp_id = c.id
    left join public.results r on r.athlete_id = a.id and r.comp_id = c.id
  where c.event_id = p_event and not c.hidden
  group by a.id, c.category, f.position
)
select id, category, name, bib, person_id, tenths / 10.0,
  case when not format_dns then rank() over(partition by category order by format_dns, tenths desc, prior nulls last, tops, zones) end,
  format_dns, order_index
from totals;
$$;
revoke all on function public.comp_format_scores(uuid) from public, anon, authenticated;

create function public.admin_comp_format_advance(p_event uuid, p_expected text default null, p_selected uuid[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  src public.comp_format_rounds%rowtype; dst public.comp_format_rounds%rowtype;
  dest_status text; plan jsonb; prior jsonb; token text; tally integer;
begin
  if public.coach_ok() is distinct from true then raise exception 'Admin access required' using errcode = '42501'; end if;
  if p_expected is not null then
    -- Direct writes by the existing judge and admin interfaces participate in these table locks.
    -- Acquire in one order and fail fast under contention. No result can race the checks or replacement.
    lock table public.events, public.comps, public.athletes, public.results, public.comp_format_rounds, public.comp_format_promotions in share row exclusive mode nowait;
  end if;
  select * into src from public.comp_format_rounds where event_id = p_event;
  select * into dst from public.comp_format_rounds where series_id = src.series_id and position = src.position + 1;
  if src.advance_to is null or dst.event_id is null then return jsonb_build_object('status','blocked','reason','There is no next round.'); end if;
  if (select status from public.events where id = src.event_id) is distinct from 'past'
     or exists (select from public.comps where event_id = src.event_id and is_active) then
    return jsonb_build_object('status','blocked','reason','End this round and close judging first.');
  end if;
  select status into dest_status from public.events where id = dst.event_id;
  if dst.roster_locked or dest_status is distinct from 'setup'
      or exists (select from public.comps c where c.event_id = dst.event_id and c.is_active)
      or exists (select from public.comps c join public.results r on r.comp_id = c.id where c.event_id = dst.event_id) then
    return jsonb_build_object('status','blocked','reason','Advance is locked: the next round has opened for judging or has scores. Record any withdrawal by hand.');
  end if;
  if exists (select c.category from public.comps c where c.event_id = dst.event_id and not c.hidden group by c.category having count(*) > 1) then
    return jsonb_build_object('status','blocked','reason','The next round has duplicate class names. Fix its classes in Setup.');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',s.entry_id,'category',s.category,'name',s.entry_name,'rank',s.place,
      'points', s.points, 'bib',s.bib, 'chosen',s.place <= src.advance_to,
      'was_in',exists(select from public.athletes a join public.comp_format_promotions pr on pr.destination_id=a.id join public.comps c on c.id = a.comp_id where c.event_id = dst.event_id and pr.source_id = s.entry_id))
      order by s.category, s.place, s.order_index, s.entry_id),'[]'::jsonb)
  into plan from public.comp_format_scores(src.event_id) s
  where not s.dns and exists (select from public.comps c where c.event_id = dst.event_id and c.category = s.category and not c.hidden);
  select coalesce(jsonb_agg(jsonb_build_object('source_id',pr.source_id, 'category',c.category, 'name',a.name,
      'bib',a.bib,'dns',a.format_dns,'entry_id',a.id) order by c.category,a.order_index,a.id),'[]'::jsonb)
  into prior from public.athletes a join public.comps c on c.id = a.comp_id left join public.comp_format_promotions pr on pr.destination_id=a.id where c.event_id = dst.event_id;
  token := md5(jsonb_build_array(p_event, dst.event_id, src.advance_to, src.separate_groups, plan, prior,
      (select jsonb_agg(jsonb_build_array(a.id,a.person_id) order by a.id) from public.athletes a join public.comps c on c.id=a.comp_id where c.event_id=src.event_id),
      (select jsonb_agg(jsonb_build_array(c.id,c.category,c.hidden) order by c.id) from public.comps c where c.event_id=dst.event_id))::text);
  if p_expected is null or p_expected <> token then
    return jsonb_build_object('status',case when p_expected is null then 'preview' else 'stale' end,
      'token',token,'rows',plan,'existing',prior,'cutoff',src.advance_to,
      'target',(select round from public.events where id = dst.event_id));
  end if;
  if p_selected is null or exists (select v from unnest(p_selected) v where v is null or not exists
      (select from jsonb_array_elements(plan) x where x->>'id' = v::text)) then
    raise exception 'Selection no longer matches this preview; reopen Advance';
  end if;
  -- Keep the scores and identities of every earlier-round entry. Keep local hand-added entries.
  -- Only the previous promotion is replaced. A manually marked DNS entry is never reactivated here.
  delete from public.athletes a using public.comps c, public.comp_format_promotions pr
  where a.comp_id = c.id and c.event_id = dst.event_id and pr.destination_id = a.id and not a.format_dns;
  with candidates as (
    select gen_random_uuid() as dest_id, s.entry_id, c.id as class_id, s.entry_name,
      coalesce((select max(a.order_index) + 1 from public.athletes a where a.comp_id = c.id),0)
        + row_number() over(partition by c.id order by s.place, s.order_index, s.entry_id) - 1 as ord,
      s.person_id, s.bib, case when not src.separate_groups then s.place::integer end as prior_place
    from public.comp_format_scores(src.event_id) s join public.comps c on c.event_id = dst.event_id and c.category = s.category and not c.hidden
    where s.entry_id = any(p_selected) and not exists (select from public.athletes a
      join public.comp_format_promotions pr on pr.destination_id=a.id join public.comps nc on nc.id = a.comp_id
      where nc.event_id = dst.event_id and a.format_dns and pr.source_id = s.entry_id)
  ), inserted as (
    insert into public.athletes(id,comp_id,name,order_index,person_id,bib,format_prior_rank)
    select dest_id,class_id,entry_name,ord,person_id,bib,prior_place from candidates returning id
  )
  insert into public.comp_format_promotions(destination_id,source_id)
  select candidates.dest_id,candidates.entry_id from candidates join inserted on candidates.dest_id=inserted.id;
  get diagnostics tally = row_count;
  return jsonb_build_object('status','applied','count',tally,'target',(select round from public.events where id = dst.event_id));
end $$;

create function public.admin_set_format_dns(p_athlete uuid, p_dns boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.coach_ok() is distinct from true then raise exception 'Admin access required' using errcode = '42501'; end if;
  lock table public.athletes, public.results in share row exclusive mode nowait;
  if p_dns and exists (select from public.results where athlete_id = p_athlete) then
    raise exception 'This athlete already has scores. DNS is only for non-starters; scores have not changed.';
  end if;
  if p_dns is null then raise exception 'Choose DNS or Undo DNS'; end if;
  update public.athletes a set format_dns = p_dns from public.comps c join public.comp_format_rounds f on f.event_id = c.event_id
    where a.id = p_athlete and a.comp_id = c.id;
  if not found then raise exception 'This entry is not in a linked round'; end if;
end $$;

-- Public markers reflect a confirmed roster, not a prediction or a hidden class/competition.
create function public.comp_format_advanced(p_class uuid)
returns table (entry_id uuid, next_round text)
language sql stable security definer set search_path = '' as $$
  select pr.source_id, dest.round
  from public.comps c join public.events src on src.id = c.event_id
  join public.comp_format_rounds f on f.event_id = src.id
  join public.comp_format_rounds next on next.series_id = f.series_id and next.position = f.position + 1
  join public.events dest on dest.id = next.event_id
  join public.comps dc on dc.event_id = dest.id and dc.category = c.category
  join public.athletes child on child.comp_id = dc.id
  join public.comp_format_promotions pr on pr.destination_id=child.id
  join public.athletes orig on orig.comp_id = c.id and orig.id = pr.source_id
  where c.id = p_class and not c.hidden and not dc.hidden and not src.hidden and not dest.hidden
    and src.status = 'past' and not orig.format_dns and not child.format_dns;
$$;

revoke all on function public.admin_create_comp_format(text,integer,jsonb,boolean),
  public.admin_set_comp_format_rules(uuid,integer,boolean), public.admin_comp_format_advance(uuid,text,uuid[]),
  public.admin_set_format_dns(uuid,boolean), public.comp_format_advanced(uuid) from public, anon, authenticated;
grant execute on function public.admin_create_comp_format(text,integer,jsonb,boolean),
  public.admin_set_comp_format_rules(uuid,integer,boolean), public.admin_comp_format_advance(uuid,text,uuid[]),
  public.admin_set_format_dns(uuid,boolean), public.comp_format_advanced(uuid) to anon, authenticated;
revoke all on function public.admin_set_linked_round_state(uuid,text), public.admin_set_linked_class_open(uuid,boolean) from public, anon, authenticated;
grant execute on function public.admin_set_linked_round_state(uuid,text), public.admin_set_linked_class_open(uuid,boolean) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
