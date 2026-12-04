/* =============================================================================
 * app.js — Bootstrap da aplicação.
 *   Ordem de inicialização, modal de configurações, import/export e seed.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const UI = APP.UI;
  const D = APP.DateUtils;
  const { $ } = UI;

  /* =====================================================================
   * Cabeçalho
   * =================================================================== */
  function atualizarContagem() {
    const n = APP.Store.cache().length;
    $('#chip-registros').textContent = n + (n === 1 ? ' registro' : ' registros');
  }

  /* =====================================================================
   * Configurações
   * =================================================================== */
  function abrirConfig() {
    const c = APP.Settings.get();
    $('#cfg-prazo').value = c.prazoCicloDiasCorridos;
    $('#cfg-atencao').value = c.limiarAtencaoDias;
    $('#cfg-unidade').value = c.tipoContagem === 'uteis' ? 'uteis' : 'corridos';
    $('#cfg-contagem').value = c.contagemInclusiva ? 'inclusiva' : 'duracao';
    const pr = c.prazoRodadaDias || {};
    $('#cfg-rodada-patec').value = pr.PATEC === undefined ? 7 : pr.PATEC;
    $('#cfg-rodada-adf').value = pr.ADF === undefined ? 7 : pr.ADF;
    $('#cfg-atencao-rodada').value = c.limiarAtencaoRodada;
    $('#cfg-feriados').checked = !!c.considerarFeriados;
    $('#cfg-feriados-custom').value = (c.feriadosCustomizados || []).join('\n');

    let usoKb = 0;
    try {
      const bruto = (global.localStorage.getItem(APP.CONFIG.KEYS.REGISTROS) || '') +
        (global.localStorage.getItem(APP.CONFIG.KEYS.LISTA_DOCS) || '');
      usoKb = Math.round((bruto.length / 1024) * 10) / 10;
    } catch (e) { /* armazenamento indisponível */ }

    const nLD = APP.ListaDocs.cache().length;
    $('#info-armazenamento').textContent =
      'Persistência: ' + APP.Store.adapterAtual() + ' · ' +
      APP.Store.cache().length + ' registros' +
      (nLD ? ' · ' + nLD + ' documentos planejados (ADF)' : '') +
      ' · ' + usoKb + ' KB usados. ' +
      'Os dados ficam somente neste navegador — exporte o JSON com frequência.';

    UI.abrirModal('modal-config');
  }

  function salvarConfig() {
    const prazo = parseInt($('#cfg-prazo').value, 10);
    const atencao = parseInt($('#cfg-atencao').value, 10);

    if (isNaN(prazo) || prazo < 1) {
      UI.toast('Prazo inválido', 'Informe um número de dias maior que zero.', 'erro');
      return;
    }
    if (isNaN(atencao) || atencao < 0) {
      UI.toast('Limiar inválido', 'Informe um número de dias igual ou maior que zero.', 'erro');
      return;
    }

    const rodadaPatec = parseInt($('#cfg-rodada-patec').value, 10);
    const rodadaAdf = parseInt($('#cfg-rodada-adf').value, 10);
    const atencaoRodada = parseInt($('#cfg-atencao-rodada').value, 10);
    if (isNaN(rodadaPatec) || rodadaPatec < 1 || isNaN(rodadaAdf) || rodadaAdf < 1) {
      UI.toast('Prazo de rodada inválido', 'Informe um número de dias maior que zero.', 'erro');
      return;
    }
    if (isNaN(atencaoRodada) || atencaoRodada < 0) {
      UI.toast('Limiar de rodada inválido', 'Informe um número igual ou maior que zero.', 'erro');
      return;
    }

    /* Feriados customizados: aceita AAAA-MM-DD, um por linha. */
    const linhas = $('#cfg-feriados-custom').value
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const validos = [];
    const invalidos = [];
    linhas.forEach((l) => {
      const dt = D.parse(l);
      if (dt) validos.push(D.toISO(dt));
      else invalidos.push(l);
    });

    APP.Settings.salvar({
      prazoCicloDiasCorridos: prazo,
      limiarAtencaoDias: atencao,
      prazoRodadaDias: { PATEC: rodadaPatec, ADF: rodadaAdf },
      limiarAtencaoRodada: atencaoRodada,
      tipoContagem: $('#cfg-unidade').value === 'uteis' ? 'uteis' : 'corridos',
      contagemInclusiva: $('#cfg-contagem').value === 'inclusiva',
      considerarFeriados: $('#cfg-feriados').checked,
      feriadosCustomizados: validos
    });

    UI.fecharModal('modal-config');

    if (invalidos.length) {
      UI.toast('Configurações salvas',
        'Datas ignoradas por formato inválido: ' + invalidos.join(', '), 'warn');
    } else {
      UI.toast('Configurações salvas', 'Todos os cálculos foram refeitos.', 'ok');
    }

    recalcularTudo();
  }

  /** Redesenha as três abas após uma mudança de regra de cálculo. */
  function recalcularTudo() {
    APP.Tabela.render();
    APP.Form.atualizarPreview();
    if ($('#panel-dashboard').classList.contains('is-active')) APP.Dashboard.render();
    atualizarContagem();
  }

  /* =====================================================================
   * Import / export / seed
   * =================================================================== */

  function exportarJSON() {
    const ld = APP.ListaDocs.cache();
    const pacote = {
      aplicacao: 'CRONOS',
      /* v2 acrescentou `lista_documentos`. A chave `registros` não mudou, então
         um backup v2 continua sendo lido por qualquer versão anterior — ela
         apenas ignora o campo novo. */
      versao: 2,
      exportado_em: new Date().toISOString(),
      configuracoes: APP.Settings.get(),
      registros: APP.Store.cache(),
      lista_documentos: ld
    };
    UI.baixar('cronos-backup-' + UI.carimbo() + '.json',
      JSON.stringify(pacote, null, 2), 'application/json');
    UI.toast('Backup exportado',
      APP.Store.cache().length + ' registros · ' + ld.length + ' documentos planejados.', 'ok');
  }

  async function importarJSON(arquivo) {
    let texto;
    try {
      texto = await arquivo.text();
    } catch (e) {
      UI.toast('Falha ao ler o arquivo', e.message, 'erro');
      return;
    }

    let dados;
    try {
      dados = JSON.parse(texto);
    } catch (e) {
      UI.toast('JSON inválido', 'O arquivo não pôde ser interpretado.', 'erro');
      return;
    }

    const registros = Array.isArray(dados) ? dados : dados.registros;
    if (!Array.isArray(registros)) {
      UI.toast('Formato não reconhecido',
        'Esperado um array de registros ou um backup exportado por este sistema.', 'erro');
      return;
    }

    /* Backups anteriores à Lista de Documentos não têm o campo. Nesse caso a
       LD atual é PRESERVADA — apagá-la seria uma perda silenciosa causada por
       um arquivo que nem conhecia o conceito. */
    const temLD = Array.isArray(dados.lista_documentos);

    const ok = await UI.confirmar(
      'Importar ' + registros.length + ' registros' +
      (temLD ? ' e ' + dados.lista_documentos.length + ' documentos planejados' : '') +
      '? Isso SUBSTITUI toda a base atual (' + APP.Store.cache().length + ' registros' +
      (temLD ? ', ' + APP.ListaDocs.cache().length + ' documentos planejados' : '') +
      '). Exporte um backup antes se precisar.',
      'Substituir base'
    );
    if (!ok) return;

    try {
      await APP.Store.substituirTudo(registros);
      if (temLD) await APP.ListaDocs.substituirTudo(dados.lista_documentos);
      if (dados.configuracoes) APP.Settings.salvar(dados.configuracoes);
      UI.fecharModal('modal-config');
      UI.toast('Importação concluída',
        registros.length + ' registros carregados' +
        (temLD ? ' · ' + dados.lista_documentos.length + ' documentos planejados' : '') + '.',
        'ok');
      recalcularTudo();
    } catch (e) {
      UI.toast('Falha na importação', e.message, 'erro');
    }
  }

  async function carregarSeed() {
    const atuais = APP.Store.cache().length;
    const ok = await UI.confirmar(
      atuais
        ? 'Isso SUBSTITUI os ' + atuais + ' registros atuais pela massa de exemplo. Continuar?'
        : 'Carregar a massa de dados de exemplo (20 rodadas em 3 clientes)?',
      'Carregar exemplo'
    );
    if (!ok) return;
    await APP.Store.substituirTudo(APP.Seed.gerar());
    await APP.ListaDocs.substituirTudo(APP.Seed.gerarListaDocs());
    UI.fecharModal('modal-config');
    UI.toast('Dados de exemplo carregados',
      'Veja a Lista de Documentos na visão ADF do dashboard.', 'ok');
    recalcularTudo();
  }

  async function zerarBase() {
    const nLD = APP.ListaDocs.cache().length;
    const ok = await UI.confirmar(
      'Apagar TODOS os ' + APP.Store.cache().length + ' registros' +
      (nLD ? ' e os ' + nLD + ' documentos planejados na Lista de Documentos' : '') +
      '? Esta ação não pode ser desfeita.',
      'Apagar tudo'
    );
    if (!ok) return;
    await APP.Store.limparTudo();
    await APP.ListaDocs.limparTudo();
    UI.fecharModal('modal-config');
    UI.toast('Base zerada', null, 'ok');
    APP.Form.definirModo('novo');
    APP.Form.limpar();
    recalcularTudo();
  }

  /* =====================================================================
   * Boot
   * =================================================================== */

  async function iniciar() {
    /* 1. Configurações antes de tudo (alimentam o motor de datas). */
    APP.Settings.carregar();

    /* 2. Infra de UI. */
    UI.initTabs();
    UI.initModais();
    UI.initTema();

    /* 3. Dados. A Lista de Documentos vive em chave própria: se ela falhar,
          o resto do sistema continua funcionando normalmente. */
    try {
      await APP.Store.init();
    } catch (e) {
      console.error(e);
      UI.toast('Falha ao carregar os dados', e.message, 'erro');
    }
    try {
      await APP.ListaDocs.init();
    } catch (e) {
      console.error(e);
      UI.toast('Falha ao carregar a Lista de Documentos', e.message, 'warn');
    }

    /* O motor não conhece a Lista de Documentos — ela é plano, ele é medição.
       Mas o ciclo de vida do documento (para aprovação / aprovado /
       certificado) decide o que ele deve cobrar e quando o ciclo terminou,
       então a informação entra por esta porta explícita. */
    APP.Engine.usarStatusDocumentos(APP.ListaDocs.provedorDeStatus());

    /* 4. Módulos das abas. */
    APP.Form.init();
    APP.Tabela.init();
    APP.Dashboard.init();

    /* 5. Cabeçalho e ações globais. */
    atualizarContagem();
    APP.Store.onChange(atualizarContagem);

    $('#btn-config').addEventListener('click', abrirConfig);
    $('#btn-salvar-config').addEventListener('click', salvarConfig);
    $('#btn-exportar-json').addEventListener('click', exportarJSON);
    $('#btn-importar-json').addEventListener('click', () => $('#input-json').click());
    $('#input-json').addEventListener('change', function () {
      if (this.files && this.files[0]) importarJSON(this.files[0]);
      this.value = '';
    });
    const btnPlanilha = $('#btn-importar-planilha');
    if (btnPlanilha) btnPlanilha.addEventListener('click', () => $('#input-planilha').click());
    const btnPlanilhaCfg = $('#btn-importar-planilha-cfg');
    if (btnPlanilhaCfg) btnPlanilhaCfg.addEventListener('click', () => $('#input-planilha').click());
    const inputPlanilha = $('#input-planilha');
    if (inputPlanilha) {
      inputPlanilha.addEventListener('change', function () {
        if (this.files && this.files[0] && APP.ImportarPlanilha) {
          APP.ImportarPlanilha(this.files[0]);
        }
        this.value = '';
      });
    }
    $('#btn-seed').addEventListener('click', carregarSeed);
    $('#btn-zerar').addEventListener('click', zerarBase);

    /* 6. Aviso quando o Chart.js não carregou (sem internet). */
    if (typeof global.Chart === 'undefined') {
      console.warn('[CRONOS] Chart.js não carregou — os gráficos ficarão indisponíveis.');
    }

    /* 7. Primeira visita: oferece a massa de exemplo. */
    if (!APP.Store.cache().length) {
      UI.toast(
        'Base vazia',
        'Cadastre a primeira rodada no formulário ou carregue os dados de ' +
        'exemplo em Configurações → Dados.',
        'warn',
        9000
      );
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }
})(window);
