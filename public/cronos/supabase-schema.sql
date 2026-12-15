-- =============================================================================
-- SLA Docs — Schema Postgres para uso com Supabase.
-- Rode este arquivo inteiro no SQL Editor do seu projeto Supabase.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Funções auxiliares (precisam existir antes da tabela que as usa)
-- -----------------------------------------------------------------------------

-- Soma os dias de todas as pausas de um periodo (formato novo em jsonb).
-- Cai para os campos antigos quando o array estiver vazio, para que registros
-- gravados antes do suporte a multiplas pausas continuem somando igual.
create or replace function public.soma_pausas(p jsonb, ini_antigo date, fim_antigo date)
returns integer
language sql
immutable
as $$
  select case
    when p is null or jsonb_array_length(coalesce(p, '[]'::jsonb)) = 0 then
      case
        when ini_antigo is null or fim_antigo is null or fim_antigo < ini_antigo then 0
        else (fim_antigo - ini_antigo)
      end
    else coalesce((
      select sum(
        case
          when (e->>'inicio') is null or (e->>'fim') is null then 0
          when (e->>'fim')::date < (e->>'inicio')::date then 0
          -- so conta como tempo de CLIENTE; tipos de bloqueio vao para outro balde
          when coalesce(e->>'tipo', 'CLIENTE') <> 'CLIENTE' then 0
          else ((e->>'fim')::date - (e->>'inicio')::date)
        end
      )::integer
      from jsonb_array_elements(p) as e
    ), 0)
  end;
$$;

-- Soma os dias BLOQUEADOS (pausas com tipo diferente de CLIENTE): tempo parado
-- que nao pertence a Engenharia, nem ao fornecedor daquela cadeia, nem ao
-- cliente. Ex.: o documento do fornecedor A esperando o fornecedor B fechar a
-- parte dele para o pacote seguir junto.
create or replace function public.soma_bloqueio(p jsonb)
returns integer
language sql
immutable
as $$
  select coalesce((
    select sum(
      case
        when (e->>'inicio') is null or (e->>'fim') is null then 0
        when (e->>'fim')::date < (e->>'inicio')::date then 0
        when coalesce(e->>'tipo', 'CLIENTE') = 'CLIENTE' then 0
        else ((e->>'fim')::date - (e->>'inicio')::date)
      end
    )::integer
    from jsonb_array_elements(coalesce(p, '[]'::jsonb)) as e
  ), 0);
$$;

-- Soma os dias de um mapa de disciplinas
: {"MECANICA": 5, "ELETRICA": 2} -> 7
-- IMMUTABLE porque é usada em CHECK constraint (CHECK não aceita subquery,
-- mas aceita chamada de função imutável).
create or replace function public.soma_disciplinas(d jsonb)
returns numeric
language sql
immutable
as $$
  select coalesce(
    (select sum((value)::numeric) from jsonb_each_text(coalesce(d, '{}'::jsonb))),
    0
  );
$$;

