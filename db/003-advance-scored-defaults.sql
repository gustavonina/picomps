-- Picomps only. Take a fresh backup and run only while judging is closed.
begin;
set local lock_timeout = '5s';
lock table public.events, public.comps, public.athletes, public.results, public.comp_format_rounds, public.comp_format_promotions in share row exclusive mode nowait;
do $$
begin
  if exists (select from public.events where status='live') or exists (select from public.comps where is_active) then
    raise exception 'Wait for judging to finish before changing advancement.';
  end if;
end $$;

create or replace function public.admin_comp_format_advance(p_event uuid, p_expected text default null, p_selected uuid[] default null)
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
  with candidates as (
    select s.*, exists (select from public.results r join public.comps c on c.id=r.comp_id
       where r.athlete_id=s.entry_id and c.event_id=src.event_id) as has_score
    from public.comp_format_scores(src.event_id) s
    where not s.dns and exists (select from public.comps c where c.event_id = dst.event_id and c.category = s.category and not c.hidden)
  ), ranked as (
    select s.*, rank() over (partition by s.category,s.has_score order by s.place) as scored_place from candidates s
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',s.entry_id,'category',s.category,'name',s.entry_name,'rank',s.place,
      'points', s.points, 'bib',s.bib, 'has_score',s.has_score,
      'chosen',s.has_score and s.scored_place <= src.advance_to,
      'was_in',exists(select from public.athletes a join public.comp_format_promotions pr on pr.destination_id=a.id join public.comps c on c.id = a.comp_id where c.event_id = dst.event_id and pr.source_id = s.entry_id))
      order by s.category, s.has_score desc, s.place, s.order_index, s.entry_id),'[]'::jsonb)
  into plan from ranked s;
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

-- Keep the existing admin-code check and RPC access.
revoke all on function public.admin_comp_format_advance(uuid,text,uuid[]) from public, anon, authenticated;
grant execute on function public.admin_comp_format_advance(uuid,text,uuid[]) to anon, authenticated;
commit;
