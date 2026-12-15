-- Part names can't be misspelled into a new part any more.
-- When a task's part (wbs_items.platform_type) is saved, it snaps to the part
-- it was meant to be:
--   1. a name the project already uses, typed exactly: kept
--   2. same part, other spelling ("admin panel", or "Web Application" in a
--      project that uses "Web App"): the project's own spelling, else the
--      standard one (Mobile App, Web Application, Admin Panel, Landing Page,
--      Other), so a part never splits in two
--   3. a near-miss ("Admin pannel", "Mobil App"): the closest project part or
--      standard name, 1 letter off for short names and 2 for long ones, never
--      across different numbers ("Admin Panel 2" stays)
--   4. anything else is a real new part and is kept.
-- Existing data is not changed. Same rule in the app: snapPart() in constants.js.
-- Rollback: design-plans/part-name-guard-rollback.sql

create or replace function public.edit_distance(a text, b text)
returns int language plpgsql immutable parallel safe set search_path = public as $function$
declare
  la int := length(a); lb int := length(b);
  ca text[] := regexp_split_to_array(a, ''); cb text[] := regexp_split_to_array(b, '');
  before int[]; prev int[]; cur int[]; i int; j int; v int;
begin
  -- letters added, dropped, changed or swapped ("ohter" → "other" is 1)
  if la = 0 then return lb; end if;
  if lb = 0 then return la; end if;
  prev := array(select generate_series(0, lb));
  cur := array_fill(0, array[lb + 1]);
  before := array_fill(0, array[lb + 1]);
  for i in 1..la loop
    cur[1] := i;
    for j in 1..lb loop
      v := least(prev[j + 1] + 1, cur[j] + 1, prev[j] + case when ca[i] = cb[j] then 0 else 1 end);
      if i > 1 and j > 1 and ca[i] = cb[j - 1] and ca[i - 1] = cb[j] then
        v := least(v, before[j - 1] + 1);
      end if;
      cur[j + 1] := v;
    end loop;
    before := prev;
    prev := cur;
  end loop;
  return prev[lb + 1];
end; $function$;

create or replace function public.part_snap(p_project uuid, p_name text, p_exclude uuid default null)
returns text language plpgsql stable security definer set search_path = public as $function$
declare
  std constant text[] := array['Mobile App', 'Web Application', 'Admin Panel', 'Landing Page', 'Other'];
  v text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  k text;
  hit text;
begin
  if v = '' then return p_name; end if;
  if exists (select 1 from public.wbs_items w where w.project_id = p_project and w.id is distinct from p_exclude and w.platform_type = v) then
    return v;
  end if;
  k := public.part_key(v);

  -- same part, other spelling
  select w.platform_type into hit from public.wbs_items w
   where w.project_id = p_project and w.id is distinct from p_exclude
     and btrim(coalesce(w.platform_type, '')) <> '' and public.part_key(w.platform_type) = k
   group by w.platform_type order by count(*) desc limit 1;
  if hit is not null then return hit; end if;
  select s into hit from unnest(std) s where public.part_key(s) = k limit 1;
  if hit is not null then return hit; end if;

  -- a near-miss of a known part
  if length(k) >= 4 then
    select d.name into hit from (
      select c.name, c.ord, c.n, public.edit_distance(c.key, k) as dist from (
        select x.name, x.ord, x.n, public.part_key(x.name) as key from (
          select w.platform_type as name, 0 as ord, count(*) as n from public.wbs_items w
           where w.project_id = p_project and w.id is distinct from p_exclude and btrim(coalesce(w.platform_type, '')) <> ''
           group by w.platform_type
          union all
          select s, 1, 0 from unnest(std) s
        ) x
      ) c
      where abs(length(c.key) - length(k)) <= 2
        and regexp_replace(c.key, '[^0-9]', '', 'g') = regexp_replace(k, '[^0-9]', '', 'g')
    ) d
    where d.dist <= case when length(k) >= 8 then 2 else 1 end
    order by d.dist, d.ord, d.n desc
    limit 1;
    if hit is not null then return hit; end if;
  end if;
  return v;
end; $function$;

create or replace function public.wbs_items_snap_part() returns trigger
language plpgsql security definer set search_path = public as $function$
declare memo text; hit text;
begin
  if tg_op = 'UPDATE' and new.platform_type is not distinct from old.platform_type then return new; end if;
  if btrim(coalesce(new.platform_type, '')) = '' then return new; end if;
  if tg_op = 'INSERT' then
    -- a pasted list repeats a few names hundreds of times: work each out once per transaction
    memo := 'part_snap.k' || md5(new.project_id::text || '|' || new.platform_type);
    hit := current_setting(memo, true);
    if hit is not null and hit <> '' then new.platform_type := hit; return new; end if;
    new.platform_type := public.part_snap(new.project_id, new.platform_type, null);
    perform set_config(memo, new.platform_type, true);
    return new;
  end if;
  new.platform_type := public.part_snap(new.project_id, new.platform_type, new.id);
  return new;
end; $function$;

-- the guard looks up a project's part names
create index if not exists wbs_items_project_part_idx on public.wbs_items (project_id, platform_type);

revoke execute on function public.part_snap(uuid, text, uuid) from public, anon;

drop trigger if exists wbs_items_snap_part on public.wbs_items;
create trigger wbs_items_snap_part before insert or update of platform_type on public.wbs_items
  for each row execute function public.wbs_items_snap_part();