-- -----------------------------------------------------------------------------
-- 1. Tabela principal
-- -----------------------------------------------------------------------------
create table if not exists public.registros_sla (
  id_unico            uuid primary key,

  cliente             text not null,
  projeto             text not null,
  equipamento_tag     text not null,
  fase                text not null,
  fornecedor          text not null,
  rodada_revisao      text not null,
  tipo_documento      text,
  -- GRD (Guia de Remessa de Documentos): nomeia a ENTREGA. So existe em ADF e
  -- e igual entre os documentos de um mesmo envelope. Entra na identidade da
  -- remessa: duas guias no mesmo dia sao duas entregas distintas.
  grd                 text,

  -- Obrigatoria, salvo em rodada de ADF cadastrada SEM DATA (ver sem_data).
  data_recebimento    date,
  data_envio          date,

  -- Rodada de ADF sem data: entra no historico do documento, nunca no SLA.
  -- remessa_id mantem juntos os documentos da mesma entrega, papel que nas
  -- remessas datadas e das proprias datas.
  sem_data            boolean not null default false,
  remessa_id          text,

  data_inicio_pausa   date,
  data_fim_pausa      date,

  justificativa_pausa text,
  status_atual        text not null,

  -- Rateio interno do tempo de Engenharia por disciplina.
  -- Formato: {"MECANICA": 5, "ELETRICA": 2, "PROCESSOS": 3}
  disciplinas         jsonb not null default '{}'::jsonb,

  -- Pausas de cliente dentro do periodo. Pode haver varias.
  -- Formato: [{"inicio":"2026-06-09","fim":"2026-06-11","justificativa":"..."}]
  -- Os campos data_inicio_pausa / data_fim_pausa / justificativa_pausa acima
  -- sao um ESPELHO da primeira pausa, mantidos por compatibilidade.
  pausas              jsonb not null default '[]'::jsonb,

  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),

  -- Espelha as regras de negócio da camada JS direto no banco, para que
  -- nenhuma integração futura consiga inserir um registro incoerente.
  constraint fase_valida
    check (fase in ('PATEC', 'ADF')),

  constraint status_valido
    check (status_atual in (
      'Com Engenharia',
      'Com Fornecedor',
      'Aguardando Cliente',
      'Aprovado (Fim do Ciclo)'
    )),

  -- tipo_documento só existe (e é obrigatório) na fase ADF
  constraint tipo_documento_apenas_adf
    check (
      (fase = 'ADF'   and tipo_documento is not null and length(trim(tipo_documento)) > 0)
      or
      (fase = 'PATEC' and (tipo_documento is null or tipo_documento = ''))
    ),

  constraint data_obrigatoria_salvo_adf_sem_data
    check (
      (not sem_data and data_recebimento is not null)
      or
      (sem_data and fase = 'ADF' and data_recebimento is null and data_envio is null
       and coalesce(remessa_id, '') <> '')
    ),

  -- coerência cronológica
  constraint envio_apos_recebimento
    check (data_envio is null or data_envio >= data_recebimento),

  constraint pausa_coerente
    check (data_fim_pausa is null or (data_inicio_pausa is not null and data_fim_pausa >= data_inicio_pausa)),

  constraint pausa_dentro_da_janela
    check (data_inicio_pausa is null or data_inicio_pausa >= data_recebimento),

  constraint fim_pausa_antes_do_envio
    check (data_fim_pausa is null or data_envio is null or data_fim_pausa <= data_envio),

  -- Disciplinas só existem em períodos que creditam tempo à Engenharia
  constraint disciplinas_apenas_engenharia
    check (
      disciplinas = '{}'::jsonb
      or status_atual in ('Com Engenharia', 'Aprovado (Fim do Ciclo)')
    ),

  -- O rateio nunca pode ultrapassar a duração do período (limite superior do
  -- tempo de Engenharia). Distribuir MENOS é permitido: o saldo aparece como
  -- "Não alocado" na interface.
  constraint disciplinas_nao_excedem_periodo
    check (
      disciplinas = '{}'::jsonb
      or data_envio is null
      or public.soma_disciplinas(disciplinas) <= (data_envio - data_recebimento)
    )
);

-- -----------------------------------------------------------------------------
-- 2. Índices — cobrem as consultas do sistema
-- -----------------------------------------------------------------------------

-- Chave de CADEIA: usada para achar "a rodada anterior".
create index if not exists idx_sla_cadeia
  on public.registros_sla (cliente, projeto, equipamento_tag, fase, fornecedor,
                           tipo_documento, data_recebimento);

-- Chave de CICLO: usada para o prazo de 60 dias corridos.
create index if not exists idx_sla_ciclo
  on public.registros_sla (cliente, projeto, equipamento_tag, fase, data_recebimento);

-- Filtros da grade e do dashboard.
create index if not exists idx_sla_status  on public.registros_sla (status_atual);
create index if not exists idx_sla_fase    on public.registros_sla (fase);
create index if not exists idx_sla_cliente on public.registros_sla (cliente);

