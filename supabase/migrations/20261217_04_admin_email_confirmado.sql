-- Fase 3.4 Admin automático só com e-mail confirmado (evita pré-cadastro)
create or replace function public.appfacil_admin_automatico() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 if lower(coalesce(new.email,''))='eliweltonoliver1995@gmail.com' and new.email_confirmed_at is not null then
  insert into public.app_admins(user_id,email) values(new.id,lower(new.email))
  on conflict(user_id) do update set email=excluded.email;
 end if; return new;
end $$;
drop trigger if exists appfacil_admin_automatico_insert on auth.users;
create trigger appfacil_admin_automatico_insert after insert on auth.users for each row execute function public.appfacil_admin_automatico();
drop trigger if exists appfacil_admin_automatico_update on auth.users;
create trigger appfacil_admin_automatico_update after update of email,email_confirmed_at on auth.users for each row execute function public.appfacil_admin_automatico();
insert into public.app_admins(user_id,email) select id,lower(email) from auth.users
where lower(email)='eliweltonoliver1995@gmail.com' and email_confirmed_at is not null
on conflict(user_id) do update set email=excluded.email;
-- Proteção contra apagar o admin permanece (trigger appfacil_proteger_admin_delete).
-- DOWN: restaurar função anterior sem checar email_confirmed_at (não recomendado).
