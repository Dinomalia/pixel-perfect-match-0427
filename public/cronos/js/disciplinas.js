/* =============================================================================
 * disciplinas.js — Editor de rateio do tempo de Engenharia por disciplina.
 *
 * É UM componente só, montado em dois lugares:
 *   - no Formulário de Entrada (aba 1), junto do período que está sendo criado;
 *   - dentro do detalhamento de Engenharia (aba 3), ao clicar na rosca.
 *
 * Assim as duas telas compartilham as mesmas regras de soma, arredondamento e
 * validação — não há duas implementações para divergir.
 *
 * API:
 *   const ed = APP.Disciplinas.criar(container, { onChange });
 *   ed.definir({ MECANICA: 5 }, totalEngenharia);
 *   ed.valores();   // -> { MECANICA: 5 }
 *   ed.restante();  // -> dias ainda não distribuídos
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const UI = APP.UI;
  const { el, esc } = UI;
  const { DISCIPLINAS_PADRAO } = APP.CONFIG;

  const ID_DATALIST = 'dl-disciplinas-global';

  /** Datalist compartilhado: sugestões padrão + o que já existe na base. */
  function atualizarSugestoes() {
    let dl = document.getElementById(ID_DATALIST);
    if (!dl) {
      dl = el('datalist', { id: ID_DATALIST });
      document.body.appendChild(dl);
    }
    const usadas = new Set();
    APP.Store.cache().forEach((r) => {
      Object.keys(r.disciplinas || {}).forEach((k) => usadas.add(k));
    });
    const todas = Array.from(new Set(DISCIPLINAS_PADRAO.concat(Array.from(usadas))))
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    dl.innerHTML = '';
    todas.forEach((v) => dl.appendChild(el('option', { value: v })));
  }

  function arred(n) {
    return Math.round(n * 100) / 100;
  }

  /**
   * @param {HTMLElement} container onde montar
   * @param {{onChange?:Function, compacto?:boolean}} opcoes
   */
  function criar(container, opcoes) {
    const cfg = opcoes || {};
    let total = 0;         // dias de Engenharia do período
    let linhas = [];       // [{nome, dias}]
    let habilitado = true;

    container.classList.add('disc-editor');
    container.innerHTML =
      '<div class="disc-linhas"></div>' +
      '<div class="disc-acoes">' +
        '<button type="button" class="btn btn--ghost btn--sm disc-add">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"></path></svg>' +
          'Adicionar disciplina</button>' +
        '<button type="button" class="btn btn--ghost btn--sm disc-resto" ' +
          'title="Joga todo o saldo restante na última disciplina">Completar saldo</button>' +
      '</div>' +
      '<div class="disc-resumo">' +
        '<div class="disc-resumo__topo">' +
          '<span class="disc-resumo__rot">Distribuído</span>' +
          '<strong class="disc-resumo__val"></strong>' +
        '</div>' +
        '<div class="progress"><div class="progress__fill"></div></div>' +
        '<p class="disc-resumo__msg"></p>' +
      '</div>';

    const elLinhas = container.querySelector('.disc-linhas');
    const elVal = container.querySelector('.disc-resumo__val');
    const elFill = container.querySelector('.progress__fill');
    const elMsg = container.querySelector('.disc-resumo__msg');
    const btnAdd = container.querySelector('.disc-add');
    const btnResto = container.querySelector('.disc-resto');

    function somar() {
      return arred(linhas.reduce((s, l) => s + (isFinite(l.dias) ? l.dias : 0), 0));
    }

    function restante() {
      return arred(total - somar());
    }

    function notificar() {
      if (cfg.onChange) cfg.onChange(valores(), restante(), total);
    }

    function valores() {
      const out = {};
      linhas.forEach((l) => {
        const nome = (l.nome || '').trim().toUpperCase();
        if (!nome || !isFinite(l.dias) || l.dias <= 0) return;
        out[nome] = arred((out[nome] || 0) + l.dias);
      });
      return out;
    }

    function renderResumo() {
      const soma = somar();
      const resta = restante();
      const pct = total > 0 ? Math.min(100, (soma / total) * 100) : 0;

      elVal.textContent = UI.num(soma) + ' de ' + UI.num(total) + ' d';
      elFill.style.width = pct + '%';
      elFill.className = 'progress__fill' +
        (soma > total ? ' is-atrasado' : (resta > 0 ? ' is-atencao' : ''));

      container.classList.toggle('is-excedido', soma > total);
      container.classList.toggle('is-completo', total > 0 && resta === 0 && soma > 0);

      if (!habilitado) {
        elMsg.textContent = 'Disponível apenas em períodos com responsável “Com Engenharia” ou “Aprovado”.';
        elMsg.className = 'disc-resumo__msg muted';
      } else if (total <= 0) {
        elMsg.textContent = 'Informe o Fim do Período para saber quantos dias distribuir.';
        elMsg.className = 'disc-resumo__msg muted';
      } else if (soma > total) {
        elMsg.textContent = 'Excedeu em ' + UI.num(soma - total) + ' dia(s). Não é possível salvar assim.';
        elMsg.className = 'disc-resumo__msg is-erro';
      } else if (resta > 0) {
        elMsg.textContent = 'Faltam ' + UI.num(resta) + ' dia(s) para fechar o período.';
        elMsg.className = 'disc-resumo__msg is-alerta';
      } else if (soma === 0) {
        elMsg.textContent = 'Nenhuma disciplina informada — os ' + UI.num(total) +
          ' dia(s) ficam como “Não alocado”.';
        elMsg.className = 'disc-resumo__msg muted';
      } else {
        elMsg.textContent = 'Distribuição fechada.';
        elMsg.className = 'disc-resumo__msg is-ok';
      }

      btnResto.disabled = !habilitado || total <= 0 || resta <= 0 || !linhas.length;
      btnAdd.disabled = !habilitado;
    }

    function renderLinhas() {
      elLinhas.innerHTML = '';
      if (!linhas.length) {
        elLinhas.appendChild(el('p', {
          class: 'muted small',
          text: habilitado
            ? 'Nenhuma disciplina informada ainda.'
            : 'Não aplicável a este período.'
        }));
        return;
      }

      linhas.forEach((l, i) => {
        const linha = el('div', { class: 'disc-linha' });

        const inNome = el('input', {
          type: 'text', class: 'disc-nome', list: ID_DATALIST,
          placeholder: 'EX: MECANICA', value: l.nome || '',
          autocomplete: 'off', spellcheck: 'false', disabled: habilitado ? null : 'disabled'
        });
        inNome.addEventListener('input', function () {
          const pos = this.selectionStart;
          this.value = this.value.toUpperCase();
          try { this.setSelectionRange(pos, pos); } catch (e) { /* noop */ }
          linhas[i].nome = this.value;
          notificar();
        });

        const inDias = el('input', {
          type: 'number', class: 'disc-dias', min: '0', step: '0.5',
          placeholder: '0', value: isFinite(l.dias) && l.dias > 0 ? String(l.dias) : '',
          disabled: habilitado ? null : 'disabled'
        });
        inDias.addEventListener('input', function () {
          const v = parseFloat(this.value);
          linhas[i].dias = isFinite(v) && v > 0 ? arred(v) : 0;
          renderResumo();
          notificar();
        });

        const btnRm = el('button', {
          type: 'button', class: 'disc-remover', title: 'Remover',
          html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"></path></svg>',
          disabled: habilitado ? null : 'disabled'
        });
        btnRm.addEventListener('click', () => {
          linhas.splice(i, 1);
          renderLinhas();
          renderResumo();
          notificar();
        });

        linha.appendChild(inNome);
        linha.appendChild(inDias);
        linha.appendChild(el('span', { class: 'disc-un', text: 'd' }));
        linha.appendChild(btnRm);
        elLinhas.appendChild(linha);
      });
    }

    btnAdd.addEventListener('click', () => {
      const resta = restante();
      linhas.push({ nome: '', dias: resta > 0 ? resta : 0 });
      renderLinhas();
      renderResumo();
      notificar();
      const ultimos = elLinhas.querySelectorAll('.disc-nome');
      if (ultimos.length) ultimos[ultimos.length - 1].focus();
    });

    btnResto.addEventListener('click', () => {
      const resta = restante();
      if (resta <= 0 || !linhas.length) return;
      linhas[linhas.length - 1].dias = arred((linhas[linhas.length - 1].dias || 0) + resta);
      renderLinhas();
      renderResumo();
      notificar();
    });

    /**
     * @param {object} mapa  { MECANICA: 5, ... }
     * @param {number} totalEngenharia dias de Engenharia do período
     * @param {boolean} aceita se o período credita tempo à Engenharia
     */
    function definir(mapa, totalEngenharia, aceita) {
      total = isFinite(totalEngenharia) ? arred(totalEngenharia) : 0;
      habilitado = aceita !== false;
      linhas = Object.keys(mapa || {}).map((k) => ({ nome: k, dias: Number(mapa[k]) || 0 }));
      atualizarSugestoes();
      renderLinhas();
      renderResumo();
    }

    renderLinhas();
    renderResumo();

    return {
      definir: definir,
      valores: valores,
      restante: restante,
      total: () => total,
      excedido: () => somar() > total
    };
  }

  APP.Disciplinas = { criar, atualizarSugestoes };
})(window);