-- Rodadas em aberto (gargalos) — índice parcial, bem pequeno.
create index if not exists idx_sla_abertas
  on public.registros_sla (data_recebimento)
  where data_envio is null and not sem_data;

-- -----------------------------------------------------------------------------
-- 3. Normalização automática (espelha o .trim().toUpperCase() do frontend)
-- -----------------------------------------------------------------------------
create or replace function public.normalizar_registro_sla()
returns trigger
language plpgsql
as $$
begin
  new.cliente         := upper(btrim(new.cliente));
  new.projeto         := upper(btrim(new.projeto));
  new.equipamento_tag := upper(btrim(new.equipamento_tag));
  new.fornecedor      := upper(btrim(new.fornecedor));
  new.rodada_revisao  := upper(btrim(new.rodada_revisao));

  if new.grd is not null then
    new.grd := upper(btrim(new.grd));
  end if;

  if new.tipo_documento is not null then
    new.tipo_documento := upper(btrim(new.tipo_documento));
  end if;

  -- justificativa_pausa NÃO é normalizada: preserva a formatação do usuário.

  new.atualizado_em := now();
  return new;
end;
$$;

drop trigger if exists trg_normalizar_registro_sla on public.registros_sla;
create trigger trg_normalizar_registro_sla
  before insert or update on public.registros_sla
  for each row execute function public.normalizar_registro_sla();

-- -----------------------------------------------------------------------------
-- 4. Row Level Security
--    Escolha UMA das duas opções abaixo.
-- -----------------------------------------------------------------------------
alter table public.registros_sla enable row level security;

-- ---- OPÇÃO A: acesso anônimo liberado ---------------------------------------
-- Use apenas em protótipo ou rede interna confiável: qualquer pessoa com o
-- link do site lê e escreve tudo. Para ativar, remova os comentários.
--
-- drop policy if exists sla_anon_tudo on public.registros_sla;
-- create policy sla_anon_tudo
--   on public.registros_sla
--   for all
--   to anon
--   using (true)
--   with check (true);

-- ---- OPÇÃO B: somente usuários autenticados (RECOMENDADO) --------------------
-- Exige login via Supabase Auth. Crie os usuários em Authentication -> Users.
drop policy if exists sla_leitura_autenticada on public.registros_sla;
create policy sla_leitura_autenticada
  on public.registros_sla
  for select
  to authenticated
  using (true);

drop policy if exists sla_escrita_autenticada on public.registros_sla;
create policy sla_escrita_autenticada
  on public.registros_sla
  for insert
  to authenticated
  with check (true);

drop policy if exists sla_atualizacao_autenticada on public.registros_sla;
create policy sla_atualizacao_autenticada
  on public.registros_sla
  for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists sla_exclusao_autenticada on public.registros_sla;
create policy sla_exclusao_autenticada
  on public.registros_sla
  for delete
  to authenticated
  using (true);

-- -----------------------------------------------------------------------------
-- 5. Realtime (opcional) — habilita o push de mudanças para os navegadores
-- -----------------------------------------------------------------------------
alter publication supabase_realtime add table public.registros_sla;

-- -----------------------------------------------------------------------------
-- 6. Views de apoio (opcional) — os mesmos cálculos do frontend, em SQL,
--    úteis para relatórios no Metabase/Power BI direto no banco.
-- -----------------------------------------------------------------------------

-- Dias úteis entre duas datas, no modo "duração" (mesmo dia = 0),
-- excluindo apenas sábados e domingos.
create or replace function public.dias_uteis(inicio date, fim date)
returns integer
language sql
immutable
as $$
  select case
    when inicio is null or fim is null then null
    when fim < inicio then -1 * public.dias_uteis(fim, inicio)
    else (
      select count(*)::integer
      from generate_series(inicio + 1, fim, interval '1 day') as d
      where extract(isodow from d) < 6
    )
  end;
