/* =============================================================================
 * lista-docs.js — Lista de Documentos (LD) da fase ADF.
 *
 * O QUE É: no início de uma ADF o fornecedor entrega a Lista de Documentos —
 * tudo o que ele pretende emitir até o fim do processo. A LD é o ESCOPO
 * combinado, e existe antes de qualquer documento ser enviado.
 *
 * POR QUE É UM ARMAZENAMENTO SEPARADO (e não registros "vazios"):
 *   Um registro do sistema é um PERÍODO — um intervalo com um dono. Um
 *   documento planejado e ainda não enviado não tem intervalo nenhum. Forçá-lo
 *   a virar registro exigiria datas falsas, poluiria o SLA e o ciclo de 60
 *   dias, e quebraria a identidade Eng+Forn+Cli+Bloq == Duração.
 *   A LD é PLANO; os registros são MEDIÇÃO. Chaves distintas, sem contato:
 *   nenhuma operação daqui escreve em `sla_eng_registros_v1`.
 *
 * O CRUZAMENTO é feito na leitura, por `consolidar()`: para cada documento da
 * LD procura-se a CADEIA correspondente (mesma identificação + tipo do
 * documento). Se existe cadeia, o documento herda dela a revisão corrente, com
 * quem está e o prazo; se não existe, ele aparece como "não enviado".
 * O caminho inverso também é coberto: documentos que já têm cadeia mas não
 * estão na LD são marcados `foraDaLD` — nada fica escondido.
 *
 * ESCOPO de uma LD: CLIENTE · PROJETO · EQUIPAMENTO · FORNECEDOR (fase ADF).
 * É o mesmo recorte da cadeia, menos o tipo do documento — ou seja, uma LD por
 * pacote de documentação contratado.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const { KEYS, STATUS } = APP.CONFIG;

  const SEP = '§';

  /* Situações possíveis de um documento na visão consolidada.
     Estas são CALCULADAS a partir dos registros — o usuário não as digita. */
  const SITUACAO = {
    NAO_ENVIADO: 'nao-enviado',
    ATRASADO: 'atrasado',
    ATENCAO: 'atencao',
    NO_PRAZO: 'no-prazo',
    SEM_PRAZO: 'sem-prazo',
    CERTIFICANDO: 'certificando',   // aprovado, com o fornecedor certificando
    CERTIFICADO: 'certificado',     // fim do processo
    CANCELADO: 'cancelado'
  };

  /* Ordem de urgência na lista de trabalho. */
  const PESO = {
    'atrasado': 0,
    'atencao': 1,
    'no-prazo': 2,
    'sem-prazo': 3,
    'certificando': 4,
    'nao-enviado': 5,
    'certificado': 6,
    'cancelado': 7
  };

  /* -------------------------------------------------------------------
   * STATUS NA LISTA — o CICLO DE VIDA do documento na ADF.
   *
   * O processo real da ADF tem estágios que NÃO são "quem está com o
   * documento" (isso é o responsável do período, que mede tempo):
   *
   *   PARA APROVACAO  o documento vai e volta nas rodadas normais, a
   *                   Engenharia comenta e o fornecedor revisa.
   *   RECUSADO        a Engenharia recusou e devolveu para o fornecedor
   *                   ajustar. Continua tramitando — é o DESFECHO da última
   *                   análise, não uma parada.
   *   APROVADO        a Engenharia aprovou. O documento volta ao FORNECEDOR
   *                   para ele certificar — logo o tempo corre para ele.
   *   APROVADO COM    aprovado, mas com ajustes simples pendentes. Mesmo
   *   COMENTARIOS     caminho do aprovado: o fornecedor atende os comentários
   *                   e devolve certificado.
   *   CERTIFICADO     a Engenharia aceitou o certificado e emitiu o
   *                   documento. Fim do processo daquele documento.
   *
   *   CANCELADO       saída lateral: retirado do escopo combinado.
   *
   * POR QUE ISSO VIVE AQUI E NÃO EM `status_atual`:
   *   `status_atual` é o responsável de UM PERÍODO — ele existe para medir
   *   tempo. Usá-lo para dizer "aprovado" tinha dois efeitos colaterais
   *   graves: quebrava a remessa (a chave dela inclui o responsável, então o
   *   documento aprovado se soltava do envelope) e jogava todo o tempo
   *   daquele período na Engenharia, independentemente de quem realmente
   *   estava com ele. Ciclo de vida é do DOCUMENTO; responsável é do PERÍODO.
   *
   * Sai do relógio de 7 dias da rodada tudo o que não é mais ida-e-volta de
   * análise: os dois "aprovado", o certificado e o cancelado. PARA APROVACAO e
   * RECUSADO seguem com o prazo correndo.
   * ----------------------------------------------------------------- */
  const STATUS_LD = {
    PARA_APROVACAO: 'PARA APROVACAO',
    RECUSADO: 'RECUSADO',
    APROVADO: 'APROVADO',
    APROVADO_COM_COMENTARIOS: 'APROVADO COM COMENTARIOS',
    CERTIFICADO: 'CERTIFICADO',
    CANCELADO: 'CANCELADO'
  };

  const STATUS_LD_LISTA = [
    { valor: STATUS_LD.PARA_APROVACAO, rotulo: 'Para aprovação' },
    { valor: STATUS_LD.RECUSADO,       rotulo: 'Recusado — fornecedor ajustando' },
    { valor: STATUS_LD.APROVADO,       rotulo: 'Aprovado — fornecedor certificando' },
    { valor: STATUS_LD.APROVADO_COM_COMENTARIOS,
      rotulo: 'Aprovado com comentários — fornecedor atendendo e certificando' },
    { valor: STATUS_LD.CERTIFICADO,    rotulo: 'Certificado — processo encerrado' },
    { valor: STATUS_LD.CANCELADO,      rotulo: 'Cancelado (fora do escopo)' }
  ];

  /**
   * Status em que o documento ainda TRAMITA — vai e volta nas rodadas, com o
   * relógio de 7 dias correndo.
   *
   * RECUSADO entra aqui: recusar é devolver para o fornecedor ajustar, ou
   * seja, é uma rodada como qualquer outra. O status existe para registrar o
   * DESFECHO da última análise, não para mudar o comportamento do prazo.
   */
  function emTramitacao(status) {
    return status === STATUS_LD.PARA_APROVACAO || status === STATUS_LD.RECUSADO;
  }

  /**
   * Status em que a Engenharia já aprovou e o documento está com o FORNECEDOR
   * para certificar. "Com comentários" segue o mesmo caminho: o fornecedor
   * atende os comentários e devolve certificado — não há nova rodada de
   * análise, então também sai do relógio de 7 dias.
   */
  function emCertificacaoStatus(status) {
    return status === STATUS_LD.APROVADO ||
      status === STATUS_LD.APROVADO_COM_COMENTARIOS;
  }

  /* Estágios anteriores desta coluna. Migração na LEITURA, como em
     lerPausas(): nenhum item precisa ser reescrito. */
  const STATUS_ANTIGOS = {
    'PREVISTO': STATUS_LD.PARA_APROVACAO,
    'EM EMISSAO': STATUS_LD.PARA_APROVACAO,
    'EM EMISSÃO': STATUS_LD.PARA_APROVACAO
  };

  /** Qualquer coisa fora do enum vira PARA APROVACAO. */
  function statusValido(s) {
    const v = (s == null ? '' : String(s)).trim().toUpperCase().replace(/\s+/g, ' ');
    if (STATUS_ANTIGOS[v]) return STATUS_ANTIGOS[v];
    const conhecidos = STATUS_LD_LISTA.map(function (x) { return x.valor; });
    return conhecidos.indexOf(v) >= 0 ? v : STATUS_LD.PARA_APROVACAO;
  }

  /** O documento saiu das rodadas: não há mais o que responder ou cobrar. */
  function foraDasRodadas(status) {
    return emCertificacaoStatus(status) ||
      status === STATUS_LD.CERTIFICADO ||
      status === STATUS_LD.CANCELADO;
  }

  function up(v) {
    return (v === null || v === undefined ? '' : String(v)).trim().toUpperCase();
  }

  function uuid() {
    return APP.Store && APP.Store.uuid ? APP.Store.uuid() : String(Math.random()).slice(2);
  }

  /* =====================================================================
   * Escopo
   * =================================================================== */

  function chaveEscopo(o) {
    return [up(o.cliente), up(o.projeto), up(o.equipamento_tag), up(o.fornecedor)].join(SEP);
  }

  function rotuloEscopo(o) {
    return [o.cliente, o.projeto, o.equipamento_tag, o.fornecedor]
      .filter(Boolean).join(' · ');
  }

  /** Chave da cadeia ADF equivalente a um item da LD. */
  function chaveCadeiaDoItem(item) {
    return APP.Engine.chaveCadeia({
      cliente: item.cliente,
      projeto: item.projeto,
      equipamento_tag: item.equipamento_tag,
      fase: 'ADF',
      fornecedor: item.fornecedor,
      tipo_documento: item.tipo_documento
    });
  }

  /* =====================================================================
   * Normalização
   * =================================================================== */

  function normalizarItem(bruto) {
    const b = bruto || {};
    return {
      id: b.id || uuid(),
      cliente: up(b.cliente),
      projeto: up(b.projeto),
      equipamento_tag: up(b.equipamento_tag),
      fornecedor: up(b.fornecedor),
      /* A LD só existe em ADF; o campo fica gravado para deixar isso explícito
         em quem for ler o JSON exportado. */
      fase: 'ADF',
      tipo_documento: up(b.tipo_documento),
      /* Numeração do documento no fornecedor. Opcional.
         Compatibilidade: até a primeira versão da LD este campo se chamava
         `codigo`. A adaptação é feita na LEITURA, como em lerPausas() — nenhum
         item precisa ser reescrito para continuar valendo. */
      numeracao: up(b.numeracao !== undefined && b.numeracao !== '' ? b.numeracao : b.codigo),
      /* Revisão prevista de emissão. Opcional, meramente informativa: a
         revisão que VALE é sempre a da última rodada registrada. */
      revisao_prevista: up(b.revisao_prevista),
      /* Status DECLARADO no plano (ver STATUS_LD). Não é a situação real. */
      status: statusValido(b.status),
      observacao: b.observacao == null ? '' : String(b.observacao),
      criado_em: b.criado_em || new Date().toISOString(),
      /* Preservado na leitura: só uma edição de verdade muda esta data (ver
         `atualizar`). A importação depende dela para saber qual versão de um
         documento é a mais recente. */
      atualizado_em: b.atualizado_em || new Date().toISOString()
    };
  }

  function itemValido(i) {
    return !!(i.cliente && i.projeto && i.equipamento_tag && i.fornecedor && i.tipo_documento);
  }

  /* =====================================================================
   * Persistência (mesmo padrão adapter do Store)
   * =================================================================== */

  const LocalStorageAdapter = {
    nome: 'localStorage',
    async carregar() {
      try {
        const bruto = global.localStorage.getItem(KEYS.LISTA_DOCS);
        if (!bruto) return [];
        const dados = JSON.parse(bruto);
        return Array.isArray(dados) ? dados : [];
      } catch (e) {
        console.error('[ListaDocs] Falha ao ler o localStorage:', e);
        return [];
      }
    },
    async gravar(lista) {
      try {
        global.localStorage.setItem(KEYS.LISTA_DOCS, JSON.stringify(lista));
        return true;
      } catch (e) {
        console.error('[ListaDocs] Falha ao gravar:', e);
        throw new Error(
          'Não foi possível salvar a Lista de Documentos. O armazenamento ' +
          'local pode estar cheio ou bloqueado (janela anônima).'
        );
      }
    }
  };

  let _adapter = LocalStorageAdapter;
  let _cache = [];
  let _versao = 0;        // invalida o índice sem recalcular a cada consulta
  let _indice = null;
  const _listeners = [];

  function emitir() {
    _versao++;
    _indice = null;
    _listeners.forEach((fn) => {
      try { fn(_cache); } catch (e) { console.error('[ListaDocs] listener:', e); }
    });
  }

  /** Mapa chaveCadeia -> status do ciclo de vida. Memoizado por versão. */
  function indicePorCadeia() {
    if (_indice) return _indice;
    _indice = new Map();
    _cache.forEach((i) => {
      _indice.set(chaveCadeiaDoItem(i), statusValido(i.status));
    });
    return _indice;
  }

  /**
   * Ciclo de vida do documento de um REGISTRO (ou de qualquer objeto com a
   * identificação). Devolve null fora da ADF e para documentos que não estão
   * na Lista — nesses casos vale o comportamento de sempre.
   */
  function statusDoDocumento(r) {
    if (!r || up(r.fase) !== 'ADF') return null;
    return indicePorCadeia().get(APP.Engine.chaveCadeia(r)) || null;
  }

  /**
   * Provedor que o motor consome (`Engine.usarStatusDocumentos`).
   *
   * Ele entrega CLASSIFICAÇÃO, não nomes: o motor não deve conhecer o enum.
   * Foi assim que "APROVADO COM COMENTARIOS" nasceu quebrado — o motor
   * comparava com a string 'APROVADO' e voltava a cobrar rodada de um
   * documento que já estava em certificação. Status novo agora só precisa
   * entrar nas funções daqui.
   */
  function provedorDeStatus() {
    return {
      status: statusDoDocumento,
      emCertificacao: (r) => emCertificacaoStatus(statusDoDocumento(r)),
      encerrado: (r) => statusDoDocumento(r) === STATUS_LD.CERTIFICADO,
      cancelado: (r) => statusDoDocumento(r) === STATUS_LD.CANCELADO
    };
  }

  /* =====================================================================
   * Leitura da lista colada (Excel, Word, PDF)
   * =================================================================== */

  /* Linhas de cabeçalho de planilha que não são documentos. */
  const CABECALHOS = /^(ITEM|N[ºO°.]?|CODIGO|CÓDIGO|DOCUMENTO|DOCUMENTOS|DESCRICAO|DESCRIÇÃO|TITULO|TÍTULO|REV|REVISAO|REVISÃO|TIPO)$/i;

  /* Um "código" tem dígito, não tem espaço e é razoavelmente curto. */
  const PARECE_CODIGO = /^[A-Za-z0-9][A-Za-z0-9._\-\/]{2,}$/;
  const PARECE_REVISAO = /^(REV\s*)?[0-9]{1,2}$|^(REV\s*)?[A-Z]$/i;

  function limpar(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }

  /**
   * Interpreta uma lista colada. Formatos aceitos, por linha:
   *   NOME
   *   CODIGO <TAB|;|\|> NOME
   *   CODIGO <TAB|;|\|> NOME <TAB|;|\|> REV
   *   NOME <TAB|;|\|> REV
   *   CODIGO - NOME            (só quando o primeiro campo parece um código)
   *
   * Devolve { itens, ignoradas } — as linhas ignoradas voltam para a interface
   * poder dizer exatamente o que não entrou, em vez de sumir com elas.
   */
  function parsear(texto) {
    const itens = [];
    const ignoradas = [];

    String(texto || '').split(/\r?\n/).forEach((linhaBruta) => {
      const linha = limpar(linhaBruta);
      if (!linha) return;

      /* O teste do separador é feito na linha BRUTA: `limpar` colapsa qualquer
         espaço em branco, tabulação inclusive, e apagaria o separador vindo
         de uma colagem do Excel. */
      let partes = null;
      if (linhaBruta.indexOf('\t') >= 0) partes = linhaBruta.split('\t');
      else if (linha.indexOf('|') >= 0) partes = linha.split('|');
      else if (linha.indexOf(';') >= 0) partes = linha.split(';');

      if (!partes) {
        /* "DE-1234-001 - FOLHA DE DADOS": só divide quando o primeiro pedaço
           realmente parece um código, senão um nome com hífen viraria código. */
        const m = /^(\S+)\s+[-–—]\s+(.+)$/.exec(linha);
        partes = (m && PARECE_CODIGO.test(m[1]) && /\d/.test(m[1])) ? [m[1], m[2]] : [linha];
      }

      partes = partes.map(limpar).filter(function (p) { return p !== ''; });
      if (!partes.length) return;

      /* Linha de cabeçalho de planilha: TODOS os campos são rótulos de coluna.
         Exigir todos evita descartar um documento que por acaso se chame
         "REVISAO" em uma linha com código e nome. */
      if (partes.every(function (p) { return CABECALHOS.test(p); })) return;

      let numeracao = '';
      let nome = '';
      let rev = '';

      if (partes.length === 1) {
        nome = partes[0];
      } else if (partes.length === 2) {
        if (PARECE_REVISAO.test(partes[1])) {
          nome = partes[0];
          rev = partes[1];
        } else if (PARECE_CODIGO.test(partes[0]) && /\d/.test(partes[0])) {
          numeracao = partes[0];
          nome = partes[1];
        } else {
          nome = partes[0];
        }
      } else {
        /* Três ou mais campos: o último é revisão se parecer com uma; o
           primeiro é numeração se parecer com uma; o resto compõe o nome. */
        const copia = partes.slice();
        if (PARECE_REVISAO.test(copia[copia.length - 1])) rev = copia.pop();
        if (copia.length > 1 && PARECE_CODIGO.test(copia[0]) && /\d/.test(copia[0])) numeracao = copia.shift();
        nome = copia.join(' ');
      }

      /* Uma linha só com a numeração não identifica documento nenhum. */
      if (!nome || (PARECE_CODIGO.test(nome) && /^\d+$/.test(nome))) {
        ignoradas.push(linha);
        return;
      }
      if (CABECALHOS.test(nome)) return;

      itens.push({
        numeracao: up(numeracao),
        tipo_documento: up(nome),
        revisao_prevista: up(rev)
      });
    });

    return { itens: itens, ignoradas: ignoradas };
  }

  /* =====================================================================
   * Consolidação: LD × cadeias reais
   * =================================================================== */

  /**
   * Cruza a Lista de Documentos com o que foi efetivamente registrado.
   *
   * @param {Array} cadeias      cadeias JÁ FILTRADAS (só ADF interessa)
   * @param {Array} acoesRodada  saída de Engine.agregar — traz responsável
   *                             corrente, prazo e situação de cada cadeia aberta
   * @param {Array} itensLD      itens da LD no mesmo recorte (default: todos)
   * @returns {{itens:Array, resumo:Object, escopos:Array}}
   */
  function consolidar(cadeias, acoesRodada, itensLD) {
    const cadeiasADF = (cadeias || []).filter((c) => c.fase === 'ADF');
    const acoesPorChave = new Map((acoesRodada || []).map((a) => [a.chave, a]));
    const cadeiaPorChave = new Map(cadeiasADF.map((c) => [c.chave, c]));

    const planejados = (itensLD === undefined ? _cache : itensLD).map(normalizarItem);

    const itens = [];
    const vistas = new Set();

    /* 1. Tudo o que foi planejado na LD — inclusive o que nunca chegou. */
    planejados.forEach((p) => {
      const chave = chaveCadeiaDoItem(p);
      vistas.add(chave);
      itens.push(montarItem(p, cadeiaPorChave.get(chave) || null, acoesPorChave.get(chave) || null, true));
    });

    /* 2. O que chegou sem estar na LD. Some da LD, mas não da realidade —
     *    marcar em vez de esconder é o que mantém o painel confiável. */
    cadeiasADF.forEach((c) => {
      if (vistas.has(c.chave)) return;
      itens.push(montarItem(normalizarItem({
        id: null,
        cliente: c.cliente,
        projeto: c.projeto,
        equipamento_tag: c.equipamento_tag,
        fornecedor: c.fornecedor,
        tipo_documento: c.tipo_documento
      }), c, acoesPorChave.get(c.chave) || null, false));
    });

    itens.sort((a, b) => {
      if (a.ordem !== b.ordem) return a.ordem - b.ordem;
      const da = a.diasRestantes === null || a.diasRestantes === undefined ? 9999 : a.diasRestantes;
      const db = b.diasRestantes === null || b.diasRestantes === undefined ? 9999 : b.diasRestantes;
      if (da !== db) return da - db;
      return a.tipo_documento.localeCompare(b.tipo_documento, 'pt-BR');
    });

    /* Documento cancelado saiu do escopo: continua listado (o histórico do que
       foi combinado importa), mas não entra em nenhuma conta — senão ele
       ficaria para sempre como "não enviado" e afundaria o % aprovado. */
    const ativos = itens.filter((i) => !i.cancelado);

    const resumo = {
      total: ativos.length,
      planejados: ativos.filter((i) => i.planejado).length,
      naoEnviados: ativos.filter((i) => !i.enviado).length,
      enviados: ativos.filter((i) => i.enviado).length,
      comEngenharia: ativos.filter((i) => i.responsavel === STATUS.ENGENHARIA && !i.emCertificacao).length,
      comFornecedor: ativos.filter((i) => i.responsavel === STATUS.FORNECEDOR && !i.emCertificacao).length,
      comCliente: ativos.filter((i) => i.responsavel === STATUS.CLIENTE).length,
      /* Certificando = aprovado, com o fornecedor tirando o certificado.
         Não é avanço concluído, mas também não é rodada em aberto. */
      certificando: ativos.filter((i) => i.emCertificacao).length,
      certificados: ativos.filter((i) => i.certificado).length,
      atrasados: ativos.filter((i) => i.situacao === SITUACAO.ATRASADO).length,
      atencao: ativos.filter((i) => i.situacao === SITUACAO.ATENCAO).length,
      foraDaLD: ativos.filter((i) => i.foraDaLD).length,
      cancelados: itens.length - ativos.length
    };
    /* Só CERTIFICADO conta como escopo entregue. */
    resumo.percentualCertificado = resumo.total
      ? Math.round((resumo.certificados / resumo.total) * 100) : 0;

    const escopos = Array.from(new Set(itens.map((i) => i.chaveEscopo)));

    return { itens: itens, resumo: resumo, escopos: escopos };
  }

  /** Monta uma linha da visão consolidada. */
  function montarItem(plano, cadeia, acao, planejado) {
    const base = {
      idLD: plano.id || null,
      chave: cadeia ? cadeia.chave : chaveCadeiaDoItem(plano),
      chaveEscopo: chaveEscopo(plano),
      cliente: plano.cliente,
      projeto: plano.projeto,
      equipamento_tag: plano.equipamento_tag,
      fornecedor: plano.fornecedor,
      fase: 'ADF',
      tipo_documento: plano.tipo_documento,
      numeracao: plano.numeracao || '',
      revisao_prevista: plano.revisao_prevista || '',
      statusLD: plano.status || STATUS_LD.PARA_APROVACAO,
      cancelado: plano.status === STATUS_LD.CANCELADO,
      planejado: !!planejado,
      foraDaLD: !planejado,
      enviado: !!cadeia,
      id: cadeia ? cadeia.ultima.id_unico : null,
      revisaoAtual: cadeia ? cadeia.ultima.rodada_revisao : '',
      /* GRD da última entrega deste documento — responde "veio em qual guia". */
      grdAtual: cadeia ? (cadeia.ultima.grd || '') : '',
      qtdRodadas: cadeia ? cadeia.qtdRodadas : 0,
      /* `certificado` = processo daquele documento encerrado. É o que conta
         como avanço do escopo — um documento apenas aprovado ainda está com o
         fornecedor tirando o certificado. Preenchido logo abaixo. */
      certificado: false,
      emCertificacao: false,
      responsavel: null,
      desde: null,
      origem: null,
      dataLimite: null,
      diasRestantes: null,
      diasAtraso: 0,
      diasNoPeriodo: null,
      prazoDias: null
    };

    if (base.cancelado) {
      /* Cancelado ganha a situação mesmo quando já teve períodos: o que ele
         consumiu continua no SLA (o tempo foi gasto de verdade), mas ele não
         é mais uma pendência de escopo. */
      base.situacao = SITUACAO.CANCELADO;
      base.tipo = 'cancelado';
      base.acao = 'Cancelado';
      if (cadeia) {
        base.responsavel = cadeia.statusAtual;
        base.desde = cadeia.ultima.data_envio || cadeia.ultima.data_recebimento;
      }
    } else if (!cadeia) {
      base.situacao = SITUACAO.NAO_ENVIADO;
      base.tipo = 'enviar';
      base.acao = 'Aguardando emissão';
    } else if (base.statusLD === STATUS_LD.CERTIFICADO ||
        (cadeia.aprovada && !emCertificacaoStatus(base.statusLD))) {
      /* Certificado = fim do processo. O `cadeia.aprovada` cobre os registros
         de ADF gravados quando a aprovação ainda morava no responsável do
         período — eles continuam sendo lidos como encerrados. */
      base.situacao = SITUACAO.CERTIFICADO;
      base.tipo = 'ok';
      base.acao = 'Certificado';
      base.certificado = true;
      base.desde = cadeia.ultima.data_envio || cadeia.ultima.data_recebimento;
    } else if (emCertificacaoStatus(base.statusLD)) {
      /* Aprovado pela Engenharia: voltou ao fornecedor para certificar. O
         tempo corre para ele, mas fora do relógio de 7 dias da rodada.
         "Com comentários" segue o mesmo caminho — o fornecedor atende os
         comentários e devolve certificado. */
      base.situacao = SITUACAO.CERTIFICANDO;
      base.tipo = 'certificar';
      base.acao = base.statusLD === STATUS_LD.APROVADO_COM_COMENTARIOS
        ? 'Atendendo comentários e certificando'
        : 'Aguardando certificação';
      base.responsavel = STATUS.FORNECEDOR;
      base.emCertificacao = true;
      if (acao) {
        base.desde = acao.desde;
        base.diasNoPeriodo = acao.diasNoPeriodo;
        base.origem = acao.origem;
        base.statusPeriodoAnterior = acao.statusPeriodoAnterior;
      } else {
        base.desde = cadeia.ultima.data_envio || cadeia.ultima.data_recebimento;
      }
    } else if (acao) {
      /* A cadeia aberta já foi resolvida pelo motor: quem está com o documento,
         desde quando e até quando. Reaproveitar evita uma segunda verdade. */
      base.responsavel = acao.responsavel;
      base.desde = acao.desde;
      base.origem = acao.origem;
      /* Quem DEVOLVEU o documento. Sem isto a coluna "Desde" diria "devolvido
         por Engenharia" para um documento que está com a Engenharia — ou seja,
         devolvido por quem o recebeu. É justamente a confusão que a distinção
         "de quem foi o tempo" × "com quem está agora" existe para evitar. */
      base.statusPeriodoAnterior = acao.statusPeriodoAnterior;
      base.dataLimite = acao.dataLimite;
      base.diasRestantes = acao.diasRestantes;
      base.diasAtraso = acao.diasAtraso;
      base.diasNoPeriodo = acao.diasNoPeriodo;
      base.prazoDias = acao.prazoDias;
      base.situacao = acao.situacao === 'indefinido' ? SITUACAO.SEM_PRAZO : acao.situacao;
      base.tipo = acao.tipo;
      base.acao = acao.acao;
    } else {
      base.situacao = SITUACAO.SEM_PRAZO;
      base.tipo = 'cliente';
      base.acao = 'Em andamento';
      base.responsavel = cadeia.statusAtual;
    }

    base.ordem = PESO[base.situacao] === undefined ? 9 : PESO[base.situacao];
    return base;
  }

  /* =====================================================================
   * API
   * =================================================================== */

  const ListaDocs = {
    SITUACAO,
    STATUS_LD,
    STATUS_LD_LISTA,
    emTramitacao,
    emCertificacaoStatus,
    foraDasRodadas,

    usarAdapter(adapter) { _adapter = adapter; },

    onChange(fn) {
      _listeners.push(fn);
      return () => {
        const i = _listeners.indexOf(fn);
        if (i >= 0) _listeners.splice(i, 1);
      };
    },

    async init() {
      _cache = (await _adapter.carregar()).map(normalizarItem).filter(itemValido);
      emitir();
      return _cache;
    },

    cache() { return _cache; },

    listar() { return _cache.slice(); },

    /** Itens de um escopo (chave de `chaveEscopo`), em ordem alfabética. */
    porEscopo(chave) {
      return _cache
        .filter((i) => chaveEscopo(i) === chave)
        .sort((a, b) => {
          /* Numeração ordena naturalmente (DE-2 antes de DE-10). Quem não tem
             numeração vai para o fim, em ordem alfabética. */
          const na = a.numeracao || '', nb = b.numeracao || '';
          if (!na !== !nb) return na ? -1 : 1;
          const c = na.localeCompare(nb, 'pt-BR', { numeric: true });
          if (c) return c;
          return a.tipo_documento.localeCompare(b.tipo_documento, 'pt-BR');
        });
    },

    /** Escopos que já têm LD cadastrada, com a contagem de documentos. */
    escopos() {
      const mapa = new Map();
      _cache.forEach((i) => {
        const k = chaveEscopo(i);
        if (!mapa.has(k)) {
          mapa.set(k, {
            chave: k,
            cliente: i.cliente,
            projeto: i.projeto,
            equipamento_tag: i.equipamento_tag,
            fornecedor: i.fornecedor,
            rotulo: rotuloEscopo(i),
            qtd: 0
          });
        }
        mapa.get(k).qtd++;
      });
      return Array.from(mapa.values())
        .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
    },

    /**
     * Acrescenta documentos a um escopo, ignorando os que já existem lá.
     * @returns {{adicionados:Array, duplicados:Array, invalidos:Array}}
     */
    async adicionarVarios(escopo, docs) {
      const adicionados = [];
      const duplicados = [];
      const invalidos = [];
      const chave = chaveEscopo(escopo);
      const existentes = new Set(this.porEscopo(chave).map((i) => i.tipo_documento));

      (docs || []).forEach((d) => {
        const item = normalizarItem(Object.assign({}, escopo, d, { id: null }));
        if (!itemValido(item)) { invalidos.push(d); return; }
        if (existentes.has(item.tipo_documento)) { duplicados.push(item.tipo_documento); return; }
        existentes.add(item.tipo_documento);
        adicionados.push(item);
      });

      if (adicionados.length) {
        adicionados.forEach((i) => _cache.push(i));
        await _adapter.gravar(_cache);
        emitir();
      }
      return { adicionados, duplicados, invalidos };
    },

    async atualizar(id, dados) {
      const i = _cache.findIndex((x) => x.id === id);
      if (i < 0) return null;
      const atualizado = normalizarItem(Object.assign({}, _cache[i], dados, {
        id: id,
        criado_em: _cache[i].criado_em,
        atualizado_em: new Date().toISOString()
      }));
      if (!itemValido(atualizado)) {
        throw new Error('Documento inválido: informe ao menos o nome do documento.');
      }
      /* Renomear um documento muda a identidade dele — e portanto a cadeia a
         que ele se liga. Se o novo nome já existe no pacote, seriam dois itens
         apontando para a mesma cadeia, e o total do escopo contaria em dobro. */
      const chave = chaveEscopo(atualizado);
      const colide = _cache.some((x) => x.id !== id &&
        chaveEscopo(x) === chave && x.tipo_documento === atualizado.tipo_documento);
      if (colide) {
        throw new Error('Já existe "' + atualizado.tipo_documento + '" nesta lista.');
      }
      _cache[i] = atualizado;
      await _adapter.gravar(_cache);
      emitir();
      return atualizado;
    },

    async remover(id) {
      const i = _cache.findIndex((x) => x.id === id);
      if (i < 0) return false;
      _cache.splice(i, 1);
      await _adapter.gravar(_cache);
      emitir();
      return true;
    },

    /** Remove a LD inteira de um escopo. Não mexe em nenhum registro. */
    async removerEscopo(chave) {
      const antes = _cache.length;
      _cache = _cache.filter((i) => chaveEscopo(i) !== chave);
      if (_cache.length === antes) return 0;
      await _adapter.gravar(_cache);
      emitir();
      return antes - _cache.length;
    },

    /** Junta itens vindos de uma importação. `atualizados` troca pelo `id`. */
    async mesclar(lote) {
      const porId = new Map(((lote && lote.atualizados) || [])
        .map(normalizarItem).map((i) => [i.id, i]));
      const anterior = _cache;
      _cache = anterior
        .map((i) => porId.get(i.id) || i)
        .concat(((lote && lote.novos) || []).map(normalizarItem).filter(itemValido));
      try {
        await _adapter.gravar(_cache);
      } catch (e) {
        _cache = anterior;
        throw e;
      }
      emitir();
      return _cache;
    },

    async substituirTudo(lista) {
      _cache = (lista || []).map(normalizarItem).filter(itemValido);
      await _adapter.gravar(_cache);
      emitir();
      return _cache;
    },

    async limparTudo() {
      _cache = [];
      await _adapter.gravar(_cache);
      emitir();
    },

    chaveEscopo,
    rotuloEscopo,
    chaveCadeiaDoItem,
    statusDoDocumento,
    provedorDeStatus,
    foraDasRodadas,
    normalizarItem,
    parsear,
    consolidar,
    LocalStorageAdapter
  };

  APP.ListaDocs = ListaDocs;
})(window);
