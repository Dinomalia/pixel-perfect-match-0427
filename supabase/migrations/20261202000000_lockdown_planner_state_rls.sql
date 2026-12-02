-- Bloqueia acesso anônimo e direto do navegador à tabela planner_state.
-- Toda leitura e escrita passa pelas server functions (planner.functions.ts)
-- que validam PLANNER_TEAM_PASSWORD antes de usar supabaseAdmin (service_role).

alter table public.planner_state enable row level security;

drop policy if exists "planner_state_rw" on public.planner_state;

revoke all on public.planner_state from anon;
revoke all on public.planner_state from authenticated;
grant all on public.planner_state to service_role;