$$;

drop view if exists public.vw_sla_disciplinas;
drop view if exists public.vw_sla_ciclos;
drop view if exists public.vw_sla_rodadas;   -- nome antigo, do modelo anterior
drop view if exists public.vw_sla_periodos;

-- Uma linha por PERÍODO, com a duração atribuída ao responsável do período.
-- Contagem em DIAS CORRIDOS (subtração direta de datas no Postgres). Para
-- reproduzir a contagem em dias úteis, troque as subtrações por
-- public.dias_uteis(inicio, fim).
--
-- Nada é contado até a data de hoje: período sem data final tem duração 0 e
-- vem marcado em `periodo_aberto`.
create or replace view public.vw_sla_periodos as
with base as (
  select
    r.*,
    case
      when r.data_envio is null or r.data_recebimento is null then 0
      when r.data_envio < r.data_recebimento then 0
      else (r.data_envio - r.data_recebimento)
    end as duracao,
    public.soma_pausas(r.pausas, r.data_inicio_pausa, r.data_fim_pausa) as pausa_bruta,
    public.soma_bloqueio(r.pausas) as bloqueio,
    (r.data_envio is null and not r.sem_data) as periodo_aberto
  from public.registros_sla r
), calc as (
  select b.*, least(b.pausa_bruta, b.duracao) as pausa from base b
)
select
  c.*,
  greatest(0, c.duracao - c.pausa) as liquido,
  case when c.status_atual in ('Com Engenharia', 'Aprovado (Fim do Ciclo)')
       then greatest(0, c.duracao - c.pausa) else 0 end as sla_engenharia,
  case when c.status_atual = 'Com Fornecedor'
       then greatest(0, c.duracao - c.pausa) else 0 end as sla_fornecedor,
  case when c.status_atual = 'Aguardando Cliente'
       then greatest(0, c.duracao - c.bloqueio) else c.pausa end as sla_cliente,
  public.soma_disciplinas(c.disciplinas) as disciplinas_alocado,
  greatest(
    0,
    (case when c.status_atual in ('Com Engenharia', 'Aprovado (Fim do Ciclo)')
          then greatest(0, c.duracao - c.pausa) else 0 end)
    - public.soma_disciplinas(c.disciplinas)
  ) as disciplinas_nao_alocado
from calc c;

-- Uma linha por disciplina: o rateio interno da Engenharia, pronto para
-- gráficos e tabelas dinâmicas.
drop view if exists public.vw_sla_disciplinas;
create or replace view public.vw_sla_disciplinas as
select
  p.cliente, p.projeto, p.equipamento_tag, p.fase, p.fornecedor,
  p.rodada_revisao, p.data_recebimento, p.data_envio,
  upper(btrim(d.key))    as disciplina,
  (d.value)::numeric     as dias
from public.vw_sla_periodos p
cross join lateral jsonb_each_text(p.disciplinas) as d
union all
-- Saldo não distribuído entra como uma "disciplina" própria, para que a
-- soma continue fechando com o total de Engenharia.
select
  p.cliente, p.projeto, p.equipamento_tag, p.fase, p.fornecedor,
  p.rodada_revisao, p.data_recebimento, p.data_envio,
  'NAO ALOCADO'          as disciplina,
  p.disciplinas_nao_alocado as dias
from public.vw_sla_periodos p
where p.disciplinas_nao_alocado > 0;

