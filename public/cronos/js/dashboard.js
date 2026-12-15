/* =============================================================================
 * dashboard.js — Aba 3: Dashboard Gerencial.
 *
 * Filtros globais (cliente/projeto/equipamento/fornecedor) + visão de fase
 * (Consolidado / PATEC / ADF), cartões de KPI, prazo de 60 dias e gráficos.
 *
 * Regras de visualização aplicadas:
 *   - Paleta categórica validada (azul / laranja / verde-água), cor ligada à
 *     ENTIDADE (Engenharia, Fornecedor, Cliente) e nunca ao ranking — filtrar
 *     não repinta as séries sobreviventes.
 *   - Marcas finas, grade em fio sólido recessivo, sem eixo duplo.
 *   - Vão de 2px na cor da superfície entre segmentos empilhados e barras
 *     adjacentes; extremidade de dado arredondada em 4px, ancorada na base.
 *   - Legenda sempre presente (>= 2 séries) com o valor exato ao lado — o
 *     tooltip complementa, nunca é o único caminho para ler o número. A visão
 *     em tabela vive na aba "Dados Brutos" e na tabela de ciclos abaixo.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const UI = APP.UI;
  const D = APP.DateUtils;
  const { $, $$, el, esc } = UI;
  const { STATUS } = APP.CONFIG;

  const MAX_EQUIPAMENTOS = 12;  // barras exibidas no gráfico de média
  const MAX_GARGALOS = 10;

  const filtros = {
    fase: 'TODOS',
    cliente: '',
    projeto: '',
    equipamento_tag: '',
    fornecedor: ''
  };

  const charts = {};   // instâncias Chart.js por id de canvas
  let ultimaVisao = null;

  /* =====================================================================
   * Helpers de gráfico
   * =================================================================== */

  function temChartJs() {
    return typeof global.Chart !== 'undefined';
  }

  function destruir(id) {
    if (charts[id]) { charts[id].destroy(); delete charts[id]; }
  }

  /** Mensagem no lugar do gráfico quando não há dados (ou não há Chart.js). */
  function vazio(canvasId, mensagem) {
    destruir(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const box = canvas.parentElement;
    box.querySelectorAll('.chart-empty').forEach((n) => n.remove());
    canvas.style.visibility = 'hidden';
    box.appendChild(el('div', { class: 'chart-empty', text: mensagem }));
  }

  function limparVazio(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return null;
    canvas.style.visibility = '';
    canvas.parentElement.querySelectorAll('.chart-empty').forEach((n) => n.remove());
    return canvas;
  }

  /** Configuração comum de eixos: fio sólido, recessivo, sem tracejado. */
  function eixos(p, opcoes) {
    const o = opcoes || {};
    const tick = { color: p.tintaFraca, font: { size: 11 } };
    return {
      x: {
        stacked: !!o.stacked,
        beginAtZero: true,
        border: { color: p.eixo },
        grid: { color: p.grade, drawTicks: false, lineWidth: 1 },
        ticks: Object.assign({}, tick, { padding: 6 }),
        title: o.tituloX ? { display: true, text: o.tituloX, color: p.tintaFraca, font: { size: 11 } } : undefined
      },
      y: {
        stacked: !!o.stacked,
        border: { color: p.eixo },
        grid: { display: false },
        ticks: Object.assign({}, tick, { padding: 6, autoSkip: false })
      }
    };
  }

  function tooltipPadrao(p, sufixo) {
    return {
      backgroundColor: p.superficie,
      titleColor: p.tinta,
      bodyColor: p.tinta,
      borderColor: p.eixo,
      borderWidth: 1,
      padding: 10,
      cornerRadius: 8,
      displayColors: true,
      boxWidth: 9,
      boxHeight: 9,
      boxPadding: 4,
      titleFont: { size: 12, weight: '600' },
      bodyFont: { size: 12 },
      callbacks: {
        label: function (ctx) {
          const v = ctx.parsed.x !== undefined && ctx.parsed.x !== null ? ctx.parsed.x : ctx.parsed.y;
          const nome = ctx.dataset.label ? ctx.dataset.label + ': ' : '';
          return '  ' + nome + UI.num(v) + (sufixo || (' ' + D.unidade()));
        }
      }
    };
  }

  /** Plugin: rótulo direto na extremidade de cada barra horizontal. */
  const rotuloNaPonta = {
    id: 'rotuloNaPonta',
    afterDatasetsDraw(chart, args, opts) {
      if (!opts || !opts.ativo) return;
      const { ctx } = chart;
      ctx.save();
      ctx.font = '600 11px ' + (opts.fonte || 'sans-serif');
      ctx.fillStyle = opts.cor;
      ctx.textBaseline = 'middle';
      chart.data.datasets.forEach((ds, di) => {
        const meta = chart.getDatasetMeta(di);
        if (meta.hidden) return;
        meta.data.forEach((barra, i) => {
          const v = ds.data[i];
          if (!v) return;
          const texto = UI.num(v);
          const largura = ctx.measureText(texto).width;
          /* Só desenha fora da barra se couber na área do gráfico. */
          const x = barra.x + 7;
          if (x + largura > chart.chartArea.right) {
            ctx.textAlign = 'right';
            ctx.fillStyle = opts.corInterna || '#fff';
            ctx.fillText(texto, barra.x - 7, barra.y);
            ctx.fillStyle = opts.cor;
            ctx.textAlign = 'left';
          } else {
            ctx.textAlign = 'left';
            ctx.fillText(texto, x, barra.y);
          }
        });
      });
      ctx.restore();
    }
  };

  /** Plugin: linha de referência vertical marcando o prazo da rodada. */
  const plugLinhaPrazo = {
    id: 'linhaPrazo',
    afterDatasetsDraw(chart, args, opts) {
      if (!opts || !opts.ativo || !opts.valor) return;
      const { ctx, chartArea, scales } = chart;
      if (!chartArea || !scales.x) return;
      const x = scales.x.getPixelForValue(opts.valor);
      if (x < chartArea.left || x > chartArea.right) return;

      ctx.save();
      /* Tracejado de propósito: aqui é um LIMITE, não uma linha de grade —
         é exatamente o significado que o tracejado carrega. */
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = opts.cor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, chartArea.top);
      ctx.lineTo(x, chartArea.bottom);
      ctx.stroke();
      ctx.setLineDash([]);

      const texto = 'prazo ' + opts.valor + 'd';
      ctx.font = '600 10px ' + opts.fonte;
      const larg = ctx.measureText(texto).width;
      const alinhaEsquerda = x + larg + 10 < chartArea.right;
      ctx.fillStyle = opts.cor;
      ctx.textAlign = alinhaEsquerda ? 'left' : 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(texto, alinhaEsquerda ? x + 5 : x - 5, chartArea.top + 2);
      ctx.restore();
    }
  };

  /** Plugin: número central da rosca (figura-herói, sem tabular-nums). */
  const totalNoCentro = {
    id: 'totalNoCentro',
    afterDraw(chart, args, opts) {
      if (!opts || !opts.ativo) return;
      const { ctx, chartArea } = chart;
      if (!chartArea) return;
      const cx = (chartArea.left + chartArea.right) / 2;
      const cy = (chartArea.top + chartArea.bottom) / 2;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = opts.cor;
      ctx.font = '700 30px ' + opts.fonte;
      ctx.fillText(opts.valor, cx, cy - 8);
      ctx.fillStyle = opts.corFraca;
      ctx.font = '500 11px ' + opts.fonte;
      ctx.fillText(opts.rotulo, cx, cy + 16);
      ctx.restore();
    }
  };

  const FONTE = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  /* =====================================================================
   * Filtragem
   * =================================================================== */

  function filtrar(visao) {
    const passa = (r) => {
      if (filtros.fase !== 'TODOS' && r.fase !== filtros.fase) return false;
      if (filtros.cliente && r.cliente !== filtros.cliente) return false;
      if (filtros.projeto && r.projeto !== filtros.projeto) return false;
      if (filtros.equipamento_tag && r.equipamento_tag !== filtros.equipamento_tag) return false;
      if (filtros.fornecedor && r.fornecedor !== filtros.fornecedor) return false;
      return true;
    };

    const registros = visao.registros.filter(passa);
    const idsRegistros = new Set(registros.map((r) => r.id_unico));

    /* Cadeias e ciclos entram se tiverem ao menos uma rodada no escopo. */
    const cadeias = visao.cadeias.filter((c) => c.rodadas.some((r) => idsRegistros.has(r.id_unico)));
    const chavesCiclo = new Set(registros.map((r) => r._chaveCiclo));
    const ciclos = visao.ciclos.filter((c) => chavesCiclo.has(c.chave));

    return { registros, cadeias, ciclos };
  }

  /* =====================================================================
   * KPIs
   * =================================================================== */

  function renderKPIs(ag) {
    const s = ag.porStatus;
    $('#kpi-eng').textContent = s[STATUS.ENGENHARIA] || 0;
    $('#kpi-forn').textContent = s[STATUS.FORNECEDOR] || 0;
    $('#kpi-cli').textContent = s[STATUS.CLIENTE] || 0;
    $('#kpi-ok').textContent = s[STATUS.APROVADO] || 0;

    const un = D.unidade();
    $('#kpi-eng-sub').textContent = UI.num(ag.total.engenharia, 0) + ' ' + un + ' acumulados';
    $('#kpi-forn-sub').textContent = UI.num(ag.total.fornecedor, 0) + ' ' + un + ' acumulados';
    $('#kpi-cli-sub').textContent = UI.num(ag.total.cliente, 0) + ' ' + un + ' acumulados';
    $('#kpi-ok-sub').textContent = ag.qtdProcessos + ' processos no filtro';

    /* O número grande é o TEMPO DE PROCESSO (união dos intervalos), não a soma
     * das durações. Dois fornecedores em paralelo de 190 dias cada dão 190 de
     * processo e 380 de atenção — e o cartão mostra os dois, cada um com seu
     * rótulo, em vez de deixar um número responder duas perguntas. */
    $('#sla-total-valor').textContent = UI.num(ag.total.processo, 0);
    $('#sla-total-unidade').textContent = un;
    $('#sla-total-ciclos').textContent = ag.qtdCiclos;
    $('#sla-total-ciclos-rot').textContent = ag.qtdCiclos === 1 ? 'processo' : 'processos';

    const inflado = ag.total.geral > ag.total.processo;
    $('#sla-nota').textContent = 'Distribuição da atenção: ' +
      UI.num(ag.total.geral, 0) + ' ' + un + ' somados em ' + ag.qtdRodadas +
      (ag.qtdRodadas === 1 ? ' período' : ' períodos') +
      (inflado ? ' — frentes paralelas somam, por isso o total é maior que a duração.' : '.');

    const p = APP.CONFIG.paleta();
    const t = ag.total.geral || 0;
    const partes = [
      { rot: 'Engenharia', v: ag.total.engenharia, cor: p.eng, ink: 'var(--eng-ink)' },
      { rot: 'Fornecedor', v: ag.total.fornecedor, cor: p.forn, ink: 'var(--forn-ink)' },
      { rot: 'Cliente', v: ag.total.cliente, cor: p.cli, ink: 'var(--cli-ink)' },
      { rot: APP.CONFIG.ROTULO_BLOQUEIO, v: ag.total.bloqueio, cor: p.bloq, ink: 'var(--fg-muted)' }
    ].filter((x) => x.v > 0 || x.rot !== APP.CONFIG.ROTULO_BLOQUEIO);

    $('#sla-stacked').innerHTML = t
      ? partes.filter((x) => x.v > 0).map((x, i, arr) =>
          '<span style="width:' + ((x.v / t) * 100) + '%;background:' + x.cor +
          (i < arr.length - 1 ? ';margin-right:2px' : '') + '"></span>').join('')
      : '';

    $('#sla-legend').innerHTML = partes.map((x) =>
      '<li><span class="dot" style="background:' + x.cor + '"></span>' +
      '<span>' + x.rot + '</span> <b>' + UI.num(x.v, 0) + ' d</b>' +
      '<span class="legend__pct">(' + (t ? Math.round((x.v / t) * 100) : 0) + '%)</span></li>'
    ).join('');
  }

  /* =====================================================================
   * Cartão de prazo (60 dias corridos)
   * =================================================================== */

  const CLASSE_DESTAQUE = {
    'atrasado': 'is-atrasado',
    'atencao': 'is-atencao',
    'no-prazo': 'is-no-prazo',
    'concluido': 'is-concluido',
    'concluido-atraso': 'is-atencao',
    'indefinido': ''
  };

  function renderPrazo(ag, ciclos) {
    const box = $('#prazo-conteudo');
    $('#prazo-dias-label').textContent = APP.Settings.get('prazoCicloDiasCorridos');

    if (!ciclos.length) {
      box.innerHTML = '<p class="muted">Nenhum ciclo no filtro atual.</p>';
      return;
    }

    /* Um único ciclo no escopo -> ficha detalhada. */
    if (ciclos.length === 1) {
      const c = ciclos[0];
      const pct = Math.max(0, Math.min(100, c.percentualPrazo || 0));
      const classeBarra = c.emAtraso ? 'is-atrasado' : (c.situacao === 'atencao' ? 'is-atencao' : '');
      box.innerHTML =
        '<div class="prazo-destaque ' + CLASSE_DESTAQUE[c.situacao] + '">' +
          '<div><strong>' + (c.emAtraso ? c.diasAtraso : (c.diasRestantes === null ? '—' : c.diasRestantes)) + '</strong>' +
          '<small>' + (c.emAtraso ? 'dias de atraso' : 'dias corridos restantes') + '</small></div>' +
          '<div style="margin-left:auto;text-align:right">' + UI.chipPrazo(c) + '</div>' +
        '</div>' +
        '<div class="progress"><div class="progress__fill ' + classeBarra +
          '" style="width:' + pct + '%"></div></div>' +
        '<p class="muted small">' + (c.diasDecorridos === null ? '' : c.diasDecorridos + ' de ' +
          APP.Settings.get('prazoCicloDiasCorridos') + ' dias corridos consumidos') + '</p>' +
        '<dl style="margin:14px 0 0">' +
          linhaPrazo('Equipamento', esc(c.equipamento_tag) + ' · ' + esc(c.fase)) +
          linhaPrazo('Data de início do processo', c.dataInicio ? D.toBR(c.dataInicio) : '—') +
          linhaPrazo('Data prevista de término', c.dataPrevisao ? D.toBR(c.dataPrevisao) : '—') +
          /* "Status atual" não faz sentido em ADF: o ciclo tem dezenas de
             documentos, e a qualquer momento uns estão com a Engenharia e
             outros com o fornecedor. Um rótulo único ali seria o status de um
             documento arbitrário se passando pelo do processo. Quem responde
             a essa pergunta em ADF é o painel de Controle da Documentação. */
          (c.fase === 'ADF' ? '' : linhaPrazo('Status atual', c.statusAtual || '—')) +
          linhaPrazo(c.fase === 'ADF' ? 'Remessas no ciclo' : 'Rodadas no ciclo',
            c.fase === 'ADF' ? c.qtdRemessas : c.qtdRodadas) +
        '</dl>';
      return;
    }

    /* Vários ciclos -> resumo + o mais crítico. */
    const r = ag.resumoPrazo;
    const critico = r.critico;
    box.innerHTML =
      '<div class="prazo-mini">' +
        '<div><strong class="' + (r.atrasados ? 'v-danger' : '') + '">' + r.atrasados + '</strong><span>atrasados</span></div>' +
        '<div><strong class="' + (r.atencao ? 'v-warn' : '') + '">' + r.atencao + '</strong><span>em atenção</span></div>' +
        '<div><strong class="v-ok">' + r.concluidos + '</strong><span>concluídos</span></div>' +
      '</div>' +
      (critico
        ? '<div class="prazo-destaque ' + CLASSE_DESTAQUE[critico.situacao] + '" style="margin-top:14px">' +
            '<div><strong>' + (critico.emAtraso ? critico.diasAtraso : (critico.diasRestantes === null ? '—' : critico.diasRestantes)) + '</strong>' +
            '<small>' + (critico.emAtraso ? 'dias de atraso' : 'dias restantes') + ' · ' + esc(critico.equipamento_tag) + '</small></div>' +
          '</div>'
        : '') +
      '<dl style="margin:14px 0 0">' +
        linhaPrazo('Ciclos no filtro', r.total) +
        /* Antes aqui vinha o processo MAIS ANTIGO, que incluía os concluídos —
           então ele travava para sempre no primeiro registro cadastrado. O que
           importa no consolidado é o que exige ação agora. */
        linhaPrazo('Processo mais crítico', critico
          ? esc(critico.equipamento_tag) + ' · ' + esc(critico.fase) : '—') +
        linhaPrazo('Início desse processo', critico && critico.dataInicio
          ? D.toBR(critico.dataInicio) : '—') +
        linhaPrazo('Previsão desse processo', critico && critico.dataPrevisao
          ? D.toBR(critico.dataPrevisao) : '—') +
        linhaPrazo('Situação', critico ? UI.chipPrazo(critico) : '—') +
      '</dl>' +
      '<p class="muted small" style="margin-top:10px">Detalhe ciclo a ciclo na tabela abaixo.</p>';
  }

  function linhaPrazo(rotulo, valor) {
    return '<div class="prazo-linha"><dt>' + rotulo + '</dt><dd>' + valor + '</dd></div>';
  }

  /* =====================================================================
   * Gráfico 1 — Rosca: distribuição do tempo total
   * =================================================================== */

  function renderRosca(ag) {
    const id = 'chart-rosca';
    if (!temChartJs()) return vazio(id, 'Chart.js não pôde ser carregado. Verifique a conexão ou use a cópia local em vendor/.');
    const total = ag.total.geral;
    if (!total) return vazio(id, 'Sem tempo apurado no filtro atual.');

    const canvas = limparVazio(id);
    destruir(id);
    const p = APP.CONFIG.paleta();

    /* O balde "Bloqueado" so entra quando existe: nao polui a rosca de quem
       nunca teve dependencia externa. Cinza sem matiz de proposito -- ele nao
       e uma serie, e a marca de tempo sem dono. */
    const rotulosRosca = ['Engenharia', 'Fornecedor', 'Cliente'];
    const valoresRosca = [ag.total.engenharia, ag.total.fornecedor, ag.total.cliente];
    const coresRosca = [p.eng, p.forn, p.cli];
    if (ag.total.bloqueio > 0) {
      rotulosRosca.push(APP.CONFIG.ROTULO_BLOQUEIO);
      valoresRosca.push(ag.total.bloqueio);
      coresRosca.push(p.bloq);
    }

    charts[id] = new global.Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: rotulosRosca,
        datasets: [{
          data: valoresRosca,
          backgroundColor: coresRosca,
          /* Vão de 2px na cor da superfície — separa as fatias sem contorno. */
          borderColor: p.superficie,
          borderWidth: 2,
          hoverOffset: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '62%',
        layout: { padding: 6 },
        /* A fatia "Engenharia" (índice 0) abre o detalhamento por disciplina. */
        onClick: (ev, elementos) => {
          if (elementos.length && elementos[0].index === 0) abrirDrillEngenharia();
        },
        onHover: (ev, elementos) => {
          ev.native.target.style.cursor =
            (elementos.length && elementos[0].index === 0) ? 'pointer' : 'default';
        },
        plugins: {
          legend: { display: false },  // legenda em HTML abaixo, com valores
          tooltip: Object.assign(tooltipPadrao(p), {
            callbacks: {
              label: (ctx) => '  ' + ctx.label + ': ' + UI.num(ctx.parsed, 0) +
                ' dias (' + Math.round((ctx.parsed / total) * 100) + '%)'
            }
          }),
          totalNoCentro: {
            ativo: true,
            valor: UI.num(total, 0),
            rotulo: D.unidade(),
            cor: p.tinta,
            corFraca: p.tintaFraca,
            fonte: FONTE
          }
        }
      },
      plugins: [totalNoCentro]
    });

    /* Legenda HTML: identidade + valor exato, sem depender do tooltip. */
    const legenda = rotulosRosca.map((rot, idx) => ({
      rot: rot, v: valoresRosca[idx], cor: coresRosca[idx]
    }));
    let ul = canvas.parentElement.parentElement.querySelector('.legend--rosca');
    if (!ul) {
      ul = el('ul', { class: 'legend legend--rosca' });
      canvas.parentElement.parentElement.appendChild(ul);
    }
    ul.innerHTML = legenda.map((x, i) =>
      '<li' + (i === 0 ? ' class="legend--clicavel" data-drill="eng" title="Ver detalhamento por disciplina"' : '') +
      '><span class="dot" style="background:' + x.cor + '"></span><span>' + x.rot +
      '</span> <b>' + UI.num(x.v, 0) + ' d</b><span class="legend__pct">(' +
      Math.round((x.v / total) * 100) + '%)</span>' +
      (i === 0 ? '<svg class="legend__seta" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"></path></svg>' : '') +
      '</li>').join('');

    /* O item de legenda da Engenharia também abre o detalhamento: quem não
       percebe que a fatia é clicável costuma tentar a legenda. */
    const alvo = ul.querySelector('[data-drill="eng"]');
    if (alvo) alvo.addEventListener('click', abrirDrillEngenharia);
  }

  /* =====================================================================
   * Gráfico 2 — Barras: tempo médio por equipamento
   * =================================================================== */

  function renderEquipamentos(ag) {
    const id = 'chart-equipamentos';
    if (!temChartJs()) return vazio(id, 'Chart.js indisponível.');
    const todos = ag.mediaPorEquipamento.filter((e) => e.mediaTotal > 0);
    if (!todos.length) return vazio(id, 'Sem tempo médio apurado no filtro atual.');

    const dados = todos.slice(0, MAX_EQUIPAMENTOS);
    const canvas = limparVazio(id);
    destruir(id);
    const p = APP.CONFIG.paleta();

    /* Vão de 2px entre segmentos: 1px de borda em cada lado adjacente. */
    const borda = { left: 1, right: 1, top: 0, bottom: 0 };

    charts[id] = new global.Chart(canvas, {
      type: 'bar',
      data: {
        labels: dados.map((e) => e.equipamento),
        datasets: [
          {
            label: 'Engenharia', data: dados.map((e) => e.mediaEng),
            backgroundColor: p.eng, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: { topLeft: 4, bottomLeft: 4 }
          },
          {
            label: 'Fornecedor', data: dados.map((e) => e.mediaForn),
            backgroundColor: p.forn, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: 0
          },
          {
            label: 'Cliente', data: dados.map((e) => e.mediaCli),
            backgroundColor: p.cli, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: 0
          },
          {
            label: APP.CONFIG.ROTULO_BLOQUEIO, data: dados.map((e) => e.mediaBloq || 0),
            backgroundColor: p.bloq, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: { topRight: 4, bottomRight: 4 }
          }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        barPercentage: 0.72,
        categoryPercentage: 0.82,
        interaction: { mode: 'index', intersect: false },
        scales: eixos(p, { stacked: true,
          tituloX: 'Média de ' + D.unidade() + ' por período de cada parte' }),
        plugins: {
          legend: {
            position: 'top', align: 'start',
            labels: {
              color: p.tintaFraca, boxWidth: 9, boxHeight: 9, usePointStyle: true,
              pointStyle: 'circle', padding: 16, font: { size: 11.5 }
            }
          },
          tooltip: Object.assign(tooltipPadrao(p), {
            callbacks: {
              /* Cada parte tem seu proprio denominador, entao ele aparece no
                 tooltip -- sem isso o numero viraria uma caixa-preta. */
              label: (ctx) => {
                const e = dados[ctx.dataIndex];
                const qtd = [e.periodosEng, e.periodosForn, e.periodosCli, e.periodosBloq][ctx.datasetIndex];
                return '  ' + ctx.dataset.label + ': ' + UI.num(ctx.parsed.x) + ' dias' +
                  ' (em ' + qtd + (qtd === 1 ? ' período)' : ' períodos)');
              },
              footer: (itens) => {
                const soma = itens.reduce((s, i) => s + i.parsed.x, 0);
                const e = dados[itens[0].dataIndex];
                /* Denominadores diferentes: a barra e a SOMA das medias, ou
                   seja, quanto dura uma ida-e-volta tipica completa. Nao e
                   "media por periodo", e o rotulo diz isso. */
                return 'Soma das médias: ' + UI.num(soma) + ' dias\n' +
                  e.rodadas + (e.rodadas === 1 ? ' período' : ' períodos') + ' no equipamento';
              }
            },
            footerColor: p.tintaFraca,
            footerFont: { size: 11, weight: '500' }
          })
        }
      }
    });

    /* Sem corte silencioso: informa o que ficou de fora. */
    const nota = canvas.parentElement.parentElement.querySelector('.nota-corte');
    const texto = todos.length > MAX_EQUIPAMENTOS
      ? 'Exibindo os ' + MAX_EQUIPAMENTOS + ' equipamentos de maior média, de ' +
        todos.length + ' no filtro. Refine os filtros para ver os demais.'
      : '';
    if (nota) nota.textContent = texto;
    else if (texto) {
      canvas.parentElement.parentElement.appendChild(el('p', { class: 'muted small nota-corte', text: texto }));
    }
  }

  /* =====================================================================
   * Gráfico 3 — Ranking: gargalos atuais na Engenharia
   * =================================================================== */

  /* =====================================================================
   * Tempo por Frente — barras empilhadas, uma linha por cadeia.
   *
   * Escolhi barras e não N roscas de propósito: comparar ângulos entre
   * gráficos separados é difícil, e pizza mostra proporção mas não magnitude
   * (uma frente de 190 dias e outra de 60 desenhariam roscas do mesmo
   * tamanho). Barras num eixo comum resolvem as duas coisas e escalam para
   * quantas frentes existirem.
   * =================================================================== */
  function renderFrentes(ag) {
    const id = 'chart-frentes';
    const card = $('#card-frentes');

    /* Só faz sentido dentro de UM processo, com mais de uma frente. */
    const umEquipamento = ag.equipamentosNoEscopo.length === 1;
    const frentes = ag.porFrente;
    if (!umEquipamento || frentes.length < 2) {
      card.classList.add('is-hidden');
      destruir(id);
      return;
    }
    card.classList.remove('is-hidden');
    if (!temChartJs()) return vazio(id, 'Chart.js indisponível.');

    const canvas = limparVazio(id);
    destruir(id);
    const p = APP.CONFIG.paleta();
    const borda = { left: 1, right: 1, top: 0, bottom: 0 };

    const somaFrentes = frentes.reduce((s, f) => s + f.total, 0);
    $('#frentes-sub').textContent =
      ag.equipamentosNoEscopo[0] + ' · ' + frentes.length + ' frentes em paralelo. ' +
      'Somadas dão ' + UI.num(somaFrentes, 0) + ' ' + D.unidade() + ', mas o processo ' +
      'durou ' + UI.num(ag.total.processo, 0) + ' — elas correram ao mesmo tempo.';

    charts[id] = new global.Chart(canvas, {
      type: 'bar',
      data: {
        labels: frentes.map((f) => f.rotulo),
        datasets: [
          { label: 'Engenharia', data: frentes.map((f) => f.eng),
            backgroundColor: p.eng, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: { topLeft: 4, bottomLeft: 4 } },
          { label: 'Fornecedor', data: frentes.map((f) => f.forn),
            backgroundColor: p.forn, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: 0 },
          { label: 'Cliente', data: frentes.map((f) => f.cli),
            backgroundColor: p.cli, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: 0 },
          { label: APP.CONFIG.ROTULO_BLOQUEIO, data: frentes.map((f) => f.bloq),
            backgroundColor: p.bloq, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: { topRight: 4, bottomRight: 4 } }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        barPercentage: 0.72,
        categoryPercentage: 0.82,
        interaction: { mode: 'index', intersect: false },
        scales: eixos(p, { stacked: true, tituloX: D.unidade() + ' de cada frente' }),
        plugins: {
          legend: {
            position: 'top', align: 'start',
            labels: { color: p.tintaFraca, boxWidth: 9, boxHeight: 9, usePointStyle: true,
                      pointStyle: 'circle', padding: 16, font: { size: 11.5 } }
          },
          tooltip: Object.assign(tooltipPadrao(p), {
            callbacks: {
              label: (ctx) => '  ' + ctx.dataset.label + ': ' + UI.num(ctx.parsed.x) + ' ' + D.unidade(),
              footer: (itens) => {
                const f = frentes[itens[0].dataIndex];
                return 'Total da frente: ' + UI.num(f.total, 0) + ' ' + D.unidade() +
                  '\n' + f.qtdRodadas + (f.qtdRodadas === 1 ? ' período' : ' períodos') +
                  '\nSituação: ' + f.statusAtual;
              }
            },
            footerColor: p.tintaFraca,
            footerFont: { size: 11, weight: '500' }
          })
        }
      }
    });
  }

  function renderGargalos(ag) {
    const id = 'chart-gargalos';
    if (!temChartJs()) return vazio(id, 'Chart.js indisponível.');
    const todos = ag.gargalos;
    if (!todos.length) {
      /* A mensagem tem de bater com a tabela logo abaixo. Dizer "nenhum
         processo" tendo linhas ali é o tipo de contradição que faz duvidar
         do painel inteiro — e havia dois caminhos para chegar nela: tudo em
         certificação, ou nada em andamento mesmo. */
      const emCert = ag.acoesRodada.filter((a) => a.emCertificacao).length;
      return vazio(id, emCert
        ? emCert + (emCert === 1
          ? ' documento aguardando certificação — sem rodada para cobrar.'
          : ' documentos aguardando certificação — sem rodada para cobrar.')
        : 'Nenhum processo em andamento no filtro atual.');
    }

    const dados = todos.slice(0, MAX_GARGALOS);
    const canvas = limparVazio(id);
    destruir(id);
    const p = APP.CONFIG.paleta();

    /* A cor segue a ENTIDADE que está com o documento (Engenharia = azul,
       Fornecedor = laranja), os mesmos slots usados na rosca e nas médias.
       A urgência não vira cor: ela é lida na posição, contra a linha de prazo. */
    const corDe = (g) => {
      if (g.responsavel === STATUS.ENGENHARIA) return p.eng;
      if (g.responsavel === STATUS.FORNECEDOR) return p.forn;
      return p.cli;
    };

    charts[id] = new global.Chart(canvas, {
      type: 'bar',
      data: {
        labels: dados.map((g) => g.rotulo),
        datasets: [{
          label: 'dias corridos parados',
          data: dados.map((g) => g.diasNoPeriodo),
          backgroundColor: dados.map(corDe),
          borderRadius: { topRight: 4, bottomRight: 4 },
          borderSkipped: false
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        barPercentage: 0.68,
        categoryPercentage: 0.86,
        layout: { padding: { right: 34 } },  // espaço para o rótulo na ponta
        scales: eixos(p, { tituloX: 'dias corridos desde a última devolução' }),
        onClick: (ev, elementos) => {
          if (elementos.length) {
            APP.Form.carregar(dados[elementos[0].index].id);
            UI.irParaAba('form');
          }
        },
        onHover: (ev, elementos) => {
          ev.native.target.style.cursor = elementos.length ? 'pointer' : 'default';
        },
        plugins: {
          legend: { display: false },  // legenda em HTML abaixo, com contagens
          tooltip: Object.assign(tooltipPadrao(p), {
            callbacks: {
              label: (ctx) => '  ' + UI.num(ctx.parsed.x, 0) + ' dias corridos parados',
              afterLabel: (ctx) => {
                const g = dados[ctx.dataIndex];
                const linhas = [
                  g.detalhe,
                  'Com ' + g.responsavel.replace('Com ', '').replace('Aguardando ', '') +
                    ' desde ' + D.toBR(g.desde),
                  g.dataLimite ? 'Prazo: ' + D.toBR(g.dataLimite) + ' (' + textoPrazoRodada(g) + ')' : ''
                ];
                return linhas.filter(Boolean).join('\n');
              }
            }
          }),
          rotuloNaPonta: { ativo: true, cor: p.tintaFraca, fonte: FONTE },
          linhaPrazo: {
            ativo: ag.prazoReferencia !== null,
            valor: ag.prazoReferencia,
            cor: p.tintaFraca,
            fonte: FONTE
          }
        }
      },
      plugins: [rotuloNaPonta, plugLinhaPrazo]
    });

    /* Legenda HTML: identidade + quantos itens de cada lado. */
    let ul = canvas.parentElement.parentElement.querySelector('.legend--gargalos');
    if (!ul) {
      ul = el('ul', { class: 'legend legend--gargalos' });
      canvas.parentElement.insertAdjacentElement('afterend', ul);
    }
    const cont = { eng: 0, forn: 0, cli: 0 };
    dados.forEach((g) => {
      if (g.responsavel === STATUS.ENGENHARIA) cont.eng++;
      else if (g.responsavel === STATUS.FORNECEDOR) cont.forn++;
      else cont.cli++;
    });
    ul.innerHTML = [
      { rot: 'Com a Engenharia', cor: p.eng, n: cont.eng },
      { rot: 'Com o Fornecedor', cor: p.forn, n: cont.forn },
      { rot: 'Aguardando Cliente', cor: p.cli, n: cont.cli }
    ].filter((x) => x.n > 0).map((x) =>
      '<li><span class="dot" style="background:' + x.cor + '"></span><span>' +
      x.rot + '</span> <b>' + x.n + '</b></li>').join('');

    const nota = canvas.parentElement.parentElement.querySelector('.nota-corte');
    const texto = todos.length > MAX_GARGALOS
      ? 'Exibindo os ' + MAX_GARGALOS + ' maiores gargalos, de ' + todos.length + ' rodadas em aberto.'
      : '';
    if (nota) nota.textContent = texto;
    else if (texto) {
      canvas.parentElement.parentElement.appendChild(el('p', { class: 'muted small nota-corte', text: texto }));
    }
  }

  /* =====================================================================
   * Gráfico 4 — Comparativo PATEC × ADF (só na visão consolidada)
   * =================================================================== */

  function renderFases(ag) {
    const card = $('#card-chart-fases');
    const id = 'chart-fases';

    if (filtros.fase !== 'TODOS') {
      card.classList.add('is-hidden');
      destruir(id);
      return;
    }
    card.classList.remove('is-hidden');
    if (!temChartJs()) return vazio(id, 'Chart.js indisponível.');

    const f = ag.porFase;
    const totalGeral = f.PATEC.eng + f.PATEC.forn + f.PATEC.cli + (f.PATEC.bloq || 0) +
      f.ADF.eng + f.ADF.forn + f.ADF.cli + (f.ADF.bloq || 0);
    if (!totalGeral) return vazio(id, 'Sem tempo apurado nas duas fases.');

    const canvas = limparVazio(id);
    destruir(id);
    const p = APP.CONFIG.paleta();
    const borda = { left: 1, right: 1, top: 0, bottom: 0 };
    const rotulos = [
      'PATEC (' + f.PATEC.rodadas + (f.PATEC.rodadas === 1 ? ' rodada)' : ' rodadas)'),
      'ADF (' + f.ADF.rodadas + (f.ADF.rodadas === 1 ? ' rodada)' : ' rodadas)')
    ];

    charts[id] = new global.Chart(canvas, {
      type: 'bar',
      data: {
        labels: rotulos,
        datasets: [
          {
            label: 'Engenharia', data: [f.PATEC.eng, f.ADF.eng],
            backgroundColor: p.eng, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: { topLeft: 4, bottomLeft: 4 }
          },
          {
            label: 'Fornecedor', data: [f.PATEC.forn, f.ADF.forn],
            backgroundColor: p.forn, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: 0
          },
          {
            label: 'Cliente', data: [f.PATEC.cli, f.ADF.cli],
            backgroundColor: p.cli, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: 0
          },
          {
            label: APP.CONFIG.ROTULO_BLOQUEIO, data: [f.PATEC.bloq || 0, f.ADF.bloq || 0],
            backgroundColor: p.bloq, borderColor: p.superficie, borderWidth: borda,
            borderSkipped: false, borderRadius: { topRight: 4, bottomRight: 4 }
          }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        barPercentage: 0.5,
        categoryPercentage: 0.8,
        interaction: { mode: 'index', intersect: false },
        scales: eixos(p, { stacked: true, tituloX: D.unidade() + ' acumulados' }),
        plugins: {
          legend: {
            position: 'top', align: 'start',
            labels: {
              color: p.tintaFraca, boxWidth: 9, boxHeight: 9, usePointStyle: true,
              pointStyle: 'circle', padding: 16, font: { size: 11.5 }
            }
          },
          tooltip: Object.assign(tooltipPadrao(p), {
            callbacks: {
              label: (ctx) => '  ' + ctx.dataset.label + ': ' + UI.num(ctx.parsed.x, 0) + ' dias',
              footer: (itens) => 'Total: ' + UI.num(itens.reduce((s, i) => s + i.parsed.x, 0), 0) + ' dias'
            },
            footerColor: p.tintaFraca,
            footerFont: { size: 11, weight: '500' }
          })
        }
      }
    });
  }

  /* =====================================================================
   * Detalhamento da Engenharia por disciplina (drill-down da rosca)
   * =================================================================== */

  let editorDrill = null;
  let periodoSelecionado = null;
  let filtroPeriodosDisc = 'TODOS';   // 'TODOS' | 'PENDENTES'

  function escopoAtual() {
    const visao = APP.Engine.processar(APP.Store.cache());
    const escopo = filtrar(visao);
    return {
      escopo: escopo,
      ag: APP.Engine.agregar(escopo.registros, escopo.cadeias, escopo.ciclos)
    };
  }

  function abrirDrillEngenharia() {
    UI.abrirModal('modal-disciplinas');
    renderDrill();
  }

  function renderDrill() {
    const { ag } = escopoAtual();
    const d = ag.disciplinas;

    const partes = [];
    if (filtros.fase !== 'TODOS') partes.push(filtros.fase);
    if (filtros.cliente) partes.push(filtros.cliente);
    if (filtros.projeto) partes.push(filtros.projeto);
    if (filtros.equipamento_tag) partes.push(filtros.equipamento_tag);
    if (filtros.fornecedor) partes.push(filtros.fornecedor);
    $('#disc-subtitulo').textContent = partes.length
      ? 'Filtro: ' + partes.join(' · ')
      : 'Todos os registros';

    /* KPIs */
    const distribuido = d.totalEngenharia - d.naoAlocado;
    const pct = d.totalEngenharia > 0 ? Math.round((distribuido / d.totalEngenharia) * 100) : 0;
    $('#disc-kpis').innerHTML =
      '<div class="disc-kpi"><span>Total com a Engenharia</span><strong>' +
        UI.num(d.totalEngenharia, 0) + '</strong><small>' + D.unidade() + '</small></div>' +
      '<div class="disc-kpi"><span>Distribuído</span><strong>' + UI.num(distribuido, 0) +
        '</strong><small>' + pct + '% do total</small></div>' +
      '<div class="disc-kpi' + (d.naoAlocado > 0 ? ' is-pendente' : '') +
        '"><span>Não alocado</span><strong>' + UI.num(d.naoAlocado, 0) +
        '</strong><small>' + d.pendentes + ' período(s) pendente(s)</small>' +
        (d.naoAlocado > 0
          ? '<button type="button" class="btn btn--secondary btn--sm disc-ver-pendentes">' +
            'Ver de onde vêm</button>'
          : '') + '</div>' +
      '<div class="disc-kpi"><span>Disciplinas</span><strong>' + d.itens.length +
        '</strong><small>distintas no filtro</small></div>';

    const btnPend = $('#disc-kpis .disc-ver-pendentes');
    if (btnPend) btnPend.addEventListener('click', () => mostrarPendentes());

    renderChartDisciplinas(d);
    renderListaPeriodos(d.periodos);
    limparEditor();
  }

  /**
   * Leva o usuário direto aos períodos que originam o saldo "Não alocado".
   * Acionado pelo clique na barra cinza do gráfico e pelo botão do cartão.
   */
  function mostrarPendentes() {
    filtroPeriodosDisc = 'PENDENTES';
    UI.setSegmented('#disc-filtro', 'filtro', 'PENDENTES');
    renderListaPeriodos(escopoAtual().ag.disciplinas.periodos);
    const wrap = $('.disc-tabela-wrap');
    if (wrap) {
      wrap.scrollTop = 0;
      wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
      wrap.classList.add('is-destacado');
      setTimeout(() => wrap.classList.remove('is-destacado'), 1400);
    }
  }

  function renderChartDisciplinas(d) {
    const id = 'chart-disciplinas';
    if (!temChartJs()) return vazio(id, 'Chart.js indisponível.');
    if (!d.totalEngenharia) {
      return vazio(id, 'Nenhum tempo de Engenharia apurado no filtro atual.');
    }

    const canvas = limparVazio(id);
    destruir(id);
    const p = APP.CONFIG.paleta();

    /* Barras ordenadas em série única — não uma pizza dentro da pizza.
     * Com 5-8 disciplinas de tamanho parecido, setores ficam ilegíveis;
     * barras respondem "quem consome meu tempo" na hora. Série única = uma
     * cor só (o azul da Engenharia, para amarrar com a fatia de origem).
     * O saldo não distribuído entra em cinza: é ausência de dado, não uma
     * disciplina — e vem rotulado, nunca só pela cor. */
    const itens = d.itens.slice();
    const rotulos = itens.map((x) => x.nome);
    const valores = itens.map((x) => x.dias);
    const cores = itens.map(() => p.eng);
    if (d.naoAlocado > 0) {
      rotulos.push(APP.CONFIG.DISCIPLINA_NAO_ALOCADO);
      valores.push(d.naoAlocado);
      cores.push(p.tintaFraca);
    }

    charts[id] = new global.Chart(canvas, {
      type: 'bar',
      data: {
        labels: rotulos,
        datasets: [{
          label: D.unidade() + ' de Engenharia',
          data: valores,
          backgroundColor: cores,
          borderRadius: { topRight: 4, bottomRight: 4 },
          borderSkipped: false
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        barPercentage: 0.7,
        categoryPercentage: 0.85,
        layout: { padding: { right: 44 } },
        scales: eixos(p, { tituloX: D.unidade() + ' consumidos' }),
        /* A barra "Não alocado" leva direto aos períodos que a originaram. */
        onClick: (ev, elementos) => {
          if (!elementos.length) return;
          if (rotulos[elementos[0].index] === APP.CONFIG.DISCIPLINA_NAO_ALOCADO) {
            mostrarPendentes();
          }
        },
        onHover: (ev, elementos) => {
          const ehNaoAlocado = elementos.length &&
            rotulos[elementos[0].index] === APP.CONFIG.DISCIPLINA_NAO_ALOCADO;
          ev.native.target.style.cursor = ehNaoAlocado ? 'pointer' : 'default';
        },
        plugins: {
          legend: { display: false },
          tooltip: Object.assign(tooltipPadrao(p), {
            callbacks: {
              label: (ctx) => '  ' + UI.num(ctx.parsed.x) + ' ' + D.unidade() +
                ' (' + Math.round((ctx.parsed.x / d.totalEngenharia) * 100) + '% da Engenharia)',
              afterLabel: (ctx) => rotulos[ctx.dataIndex] === APP.CONFIG.DISCIPLINA_NAO_ALOCADO
                ? 'Clique para ver os ' + d.pendentes + ' período(s) pendente(s)'
                : undefined
            }
          }),
          rotuloNaPonta: { ativo: true, cor: p.tintaFraca, fonte: FONTE }
        }
      },
      plugins: [rotuloNaPonta]
    });
  }

  function renderListaPeriodos(todos) {
    const tbody = $('#disc-periodos');
    const vazioBox = $('#disc-vazio');
    const periodos = filtroPeriodosDisc === 'PENDENTES'
      ? todos.filter((r) => r._disciplinasNaoAlocado > 0)
      : todos;

    if (!periodos.length) {
      tbody.innerHTML = '';
      vazioBox.classList.remove('is-hidden');
      vazioBox.querySelector('p').textContent = filtroPeriodosDisc === 'PENDENTES'
        ? 'Nenhum período pendente — tudo distribuído neste filtro.'
        : 'Nenhum período com a Engenharia no filtro atual.';
      return;
    }
    vazioBox.classList.add('is-hidden');

    tbody.innerHTML = periodos.map((r) => {
      const completo = r._disciplinasNaoAlocado === 0;
      const chip = completo
        ? '<span class="chip chip--ok">Completo</span>'
        : '<span class="chip chip--warn">Faltam ' + UI.num(r._disciplinasNaoAlocado) + ' d</span>';
      const nomes = Object.keys(r.disciplinas || {});
      return '<tr data-id="' + esc(r.id_unico) + '"' +
        (periodoSelecionado === r.id_unico ? ' class="is-selecionada"' : '') + '>' +
        '<td class="cel-strong">' + esc(r.equipamento_tag) + '</td>' +
        '<td>' + esc(r.rodada_revisao) + '</td>' +
        '<td>' + D.toBR(r.data_recebimento) + ' a ' + D.toBR(r.data_envio) + '</td>' +
        '<td class="num">' + UI.num(r._slaEngenharia, 0) + '</td>' +
        '<td>' + chip + (nomes.length
          ? ' <small class="muted">' + esc(nomes.join(', ')) + '</small>' : '') + '</td>' +
      '</tr>';
    }).join('');
  }

  function limparEditor() {
    periodoSelecionado = null;
    $('#disc-editor').classList.add('is-hidden');
    $('#disc-editor-acoes').classList.add('is-hidden');
    $('#disc-editor-titulo').textContent = 'Selecione um período';
    $('#disc-editor-sub').textContent =
      'A lista ao lado mostra todos os períodos que creditam tempo à Engenharia. ' +
      'Escolha um para ratear os dias entre as disciplinas.';
  }

  function selecionarPeriodo(id) {
    const r = APP.Engine.processar(APP.Store.cache()).registros
      .find((x) => x.id_unico === id);
    if (!r) return;

    periodoSelecionado = id;
    $('#disc-editor-titulo').textContent = r.equipamento_tag + ' · ' + r.rodada_revisao;
    $('#disc-editor-sub').textContent =
      D.toBR(r.data_recebimento) + ' a ' + D.toBR(r.data_envio) + ' · ' +
      UI.num(r._slaEngenharia, 0) + ' ' + D.unidade() + ' com a Engenharia';

    if (!editorDrill) {
      editorDrill = APP.Disciplinas.criar($('#disc-editor'), {});
    }
    editorDrill.definir(r.disciplinas || {}, r._slaEngenharia, true);

    $('#disc-editor').classList.remove('is-hidden');
    $('#disc-editor-acoes').classList.remove('is-hidden');
    renderListaPeriodos(escopoAtual().ag.disciplinas.periodos);
  }

  async function salvarDisciplinas() {
    if (!periodoSelecionado || !editorDrill) return;
    if (editorDrill.excedido()) {
      UI.toast('Distribuição inválida',
        'A soma das disciplinas ultrapassa os dias de Engenharia do período.', 'erro');
      return;
    }
    try {
      const valores = editorDrill.valores();
      await APP.Store.atualizar(periodoSelecionado, { disciplinas: valores });

      /* O rateio é do período, e em ADF o período é da REMESSA inteira —
         então ele vale igual para todos os documentos do envelope. Propagar
         mantém os irmãos coerentes: se o portador do tempo mudar (por exclusão
         ou renomeação de documento), o rateio continua o mesmo. */
      const irmaos = irmaosDaRemessa(periodoSelecionado);
      for (const outro of irmaos) {
        try {
          await APP.Store.atualizar(outro.id_unico, { disciplinas: valores });
        } catch (e) { /* irmão que não aceita disciplinas: ignora */ }
      }

      UI.toast('Distribuição salva',
        irmaos.length
          ? 'Aplicada aos ' + (irmaos.length + 1) + ' documentos desta remessa.'
          : null, 'ok', 2600);
      renderDrill();
      render();
    } catch (e) {
      const msg = e && e.erros ? e.erros.join(' ') : e.message;
      UI.toast('Não foi possível salvar', msg, 'erro');
    }
  }

  /** Outros registros da mesma remessa de ADF (mesmo envelope). */
  function irmaosDaRemessa(id) {
    const r = APP.Store.obter(id);
    if (!r || r.fase !== 'ADF') return [];
    const chave = APP.Engine.chaveRemessa(r);
    return APP.Store.cache().filter((x) =>
      x.id_unico !== id && x.fase === 'ADF' && APP.Engine.chaveRemessa(x) === chave);
  }

  /* =====================================================================
   * Rodada corrente — prazo de resposta (nosso) e de cobrança (fornecedor)
   * =================================================================== */

  let filtroRodada = 'TODOS';

  const CLASSE_RODADA = {
    'atrasado': 'chip--danger',
    'atencao': 'chip--warn',
    'no-prazo': 'chip--ok',
    'sem-prazo': 'chip--cli',
    'indefinido': 'chip--muted'
  };

  function textoPrazoRodada(a) {
    if (a.situacao === 'sem-prazo') return 'Sem prazo de rodada';
    if (a.diasRestantes === null) return 'Sem data de referência';
    if (a.diasRestantes < 0) return 'Atrasado há ' + D.fmtDias(a.diasAtraso);
    if (a.diasRestantes === 0) return 'Vence hoje';
    return 'Faltam ' + D.fmtDias(a.diasRestantes);
  }

  /* Cabeçalhos das duas leituras da mesma lista de trabalho. */
  const CABECALHO_RODADA =
    '<th>Fase</th><th>Equipamento</th><th>Fornecedor</th><th>Rev.</th>' +
    '<th>Com quem está</th><th>Desde</th><th>Prazo</th>' +
    '<th class="num">Dias</th><th>Ação</th>';

  const CABECALHO_DOCS =
    '<th>Documento</th><th>Equipamento</th><th>Revisão</th>' +
    '<th>Status do documento</th><th>Com quem está</th><th>Desde</th><th>Prazo</th>' +
    '<th class="num">Dias</th><th>Situação</th>';

  /** Seletor do ciclo de vida — é aqui que se aprova e se certifica. */
  function selectCicloDoc(a) {
    /* O escopo viaja no próprio elemento: um documento que ainda não está na
       Lista precisa dele para ser incluído na hora da aprovação. */
    return '<select class="doc-status"' +
      ' data-doc-tipo="' + esc(a.tipo_documento) + '"' +
      ' data-doc-id="' + esc(a.idLD || '') + '"' +
      ' data-doc-cliente="' + esc(a.cliente) + '"' +
      ' data-doc-projeto="' + esc(a.projeto) + '"' +
      ' data-doc-equipamento="' + esc(a.equipamento_tag) + '"' +
      ' data-doc-fornecedor="' + esc(a.fornecedor) + '"' +
      ' title="Ciclo de vida do documento. Não confundir com o responsável do período, que mede tempo.">' +
      APP.ListaDocs.STATUS_LD_LISTA.map((s) =>
        '<option value="' + esc(s.valor) + '"' +
        (s.valor === a.statusLD ? ' selected' : '') + '>' + esc(s.rotulo) + '</option>'
      ).join('') + '</select>';
  }

  /**
   * ADF: a lista de trabalho é a LISTA DE DOCUMENTOS.
   *
   * Em PATEC a pergunta é "quais processos estão parados". Em ADF ela é outra:
   * "de tudo o que o fornecedor tem para entregar, o que já veio, em que
   * revisão está cada um, com quem está e o que ainda nem foi emitido". A
   * segunda pergunta só se responde cruzando o registrado com o PLANEJADO —
   * é para isso que a Lista de Documentos existe.
   */
  function renderDocumentosADF(ag, escopo) {
    const cons = APP.ListaDocs.consolidar(escopo.cadeias, ag.acoesRodada, itensLDNoFiltro());
    const r = cons.resumo;

    $('#rodada-resumo').innerHTML =
      '<span class="chip ' + (r.atrasados ? 'chip--danger' : 'chip--muted') + '">' +
        r.atrasados + ' atrasado(s)</span>' +
      '<span class="chip ' + (r.naoEnviados ? 'chip--warn' : 'chip--muted') + '">' +
        r.naoEnviados + ' não enviado(s)</span>' +
      '<span class="chip chip--eng">' + r.comEngenharia + ' com a Engenharia</span>' +
      '<span class="chip chip--forn">' + r.comFornecedor + ' com o Fornecedor</span>' +
      (r.comCliente ? '<span class="chip chip--cli">' + r.comCliente + ' com cliente</span>' : '') +
      (r.certificando ? '<span class="chip chip--forn">' + r.certificando + ' certificando</span>' : '') +
      '<span class="chip chip--ok">' + r.certificados + ' certificado(s)</span>';

    /* Barra de progresso do escopo: quanto da LD já está aprovado. */
    /* Barra de progresso do escopo: só APROVADO conta como avanço.
     *
     * Havia aqui um "N já emitidos", contando os documentos que tinham ao
     * menos um período registrado. Estava errado no vocabulário do processo:
     * um documento só está emitido quando o ciclo dele terminou. Um desenho na
     * REV 0 em análise não foi emitido — ele está tramitando. A informação de
     * quem está com o quê já está nos chips logo acima. */
    const barra = $('#ld-progresso');
    if (r.total) {
      const pct = r.percentualCertificado;
      barra.classList.remove('is-hidden');
      barra.innerHTML =
        '<div class="ld-progresso__barra" role="img" aria-label="' + pct + '% certificado">' +
          '<span class="ld-progresso__aprovado" style="width:' + pct + '%"></span>' +
        '</div>' +
        '<span class="ld-progresso__texto muted small">' +
          r.certificados + ' de ' + r.total + ' documentos certificados (' + pct + '%)' +
          (r.certificando ? ' · ' + r.certificando + ' em certificação' : '') +
          (r.foraDaLD
            ? ' · <b>' + r.foraDaLD + '</b> fora da Lista de Documentos'
            : '') +
          (r.cancelados
            ? ' · ' + r.cancelados + ' cancelado(s), fora da conta'
            : '') +
        '</span>';
    } else {
      barra.classList.add('is-hidden');
      barra.innerHTML = '';
    }

    $('#rodada-head').innerHTML = CABECALHO_DOCS;

    let lista = cons.itens;
    if (filtroRodada === 'responder') lista = lista.filter((a) => a.tipo === 'responder');
    else if (filtroRodada === 'cobrar') lista = lista.filter((a) => a.tipo === 'cobrar');
    else if (filtroRodada === 'atrasado') lista = lista.filter((a) => a.situacao === 'atrasado');
    else if (filtroRodada === 'nao-enviado') lista = lista.filter((a) => !a.enviado);
    else if (filtroRodada === 'certificando') lista = lista.filter((a) => a.emCertificacao);
    else if (filtroRodada === 'certificado') lista = lista.filter((a) => a.certificado);

    const tbody = $('#rodada-body');
    const vazioBox = $('#rodada-vazio');

    if (!lista.length) {
      tbody.innerHTML = '';
      vazioBox.classList.remove('is-hidden');
      vazioBox.querySelector('p').textContent = cons.itens.length
        ? 'Nada nesta categoria no filtro atual.'
        : 'Nenhum documento de ADF no filtro atual. Cadastre a Lista de Documentos ' +
          'para acompanhar o que ainda não foi enviado.';
      return;
    }
    vazioBox.classList.add('is-hidden');

    tbody.innerHTML = lista.map((a) => {
      const cls = CLASSE_DOC[a.situacao] || 'chip--muted';
      const clique = a.id ? ' data-id="' + esc(a.id) + '"' : '';

      return '<tr' + clique + ' class="' +
        (a.situacao === 'atrasado' ? 'is-atrasado ' : '') +
        (a.cancelado ? 'is-cancelado ' : '') +
        (a.enviado ? '' : 'is-nao-enviado') + '">' +
        '<td class="cel-strong">' +
          (a.numeracao ? '<code class="doc-codigo">' + esc(a.numeracao) + '</code> ' : '') +
          esc(a.tipo_documento) +
          (a.foraDaLD
            ? '<br><span class="chip chip--warn chip--mini" title="Existe registro deste documento, mas ele não consta da Lista de Documentos">fora da LD</span>'
            : '') + '</td>' +
        '<td>' + esc(a.equipamento_tag) +
          '<br><small class="muted">' + esc(a.fornecedor) + '</small></td>' +
        '<td>' + (a.enviado
          ? '<strong>' + esc(a.revisaoAtual) + '</strong>' +
            '<br><small class="muted">' + a.qtdRodadas +
            (a.qtdRodadas === 1 ? ' período' : ' períodos') +
            /* Em qual guia esta revisão chegou — a pergunta que a GRD existe
               para responder quando se olha um documento isolado. */
            (a.grdAtual ? ' · ' + esc(a.grdAtual) : '') + '</small>'
          : '<span class="cel-vazio">—</span>' +
            (a.revisao_prevista
              ? '<br><small class="muted">prevista ' + esc(a.revisao_prevista) + '</small>'
              : '')) + '</td>' +
        '<td>' + selectCicloDoc(a) + '</td>' +
        '<td>' + (a.cancelado
          ? '<span class="chip chip--muted">Cancelado</span>'
          : (a.certificado
            ? '<span class="chip chip--ok">Encerrado</span>'
            : (a.enviado
              ? UI.chipStatus(a.responsavel) +
                (a.emCertificacao
                  ? '<br><small class="muted">certificando</small>' : '')
              : '<span class="chip chip--muted">Não enviado</span>'))) + '</td>' +
        '<td>' + (a.desde ? D.toBR(a.desde) : '<span class="cel-vazio">—</span>') +
          (a.origem
            ? '<br><small class="muted">' + (a.origem === 'sem-data'
              ? 'rodada sem data'
              : a.origem === 'apos-devolucao'
              ? 'devolvido por ' + esc(String(a.statusPeriodoAnterior || '')
                .replace('Com ', '').replace('Aguardando ', '') || 'quem estava com ele')
              : 'período em aberto') + '</small>'
            : '') + '</td>' +
        '<td>' + (a.dataLimite
          ? '<strong>' + D.toBR(a.dataLimite) + '</strong>' +
            '<br><small class="muted">' + a.prazoDias + ' dias corridos</small>'
          : '<span class="cel-vazio">—</span>') + '</td>' +
        '<td class="num">' + (a.diasNoPeriodo === null || a.diasNoPeriodo === undefined
          ? '—' : a.diasNoPeriodo) + '</td>' +
        '<td><span class="chip ' + cls + '">' + esc(textoSituacaoDoc(a)) + '</span></td>' +
      '</tr>';
    }).join('');
  }

  /**
   * Grava o ciclo de vida de um documento.
   *
   * Um documento que ainda não está na Lista é INCLUÍDO nela na hora: o
   * ciclo de vida mora na LD, então marcá-lo aprovado sem uma linha lá não
   * teria onde ser guardado. Quem aprova não deveria precisar saber disso.
   */
  async function definirCicloDocumento(sel) {
    const d = sel.dataset;
    try {
      if (d.docId) {
        await APP.ListaDocs.atualizar(d.docId, { status: sel.value });
      } else {
        await APP.ListaDocs.adicionarVarios({
          cliente: d.docCliente,
          projeto: d.docProjeto,
          equipamento_tag: d.docEquipamento,
          fornecedor: d.docFornecedor
        }, [{ tipo_documento: d.docTipo, status: sel.value }]);
      }
      const rotulo = (APP.ListaDocs.STATUS_LD_LISTA
        .find((s) => s.valor === sel.value) || {}).rotulo || sel.value;
      UI.toast(d.docTipo, rotulo, 'ok', 2600);
      render();
    } catch (e) {
      UI.toast('Não foi possível salvar', e.message, 'erro');
      render();
    }
  }

  /** Itens da LD dentro dos filtros globais do dashboard. */
  function itensLDNoFiltro() {
    return APP.ListaDocs.cache().filter((i) => {
      if (filtros.cliente && i.cliente !== filtros.cliente) return false;
      if (filtros.projeto && i.projeto !== filtros.projeto) return false;
      if (filtros.equipamento_tag && i.equipamento_tag !== filtros.equipamento_tag) return false;
      if (filtros.fornecedor && i.fornecedor !== filtros.fornecedor) return false;
      return true;
    });
  }

  const CLASSE_DOC = {
    'atrasado': 'chip--danger',
    'atencao': 'chip--warn',
    'no-prazo': 'chip--ok',
    'sem-prazo': 'chip--cli',
    'certificando': 'chip--forn',
    'nao-enviado': 'chip--muted',
    'certificado': 'chip--ok',
    'cancelado': 'chip--muted'
  };

  function textoSituacaoDoc(a) {
    if (a.cancelado) return 'Cancelado — fora do escopo';
    if (a.certificado) return 'Certificado';
    /* Sem prazo de rodada: certificado não é ida-e-volta de comentários. */
    if (a.emCertificacao) {
      return a.diasNoPeriodo
        ? 'Aguardando certificação há ' + D.fmtDias(a.diasNoPeriodo)
        : 'Aguardando certificação';
    }
    if (!a.enviado) return a.acao;
    if (a.origem === 'sem-data') return a.acao + ' · sem prazo';
    if (a.situacao === 'sem-prazo') return a.acao;
    if (a.diasRestantes === null) return 'Sem data de referência';
    if (a.diasRestantes < 0) return a.acao + ' · atrasado há ' + D.fmtDias(a.diasAtraso);
    if (a.diasRestantes === 0) return a.acao + ' · vence hoje';
    return a.acao + ' · faltam ' + D.fmtDias(a.diasRestantes);
  }

  function renderRodada(ag, escopo) {
    /* A leitura de ADF é por documento e inclui o que ainda não veio. */
    if (filtros.fase === 'ADF') {
      $('#card-gargalos').classList.add('is-adf');
      $('#gargalos-titulo').textContent = 'Controle da Documentação — Lista de Documentos, Revisão e Prazo';
      $('#gargalos-desc').innerHTML =
        'Cada documento da Lista, <strong>onde ele está agora</strong> e até quando agir. ' +
        'Inclui o que ainda <strong>não foi emitido</strong>. O prazo corre a partir da ' +
        'última devolução. Situação corrente — não entra no SLA.';
      return renderDocumentosADF(ag, escopo);
    }

    $('#card-gargalos').classList.remove('is-adf');
    /* Sair da ADF com um filtro que só existe lá deixaria o botão ativo
       escondido e a lista sem filtro nenhum — sem nada na tela explicando. */
    if (filtroRodada === 'nao-enviado' || filtroRodada === 'certificando' ||
        filtroRodada === 'certificado') {
      filtroRodada = 'TODOS';
      UI.setSegmented('#rodada-toggle', 'acao', 'TODOS');
    }
    $('#gargalos-titulo').textContent = 'Gargalos Atuais — Prazo de Resposta e Cobrança';
    $('#gargalos-desc').innerHTML =
      'Onde cada documento está <strong>agora</strong> e até quando agir. ' +
      'O prazo corre a partir da última devolução. Situação corrente — não entra no SLA.';
    $('#ld-progresso').classList.add('is-hidden');
    $('#rodada-head').innerHTML = CABECALHO_RODADA;

    const tbody = $('#rodada-body');
    const vazioBox = $('#rodada-vazio');
    const r = ag.resumoRodada;

    $('#rodada-resumo').innerHTML =
      '<span class="chip ' + (r.atrasados ? 'chip--danger' : 'chip--muted') + '">' +
        r.atrasados + ' atrasado(s)</span>' +
      '<span class="chip ' + (r.atencao ? 'chip--warn' : 'chip--muted') + '">' +
        r.atencao + ' em atenção</span>' +
      '<span class="chip chip--eng">' + r.responder + ' a responder</span>' +
      '<span class="chip chip--forn">' + r.cobrar + ' a cobrar</span>' +
      (r.cliente ? '<span class="chip chip--cli">' + r.cliente + ' com cliente</span>' : '');

    let lista = ag.acoesRodada;
    if (filtroRodada === 'responder') lista = lista.filter((a) => a.tipo === 'responder');
    else if (filtroRodada === 'cobrar') lista = lista.filter((a) => a.tipo === 'cobrar');
    else if (filtroRodada === 'atrasado') lista = lista.filter((a) => a.situacao === 'atrasado');

    if (!lista.length) {
      tbody.innerHTML = '';
      vazioBox.classList.remove('is-hidden');
      vazioBox.querySelector('p').textContent = filtroRodada === 'TODOS'
        ? 'Nenhum processo em andamento no filtro atual.'
        : 'Nada nesta categoria no filtro atual.';
      return;
    }
    vazioBox.classList.add('is-hidden');

    tbody.innerHTML = lista.map((a) => {
      const cls = CLASSE_RODADA[a.situacao] || 'chip--muted';
      const acaoIcone = a.tipo === 'responder'
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17l-5-5 5-5"></path><path d="M20 18v-2a4 4 0 0 0-4-4H4"></path></svg>'
        : (a.tipo === 'cobrar'
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.7 21a2 2 0 0 1-3.4 0"></path></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z"></path></svg>');

      return '<tr data-id="' + esc(a.id) + '" class="' +
        (a.situacao === 'atrasado' ? 'is-atrasado' : '') + '">' +
        '<td>' + UI.chipFase(a.fase) + '</td>' +
        '<td class="cel-strong">' + esc(a.equipamento_tag) + '</td>' +
        '<td>' + esc(a.fornecedor) +
          (a.tipo_documento ? '<br><small class="muted">' + esc(a.tipo_documento) + '</small>' : '') + '</td>' +
        '<td>' + esc(a.rodada_revisao) + '</td>' +
        '<td>' + UI.chipStatus(a.responsavel) + '</td>' +
        /* Deixa explícito POR QUE a responsabilidade é de quem é — foi
           justamente aqui que o conceito antigo confundia. */
        '<td>' + (a.desde ? D.toBR(a.desde) : '—') +
          '<br><small class="muted">' + (a.origem === 'sem-data'
            ? 'rodada sem data'
            : a.origem === 'apos-devolucao'
            ? 'devolvido por ' + esc(a.statusPeriodoAnterior.replace('Com ', '').replace('Aguardando ', ''))
            : 'período em aberto') + '</small></td>' +
        '<td>' + (a.dataLimite
          ? '<strong>' + D.toBR(a.dataLimite) + '</strong>' +
            '<br><small class="muted">' + a.prazoDias + ' dias corridos</small>'
          : '<span class="cel-vazio">—</span>') + '</td>' +
        '<td class="num">' + (a.diasNoPeriodo === null || a.diasNoPeriodo === undefined
          ? '—' : a.diasNoPeriodo) + '</td>' +
        '<td><span class="rodada-acao rodada-acao--' + a.tipo + '">' + acaoIcone +
          esc(a.acao) + '</span><br><span class="chip ' + cls + '">' +
          esc(textoPrazoRodada(a)) + '</span></td>' +
      '</tr>';
    }).join('');
  }

  /* =====================================================================
   * Lista de Documentos (ADF) — cadastro do escopo combinado
   *
   * Este modal é o único lugar que ESCREVE na LD. Ele não toca em nenhum
   * registro: cadastrar, corrigir ou apagar documentos aqui não altera um
   * único dia de SLA — só muda o que o painel espera encontrar.
   * =================================================================== */

  function escopoLD() {
    const v = (sel) => $(sel).value.trim().toUpperCase();
    return {
      cliente: v('#ld-cliente'),
      projeto: v('#ld-projeto'),
      equipamento_tag: v('#ld-equipamento'),
      fornecedor: v('#ld-fornecedor')
    };
  }

  function escopoLDCompleto() {
    const e = escopoLD();
    return !!(e.cliente && e.projeto && e.equipamento_tag && e.fornecedor);
  }

  /* Valor especial do seletor: mostra os documentos de TODAS as listas.
     É o padrão quando não há um pacote óbvio a abrir — sem ele, quem entrasse
     pelo dashboard com os filtros vazios veria uma tela vazia e concluiria que
     a lista não existe. */
  const LD_TODAS = '__TODAS__';

  function preencherEscoposLD() {
    const sel = $('#ld-escopo');
    const anterior = sel.value;
    const escopos = APP.ListaDocs.escopos();
    const totalDocs = APP.ListaDocs.cache().length;

    sel.innerHTML = '';
    if (escopos.length) {
      sel.appendChild(el('option', {
        value: LD_TODAS,
        text: 'Todas as listas (' + totalDocs +
          (totalDocs === 1 ? ' documento' : ' documentos') + ')'
      }));
    }
    escopos.forEach((e) => {
      sel.appendChild(el('option', {
        value: e.chave,
        text: e.rotulo + '  (' + e.qtd + (e.qtd === 1 ? ' documento)' : ' documentos)')
      }));
    });
    sel.appendChild(el('option', { value: '', text: '— Nova lista —' }));

    sel.value = anterior;
    if (sel.value !== anterior) sel.value = escopos.length ? LD_TODAS : '';
  }

  /** true quando o seletor está em "todas as listas". */
  function vendoTodasLD() {
    return $('#ld-escopo').value === LD_TODAS;
  }

  /**
   * Situação de cada documento — a mesma consolidação do painel, calculada
   * sobre a base inteira (o escopo do modal pode não coincidir com os filtros
   * do dashboard).
   *
   * @param {string|null} chave  escopo, ou null para todas as listas
   */
  function consolidarEscopoLD(chave) {
    const visao = APP.Engine.processar(APP.Store.cache());
    const ag = APP.Engine.agregar(visao.registros, visao.cadeias, visao.ciclos);
    const itens = chave ? APP.ListaDocs.porEscopo(chave) : APP.ListaDocs.listar();
    const cons = APP.ListaDocs.consolidar(visao.cadeias, ag.acoesRodada, itens);
    /* Sem escopo definido só interessam os itens que ESTÃO na lista: os "fora
       da LD" de todos os pacotes do sistema seriam ruído aqui. */
    return chave
      ? cons.itens.filter((i) => i.chaveEscopo === chave)
      : cons.itens.filter((i) => i.planejado);
  }

  function selectStatusLD(i) {
    return '<select class="ld-inline ld-inline--status" data-ld-campo="status" data-ld-id="' +
      esc(i.idLD) + '">' +
      APP.ListaDocs.STATUS_LD_LISTA.map((s) =>
        '<option value="' + esc(s.valor) + '"' +
        (s.valor === i.statusLD ? ' selected' : '') + '>' + esc(s.rotulo) + '</option>'
      ).join('') + '</select>';
  }

  function situacaoLD(i) {
    if (i.cancelado) return '<span class="chip chip--muted">Fora do escopo</span>';
    if (i.aprovado) return '<span class="chip chip--ok">Aprovado na ' + esc(i.revisaoAtual) + '</span>';
    if (i.enviado) {
      return UI.chipStatus(i.responsavel) +
        ' <span class="muted small">na ' + esc(i.revisaoAtual) + '</span>';
    }
    return '<span class="chip chip--muted">Não enviado</span>';
  }

  function renderListaLD() {
    const tbody = $('#ld-body');
    const vazioBox = $('#ld-vazio');
    const todas = vendoTodasLD();
    const completo = escopoLDCompleto();
    const chave = todas ? null : (completo ? APP.ListaDocs.chaveEscopo(escopoLD()) : null);
    const itens = (todas || completo) ? consolidarEscopoLD(chave) : [];
    const planejados = itens.filter((i) => i.planejado);

    /* Em "todas as listas" não há pacote definido para receber documentos
       novos nem para excluir — as ações de escopo saem de cena. */
    $('#wrap-ld-novo').classList.toggle('is-hidden', todas || !completo);
    $('#ld-limpar').classList.toggle('is-hidden', todas || !planejados.length);
    $('#ld-registrar').classList.toggle('is-hidden', todas || !completo);
    $('#ld-head').innerHTML =
      (todas ? '<th>Pacote</th>' : '') +
      '<th>Numeração</th><th>Documento</th><th>Revisão</th>' +
      '<th>Status</th><th>Situação</th><th class="col-acoes">Ações</th>';

    $('#ld-contagem').textContent = (todas || completo)
      ? '· ' + planejados.length + (planejados.length === 1 ? ' documento' : ' documentos')
      : '';

    if (!itens.length) {
      tbody.innerHTML = '';
      vazioBox.classList.remove('is-hidden');
      vazioBox.querySelector('p').textContent = (todas || completo)
        ? 'Nenhum documento nesta lista ainda. Inclua o primeiro acima.'
        : 'Escolha uma lista existente ou preencha cliente, projeto, equipamento e fornecedor.';
      return;
    }
    vazioBox.classList.add('is-hidden');

    tbody.innerHTML = itens.map((i) => {
      const acoes = i.planejado
        ? '<button type="button" class="act-excluir" title="Remover da lista" data-ld-remover="' +
            esc(i.idLD) + '">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path></svg>' +
          '</button>'
        : '<button type="button" class="btn btn--ghost btn--sm" data-ld-incluir="' +
            esc(i.tipo_documento) + '">Incluir na lista</button>';

      const inline = (campo, valor, extra) =>
        '<input type="text" class="ld-inline' + (extra || '') +
        '" data-ld-campo="' + campo + '" data-ld-id="' + esc(i.idLD) +
        '" value="' + esc(valor) + '" placeholder="—">';

      return '<tr class="' + (i.planejado ? '' : 'is-fora-ld') +
          (i.cancelado ? ' is-cancelado' : '') + '">' +
        (todas ? '<td class="muted small">' + esc(i.equipamento_tag) + ' · ' +
          esc(i.fornecedor) + '</td>' : '') +
        '<td>' + (i.planejado
          ? inline('numeracao', i.numeracao)
          : '<span class="cel-vazio">—</span>') + '</td>' +
        '<td class="cel-strong">' + (i.planejado
          ? inline('tipo_documento', i.tipo_documento, ' ld-inline--doc')
          : esc(i.tipo_documento) +
            ' <span class="chip chip--warn chip--mini">fora da LD</span>') + '</td>' +
        '<td>' + (i.planejado
          ? '<input type="text" class="ld-inline ld-inline--rev" data-ld-campo="revisao_prevista"' +
            ' data-ld-id="' + esc(i.idLD) + '" value="' + esc(i.revisao_prevista) +
            '" list="dl-revisao" placeholder="—">'
          : '<span class="cel-vazio">—</span>') + '</td>' +
        '<td>' + (i.planejado ? selectStatusLD(i) : '<span class="cel-vazio">—</span>') + '</td>' +
        '<td>' + situacaoLD(i) + '</td>' +
        '<td class="col-acoes">' + acoes + '</td>' +
      '</tr>';
    }).join('');

    tbody.querySelectorAll('input.ld-inline').forEach((n) => UI.forcarUppercase(n));
  }

  /** Inclusão por campos — o caminho principal para montar a LD. */
  async function incluirDocumentoLD() {
    if (!escopoLDCompleto()) {
      UI.toast('Pacote incompleto',
        'Informe cliente, projeto, equipamento e fornecedor da lista.', 'erro');
      return;
    }
    const doc = {
      numeracao: $('#ld-numeracao').value,
      tipo_documento: $('#ld-documento').value,
      revisao_prevista: $('#ld-revisao').value,
      status: $('#ld-status').value
    };
    if (!doc.tipo_documento.trim()) {
      UI.toast('Documento em branco', 'Informe ao menos o nome do documento.', 'erro');
      $('#ld-documento').focus();
      return;
    }
    try {
      const r = await APP.ListaDocs.adicionarVarios(escopoLD(), [doc]);
      if (!r.adicionados.length) {
        UI.toast('Documento já está na lista',
          doc.tipo_documento.trim().toUpperCase(), 'warn', 2800);
        return;
      }
      /* Limpa e devolve o cursor ao início: a LD é digitada em série. */
      $('#ld-numeracao').value = '';
      $('#ld-documento').value = '';
      $('#ld-revisao').value = '';
      $('#ld-status').value = APP.ListaDocs.STATUS_LD.PARA_APROVACAO;
      preencherEscoposLD();
      $('#ld-escopo').value = APP.ListaDocs.chaveEscopo(escopoLD());
      renderListaLD();
      $('#ld-numeracao').focus();
      render();
    } catch (e) {
      UI.toast('Não foi possível incluir', e.message, 'erro');
    }
  }

  function previewColagem() {
    const texto = $('#ld-colar').value;
    const alvo = $('#ld-preview');
    if (!texto.trim()) { alvo.textContent = ''; return; }
    const r = APP.ListaDocs.parsear(texto);
    alvo.textContent = r.itens.length +
      (r.itens.length === 1 ? ' documento reconhecido' : ' documentos reconhecidos') +
      (r.ignoradas.length ? ' · ' + r.ignoradas.length + ' linha(s) não reconhecida(s)' : '');
  }

  async function adicionarNaLD() {
    if (!escopoLDCompleto()) {
      UI.toast('Pacote incompleto',
        'Informe cliente, projeto, equipamento e fornecedor da lista.', 'erro');
      return;
    }
    const texto = $('#ld-colar').value;
    const { itens, ignoradas } = APP.ListaDocs.parsear(texto);
    if (!itens.length) {
      UI.toast('Nada para adicionar',
        'Cole ao menos um documento, um por linha.', 'warn');
      return;
    }
    try {
      const r = await APP.ListaDocs.adicionarVarios(escopoLD(), itens);
      $('#ld-colar').value = '';
      previewColagem();
      preencherEscoposLD();
      $('#ld-escopo').value = APP.ListaDocs.chaveEscopo(escopoLD());
      renderListaLD();

      const detalhes = [];
      if (r.duplicados.length) detalhes.push(r.duplicados.length + ' já estavam na lista');
      if (ignoradas.length) detalhes.push(ignoradas.length + ' linha(s) não reconhecida(s)');
      UI.toast(
        r.adicionados.length + (r.adicionados.length === 1 ? ' documento adicionado' : ' documentos adicionados'),
        detalhes.join(' · ') || null,
        r.adicionados.length ? 'ok' : 'warn'
      );
      render();
    } catch (e) {
      UI.toast('Não foi possível salvar a lista', e.message, 'erro');
    }
  }

  /**
   * @param {object} [ctx]  escopo sugerido (vem do formulário ou dos filtros)
   *
   * Abrir sem escopo definido NÃO pode mostrar uma tela vazia: quem chega pelo
   * dashboard com os filtros limpos concluiria que a lista não existe. Sem um
   * pacote óbvio, cai em "todas as listas".
   */
  function abrirListaDocs(ctx) {
    const sugerido = ctx && ctx.cliente ? ctx : {
      cliente: filtros.cliente,
      projeto: filtros.projeto,
      equipamento_tag: filtros.equipamento_tag,
      fornecedor: filtros.fornecedor
    };
    const escopos = APP.ListaDocs.escopos();

    $('#ld-cliente').value = sugerido.cliente || '';
    $('#ld-projeto').value = sugerido.projeto || '';
    $('#ld-equipamento').value = sugerido.equipamento_tag || '';
    $('#ld-fornecedor').value = sugerido.fornecedor || '';
    $('#ld-colar').value = '';
    $('#ld-numeracao').value = '';
    $('#ld-documento').value = '';
    $('#ld-revisao').value = '';
    $('#ld-status').value = APP.ListaDocs.STATUS_LD.PARA_APROVACAO;
    previewColagem();
    preencherEscoposLD();

    if (escopoLDCompleto()) {
      $('#ld-escopo').value = APP.ListaDocs.chaveEscopo(escopoLD());
      /* Escopo novo, ainda sem lista: o seletor não tem essa opção. Fica em
         "nova lista" e os campos preenchidos são a identificação dela. */
      if (!$('#ld-escopo').value) $('#ld-escopo').value = '';
    } else if (escopos.length === 1) {
      /* Uma lista só: abrir direto nela poupa um clique e já mostra o dado. */
      selecionarEscopoLD(escopos[0].chave);
    } else if (escopos.length) {
      $('#ld-escopo').value = LD_TODAS;
    } else {
      $('#ld-escopo').value = '';
    }

    renderListaLD();
    UI.abrirModal('modal-ld');
  }

  function selecionarEscopoLD(chave) {
    const e = APP.ListaDocs.escopos().find((x) => x.chave === chave);
    $('#ld-escopo').value = chave;
    if (!e) return;
    $('#ld-cliente').value = e.cliente;
    $('#ld-projeto').value = e.projeto;
    $('#ld-equipamento').value = e.equipamento_tag;
    $('#ld-fornecedor').value = e.fornecedor;
  }

  function initListaDocs() {
    $('#btn-abrir-ld').addEventListener('click', () => abrirListaDocs(null));

    UI.preencherSelect('#ld-status',
      APP.ListaDocs.STATUS_LD_LISTA.map((s) => ({ valor: s.valor, rotulo: s.rotulo })),
      APP.ListaDocs.STATUS_LD_LISTA[0].rotulo);
    /* preencherSelect insere um item vazio no topo; aqui todo item tem status. */
    $('#ld-status').remove(0);

    $('#ld-escopo').addEventListener('change', function () {
      if (this.value === LD_TODAS) {
        renderListaLD();
        return;
      }
      if (this.value) selecionarEscopoLD(this.value);
      renderListaLD();
    });

    ['#ld-cliente', '#ld-projeto', '#ld-equipamento', '#ld-fornecedor'].forEach((sel) => {
      UI.forcarUppercase($(sel));
      $(sel).addEventListener('input', UI.debounce(function () {
        /* Mexer na identificação sai de "todas as listas": o usuário está
           mirando um pacote específico. */
        if (vendoTodasLD()) $('#ld-escopo').value = '';
        renderListaLD();
      }, 300));
    });

    /* Inclusão por campos. Enter em qualquer campo inclui — a LD é digitada
       em série, e obrigar o mouse a cada linha seria penoso. */
    ['#ld-numeracao', '#ld-documento', '#ld-revisao'].forEach((sel) => {
      UI.forcarUppercase($(sel));
      $(sel).addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); incluirDocumentoLD(); }
      });
    });
    $('#ld-add-linha').addEventListener('click', incluirDocumentoLD);

    $('#ld-colar').addEventListener('input', UI.debounce(previewColagem, 250));
    $('#ld-adicionar').addEventListener('click', adicionarNaLD);

    $('#ld-body').addEventListener('click', async (ev) => {
      const rm = ev.target.closest('[data-ld-remover]');
      if (rm) {
        await APP.ListaDocs.remover(rm.dataset.ldRemover);
        renderListaLD();
        preencherEscoposLD();
        render();
        return;
      }
      const inc = ev.target.closest('[data-ld-incluir]');
      if (inc) {
        await APP.ListaDocs.adicionarVarios(escopoLD(), [{ tipo_documento: inc.dataset.ldIncluir }]);
        renderListaLD();
        preencherEscoposLD();
        render();
      }
    });

    /* Edição inline: numeração, documento, revisão prevista e status. */
    $('#ld-body').addEventListener('change', async (ev) => {
      const campo = ev.target.closest('[data-ld-campo]');
      if (!campo) return;
      const patch = {};
      patch[campo.dataset.ldCampo] = campo.value;
      try {
        await APP.ListaDocs.atualizar(campo.dataset.ldId, patch);
        renderListaLD();
        render();
      } catch (e) {
        UI.toast('Não foi possível salvar', e.message, 'erro');
        renderListaLD();
      }
    });

    $('#ld-limpar').addEventListener('click', async () => {
      const chave = APP.ListaDocs.chaveEscopo(escopoLD());
      const n = APP.ListaDocs.porEscopo(chave).length;
      const ok = await UI.confirmar(
        'Excluir a Lista de Documentos de ' + APP.ListaDocs.rotuloEscopo(escopoLD()) +
        ' (' + n + ' documentos)? Os registros de período NÃO são afetados — ' +
        'você perde apenas o planejamento do escopo.',
        'Excluir lista'
      );
      if (!ok) return;
      await APP.ListaDocs.removerEscopo(chave);
      preencherEscoposLD();
      $('#ld-escopo').value = '';
      renderListaLD();
      render();
      UI.toast('Lista excluída', 'Nenhum registro foi alterado.', 'ok');
    });

    $('#ld-registrar').addEventListener('click', () => {
      if (!escopoLDCompleto()) {
        UI.toast('Pacote incompleto', 'Preencha a identificação primeiro.', 'erro');
        return;
      }
      UI.fecharModal('modal-ld');
      APP.Form.novaRemessaDe(escopoLD());
    });

    /* A LD muda o que o painel espera encontrar — redesenha. */
    APP.ListaDocs.onChange(() => {
      if ($('#panel-dashboard').classList.contains('is-active')) render();
    });
  }

  /* =====================================================================
   * Tabela de ciclos (visão em tabela dos prazos)
   * =================================================================== */

  function renderCiclos(ciclos) {
    const tbody = $('#ciclos-body');
    const vazioBox = $('#ciclos-vazio');
    $('#ciclos-contagem').textContent = ciclos.length +
      (ciclos.length === 1 ? ' ciclo' : ' ciclos');

    if (!ciclos.length) {
      tbody.innerHTML = '';
      vazioBox.classList.remove('is-hidden');
      return;
    }
    vazioBox.classList.add('is-hidden');

    tbody.innerHTML = ciclos.map((c) =>
      '<tr class="' + (c.emAtraso && !c.concluido ? 'is-atrasado' : '') + '">' +
        '<td>' + UI.chipFase(c.fase) + '</td>' +
        '<td>' + esc(c.cliente) + '</td>' +
        '<td>' + esc(c.projeto) + '</td>' +
        '<td class="cel-strong">' + esc(c.equipamento_tag) + '</td>' +
        '<td>' + (c.dataInicio ? D.toBR(c.dataInicio) : '—') + '</td>' +
        '<td>' + (c.dataPrevisao ? D.toBR(c.dataPrevisao) : '—') + '</td>' +
        /* Períodos = REMESSAS. Mostrar o número de registros aqui, ao lado de
           um SLA que conta cada envelope uma vez, sugeriria que faltam dias. */
        '<td class="num"' +
          (c.qtdRemessas !== c.qtdRodadas
            ? ' title="' + c.qtdRodadas + ' registros de documento em ' +
              c.qtdRemessas + ' remessas"'
            : '') + '>' + c.qtdRemessas + '</td>' +
        '<td class="num">' + c.slaEngenharia + '</td>' +
        '<td class="num">' + c.slaFornecedor + '</td>' +
        '<td class="num">' + c.slaCliente + '</td>' +
        '<td class="num">' + (c.slaBloqueio || 0) + '</td>' +
        '<td>' + UI.chipStatus(c.statusAtual) + '</td>' +
        '<td>' + UI.chipPrazo(c) + '</td>' +
      '</tr>').join('');
  }

  /* =====================================================================
   * Orquestração
   * =================================================================== */

  function render() {
    ultimaVisao = APP.Engine.processar(APP.Store.cache());
    const escopo = filtrar(ultimaVisao);
    const ag = APP.Engine.agregar(escopo.registros, escopo.cadeias, escopo.ciclos);

    renderKPIs(ag);
    renderPrazo(ag, escopo.ciclos);
    renderRosca(ag);
    renderFrentes(ag);
    renderEquipamentos(ag);
    renderGargalos(ag);
    renderFases(ag);
    renderRodada(ag, escopo);
    renderCiclos(escopo.ciclos);
  }

  /** Redesenha tudo com a paleta do tema atual. */
  function recolorir() {
    Object.keys(charts).forEach(destruir);
    if ($('#panel-dashboard').classList.contains('is-active')) render();
  }

  function atualizarOpcoesFiltro() {
    const base = APP.Store.cache();
    const porFase = filtros.fase === 'TODOS' ? base : base.filter((r) => r.fase === filtros.fase);
    const escopoProjeto = filtros.cliente ? porFase.filter((r) => r.cliente === filtros.cliente) : porFase;
    const escopoEquip = filtros.projeto ? escopoProjeto.filter((r) => r.projeto === filtros.projeto) : escopoProjeto;

    UI.preencherSelect('#db-cliente', UI.distintos(porFase, 'cliente'));
    UI.preencherSelect('#db-projeto', UI.distintos(escopoProjeto, 'projeto'));
    UI.preencherSelect('#db-equipamento', UI.distintos(escopoEquip, 'equipamento_tag'));
    UI.preencherSelect('#db-fornecedor', UI.distintos(escopoEquip, 'fornecedor'));

    $('#db-cliente').value = filtros.cliente;
    $('#db-projeto').value = filtros.projeto;
    $('#db-equipamento').value = filtros.equipamento_tag;
    $('#db-fornecedor').value = filtros.fornecedor;

    if ($('#db-projeto').value !== filtros.projeto) filtros.projeto = '';
    if ($('#db-equipamento').value !== filtros.equipamento_tag) filtros.equipamento_tag = '';
    if ($('#db-fornecedor').value !== filtros.fornecedor) filtros.fornecedor = '';
  }

  function init() {
    if (temChartJs()) {
      global.Chart.defaults.font.family = FONTE;
      global.Chart.defaults.font.size = 12;
      global.Chart.defaults.animation.duration = 380;
    }

    UI.initSegmented('#fase-toggle-dash', 'fase', (fase) => {
      filtros.fase = fase;
      atualizarOpcoesFiltro();
      render();
    });

    const liga = (sel, campo) => {
      $(sel).addEventListener('change', function () {
        filtros[campo] = this.value;
        atualizarOpcoesFiltro();
        render();
      });
    };
    liga('#db-cliente', 'cliente');
    liga('#db-projeto', 'projeto');
    liga('#db-equipamento', 'equipamento_tag');
    liga('#db-fornecedor', 'fornecedor');

    /* Drill-down da Engenharia: botão no cabeçalho do card, clique na fatia
       (ligado em renderRosca) e clique no item de legenda. */
    $('#btn-drill-eng').addEventListener('click', abrirDrillEngenharia);
    $('#disc-periodos').addEventListener('click', (ev) => {
      const tr = ev.target.closest('tr[data-id]');
      if (tr) selecionarPeriodo(tr.dataset.id);
    });
    $('#disc-salvar').addEventListener('click', salvarDisciplinas);

    /* Painel da rodada: filtros e atalho para editar o período. */
    UI.initSegmented('#rodada-toggle', 'acao', (v) => {
      filtroRodada = v;
      render();
    });
    $('#rodada-body').addEventListener('click', (ev) => {
      /* O seletor de status vive dentro da linha; clicar nele não pode abrir
         o formulário. */
      if (ev.target.closest('.doc-status')) { ev.stopPropagation(); return; }
      const tr = ev.target.closest('tr[data-id]');
      if (!tr) return;
      APP.Form.carregar(tr.dataset.id);
      UI.irParaAba('form');
    });

    /* Aprovar / certificar direto no painel — é onde o trabalho acontece. */
    $('#rodada-body').addEventListener('change', async (ev) => {
      const sel = ev.target.closest('.doc-status');
      if (!sel) return;
      ev.stopPropagation();
      await definirCicloDocumento(sel);
    });

    initListaDocs();
    $('#disc-cancelar').addEventListener('click', () => {
      limparEditor();
      renderListaPeriodos(escopoAtual().ag.disciplinas.periodos);
    });
    UI.initSegmented('#disc-filtro', 'filtro', (v) => {
      filtroPeriodosDisc = v;
      renderListaPeriodos(escopoAtual().ag.disciplinas.periodos);
    });

    $('#btn-limpar-filtros-dash').addEventListener('click', () => {
      filtros.cliente = '';
      filtros.projeto = '';
      filtros.equipamento_tag = '';
      filtros.fornecedor = '';
      atualizarOpcoesFiltro();
      render();
    });

    APP.Store.onChange(() => {
      atualizarOpcoesFiltro();
      if ($('#panel-dashboard').classList.contains('is-active')) render();
    });

    /* Renderiza ao entrar na aba (canvas escondido mede 0px de largura). */
    UI.onAba((nome) => { if (nome === 'dashboard') render(); });

    atualizarOpcoesFiltro();
  }

  APP.Dashboard = { init, render, recolorir, abrirListaDocs };
})(window);
