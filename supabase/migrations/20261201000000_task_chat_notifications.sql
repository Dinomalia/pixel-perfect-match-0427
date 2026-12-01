-- Tabelas para Chat da Tarefa (@menções) e Notificações persistidas

create table if not exists public.task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id text not null,
  author_id text not null,
  author_name text not null,
  content text not null,
  mentioned_ids text[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists idx_task_comments_task_created
  on public.task_comments (task_id, created_at asc);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id text not null,
  sender_name text not null,
  task_id text not null,
  comment_id uuid references public.task_comments(id) on delete cascade,
  type text not null default 'mention',
  message_preview text not null default '',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_recipient_created
  on public.notifications (recipient_id, is_read, created_at desc);

alter table public.task_comments enable row level security;
alter table public.notifications enable row level security;

drop policy if exists "authenticated_select_task_comments" on public.task_comments;
drop policy if exists "authenticated_insert_task_comments" on public.task_comments;
drop policy if exists "authenticated_delete_task_comments" on public.task_comments;

create policy "authenticated_select_task_comments"
  on public.task_comments for select
  to authenticated
  using (true);

create policy "authenticated_insert_task_comments"
  on public.task_comments for insert
  to authenticated
  with check (true);

create policy "authenticated_delete_task_comments"
  on public.task_comments for delete
  to authenticated
  using (true);

drop policy if exists "authenticated_select_notifications" on public.notifications;
drop policy if exists "authenticated_insert_notifications" on public.notifications;
drop policy if exists "authenticated_update_notifications" on public.notifications;
drop policy if exists "authenticated_delete_notifications" on public.notifications;

create policy "authenticated_select_notifications"
  on public.notifications for select
  to authenticated
  using (true);

create policy "authenticated_insert_notifications"
  on public.notifications for insert
  to authenticated
  with check (true);

create policy "authenticated_update_notifications"
  on public.notifications for update
  to authenticated
  using (true)
  with check (true);

create policy "authenticated_delete_notifications"
  on public.notifications for delete
  to authenticated
  using (true);

grant select, insert, delete on public.task_comments to authenticated;
grant select, insert, update, delete on public.notifications to authenticated;
grant all on public.task_comments, public.notifications to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'task_comments'
  ) then
    alter publication supabase_realtime add table public.task_comments;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;