-- Um ciclo por equipamento × fase, com o prazo de 60 dias corridos.
--
-- ATENÇÃO — o tempo é da REMESSA, não do documento.
--   Em ADF uma entrega traz um pacote de documentos e cada documento é um
--   registro, mas o período é UM SÓ. Somar registro a registro contaria o
--   mesmo envelope uma vez por documento dentro dele: um pacote de 2
--   documentos parado 45 dias viraria 90.
--   Por isso a agregação usa apenas o PORTADOR de cada remessa — o mesmo
--   critério do frontend (engine.js, `registrosParaSoma`).
--   Em PATEC cada registro é sua própria remessa e nada muda.
create or replace view public.vw_sla_ciclos as
with portadores as (
  select
    p.*,
    row_number() over (
      partition by
        case when p.fase = 'ADF'
          then p.cliente || '|' || p.projeto || '|' || p.equipamento_tag || '|' ||
               p.fornecedor || '|ADF|' || coalesce(p.data_recebimento::text, '') || '|' ||
               coalesce(p.data_envio::text, '') || '|' || p.status_atual || '|' ||
               -- A GRD identifica a entrega: duas guias no mesmo dia sao duas
               -- remessas. Igual ao engine.js (chaveRemessa).
               coalesce(p.grd, '') || '|' ||
               -- Sem data nao ha de onde derivar a entrega: vale o id dela.
               case when p.sem_data then coalesce(p.remessa_id, '') else '' end
          -- Fora da ADF a partição é o próprio registro.
          else p.id_unico::text
        end
      order by coalesce(p.tipo_documento, ''), p.criado_em, p.id_unico
    ) = 1 as porta_o_tempo
  from public.vw_sla_periodos p
)
select
  cliente,
  projeto,
  equipamento_tag,
  fase,
  min(data_recebimento)                     as data_inicio,
  min(data_recebimento) + interval '60 day' as data_previsao,
  -- "Períodos" = remessas: é a unidade que o SLA soma.
  count(*) filter (where porta_o_tempo)     as qtd_periodos,
  count(*)                                  as qtd_registros,
  count(*) filter (where periodo_aberto and porta_o_tempo) as qtd_periodos_abertos,
  sum(sla_engenharia) filter (where porta_o_tempo) as sla_engenharia,
  sum(sla_fornecedor) filter (where porta_o_tempo) as sla_fornecedor,
  sum(sla_cliente)    filter (where porta_o_tempo) as sla_cliente,
  sum(bloqueio)       filter (where porta_o_tempo) as bloqueado,
  sum(duracao)        filter (where porta_o_tempo) as sla_total,
  bool_or(status_atual = 'Aprovado (Fim do Ciclo)') as tem_aprovado,
  greatest(0, (current_date - (min(data_recebimento) + 60))) as dias_atraso
from portadores
group by cliente, projeto, equipamento_tag, fase;


-- =============================================================================
-- 7. Lista de Documentos da ADF (o PLANO do que o fornecedor vai entregar)
--
-- POR QUE UMA TABELA SEPARADA, e não uma linha em registros_sla:
--   registros_sla guarda PERÍODOS — intervalos com um dono. Um documento
--   previsto e ainda não emitido não tem intervalo nenhum: não tem data de
--   início, não tem responsável, não consome tempo de ninguém. Colocá-lo lá
--   exigiria datas falsas e quebraria as duas garantias do modelo — a
--   identidade eng+forn+cliente+bloqueio = duração e o início do ciclo de 60
--   dias, que é o PRIMEIRO recebimento do equipamento na fase.
--
--   A LD é ESCOPO; registros_sla é MEDIÇÃO. O cruzamento é feito na leitura
--   (view vw_adf_documentos abaixo), nunca por escrita cruzada.
-- =============================================================================

