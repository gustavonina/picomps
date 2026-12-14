-- Removes the delete feature. It does not restore previously deleted competitions.
begin;
drop function public.admin_delete_competition(uuid,boolean,text,text);
notify pgrst, 'reload schema';
commit;
