-- Undo 202612230001_part_name_guard.sql (names already saved stay as they are)
drop trigger if exists wbs_items_snap_part on public.wbs_items;
drop function if exists public.wbs_items_snap_part();
drop function if exists public.part_snap(uuid, text, uuid);
drop function if exists public.edit_distance(text, text);
drop index if exists public.wbs_items_project_part_idx;
