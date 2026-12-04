/* =============================================================================
 * ui-core.js — Infraestrutura de UI:
 *   navegação por abas, toasts, modais, confirmação, máscara UPPERCASE,
 *   tema claro/escuro, preenchimento de selects e helpers de formatação.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const D = APP.DateUtils;
  const { STATUS, CAMPOS_UPPERCASE } = APP.CONFIG;

  /* =====================================================================
   * Atalhos de DOM
   * =================================================================== */
  const $ = (sel, ctx) => (ctx || document).querySelector(sel);
  const $$ = (sel, ctx) => Array.prototype.slice.call((ctx || document).querySelectorAll(sel));

  function el(tag, attrs, filhos) {
    const n = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => {
        if (k === 'class') n.className = attrs[k];
        else if (k === 'text') n.textContent = attrs[k];
        else if (k === 'html') n.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
      });
    }
    (filhos || []).forEach((c) => n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return n;
  }

  /** Escapa texto para interpolação segura em innerHTML. */
  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* =====================================================================
   * Abas
   * =================================================================== */
  const _tabListeners = [];

  function irParaAba(nome) {
    $$('.tabs__btn').forEach((b) => {
      const ativo = b.dataset.tab === nome;
      b.classList.toggle('is-active', ativo);
      b.setAttribute('aria-selected', ativo ? 'true' : 'false');
    });
    $$('.panel').forEach((p) => p.classList.toggle('is-active', p.id === 'panel-' + nome));
    global.scrollTo({ top: 0, behavior: 'smooth' });
    _tabListeners.forEach((fn) => fn(nome));
  }

  function onAba(fn) { _tabListeners.push(fn); }

  function initTabs() {
    $$('.tabs__btn').forEach((btn) => {
      btn.addEventListener('click', () => irParaAba(btn.dataset.tab));
    });
  }

  /* =====================================================================
   * Segmented controls
   * =================================================================== */
  /**
   * Liga um grupo segmentado. `onChange` recebe o valor do data-attribute.
   * @param {string} sel seletor do container
   * @param {string} attr nome do data-attribute (ex.: 'fase', 'modo')
   */
  function initSegmented(sel, attr, onChange) {
    const wrap = $(sel);
    if (!wrap) return;
    wrap.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.segmented__btn');
      if (!btn || btn.classList.contains('is-active')) return;
      $$('.segmented__btn', wrap).forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      onChange(btn.dataset[attr]);
    });
  }

  function valorSegmented(sel, attr) {
    const ativo = $(sel + ' .segmented__btn.is-active');
    return ativo ? ativo.dataset[attr] : null;
  }

  function setSegmented(sel, attr, valor) {
    const wrap = $(sel);
    if (!wrap) return;
    $$('.segmented__btn', wrap).forEach((b) => {
      b.classList.toggle('is-active', b.dataset[attr] === valor);
    });
  }

  /* =====================================================================
   * UPPERCASE automático
   * =================================================================== */

  /**
   * Aplica UPPERCASE em tempo real preservando a posição do cursor.
   * Marcamos os inputs com [data-uppercase] — o CSS também exibe em caixa
   * alta, então não há "salto" visual durante a digitação.
   */
  function ligarUppercase(escopo) {
    const raiz = escopo || document;
    CAMPOS_UPPERCASE.forEach((campo) => {
      $$('[name="' + campo + '"]', raiz).forEach((input) => {
        if (input.dataset.uppercase) return;
        input.dataset.uppercase = '1';
        input.setAttribute('autocapitalize', 'characters');
        input.setAttribute('spellcheck', 'false');

        input.addEventListener('input', function () {
          const ini = this.selectionStart;
          const fim = this.selectionEnd;
          const novo = this.value.toUpperCase();
          if (novo !== this.value) {
            this.value = novo;
            try { this.setSelectionRange(ini, fim); } catch (e) { /* input type sem seleção */ }
          }
        });

        /* O trim só no blur para não impedir a digitação de espaços internos. */
        input.addEventListener('blur', function () {
          this.value = this.value.trim().replace(/\s{2,}/g, ' ');
        });
      });
    });
  }

  /**
   * Mesma máscara, para um input avulso criado em tempo de execução (linhas de
   * documento, por exemplo). Os campos montados dinamicamente não têm `name`
   * — se tivessem, `form.elements` devolveria uma lista em vez de um campo e a
   * leitura do formulário quebraria —, então `ligarUppercase` não os alcança.
   */
  function forcarUppercase(input) {
    if (!input || input.dataset.uppercase) return input;
    input.dataset.uppercase = '1';
    input.setAttribute('autocapitalize', 'characters');
    input.setAttribute('spellcheck', 'false');
    input.addEventListener('input', function () {
      const ini = this.selectionStart;
      const fim = this.selectionEnd;
      const novo = this.value.toUpperCase();
      if (novo !== this.value) {
        this.value = novo;
        try { this.setSelectionRange(ini, fim); } catch (e) { /* sem seleção */ }
      }
    });
    input.addEventListener('blur', function () {
      this.value = this.value.trim().replace(/\s{2,}/g, ' ');
    });
    return input;
  }

  /* =====================================================================
   * Toasts
   * =================================================================== */
  function toast(titulo, mensagem, tipo, ms) {
    const box = $('#toasts');
    if (!box) return;
    const n = el('div', { class: 'toast toast--' + (tipo || 'info') });
    n.appendChild(el('div', {}, [
      el('strong', { text: titulo }),
      mensagem ? el('p', { text: mensagem }) : document.createTextNode('')
    ]));
    box.appendChild(n);
    const dur = ms || (tipo === 'erro' ? 7000 : 3800);
    setTimeout(() => {
      n.classList.add('is-saindo');
      setTimeout(() => n.remove(), 220);
    }, dur);
  }

  /* =====================================================================
   * Modais
   * =================================================================== */
  function abrirModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    m.hidden = false;
    document.body.style.overflow = 'hidden';
    const foco = m.querySelector('input, select, textarea, button');
    if (foco) setTimeout(() => foco.focus(), 40);
  }

  function fecharModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    m.hidden = true;
    if (!$$('.modal:not([hidden])').length) document.body.style.overflow = '';
  }

  function initModais() {
    $$('.modal').forEach((m) => {
      m.addEventListener('click', (ev) => {
        if (ev.target.hasAttribute('data-fechar') || ev.target.closest('[data-fechar]')) {
          fecharModal(m.id);
        }
      });
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      const abertos = $$('.modal:not([hidden])');
      if (abertos.length) fecharModal(abertos[abertos.length - 1].id);
    });
  }

  /** Confirmação com Promise (substitui window.confirm). */
  function confirmar(mensagem, textoOk) {
    return new Promise((resolve) => {
      const msg = $('#confirm-msg');
      const ok = $('#confirm-ok');
      msg.textContent = mensagem;
      ok.textContent = textoOk || 'Confirmar';

      const novo = ok.cloneNode(true); // remove listeners anteriores
      ok.parentNode.replaceChild(novo, ok);

      const fechar = (valor) => {
        fecharModal('modal-confirm');
        document.removeEventListener('modal-confirm-cancel', aoCancelar);
        resolve(valor);
      };
      const aoCancelar = () => fechar(false);

      novo.addEventListener('click', () => fechar(true));
      const modal = $('#modal-confirm');
      const obs = (ev) => {
        if (ev.target.hasAttribute('data-fechar') || ev.target.closest('[data-fechar]')) {
          modal.removeEventListener('click', obs);
          fechar(false);
        }
      };
      modal.addEventListener('click', obs);
      abrirModal('modal-confirm');
    });
  }

  /* =====================================================================
   * Selects e datalists
   * =================================================================== */

  /** Preenche um <select> preservando o valor selecionado, se ainda existir. */
  function preencherSelect(sel, valores, rotuloTodos) {
    const node = typeof sel === 'string' ? $(sel) : sel;
    if (!node) return;
    const anterior = node.value;
    node.innerHTML = '';
    node.appendChild(el('option', { value: '', text: rotuloTodos || 'Todos' }));
    valores.forEach((v) => {
      const texto = typeof v === 'object' ? v.rotulo : v;
      const valor = typeof v === 'object' ? v.valor : v;
      node.appendChild(el('option', { value: valor, text: texto }));
    });
    if (anterior && valores.some((v) => (typeof v === 'object' ? v.valor : v) === anterior)) {
      node.value = anterior;
    }
  }

  function preencherDatalist(id, valores) {
    const node = document.getElementById(id);
    if (!node) return;
    node.innerHTML = '';
    valores.forEach((v) => node.appendChild(el('option', { value: v })));
  }

  /** Valores distintos de um campo, ordenados alfabeticamente. */
  function distintos(registros, campo) {
    const set = new Set();
    registros.forEach((r) => {
      const v = (r[campo] || '').trim();
      if (v) set.add(v);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }

  /* =====================================================================
   * Formatação
   * =================================================================== */
  const CLASSE_STATUS = {};
  CLASSE_STATUS[STATUS.ENGENHARIA] = 'chip--eng';
  CLASSE_STATUS[STATUS.FORNECEDOR] = 'chip--forn';
  CLASSE_STATUS[STATUS.CLIENTE] = 'chip--cli';
  CLASSE_STATUS[STATUS.APROVADO] = 'chip--ok';

  function chipStatus(status) {
    const cls = CLASSE_STATUS[status] || 'chip--muted';
    return '<span class="chip ' + cls + '">' + esc(status) + '</span>';
  }

  function chipFase(fase) {
    const cls = fase === 'ADF' ? 'chip--adf' : 'chip--patec';
    return '<span class="chip ' + cls + '">' + esc(fase) + '</span>';
  }

  const CLASSE_SITUACAO = {
    'atrasado': 'chip--danger',
    'atencao': 'chip--warn',
    'no-prazo': 'chip--ok',
    'concluido': 'chip--ok',
    'concluido-atraso': 'chip--warn',
    'indefinido': 'chip--muted'
  };

  function chipPrazo(ciclo) {
    if (!ciclo) return '<span class="cel-vazio">—</span>';
    const cls = CLASSE_SITUACAO[ciclo.situacao] || 'chip--muted';
    return '<span class="chip ' + cls + '" title="' + esc(ciclo.situacaoTexto) + '">' +
      esc(ciclo.situacaoTexto) + '</span>';
  }

  /** Número com no máximo 1 casa decimal, em pt-BR. */
  function num(v, casas) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return Number(v).toLocaleString('pt-BR', {
      minimumFractionDigits: 0,
      maximumFractionDigits: casas === undefined ? 1 : casas
    });
  }

  /* =====================================================================
   * Tema
   * =================================================================== */
  function initTema() {
    const btn = $('#btn-tema');
    if (!btn) return;
    btn.addEventListener('click', () => {
      const atual = APP.Settings.get('tema') === 'dark' ? 'light' : 'dark';
      APP.Settings.salvar({ tema: atual });
      if (APP.Dashboard && APP.Dashboard.recolorir) APP.Dashboard.recolorir();
    });
  }

  /* =====================================================================
   * Download de arquivo (CSV / JSON)
   * =================================================================== */
  function baixar(nomeArquivo, conteudo, mime) {
    const blob = new Blob([conteudo], { type: (mime || 'text/plain') + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: nomeArquivo });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 200);
  }

  /** Carimbo de data/hora para nomes de arquivo: 20260817-1435 */
  function carimbo() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
      '-' + p(d.getHours()) + p(d.getMinutes());
  }

  /* =====================================================================
   * Debounce
   * =================================================================== */
  function debounce(fn, ms) {
    let t;
    return function () {
      const args = arguments, ctx = this;
      clearTimeout(t);
      t = setTimeout(() => fn.apply(ctx, args), ms || 200);
    };
  }

  APP.UI = {
    $, $$, el, esc,
    irParaAba, onAba, initTabs,
    initSegmented, valorSegmented, setSegmented,
    ligarUppercase, forcarUppercase,
    toast,
    abrirModal, fecharModal, initModais, confirmar,
    preencherSelect, preencherDatalist, distintos,
    chipStatus, chipFase, chipPrazo, num,
    initTema,
    baixar, carimbo, debounce,
    fmtData: D.toBR
  };
})(window);