create table if not exists public.lista_documentos_adf (
  id               uuid primary key default gen_random_uuid(),

  -- Escopo do pacote: a mesma chave da cadeia, menos o tipo do documento.
  cliente          text not null check (btrim(cliente) <> ''),
  projeto          text not null check (btrim(projeto) <> ''),
  equipamento_tag  text not null check (btrim(equipamento_tag) <> ''),
  fornecedor       text not null check (btrim(fornecedor) <> ''),

  -- A LD só existe em ADF. A coluna fica explícita para quem ler o schema.
  fase             text not null default 'ADF' check (fase = 'ADF'),

  tipo_documento   text not null check (btrim(tipo_documento) <> ''),
  numeracao        text default '',            -- numeração do documento no fornecedor
  revisao_prevista text default '',            -- informativa; a que vale é a registrada

  -- Status DECLARADO no plano. Não confundir com a situação real, que sai dos
  -- registros (view vw_adf_documentos). CANCELADO tira o documento das contas
  -- do escopo sem apagá-lo.
  -- Ciclo de vida do documento na ADF:
  --   PARA APROVACAO  vai e volta nas rodadas normais
  --   APROVADO        a Engenharia aprovou; voltou ao fornecedor para
  --                   certificar, entao o tempo corre para ele
  --   CERTIFICADO     certificado aceito e documento emitido: fim
  --   CANCELADO       retirado do escopo combinado
  -- Nao confundir com registros_sla.status_atual, que e o RESPONSAVEL de um
  -- periodo e existe para medir tempo. Ciclo de vida e do DOCUMENTO.
  status           text not null default 'PARA APROVACAO'
                   check (status in ('PARA APROVACAO', 'RECUSADO', 'APROVADO',
                                     'APROVADO COM COMENTARIOS',
                                     'CERTIFICADO', 'CANCELADO')),
  observacao       text default '',

  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),

  -- Um documento aparece uma vez por pacote. É o que impede a LD de contar
  -- duas vezes o mesmo item e inflar o denominador do "% aprovado".
  constraint uq_ld_documento
    unique (cliente, projeto, equipamento_tag, fornecedor, tipo_documento)
);

create index if not exists idx_ld_escopo
  on public.lista_documentos_adf (cliente, projeto, equipamento_tag, fornecedor);

-- Normalização: espelha o .trim().toUpperCase() do frontend.
-- `observacao` fica de fora, como justificativa_pausa: é texto livre.
create or replace function public.normalizar_lista_documentos()
returns trigger
language plpgsql
as $$
begin
  new.cliente          := upper(btrim(new.cliente));
  new.projeto          := upper(btrim(new.projeto));
  new.equipamento_tag  := upper(btrim(new.equipamento_tag));
  new.fornecedor       := upper(btrim(new.fornecedor));
  new.tipo_documento   := upper(btrim(new.tipo_documento));
  new.numeracao        := upper(btrim(coalesce(new.numeracao, '')));
  new.revisao_prevista := upper(btrim(coalesce(new.revisao_prevista, '')));
  new.atualizado_em    := now();
  return new;
end;
$$;

drop trigger if exists trg_normalizar_lista_documentos on public.lista_documentos_adf;
create trigger trg_normalizar_lista_documentos
  before insert or update on public.lista_documentos_adf
  for each row execute function public.normalizar_lista_documentos();

-- RLS: mesma política da tabela principal (Opção B — só autenticados).
alter table public.lista_documentos_adf enable row level security;

drop policy if exists ld_leitura_autenticada on public.lista_documentos_adf;
create policy ld_leitura_autenticada
  on public.lista_documentos_adf for select to authenticated using (true);

drop policy if exists ld_escrita_autenticada on public.lista_documentos_adf;
create policy ld_escrita_autenticada
  on public.lista_documentos_adf for insert to authenticated with check (true);

drop policy if exists ld_atualizacao_autenticada on public.lista_documentos_adf;
create policy ld_atualizacao_autenticada
  on public.lista_documentos_adf for update to authenticated using (true) with check (true);

drop policy if exists ld_exclusao_autenticada on public.lista_documentos_adf;
create policy ld_exclusao_autenticada
  on public.lista_documentos_adf for delete to authenticated using (true);

