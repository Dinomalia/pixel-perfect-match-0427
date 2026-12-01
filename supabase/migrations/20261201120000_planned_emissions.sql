-- Tabela para Previsão de Emissões SANDECH da Semana

create table if not exists public.planned_emissions (
  id uuid primary key default gen_random_uuid(),
  project_name text not null,
  coordinator text not null default '',
  sandech_code text not null,
  grd_code text,
  title text not null,
  discipline text not null default '',
  ged_status text not null default '',
  emission_status text not null default '',
  forecast_date date not null,
  emission_date date,
  delta_days numeric,
  week_number integer not null,
  ged_link text,
  imported_at timestamptz not null default now()
);

create unique index if not exists idx_planned_emissions_sandech_week
  on public.planned_emissions (sandech_code, week_number);

create index if not exists idx_planned_emissions_week
  on public.planned_emissions (week_number desc, forecast_date asc);

alter table public.planned_emissions enable row level security;

drop policy if exists "authenticated_select_planned_emissions" on public.planned_emissions;
drop policy if exists "authenticated_insert_planned_emissions" on public.planned_emissions;
drop policy if exists "authenticated_update_planned_emissions" on public.planned_emissions;
drop policy if exists "authenticated_delete_planned_emissions" on public.planned_emissions;

create policy "authenticated_select_planned_emissions"
  on public.planned_emissions for select
  to authenticated
  using (true);

create policy "authenticated_insert_planned_emissions"
  on public.planned_emissions for insert
  to authenticated
  with check (true);

create policy "authenticated_update_planned_emissions"
  on public.planned_emissions for update
  to authenticated
  using (true)
  with check (true);

create policy "authenticated_delete_planned_emissions"
  on public.planned_emissions for delete
  to authenticated
  using (true);

grant select, insert, update, delete on public.planned_emissions to authenticated;
grant all on public.planned_emissions to service_role;
