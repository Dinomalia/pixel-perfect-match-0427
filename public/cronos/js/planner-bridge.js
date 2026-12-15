/* =============================================================================
 * planner-bridge.js — Sincronização com o banco de dados do Planner (Supabase)
 * e importação de planilhas Excel/CSV no formato exportado pelo próprio CRONOS.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});

  /* =========================================================================
   * 1. PONTE DE BANCO DE DADOS (postMessage <-> CronosView.tsx <-> Supabase)
   * ========================================================================= */
  const emIframe = global.parent && global.parent !== global;

  let _cloudState = {
    registros: [],
    lista_documentos: [],
    configuracoes: null
  };
  let _initResolve = null;
  const _initPromise = emIframe
    ? new Promise((resolve) => { _initResolve = resolve; })
    : Promise.resolve(_cloudState);

  const _pendingSaves = new Map();
  let _reqSeq = 0;

  function enviarParaPai(msg) {
    if (!emIframe) return;
    global.parent.postMessage(msg, global.location.origin);
  }

  function salvarNaNuvem() {
    if (!emIframe) return Promise.resolve(true);
    const requestId = 'cronos_' + (++_reqSeq) + '_' + Date.now();
    const payload = {
      registros: _cloudState.registros,
      lista_documentos: _cloudState.lista_documentos,
      configuracoes: _cloudState.configuracoes
    };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        _pendingSaves.delete(requestId);
        reject(new Error('Tempo esgotado ao salvar no banco de dados.'));
      }, 20000);
      _pendingSaves.set(requestId, { resolve, reject, timer });
      enviarParaPai({ type: 'CRONOS_SAVE', requestId, payload });
    });
  }

  if (emIframe) {
    global.addEventListener('message', async (ev) => {
      if (ev.origin !== global.location.origin) return;
      const msg = ev.data;
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'CRONOS_PING' && _initResolve) {
        enviarParaPai({ type: 'CRONOS_READY' });
        return;
      }

      if (msg.type === 'CRONOS_INIT') {
        const p = msg.payload || {};
        let registros = Array.isArray(p.registros) ? p.registros : [];
        let listaDocs = Array.isArray(p.lista_documentos) ? p.lista_documentos : [];
        let migratedLocal = false;
        // Se o banco ainda estiver vazio, recupera automaticamente eventual backup local do navegador
        if (registros.length === 0) {
          try {
            const rawReg = global.localStorage.getItem(APP.CONFIG.KEYS.REGISTROS);
            const parsedReg = rawReg ? JSON.parse(rawReg) : null;
            if (Array.isArray(parsedReg) && parsedReg.length > 0) {
              registros = parsedReg;
              migratedLocal = true;
            }
          } catch {}
        }
        if (listaDocs.length === 0) {
          try {
            const rawLd = global.localStorage.getItem(APP.CONFIG.KEYS.LISTA_DOCS);
            const parsedLd = rawLd ? JSON.parse(rawLd) : null;
            if (Array.isArray(parsedLd) && parsedLd.length > 0) {
              listaDocs = parsedLd;
              migratedLocal = true;
            }
          } catch {}
        }
        _cloudState = {
          registros,
          lista_documentos: listaDocs,
          configuracoes: p.configuracoes && typeof p.configuracoes === 'object' ? p.configuracoes : null
        };
        if (_cloudState.configuracoes && APP.Settings) {
          APP.Settings._valores = Object.assign({}, APP.CONFIG.DEFAULT_SETTINGS, _cloudState.configuracoes);
          APP.Settings.aplicar();
        }
        if (_initResolve) {
          _initResolve(_cloudState);
          _initResolve = null;
        }
        if (migratedLocal) {
          salvarNaNuvem().catch(() => {});
        }
      } else if (msg.type === 'CRONOS_SYNC') {
        const p = msg.payload || {};
        _cloudState = {
          registros: Array.isArray(p.registros) ? p.registros : [],
          lista_documentos: Array.isArray(p.lista_documentos) ? p.lista_documentos : [],
          configuracoes: p.configuracoes && typeof p.configuracoes === 'object' ? p.configuracoes : _cloudState.configuracoes
        };
        if (_cloudState.configuracoes && APP.Settings) {
          APP.Settings._valores = Object.assign({}, APP.CONFIG.DEFAULT_SETTINGS, _cloudState.configuracoes);
          APP.Settings.aplicar();
        }
        if (APP.Store) await APP.Store.init();
        if (APP.ListaDocs) await APP.ListaDocs.init();
        if (APP.Form && APP.Form.popularSelects) APP.Form.popularSelects();
        if (APP.Tabela && APP.Tabela.render) APP.Tabela.render();
        if (APP.Dashboard && document.querySelector('#panel-dashboard.is-active')) {
          APP.Dashboard.render();
        }
      } else if (msg.type === 'CRONOS_SAVE_RESULT') {
        const p = _pendingSaves.get(msg.requestId);
        if (p) {
          clearTimeout(p.timer);
          _pendingSaves.delete(msg.requestId);
          if (msg.ok) p.resolve(true);
          else p.reject(new Error(msg.error || 'Erro ao salvar no banco de dados.'));
        }
      }
    });

    APP.Store.usarAdapter({
      nome: 'Banco de Dados (Sincronizado)',
      async carregar() {
        await _initPromise;
        return Array.isArray(_cloudState.registros) ? _cloudState.registros : [];
      },
      async gravar(lista) {
        _cloudState.registros = Array.isArray(lista) ? lista : [];
        try { global.localStorage.setItem(APP.CONFIG.KEYS.REGISTROS, JSON.stringify(_cloudState.registros)); } catch {}
        return salvarNaNuvem();
      }
    });

    if (APP.ListaDocs && APP.ListaDocs.usarAdapter) {
      APP.ListaDocs.usarAdapter({
        nome: 'Banco de Dados (Sincronizado)',
        async carregar() {
          await _initPromise;
          return Array.isArray(_cloudState.lista_documentos) ? _cloudState.lista_documentos : [];
        },
        async gravar(lista) {
          _cloudState.lista_documentos = Array.isArray(lista) ? lista : [];
          try { global.localStorage.setItem(APP.CONFIG.KEYS.LISTA_DOCS, JSON.stringify(_cloudState.lista_documentos)); } catch {}
          return salvarNaNuvem();
        }
      });
    }

    if (APP.Settings) {
      const origSalvar = APP.Settings.salvar.bind(APP.Settings);
      APP.Settings.salvar = function (parcial) {
        const res = origSalvar(parcial);
        _cloudState.configuracoes = res;
        salvarNaNuvem().catch((e) => console.warn('[CRONOS] Falha ao sincronizar configurações:', e));
        return res;
      };
    }

    enviarParaPai({ type: 'CRONOS_READY' });
    let readyTries = 0;
    const readyTimer = global.setInterval(() => {
      if (!_initResolve || ++readyTries >= 12) {
        global.clearInterval(readyTimer);
        return;
      }
      enviarParaPai({ type: 'CRONOS_READY' });
    }, 400);
  }

  /* =========================================================================
   * 2. IMPORTADOR EXCEL (.xlsx / .xls) E CSV (formato exportado pelo CRONOS)
   * ========================================================================= */
  function normHeader(h) {
    return String(h || '')
      .replace(/^\uFEFF/, '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function parseCsvLinha(linha, sep) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < linha.length; i++) {
      const ch = linha[i];
      if (inQuotes) {
        if (ch === '"' && linha[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === sep) { out.push(cur); cur = ''; }
        else cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  function parseCsvTexto(texto) {
    const limpo = texto.replace(/^\uFEFF/, '');
    const linhas = limpo.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (linhas.length < 2) return [];
    const first = linhas[0];
    const sep = (first.split(';').length >= first.split(',').length) ? ';' : ',';
    const headers = parseCsvLinha(first, sep);
    const rows = [];
    for (let i = 1; i < linhas.length; i++) {
      const cols = parseCsvLinha(linhas[i], sep);
      const obj = {};
      headers.forEach((h, idx) => { obj[h] = cols[idx] !== undefined ? cols[idx] : ''; });
      rows.push(obj);
    }
    return rows;
  }

  function paraISO(val) {
    if (val === null || val === undefined || val === '') return '';
    if (typeof val === 'number' && isFinite(val)) {
      // Número serial de data do Excel (base 1899-12-30)
      const ms = Math.round((val - 25569) * 86400 * 1000);
      const d = new Date(ms);
      if (!isNaN(d.getTime())) {
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, '0');
        const day = String(d.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
      }
    }
    const s = String(val).trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const br = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (br) {
      return `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
    }
    return '';
  }

  function parsePausas(intervalosStr, justStr) {
    const rawInt = String(intervalosStr || '').trim();
    if (!rawInt) return [];
    const partes = rawInt.split('|').map((s) => s.trim()).filter(Boolean);
    const rawJust = String(justStr || '').trim();
    const justPartes = rawJust
      ? rawJust.split(/\s*\|\|\s*|\s*\|\s*/).map((s) => s.replace(/^\[Pausa\s*\d+\]\s*/i, '').trim())
      : [];

    return partes.map((parte, idx) => {
      const m = parte.match(/^(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}|\?)\s+a\s+(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}|em aberto)(?:\s*\[([A-Z]+)\])?$/i);
      if (!m) return null;
      const inicio = m[1] === '?' ? '' : paraISO(m[1]);
      const fim = m[2].toLowerCase() === 'em aberto' ? '' : paraISO(m[2]);
      const tipo = (m[3] || 'CLIENTE').toUpperCase();
      if (!inicio) return null;
      return {
        inicio,
        fim,
        tipo: ['CLIENTE', 'FORNECEDOR', 'OUTRO'].includes(tipo) ? tipo : 'CLIENTE',
        justificativa: justPartes[idx] || (partes.length === 1 ? rawJust : '')
      };
    }).filter(Boolean);
  }

  function parseDisciplinas(str) {
    const raw = String(str || '').trim();
    if (!raw) return {};
    const out = {};
    raw.split('|').forEach((item) => {
      const m = item.trim().match(/^([^:]+):\s*([\d.,]+)$/);
      if (!m) return;
      const k = m[1].trim().toUpperCase();
      const v = Number(m[2].replace(',', '.'));
      if (k && isFinite(v) && v > 0) out[k] = v;
    });
    return out;
  }

  function mapearLinhaParaRegistro(row) {
    const byKey = {};
    Object.keys(row).forEach((k) => { byKey[normHeader(k)] = row[k]; });
    const get = (...cands) => {
      for (let i = 0; i < cands.length; i++) {
        if (byKey[cands[i]] !== undefined && byKey[cands[i]] !== '') return byKey[cands[i]];
      }
      return '';
    };

    const id = String(get('id', 'id unico', 'id_unico')).trim();
    const fase = String(get('fase')).trim().toUpperCase() || 'ADF';
    const cliente = String(get('cliente')).trim();
    const projeto = String(get('projeto')).trim();
    const equipamento_tag = String(get('equipamento tag', 'equipamento/tag', 'equipamento', 'tag')).trim();
    const fornecedor = String(get('fornecedor')).trim();
    const grd = String(get('grd')).trim();
    const tipo_documento = String(get('tipo documento', 'tipo de documento', 'tipo_documento')).trim();
    const rodada_revisao = String(get('rodada revisao', 'rodada/revisao', 'revisao', 'rodada')).trim() || 'REV 0';
    const data_recebimento = paraISO(get('inicio do periodo', 'data recebimento', 'data_recebimento'));
    const data_envio = paraISO(get('fim do periodo', 'data envio', 'data_envio'));
    const status_atual = String(get('responsavel no periodo', 'status atual', 'status_atual', 'status')).trim() || 'Com Engenharia';
    const pausas = parsePausas(
      get('pausas intervalos', 'pausas (intervalos)', 'pausas'),
      get('justificativas das pausas', 'justificativa pausa', 'justificativas')
    );
    const disciplinas = parseDisciplinas(get('disciplinas'));

    if (!cliente && !projeto && !equipamento_tag && !data_recebimento) return null;

    return {
      id_unico: id || APP.Store.uuid(),
      fase: fase === 'PATEC' ? 'PATEC' : 'ADF',
      cliente,
      projeto,
      equipamento_tag,
      fornecedor,
      grd,
      tipo_documento,
      rodada_revisao,
      data_recebimento,
      data_envio,
      pausas,
      status_atual,
      disciplinas
    };
  }

  async function importarPlanilha(arquivo) {
    const nome = (arquivo.name || '').toLowerCase();
    let rows = [];
    try {
      if (nome.endsWith('.xlsx') || nome.endsWith('.xls')) {
        if (typeof global.XLSX === 'undefined') {
          APP.UI.toast('Biblioteca Excel indisponível', 'Verifique a conexão ou exporte o arquivo como CSV (;).', 'erro');
          return;
        }
        const buf = await arquivo.arrayBuffer();
        const wb = global.XLSX.read(buf, { type: 'array' });
        const sheetName = wb.SheetNames[0];
        if (!sheetName) {
          APP.UI.toast('Planilha vazia', 'Nenhuma aba encontrada no arquivo.', 'warn');
          return;
        }
        rows = global.XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
      } else {
        const texto = await arquivo.text();
        rows = parseCsvTexto(texto);
      }
    } catch (e) {
      APP.UI.toast('Falha ao ler arquivo', e.message || 'Formato inválido.', 'erro');
      return;
    }

    const importados = rows.map(mapearLinhaParaRegistro).filter(Boolean);
    if (!importados.length) {
      APP.UI.toast('Nenhum registro válido', 'Verifique se a planilha possui as colunas padrão do CRONOS.', 'warn');
      return;
    }

    const ok = await APP.UI.confirmar(
      `Encontrados ${importados.length} registro(s) na planilha "${arquivo.name}".\n` +
      'Eles serão mesclados à base sincronizada no banco de dados (registros com o mesmo ID serão atualizados e os novos serão adicionados). Continuar?',
      'Importar e sincronizar'
    );
    if (!ok) return;

    const atuais = APP.Store.cache().slice();
    const idxPorId = new Map(atuais.map((r, i) => [r.id_unico, i]));
    let inseridos = 0;
    let atualizados = 0;

    importados.forEach((raw) => {
      const norm = APP.Store.normalizar(raw);
      const pos = idxPorId.get(norm.id_unico);
      if (pos !== undefined) {
        atuais[pos] = Object.assign({}, atuais[pos], norm, { criado_em: atuais[pos].criado_em });
        atualizados++;
      } else {
        idxPorId.set(norm.id_unico, atuais.length);
        atuais.push(norm);
        inseridos++;
      }
    });

    try {
      await APP.Store.substituirTudo(atuais);
      if (APP.Form && APP.Form.popularSelects) APP.Form.popularSelects();
      if (APP.Tabela && APP.Tabela.render) APP.Tabela.render();
      if (APP.Dashboard && APP.Dashboard.render) APP.Dashboard.render();
      APP.UI.fecharModal('modal-config');
      APP.UI.toast(
        'Importação concluída e sincronizada',
        `${inseridos} novo(s), ${atualizados} atualizado(s).`,
        'ok'
      );
    } catch (e) {
      APP.UI.toast('Falha ao salvar importação', e.message, 'erro');
    }
  }

  APP.ImportarPlanilha = importarPlanilha;

  document.addEventListener('DOMContentLoaded', () => {
    const btnPlanilha = document.getElementById('btn-importar-planilha-cfg');
    const inpPlanilha = document.getElementById('input-planilha');
    if (btnPlanilha && inpPlanilha) {
      btnPlanilha.addEventListener('click', () => inpPlanilha.click());
      inpPlanilha.addEventListener('change', (e) => {
        const f = e.target && e.target.files && e.target.files[0];
        if (f) void importarPlanilha(f);
        e.target.value = '';
      });
    }
  });
})(window);
