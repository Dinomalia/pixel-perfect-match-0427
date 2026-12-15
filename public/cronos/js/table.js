/* =============================================================================
 * table.js — Aba 2: Dados Brutos.
 *   Grade com filtros (cliente, projeto, equipamento, fornecedor, status,
 *   busca livre), separação PATEC/ADF, ordenação por coluna, modal de
 *   detalhe e exportação CSV.
 *
 * AGRUPAMENTO POR REMESSA (ADF) — por que existe:
 *   Em ADF uma entrega do fornecedor traz um pacote de documentos, e cada
 *   documento vira um registro (cada um tem cadeia e revisão próprias). Uma
 *   remessa de 20 documentos produz 20 linhas idênticas em tudo menos no tipo
 *   e na revisão — a grade plana vira ruído.
 *   Então a visão de ADF agrupa por REMESSA: mesma identificação, mesmas datas
 *   e mesmo responsável. A linha de grupo mostra o que é comum (o período) e
 *   os documentos que vieram nele; expandir mostra cada registro como sempre.
 *
 *   A remessa é DERIVADA, não gravada. Nenhum campo novo entra no registro —
 *   assim registros antigos e registros lançados um a um se agrupam do mesmo
 *   jeito, sem migração.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const UI = APP.UI;
  const D = APP.DateUtils;
  const { $, $$, el, esc } = UI;
  const { STATUS_LIST } = APP.CONFIG;

  /* Separador entre justificativas de pausas diferentes na exportacao CSV. */
  const SEPARADOR_JUST = String.fromCharCode(10) + String.fromCharCode(10);

  const filtros = {
    fase: 'TODOS',
    busca: '',
    cliente: '',
    projeto: '',
    equipamento_tag: '',
    fornecedor: '',
    grd: '',
    status_atual: ''
  };

  /* Ordem padrao CRONOLOGICA. Cada revisao gera um par de periodos (o
     fornecedor devolve, a engenharia comenta), entao ler de cima para baixo
     precisa seguir a linha do tempo. Ver tambem compararCronologico(). */
  let ordem = { campo: 'data_recebimento', dir: 'asc' };

  let visaoAtual = null;   // resultado de Engine.processar
  let linhasVisiveis = []; // registros após filtro+ordenação

  /* Agrupamento por remessa: só faz sentido em ADF (em PATEC cada período já é
     um documento único). Ligado por padrão — é o motivo de ele existir. */
  let agruparRemessa = true;
  const remessasAbertas = new Set();   // chaves expandidas nesta sessão

  const COLUNAS = 20;  // usado no colspan da linha de grupo

  function ehVisaoAgrupada() {
    return filtros.fase === 'ADF' && agruparRemessa;
  }

  /* A chave da remessa vive no MOTOR: é ela que decide quem carrega o tempo
     do pacote. Se a grade agrupasse por um critério próprio, a linha do grupo
     poderia mostrar um recorte diferente do que o dashboard soma. */
  const chaveRemessa = APP.Engine.chaveRemessa;

  /** Agrupa preservando a ordem em que os grupos aparecem na lista ordenada. */
  function agrupar(lista) {
    const mapa = new Map();
    lista.forEach((r) => {
      const k = chaveRemessa(r);
      if (!mapa.has(k)) mapa.set(k, { chave: k, primeiro: r, registros: [] });
      mapa.get(k).registros.push(r);
    });
    return Array.from(mapa.values());
  }

  /* =====================================================================
   * Filtro e ordenação
   * =================================================================== */

  function aplicarFiltros(registros) {
    const termo = filtros.busca.trim().toUpperCase();
    return registros.filter((r) => {
      if (filtros.fase !== 'TODOS' && r.fase !== filtros.fase) return false;
      if (filtros.cliente && r.cliente !== filtros.cliente) return false;
      if (filtros.projeto && r.projeto !== filtros.projeto) return false;
      if (filtros.equipamento_tag && r.equipamento_tag !== filtros.equipamento_tag) return false;
      if (filtros.fornecedor && r.fornecedor !== filtros.fornecedor) return false;
      if (filtros.grd && (r.grd || '') !== filtros.grd) return false;
      if (filtros.status_atual && r.status_atual !== filtros.status_atual) return false;
      if (termo) {
        const alvo = [
          r.cliente, r.projeto, r.equipamento_tag, r.fornecedor,
          r.tipo_documento, r.rodada_revisao, r.status_atual, r.grd,
          APP.Engine.lerPausas(r).map((p) => p.justificativa).join(' ')
        ].join(' ').toUpperCase();
        if (alvo.indexOf(termo) < 0) return false;
      }
      return true;
    });
  }

  /**
   * Desempate cronologico, na MESMA direcao da coluna ordenada.
   *
   * As rodadas andam em pares: o fornecedor devolve a REV n, a engenharia
   * comenta a REV n, o fornecedor devolve a REV n+1, e assim por diante.
   * Quando o criterio principal empata (duas linhas da mesma revisao), o par
   * precisa sair na ordem do tempo -- senao ele aparece invertido.
   *
   * O ponto sutil: a direcao do desempate acompanha a da coluna principal,
   * senao a tabela fica coerente em um sentido de leitura e quebrada no outro.
   *
   *   Revisao CRESCENTE  -> REV 1 no topo, par ascendente dentro do grupo.
   *                         A linha do tempo se le de cima para baixo.
   *   Revisao DECRESCENTE-> REV 4 no topo, par DESCENDENTE dentro do grupo.
   *                         A linha do tempo se le de baixo para cima, sem
   *                         nenhum par invertido no meio do caminho.
   *
   * Esta funcao devolve sempre a comparacao ascendente; quem aplica o sinal
   * e ordenar(), multiplicando por `mult`.
   */
  function compararCronologico(a, b) {
    /* Duas rodadas sem data: a revisão é a única ordem que existe. */
    if (!a.data_recebimento && !b.data_recebimento) {
      const rev = APP.Engine.compararRevisao(a, b);
      if (rev) return rev;
    }
    const ini = (a.data_recebimento || '').localeCompare(b.data_recebimento || '');
    if (ini) return ini;
    /* Periodo em aberto (sem fim) e o mais recente daquele dia, entao fica
       na ponta "mais nova" -- embaixo em ordem crescente, em cima na decrescente. */
    const fa = a.data_envio || '9999-12-31';
    const fb = b.data_envio || '9999-12-31';
    const fim = fa.localeCompare(fb);
    if (fim) return fim;
    return String(a.criado_em || '').localeCompare(String(b.criado_em || ''));
  }

  function ordenar(lista) {
    const { campo, dir } = ordem;
    const mult = dir === 'asc' ? 1 : -1;
    return lista.slice().sort((a, b) => {
      let va, vb, cmp;
      if (campo === '_prazo') {
        va = a._ciclo ? (a._ciclo.diasRestantes === null ? 9999 : a._ciclo.diasRestantes) : 9999;
        vb = b._ciclo ? (b._ciclo.diasRestantes === null ? 9999 : b._ciclo.diasRestantes) : 9999;
      } else {
        va = a[campo];
        vb = b[campo];
      }
      if (typeof va === 'number' || typeof vb === 'number') {
        cmp = ((va || 0) - (vb || 0)) * mult;
      } else {
        va = (va || '').toString();
        vb = (vb || '').toString();
        /* Datas ISO ordenam corretamente como string; vazio vai para o fim. */
        if (!va && vb) return 1;
        if (va && !vb) return -1;
        cmp = va.localeCompare(vb, 'pt-BR', { numeric: true }) * mult;
      }

      return cmp !== 0 ? cmp : compararCronologico(a, b) * mult;
    });
  }

  /* =====================================================================
   * Renderização
   * =================================================================== */

  function celData(valor) {
    return valor
      ? '<td>' + D.toBR(valor) + '</td>'
      : '<td class="cel-vazio">—</td>';
  }

  /* Colunas de pausa: mostram a PRIMEIRA pausa (que e o que os campos antigos
     guardam) e sinalizam com "+N" quando o periodo tem mais de uma. O detalhe
     da linha lista todas. */
  function celPausaIni(r) {
    const ps = APP.Engine.lerPausas(r);
    if (!ps.length) return '<td class="cel-vazio">—</td>';
    return '<td>' + (ps[0].inicio ? D.toBR(ps[0].inicio) : '—') + '</td>';
  }

  function celPausaFim(r) {
    const ps = APP.Engine.lerPausas(r);
    if (!ps.length) return '<td class="cel-vazio">—</td>';
    const extra = ps.length > 1
      ? ' <span class="chip chip--cli chip--mini" title="' +
        esc(ps.map((p, i) => 'Pausa ' + (i + 1) + ': ' +
          (p.inicio ? D.toBR(p.inicio) : '?') + ' a ' +
          (p.fim ? D.toBR(p.fim) : 'em aberto')).join('\n')) +
        '">+' + (ps.length - 1) + '</span>'
      : '';
    return '<td>' + (ps[0].fim ? D.toBR(ps[0].fim) : '—') + extra + '</td>';
  }

  /**
   * Célula de SLA. Período sem data final não é contabilizado (nada é contado
   * até hoje), então mostramos "—" em vez de um zero que pareceria um erro.
   */
  function celSla(r, valor, classe) {
    if (r._semData) {
      return '<td class="num cel-vazio" title="Rodada cadastrada sem data — não entra no SLA">—</td>';
    }
    if (r._periodoAberto) {
      return '<td class="num cel-vazio" title="Período em aberto — informe a data final para que ele entre no SLA">—</td>';
    }
    /* O tempo é da REMESSA, não do documento: um pacote de 3 documentos que
       ficou 45 dias com a Engenharia gastou 45 dias, não 135.
       Os documentos do envelope são IGUAIS entre si — nenhum é o principal —,
       então todos aparecem com a mesma formatação e o mesmo número. Que o
       total conta uma vez está dito no cabeçalho da remessa ("SLA da
       remessa") e na coluna "Conta no SLA" do CSV; o aviso fica no title. */
    const dica = r._qtdNaRemessa > 1
      ? ' title="Tempo da remessa: os ' + r._qtdNaRemessa +
        ' documentos deste envelope compartilham este período, que entra uma vez nos totais"'
      : '';
    return '<td class="num' + (classe ? ' ' + classe : '') + '"' + dica + '>' + valor + '</td>';
  }

  /**
   * Linha-resumo de uma remessa. Ela carrega tudo o que é COMUM aos documentos
   * (identificação, período, responsável, prazo) e a relação de documentos com
   * as revisões — que é a informação nova de ADF. Os registros em si ficam nas
   * linhas filhas, que só aparecem quando o grupo é expandido.
   */
  function linhaGrupo(g) {
    const r = g.primeiro;
    const aberto = remessasAbertas.has(g.chave);
    const n = g.registros.length;
    /* O prazo é do ciclo, mas numa rodada antiga sem data ele só polui. */
    const atrasado = r._ciclo && r._ciclo.emAtraso && !r._ciclo.concluido && !r._semData;

    const docs = g.registros
      .slice()
      .sort((a, b) => (a.tipo_documento || '').localeCompare(b.tipo_documento || '', 'pt-BR'))
      .map((x) => '<span class="doc-tag' + (x._periodoAberto ? ' doc-tag--aberto' : '') + '">' +
        esc(x.tipo_documento || '(sem tipo)') +
        '<b>' + esc(x.rodada_revisao || '—') + '</b></span>')
      .join('');

    const periodo = r._semData ? 'Sem data'
      : (r.data_recebimento ? D.toBR(r.data_recebimento) : '—') +
        ' → ' + (r.data_envio
          ? D.toBR(r.data_envio)
          : '<span class="cel-vazio">em aberto</span>');

    return '<tr class="remessa' + (aberto ? ' is-aberta' : '') +
        (atrasado ? ' is-atrasado' : '') + '" data-grupo="' + esc(g.chave) + '">' +
      '<td colspan="' + COLUNAS + '">' +
        '<div class="remessa__linha">' +
          '<span class="remessa__caret" aria-hidden="true">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"></path></svg>' +
          '</span>' +
          /* A GRD é o NOME da remessa — vem primeiro, para dar para correr o
             olho pela coluna e achar a guia. Sem ela, um lembrete discreto:
             a entrega existe, só não foi identificada. */
          (r.grd
            ? '<span class="remessa__grd">' + esc(r.grd) + '</span>'
            : '<span class="remessa__grd remessa__grd--vazia" ' +
              'title="Esta remessa ainda não tem GRD. Edite-a para informar o número da guia.">sem GRD</span>') +
          '<div class="remessa__ident">' +
            '<strong>' + esc(r.equipamento_tag) + '</strong>' +
            '<span class="muted">' + esc(r.cliente) + ' · ' + esc(r.projeto) +
              ' · ' + esc(r.fornecedor) + '</span>' +
          '</div>' +
          '<div class="remessa__periodo">' +
            '<span>' + periodo + '</span>' +
            /* "da remessa", não "por documento": o pacote inteiro consumiu
               este intervalo uma vez só. */
            '<span class="muted">' + (r._periodoAberto || r._semData
              ? 'não entra no SLA'
              : D.fmtDias(r._duracaoPeriodo) + ' — SLA da remessa') + '</span>' +
          '</div>' +
          '<div class="remessa__chips">' +
            UI.chipStatus(r.status_atual) +
            '<span class="chip chip--muted">' + n +
              (n === 1 ? ' documento' : ' documentos') + '</span>' +
            (r._semData ? '' : UI.chipPrazo(r._ciclo)) +
          '</div>' +
          '<div class="row-actions remessa__acoes">' +
            botaoAddDoc(r.id_unico) +
            botaoNovaRemessa(r.id_unico) +
          '</div>' +
        '</div>' +
        '<div class="remessa__docs">' + docs + '</div>' +
      '</td>' +
    '</tr>';
  }

  /* Em ADF os dois "+" significam coisas diferentes, e confundi-los custa
     caro: um acrescenta um documento ao MESMO envelope (mesmas datas, mesmo
     responsável); o outro abre a PRÓXIMA entrega, com datas novas. */
  function botaoAddDoc(id) {
    return '<button type="button" class="act-add-doc" data-acao="add-doc" data-id="' + esc(id) + '"' +
      ' title="Adicionar outro documento a esta remessa (mesmas datas e responsável)">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v6h6"></path><path d="M12 18v-6M9 15h6"></path></svg>' +
      '</button>';
  }

  function botaoNovaRemessa(id) {
    return '<button type="button" class="act-nova" data-acao="nova" data-id="' + esc(id) + '"' +
      ' title="Registrar a próxima remessa deste pacote (nova entrega, novas datas)">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"></path><path d="M21 3l-7 7"></path><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"></path></svg>' +
      '</button>';
  }

  function linhaRegistro(r, filhaDe) {
    const atrasado = r._ciclo && r._ciclo.emAtraso && !r._ciclo.concluido && !r._semData;
    const classes = [];
    if (atrasado) classes.push('is-atrasado');
    if (r._periodoAberto) classes.push('is-aberto');
    if (filhaDe) classes.push('is-filha');

    return '<tr class="' + classes.join(' ') + '" data-id="' + esc(r.id_unico) + '"' +
      (filhaDe ? ' data-pai="' + esc(filhaDe) + '"' : '') + '>' +
        '<td class="col-acoes">' +
          '<div class="row-actions">' +
            '<button type="button" class="act-editar" title="Editar" data-acao="editar">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>' +
            '</button>' +
            /* Em ADF a linha pertence a um envelope, então ela oferece as
               duas ações; em PATEC só existe "próxima rodada". */
            (r.fase === 'ADF' ? botaoAddDoc(r.id_unico) : '') +
            (r.fase === 'ADF'
              ? botaoNovaRemessa(r.id_unico)
              : '<button type="button" class="act-nova" title="Registrar próxima rodada" data-acao="nova">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"></path></svg>' +
                '</button>') +
            '<button type="button" class="act-excluir" title="Excluir" data-acao="excluir">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path></svg>' +
            '</button>' +
          '</div>' +
        '</td>' +
        '<td>' + UI.chipFase(r.fase) + '</td>' +
        '<td>' + esc(r.cliente) + '</td>' +
        '<td>' + esc(r.projeto) + '</td>' +
        '<td class="cel-strong">' + esc(r.equipamento_tag) + '</td>' +
        '<td>' + esc(r.fornecedor) + '</td>' +
        (r.grd ? '<td class="cel-grd">' + esc(r.grd) + '</td>' : '<td class="cel-vazio">—</td>') +
        (r.tipo_documento ? '<td>' + esc(r.tipo_documento) + '</td>' : '<td class="cel-vazio">—</td>') +
        '<td>' + esc(r.rodada_revisao) + '</td>' +
        (r._semData ? '<td class="cel-vazio">sem data</td>' : celData(r.data_recebimento)) +
        celData(r.data_envio) +
        celPausaIni(r) +
        celPausaFim(r) +
        celSla(r, r._slaEngenharia, r._slaEngenharia > 0 ? 'cel-aberto' : '') +
        celSla(r, r._slaFornecedor, r._slaFornecedor > 0 ? 'cel-aberto-forn' : '') +
        celSla(r, r._tempoPausa) +
        celSla(r, r._bloqueio || 0, (r._bloqueio > 0 ? 'cel-bloq' : '')) +
        celSla(r, r._slaTotal, 'cel-strong') +
        '<td>' + UI.chipStatus(r.status_atual) + '</td>' +
        (r._semData ? '<td class="cel-vazio">—</td>'
          : '<td>' + UI.chipPrazo(r._ciclo) + '</td>') +
      '</tr>';
  }

  function render() {
    visaoAtual = APP.Engine.processar(APP.Store.cache());
    linhasVisiveis = ordenar(aplicarFiltros(visaoAtual.registros));

    const tbody = $('#tabela-body');
    const vazio = $('#tabela-vazia');
    const agrupada = ehVisaoAgrupada();

    $('#wrap-remessa').classList.toggle('is-hidden', filtros.fase !== 'ADF');

    const grupos = agrupada ? agrupar(linhasVisiveis) : null;
    const totalTexto =
      linhasVisiveis.length + (linhasVisiveis.length === 1 ? ' registro' : ' registros') +
      (linhasVisiveis.length !== visaoAtual.registros.length
        ? ' (de ' + visaoAtual.registros.length + ')' : '');
    $('#tabela-contagem').textContent = agrupada
      ? totalTexto + ' em ' + grupos.length + (grupos.length === 1 ? ' remessa' : ' remessas')
      : totalTexto;

    if (!linhasVisiveis.length) {
      tbody.innerHTML = '';
      vazio.classList.remove('is-hidden');
      return;
    }
    vazio.classList.add('is-hidden');

    if (!agrupada) {
      tbody.innerHTML = linhasVisiveis.map((r) => linhaRegistro(r, null)).join('');
      return;
    }

    /* TODA remessa ganha cabeçalho, inclusive a de um documento só.
       Antes elas saíam como linha comum — o que economizava um clique, mas
       desde que a remessa passou a ter nome (a GRD) isso escondia a
       identidade de algumas entregas e quebrava a leitura em coluna. */
    tbody.innerHTML = grupos.map((g) => {
      const filhas = remessasAbertas.has(g.chave)
        ? g.registros.map((r) => linhaRegistro(r, g.chave)).join('')
        : '';
      return linhaGrupo(g) + filhas;
    }).join('');
  }

  /* =====================================================================
   * Modal de detalhe
   * =================================================================== */

  function item(rotulo, valor) {
    return '<div class="detalhe-item"><span>' + esc(rotulo) + '</span><strong>' +
      (valor === '' || valor === null || valor === undefined ? '—' : valor) + '</strong></div>';
  }

  function abrirDetalhe(id) {
    const r = (visaoAtual ? visaoAtual.registros : []).find((x) => x.id_unico === id);
    if (!r) return;

    const cadeia = visaoAtual.cadeias.find((c) => c.chave === r._chaveCadeia);
    const totalRodadas = cadeia ? cadeia.qtdRodadas : r._ordem;

    $('#detalhe-titulo').textContent = r.equipamento_tag + ' · ' + r.rodada_revisao;

    const c = r._ciclo;
    let html =
      '<div class="detalhe-grid">' +
        item('Fase', UI.chipFase(r.fase)) +
        item('Cliente', esc(r.cliente)) +
        item('Projeto', esc(r.projeto)) +
        item('Equipamento / TAG', esc(r.equipamento_tag)) +
        item('Fornecedor', esc(r.fornecedor)) +
        item('Rodada / Revisão', esc(r.rodada_revisao)) +
        (r.fase === 'ADF' ? item('GRD', r.grd
          ? esc(r.grd)
          : '<small class="muted">não informada</small>') : '') +
        (r.fase === 'ADF' ? item('Tipo de Documento', esc(r.tipo_documento)) : '') +
        item('Status Atual', UI.chipStatus(r.status_atual)) +
      '</div>' +

      '<div class="detalhe-sec"><h4>Período de referência</h4><div class="detalhe-grid">' +
        item('Início do período', r._semData ? 'Sem data' : D.toBR(r.data_recebimento)) +
        item('Fim do período', r._semData ? 'Sem data' : r.data_envio
          ? D.toBR(r.data_envio)
          : '<span style="color:var(--warn)">Em aberto</span>') +
        item('Duração', r._periodoAberto || r._semData
          ? '<small class="muted">não contabilizada</small>'
          : r._duracaoPeriodo + ' ' + D.unidade()) +
        item('Responsável no período', UI.chipStatus(r.status_atual)) +
      '</div></div>' +

      '<div class="detalhe-sec"><h4>Atribuição do período (' + D.unidade() + ')</h4><div class="detalhe-grid">' +
        item('Engenharia', r._slaEngenharia) +
        item('Fornecedor', r._slaFornecedor) +
        item('Cliente / Pausa', r._tempoPausa) +
        item('Bloqueado', r._bloqueio || 0) +
        item('Total do período', '<span style="color:var(--brand)">' + r._slaTotal + '</span>') +
        item('Ordem na cadeia', r._ordem + 'ª de ' + totalRodadas +
          (r._ultimaDaCadeia ? ' <small class="muted">(mais recente)</small>' : '')) +
      '</div>' +
      '<p class="muted small" style="margin-top:10px">A soma das quatro parcelas ' +
      'fecha exatamente com a duração do período — o status define quem recebe o tempo, ' +
      'e o tipo de cada pausa desvia os dias parados.</p></div>';

    /* Rateio interno da Engenharia. */
    if (r._aceitaDisciplinas && r._slaEngenharia > 0) {
      const nomes = Object.keys(r.disciplinas || {})
        .sort((a, b) => r.disciplinas[b] - r.disciplinas[a]);
      html += '<div class="detalhe-sec"><h4>Disciplinas da Engenharia</h4>';
      if (nomes.length) {
        html += '<div class="detalhe-grid">' +
          nomes.map((n) => item(n, UI.num(r.disciplinas[n]) + ' ' + D.unidade())).join('') +
          (r._disciplinasNaoAlocado > 0
            ? item('Não alocado', '<span style="color:var(--warn)">' +
                UI.num(r._disciplinasNaoAlocado) + ' ' + D.unidade() + '</span>')
            : '') +
        '</div>';
      } else {
        html += '<p class="muted small">Os ' + UI.num(r._slaEngenharia, 0) + ' ' + D.unidade() +
          ' deste período ainda não foram distribuídos entre as disciplinas.</p>';
      }
      html += '</div>';
    }

    if (c) {
      html += '<div class="detalhe-sec"><h4>Ciclo de 60 dias — ' + esc(c.equipamento_tag) + ' (' + esc(c.fase) + ')</h4>' +
        '<div class="detalhe-grid">' +
          item('Início do ciclo', c.dataInicio ? D.toBR(c.dataInicio) : '') +
          item('Previsão de término', c.dataPrevisao ? D.toBR(c.dataPrevisao) : '') +
          item('Situação', UI.chipPrazo(c)) +
          item('Rodadas no ciclo', c.qtdRodadas) +
          item('Eng. / Forn. / Cliente', c.slaEngenharia + ' / ' + c.slaFornecedor + ' / ' + c.slaCliente + ' dias') +
        '</div></div>';
    }

    const pausas = APP.Engine.lerPausas(r);
    if (pausas.length) {
      html += '<div class="detalhe-sec"><h4>Pausas de Cliente (' + pausas.length + ')</h4>';
      pausas.forEach((p, i) => {
        const dias = (p.inicio && p.fim) ? D.dias(p.inicio, p.fim) : null;
        const ehBloq = APP.Engine.pausaEhBloqueio(p.tipo);
        const rotTipo = (APP.CONFIG.TIPOS_PAUSA_LISTA.filter(function (x) {
          return x.valor === APP.Engine.tipoPausaValido(p.tipo); })[0] || {}).rotulo || '';
        html += '<div class="detalhe-pausa' + (ehBloq ? ' is-bloqueio' : '') + '">' +
          '<div class="detalhe-pausa__cab">' +
            '<strong>Pausa ' + (i + 1) + '</strong>' +
            '<span class="chip ' + (ehBloq ? 'chip--bloq' : 'chip--cli') + '">' +
              esc(rotTipo) + '</span>' +
            '<span>' + (p.inicio ? D.toBR(p.inicio) : '—') + ' a ' +
              (p.fim ? D.toBR(p.fim) : '<span style="color:var(--warn)">em aberto</span>') + '</span>' +
            '<span class="detalhe-pausa__dias">' +
              (dias === null || dias < 0 ? 'não contabilizada' : D.fmtDias(dias)) + '</span>' +
          '</div>' +
          (p.justificativa
            ? '<div class="detalhe-just">' + esc(p.justificativa) + '</div>'
            : '') +
        '</div>';
      });
      html += '</div>';
    }

    if (r._alertas && r._alertas.length) {
      html += '<div class="alert alert--warn"><strong>Inconsistências detectadas</strong><ul>' +
        r._alertas.map((a) => '<li>' + esc(a) + '</li>').join('') + '</ul></div>';
    }

    html += '<p class="muted small" style="margin-top:16px">ID: <code>' + esc(r.id_unico) + '</code> · ' +
      'Criado em ' + new Date(r.criado_em).toLocaleString('pt-BR') + '</p>';

    $('#detalhe-corpo').innerHTML = html;
    $('#detalhe-editar').dataset.id = id;
    $('#detalhe-nova-rodada').dataset.id = id;
    $('#detalhe-nova-rodada').textContent = r.fase === 'ADF'
      ? 'Registrar Próxima Remessa' : 'Registrar Próxima Rodada';
    $('#detalhe-add-doc').dataset.id = id;
    $('#detalhe-add-doc').classList.toggle('is-hidden', r.fase !== 'ADF');
    UI.abrirModal('modal-detalhe');
  }

  /* =====================================================================
   * Exportação CSV
   * =================================================================== */

  function escapeCSVCell(v) {
    const raw = v === null || v === undefined ? '' : String(v);
    const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(raw) ? "'" + raw : raw;
    return '"' + safe.replace(/"/g, '""') + '"';
  }

  function exportarCSV() {
    if (!linhasVisiveis.length) {
      UI.toast('Nada para exportar', 'Não há registros no filtro atual.', 'warn');
      return;
    }
    const u = D.tipoContagemAtual() === 'uteis' ? 'du' : 'dc';
    const cab = [
      'ID', 'Fase', 'Cliente', 'Projeto', 'Equipamento/TAG', 'Fornecedor',
      'GRD', 'Tipo Documento', 'Rodada/Revisao', 'Inicio do Periodo', 'Fim do Periodo',
      'Qtd Pausas', 'Pausas (intervalos)', 'Justificativas das Pausas', 'Responsavel no Periodo',
      'Docs na Remessa', 'Conta no SLA',
      'Duracao do Periodo (' + u + ')', 'Periodo em Aberto',
      'SLA Engenharia (' + u + ')', 'SLA Fornecedor (' + u + ')',
      'Tempo Cliente (' + u + ')', 'Bloqueado (' + u + ')', 'SLA Total (' + u + ')',
      'Disciplinas', 'Nao Alocado (' + u + ')',
      'Inicio do Ciclo', 'Previsao 60d', 'Situacao do Prazo',
      /* No fim, para não deslocar as colunas de planilhas já montadas. */
      'Rodada sem Data', 'ID da Remessa sem Data'
    ];

    /* Todas as pausas em tres colunas legiveis no Excel. */
    const csvPausas = (r) => {
      const ps = APP.Engine.lerPausas(r);
      return {
        qtd: ps.length,
        intervalos: ps.map((p) => (p.inicio ? D.toBR(p.inicio) : '?') + ' a ' +
          (p.fim ? D.toBR(p.fim) : 'em aberto') +
          ' [' + APP.Engine.tipoPausaValido(p.tipo) + ']').join(' | '),
        justificativas: ps.map((p, i) => p.justificativa
          ? (ps.length > 1 ? '[Pausa ' + (i + 1) + '] ' : '') + p.justificativa
          : '').filter(Boolean).join(SEPARADOR_JUST)
      };
    };

    const escapar = escapeCSVCell;

    const linhas = linhasVisiveis.map((r) => [
      r.id_unico, r.fase, r.cliente, r.projeto, r.equipamento_tag, r.fornecedor,
      r.grd, r.tipo_documento, r.rodada_revisao,
      D.toBR(r.data_recebimento), D.toBR(r.data_envio),
      csvPausas(r).qtd, csvPausas(r).intervalos, csvPausas(r).justificativas, r.status_atual,
      /* Sem esta coluna, um SOMA() no Excel contaria a remessa de ADF uma vez
         por documento — o mesmo erro que o dashboard deixou de cometer. */
      r._qtdNaRemessa || 1, r._portadorDaRemessa === false ? 'NAO' : 'SIM',
      r._periodoAberto || r._semData ? '' : r._duracaoPeriodo, r._periodoAberto ? 'SIM' : 'NAO',
      r._slaEngenharia, r._slaFornecedor, r._tempoPausa, r._bloqueio || 0, r._slaTotal,
      Object.keys(r.disciplinas || {})
        .sort((a, b) => r.disciplinas[b] - r.disciplinas[a])
        .map((n) => n + ': ' + r.disciplinas[n])
        .join(' | '),
      r._aceitaDisciplinas ? r._disciplinasNaoAlocado : '',
      r._ciclo && r._ciclo.dataInicio ? D.toBR(r._ciclo.dataInicio) : '',
      r._ciclo && r._ciclo.dataPrevisao ? D.toBR(r._ciclo.dataPrevisao) : '',
      r._ciclo ? r._ciclo.situacaoTexto : '',
      r._semData ? 'SIM' : 'NAO', r._semData ? r.remessa_id : ''
    ].map(escapar).join(';'));

    /* BOM + separador ";" => abre corretamente no Excel pt-BR. */
    const csv = '﻿' + cab.map(escapar).join(';') + '\r\n' + linhas.join('\r\n');
    UI.baixar('cronos-' + UI.carimbo() + '.csv', csv, 'text/csv');
    UI.toast('CSV exportado', linhasVisiveis.length + ' linhas.', 'ok');
  }

  /* =====================================================================
   * Filtros dependentes
   * =================================================================== */

  function atualizarOpcoesFiltro() {
    const base = APP.Store.cache();
    const porFase = filtros.fase === 'TODOS' ? base : base.filter((r) => r.fase === filtros.fase);

    const escopoProjeto = filtros.cliente ? porFase.filter((r) => r.cliente === filtros.cliente) : porFase;
    const escopoEquip = filtros.projeto ? escopoProjeto.filter((r) => r.projeto === filtros.projeto) : escopoProjeto;

    UI.preencherSelect('#ft-cliente', UI.distintos(porFase, 'cliente'));
    UI.preencherSelect('#ft-projeto', UI.distintos(escopoProjeto, 'projeto'));
    UI.preencherSelect('#ft-equipamento', UI.distintos(escopoEquip, 'equipamento_tag'));
    UI.preencherSelect('#ft-fornecedor', UI.distintos(escopoEquip, 'fornecedor'));
    UI.preencherSelect('#ft-status', STATUS_LIST);

    /* GRD só existe em ADF, e depende dos filtros acima: ela é da entrega de
       um fornecedor para um equipamento. Ordem natural (GRD 2 antes de GRD 10). */
    const escopoGrd = filtros.fornecedor
      ? escopoEquip.filter((r) => r.fornecedor === filtros.fornecedor)
      : escopoEquip;
    UI.preencherSelect('#ft-grd',
      UI.distintos(escopoGrd, 'grd').sort((a, b) =>
        a.localeCompare(b, 'pt-BR', { numeric: true })), 'Todas');
    $('#wrap-ft-grd').classList.toggle('is-hidden', filtros.fase !== 'ADF');

    /* Reaplica os valores (preencherSelect preserva quando ainda existe). */
    $('#ft-cliente').value = filtros.cliente;
    $('#ft-projeto').value = filtros.projeto;
    $('#ft-equipamento').value = filtros.equipamento_tag;
    $('#ft-fornecedor').value = filtros.fornecedor;
    $('#ft-grd').value = filtros.grd;
    $('#ft-status').value = filtros.status_atual;

    /* Se a opção sumiu por causa de um filtro pai, zera o filho. */
    if ($('#ft-projeto').value !== filtros.projeto) filtros.projeto = '';
    if ($('#ft-equipamento').value !== filtros.equipamento_tag) filtros.equipamento_tag = '';
    if ($('#ft-fornecedor').value !== filtros.fornecedor) filtros.fornecedor = '';
    if ($('#ft-grd').value !== filtros.grd) filtros.grd = '';
    /* Sair da visão ADF derruba o filtro de GRD: ele ficaria ativo e invisível. */
    if (filtros.fase !== 'ADF') filtros.grd = '';
  }

  function limparFiltros() {
    filtros.busca = '';
    filtros.cliente = '';
    filtros.projeto = '';
    filtros.equipamento_tag = '';
    filtros.fornecedor = '';
    filtros.grd = '';
    filtros.status_atual = '';
    $('#ft-busca').value = '';
    atualizarOpcoesFiltro();
    render();
  }

  /* =====================================================================
   * Inicialização
   * =================================================================== */

  function init() {
    UI.initSegmented('#fase-toggle-dados', 'fase', (fase) => {
      filtros.fase = fase;
      atualizarOpcoesFiltro();
      render();
    });

    $('#ft-busca').addEventListener('input', UI.debounce(function () {
      filtros.busca = this.value;
      render();
    }, 220));

    const liga = (sel, campo) => {
      $(sel).addEventListener('change', function () {
        filtros[campo] = this.value;
        atualizarOpcoesFiltro();
        render();
      });
    };
    liga('#ft-cliente', 'cliente');
    liga('#ft-projeto', 'projeto');
    liga('#ft-equipamento', 'equipamento_tag');
    liga('#ft-fornecedor', 'fornecedor');
    liga('#ft-grd', 'grd');
    liga('#ft-status', 'status_atual');

    $('#btn-limpar-filtros').addEventListener('click', limparFiltros);
    $('#btn-exportar-csv').addEventListener('click', exportarCSV);

    /* Ordenação por cabeçalho */
    $$('#tabela-dados thead th[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const campo = th.dataset.sort;
        if (ordem.campo === campo) {
          ordem.dir = ordem.dir === 'asc' ? 'desc' : 'asc';
        } else {
          ordem = { campo: campo, dir: 'asc' };
        }
        $$('#tabela-dados thead th').forEach((h) => h.removeAttribute('data-dir'));
        th.setAttribute('data-dir', ordem.dir);
        render();
      });
    });

    /* Deixa visivel qual e a ordenacao padrao (cronologica por Inicio). */
    const thPadrao = $('#tabela-dados thead th[data-sort="' + ordem.campo + '"]');
    if (thPadrao) thPadrao.setAttribute('data-dir', ordem.dir);

    /* Agrupamento por remessa (só ADF). */
    $('#ft-remessa').addEventListener('change', function () {
      agruparRemessa = this.checked;
      render();
    });
    $('#btn-remessas-expandir').addEventListener('click', () => {
      const grupos = agrupar(linhasVisiveis);
      const abrirTodos = grupos.some((g) => !remessasAbertas.has(g.chave));
      grupos.forEach((g) => {
        if (abrirTodos) remessasAbertas.add(g.chave);
        else remessasAbertas.delete(g.chave);
      });
      render();
    });

    /* Delegação de clique nas linhas */
    $('#tabela-body').addEventListener('click', async (ev) => {
      /* Os botões do cabeçalho de remessa carregam o próprio id, então são
         resolvidos ANTES do clique que abre/fecha o grupo. */
      const botaoGrupo = ev.target.closest('button[data-acao][data-id]');
      if (botaoGrupo) {
        ev.stopPropagation();
        if (botaoGrupo.dataset.acao === 'add-doc') {
          APP.Form.adicionarDocumentoNaRemessa(botaoGrupo.dataset.id);
        } else if (botaoGrupo.dataset.acao === 'nova') {
          APP.Form.novaRodadaDe(botaoGrupo.dataset.id);
        }
        return;
      }

      /* Linha de remessa: abre/fecha o grupo. */
      const grupo = ev.target.closest('tr[data-grupo]');
      if (grupo) {
        const k = grupo.dataset.grupo;
        if (remessasAbertas.has(k)) remessasAbertas.delete(k);
        else remessasAbertas.add(k);
        render();
        return;
      }

      const tr = ev.target.closest('tr[data-id]');
      if (!tr) return;
      const id = tr.dataset.id;
      const botao = ev.target.closest('button[data-acao]');

      if (!botao) { abrirDetalhe(id); return; }

      const acao = botao.dataset.acao;
      if (acao === 'editar') {
        APP.Form.carregar(id);
        UI.irParaAba('form');
      } else if (acao === 'nova') {
        APP.Form.novaRodadaDe(id);
      } else if (acao === 'add-doc') {
        APP.Form.adicionarDocumentoNaRemessa(id);
      } else if (acao === 'excluir') {
        const r = APP.Store.obter(id);
        const ok = await UI.confirmar(
          'Excluir a rodada ' + (r ? r.equipamento_tag + ' · ' + r.rodada_revisao : '') +
          '? Os SLAs das rodadas seguintes serão recalculados.',
          'Excluir'
        );
        if (ok) {
          await APP.Store.remover(id);
          UI.toast('Registro excluído', null, 'ok');
        }
      }
    });

    /* Ações do modal de detalhe */
    $('#detalhe-editar').addEventListener('click', function () {
      UI.fecharModal('modal-detalhe');
      APP.Form.carregar(this.dataset.id);
      UI.irParaAba('form');
    });
    $('#detalhe-nova-rodada').addEventListener('click', function () {
      UI.fecharModal('modal-detalhe');
      APP.Form.novaRodadaDe(this.dataset.id);
    });
    $('#detalhe-add-doc').addEventListener('click', function () {
      UI.fecharModal('modal-detalhe');
      APP.Form.adicionarDocumentoNaRemessa(this.dataset.id);
    });

    APP.Store.onChange(() => { atualizarOpcoesFiltro(); render(); });

    atualizarOpcoesFiltro();
    render();
  }

  APP.Tabela = { init, render, abrirDetalhe, escapeCSVCell };
})(window);
