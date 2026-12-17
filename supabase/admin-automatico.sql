-- AppFácil Livros — admin automático e permanente de Eliwelton
-- Rodar UMA vez no Supabase > SQL Editor (projeto serie-appfacil).
-- Depois disso: criar a conta em /admin com este e-mail + senha,
-- confirmar no e-mail e entrar direto no painel. Não precisa inserir
-- nada manualmente em app_admins, e esse acesso não pode ser apagado.

create table if not exists public.app_admins(
  user_id uuid primary key,
  email text,
  created_at timestamptz not null default now()
);

-- Ao criar o usuário (ou confirmar/trocar o e-mail), libera como admin.
create or replace function public.appfacil_admin_automatico()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(coalesce(new.email, '')) = 'eliweltonoliver1995@gmail.com' and new.email_confirmed_at is not null then
    insert into public.app_admins (user_id, email)
    values (new.id, lower(new.email))
    on conflict (user_id) do update set email = excluded.email;
  end if;
  return new;
end;
$$;

drop trigger if exists appfacil_admin_automatico_insert on auth.users;
create trigger appfacil_admin_automatico_insert
  after insert on auth.users
  for each row execute function public.appfacil_admin_automatico();

drop trigger if exists appfacil_admin_automatico_update on auth.users;
create trigger appfacil_admin_automatico_update
  after update of email, email_confirmed_at on auth.users
  for each row execute function public.appfacil_admin_automatico();

-- Se o usuário já existir, libera agora também.
insert into public.app_admins (user_id, email)
select id, lower(email) from auth.users
where lower(email) = 'eliweltonoliver1995@gmail.com' and email_confirmed_at is not null
on conflict (user_id) do update set email = excluded.email;

-- Proteção: esse acesso de admin não pode ser apagado depois.
create or replace function public.appfacil_proteger_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(coalesce(old.email, '')) = 'eliweltonoliver1995@gmail.com' then
    raise exception 'Acesso de administrador protegido: não pode ser apagado.';
  end if;
  return old;
end;
$$;

drop trigger if exists appfacil_proteger_admin_delete on public.app_admins;
create trigger appfacil_proteger_admin_delete
  before delete on public.app_admins
  for each row execute function public.appfacil_proteger_admin();

-- Conferência (deve voltar 1 linha após a conta ser criada):
select user_id, email, created_at from public.app_admins
where lower(email) = 'eliweltonoliver1995@gmail.com';
