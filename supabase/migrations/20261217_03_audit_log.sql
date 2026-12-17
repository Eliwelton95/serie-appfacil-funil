-- Fase 3.3 Auditoria: quem, quando, o quê (somente leitura para admin)
create table if not exists public.admin_audit_log(
 id uuid primary key default gen_random_uuid(), at timestamptz not null default now(),
 actor_user_id uuid, actor_email text, table_name text not null, row_id text,
 action text not null, old_row jsonb, new_row jsonb);
create index if not exists admin_audit_at_idx on public.admin_audit_log(at desc);
create index if not exists admin_audit_table_idx on public.admin_audit_log(table_name,at desc);
alter table public.admin_audit_log enable row level security;
drop policy if exists audit_admin_read on public.admin_audit_log;
create policy audit_admin_read on public.admin_audit_log for select using(public.is_admin());
create or replace function public.audit_row() returns trigger language plpgsql security definer set search_path=public as $$
declare r jsonb := case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
 insert into public.admin_audit_log(actor_user_id,actor_email,table_name,row_id,action,old_row,new_row)
 values(auth.uid(), lower(coalesce(auth.jwt()->>'email','')), tg_table_name,
   coalesce(r->>'id', r->>'key', r->>'user_id'), tg_op,
   case when tg_op in('UPDATE','DELETE') then to_jsonb(old) end,
   case when tg_op in('INSERT','UPDATE') then to_jsonb(new) end);
 return coalesce(new,old);
end $$;
do $$ declare t text; begin
 foreach t in array array['orders','entitlements','books','offers','store_settings','app_admins'] loop
  execute format('drop trigger if exists audit_%I on public.%I',t,t);
  execute format('create trigger audit_%I after insert or update or delete on public.%I for each row execute function public.audit_row()',t,t);
 end loop; end $$;
-- DOWN:
-- do $$ declare t text; begin foreach t in array array['orders','entitlements','books','offers','store_settings','app_admins'] loop execute format('drop trigger if exists audit_%I on public.%I',t,t); end loop; end $$;
-- drop function if exists public.audit_row(); drop table if exists public.admin_audit_log;
