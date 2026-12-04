/* =============================================================================
 * documentos.js — Editor de documentos de uma REMESSA de ADF.
 *
 * O problema que ele resolve: em ADF o fornecedor não manda um documento por
 * vez. Ele manda um pacote — 1 desenho na REV 2, 1 folha de dados na REV 3, 1
 * plano de pintura na REV 0 —, e o pacote seguinte é outro conjunto, com
 * outras revisões. Um único campo "tipo de documento" com uma única revisão
 * não descreve isso.
 *
 * Cada linha aqui é um DOCUMENTO com REVISÃO PRÓPRIA. Ao salvar, o formulário
 * cria UM REGISTRO POR LINHA, todos com as mesmas datas, o mesmo responsável e
 * as mesmas pausas. Isso é obrigatório, não uma escolha de conveniência:
 *   - a cadeia de ADF é ...·FORNECEDOR·TIPO_DOCUMENTO, ou seja, cada documento
 *     tem sua própria linha do tempo e sua própria sequência de revisões;
 *   - a identidade auditável Eng+Forn+Cliente+Bloqueado == Duração vale por
 *     registro, e um registro com três documentos não teria uma duração só.
 *
 * O editor também mostra, por linha, em que revisão aquele documento parou e
 * com quem ele está — é o que evita registrar a REV 3 de algo que ainda está
 * na REV 1, e é a informação que o usuário teria de ir buscar na grade.
 *
 * API:
 *   const ed = APP.Documentos.criar(container, {
 *     onChange,     // () => void, a cada alteração
 *     contexto,     // () => ({cliente, projeto, equipamento_tag, fornecedor})
 *     cadeiaDe,     // (tipoDoc) => ({revisao, status, qtdRodadas, aprovada})|null
 *     onAbrirLD     // () => void, abre a Lista de Documentos
 *   });
 *   ed.definir([{ tipo_documento, rodada_revisao }], { fixas:0 });
 *   ed.valores();   // -> [{ tipo_documento, rodada_revisao }]
 *   ed.atualizarContexto();  // re-lê cadeias e LD sem perder o que foi digitado
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const UI = APP.UI;
  const { el, esc } = UI;

  function criar(container, opcoes) {
    const cfg = opcoes || {};
    let linhas = [];
    /* Quantas linhas do topo já EXISTEM como registro (modo atualizar). Elas
       não podem ser removidas daqui — excluir registro é outra ação, com
       confirmação própria. As demais linhas são acréscimos à remessa. */
    let fixas = 0;
    let ldAberta = false;

    container.classList.add('doc-editor');
    container.innerHTML =
      '<div class="doc-linhas"></div>' +
      '<div class="doc-acoes">' +
        '<button type="button" class="btn btn--ghost btn--sm doc-add">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"></path></svg>' +
          '<span class="doc-add__texto">Adicionar documento</span></button>' +
        '<button type="button" class="btn btn--ghost btn--sm doc-da-ld">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"></path></svg>' +
          '<span class="doc-da-ld__texto">Da Lista de Documentos</span></button>' +
        '<span class="doc-total"></span>' +
      '</div>' +
      '<div class="doc-ld-painel is-hidden"></div>';

    const elLinhas = container.querySelector('.doc-linhas');
    const elTotal = container.querySelector('.doc-total');
    const elPainelLD = container.querySelector('.doc-ld-painel');
    const btnAdd = container.querySelector('.doc-add');
    const btnLD = container.querySelector('.doc-da-ld');

    /* ---------------------------------------------------------------- */

    function contexto() {
      return (cfg.contexto ? cfg.contexto() : null) || {};
    }

    function cadeiaDe(tipo) {
      if (!cfg.cadeiaDe || !tipo) return null;
      return cfg.cadeiaDe(tipo);
    }

    function valores() {
      return linhas
        .filter((l) => (l.tipo_documento || '').trim() || (l.rodada_revisao || '').trim())
        .map((l) => ({
          tipo_documento: (l.tipo_documento || '').trim().toUpperCase(),
          rodada_revisao: (l.rodada_revisao || '').trim().toUpperCase()
        }));
    }

    function notificar() {
      if (cfg.onChange) cfg.onChange(valores());
    }

    /** Documentos repetidos virariam dois registros na mesma cadeia e data. */
    function duplicados() {
      const vistos = new Set();
      const repetidos = new Set();
      valores().forEach((v) => {
        if (!v.tipo_documento) return;
        if (vistos.has(v.tipo_documento)) repetidos.add(v.tipo_documento);
        vistos.add(v.tipo_documento);
      });
      return Array.from(repetidos);
    }

    /* ---------------------------------------------------------------- */

    /**
     * Itens da LD do escopo corrente que ainda não estão nesta remessa.
     *
     * "Não estão" cobre dois casos: não é uma linha do editor, e — ao editar —
     * não é um documento que já veio nesta mesma entrega. O editor mostra só o
     * registro aberto, então sem `jaNaRemessa` a lista ofereceria de volta os
     * irmãos dele e o usuário só descobriria o problema ao salvar.
     */
    function pendentesDaLD() {
      if (!APP.ListaDocs) return [];
      const ctx = contexto();
      if (!ctx.cliente || !ctx.projeto || !ctx.equipamento_tag || !ctx.fornecedor) return [];
      const fora = new Set(valores().map((v) => v.tipo_documento));
      if (cfg.jaNaRemessa) (cfg.jaNaRemessa() || []).forEach((t) => fora.add(t));
      return APP.ListaDocs
        .porEscopo(APP.ListaDocs.chaveEscopo(ctx))
        .filter((i) => !fora.has(i.tipo_documento));
    }

    function renderBotaoLD() {
      const n = pendentesDaLD().length;
      const texto = btnLD.querySelector('.doc-da-ld__texto');
      texto.textContent = n
        ? 'Da Lista de Documentos (' + n + ')'
        : 'Lista de Documentos';
      btnAdd.querySelector('.doc-add__texto').textContent = fixas
        ? 'Adicionar documento a esta remessa'
        : 'Adicionar documento';
    }

    function renderPainelLD() {
      if (!ldAberta) {
        elPainelLD.classList.add('is-hidden');
        elPainelLD.innerHTML = '';
        return;
      }
      const ctx = contexto();
      const completo = ctx.cliente && ctx.projeto && ctx.equipamento_tag && ctx.fornecedor;
      const pendentes = pendentesDaLD();
      elPainelLD.classList.remove('is-hidden');

      if (!completo) {
        elPainelLD.innerHTML =
          '<p class="muted small">Preencha cliente, projeto, equipamento e fornecedor ' +
          'para ver a Lista de Documentos deste pacote.</p>' +
          '<div class="doc-ld-painel__acoes">' +
            '<button type="button" class="btn btn--ghost btn--sm doc-ld-abrir">Gerenciar Lista de Documentos</button>' +
          '</div>';
      } else if (!pendentes.length) {
        const total = APP.ListaDocs.porEscopo(APP.ListaDocs.chaveEscopo(ctx)).length;
        elPainelLD.innerHTML =
          '<p class="muted small">' + (total
            ? 'Todos os ' + total + ' documentos da Lista já estão nesta remessa.'
            : 'Ainda não há Lista de Documentos cadastrada para ' +
              esc(APP.ListaDocs.rotuloEscopo(ctx)) + '.') + '</p>' +
          '<div class="doc-ld-painel__acoes">' +
            '<button type="button" class="btn btn--ghost btn--sm doc-ld-abrir">' +
              (total ? 'Gerenciar Lista de Documentos' : 'Cadastrar Lista de Documentos') +
            '</button>' +
          '</div>';
      } else {
        elPainelLD.innerHTML =
          '<div class="doc-ld-painel__cab">' +
            '<strong>Lista de Documentos — ' + esc(APP.ListaDocs.rotuloEscopo(ctx)) + '</strong>' +
            '<span class="muted small">Marque o que veio nesta remessa. A revisão ' +
              'sugerida é a próxima da que já está registrada.</span>' +
          '</div>' +
          '<ul class="doc-ld-lista">' +
            pendentes.map((i, k) => {
              const cad = cadeiaDe(i.tipo_documento);
              const sugestao = cad
                ? (APP.Engine.proximaRevisao(cad.revisao) || cad.revisao)
                : (i.revisao_prevista || 'REV 0');
              const estado = cad
                ? (cad.aprovada
                    ? 'aprovado na ' + esc(cad.revisao)
                    : 'hoje na ' + esc(cad.revisao) + ' · ' + esc(cad.status))
                : 'ainda não enviado';
              return '<li>' +
                '<label>' +
                  '<input type="checkbox" data-k="' + k + '">' +
                  '<span class="doc-ld-lista__nome">' +
                    (i.codigo ? '<code>' + esc(i.codigo) + '</code> ' : '') +
                    esc(i.tipo_documento) + '</span>' +
                  '<span class="doc-ld-lista__estado muted small">' + estado + '</span>' +
                '</label>' +
                '<input type="text" class="doc-ld-lista__rev" data-k="' + k + '" ' +
                  'value="' + esc(sugestao) + '" list="dl-revisao" aria-label="Revisão">' +
              '</li>';
            }).join('') +
          '</ul>' +
          '<div class="doc-ld-painel__acoes">' +
            '<button type="button" class="btn btn--ghost btn--sm doc-ld-todos">Marcar todos</button>' +
            '<button type="button" class="btn btn--secondary btn--sm doc-ld-add">Adicionar selecionados</button>' +
            '<button type="button" class="btn btn--ghost btn--sm doc-ld-abrir">Gerenciar Lista</button>' +
          '</div>';

        elPainelLD.querySelectorAll('.doc-ld-lista__rev')
          .forEach((n) => UI.forcarUppercase(n));

        elPainelLD.querySelector('.doc-ld-todos').addEventListener('click', () => {
          const caixas = elPainelLD.querySelectorAll('input[type="checkbox"]');
          const marcarTudo = Array.prototype.some.call(caixas, (c) => !c.checked);
          caixas.forEach((c) => { c.checked = marcarTudo; });
        });

        elPainelLD.querySelector('.doc-ld-add').addEventListener('click', () => {
          const escolhidos = [];
          elPainelLD.querySelectorAll('input[type="checkbox"]:checked').forEach((c) => {
            const k = c.dataset.k;
            const rev = elPainelLD.querySelector('.doc-ld-lista__rev[data-k="' + k + '"]');
            escolhidos.push({
              tipo_documento: pendentes[k].tipo_documento,
              rodada_revisao: rev ? rev.value.trim().toUpperCase() : ''
            });
          });
          if (!escolhidos.length) {
            UI.toast('Nenhum documento marcado', 'Marque ao menos um item da lista.', 'warn', 2600);
            return;
          }
          /* Linhas em branco só ocupam espaço depois de trazer a lista. */
          linhas = linhas.filter((l) => (l.tipo_documento || '').trim());
          escolhidos.forEach((e) => linhas.push(e));
          ldAberta = false;
          renderTudo();
          notificar();
          UI.toast('Documentos adicionados',
            escolhidos.length + (escolhidos.length === 1 ? ' documento' : ' documentos') +
            ' da Lista. Confira as revisões.', 'ok', 3000);
        });
      }

      const abrir = elPainelLD.querySelector('.doc-ld-abrir');
      if (abrir && cfg.onAbrirLD) {
        abrir.addEventListener('click', () => cfg.onAbrirLD(contexto()));
      }
    }

    /* ---------------------------------------------------------------- */

    /** Texto de apoio da linha: onde aquele documento está hoje. */
    function textoEstado(l) {
      const tipo = (l.tipo_documento || '').trim().toUpperCase();
      if (!tipo) return { txt: 'Informe o documento.', classe: 'muted' };

      const cad = cadeiaDe(tipo);
      if (!cad) {
        return { txt: 'Primeira vez que este documento aparece nesta cadeia.', classe: 'muted' };
      }
      if (cad.aprovada) {
        return {
          txt: 'Já aprovado na ' + cad.revisao + '. Registrar nova rodada reabre o documento.',
          classe: 'is-alerta'
        };
      }
      const rev = (l.rodada_revisao || '').trim().toUpperCase();
      const sugerida = APP.Engine.proximaRevisao(cad.revisao);
      const base = 'Última: ' + cad.revisao + ' · ' + cad.status +
        ' · ' + cad.qtdRodadas + (cad.qtdRodadas === 1 ? ' período' : ' períodos');
      if (rev && rev === cad.revisao) {
        return { txt: base + ' — mesma revisão, é a continuação dela.', classe: 'muted' };
      }
      if (rev && sugerida && rev !== sugerida) {
        return { txt: base + ' — a próxima seria ' + sugerida + '.', classe: 'is-alerta' };
      }
      return { txt: base, classe: 'muted' };
    }

    function atualizarEstadoDaLinha(i) {
      const bloco = elLinhas.children[i];
      if (!bloco) return;
      const alvo = bloco.querySelector('.doc-linha__estado');
      if (!alvo) return;
      const e = textoEstado(linhas[i]);
      alvo.textContent = e.txt;
      alvo.className = 'doc-linha__estado hint ' + e.classe;
    }

    function renderLinhas() {
      elLinhas.innerHTML = '';
      if (!linhas.length) {
        elLinhas.appendChild(el('p', {
          class: 'muted small',
          text: 'Nenhum documento nesta remessa. Use “Adicionar documento” ou traga a Lista.'
        }));
        return;
      }

      const repetidos = duplicados();

      linhas.forEach((l, i) => {
        const tipo = (l.tipo_documento || '').trim().toUpperCase();
        const ehFixa = i < fixas;
        const bloco = el('div', {
          class: 'doc-linha' +
            (tipo && repetidos.indexOf(tipo) >= 0 ? ' is-duplicado' : '') +
            (ehFixa ? ' is-fixa' : '') +
            (fixas && !ehFixa ? ' is-nova' : '')
        });

        const cab = el('div', { class: 'doc-linha__cab' });
        cab.appendChild(el('span', {
          class: 'doc-linha__n',
          text: ehFixa ? 'Documento em edição' : 'Documento ' + (i + 1)
        }));
        if (fixas) {
          cab.appendChild(el('span', {
            class: 'chip chip--mini ' + (ehFixa ? 'chip--muted' : 'chip--adf'),
            text: ehFixa ? 'já registrado' : 'novo nesta remessa'
          }));
        }
        if (!ehFixa) {
          const btnRm = el('button', {
            type: 'button', class: 'doc-remover', title: 'Remover este documento',
            html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"></path></svg>'
          });
          btnRm.addEventListener('click', () => {
            linhas.splice(i, 1);
            renderTudo();
            notificar();
          });
          cab.appendChild(btnRm);
        }
        bloco.appendChild(cab);

        const campos = el('div', { class: 'doc-linha__campos' });

        /* Tipo do documento */
        const fTipo = el('div', { class: 'field' });
        fTipo.appendChild(el('label', { text: 'Tipo de Documento' }));
        const inTipo = el('input', {
          type: 'text', list: 'dl-tipo-doc', autocomplete: 'off',
          placeholder: 'EX: FOLHA DE DADOS', value: l.tipo_documento || ''
        });
        UI.forcarUppercase(inTipo);
        inTipo.addEventListener('input', function () {
          linhas[i].tipo_documento = this.value;
          /* Só o que não recria os campos: redesenhar as linhas aqui tiraria o
             foco do usuário no meio da digitação. O resumo entra porque uma
             linha em branco não conta como documento — sem ele, o "N registros
             serão criados" fica parado no valor de antes. */
          atualizarEstadoDaLinha(i);
          renderResumo();
          renderBotaoLD();
          notificar();
        });
        inTipo.addEventListener('change', function () {
          /* Ao fechar o campo já dá para sugerir a revisão seguinte — sem
             sobrescrever nada que o usuário tenha digitado. */
          const cad = cadeiaDe(this.value.trim().toUpperCase());
          if (cad && !cad.aprovada && !(linhas[i].rodada_revisao || '').trim()) {
            const prox = APP.Engine.proximaRevisao(cad.revisao);
            if (prox) {
              linhas[i].rodada_revisao = prox;
              renderTudo();
              notificar();
            }
          }
        });
        fTipo.appendChild(inTipo);

        /* Revisão própria daquele documento */
        const fRev = el('div', { class: 'field field--rev' });
        fRev.appendChild(el('label', { text: 'Revisão' }));
        const inRev = el('input', {
          type: 'text', list: 'dl-revisao', autocomplete: 'off',
          placeholder: 'EX: REV 2', value: l.rodada_revisao || ''
        });
        UI.forcarUppercase(inRev);
        inRev.addEventListener('input', function () {
          linhas[i].rodada_revisao = this.value;
          atualizarEstadoDaLinha(i);
          renderResumo();
          notificar();
        });
        fRev.appendChild(inRev);

        campos.appendChild(fTipo);
        campos.appendChild(fRev);
        bloco.appendChild(campos);

        const e = textoEstado(l);
        bloco.appendChild(el('small', { class: 'doc-linha__estado hint ' + e.classe, text: e.txt }));

        elLinhas.appendChild(bloco);
      });
    }

    function renderResumo() {
      const v = valores();
      const repetidos = duplicados();
      const semRev = v.filter((x) => x.tipo_documento && !x.rodada_revisao).length;
      const semTipo = v.filter((x) => !x.tipo_documento).length;

      const novos = Math.max(0, v.length - fixas);

      let txt;
      let classe = 'doc-total';
      if (!v.length) {
        txt = 'Nenhum documento — a ADF exige ao menos um.';
        classe += ' is-alerta';
      } else {
        txt = v.length + (v.length === 1 ? ' documento' : ' documentos') + ' nesta remessa';
        /* Ao editar, o recado é o que vai acontecer: os documentos que já
           existem no envelope são ATUALIZADOS, os acrescentados são CRIADOS. */
        if (fixas) {
          const atualizados = Math.min(fixas, v.length);
          txt += ' · ' + atualizados +
            (atualizados === 1 ? ' atualizado' : ' atualizados') +
            (novos ? ', ' + novos + (novos === 1 ? ' novo' : ' novos') : '');
        } else {
          txt += ' · ' + v.length +
            (v.length === 1 ? ' registro será criado' : ' registros serão criados');
        }
        if (repetidos.length) {
          txt += ' · documento repetido: ' + repetidos.join(', ');
          classe += ' is-erro';
        } else if (semTipo) {
          txt += ' · ' + semTipo + ' sem o tipo preenchido';
          classe += ' is-erro';
        } else if (semRev) {
          txt += ' · ' + semRev + ' sem revisão';
          classe += ' is-erro';
        }
      }
      elTotal.textContent = txt;
      elTotal.className = classe;
      container.classList.toggle('is-invalido', !!repetidos.length);
    }

    function renderTudo() {
      renderLinhas();
      renderResumo();
      renderBotaoLD();
      renderPainelLD();
    }

    /* ---------------------------------------------------------------- */

    /** Acrescenta uma linha em branco e põe o cursor nela. */
    function acrescentarLinha() {
      linhas.push({ tipo_documento: '', rodada_revisao: '' });
      renderTudo();
      notificar();
      const campos = elLinhas.querySelectorAll('.doc-linha input[type="text"]');
      if (campos.length >= 2) campos[campos.length - 2].focus();
    }

    btnAdd.addEventListener('click', acrescentarLinha);

    btnLD.addEventListener('click', () => {
      ldAberta = !ldAberta;
      btnLD.classList.toggle('is-aberto', ldAberta);
      renderPainelLD();
    });

    /**
     * @param {Array} lista  [{ tipo_documento, rodada_revisao }]
     * @param {{fixas?:number}} opt  quantas linhas do topo já são registros
     *                               existentes (1 no modo atualizar, 0 ao criar)
     */
    function definir(lista, opt) {
      fixas = Math.max(0, (opt && opt.fixas) || 0);
      ldAberta = false;
      btnLD.classList.remove('is-aberto');
      linhas = (lista || []).map((d) => ({
        tipo_documento: d.tipo_documento || '',
        rodada_revisao: d.rodada_revisao || ''
      }));
      fixas = Math.min(fixas, linhas.length);
      if (!linhas.length) linhas.push({ tipo_documento: '', rodada_revisao: '' });
      renderTudo();
    }

    /** Re-lê cadeias e LD (a identificação mudou) sem perder o que foi digitado. */
    function atualizarContexto() {
      linhas.forEach((l, i) => atualizarEstadoDaLinha(i));
      renderBotaoLD();
      if (ldAberta) renderPainelLD();
    }

    definir([], {});

    /** Abre o seletor da Lista de Documentos (usado ao iniciar uma remessa). */
    function abrirPainelLD() {
      ldAberta = true;
      btnLD.classList.add('is-aberto');
      renderPainelLD();
    }

    return {
      definir: definir,
      valores: valores,
      duplicados: duplicados,
      atualizarContexto: atualizarContexto,
      acrescentarLinha: acrescentarLinha,
      abrirPainelLD: abrirPainelLD,
      /** Quantas linhas do topo são registros já existentes. */
      fixas: () => fixas,
      /** Só os acréscimos — viram registros novos. */
      novos: () => valores().slice(fixas),
      invalido: () => container.classList.contains('is-invalido')
    };
  }

  APP.Documentos = { criar };
})(window);
