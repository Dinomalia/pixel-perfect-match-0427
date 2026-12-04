-- Tabela dedicada para o estado sincronizado do módulo CRONOS
-- (registros, lista_documentos e configuracoes).
-- Toda leitura e escrita passa pelas server functions (cronos.functions.ts)
-- que validam PLANNER_TEAM_PASSWORD antes de usar supabaseAdmin (service_role).

create table if not exists public.cronos_state (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.cronos_state enable row level security;

revoke all on public.cronos_state from anon;
revoke all on public.cronos_state from authenticated;
grant all on public.cronos_state to service_role;
