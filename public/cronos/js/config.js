/* =============================================================================
 * config.js — Constantes, enums e configurações globais da aplicação.
 * Carregado ANTES de todos os outros scripts.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});

  /* ---------------------------------------------------------------------
   * Enums de domínio
   * ------------------------------------------------------------------- */
  const FASES = ['PATEC', 'ADF'];

  const STATUS = {
    ENGENHARIA: 'Com Engenharia',
    FORNECEDOR: 'Com Fornecedor',
    CLIENTE: 'Aguardando Cliente',
    APROVADO: 'Aprovado (Fim do Ciclo)'
  };

  const STATUS_LIST = [
    STATUS.ENGENHARIA,
    STATUS.FORNECEDOR,
    STATUS.CLIENTE,
    STATUS.APROVADO
  ];

  /* Campos de texto que sofrem .trim().toUpperCase() automático */
  const CAMPOS_UPPERCASE = [
    'cliente',
    'projeto',
    'equipamento_tag',
    'fornecedor',
    'tipo_documento',
    'rodada_revisao',
    'grd'
  ];

  /* -------------------------------------------------------------------
   * Tipos de pausa dentro de um período.
   *
   * O tipo decide PARA QUEM vão os dias parados:
   *   CLIENTE    -> tempo do Cliente (comportamento historico, padrao)
   *   FORNECEDOR -> Bloqueado. Ex.: o documento do fornecedor A ficou parado
   *                 esperando o fornecedor B fechar a parte dele para o
   *                 pacote seguir junto. Nao e tempo da Engenharia, nem do
   *                 fornecedor A, nem do Cliente.
   *   OUTRO      -> Bloqueado, por um motivo que a justificativa explica.
   *
   * FORNECEDOR e OUTRO caem no MESMO balde ("Bloqueado"); o tipo continua
   * gravado para rastreabilidade na grade, no detalhe e no CSV.
   * ----------------------------------------------------------------- */
  const TIPO_PAUSA = {
    CLIENTE: 'CLIENTE',
    FORNECEDOR: 'FORNECEDOR',
    OUTRO: 'OUTRO'
  };

  const TIPOS_PAUSA_LISTA = [
    { valor: TIPO_PAUSA.CLIENTE,    rotulo: 'Aguardando o Cliente' },
    { valor: TIPO_PAUSA.FORNECEDOR, rotulo: 'Aguardando outro fornecedor' },
    { valor: TIPO_PAUSA.OUTRO,      rotulo: 'Outro motivo (bloqueio)' }
  ];

  /* Rotulo curto do balde nao atribuivel, usado em graficos e colunas. */
  const ROTULO_BLOQUEIO = 'Bloqueado';

  /* Campos de texto livre — preservam a formatação original do usuário */
  const CAMPOS_TEXTO_LIVRE = ['justificativa_pausa'];

  /* ---------------------------------------------------------------------
   * Configuração padrão (persistida em localStorage, editável na UI)
   * ------------------------------------------------------------------- */
  const DEFAULT_SETTINGS = {
    /* Prazo total do ciclo de vida do documento, em DIAS CORRIDOS. */
    prazoCicloDiasCorridos: 60,

    /* Limiar (dias corridos restantes) para o ciclo entrar em "Atenção". */
    limiarAtencaoDias: 10,

    /* Prazo de cada RODADA, em dias corridos, contado a partir do início do
     * período em aberto. É o relógio do dia a dia:
     *   fornecedor entrega 17/08 -> engenharia devolve até 24/08
     *   engenharia devolve 24/08 -> fornecedor responde até 31/08
     * PATEC e ADF têm valores próprios porque são frentes distintas. */
    prazoRodadaDias: { PATEC: 7, ADF: 7 },

    /* Dias restantes a partir dos quais a rodada entra em "Atenção". */
    limiarAtencaoRodada: 2,

    /* Unidade de contagem de TODOS os SLAs:
     *   'corridos' -> todos os dias do calendário (PADRÃO)
     *   'uteis'    -> desconta sábados, domingos e feriados (se ligados) */
    tipoContagem: 'corridos',

    /* Convenção de ponta:
     *   false -> "duração"  : mesmo dia = 0. 05/10 -> 10/10 = 5.  (PADRÃO)
     *   true  -> "inclusiva": mesmo dia = 1. 05/10 -> 10/10 = 6. */
    contagemInclusiva: false,

    /* Só tem efeito quando tipoContagem = 'uteis'. */
    considerarFeriados: false,

    /* Feriados adicionais (empresa/estaduais) no formato YYYY-MM-DD. */
    feriadosCustomizados: [],

    /* Tema visual: 'light' | 'dark' */
    tema: 'light'
  };

  /* ---------------------------------------------------------------------
   * Chaves de persistência
   * ------------------------------------------------------------------- */
  const KEYS = {
    REGISTROS: 'sla_eng_registros_v1',
    SETTINGS: 'sla_eng_settings_v1',
    /* Lista de Documentos da ADF (o PLANO do que o fornecedor vai entregar).
       Chave PROPRIA, separada dos registros: a LD nao e medicao, e escopo.
       Nenhuma operacao da LD toca em `sla_eng_registros_v1`. */
    LISTA_DOCS: 'sla_eng_lista_docs_v1'
  };

  /* ---------------------------------------------------------------------
   * Sugestões de preenchimento (datalists)
   * ------------------------------------------------------------------- */
  const SUGESTOES_REVISAO = [
    'REV 0', 'REV A', 'REV B', 'REV C', 'REV D',
    'REV 1', 'REV 2', 'REV 3', 'REV 4'
  ];

  /* Disciplinas internas da Engenharia. A lista é só sugestão: o campo aceita
     texto livre (em UPPERCASE) e aprende com o que já foi cadastrado. */
  const DISCIPLINAS_PADRAO = [
    'MECANICA',
    'ELETRICA',
    'INSTRUMENTACAO',
    'PROCESSOS',
    'TUBULACAO',
    'CIVIL',
    'AUTOMACAO',
    'SEGURANCA'
  ];

  /* Rótulo do saldo não distribuído nos gráficos e tabelas. */
  const DISCIPLINA_NAO_ALOCADO = 'Não alocado';

  const SUGESTOES_TIPO_DOC = [
    'LISTA DE DOCUMENTOS',
    'FOLHA DE DADOS',
    'DESENHO DIMENSIONAL',
    'DESENHO DE ARRANJO',
    'DESENHO DE FABRICACAO',
    'DIAGRAMA ELETRICO',
    'LISTA DE MATERIAIS',
    'MEMORIAL DE CALCULO',
    'CURVA DE DESEMPENHO',
    'PLANO DE PINTURA',
    'PLANO DE INSPECAO E TESTES',
    'PROCEDIMENTO DE SOLDAGEM',
    'CERTIFICADO DE MATERIAL',
    'DATA BOOK',
    'MANUAL DE OPERACAO E MANUTENCAO'
  ];

  /* ---------------------------------------------------------------------
   * Paleta dos gráficos.
   *
   * Os valores REAIS vivem no CSS (custom properties --eng/--forn/--cli) para
   * que exista uma única fonte da verdade e o tema escuro troque tudo de uma
   * vez. Os hex abaixo são apenas o fallback caso o CSS não tenha carregado.
   *
   * A paleta é a categórica validada (slots 1-3): azul, laranja e verde-água.
   * Ela passa nos testes de banda de luminosidade, croma mínimo, separação sob
   * protanopia/deuteranopia (ΔE 9.2 claro / 9.4 escuro) e visão normal
   * (ΔE 24.0 claro / 20.9 escuro) contra as superfícies reais da aplicação.
   * O verde-água fica em 2,82:1 no fundo claro — por isso todo gráfico traz
   * rótulos diretos com o valor e existe a visão em tabela (aba Dados Brutos).
   * NÃO substituir estes matizes sem revalidar o conjunto.
   * ------------------------------------------------------------------- */
  const CORES_FALLBACK = {
    eng: '#2a78d6',
    forn: '#eb6834',
    cli: '#1baf7a',
    /* Cinza neutro: o balde 'Bloqueado' NAO e uma serie categorica. A falta
       de matiz e o recado -- tempo sem dono. Mesma convencao do 'Nao
       alocado' das disciplinas, e por isso nao exige revalidar a paleta. */
    bloq: '#8a94a6'
  };

  /** Lê um custom property do CSS, com fallback. */
  function corDoTema(nome, padrao) {
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
      return v || padrao;
    } catch (e) {
      return padrao;
    }
  }

  /** Paleta corrente (reflete o tema claro/escuro ativo). */
  function paleta() {
    return {
      eng: corDoTema('--eng', CORES_FALLBACK.eng),
      forn: corDoTema('--forn', CORES_FALLBACK.forn),
      cli: corDoTema('--cli', CORES_FALLBACK.cli),
      bloq: corDoTema('--bloq', CORES_FALLBACK.bloq),
      engInk: corDoTema('--eng-ink', CORES_FALLBACK.eng),
      fornInk: corDoTema('--forn-ink', CORES_FALLBACK.forn),
      cliInk: corDoTema('--cli-ink', CORES_FALLBACK.cli),
      superficie: corDoTema('--bg-elev', '#ffffff'),
      grade: corDoTema('--border', '#e2e8f0'),
      eixo: corDoTema('--border-strong', '#cbd5e1'),
      tinta: corDoTema('--fg', '#0f172a'),
      tintaFraca: corDoTema('--fg-muted', '#64748b')
    };
  }

  APP.CONFIG = {
    FASES,
    STATUS,
    STATUS_LIST,
    CAMPOS_UPPERCASE,
    TIPO_PAUSA,
    TIPOS_PAUSA_LISTA,
    ROTULO_BLOQUEIO,
    CAMPOS_TEXTO_LIVRE,
    DEFAULT_SETTINGS,
    KEYS,
    SUGESTOES_REVISAO,
    SUGESTOES_TIPO_DOC,
    DISCIPLINAS_PADRAO,
    DISCIPLINA_NAO_ALOCADO,
    CORES_FALLBACK,
    paleta
  };
})(window);
