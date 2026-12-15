/* =============================================================================
 * store.js — Camada de persistência (CRUD) + configurações.
 *
 * A API é assíncrona de propósito: assim o mesmo código de UI funciona tanto
 * com localStorage quanto com um backend remoto (Supabase/Firebase).
 * Para trocar o backend, veja js/supabase-adapter.js.
 *
 * O array em memória (`APP.Store.cache()`) é sempre síncrono — os cálculos de
 * SLA e a renderização operam sobre ele.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const { KEYS, DEFAULT_SETTINGS, CAMPOS_UPPERCASE, STATUS, FASES } = APP.CONFIG;

  /* =====================================================================
   * Utilitários
   * =================================================================== */

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    // Fallback (navegadores antigos / contexto não-seguro)
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function agoraISO() {
    return new Date().toISOString();
  }

  function up(v) {
    return (v === null || v === undefined ? '' : String(v)).trim().toUpperCase();
  }

  /* =====================================================================
   * Normalização / validação do registro
   * =================================================================== */

  /** Aplica UPPERCASE+trim nos campos textuais e garante o formato do schema. */
  function normalizar(dados) {
    const r = {
      id_unico: dados.id_unico || uuid(),
      cliente: up(dados.cliente),
      projeto: up(dados.projeto),
      equipamento_tag: up(dados.equipamento_tag),
      fase: FASES.indexOf(up(dados.fase)) >= 0 ? up(dados.fase) : 'PATEC',
      fornecedor: up(dados.fornecedor),
      rodada_revisao: up(dados.rodada_revisao),
      tipo_documento: up(dados.tipo_documento),
      /* GRD — Guia de Remessa de Documentos: o "nome" da entrega. Identifica
         a remessa, então entra na chave dela (ver Engine.chaveRemessa) e é
         sempre igual entre os documentos de um mesmo envelope. Opcional:
         remessas antigas ficam sem GRD e continuam agrupando pelas datas. */
      grd: up(dados.grd),
      data_recebimento: dados.data_recebimento || '',
      data_envio: dados.data_envio || '',
      /* Rodada cadastrada SEM DATA (só ADF, escolha explícita do usuário).
         Campo novo: registros antigos não o têm e valem como `false`. */
      sem_data: dados.sem_data === true,
      /* Identidade da remessa sem data — ver Engine.chaveRemessa. Vazio em
         toda remessa datada, que continua sendo derivada das datas. */
      remessa_id: '',
      data_inicio_pausa: dados.data_inicio_pausa || '',
      data_fim_pausa: dados.data_fim_pausa || '',
      // Texto livre: preserva a formatação original digitada pelo usuário.
      justificativa_pausa: dados.justificativa_pausa == null ? '' : String(dados.justificativa_pausa),
      status_atual: dados.status_atual || STATUS.ENGENHARIA,
      // Rateio interno do tempo de Engenharia: { 'MECANICA': 5, 'ELETRICA': 2 }
      disciplinas: normalizarDisciplinas(dados.disciplinas),
      // Lista de pausas de cliente dentro do periodo (pode haver varias).
      pausas: APP.Engine.lerPausas(dados),
      criado_em: dados.criado_em || agoraISO(),
      atualizado_em: agoraISO()
    };
    /* Os campos antigos de pausa viram um ESPELHO da primeira pausa. O array
       `pausas` e a fonte da verdade, mas manter o espelho garante que um
       backup gerado hoje continue legivel por qualquer versao anterior do
       sistema, e que nada se perca em quem so tinha uma pausa. */
    const primeiraCliente = r.pausas.filter(function (p) {
      return !APP.Engine.pausaEhBloqueio(p.tipo);
    })[0];
    if (primeiraCliente) {
      /* Espelha apenas a primeira pausa DE CLIENTE. Espelhar um bloqueio seria
         pior que nao espelhar: uma versao antiga do sistema releria aqueles
         dias como tempo de cliente, que e exatamente o erro que estamos
         corrigindo. */
      r.data_inicio_pausa = primeiraCliente.inicio;
      r.data_fim_pausa = primeiraCliente.fim;
      r.justificativa_pausa = primeiraCliente.justificativa;
    } else {
      r.data_inicio_pausa = '';
      r.data_fim_pausa = '';
    }

    // Regra de negócio: tipo_documento só existe na fase ADF.
    if (r.fase !== 'ADF') { r.tipo_documento = ''; r.grd = ''; }
    /* Sem data só existe em ADF. E sem período não há o que pausar nem dias
       para ratear: os campos que dependem dele saem junto. */
    if (r.fase !== 'ADF') r.sem_data = false;
    if (r.sem_data) {
      r.remessa_id = String(dados.remessa_id || r.id_unico);
      r.data_recebimento = '';
      r.data_envio = '';
      r.pausas = [];
      r.data_inicio_pausa = '';
      r.data_fim_pausa = '';
      r.justificativa_pausa = '';
      r.disciplinas = {};
    }
    // Disciplinas só existem em períodos que creditam tempo à Engenharia.
    if (r.status_atual !== STATUS.ENGENHARIA && r.status_atual !== STATUS.APROVADO) {
      r.disciplinas = {};
    }
    return r;
  }

  /**
   * Normaliza o mapa de disciplinas: chaves em UPPERCASE, valores numéricos
   * positivos. Entradas inválidas ou zeradas são descartadas, e nomes
   * repetidos (ex.: "Mecanica" e "MECÂNICA " ) são somados na mesma chave.
   */
  function normalizarDisciplinas(bruto) {
    const saida = {};
    if (!bruto || typeof bruto !== 'object') return saida;
    Object.keys(bruto).forEach((k) => {
      const nome = up(k);
      if (!nome) return;
      const v = Number(bruto[k]);
      if (!isFinite(v) || v <= 0) return;
      saida[nome] = (saida[nome] || 0) + Math.round(v * 100) / 100;
    });
    return saida;
  }

  /**
   * Valida um registro. Retorna array de mensagens (vazio = válido).
   * As datas são validadas de forma cruzada (coerência cronológica).
   */
  function validar(r) {
    const D = APP.DateUtils;
    const erros = [];

    if (!r.cliente) erros.push('Cliente é obrigatório.');
    if (!r.projeto) erros.push('Projeto é obrigatório.');
    if (!r.equipamento_tag) erros.push('Equipamento / TAG é obrigatório.');
    if (!r.fornecedor) erros.push('Fornecedor é obrigatório.');
    if (!r.rodada_revisao) erros.push('Rodada / Revisão é obrigatória.');
    if (FASES.indexOf(r.fase) < 0) erros.push('Fase inválida.');
    if (r.fase === 'ADF' && !r.tipo_documento) {
      erros.push('Tipo de Documento é obrigatório na fase ADF.');
    }
    if (!r.data_recebimento && !r.sem_data) {
      erros.push('Início do Período é obrigatório.' + (r.fase === 'ADF'
        ? ' Se a data não é conhecida, marque “Cadastrar esta rodada sem data”.' : ''));
    }

    const rec = D.parse(r.data_recebimento);
    const env = D.parse(r.data_envio);

    if (r.data_recebimento && !rec) erros.push('Início do Período inválido.');
    if (r.data_envio && !env) erros.push('Fim do Período inválido.');

    if (rec && env && env < rec) {
      erros.push('O Fim do Período não pode ser anterior ao Início do Período.');
    }

    /* Pausas: cada uma precisa ser coerente e caber dentro do período. */
    const pausas = APP.Engine.lerPausas(r);
    const fechadas = [];
    pausas.forEach((p, i) => {
      const rot = pausas.length > 1 ? 'Pausa ' + (i + 1) + ': ' : '';
      const a = D.parse(p.inicio);
      const b = D.parse(p.fim);

      if (p.inicio && !a) erros.push(rot + 'Data de Início da Pausa inválida.');
      if (p.fim && !b) erros.push(rot + 'Data de Fim da Pausa inválida.');
      if (p.fim && !p.inicio) erros.push(rot + 'Informe a Data de Início da Pausa antes da Data de Fim.');
      if (a && b && b < a) erros.push(rot + 'Fim da Pausa não pode ser anterior ao Início da Pausa.');
      if (rec && a && a < rec) {
        erros.push(rot + 'a pausa precisa estar dentro do período — o início dela não pode ser anterior ao Início do Período.');
      }
      if (env && b && b > env) {
        erros.push(rot + 'a pausa precisa estar dentro do período — o fim dela não pode ser posterior ao Fim do Período.');
      }
      if (a && b && b >= a) fechadas.push({ i: p.inicio, f: p.fim, n: i + 1 });
    });

    /* Sobreposição entre pausas contaria o mesmo dia duas vezes. */
    fechadas.sort((x, y) => x.i.localeCompare(y.i));
    for (let k = 1; k < fechadas.length; k++) {
      if (fechadas[k].i < fechadas[k - 1].f) {
        erros.push('As pausas ' + fechadas[k - 1].n + ' e ' + fechadas[k].n +
          ' se sobrepõem. Ajuste as datas para que não haja dias em comum.');
        break;
      }
    }

    /* Disciplinas da Engenharia.
     * Ultrapassar o total é erro duro — inventa tempo que não existe.
     * Distribuir menos que o total é PERMITIDO: o saldo aparece como
     * "Não alocado" em toda a interface, para não travar o cadastro de quem
     * ainda vai levantar o rateio depois. */
    const alocado = APP.Engine.somarDisciplinas(r.disciplinas);
    if (alocado > 0) {
      const t = APP.Engine.tempos(r);
      if (t.eng <= 0) {
        erros.push('Este período não credita tempo à Engenharia — remova as disciplinas.');
      } else if (alocado > t.eng + 0.001) {
        erros.push('As disciplinas somam ' + alocado + ' dia(s), mais que os ' +
          t.eng + ' dia(s) de Engenharia deste período.');
      }
    }
    return erros;
  }

  /* =====================================================================
   * Adapter: localStorage
   * =================================================================== */

  const LocalStorageAdapter = {
    nome: 'localStorage',

    async carregar() {
      try {
        const bruto = global.localStorage.getItem(KEYS.REGISTROS);
        if (!bruto) return [];
        const dados = JSON.parse(bruto);
        return Array.isArray(dados) ? dados : [];
      } catch (e) {
        console.error('[Store] Falha ao ler o localStorage:', e);
        return [];
      }
    },

    async gravar(lista) {
      try {
        global.localStorage.setItem(KEYS.REGISTROS, JSON.stringify(lista));
        return true;
      } catch (e) {
        console.error('[Store] Falha ao gravar no localStorage:', e);
        throw new Error(
          'Não foi possível salvar. O armazenamento local pode estar cheio ' +
          'ou bloqueado (janela anônima). Faça um backup via "Exportar JSON".'
        );
      }
    }
  };

  /* =====================================================================
   * Store
   * =================================================================== */

  let _adapter = LocalStorageAdapter;
  let _cache = [];
  const _listeners = [];

  function emitir() {
    _listeners.forEach((fn) => {
      try { fn(_cache); } catch (e) { console.error('[Store] listener:', e); }
    });
  }

  const Store = {
    /** Troca o backend de persistência (ex.: SupabaseAdapter). */
    usarAdapter(adapter) {
      _adapter = adapter;
    },

    adapterAtual() {
      return _adapter.nome;
    },

    /** Assina mudanças na base. Retorna função de cancelamento. */
    onChange(fn) {
      _listeners.push(fn);
      return () => {
        const i = _listeners.indexOf(fn);
        if (i >= 0) _listeners.splice(i, 1);
      };
    },

    /** Array em memória (síncrono) — use para cálculos e renderização. */
    cache() {
      return _cache;
    },

    async init() {
      _cache = await _adapter.carregar();
      emitir();
      return _cache;
    },

    async listar() {
      return _cache.slice();
    },

    obter(id) {
      return _cache.find((r) => r.id_unico === id) || null;
    },

    async criar(dados) {
      const registro = normalizar(Object.assign({}, dados, { id_unico: null, criado_em: null }));
      registro.id_unico = uuid();
      const erros = validar(registro);
      if (erros.length) throw new ValidationError(erros);
      _cache.push(registro);
      await _adapter.gravar(_cache);
      emitir();
      return registro;
    },

    /**
     * Cria VÁRIOS períodos de uma vez — usado pela entrada multi-documento da
     * ADF, em que uma remessa do fornecedor vira um registro por documento.
     *
     * É tudo ou nada: valida a lista inteira ANTES de gravar. Meia remessa
     * salva seria pior que nenhuma — a segunda tentativa duplicaria o que já
     * entrou. Também grava e notifica UMA vez só, em vez de N.
     */
    async criarVarios(lista) {
      const entrada = lista || [];
      if (!entrada.length) return [];

      const registros = [];
      const erros = [];
      entrada.forEach((dados, i) => {
        const registro = normalizar(Object.assign({}, dados, { id_unico: null, criado_em: null }));
        registro.id_unico = uuid();
        const rot = entrada.length > 1
          ? (registro.tipo_documento || 'Documento ' + (i + 1)) + ': '
          : '';
        validar(registro).forEach((e) => erros.push(rot + e));
        registros.push(registro);
      });
      if (erros.length) throw new ValidationError(erros);

      registros.forEach((r) => _cache.push(r));
      try {
        await _adapter.gravar(_cache);
      } catch (e) {
        /* Desfaz em memória para o cache não divergir do que está gravado. */
        registros.forEach((r) => {
          const i = _cache.indexOf(r);
          if (i >= 0) _cache.splice(i, 1);
        });
        throw e;
      }
      emitir();
      return registros;
    },

    async atualizar(id, dados) {
      const i = _cache.findIndex((r) => r.id_unico === id);
      if (i < 0) throw new Error('Registro não encontrado: ' + id);
      const registro = normalizar(
        Object.assign({}, _cache[i], dados, {
          id_unico: id,
          criado_em: _cache[i].criado_em
        })
      );
      const erros = validar(registro);
      if (erros.length) throw new ValidationError(erros);
      _cache[i] = registro;
      await _adapter.gravar(_cache);
      emitir();
      return registro;
    },

    /**
     * Atualiza VÁRIOS períodos de uma vez — usado quando se edita uma remessa
     * de ADF, em que datas, responsável e pausas valem para o envelope todo.
     *
     * Mesma disciplina do `criarVarios`: valida tudo antes de gravar qualquer
     * coisa, grava e notifica uma vez só. Meia remessa atualizada deixaria
     * documentos do mesmo envelope com datas diferentes — e aí eles nem
     * seriam mais a mesma remessa.
     *
     * @param {Array} alteracoes  [{ id, dados }]
     */
    async atualizarVarios(alteracoes) {
      const lista = alteracoes || [];
      if (!lista.length) return [];

      const erros = [];
      const preparados = [];
      lista.forEach(({ id, dados }) => {
        const i = _cache.findIndex((r) => r.id_unico === id);
        if (i < 0) { erros.push('Registro não encontrado: ' + id); return; }
        const registro = normalizar(Object.assign({}, _cache[i], dados, {
          id_unico: id,
          criado_em: _cache[i].criado_em
        }));
        const rot = lista.length > 1 ? (registro.tipo_documento || id) + ': ' : '';
        validar(registro).forEach((e) => erros.push(rot + e));
        preparados.push({ i, registro });
      });
      if (erros.length) throw new ValidationError(erros);

      const anteriores = preparados.map((p) => _cache[p.i]);
      preparados.forEach((p) => { _cache[p.i] = p.registro; });
      try {
        await _adapter.gravar(_cache);
      } catch (e) {
        preparados.forEach((p, k) => { _cache[p.i] = anteriores[k]; });
        throw e;
      }
      emitir();
      return preparados.map((p) => p.registro);
    },

    async remover(id) {
      const i = _cache.findIndex((r) => r.id_unico === id);
      if (i < 0) return false;
      _cache.splice(i, 1);
      await _adapter.gravar(_cache);
      emitir();
      return true;
    },

    /**
     * Junta registros vindos de fora à base atual — usado pela importação.
     *
     * Preserva o `atualizado_em` de origem: é ele que diz, numa importação
     * futura do mesmo arquivo, qual das duas versões é a mais recente. Tudo ou
     * nada, com uma gravação e uma notificação só.
     *
     * @param {{novos?:Array, atualizados?:Array}} lote  registros já validados
     */
    async mesclar(lote) {
      const preparar = (bruto) => {
        const r = normalizar(bruto);
        if (bruto.atualizado_em) r.atualizado_em = bruto.atualizado_em;
        return r;
      };
      const porId = new Map(((lote && lote.atualizados) || []).map((b) => {
        const r = preparar(b);
        return [r.id_unico, r];
      }));
      const anterior = _cache;
      _cache = anterior
        .map((r) => porId.get(r.id_unico) || r)
        .concat(((lote && lote.novos) || []).map(preparar));
      try {
        await _adapter.gravar(_cache);
      } catch (e) {
        _cache = anterior;
        throw e;
      }
      emitir();
      return _cache;
    },

    /** Substitui toda a base (importação de JSON / seed). */
    async substituirTudo(lista) {
      _cache = (lista || []).map((r) => normalizar(r));
      await _adapter.gravar(_cache);
      emitir();
      return _cache;
    },

    async limparTudo() {
      _cache = [];
      await _adapter.gravar(_cache);
      emitir();
    },

    /* Expostos para reuso pela UI */
    normalizar,
    validar,
    uuid,
    LocalStorageAdapter
  };

  /* Erro tipado para a UI diferenciar validação de falha de I/O. */
  function ValidationError(erros) {
    this.name = 'ValidationError';
    this.erros = erros;
    this.message = erros.join(' ');
  }
  ValidationError.prototype = Object.create(Error.prototype);
  ValidationError.prototype.constructor = ValidationError;

  APP.ValidationError = ValidationError;
  APP.Store = Store;

  /* =====================================================================
   * Settings (configurações do usuário)
   * =================================================================== */

  const Settings = {
    _valores: Object.assign({}, DEFAULT_SETTINGS),

    carregar() {
      try {
        const bruto = global.localStorage.getItem(KEYS.SETTINGS);
        if (bruto) {
          this._valores = Object.assign({}, DEFAULT_SETTINGS, JSON.parse(bruto));
        }
      } catch (e) {
        console.warn('[Settings] Usando padrões:', e);
        this._valores = Object.assign({}, DEFAULT_SETTINGS);
      }
      this.aplicar();
      return this._valores;
    },

    get(chave) {
      return chave ? this._valores[chave] : Object.assign({}, this._valores);
    },

    salvar(parcial) {
      this._valores = Object.assign({}, this._valores, parcial);
      try {
        global.localStorage.setItem(KEYS.SETTINGS, JSON.stringify(this._valores));
      } catch (e) {
        console.error('[Settings] Falha ao gravar:', e);
      }
      this.aplicar();
      return this._valores;
    },

    /** Propaga as configurações para os módulos que dependem delas. */
    aplicar() {
      APP.DateUtils.configurar(this._valores);
      document.documentElement.setAttribute('data-tema', this._valores.tema || 'light');
    }
  };

  APP.Settings = Settings;
})(window);