-- -----------------------------------------------------------------------------
-- View: LD × realidade — a mesma consolidação que o painel de ADF faz.
--
-- FULL JOIN de propósito: o lado esquerdo traz o que foi PLANEJADO (inclusive o
-- que nunca chegou) e o direito o que foi REGISTRADO (inclusive o que ninguém
-- previu). Um INNER JOIN esconderia exatamente as duas anomalias que
-- interessam.
-- -----------------------------------------------------------------------------
drop view if exists public.vw_adf_documentos;
create or replace view public.vw_adf_documentos as
with cadeias as (
  select distinct on (r.cliente, r.projeto, r.equipamento_tag, r.fornecedor, r.tipo_documento)
    r.cliente, r.projeto, r.equipamento_tag, r.fornecedor, r.tipo_documento,
    r.rodada_revisao as revisao_atual,
    r.status_atual,
    r.data_recebimento,
    r.data_envio
  from public.registros_sla r
  where r.fase = 'ADF'
  -- "Mais recente" usa o mesmo desempate do frontend: por início, depois por
  -- fim (período em aberto é o mais novo do dia), depois por criação.
  order by r.cliente, r.projeto, r.equipamento_tag, r.fornecedor, r.tipo_documento,
           -- Rodada sem data e cadastro retroativo: so e a "mais recente" quando
           -- o documento nao tem nenhuma datada. (O frontend ainda a encaixa
           -- pela revisao; ver ordenarCadeia em engine.js.)
           r.data_recebimento desc nulls last,
           coalesce(r.data_envio, date '9999-12-31') desc,
           case when r.sem_data then r.rodada_revisao end desc,
           r.criado_em desc
),
totais as (
  select cliente, projeto, equipamento_tag, fornecedor, tipo_documento,
         count(*)::integer as qtd_periodos
  from public.registros_sla
  where fase = 'ADF'
  group by 1,2,3,4,5
)
select
  coalesce(ld.cliente,         c.cliente)         as cliente,
  coalesce(ld.projeto,         c.projeto)         as projeto,
  coalesce(ld.equipamento_tag, c.equipamento_tag) as equipamento_tag,
  coalesce(ld.fornecedor,      c.fornecedor)      as fornecedor,
  coalesce(ld.tipo_documento,  c.tipo_documento)  as tipo_documento,
  ld.numeracao,
  ld.revisao_prevista,
  ld.status                    as status_ld,
  (ld.id is not null)          as planejado,      -- consta da LD
  (ld.id is null)              as fora_da_ld,     -- registrado sem estar na LD
  (c.tipo_documento is not null) as enviado,
  c.revisao_atual,
  c.status_atual,
  coalesce(t.qtd_periodos, 0)  as qtd_periodos,
  (c.status_atual = 'Aprovado (Fim do Ciclo)') as aprovado,
  case
    when ld.status = 'CANCELADO' then 'cancelado'
    when ld.status = 'CERTIFICADO' then 'certificado'
    when ld.status = 'APROVADO' then 'certificando'
    when c.tipo_documento is null then 'nao-enviado'
    -- Registros de ADF gravados quando a aprovacao morava no responsavel do
    -- periodo continuam sendo lidos como encerrados.
    when c.status_atual = 'Aprovado (Fim do Ciclo)' then 'certificado'
    else 'em-tramitacao'
  end as situacao,
  -- Cancelado sai das contas do escopo, como no frontend.
  coalesce(ld.status, 'PARA APROVACAO') <> 'CANCELADO' as conta_no_escopo
from public.lista_documentos_adf ld
full outer join cadeias c
  on  c.cliente         = ld.cliente
  and c.projeto         = ld.projeto
  and c.equipamento_tag = ld.equipamento_tag
  and c.fornecedor      = ld.fornecedor
  and c.tipo_documento  = ld.tipo_documento
left join totais t
  on  t.cliente         = coalesce(ld.cliente, c.cliente)
  and t.projeto         = coalesce(ld.projeto, c.projeto)
  and t.equipamento_tag = coalesce(ld.equipamento_tag, c.equipamento_tag)
  and t.fornecedor      = coalesce(ld.fornecedor, c.fornecedor)
  and t.tipo_documento  = coalesce(ld.tipo_documento, c.tipo_documento);
