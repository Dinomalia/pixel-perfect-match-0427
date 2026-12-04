/* =============================================================================
 * date-utils.js — Núcleo de precisão métrica do sistema.
 *
 * Regras implementadas:
 *  - Todas as datas de entrada são strings "YYYY-MM-DD" (input[type=date]).
 *  - O parse é feito em horário LOCAL (nunca `new Date("2025-01-05")`, que é
 *    interpretado como UTC e desloca o dia em fusos negativos como o BRT).
 *  - Diferenças em dias corridos usam Date.UTC para imunidade a horário de verão.
 *  - Dia útil = segunda a sexta, opcionalmente descontando feriados.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const MS_DIA = 86400000;

  /* =====================================================================
   * 1. Parse / formatação
   * =================================================================== */

  /** "YYYY-MM-DD" -> Date local à meia-noite. Retorna null se inválido. */
  function parse(valor) {
    if (!valor) return null;
    if (valor instanceof Date) return isNaN(valor) ? null : startOfDay(valor);
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valor).trim());
    if (!m) return null;
    const ano = +m[1], mes = +m[2], dia = +m[3];
    const d = new Date(ano, mes - 1, dia);
    // Rejeita datas "corrigidas" pelo motor (ex.: 2025-02-31 -> 03/03)
    if (d.getFullYear() !== ano || d.getMonth() !== mes - 1 || d.getDate() !== dia) return null;
    return d;
  }

  /** Date -> "YYYY-MM-DD" (local). */
  function toISO(data) {
    if (!(data instanceof Date) || isNaN(data)) return '';
    const p = (n) => String(n).padStart(2, '0');
    return data.getFullYear() + '-' + p(data.getMonth() + 1) + '-' + p(data.getDate());
  }

  /** Date | "YYYY-MM-DD" -> "DD/MM/AAAA". Retorna '' se vazio. */
  function toBR(valor) {
    const d = parse(valor);
    if (!d) return '';
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  function startOfDay(data) {
    return new Date(data.getFullYear(), data.getMonth(), data.getDate());
  }

  /** Hoje, à meia-noite local. */
  function hoje() {
    return startOfDay(new Date());
  }

  /* =====================================================================
   * 2. Aritmética de dias corridos
   * =================================================================== */

  function utcStamp(data) {
    return Date.UTC(data.getFullYear(), data.getMonth(), data.getDate());
  }

  /** Dias corridos de `inicio` até `fim` (fim - inicio). Pode ser negativo. */
  function diasCorridos(inicio, fim) {
    const a = parse(inicio), b = parse(fim);
    if (!a || !b) return null;
    return Math.round((utcStamp(b) - utcStamp(a)) / MS_DIA);
  }

  /** Soma N dias corridos a uma data. */
  function addDiasCorridos(data, n) {
    const d = parse(data);
    if (!d) return null;
    const r = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    return r;
  }

  /* =====================================================================
   * 3. Feriados
   * =================================================================== */

  /** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
  function domingoDePascoa(ano) {
    const a = ano % 19;
    const b = Math.floor(ano / 100);
    const c = ano % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31);
    const dia = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(ano, mes - 1, dia);
  }

  /** Conjunto (Set de "YYYY-MM-DD") de feriados nacionais de um ano. */
  function feriadosNacionais(ano) {
    const fixos = [
      [1, 1],   // Confraternização Universal
      [4, 21],  // Tiradentes
      [5, 1],   // Dia do Trabalho
      [9, 7],   // Independência
      [10, 12], // Nossa Senhora Aparecida
      [11, 2],  // Finados
      [11, 15], // Proclamação da República
      [11, 20], // Consciência Negra (nacional desde 2024)
      [12, 25]  // Natal
    ];
    const set = new Set(fixos.map(([mes, dia]) => toISO(new Date(ano, mes - 1, dia))));

    const pascoa = domingoDePascoa(ano);
    const offset = (n) => toISO(new Date(pascoa.getFullYear(), pascoa.getMonth(), pascoa.getDate() + n));
    set.add(offset(-48)); // Carnaval (segunda)
    set.add(offset(-47)); // Carnaval (terça)
    set.add(offset(-2));  // Sexta-feira Santa
    set.add(offset(60));  // Corpus Christi
    return set;
  }

  /* Cache por ano para não recalcular a Páscoa a cada iteração de laço. */
  const _cacheFeriados = new Map();
  function feriadosDoAno(ano) {
    if (!_cacheFeriados.has(ano)) _cacheFeriados.set(ano, feriadosNacionais(ano));
    return _cacheFeriados.get(ano);
  }

  /* Configuração ativa — injetada por APP.Settings no boot. */
  let _cfg = {
    considerarFeriados: false,
    customizados: new Set(),
    contagemInclusiva: false,
    tipoContagem: 'corridos'
  };

  /**
   * Aplica as configurações de contagem.
   * @param {{considerarFeriados:boolean, feriadosCustomizados:string[],
   *          contagemInclusiva:boolean, tipoContagem:'corridos'|'uteis'}} settings
   */
  function configurar(settings) {
    _cfg = {
      considerarFeriados: !!settings.considerarFeriados,
      customizados: new Set(
        (settings.feriadosCustomizados || [])
          .map((v) => toISO(parse(v)))
          .filter(Boolean)
      ),
      contagemInclusiva: !!settings.contagemInclusiva,
      tipoContagem: settings.tipoContagem === 'uteis' ? 'uteis' : 'corridos'
    };
  }

  function tipoContagemAtual() {
    return _cfg.tipoContagem;
  }

  function isFimDeSemana(data) {
    const dia = data.getDay();
    return dia === 0 || dia === 6;
  }

  function isFeriado(data) {
    const iso = toISO(data);
    if (_cfg.customizados.has(iso)) return true;
    if (!_cfg.considerarFeriados) return false;
    return feriadosDoAno(data.getFullYear()).has(iso);
  }

  function isDiaUtil(data) {
    const d = parse(data);
    if (!d) return false;
    return !isFimDeSemana(d) && !isFeriado(d);
  }

  /* =====================================================================
   * 4. Dias úteis
   * =================================================================== */

  /**
   * Dias úteis entre duas datas.
   *
   * Modo "duração" (padrão, contagemInclusiva = false):
   *   conta os dias úteis APÓS `inicio`, até `fim` inclusive.
   *   05/05 (seg) -> 05/05 = 0   |   05/05 -> 06/05 = 1   |   05/05 -> 12/05 = 5
   *
   * Modo "inclusiva" (contagemInclusiva = true, igual a NETWORKDAYS):
   *   conta ambas as pontas quando são dias úteis.
   *   05/05 -> 05/05 = 1   |   05/05 -> 06/05 = 2   |   05/05 -> 12/05 = 6
   *
   * @returns {number|null} null se alguma data for inválida. Negativo se fim < inicio.
   */
  function diasUteis(inicio, fim, opcoes) {
    const a = parse(inicio);
    const b = parse(fim);
    if (!a || !b) return null;

    const inclusiva = opcoes && typeof opcoes.inclusiva === 'boolean'
      ? opcoes.inclusiva
      : _cfg.contagemInclusiva;

    let ini = a, f = b, sinal = 1;
    if (utcStamp(b) < utcStamp(a)) { ini = b; f = a; sinal = -1; }

    // Guarda de sanidade: intervalos absurdos (typo de digitação) não travam a UI.
    const bruto = Math.round((utcStamp(f) - utcStamp(ini)) / MS_DIA);
    if (bruto > 36525) return sinal * Math.round((bruto / 7) * 5);

    const cursor = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate());
    if (!inclusiva) cursor.setDate(cursor.getDate() + 1);

    let total = 0;
    const limite = utcStamp(f);
    while (utcStamp(cursor) <= limite) {
      if (!isFimDeSemana(cursor) && !isFeriado(cursor)) total++;
      cursor.setDate(cursor.getDate() + 1);
    }
    return sinal * total;
  }

  /** Soma N dias úteis a uma data (avança até cair em dia útil). */
  function addDiasUteis(data, n) {
    let d = parse(data);
    if (!d) return null;
    let restantes = Math.abs(n);
    const passo = n < 0 ? -1 : 1;
    while (restantes > 0) {
      d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + passo);
      if (!isFimDeSemana(d) && !isFeriado(d)) restantes--;
    }
    return d;
  }

  /* =====================================================================
   * 5. Contagem unificada — é ESTA a função que o motor de SLA usa
   * =================================================================== */

  /**
   * Duração de um intervalo, no modo configurado.
   *
   * tipoContagem = 'corridos' (PADRÃO): conta todos os dias do calendário.
   *   05/10 -> 10/10 = 5   |   sex -> seg = 3
   * tipoContagem = 'uteis': desconta sábados, domingos e (se ligado) feriados.
   *   05/10 -> 10/10 = 3 (se houver um fim de semana no meio)
   *
   * A convenção de ponta segue `contagemInclusiva`:
   *   false (padrão) -> duração: mesmo dia = 0
   *   true           -> inclusiva: mesmo dia = 1
   *
   * @returns {number|null} null se alguma data for inválida.
   */
  function dias(inicio, fim, opcoes) {
    const o = opcoes || {};
    const modo = o.modo || _cfg.tipoContagem;
    const inclusiva = typeof o.inclusiva === 'boolean' ? o.inclusiva : _cfg.contagemInclusiva;

    if (modo === 'uteis') return diasUteis(inicio, fim, { inclusiva: inclusiva });

    const d = diasCorridos(inicio, fim);
    if (d === null) return null;
    if (!inclusiva) return d;
    return d >= 0 ? d + 1 : d - 1;
  }

  /** Rótulo da unidade em uso, para textos da interface. */
  function unidade(plural) {
    const util = _cfg.tipoContagem === 'uteis';
    if (plural === false) return util ? 'dia útil' : 'dia corrido';
    return util ? 'dias úteis' : 'dias corridos';
  }

  /* =====================================================================
   * 6. Formatação de saída
   * =================================================================== */

  /** Formata uma quantidade de dias: 0 -> "0 d", 1 -> "1 dia", n -> "n dias". */
  function fmtDias(n) {
    if (n === null || n === undefined || isNaN(n)) return '—';
    const v = Math.round(n);
    return v === 1 ? '1 dia' : v + ' dias';
  }

  APP.DateUtils = {
    MS_DIA,
    parse,
    toISO,
    toBR,
    hoje,
    startOfDay,
    diasCorridos,
    addDiasCorridos,
    diasUteis,
    addDiasUteis,
    dias,
    unidade,
    tipoContagemAtual,
    isDiaUtil,
    isFimDeSemana,
    isFeriado,
    domingoDePascoa,
    feriadosNacionais,
    configurar,
    fmtDias
  };
})(window);
