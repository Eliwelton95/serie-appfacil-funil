-- Fase 3.2 paid_at: data real do pagamento para o BI
alter table public.orders add column if not exists paid_at timestamptz;
create or replace function public.orders_paid_at_trigger() returns trigger language plpgsql as $$
begin
  if new.status='pago' and (old.status is distinct from 'pago') then new.paid_at=coalesce(new.paid_at,now());
  elsif new.status<>'pago' then new.paid_at=null; end if;
  return new;
end $$;
drop trigger if exists orders_paid_at on public.orders;
create trigger orders_paid_at before insert or update of status on public.orders
for each row execute function public.orders_paid_at_trigger();
-- Backfill aproximado dos já pagos (usa updated_at; marcado como aproximação)
update public.orders set paid_at=updated_at where status='pago' and paid_at is null;
-- DOWN:
-- drop trigger if exists orders_paid_at on public.orders;
-- drop function if exists public.orders_paid_at_trigger();
-- alter table public.orders drop column if exists paid_at;
