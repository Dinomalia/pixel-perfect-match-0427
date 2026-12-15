/* =============================================================================
 * form.js — Aba 1: Formulário de Entrada.
 *   - Alternância "Criar Novo" / "Atualizar Existente"
 *   - PATEC: um documento por registro (revisão no campo geral)
 *   - ADF: uma REMESSA com vários documentos, cada um com revisão própria
 *   - UPPERCASE automático
 *   - Sugestão automática de status a partir das datas
 *   - Prévia de cálculo de SLA em tempo real
 *
 * ADF — por que uma remessa vira VÁRIOS registros:
 *   O fornecedor entrega pacotes, não documentos avulsos: desenho na REV 2,
 *   folha de dados na REV 3, plano de pintura na REV 0, tudo na mesma data. E
 *   o pacote seguinte é outro conjunto. Como a cadeia da ADF é
 *   ...·FORNECEDOR·TIPO_DOCUMENTO, cada documento tem linha do tempo e
 *   sequência de revisões próprias — então cada um precisa do seu registro.
 *   Todos nascem com as MESMAS datas, o MESMO responsável e as MESMAS pausas;
 *   o que muda entre eles é o tipo do documento e a revisão.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const UI = APP.UI;
  const D = APP.DateUtils;
  const { $, $$, el, esc } = UI;
  const { STATUS, STATUS_LIST, SUGESTOES_REVISAO, SUGESTOES_TIPO_DOC } = APP.CONFIG;

  const CAMPOS = [
    'cliente', 'projeto', 'equipamento_tag', 'fase', 'fornecedor',
    'rodada_revisao', 'tipo_documento', 'grd', 'data_recebimento', 'data_envio',
    'status_atual'
    /* As pausas NAO entram aqui: elas viram uma lista propria, montada pelo
       editor APP.Pausas (um periodo pode ter varias). Ver ler()/escrever(). */
  ];

  let modo = 'novo';            // 'novo' | 'atualizar'
  let idEmEdicao = null;        // registro âncora (o que foi clicado)
  /* Em ADF a edição é da REMESSA: `idsEmEdicao[i]` é o registro da linha i do
     editor de documentos. Datas, responsável e pausas são do envelope, então
     mudá-los tem de valer para todos os documentos dele. */
  let idsEmEdicao = [];
  let statusTocadoManualmente = false;
  let editorDisciplinas = null; // instância de APP.Disciplinas
  let editorPausas = null;      // instância de APP.Pausas
  let editorDocumentos = null;  // instância de APP.Documentos (só ADF)

  /* =====================================================================
   * Leitura / escrita do formulário
   * =================================================================== */

  function ehADF() {
    return $('#f-fase').value === 'ADF';
  }

  /** Rodada sem data: só em ADF, e só com a caixa marcada. */
  function ehSemData() {
    return ehADF() && $('#f-sem-data').checked;
  }

  function ler() {
    const form = $('#form-registro');
    const dados = {};
    CAMPOS.forEach((c) => {
      const node = form.elements[c];
      dados[c] = node ? node.value : '';
    });
    dados.sem_data = ehSemData();
    dados.disciplinas = editorDisciplinas && !dados.sem_data ? editorDisciplinas.valores() : {};
    dados.pausas = editorPausas && !dados.sem_data ? editorPausas.valores() : [];
    /* As datas digitadas ficam no campo (escondido): desmarcar a caixa as
       devolve. Para quem lê o formulário, porém, elas não existem. */
    if (dados.sem_data) {
      dados.data_recebimento = '';
      dados.data_envio = '';
    }
    /* Em ADF a dupla (tipo do documento, revisão) vem do editor de remessa —
       são N pares, um por documento. Os campos gerais ficam vazios. */
    dados.documentos = ehADF() && editorDocumentos ? editorDocumentos.valores() : [];
    return dados;
  }

  /**
   * Expande a entrada nos registros que serão gravados.
   * PATEC -> um registro. ADF -> um registro POR DOCUMENTO da remessa, todos
   * com as mesmas datas, o mesmo responsável, as mesmas pausas e o mesmo
   * rateio de disciplinas.
   */
  function registrosDaEntrada(dados) {
    if (dados.fase !== 'ADF') return [Object.assign({}, dados)];
    return (dados.documentos || []).map((d) => Object.assign({}, dados, {
      tipo_documento: d.tipo_documento,
      rodada_revisao: d.rodada_revisao
    }));
  }

  /** Identificação corrente — o escopo de uma Lista de Documentos. */
  function contextoAtual() {
    const form = $('#form-registro');
    const v = (n) => (form.elements[n] ? form.elements[n].value.trim().toUpperCase() : '');
    return {
      cliente: v('cliente'),
      projeto: v('projeto'),
      equipamento_tag: v('equipamento_tag'),
      fornecedor: v('fornecedor')
    };
  }

  /**
   * Estado corrente da cadeia de um tipo de documento, para o editor mostrar
   * em que revisão aquele documento parou e com quem ele está.
   */
  function cadeiaDoDocumento(tipoDoc) {
    const ctx = contextoAtual();
    if (!ctx.cliente || !ctx.projeto || !ctx.equipamento_tag || !ctx.fornecedor || !tipoDoc) {
      return null;
    }
    const chave = APP.Engine.chaveCadeia({
      cliente: ctx.cliente, projeto: ctx.projeto, equipamento_tag: ctx.equipamento_tag,
      fase: 'ADF', fornecedor: ctx.fornecedor, tipo_documento: tipoDoc
    });
    /* Exclui a REMESSA em edição: o estado do documento não pode ser o próprio
       rascunho que está na tela. */
    const base = APP.Store.cache().filter((r) => idsEmEdicao.indexOf(r.id_unico) < 0);
    const visao = APP.Engine.processar(base);
    const cadeia = visao.cadeias.find((c) => c.chave === chave);
    if (!cadeia) return null;
    return {
      revisao: cadeia.ultima.rodada_revisao,
      status: cadeia.statusAtual,
      qtdRodadas: cadeia.qtdRodadas,
      aprovada: cadeia.aprovada
    };
  }

  /** Dois registros pertencem à mesma entrega? (a identificação já conferida) */
  function mesmoEnvelope(r, alvo) {
    /* Sem data, o que identifica a entrega é o id da remessa: comparar as
       datas vazias juntaria todas as rodadas sem data do pacote. */
    if (r.sem_data || alvo.sem_data) {
      return !!r.sem_data && !!alvo.sem_data && r.remessa_id === alvo.remessa_id;
    }
    return (r.data_recebimento || '') === (alvo.data_recebimento || '') &&
      (r.data_envio || '') === (alvo.data_envio || '');
  }

  /**
   * Documentos que já vieram na MESMA remessa do registro em edição (mesma
   * identificação e mesmas datas), fora o próprio. Serve para o seletor da
   * Lista não reoferecer o que já está lá.
   */
  function documentosDaRemessaEmEdicao() {
    if (modo !== 'atualizar' || !idEmEdicao) return [];
    const atual = APP.Store.obter(idEmEdicao);
    if (!atual || atual.fase !== 'ADF') return [];
    return APP.Store.cache()
      .filter((r) =>
        r.id_unico !== idEmEdicao &&
        r.fase === 'ADF' &&
        r.cliente === atual.cliente &&
        r.projeto === atual.projeto &&
        r.equipamento_tag === atual.equipamento_tag &&
        r.fornecedor === atual.fornecedor &&
        mesmoEnvelope(r, atual))
      .map((r) => r.tipo_documento);
  }

  function escrever(dados) {
    const form = $('#form-registro');
    CAMPOS.forEach((c) => {
      const node = form.elements[c];
      if (node) node.value = dados[c] == null ? '' : dados[c];
    });
    $('#f-sem-data').checked = !!dados.sem_data;
    aplicarRegraFase();
    if (editorDocumentos) {
      /* Ao ATUALIZAR, as primeiras linhas são os documentos que já existem na
         remessa — todos ficam visíveis porque datas, responsável e pausas são
         do envelope e mudá-los vale para todos. As linhas seguintes são
         acréscimos e viram registros novos. */
      const lista = dados.documentos && dados.documentos.length
        ? dados.documentos
        : (dados.tipo_documento || dados.rodada_revisao
          ? [{ tipo_documento: dados.tipo_documento, rodada_revisao: dados.rodada_revisao }]
          : []);
      editorDocumentos.definir(lista, {
        fixas: modo === 'atualizar' ? idsEmEdicao.length : 0
      });
    }
    if (editorPausas) editorPausas.definir(APP.Engine.lerPausas(dados));
    sincronizarDisciplinas(dados.disciplinas || {});
    atualizarPreview();
  }

  /**
   * Alimenta o editor de disciplinas com o total de Engenharia do período
   * corrente. O total vem do MOTOR, não de uma conta paralela aqui.
   */
  function sincronizarDisciplinas(mapa) {
    if (!editorDisciplinas) return;
    /* Usa ler() para que as PAUSAS entrem na conta: elas reduzem o liquido e,
       portanto, quantos dias sobram para ratear entre as disciplinas. */
    const dados = ler();
    const t = APP.Engine.tempos(dados);
    const aceita = APP.Engine.creditaEngenharia(dados.status_atual) && !dados.sem_data;
    $('#wrap-disciplinas').classList.toggle('is-hidden', !aceita);
    editorDisciplinas.definir(
      mapa === undefined ? editorDisciplinas.valores() : mapa,
      t.eng,
      aceita
    );
  }

  function limpar(preservar) {
    const base = {
      cliente: '', projeto: '', equipamento_tag: '', fase: 'PATEC', fornecedor: '',
      rodada_revisao: '', tipo_documento: '', grd: '', data_recebimento: '', data_envio: '',
      data_inicio_pausa: '', data_fim_pausa: '', justificativa_pausa: '', pausas: [],
      status_atual: STATUS.ENGENHARIA, disciplinas: {}, documentos: [],
      sem_data: false
    };
    idEmEdicao = null;
    idsEmEdicao = [];
    /* Sem isto, a próxima rodada herdava o texto da edição anterior
       ("Vale para os 3 documentos desta remessa"). */
    $('#hint-status').textContent =
      'Toda a duração do período é creditada a este responsável.';
    escrever(Object.assign(base, preservar || {}));
    statusTocadoManualmente = false;
    esconderErros();
    $$('#form-registro .is-erro').forEach((n) => n.classList.remove('is-erro'));
  }

  /* =====================================================================
   * Regras de exibição
   * =================================================================== */

  function aplicarRegraFase() {
    const adf = ehADF();

    /* Em ADF a revisão pertence a CADA documento, não à remessa: o campo geral
       sai de cena e quem manda é o editor de documentos. Em PATEC é o oposto —
       existe um documento só (a proposta), com uma revisão. */
    $('#wrap-revisao').classList.toggle('is-hidden', adf);
    $('#f-revisao').required = !adf;
    if (adf) $('#f-revisao').value = '';

    $('#wrap-documentos').classList.toggle('is-hidden', !adf);

    /* A GRD identifica a REMESSA — conceito que só existe em ADF. */
    $('#wrap-grd').classList.toggle('is-hidden', !adf);
    if (!adf) $('#f-grd').value = '';

    /* O campo antigo de tipo de documento continua no DOM como o valor
       efetivo de um único registro (usado em PATEC e no modo atualizar). */
    $('#f-tipo-doc').value = '';

    $('#hint-fase').textContent = adf
      ? 'Documentação detalhada do fornecedor vencedor. Uma remessa costuma trazer vários documentos, cada um em sua revisão.'
      : 'Concorrência: vários fornecedores para o mesmo equipamento.';

    aplicarRegraSemData();
    aplicarRegraResponsavel();
    atualizarNotaDisciplinas();
  }

  /**
   * ADF sem data: em ADF a gestão dos documentos importa mais que o SLA, e
   * muita rodada é cadastrada depois do fato, sem que ninguém saiba a data.
   * Com a caixa marcada saem de cena as datas e tudo o que depende delas.
   * Em PATEC a caixa nem aparece: lá a data É o dado.
   */
  function aplicarRegraSemData() {
    const adf = ehADF();
    if (!adf) $('#f-sem-data').checked = false;
    const sem = ehSemData();

    $('#wrap-sem-data').classList.toggle('is-hidden', !adf);
    $('#wrap-datas').classList.toggle('is-hidden', sem);
    $('#hint-periodo').classList.toggle('is-hidden', sem);
    $('#hint-sem-data').classList.toggle('is-hidden', !sem);
    $('#wrap-pausas').classList.toggle('is-hidden', sem);
    $('#f-recebimento').required = !sem;

    /* Tirar a data de uma remessa que já tem apaga informação gravada. */
    const gravado = modo === 'atualizar' && idEmEdicao ? APP.Store.obter(idEmEdicao) : null;
    $('#aviso-sem-data').classList.toggle('is-hidden',
      !(sem && gravado && gravado.data_recebimento));
  }

  /**
   * Em ADF, "Aprovado (Fim do Ciclo)" NÃO é um responsável de período.
   *
   * Usá-lo assim causava dois estragos: soltava o documento da remessa (a
   * chave dela inclui o responsável) e jogava todo o tempo do período na
   * Engenharia, independentemente de quem realmente estava com ele. A
   * aprovação é ciclo de vida do DOCUMENTO e vive na Lista de Documentos —
   * lá ela ainda distingue "aprovado, fornecedor certificando" de
   * "certificado, processo encerrado".
   *
   * Em PATEC nada muda: lá a proposta vencedora é aprovada no próprio período.
   */
  function aplicarRegraResponsavel() {
    const adf = ehADF();
    const sel = $('#f-status');
    const opcao = Array.prototype.find.call(sel.options, (o) => o.value === STATUS.APROVADO);
    if (!opcao) return;

    /* Um registro antigo já gravado como "Aprovado" precisa continuar
       carregável — a opção só some quando não está selecionada. */
    const gravadoAssim = sel.value === STATUS.APROVADO;
    opcao.hidden = adf && !gravadoAssim;
    opcao.disabled = adf && !gravadoAssim;

    $('#hint-status-adf').classList.toggle('is-hidden', !adf);
    if (adf && gravadoAssim) {
      $('#hint-status-adf').innerHTML =
        '<strong>Este registro está com o responsável “Aprovado (Fim do Ciclo)”.</strong> ' +
        'Em ADF isso desmembra a remessa e credita todo o período à Engenharia. ' +
        'Troque para quem realmente esteve com o documento e marque a aprovação ' +
        'no <em>status</em> da Lista de Documentos.';
      $('#hint-status-adf').classList.add('is-alerta');
    } else if (adf) {
      $('#hint-status-adf').innerHTML =
        'Em ADF a aprovação não é um responsável: ela é o <strong>status do ' +
        'documento</strong> (Para aprovação → Aprovado → Certificado), no painel ' +
        'de Controle da Documentação ou na Lista de Documentos.';
      $('#hint-status-adf').classList.remove('is-alerta');
    }
  }

  /** Deixa claro que, em uma remessa, o rateio informado vale por documento. */
  function atualizarNotaDisciplinas() {
    const nota = $('#hint-disciplinas-adf');
    if (!nota) return;
    const n = ehADF() && editorDocumentos ? editorDocumentos.valores().length : 0;
    const mostrar = ehADF() && n > 1;
    nota.classList.toggle('is-hidden', !mostrar);
    if (mostrar) {
      nota.textContent = 'Esta remessa tem ' + n + ' documentos. A distribuição ' +
        'informada aqui vale para cada um deles — cada documento é uma cadeia ' +
        'própria, com seu próprio tempo de Engenharia.';
    }
  }

  /**
   * Sugere o responsável alternando a partir do último período da cadeia:
   * se o documento acabou de sair da Engenharia, o período seguinte costuma
   * ser do Fornecedor, e vice-versa. É só uma sugestão — as datas NÃO definem
   * mais o responsável, quem define é o usuário.
   */
  function sugerirStatus() {
    if (statusTocadoManualmente || modo === 'atualizar') return;
    const d = ler();
    if (!d.cliente || !d.projeto || !d.equipamento_tag || !d.fornecedor) return;

    /* Em ADF a remessa tem vários documentos e cada um tem sua cadeia. A
       sugestão vem do primeiro documento que já tem histórico — os demais
       costumam estar do mesmo lado, já que vieram no mesmo pacote. */
    const referencia = d.fase === 'ADF'
      ? (d.documentos || []).map((x) => x.tipo_documento).filter(Boolean)
      : [d.tipo_documento];
    if (d.fase === 'ADF' && !referencia.length) return;

    const visao = APP.Engine.processar(APP.Store.cache());
    let cadeia = null;
    for (let i = 0; i < referencia.length && !cadeia; i++) {
      const chave = APP.Engine.chaveCadeia(
        APP.Store.normalizar(Object.assign({}, d, { tipo_documento: referencia[i] }))
      );
      cadeia = visao.cadeias.find((c) => c.chave === chave) || null;
    }
    if (!cadeia) return;

    const anterior = cadeia.ultima.status_atual;
    if (anterior === STATUS.APROVADO) return;
    const sugerido = anterior === STATUS.ENGENHARIA ? STATUS.FORNECEDOR : STATUS.ENGENHARIA;

    $('#f-status').value = sugerido;
    $('#hint-status').textContent = 'Sugerido: o período anterior foi “' + anterior +
      '”. Confirme ou altere — é este campo que define quem recebe o tempo.';
  }

  /* =====================================================================
   * Erros
   * =================================================================== */

  function mostrarErros(lista) {
    const box = $('#form-erros');
    box.innerHTML = '<strong>Corrija antes de salvar:</strong><ul>' +
      lista.map((e) => '<li>' + esc(e) + '</li>').join('') + '</ul>';
    box.classList.remove('is-hidden');
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function esconderErros() {
    $('#form-erros').classList.add('is-hidden');
  }

  /* =====================================================================
   * Prévia de cálculo
   * =================================================================== */

  function atualizarPreview() {
    const dados = ler();
    const base = APP.Store.cache().filter((r) => idsEmEdicao.indexOf(r.id_unico) < 0);

    /* Simula os registros que seriam gravados, dentro da base, para
     * reaproveitar o motor real em vez de uma conta paralela.
     *
     * Em ADF são N documentos, mas todos compartilham datas, responsável e
     * pausas — logo a decomposição do tempo é a MESMA para todos. Os números
     * do topo saem do primeiro; os N aparecem na lista de cadeias abaixo. */
    const criado = new Date().toISOString();
    const expandidos = registrosDaEntrada(dados);
    /* Cada linha da remessa simula o SEU registro. Dar o mesmo id a todas
       faria o motor enxergar um documento só. */
    const simulados = (expandidos.length ? expandidos : [dados]).map((d, i) => {
      const idReal = idsEmEdicao[i] || null;
      return APP.Store.normalizar(Object.assign({}, d, {
        id_unico: idReal || '__preview__' + i,
        criado_em: idReal ? (APP.Store.obter(idReal) || {}).criado_em : criado
      }));
    });

    const visao = APP.Engine.processar(base.concat(simulados));
    const idsSimulados = new Set(simulados.map((s) => s.id_unico));
    const atual = visao.registros.find((r) => r.id_unico === simulados[0].id_unico);
    if (!atual) return;

    const nota = $('#pv-nota');
    if (dados.sem_data) {
      ['#pv-eng', '#pv-forn', '#pv-pausa', '#pv-bloq', '#pv-total'].forEach((s) => {
        $(s).textContent = '—';
      });
      nota.textContent = 'Rodada sem data: entra no histórico e na sequência de ' +
        'revisões, sem gerar SLA nem prazo.';
    } else if (atual._periodoAberto || !D.parse(dados.data_recebimento)) {
      /* Período sem as duas pontas não é contabilizado — nada conta até hoje. */
      ['#pv-eng', '#pv-forn', '#pv-pausa', '#pv-bloq', '#pv-total'].forEach((s) => {
        $(s).textContent = '—';
      });
      nota.textContent = atual._periodoAberto
        ? 'Informe o Fim do Período para que ele entre no SLA. Nada é contado até a data de hoje.'
        : 'Informe o Início do Período.';
    } else {
      $('#pv-eng').textContent = D.fmtDias(atual._slaEngenharia);
      $('#pv-forn').textContent = D.fmtDias(atual._slaFornecedor);
      $('#pv-pausa').textContent = D.fmtDias(atual._tempoPausa);
      $('#pv-bloq').textContent = D.fmtDias(atual._bloqueio || 0);
      $('#pv-total').textContent = D.fmtDias(atual._duracaoPeriodo);
      let txt = 'Contagem em ' + D.unidade() + '. Os ' +
        D.fmtDias(atual._duracaoPeriodo) + ' do período vão para “' + dados.status_atual + '”' +
        (atual._tempoPausa && dados.status_atual !== STATUS.CLIENTE
          ? ', menos ' + D.fmtDias(atual._tempoPausa) + ' de pausa creditados ao Cliente.'
          : '.');
      if (atual._aceitaDisciplinas && atual._slaEngenharia > 0) {
        txt += atual._disciplinasNaoAlocado > 0
          ? ' Disciplinas: faltam ' + D.fmtDias(atual._disciplinasNaoAlocado) + ' a distribuir.'
          : ' Disciplinas: distribuição fechada.';
      }
      nota.textContent = txt;
    }

    /* Prazo do ciclo */
    const ciclo = atual._ciclo;
    $('#pv-ciclo-inicio').textContent = ciclo && ciclo.dataInicio ? D.toBR(ciclo.dataInicio) : '—';
    $('#pv-ciclo-previsao').textContent = ciclo && ciclo.dataPrevisao ? D.toBR(ciclo.dataPrevisao) : '—';
    $('#pv-ciclo-situacao').innerHTML = ciclo ? UI.chipPrazo(ciclo) : '—';

    /* Cadeia(s) deste lançamento.
     *
     * Com um documento só (PATEC, ou ADF de um documento) vale a linha do
     * tempo completa. Com uma remessa de vários, a pergunta muda: não é
     * "como foi a história desta cadeia", é "em que pé está cada documento
     * que estou registrando agora" — por isso vira uma linha por documento. */
    const timeline = $('#pv-timeline');
    const tituloCadeia = $('#pv-cadeia-titulo');
    timeline.innerHTML = '';
    timeline.classList.toggle('timeline--docs', simulados.length > 1);

    const identCompleta = dados.equipamento_tag && dados.fornecedor;

    if (simulados.length > 1) {
      if (tituloCadeia) tituloCadeia.textContent = 'Documentos desta remessa';
      $('#pv-cadeia-desc').textContent = identCompleta
        ? simulados.length + ' documentos · ' + dados.equipamento_tag + ' · ' + dados.fornecedor
        : 'Preencha a identificação para ver o histórico de cada documento.';

      simulados.forEach((s) => {
        const c = visao.cadeias.find((x) => x.chave === APP.Engine.chaveCadeia(s));
        const anteriores = c ? c.rodadas.filter((r) => !idsSimulados.has(r.id_unico)) : [];
        const ultima = anteriores[anteriores.length - 1] || null;
        const li = el('li', { class: 'is-atual' });
        li.innerHTML =
          '<strong>' + esc(s.tipo_documento || '(sem tipo de documento)') + '</strong>' +
          '<span>' + esc(s.rodada_revisao || '(sem revisão)') + ' · ' +
          (ultima
            ? anteriores.length + (anteriores.length === 1 ? ' período anterior' : ' períodos anteriores') +
              ' · última ' + esc(ultima.rodada_revisao) + ' (' + esc(ultima.status_atual) + ')'
            : 'primeiro período desta cadeia') +
          '</span>';
        timeline.appendChild(li);
      });
      renderAlertasPreview(atual, dados);
      return;
    }

    if (tituloCadeia) tituloCadeia.textContent = 'Cadeia deste documento';
    const cadeia = visao.cadeias.find((c) => c.chave === atual._chaveCadeia);
    if (!cadeia || !identCompleta) {
      $('#pv-cadeia-desc').textContent = 'Preencha a identificação para ver o histórico.';
    } else {
      $('#pv-cadeia-desc').textContent =
        cadeia.qtdRodadas + (cadeia.qtdRodadas === 1 ? ' rodada' : ' rodadas') +
        ' · ' + cadeia.rotulo;
      cadeia.rodadas.forEach((r) => {
        const ehAtual = idsSimulados.has(r.id_unico);
        const li = el('li', { class: ehAtual ? 'is-atual' : '' });
        li.innerHTML =
          '<strong>' + esc(r.rodada_revisao || '(sem revisão)') + (ehAtual ? ' — esta rodada' : '') + '</strong>' +
          '<span>' + (r._semData ? 'Sem data · ' + esc(r.status_atual) :
            (r.data_recebimento ? 'Receb. ' + D.toBR(r.data_recebimento) : 'sem recebimento') +
            (r.data_envio ? ' → Envio ' + D.toBR(r.data_envio) : ' → em análise') +
            ' · Eng. ' + D.fmtDias(r._slaEngenharia)) + '</span>';
        timeline.appendChild(li);
      });
    }

    renderAlertasPreview(atual, dados);
  }

  /**
   * Alertas da prévia: os do motor mais os que só a remessa de ADF produz
   * (documento repetido, remessa vazia) — problemas que o motor não vê porque
   * ele enxerga um registro de cada vez.
   */
  function renderAlertasPreview(atual, dados) {
    const box = $('#pv-alertas');
    const avisos = (atual._alertas || []).slice();

    if (dados.fase === 'ADF') {
      const dup = editorDocumentos ? editorDocumentos.duplicados() : [];
      if (dup.length) {
        avisos.push('Documento repetido na remessa: ' + dup.join(', ') +
          '. Cada documento pode aparecer uma vez só.');
      }
      if (!dados.documentos.length) {
        avisos.push('Nenhum documento na remessa — a ADF exige ao menos um.');
      }
    }

    if (avisos.length) {
      box.innerHTML = '<strong>Atenção</strong><ul>' +
        avisos.map((a) => '<li>' + esc(a) + '</li>').join('') + '</ul>';
      box.classList.remove('is-hidden');
    } else {
      box.classList.add('is-hidden');
    }
    atualizarNotaDisciplinas();
  }

  /* =====================================================================
   * Modo do formulário
   * =================================================================== */

  function definirModo(novoModo) {
    modo = novoModo;
    const ehAtualizar = modo === 'atualizar';
    $('#wrap-seletor').classList.toggle('is-hidden', !ehAtualizar);
    $('#btn-excluir').classList.toggle('is-hidden', !ehAtualizar || !idEmEdicao);
    $('#btn-salvar-texto').textContent = ehAtualizar ? 'Atualizar Registro' : 'Salvar Registro';
    UI.setSegmented('#modo-toggle', 'modo', modo);
    if (ehAtualizar) {
      preencherSeletor();
    } else {
      $('#f-seletor').value = '';
      idEmEdicao = null;
    }
  }

  /** Popula o dropdown de processos que ainda não foram aprovados. */
  function preencherSeletor() {
    const visao = APP.Engine.processar(APP.Store.cache());
    const abertos = visao.registros
      .filter((r) => r.status_atual !== STATUS.APROVADO)
      .sort((a, b) => {
        const c = (a.cliente || '').localeCompare(b.cliente || '', 'pt-BR');
        if (c) return c;
        const p = (a.projeto || '').localeCompare(b.projeto || '', 'pt-BR');
        if (p) return p;
        return (a.equipamento_tag || '').localeCompare(b.equipamento_tag || '', 'pt-BR');
      });

    const sel = $('#f-seletor');
    const anterior = sel.value;
    sel.innerHTML = '';
    sel.appendChild(el('option', { value: '', text: '— Escolha um registro —' }));

    abertos.forEach((r) => {
      const partes = [
        r.fase,
        r.cliente,
        r.projeto,
        r.equipamento_tag,
        r.fornecedor,
        r.rodada_revisao
      ];
      if (r.fase === 'ADF' && r.tipo_documento) partes.splice(5, 0, r.tipo_documento);
      const rotulo = partes.filter(Boolean).join(' · ') +
        '  [' + r.status_atual + (r._semData ? ' · sem data' : '') + (r._engenhariaAberta ? ' há ' + D.fmtDias(r._slaEngenharia) : '') + ']';
      sel.appendChild(el('option', { value: r.id_unico, text: rotulo }));
    });

    if (anterior && abertos.some((r) => r.id_unico === anterior)) sel.value = anterior;

    if (!abertos.length) {
      sel.appendChild(el('option', { value: '', disabled: 'disabled', text: 'Nenhum processo em aberto' }));
    }
  }

  /** Carrega um registro no formulário (usado pelo seletor e pela grade). */
  /**
   * Registros da mesma REMESSA do registro dado, na ordem em que o editor de
   * documentos os mostra (a mesma do motor: tipo de documento em ordem
   * alfabética). O primeiro da lista não é privilegiado — todos são o mesmo
   * envelope.
   */
  function remessaDe(r) {
    if (!r || r.fase !== 'ADF') return [r];
    const chave = APP.Engine.chaveRemessa(r);
    return APP.Store.cache()
      .filter((x) => x.fase === 'ADF' && APP.Engine.chaveRemessa(x) === chave)
      .sort((a, b) => {
        const t = (a.tipo_documento || '').localeCompare(b.tipo_documento || '', 'pt-BR');
        if (t) return t;
        const c = String(a.criado_em || '').localeCompare(String(b.criado_em || ''));
        return c || String(a.id_unico || '').localeCompare(String(b.id_unico || ''));
      });
  }

  /**
   * Carrega um registro para edição. Em ADF carrega a REMESSA INTEIRA: datas,
   * responsável e pausas são do envelope, então editá-los num documento só
   * deixaria os irmãos com valores diferentes — e eles deixariam de ser a
   * mesma remessa.
   */
  function carregar(id) {
    const r = APP.Store.obter(id);
    if (!r) {
      UI.toast('Registro não encontrado', 'Ele pode ter sido excluído.', 'erro');
      return;
    }
    const irmaos = remessaDe(r);
    idEmEdicao = id;
    idsEmEdicao = irmaos.map((x) => x.id_unico);
    statusTocadoManualmente = true; // ao editar, respeitamos o status gravado
    definirModo('atualizar');
    $('#f-seletor').value = id;

    /* As pausas do envelope: a união do que estiver lançado em qualquer
       documento dele — a mesma leitura que o motor faz. */
    escrever(Object.assign({}, r, {
      pausas: irmaos.length > 1 ? unirPausasDe(irmaos) : APP.Engine.lerPausas(r),
      documentos: irmaos.map((x) => ({
        tipo_documento: x.tipo_documento,
        rodada_revisao: x.rodada_revisao
      }))
    }));

    $('#btn-excluir').classList.remove('is-hidden');
    $('#hint-status').textContent = irmaos.length > 1
      ? 'Vale para os ' + irmaos.length + ' documentos desta remessa.'
      : 'Status gravado no registro.';
    esconderErros();
  }

  /** União das pausas dos documentos de uma remessa, sem repetir a mesma. */
  function unirPausasDe(registros) {
    const vistas = new Set();
    const uniao = [];
    registros.forEach((r) => {
      APP.Engine.lerPausas(r).forEach((p) => {
        const k = [p.inicio, p.fim, p.tipo].join('|');
        if (vistas.has(k)) return;
        vistas.add(k);
        uniao.push(p);
      });
    });
    return uniao.sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
  }

  /** Pré-preenche uma NOVA rodada a partir de um registro existente. */
  function novaRodadaDe(id) {
    const r = APP.Store.obter(id);
    if (!r) return;
    const proxima = APP.Engine.proximaRevisao(r.rodada_revisao);
    definirModo('novo');
    limpar({
      cliente: r.cliente,
      projeto: r.projeto,
      equipamento_tag: r.equipamento_tag,
      fase: r.fase,
      fornecedor: r.fornecedor,
      tipo_documento: r.tipo_documento,
      rodada_revisao: proxima,
      /* Em ADF a remessa nasce com este documento; os outros do pacote entram
         por “Adicionar documento” ou vêm da Lista de Documentos. */
      documentos: r.fase === 'ADF'
        ? [{ tipo_documento: r.tipo_documento, rodada_revisao: proxima }]
        : [],
      data_recebimento: '',
      status_atual: STATUS.ENGENHARIA
    });
    UI.irParaAba('form');
    $('#f-recebimento').focus();
    UI.toast('Nova rodada',
      r.fase === 'ADF'
        ? 'Identificação copiada. Acrescente os demais documentos da remessa, se houver.'
        : 'Dados de identificação copiados. Informe a data de recebimento.',
      'ok');
  }

  /**
   * Acrescenta um documento a uma remessa JÁ EXISTENTE.
   *
   * Não confundir com `novaRodadaDe`: aqui o envelope é o mesmo — mesmas
   * datas, mesmo responsável, mesmas pausas —, só falta um documento nele.
   * Lá é a entrega seguinte, com datas novas.
   */
  function adicionarDocumentoNaRemessa(id) {
    const r = APP.Store.obter(id);
    if (!r) return;
    if (r.fase !== 'ADF') { novaRodadaDe(id); return; }

    carregar(id);                       // modo atualizar, com a linha fixa
    if (editorDocumentos) {
      editorDocumentos.acrescentarLinha();
      editorDocumentos.abrirPainelLD();
    }
    UI.irParaAba('form');
    UI.toast('Acrescentar à remessa',
      'Informe o documento e a revisão. Ele entra com as mesmas datas e o ' +
      'mesmo responsável desta entrega.', 'ok', 5000);
  }

  /**
   * Abre o formulário para uma NOVA REMESSA de ADF de um pacote conhecido.
   * A remessa nasce vazia de propósito e com a Lista de Documentos aberta: o
   * fornecedor manda um subconjunto a cada entrega, então quem escolhe o que
   * veio é o usuário, item a item.
   */
  function novaRemessaDe(ident, documentos) {
    definirModo('novo');
    limpar({
      cliente: ident.cliente || '',
      projeto: ident.projeto || '',
      equipamento_tag: ident.equipamento_tag || '',
      fornecedor: ident.fornecedor || '',
      fase: 'ADF',
      documentos: documentos || [],
      status_atual: STATUS.ENGENHARIA
    });
    UI.irParaAba('form');
    if (editorDocumentos && !(documentos && documentos.length)) {
      editorDocumentos.abrirPainelLD();
    }
    $('#f-recebimento').focus();
    UI.toast('Nova remessa de ADF',
      'Marque na Lista de Documentos o que veio nesta entrega e informe as datas.',
      'ok', 5000);
  }

  /**
   * Documentos acrescentados a uma remessa já existente.
   *
   * O editor mostra só o registro em edição, então ele não enxerga os
   * "irmãos" da remessa — os outros documentos que vieram na mesma entrega.
   * Sem esta checagem, acrescentar um documento que já está lá criaria dois
   * períodos idênticos na mesma cadeia: tempo contado em dobro, sem aviso.
   */
  function validarAcrescimos(dados, acrescimos) {
    const erros = [];
    const mesmaRemessa = APP.Store.cache().filter((r) =>
      r.fase === 'ADF' &&
      r.cliente === dados.cliente &&
      r.projeto === dados.projeto &&
      r.equipamento_tag === dados.equipamento_tag &&
      r.fornecedor === dados.fornecedor &&
      mesmoEnvelope(r, dados) &&
      r.id_unico !== idEmEdicao
    );
    const jaNaRemessa = new Set(mesmaRemessa.map((r) => r.tipo_documento));

    acrescimos.forEach((d) => {
      if (!d.tipo_documento) {
        erros.push('Há um documento sem o tipo preenchido.');
      } else if (jaNaRemessa.has(d.tipo_documento)) {
        erros.push('“' + d.tipo_documento + '” já faz parte desta remessa. ' +
          'Abra o registro dele para editá-lo em vez de acrescentá-lo de novo.');
      }
    });
    return erros;
  }

  /* =====================================================================
   * Submit / exclusão
   * =================================================================== */

  async function salvar(ev) {
    ev.preventDefault();
    esconderErros();
    $$('#form-registro .is-erro').forEach((n) => n.classList.remove('is-erro'));

    const dados = ler();
    /* Todos os documentos de uma remessa sem data compartilham o mesmo
       identificador: é ele, e não as datas, que os mantém juntos. */
    if (dados.sem_data) {
      const atual = modo === 'atualizar' && idEmEdicao ? APP.Store.obter(idEmEdicao) : null;
      dados.remessa_id = (atual && atual.remessa_id) || APP.Store.uuid();
    }
    try {
      if (modo === 'atualizar') {
        if (!idEmEdicao) {
          mostrarErros(['Selecione um registro para atualizar (ou mude para “Criar Novo Registro”).']);
          return;
        }
        /* As primeiras linhas são os documentos que JÁ existem na remessa —
           todos recebem as mesmas datas, o mesmo responsável e as mesmas
           pausas, porque isso é do envelope. As linhas seguintes são
           acréscimos e viram registros novos. */
        const docs = dados.documentos || [];
        const nExistentes = dados.fase === 'ADF' ? idsEmEdicao.length : 1;

        if (dados.fase !== 'ADF') {
          await APP.Store.atualizar(idEmEdicao, dados);
          UI.toast('Registro atualizado', 'As métricas de SLA foram recalculadas.', 'ok');
          preencherSeletor();
          atualizarPreview();
          return;
        }

        if (docs.length < nExistentes) {
          mostrarErros(['Esta remessa tem ' + nExistentes + ' documentos e a lista ' +
            'ficou com ' + docs.length + '. Para remover um documento, exclua o ' +
            'registro dele na aba Dados Brutos.']);
          return;
        }
        const repetidos = editorDocumentos ? editorDocumentos.duplicados() : [];
        if (repetidos.length) {
          mostrarErros(['Documento repetido na remessa: ' + repetidos.join(', ') + '.']);
          return;
        }

        const acrescimos = docs.slice(nExistentes);
        if (acrescimos.length) {
          const erro = validarAcrescimos(dados, acrescimos);
          if (erro.length) { mostrarErros(erro); return; }
        }

        const alteracoes = idsEmEdicao.map((idDoc, i) => ({
          id: idDoc,
          dados: Object.assign({}, dados, {
            tipo_documento: docs[i].tipo_documento,
            rodada_revisao: docs[i].rodada_revisao
          })
        }));
        const atualizados = await APP.Store.atualizarVarios(alteracoes);

        let criados = [];
        if (acrescimos.length) {
          criados = await APP.Store.criarVarios(acrescimos.map((d) =>
            Object.assign({}, dados, {
              tipo_documento: d.tipo_documento,
              rodada_revisao: d.rodada_revisao
            })));
        }

        UI.toast('Remessa atualizada',
          atualizados.length + (atualizados.length === 1 ? ' documento' : ' documentos') +
          ' atualizado(s)' +
          (criados.length
            ? ' e ' + criados.length + ' acrescentado(s): ' +
              criados.map((r) => r.tipo_documento).join(', ')
            : '') + '.', 'ok', 5000);

        /* Recarrega para que os acréscimos passem a ser linhas fixas. */
        carregar(idEmEdicao);
      } else if (dados.fase === 'ADF') {
        const remessa = registrosDaEntrada(dados);
        if (!remessa.length) {
          mostrarErros(['Informe ao menos um documento nesta remessa de ADF.']);
          return;
        }
        const repetidos = editorDocumentos ? editorDocumentos.duplicados() : [];
        if (repetidos.length) {
          mostrarErros(['Documento repetido na remessa: ' + repetidos.join(', ') +
            '. Cada documento entra uma vez só — se ele voltou em outra revisão, ' +
            'registre uma remessa separada.']);
          return;
        }
        const criados = await APP.Store.criarVarios(remessa);
        UI.toast(
          criados.length === 1 ? 'Registro criado' : criados.length + ' registros criados',
          criados[0].equipamento_tag + ' · ' +
            criados.map((r) => r.tipo_documento + ' ' + r.rodada_revisao).join(' · '),
          'ok'
        );
        /* A próxima remessa costuma ser do mesmo pacote — vale preservar o
           equipamento e o fornecedor, não só cliente e projeto. */
        limpar({
          cliente: dados.cliente,
          projeto: dados.projeto,
          fase: dados.fase,
          equipamento_tag: dados.equipamento_tag,
          fornecedor: dados.fornecedor,
          /* Cadastro retroativo costuma vir em série. */
          sem_data: dados.sem_data
        });
      } else {
        const criado = await APP.Store.criar(dados);
        UI.toast('Registro criado', criado.equipamento_tag + ' · ' + criado.rodada_revisao, 'ok');
        limpar({
          cliente: dados.cliente,
          projeto: dados.projeto,
          fase: dados.fase
        });
      }
      preencherSeletor();
      atualizarPreview();
    } catch (e) {
      if (e && e.name === 'ValidationError') {
        mostrarErros(e.erros);
      } else {
        console.error(e);
        mostrarErros([e.message || 'Falha inesperada ao salvar.']);
      }
    }
  }

  /**
   * Em ADF a edição é da remessa, então a exclusão também é: o formulário
   * mostra os N documentos do envelope e não haveria como dizer qual deles o
   * botão apagaria. Para tirar UM documento, use a lixeira da linha dele na
   * aba Dados Brutos — a confirmação abaixo lista tudo o que será removido.
   */
  async function excluir() {
    if (!idEmEdicao) return;
    const r = APP.Store.obter(idEmEdicao);
    const alvos = idsEmEdicao.length ? idsEmEdicao : [idEmEdicao];
    const docs = alvos.map((id) => APP.Store.obter(id)).filter(Boolean);

    const ok = await UI.confirmar(
      docs.length > 1
        ? 'Excluir a remessa inteira de ' + r.equipamento_tag + ' (' +
          (r.sem_data ? 'sem data' : D.toBR(r.data_recebimento)) + ')? Serão removidos ' + docs.length +
          ' registros: ' + docs.map((x) => x.tipo_documento + ' ' + x.rodada_revisao).join(', ') +
          '. Para tirar só um documento, use a lixeira da linha dele em Dados Brutos.'
        : 'Excluir a rodada ' + (r ? r.equipamento_tag + ' · ' + r.rodada_revisao : '') + '? ' +
          'Os SLAs das rodadas seguintes serão recalculados.',
      'Excluir'
    );
    if (!ok) return;

    for (const id of alvos) await APP.Store.remover(id);
    UI.toast(docs.length > 1 ? 'Remessa excluída' : 'Registro excluído',
      docs.length > 1 ? docs.length + ' registros removidos.' : null, 'ok');
    definirModo('novo');
    limpar();
  }

  /* =====================================================================
   * Inicialização
   * =================================================================== */

  function init() {
    /* Status */
    const selStatus = $('#f-status');
    selStatus.innerHTML = '';
    STATUS_LIST.forEach((s) => selStatus.appendChild(el('option', { value: s, text: s })));
    selStatus.value = STATUS.ENGENHARIA;

    /* Datalists estáticos */
    UI.preencherDatalist('dl-revisao', SUGESTOES_REVISAO);
    UI.preencherDatalist('dl-tipo-doc', SUGESTOES_TIPO_DOC);

    UI.ligarUppercase($('#form-registro'));
    aplicarRegraFase();

    /* Editor de disciplinas — mesmo componente usado no dashboard. */
    editorDisciplinas = APP.Disciplinas.criar($('#form-disciplinas'), {
      onChange: atualizarPreview
    });

    /* Editor de pausas: varios intervalos de espera de cliente no mesmo periodo.
       Mexer nas pausas muda o liquido, entao tambem re-sincroniza as
       disciplinas (o total disponivel para ratear diminui). */
    editorPausas = APP.Pausas.criar($('#form-pausas'), {
      onChange: function () {
        sincronizarDisciplinas(undefined);
        atualizarPreview();
      }
    });

    /* Editor da remessa de ADF: N documentos, cada um com revisão própria.
       Ele consulta o estado de cada cadeia (em que revisão o documento parou,
       com quem está) e a Lista de Documentos do pacote. */
    editorDocumentos = APP.Documentos.criar($('#form-documentos'), {
      onChange: atualizarPreview,
      contexto: contextoAtual,
      cadeiaDe: cadeiaDoDocumento,
      jaNaRemessa: documentosDaRemessaEmEdicao,
      onAbrirLD: (ctx) => APP.Dashboard.abrirListaDocs(ctx)
    });

    /* Eventos */
    UI.initSegmented('#modo-toggle', 'modo', (m) => {
      definirModo(m);
      if (m === 'novo') limpar();
    });

    $('#f-fase').addEventListener('change', () => {
      aplicarRegraFase();
      sincronizarDisciplinas(undefined);
      atualizarPreview();
    });

    $('#f-seletor').addEventListener('change', function () {
      if (this.value) carregar(this.value);
      else {
        idEmEdicao = null;
        idsEmEdicao = [];
        $('#btn-excluir').classList.add('is-hidden');
        limpar();
      }
    });

    selStatus.addEventListener('change', () => {
      statusTocadoManualmente = true;
      $('#hint-status').textContent = 'Responsável definido manualmente.';
      /* Sair de "Aprovado" reesconde a opção em ADF. */
      aplicarRegraResponsavel();
      /* Trocar o responsável muda quanto tempo vai para a Engenharia — e,
         portanto, quantos dias há para distribuir entre as disciplinas. */
      sincronizarDisciplinas(undefined);
      atualizarPreview();
    });

    $('#f-sem-data').addEventListener('change', () => {
      aplicarRegraSemData();
      sincronizarDisciplinas(undefined);
      atualizarPreview();
    });

    /* Datas recalculam a prévia e o total disponível para as disciplinas. */
    const recalcular = UI.debounce(() => {
      sincronizarDisciplinas(undefined);
      atualizarPreview();
    }, 150);
    ['f-recebimento', 'f-envio'].forEach((id) => {
      $('#' + id).addEventListener('change', recalcular);
      $('#' + id).addEventListener('input', recalcular);
    });

    /* A sugestão de responsável depende da cadeia, ou seja, da identificação.
       A identificação também define o escopo da Lista de Documentos e o
       estado de cada documento da remessa — daí o aviso ao editor. */
    const recalcularIdent = UI.debounce(() => {
      if (editorDocumentos) editorDocumentos.atualizarContexto();
      sugerirStatus();
      atualizarPreview();
    }, 350);
    ['f-cliente', 'f-projeto', 'f-equipamento', 'f-fornecedor', 'f-revisao', 'f-grd'].forEach((id) => {
      $('#' + id).addEventListener('input', recalcularIdent);
    });

    /* A LD é um cadastro à parte: quando ela muda, o editor precisa reofertar
       o que ainda falta vir. */
    if (APP.ListaDocs) {
      APP.ListaDocs.onChange(() => {
        if (editorDocumentos) editorDocumentos.atualizarContexto();
      });
    }

    $('#form-registro').addEventListener('submit', salvar);
    $('#btn-limpar').addEventListener('click', () => { limpar(); UI.toast('Formulário limpo', null, 'ok', 1800); });
    $('#btn-excluir').addEventListener('click', excluir);

    /* Ao mudar a base, o seletor e a prévia precisam refletir o novo estado. */
    APP.Store.onChange(() => {
      if (modo === 'atualizar') preencherSeletor();
      atualizarDatalists();
    });

    atualizarDatalists();
    atualizarPreview();
  }

  /** Datalists dinâmicos alimentados pelos dados já cadastrados. */
  function atualizarDatalists() {
    const base = APP.Store.cache();
    UI.preencherDatalist('dl-cliente', UI.distintos(base, 'cliente'));
    UI.preencherDatalist('dl-projeto', UI.distintos(base, 'projeto'));
    UI.preencherDatalist('dl-equipamento', UI.distintos(base, 'equipamento_tag'));
    UI.preencherDatalist('dl-fornecedor', UI.distintos(base, 'fornecedor'));
    /* O datalist de tipo de documento aprende com três fontes: as sugestões
       fixas, o que já foi registrado e o que está PLANEJADO na Lista de
       Documentos — esta última é a que interessa no começo de uma ADF, quando
       ainda não há registro nenhum. */
    const tipos = UI.distintos(base, 'tipo_documento');
    const daLD = APP.ListaDocs ? UI.distintos(APP.ListaDocs.cache(), 'tipo_documento') : [];
    UI.preencherDatalist('dl-tipo-doc',
      Array.from(new Set(SUGESTOES_TIPO_DOC.concat(tipos, daLD))).sort());

    /* GRDs já usadas, em ordem natural (GRD 2 antes de GRD 10). O número é do
       fornecedor, então não damos palpite: só oferecemos o que já existe. */
    UI.preencherDatalist('dl-grd', UI.distintos(base, 'grd')
      .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true })));
  }

  APP.Form = {
    init, carregar, novaRodadaDe, novaRemessaDe, adicionarDocumentoNaRemessa,
    definirModo, limpar, atualizarPreview
  };
})(window);
