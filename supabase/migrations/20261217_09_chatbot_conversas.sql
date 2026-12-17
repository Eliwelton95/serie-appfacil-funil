-- Chatbot AppFácil Livros: histórico de conversas + leitura só do admin.
create table if not exists public.chat_messages(
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  role text not null check(role in('user','bot','system')),
  message text not null check(length(trim(message)) between 1 and 1200),
  intent text, book_id int references public.books(id) on delete set null,
  source text not null default 'chatbot', metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now());
create index if not exists chat_messages_session_idx on public.chat_messages(session_id, created_at);
create index if not exists chat_messages_created_idx on public.chat_messages(created_at desc);
alter table public.chat_messages enable row level security;
drop policy if exists chat_messages_public_insert on public.chat_messages;
drop policy if exists admin_chat_messages on public.chat_messages;
create policy chat_messages_public_insert on public.chat_messages
  for insert with check(role in('user','bot','system') and source='chatbot');
create policy admin_chat_messages on public.chat_messages
  for all using(public.is_admin()) with check(public.is_admin());
