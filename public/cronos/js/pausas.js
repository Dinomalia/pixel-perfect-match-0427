/* =============================================================================
 * pausas.js — Editor de pausas de cliente dentro de um período.
 *
 * Um período pode ter VÁRIAS pausas: o cliente para o processo, responde, o
 * trabalho segue, e mais adiante o cliente para de novo — tudo dentro do mesmo
 * período, com o mesmo responsável. Cada pausa tem suas próprias datas e sua
 * própria justificativa.
 *
 * Compatibilidade: o formato antigo (um único par data_inicio_pausa /
 * data_fim_pausa gravado no próprio registro) continua sendo lido normalmente.
 * Ver APP.Engine.lerPausas() — a adaptação é feita na LEITURA, então nenhum
 * registro antigo precisa ser reescrito.
 *
 * API:
 *   const ed = APP.Pausas.criar(container, { onChange });
 *   ed.definir([{ inicio, fim, justificativa }]);
 *   ed.valores();   // -> mesma forma
 *   ed.total();     // -> dias somados, na unidade configurada
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const UI = APP.UI;
  const D = APP.DateUtils;
  const { el } = UI;
  const { TIPO_PAUSA, TIPOS_PAUSA_LISTA } = APP.CONFIG;

  /**
   * @param {HTMLElement} container onde montar o editor
   * @param {{onChange?:Function}} opcoes
   */
  function criar(container, opcoes) {
    const cfg = opcoes || {};
    let linhas = [];

    container.classList.add('pausa-editor');
    container.innerHTML =
      '<div class="pausa-linhas"></div>' +
      '<div class="pausa-acoes">' +
        '<button type="button" class="btn btn--ghost btn--sm pausa-add">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"></path></svg>' +
          'Adicionar pausa</button>' +
        '<span class="pausa-total"></span>' +
      '</div>';

    const elLinhas = container.querySelector('.pausa-linhas');
    const elTotal = container.querySelector('.pausa-total');
    const btnAdd = container.querySelector('.pausa-add');

    function valores() {
      return linhas
        .filter((l) => l.inicio || l.fim || (l.justificativa || '').trim())
        .map((l) => ({
          inicio: l.inicio || '',
          fim: l.fim || '',
          tipo: l.tipo || TIPO_PAUSA.CLIENTE,
          justificativa: l.justificativa == null ? '' : String(l.justificativa)
        }));
    }

    /** Dias de uma pausa fechada; null se estiver incompleta ou invertida. */
    function diasDa(l) {
      if (!l.inicio || !l.fim) return null;
      const v = D.dias(l.inicio, l.fim);
      return v === null || v < 0 ? null : v;
    }

    function total() {
      return linhas.reduce((s, l) => s + (diasDa(l) || 0), 0);
    }

    /* Duas pausas fechadas que se cruzam contariam o mesmo dia duas vezes. */
    function temSobreposicao() {
      const fechadas = linhas
        .filter((l) => l.inicio && l.fim && l.fim >= l.inicio)
        .map((l) => ({ i: l.inicio, f: l.fim }))
        .sort((a, b) => a.i.localeCompare(b.i));
      for (let k = 1; k < fechadas.length; k++) {
        if (fechadas[k].i < fechadas[k - 1].f) return true;
      }
      return false;
    }

    function notificar() {
      if (cfg.onChange) cfg.onChange(valores(), total());
    }

    function renderResumo() {
      const abertas = linhas.filter((l) => l.inicio && !l.fim).length;
      const invertidas = linhas.filter((l) => l.inicio && l.fim && l.fim < l.inicio).length;
      const sobrepostas = temSobreposicao();

      let txt;
      let classe = 'pausa-total';
      if (!linhas.length) {
        txt = 'Nenhuma pausa — todo o período fica com o responsável.';
        classe += ' muted';
      } else {
        const cli = linhas.filter((l) => (l.tipo || TIPO_PAUSA.CLIENTE) === TIPO_PAUSA.CLIENTE)
          .reduce((sm, l) => sm + (diasDa(l) || 0), 0);
        const bloq = total() - cli;
        txt = 'Total em pausa: ' + D.fmtDias(total()) + ' em ' +
          linhas.length + (linhas.length === 1 ? ' pausa' : ' pausas');
        if (bloq > 0) {
          txt += ' · ' + D.fmtDias(cli) + ' ao Cliente, ' + D.fmtDias(bloq) + ' bloqueado';
        }
        if (invertidas) {
          txt += ' · há pausa com fim antes do início';
          classe += ' is-erro';
        } else if (sobrepostas) {
          txt += ' · há pausas sobrepostas';
          classe += ' is-erro';
        } else if (abertas) {
          txt += ' · ' + abertas + ' sem data final, não contabilizada';
          classe += ' is-alerta';
        }
      }
      elTotal.textContent = txt;
      elTotal.className = classe;
      container.classList.toggle('is-invalido', !!invertidas || sobrepostas);
    }

    function renderLinhas() {
      elLinhas.innerHTML = '';
      if (!linhas.length) return;

      linhas.forEach((l, i) => {
        const ehBloqueio = (l.tipo || TIPO_PAUSA.CLIENTE) !== TIPO_PAUSA.CLIENTE;
        const bloco = el('div', {
          class: 'pausa-linha' + (ehBloqueio ? ' is-bloqueio' : '')
        });

        /* Cabeçalho: número da pausa, duração apurada e remover. */
        const dias = diasDa(l);
        const cab = el('div', { class: 'pausa-linha__cab' });
        cab.appendChild(el('span', { class: 'pausa-linha__n', text: 'Pausa ' + (i + 1) }));
        cab.appendChild(el('span', {
          class: 'pausa-linha__dias' + (dias === null ? ' muted' : ''),
          text: dias === null
            ? (l.inicio && !l.fim ? 'sem data final' : '—')
            : D.fmtDias(dias)
        }));
        const btnRm = el('button', {
          type: 'button', class: 'pausa-remover', title: 'Remover esta pausa',
          html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"></path></svg>'
        });
        btnRm.addEventListener('click', () => {
          linhas.splice(i, 1);
          renderLinhas(); renderResumo(); notificar();
        });
        cab.appendChild(btnRm);
        bloco.appendChild(cab);

        /* Datas. */
        const campos = el('div', { class: 'pausa-linha__campos' });

        const fIni = el('div', { class: 'field' });
        fIni.appendChild(el('label', { text: 'Início da Pausa' }));
        const inIni = el('input', { type: 'date', value: l.inicio || '' });
        inIni.addEventListener('change', function () {
          linhas[i].inicio = this.value;
          renderLinhas(); renderResumo(); notificar();
        });
        fIni.appendChild(inIni);
        fIni.appendChild(el('small', {
          class: 'hint', text: 'Quando o processo parou.'
        }));

        const fFim = el('div', { class: 'field' });
        fFim.appendChild(el('label', { text: 'Fim da Pausa' }));
        const inFim = el('input', { type: 'date', value: l.fim || '' });
        inFim.addEventListener('change', function () {
          linhas[i].fim = this.value;
          renderLinhas(); renderResumo(); notificar();
        });
        fFim.appendChild(inFim);
        fFim.appendChild(el('small', {
          class: 'hint', text: 'Sem esta data a pausa não é contabilizada.'
        }));

        /* Tipo: e ele que decide PARA QUEM vao os dias parados. */
        const fTipo = el('div', { class: 'field' });
        fTipo.appendChild(el('label', { text: 'Tempo parado conta para' }));
        const sel = el('select');
        TIPOS_PAUSA_LISTA.forEach((t) => {
          sel.appendChild(el('option', { value: t.valor, text: t.rotulo }));
        });
        sel.value = l.tipo || TIPO_PAUSA.CLIENTE;
        sel.addEventListener('change', function () {
          linhas[i].tipo = this.value;
          renderLinhas(); renderResumo(); notificar();
        });
        fTipo.appendChild(sel);
        fTipo.appendChild(el('small', {
          class: 'hint',
          text: ehBloqueio
            ? 'Vai para "Bloqueado": tempo sem dono, fora do SLA da Engenharia.'
            : 'Vai para o tempo do Cliente.'
        }));

        campos.appendChild(fIni);
        campos.appendChild(fFim);
        campos.appendChild(fTipo);
        bloco.appendChild(campos);

        /* Justificativa própria da pausa — texto livre, sem UPPERCASE. */
        const fJust = el('div', { class: 'field field--full' });
        fJust.appendChild(el('label', { text: 'Justificativa' }));
        const ta = el('textarea', {
          rows: '2',
          placeholder: 'Texto livre — a formatação digitada é preservada.'
        });
        ta.value = l.justificativa || '';
        ta.addEventListener('input', function () {
          linhas[i].justificativa = this.value;
          notificar();
        });
        fJust.appendChild(ta);
        bloco.appendChild(fJust);

        elLinhas.appendChild(bloco);
      });
    }

    btnAdd.addEventListener('click', () => {
      linhas.push({ inicio: '', fim: '', tipo: TIPO_PAUSA.CLIENTE, justificativa: '' });
      renderLinhas(); renderResumo(); notificar();
      const datas = elLinhas.querySelectorAll('input[type="date"]');
      if (datas.length >= 2) datas[datas.length - 2].focus();
    });

    function definir(lista) {
      linhas = (lista || []).map((p) => ({
        inicio: p.inicio || '',
        fim: p.fim || '',
        tipo: p.tipo || TIPO_PAUSA.CLIENTE,
        justificativa: p.justificativa == null ? '' : String(p.justificativa)
      }));
      renderLinhas();
      renderResumo();
    }

    renderResumo();

    return {
      definir: definir,
      valores: valores,
      total: total,
      invalido: () => container.classList.contains('is-invalido')
    };
  }

  APP.Pausas = { criar };
})(window);
