/* =============================================================================
 * supabase-adapter.js — OPCIONAL. Troca o localStorage por um banco Postgres
 * hospedado (Supabase), mantendo a mesma API do Store.
 *
 * ---------------------------------------------------------------------------
 * COMO ATIVAR
 * ---------------------------------------------------------------------------
 * 1. Crie um projeto em https://supabase.com (plano free serve).
 * 2. Rode o conteúdo de `supabase-schema.sql` no SQL Editor do projeto.
 * 3. Em Project Settings -> API, copie a "Project URL" e a chave "anon public".
 * 4. Preencha SUPABASE_URL e SUPABASE_ANON_KEY abaixo.
 * 5. No index.html, ANTES de js/app.js, adicione:
 *
 *      <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
 *      <script src="js/supabase-adapter.js"></script>
 *
 * 6. Ainda no index.html, troque a linha de boot: o app.js já chama
 *    APP.Store.init(). Basta ativar o adapter antes dele rodar — o próprio
 *    arquivo faz isso ao carregar, se ATIVAR estiver true.
 *
 * ---------------------------------------------------------------------------
 * ATENÇÃO SOBRE SEGURANÇA
 * ---------------------------------------------------------------------------
 * A chave "anon" é pública por natureza: ela vai no HTML e qualquer visitante
 * consegue lê-la. Quem protege os dados é a Row Level Security (RLS) do
 * Postgres, definida no schema. O schema entregue tem DUAS opções:
 *
 *   A) Acesso anônimo liberado — só para uso interno em rede confiável ou
 *      protótipo. Qualquer pessoa com o link lê e escreve.
 *   B) Acesso só para usuários autenticados — recomendado. Exige login.
 *
 * Comece pela B se os dados forem reais.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});

  /* --------------------------------------------------------------------- */
  const ATIVAR = false;                       // mude para true depois de configurar
  const SUPABASE_URL = 'https://SEU-PROJETO.supabase.co';
  const SUPABASE_ANON_KEY = 'SUA-CHAVE-ANON-AQUI';
  const TABELA = 'registros_sla';
  /* --------------------------------------------------------------------- */

  /* Colunas do banco (snake_case) — batem 1:1 com o schema do sistema. */
  const COLUNAS = [
    'id_unico', 'cliente', 'projeto', 'equipamento_tag', 'fase', 'fornecedor',
    'rodada_revisao', 'tipo_documento', 'grd', 'data_recebimento', 'data_envio',
    'sem_data', 'remessa_id',
    'data_inicio_pausa', 'data_fim_pausa', 'justificativa_pausa',
    'status_atual', 'disciplinas', 'pausas', 'criado_em', 'atualizado_em'
  ];

  /** Datas vazias precisam virar NULL: '' não é um DATE válido no Postgres. */
  function paraBanco(registro) {
    const linha = {};
    COLUNAS.forEach((c) => {
      let v = registro[c];
      if (c.indexOf('data_') === 0 && !v) v = null;
      linha[c] = v === undefined ? null : v;
    });
    /* jsonb: precisa ser objeto/array, nunca '' nem null. */
    linha.disciplinas = registro.disciplinas && typeof registro.disciplinas === 'object'
      ? registro.disciplinas
      : {};
    linha.pausas = Array.isArray(registro.pausas) ? registro.pausas : [];
    linha.sem_data = registro.sem_data === true;
    return linha;
  }

  /** NULL do banco vira '' para os inputs do formulário. */
  function doBanco(linha) {
    const registro = {};
    COLUNAS.forEach((c) => {
      registro[c] = linha[c] === null || linha[c] === undefined ? '' : linha[c];
    });
    registro.disciplinas = linha.disciplinas && typeof linha.disciplinas === 'object'
      ? linha.disciplinas
      : {};
    registro.pausas = Array.isArray(linha.pausas) ? linha.pausas : [];
    return registro;
  }

  function criarAdapter(cliente) {
    return {
      nome: 'Supabase',

      async carregar() {
        const { data, error } = await cliente
          .from(TABELA)
          .select('*')
          .order('criado_em', { ascending: true });
        if (error) throw new Error('Supabase (leitura): ' + error.message);
        return (data || []).map(doBanco);
      },

      /**
       * O Store chama `gravar(listaCompleta)` após cada mutação. Em vez de
       * reescrever a base inteira (caro e sujeito a corrida entre usuários),
       * fazemos upsert em lote pela chave primária e apagamos o que sumiu.
       */
      async gravar(lista) {
        const linhas = lista.map(paraBanco);

        if (linhas.length) {
          const { error } = await cliente
            .from(TABELA)
            .upsert(linhas, { onConflict: 'id_unico' });
          if (error) throw new Error('Supabase (gravação): ' + error.message);
        }

        /* Remove do banco os IDs que não estão mais na lista local. */
        const { data: existentes, error: erroLeitura } = await cliente
          .from(TABELA)
          .select('id_unico');
        if (erroLeitura) throw new Error('Supabase (sincronismo): ' + erroLeitura.message);

        const mantidos = new Set(linhas.map((l) => l.id_unico));
        const remover = (existentes || [])
          .map((l) => l.id_unico)
          .filter((id) => !mantidos.has(id));

        if (remover.length) {
          const { error } = await cliente.from(TABELA).delete().in('id_unico', remover);
          if (error) throw new Error('Supabase (exclusão): ' + error.message);
        }
        return true;
      }
    };
  }

  /* =====================================================================
   * Ativação
   * =================================================================== */
  if (!ATIVAR) return;

  if (typeof global.supabase === 'undefined' || !global.supabase.createClient) {
    console.error(
      '[Supabase] A biblioteca não foi carregada. Inclua no index.html, antes ' +
      'deste arquivo:\n<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>'
    );
    return;
  }

  if (SUPABASE_URL.indexOf('SEU-PROJETO') >= 0) {
    console.error('[Supabase] Preencha SUPABASE_URL e SUPABASE_ANON_KEY em js/supabase-adapter.js.');
    return;
  }

  const cliente = global.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  APP.Store.usarAdapter(criarAdapter(cliente));
  APP.SupabaseCliente = cliente;

  /* Atualização em tempo real entre abas/usuários (opcional, mas barato). */
  cliente
    .channel('registros_sla_realtime')
    .on('postgres_changes', { event: '*', schema: 'public', table: TABELA }, async () => {
      await APP.Store.init();
      if (APP.Tabela) APP.Tabela.render();
      if (APP.Dashboard && document.querySelector('#panel-dashboard.is-active')) {
        APP.Dashboard.render();
      }
    })
    .subscribe();

  console.info('[Supabase] Adapter ativo. Persistência remota habilitada.');
})(window);
