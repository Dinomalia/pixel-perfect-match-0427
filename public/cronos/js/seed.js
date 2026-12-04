/* =============================================================================
 * seed.js — Massa de dados de exemplo.
 *
 * Modelo de PERÍODOS: cada registro é um intervalo fechado com um responsável.
 * Os períodos de uma cadeia são contíguos — o fim de um é o início do próximo,
 * então o tempo do processo é coberto sem buracos e sem sobreposição.
 *
 * As datas são geradas RELATIVAS a hoje, para que o exemplo sempre mostre
 * ciclos no prazo, em atenção e estourados, independentemente de quando for
 * carregado.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const D = APP.DateUtils;
  const { STATUS } = APP.CONFIG;

  /** Data ISO deslocada N dias corridos a partir de hoje (negativo = passado). */
  function d(offset) {
    return D.toISO(D.addDiasCorridos(D.hoje(), offset));
  }

  /**
   * Monta uma cadeia de períodos contíguos.
   * @param {object} ident  cliente/projeto/equipamento_tag/fase/fornecedor/tipo_documento
   * @param {Array}  passos [{ rev, dono, de, ate, justificativa }] com `de`/`ate`
   *                        em offsets de dias a partir de hoje.
   */
  function cadeia(ident, passos) {
    return passos.map((p) => Object.assign({}, ident, {
      rodada_revisao: p.rev,
      status_atual: p.dono,
      data_recebimento: d(p.de),
      data_envio: p.ate === null ? '' : d(p.ate),
      justificativa_pausa: p.justificativa || '',
      /* Rateio interno da Engenharia. Alguns períodos ficam sem distribuição
         de propósito, para o dashboard mostrar o saldo "Não alocado". */
      disciplinas: p.disc || {}
    }));
  }

  /**
   * Monta uma REMESSA de ADF: vários documentos entregues juntos, cada um em
   * sua própria revisão, compartilhando os mesmos períodos.
   *
   * Cada documento vira uma cadeia independente — é exatamente o que o
   * formulário produz ao salvar uma remessa.
   *
   * @param {object} ident   identificação sem o tipo de documento
   * @param {Array}  docs    [{ tipo, rev }]
   * @param {Array}  passos  [{ dono, de, ate, disc }] — os períodos comuns
   */
  function remessa(ident, docs, passos) {
    const saida = [];
    docs.forEach((doc) => {
      passos.forEach((p) => {
        saida.push(Object.assign({}, ident, {
          tipo_documento: doc.tipo,
          rodada_revisao: doc.rev,
          status_atual: p.dono,
          data_recebimento: d(p.de),
          data_envio: p.ate === null ? '' : d(p.ate),
          justificativa_pausa: p.justificativa || '',
          disciplinas: p.disc || {}
        }));
      });
    });
    return saida;
  }

  function gerar() {
    const E = STATUS.ENGENHARIA;
    const F = STATUS.FORNECEDOR;
    const C = STATUS.CLIENTE;
    const OK = STATUS.APROVADO;

    return [].concat(

      /* =================================================================
       * PETROBRAS · P-84 UTGCA · P-1201 A/B (bombas centrífugas)
       * PATEC — concorrência. SULZER venceu; KSB parou no meio.
       * ================================================================= */
      cadeia(
        { cliente: 'PETROBRAS', projeto: 'P-84 UTGCA', equipamento_tag: 'P-1201 A/B',
          fase: 'PATEC', fornecedor: 'SULZER' },
        [
          { rev: 'REV 0', dono: E,  de: -72, ate: -65, disc: { MECANICA: 4, PROCESSOS: 3 } },
          { rev: 'REV 0', dono: F,  de: -65, ate: -55 },
          { rev: 'REV 1', dono: E,  de: -55, ate: -48, disc: { MECANICA: 5, ELETRICA: 2 } },
          { rev: 'REV 1', dono: OK, de: -48, ate: -46, disc: { MECANICA: 2 } }
        ]
      ),
      cadeia(
        { cliente: 'PETROBRAS', projeto: 'P-84 UTGCA', equipamento_tag: 'P-1201 A/B',
          fase: 'PATEC', fornecedor: 'KSB' },
        [
          { rev: 'REV 0', dono: E, de: -70, ate: -60, disc: { MECANICA: 6, PROCESSOS: 4 } },
          { rev: 'REV 0', dono: F, de: -60, ate: -44 }
        ]
      ),

      /* ADF do vencedor — duas frentes documentais em paralelo. */
      cadeia(
        { cliente: 'PETROBRAS', projeto: 'P-84 UTGCA', equipamento_tag: 'P-1201 A/B',
          fase: 'ADF', fornecedor: 'SULZER', tipo_documento: 'FOLHA DE DADOS' },
        [
          { rev: 'REV 0', dono: E,  de: -40, ate: -33, disc: { PROCESSOS: 4, INSTRUMENTACAO: 3 } },
          { rev: 'REV 0', dono: F,  de: -33, ate: -22 },
          { rev: 'REV A', dono: E,  de: -22, ate: -16, disc: { PROCESSOS: 3, MECANICA: 3 } },
          { rev: 'REV A', dono: E,  de: -16, ate: -14, disc: { PROCESSOS: 2 } }
        ]
      ),
      cadeia(
        { cliente: 'PETROBRAS', projeto: 'P-84 UTGCA', equipamento_tag: 'P-1201 A/B',
          fase: 'ADF', fornecedor: 'SULZER', tipo_documento: 'DESENHO DIMENSIONAL' },
        [
          { rev: 'REV 0', dono: E, de: -30, ate: -21 },
          { rev: 'REV 0', dono: F, de: -21, ate: -12 },
          /* Período em aberto: NÃO entra no SLA até receber a data final. */
          { rev: 'REV A', dono: E, de: -12, ate: null }
        ]
      ),

      /* Uma REMESSA de verdade: três documentos entregues na mesma data, cada
         um em uma revisão diferente. É o caso que a grade agrupa em ADF. */
      remessa(
        { cliente: 'PETROBRAS', projeto: 'P-84 UTGCA', equipamento_tag: 'P-1201 A/B',
          fase: 'ADF', fornecedor: 'SULZER' },
        [
          { tipo: 'PLANO DE PINTURA',   rev: 'REV 0' },
          { tipo: 'CURVA DE DESEMPENHO', rev: 'REV 2' },
          { tipo: 'LISTA DE MATERIAIS', rev: 'REV 1' }
        ],
        [
          { dono: E, de: -20, ate: -13, disc: { MECANICA: 4, PROCESSOS: 3 } },
          /* Devolvidos juntos; o fornecedor ainda não respondeu. */
          { dono: F, de: -13, ate: null }
        ]
      ),

      /* =================================================================
       * BRASKEM · UNIB-3 REVAMP · V-2301 (vaso separador)
       * Ciclo estourado, com uma consulta formal ao cliente no meio.
       * ================================================================= */
      cadeia(
        { cliente: 'BRASKEM', projeto: 'UNIB-3 REVAMP', equipamento_tag: 'V-2301',
          fase: 'PATEC', fornecedor: 'CONFAB' },
        [
          { rev: 'REV 0', dono: E, de: -95, ate: -86, disc: { MECANICA: 5, CIVIL: 4 } },
          { rev: 'REV 0', dono: F, de: -86, ate: -70 },
          { rev: 'REV 1', dono: E, de: -70, ate: -66, disc: { MECANICA: 4 } },
          { rev: 'REV 1', dono: C, de: -66, ate: -51,
            justificativa: 'Divergência no dimensionamento do bocal N4.\n' +
              'Consulta formal enviada ao cliente (e-mail BRK-2301-014), ' +
              'aguardando definição da pressão de projeto.' },
          { rev: 'REV 1', dono: E, de: -51, ate: -38, disc: { MECANICA: 8, TUBULACAO: 5 } },
          { rev: 'REV 2', dono: F, de: -38, ate: -24 },
          /* Sem distribuição de propósito: aparece como "Não alocado". */
          { rev: 'REV 2', dono: E, de: -24, ate: -9 },
          /* EM ABERTO com o fornecedor há 9 dias -> prazo de 7 estourado:
             o painel "Rodada Atual" manda COBRAR, atrasado há 2 dias. */
          { rev: 'REV 3', dono: F, de: -9, ate: null }
        ]
      ),
      cadeia(
        { cliente: 'BRASKEM', projeto: 'UNIB-3 REVAMP', equipamento_tag: 'V-2301',
          fase: 'PATEC', fornecedor: 'NOVACAP EQUIPAMENTOS' },
        [
          { rev: 'REV 0', dono: E, de: -93, ate: -80 },
          { rev: 'REV 0', dono: F, de: -80, ate: -62 }
        ]
      ),

      /* =================================================================
       * BRASKEM · UNIB-3 REVAMP · TQ-4102 (tanque atmosférico)
       * Ciclo em atenção, hoje parado com o cliente.
       * ================================================================= */
      cadeia(
        { cliente: 'BRASKEM', projeto: 'UNIB-3 REVAMP', equipamento_tag: 'TQ-4102',
          fase: 'ADF', fornecedor: 'USIMINAS MECANICA', tipo_documento: 'DESENHO DE ARRANJO' },
        [
          { rev: 'REV 0', dono: E, de: -52, ate: -45, disc: { CIVIL: 4, MECANICA: 3 } },
          { rev: 'REV 0', dono: F, de: -45, ate: -18 },
          { rev: 'REV A', dono: E, de: -18, ate: -9, disc: { CIVIL: 6, TUBULACAO: 3 } },
          { rev: 'REV A', dono: C, de: -9,  ate: -2,
            justificativa: 'Aguardando o cliente confirmar a cota de implantação civil ' +
              '(EL. +4.250).\nSem isso não é possível fechar a elevação dos bocais.' },
          /* EM ABERTO conosco há 2 dias -> temos 5 dias para responder. */
          { rev: 'REV A', dono: E, de: -2, ate: null }
        ]
      ),
      cadeia(
        { cliente: 'BRASKEM', projeto: 'UNIB-3 REVAMP', equipamento_tag: 'TQ-4102',
          fase: 'ADF', fornecedor: 'USIMINAS MECANICA', tipo_documento: 'MEMORIAL DE CALCULO' },
        [
          { rev: 'REV 0', dono: E,  de: -30, ate: -26 },
          { rev: 'REV 0', dono: E, de: -26, ate: -24 }
        ]
      ),

      /* =================================================================
       * VALE · S11D EXPANSAO — ciclos recentes, dentro do prazo.
       * ================================================================= */
      cadeia(
        { cliente: 'VALE', projeto: 'S11D EXPANSAO', equipamento_tag: 'TC-4501',
          fase: 'PATEC', fornecedor: 'METSO OUTOTEC' },
        [
          { rev: 'REV 0', dono: E, de: -16, ate: -11, disc: { MECANICA: 3, AUTOMACAO: 2 } },
          { rev: 'REV 0', dono: F, de: -11, ate: -4 },
          /* EM ABERTO conosco há 4 dias -> faltam 3 para responder. */
          { rev: 'REV 1', dono: E, de: -4,  ate: null }
        ]
      ),
      cadeia(
        { cliente: 'VALE', projeto: 'S11D EXPANSAO', equipamento_tag: 'TC-4501',
          fase: 'PATEC', fornecedor: 'TENOVA TAKRAF' },
        [
          { rev: 'REV 0', dono: E, de: -15, ate: -6, disc: { MECANICA: 6, AUTOMACAO: 3 } },
          /* EM ABERTO com o fornecedor há 6 dias -> falta 1 dia: ATENÇÃO. */
          { rev: 'REV 0', dono: F, de: -6,  ate: null }
        ]
      ),
      cadeia(
        { cliente: 'VALE', projeto: 'S11D EXPANSAO', equipamento_tag: 'BR-7702',
          fase: 'ADF', fornecedor: 'FLSMIDTH', tipo_documento: 'LISTA DE MATERIAIS' },
        [
          { rev: 'REV 0', dono: E, de: -27, ate: -21 },
          { rev: 'REV 0', dono: F, de: -21, ate: -7 },
          /* EM ABERTO conosco há 7 dias -> vence HOJE. */
          { rev: 'REV A', dono: E, de: -7,  ate: null }
        ]
      ),
      cadeia(
        { cliente: 'VALE', projeto: 'S11D EXPANSAO', equipamento_tag: 'BR-7702',
          fase: 'ADF', fornecedor: 'FLSMIDTH', tipo_documento: 'PLANO DE INSPECAO E TESTES' },
        [
          { rev: 'REV 0', dono: E, de: -25, ate: -22 },
          { rev: 'REV 0', dono: C, de: -22, ate: -19,
            justificativa: 'Cliente revisando a matriz de criticidade antes de liberar os hold points.' },
          { rev: 'REV 0', dono: E, de: -19, ate: -14 },
          { rev: 'REV 0', dono: F, de: -14, ate: -3 }
        ]
      )
    );
  }

  /* =====================================================================
   * Lista de Documentos de exemplo (ADF)
   *
   * Cobre os três casos que o painel precisa distinguir: documento já
   * aprovado, documento em tramitação e documento planejado que ainda não foi
   * emitido. Os nomes coincidem de propósito com os das cadeias acima — é o
   * cruzamento entre LD e registros que produz a visão consolidada.
   * =================================================================== */
  function pacote(ident, docs) {
    return docs.map((x) => Object.assign({}, ident, {
      fase: 'ADF',
      numeracao: x[0],
      tipo_documento: x[1],
      revisao_prevista: x[2] || '',
      /* Ciclo de vida do documento: PARA APROVACAO -> APROVADO (fornecedor
         certificando) -> CERTIFICADO (encerrado). Ver lista-docs.js. */
      status: x[3] || 'PARA APROVACAO'
    }));
  }

  function gerarListaDocs() {
    return [].concat(
      pacote(
        { cliente: 'PETROBRAS', projeto: 'P-84 UTGCA', equipamento_tag: 'P-1201 A/B',
          fornecedor: 'SULZER' },
        [
          /* Analisada, aprovada e já certificada: processo encerrado. */
          ['FD-1201-001', 'FOLHA DE DADOS', 'REV 0', 'CERTIFICADO'],
          ['DE-1201-001', 'DESENHO DIMENSIONAL', 'REV 0'],
          ['DE-1201-002', 'DESENHO DE ARRANJO', 'REV 0'],
          /* Aprovado pela Engenharia; está com o fornecedor certificando —
             o tempo corre para ele, sem o relógio de 7 dias da rodada. */
          ['PP-1201-001', 'PLANO DE PINTURA', 'REV 0', 'APROVADO'],
          ['CD-1201-001', 'CURVA DE DESEMPENHO', 'REV 0'],
          ['LM-1201-001', 'LISTA DE MATERIAIS', 'REV 0'],
          ['MC-1201-001', 'MEMORIAL DE CALCULO', 'REV 0'],
          ['PIT-1201-001', 'PLANO DE INSPECAO E TESTES', 'REV 0'],
          ['DB-1201-001', 'DATA BOOK', 'REV 0'],
          ['MO-1201-001', 'MANUAL DE OPERACAO E MANUTENCAO', 'REV 0']
        ]
      ),
      pacote(
        { cliente: 'BRASKEM', projeto: 'UNIB-3 REVAMP', equipamento_tag: 'TQ-4102',
          fornecedor: 'USIMINAS MECANICA' },
        [
          ['DA-4102-001', 'DESENHO DE ARRANJO', 'REV 0'],
          ['MC-4102-001', 'MEMORIAL DE CALCULO', 'REV 0', 'CERTIFICADO'],
          ['DF-4102-001', 'DESENHO DE FABRICACAO', 'REV 0'],
          ['PS-4102-001', 'PROCEDIMENTO DE SOLDAGEM', 'REV 0'],
          ['CM-4102-001', 'CERTIFICADO DE MATERIAL', 'REV 0']
        ]
      ),
      pacote(
        { cliente: 'VALE', projeto: 'S11D EXPANSAO', equipamento_tag: 'BR-7702',
          fornecedor: 'FLSMIDTH' },
        [
          ['LM-7702-001', 'LISTA DE MATERIAIS', 'REV 0'],
          ['PIT-7702-001', 'PLANO DE INSPECAO E TESTES', 'REV 0'],
          ['DE-7702-001', 'DESENHO DIMENSIONAL', 'REV 0'],
          ['DB-7702-001', 'DATA BOOK', 'REV 0']
        ]
      )
    );
  }

  APP.Seed = { gerar, gerarListaDocs };
})(window);
