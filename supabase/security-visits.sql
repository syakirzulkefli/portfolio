-- Privacy fix for the existing analytics table. No rows are changed or deleted.
-- Run this migration independently; do not rerun notes.sql (its legacy migration creates folders).
begin;
alter table public.visits enable row level security;
revoke all on public.visits from anon, public;
revoke all on public.visits from authenticated;
grant select on public.visits to authenticated;
do $$
declare policy_record record;
begin
  for policy_record in select policyname from pg_policies where schemaname = 'public' and tablename = 'visits'
  loop execute format('drop policy %I on public.visits', policy_record.policyname); end loop;
end $$;
create policy "admins can read visits" on public.visits for select to authenticated
using (exists (select 1 from public.admins where admins.user_id = auth.uid()));
-- The server-side analytics endpoint writes using the existing service role.
commit;
