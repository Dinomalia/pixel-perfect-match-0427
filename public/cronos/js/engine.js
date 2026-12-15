/* =============================================================================
 * engine.js — Motor de cálculo de SLA.
 *
 * MODELO: cada registro é um PERÍODO — um intervalo de tempo com um dono.
 * O `status_atual` não descreve "onde o documento está agora": ele descreve
 * QUEM esteve com o documento durante aquele intervalo. Um documento que ficou
 * de 05/10 a 10/10 com o fornecedor vira um registro 05/10→10/10 com status
 * "Com Fornecedor", e esses 5 dias são creditados ao fornecedor.
 *
 * Nada é contado até a data de hoje. Um período sem data final não entra no
 * SLA — o indicador reflete apenas intervalos efetivamente registrados.
 *
 * Conceitos:
 *   PERÍODO : um registro do banco (um intervalo com um responsável).
 *   CADEIA  : sequência cronológica de rodadas do MESMO documento/proposta.
 *             É a chave usada para achar "a rodada anterior".
 *               PATEC -> CLIENTE | PROJETO | EQUIPAMENTO | PATEC | FORNECEDOR
 *               ADF   -> CLIENTE | PROJETO | EQUIPAMENTO | ADF | FORNECEDOR | TIPO_DOC
 *             Em PATEC vários fornecedores concorrem pelo mesmo equipamento, e
 *             cada um tem sua própria linha do tempo — por isso o fornecedor
 *             entra na chave. Em ADF, cada tipo de documento tramita em
 *             paralelo, então o tipo também entra.
 *   CICLO   : escopo do prazo de 60 dias corridos.
 *               CLIENTE | PROJETO | EQUIPAMENTO | FASE
 *             O relógio começa no PRIMEIRO recebimento do equipamento naquela
 *             fase, independentemente de fornecedor ou tipo de documento.
 *
 * Fórmulas:
 *   Duração do período = dias(data_recebimento -> data_envio)
 *                        na unidade configurada (dias corridos por padrão).
 *                        Sem data final -> 0, e o período fica marcado como
 *                        "em aberto" na interface.
 *   Pausa              = dias(data_inicio_pausa -> data_fim_pausa), opcional,
 *                        descontada do responsável e creditada ao Cliente.
 *   Líquido            = Duração - Pausa (nunca negativo)
 *
 *   status "Com Engenharia"     -> Engenharia += Líquido ; Cliente += Pausa
 *   status "Com Fornecedor"     -> Fornecedor += Líquido ; Cliente += Pausa
 *   status "Aguardando Cliente" -> Cliente += Duração inteira
 *   status "Aprovado"           -> Engenharia += Líquido ; Cliente += Pausa
 *
 *   Engenharia + Fornecedor + Cliente == Duração, sempre.
 *
 *   Previsão de término = primeiro início do CICLO + 60 dias corridos
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const D = APP.DateUtils;
  const { STATUS, TIPO_PAUSA } = APP.CONFIG;

  /** Tipo de pausa valido; qualquer coisa fora do enum vira CLIENTE. */
  function tipoPausaValido(t) {
    const v = (t == null ? '' : String(t)).trim().toUpperCase();
    return TIPO_PAUSA[v] ? v : TIPO_PAUSA.CLIENTE;
  }

  /** Pausas destes tipos vao para o balde 'Bloqueado', nao para o Cliente. */
  function pausaEhBloqueio(tipo) {
    return tipoPausaValido(tipo) !== TIPO_PAUSA.CLIENTE;
  }

  const SEP = '§'; // separador improvável de aparecer no conteúdo

  function up(v) {
    return (v === null || v === undefined ? '' : String(v)).trim().toUpperCase();
  }

  /**
   * Rodada de ADF cadastrada SEM DATA, por escolha do usuário.
   *
   * Em ADF o histórico do documento (que revisões existiram, em que guia
   * vieram) vale mais que o SLA. Uma rodada antiga, cuja data ninguém sabe
   * mais, entra no histórico e na sequência de revisões — e em mais nada: não
   * gera tempo, prazo de rodada, gargalo nem início de ciclo.
   */
  function semData(r) {
    return !!(r && r.sem_data && up(r.fase) === 'ADF' && !r.data_recebimento);
  }

  /* =====================================================================
   * Chaves de agrupamento
   * =================================================================== */

  function chaveCadeia(r) {
    const partes = [up(r.cliente), up(r.projeto), up(r.equipamento_tag), up(r.fase), up(r.fornecedor)];
    if (up(r.fase) === 'ADF') partes.push(up(r.tipo_documento));
    return partes.join(SEP);
  }

  function chaveCiclo(r) {
    return [up(r.cliente), up(r.projeto), up(r.equipamento_tag), up(r.fase)].join(SEP);
  }

  /* =====================================================================
   * REMESSA — a unidade de TEMPO da ADF
   *
   * Em ADF o fornecedor entrega um PACOTE: vários documentos no mesmo
   * envelope, na mesma data. Cada documento vira um registro (cada um tem
   * cadeia e revisão próprias), mas o período é UM SÓ. Se a Engenharia ficou
   * de 01/06 a 16/07 com um pacote de 2 documentos, foram 45 dias — não 90.
   *
   * Isso é diferente do caso do PATEC descrito em §6 do CONTEXTO, onde dois
   * fornecedores concorrem em paralelo: lá a Engenharia realmente analisou
   * duas propostas, dois objetos distintos, e a soma 5+5=10 mede carga real.
   * Aqui é um envelope só — somar seria contar o mesmo intervalo duas vezes.
   *
   * A regra: cada remessa elege UM registro "portador do tempo". Ele entra nas
   * somas (dashboard, ciclo de 60 dias, médias, disciplinas); os irmãos
   * mantêm seus próprios números para a linha do tempo do DOCUMENTO, mas não
   * são somados de novo.
   *
   * Em PATEC não existe pacote — cada período já é um documento — então cada
   * registro é sua própria remessa e nenhum número muda.
   * =================================================================== */
  function chaveRemessa(r) {
    if (up(r.fase) !== 'ADF') return 'ID' + SEP + (r.id_unico || '');
    /* Rodada SEM DATA: não há data de onde derivar a entrega. Pela chave
       comum, todas as rodadas sem data de um pacote (REV 0, REV A, REV B...)
       cairiam na MESMA remessa — editar ou excluir uma atingiria todas. Por
       isso ela carrega um identificador próprio, gravado ao salvar. */
    if (semData(r)) {
      return [
        up(r.cliente), up(r.projeto), up(r.equipamento_tag), up(r.fornecedor), 'ADF',
        'SEM-DATA', r.remessa_id || r.id_unico || '', statusParaRemessa(r), up(r.grd)
      ].join(SEP);
    }
    return [
      up(r.cliente), up(r.projeto), up(r.equipamento_tag), up(r.fornecedor), 'ADF',
      r.data_recebimento || '', r.data_envio || '', statusParaRemessa(r),
      /* A GRD é o número da guia de remessa — é ela que IDENTIFICA a entrega.
         Duas guias emitidas no mesmo dia para o mesmo equipamento são duas
         remessas distintas, e sem isto elas se fundiriam numa só. Entregas
         antigas têm GRD vazia e continuam agrupando exatamente como antes. */
      up(r.grd)
    ].join(SEP);
  }

  /**
   * Responsável do período, normalizado para agrupar a remessa.
   *
   * Em ADF houve uma fase em que "Aprovado (Fim do Ciclo)" era usado como
   * responsável do período para marcar a aprovação de um documento. Isso
   * soltava o documento do envelope, porque a chave da remessa inclui o
   * responsável. Como esse status credita o tempo à Engenharia exatamente
   * como "Com Engenharia", para efeito de AGRUPAMENTO os dois são o mesmo
   * estado — e o pacote volta a ficar inteiro, sem precisar reescrever nada.
   *
   * A aprovação, hoje, vive no ciclo de vida do documento (ver lista-docs.js).
   */
  function statusParaRemessa(r) {
    if (up(r.fase) === 'ADF' && r.status_atual === STATUS.APROVADO) return STATUS.ENGENHARIA;
    return r.status_atual || '';
  }

  /* ---------------------------------------------------------------------
   * Ciclo de vida do documento (ADF) — injetado de fora.
   *
   * O motor não conhece a Lista de Documentos: ela é PLANO, ele é MEDIÇÃO.
   * Mas "este documento já foi certificado" muda o que ele deve concluir e o
   * que deve cobrar, então a informação entra por uma porta explícita em vez
   * de o motor ir buscá-la. Sem provedor, tudo funciona como antes.
   * ------------------------------------------------------------------- */
  let _provedorStatus = null;

  /**
   * @param {object|function} provedor
   *   { status(r), emCertificacao(r), encerrado(r), cancelado(r) }
   *
   * O motor pergunta a CLASSIFICAÇÃO, nunca o nome do status. Antes ele
   * comparava com 'APROVADO' / 'CERTIFICADO' na unha, e bastou nascer um
   * "APROVADO COM COMENTARIOS" para o documento voltar a ser cobrado como se
   * estivesse em rodada. Quem conhece os status é a Lista de Documentos; o
   * motor só precisa saber se ainda há ida-e-volta para medir.
   *
   * Uma função simples continua aceita (compatibilidade): nesse caso ela
   * devolve o status e o motor não classifica nada.
   */
  function usarStatusDocumentos(provedor) {
    if (typeof provedor === 'function') {
      _provedorStatus = { status: provedor };
    } else {
      _provedorStatus = provedor && typeof provedor.status === 'function' ? provedor : null;
    }
  }

  function chamar(nome, r, padrao) {
    if (!_provedorStatus || typeof _provedorStatus[nome] !== 'function') return padrao;
    try { return _provedorStatus[nome](r); } catch (e) { return padrao; }
  }

  function statusDocumento(r) {
    return chamar('status', r, null) || null;
  }

  /** O documento está com o fornecedor certificando (sem rodada a cobrar). */
  function docEmCertificacao(r) {
    return !!chamar('emCertificacao', r, false);
  }

  /** Processo do documento terminou (certificado). */
  function docEncerrado(r) {
    return !!chamar('encerrado', r, false);
  }

  /** Documento retirado do escopo. */
  function docCancelado(r) {
    return !!chamar('cancelado', r, false);
  }

  /**
   * Subconjunto que carrega o tempo — use SEMPRE que for somar entre
   * documentos diferentes. Somar `registros` direto conta a remessa N vezes.
   */
  /**
   * TEMPO DE PROCESSO — união dos intervalos, não soma das durações.
   *
   * Em PATEC vários fornecedores concorrem pelo MESMO equipamento, em
   * PARALELO. Somar as durações dos períodos infla o tempo: dois fornecedores
   * de 190 dias cada, rodando ao mesmo tempo, dariam 380 — mas o processo
   * durou 190. Dias não são aditivos no calendário.
   *
   * A união funde os intervalos sobrepostos e devolve quanto tempo de fato
   * houve documento em trâmite. Para uma cadeia única e contígua o resultado
   * é idêntico ao span (primeira data → última), então o número bate com o
   * cartão de prazo.
   *
   * IMPORTANTE: só entram períodos FECHADOS. Período em aberto não tem fim
   * registrado, e olhar para hoje aqui quebraria a regra de que SLA nunca
   * conta contra o relógio (ver §5 do CONTEXTO-DO-PROJETO.md).
   */
  function uniaoDeIntervalos(registros) {
    const janelas = (registros || [])
      .filter((r) => r.data_recebimento && r.data_envio && r.data_envio >= r.data_recebimento)
      .map((r) => ({ i: r.data_recebimento, f: r.data_envio }))
      .sort((a, b) => a.i.localeCompare(b.i));

    if (!janelas.length) return 0;

    const fundidas = [janelas[0]];
    for (let k = 1; k < janelas.length; k++) {
      const ultima = fundidas[fundidas.length - 1];
      if (janelas[k].i <= ultima.f) {
        /* Sobrepõe ou encosta: estende a janela corrente. */
        if (janelas[k].f > ultima.f) ultima.f = janelas[k].f;
      } else {
        fundidas.push(janelas[k]);
      }
    }
    return fundidas.reduce((s, j) => s + (D.dias(j.i, j.f) || 0), 0);
  }

  function registrosParaSoma(registros) {
    return (registros || []).filter((r) => r._portadorDaRemessa !== false);
  }

  /**
   * União das pausas de todos os documentos de uma remessa, sem repetir a
   * mesma. Duas pausas idênticas em documentos diferentes são a MESMA parada
   * do envelope; contá-las duas vezes inventaria dias.
   */
  function unirPausas(registros) {
    const vistas = new Set();
    const uniao = [];
    (registros || []).forEach((r) => {
      lerPausas(r).forEach((p) => {
        const k = [p.inicio, p.fim, tipoPausaValido(p.tipo)].join(SEP);
        if (vistas.has(k)) return;
        vistas.add(k);
        uniao.push(p);
      });
    });
    return uniao.sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
  }

  function rotuloCadeia(r) {
    const base = r.equipamento_tag + ' · ' + r.fornecedor;
    return up(r.fase) === 'ADF' && r.tipo_documento ? base + ' · ' + r.tipo_documento : base;
  }

  /** Compara revisões em ordem natural: REV 2 < REV 10, REV 0 < REV A < REV B. */
  function compararRevisao(a, b) {
    const limpa = (r) => up(r.rodada_revisao).replace(/^REV(ISAO|ISÃO)?[\s.:-]*/, '');
    return limpa(a).localeCompare(limpa(b), 'pt-BR', { numeric: true });
  }

  /** Ordenação cronológica das rodadas.
   *
   * Rodada sem data vem ANTES das datadas: ela é cadastro retroativo. Se fosse
   * para o fim viraria "a mais recente" e mudaria a situação atual do
   * documento. Dentro de uma cadeia use `ordenarCadeia`, que ainda a encaixa
   * pela revisão. */
  function ordenarRodadas(a, b) {
    const da = D.parse(a.data_recebimento);
    const db = D.parse(b.data_recebimento);
    if (da && db && +da !== +db) return da - db;
    if (da && !db) return 1;
    if (!da && db) return -1;
    if (!da && !db) {
      const rev = compararRevisao(a, b);
      if (rev) return rev;
    }
    /* Mesmo inicio: quem termina antes vem antes. Periodo em aberto (sem fim)
       e o mais recente daquele dia, entao vai por ultimo. */
    const fa = a.data_envio || '9999-12-31';
    const fb = b.data_envio || '9999-12-31';
    if (fa !== fb) return fa.localeCompare(fb);
    // Empate total: a data de criação garante uma ordem estável.
    return String(a.criado_em || '').localeCompare(String(b.criado_em || ''));
  }

  /**
   * Ordena as rodadas de UMA cadeia (um documento). Muda o array recebido.
   *
   * As datadas seguem o calendário, como sempre. As sem data se encaixam pela
   * REVISÃO: entram antes da primeira datada de revisão igual ou maior. Assim
   * a REV A retroativa fica antes da REV B datada, e uma REV C sem data,
   * lançada depois da REV B, é de fato a última rodada do documento.
   *
   * Não dá para fazer isso num comparador par a par: misturar "por data" com
   * "por revisão" não é transitivo e o resultado dependeria da ordem inicial.
   */
  function ordenarCadeia(lista) {
    const datadas = lista.filter((r) => D.parse(r.data_recebimento)).sort(ordenarRodadas);
    const soltas = lista.filter((r) => !D.parse(r.data_recebimento)).sort(ordenarRodadas);
    if (soltas.length) {
      const saida = [];
      let k = 0;
      datadas.forEach((d) => {
        while (k < soltas.length && compararRevisao(soltas[k], d) <= 0) saida.push(soltas[k++]);
        saida.push(d);
      });
      while (k < soltas.length) saida.push(soltas[k++]);
      saida.forEach((r, i) => { lista[i] = r; });
    } else {
      datadas.forEach((r, i) => { lista[i] = r; });
    }
    return lista;
  }

  /* =====================================================================
   * Cálculo por rodada
   * =================================================================== */

  /**
   * Calcula o SLA de UM PERÍODO.
   *
   * Modelo: cada registro é um intervalo [data_recebimento, data_envio] e o
   * `status_atual` diz QUEM esteve com o documento nesse intervalo. A duração
   * inteira é atribuída a esse responsável — não há dedução por encadeamento
   * com outras rodadas.
   *
   * Nada é contado até a data de hoje: um período sem data final simplesmente
   * NÃO é contabilizado. O SLA reflete apenas intervalos efetivamente
   * registrados.
   */
  function tempos(r) {
    const ini = D.parse(r.data_recebimento);   // início do período
    const fim = D.parse(r.data_envio);         // fim do período
    const alertas = [];

    /* ---- 1. Duração do período de referência --------------------------- */
    let duracao = 0;
    let periodoAberto = false;
    if (semData(r)) {
      /* Escolha do usuário, não inconsistência: sem alerta e sem tempo. */
    } else if (!ini) {
      alertas.push('Período sem data de início.');
    } else if (!fim) {
      periodoAberto = true;
      alertas.push('Período em aberto — informe a data final para que ele entre no SLA.');
    } else if (fim < ini) {
      alertas.push('Data final anterior à inicial — período zerado.');
    } else {
      duracao = D.dias(ini, fim) || 0;
    }

    /* ---- 2. Pausa opcional dentro do período ---------------------------
     * Tempo devolvido ao cliente sem que o período mude de dono. É sempre
     * descontado do responsável e creditado ao Cliente. A forma mais limpa
     * de registrar espera de cliente é um período próprio com status
     * "Aguardando Cliente"; estes campos existem para o caso em que a espera
     * acontece no meio de um período que já tem outro dono.
     */
    const listaPausas = lerPausas(r);
    let pausaCliente = 0;   // dias que vao para o Cliente
    let bloqueio = 0;       // dias sem dono (outro fornecedor / outro motivo)
    let pausaAberta = false;
    const fechadas = [];

    listaPausas.forEach((p, idx) => {
      const n = listaPausas.length > 1 ? ' (pausa ' + (idx + 1) + ')' : '';
      const a = D.parse(p.inicio);
      const b = D.parse(p.fim);
      if (a && b) {
        if (b < a) {
          alertas.push('Fim da pausa anterior ao início' + n + ' — pausa zerada.');
        } else {
          const d = D.dias(a, b) || 0;
          if (pausaEhBloqueio(p.tipo)) bloqueio += d;
          else pausaCliente += d;
          fechadas.push({ i: p.inicio, f: p.fim });
        }
      } else if (a && !b) {
        pausaAberta = true;
        alertas.push('Pausa em aberto' + n + ' — informe a data final para que ela entre no SLA.');
      } else if (b && !a) {
        alertas.push('Fim de pausa informado sem data de início' + n + '.');
      }
    });

    /* Pausas sobrepostas contariam o mesmo dia mais de uma vez. */
    fechadas.sort((x, y) => x.i.localeCompare(y.i));
    for (let k = 1; k < fechadas.length; k++) {
      if (fechadas[k].i < fechadas[k - 1].f) {
        alertas.push('Há pausas sobrepostas no período — os dias em comum estão contados em duplicidade.');
        break;
      }
    }
    /* Guarda os dias bloqueados ANTES de qualquer limitacao pela duracao.
     * O SLA usa o valor limitado (nada pode exceder o periodo), mas o prazo
     * da rodada precisa do bruto: num periodo EM ABERTO a duracao e 0, e
     * mesmo assim os dias bloqueados registrados devem empurrar a data
     * limite para frente. */
    const bloqueioBruto = bloqueio;

    let pausa = pausaCliente + bloqueio;
    if (pausa > duracao) {
      alertas.push('Pausas somam mais que o período — limitadas à duração do período.');
      /* Corta proporcionalmente para a identidade continuar fechando. */
      const fator = duracao / pausa;
      pausaCliente = Math.round(pausaCliente * fator * 100) / 100;
      bloqueio = Math.round((duracao - pausaCliente) * 100) / 100;
      pausa = duracao;
    }

    /* ---- 3. Atribuição ao responsável do período -----------------------
     * O status do registro diz QUEM esteve com o documento no intervalo, e é
     * ele quem recebe a duração líquida. A soma das três colunas fecha
     * exatamente com a duração do período — nada se perde, nada duplica.
     */
    const liquido = Math.max(0, duracao - pausa);
    let eng = 0;
    let forn = 0;
    let cli = pausaCliente;

    switch (r.status_atual) {
      case STATUS.FORNECEDOR:
        forn = liquido;
        break;
      case STATUS.CLIENTE:
        /* Periodo inteiro e espera do cliente, MENOS o que estiver bloqueado
           por terceiro (esse tempo nao e do cliente tambem). */
        cli = Math.max(0, duracao - bloqueio);
        break;
      case STATUS.APROVADO:
      case STATUS.ENGENHARIA:
      default:
        eng = liquido;
        break;
    }

    return {
      duracao: duracao,
      periodoAberto: periodoAberto,
      pausa: pausa,
      pausaCliente: pausaCliente,
      bloqueio: bloqueio,
      bloqueioBruto: bloqueioBruto,
      pausaAberta: pausaAberta,
      pausas: listaPausas,
      liquido: liquido,
      eng: eng,
      forn: forn,
      cli: cli,
      alertas: alertas
    };
  }

  /** Aplica os tempos calculados ao registro enriquecido. */
  function calcularRodada(r) {
    const t = tempos(r);
    const alertas = t.alertas;

    r._duracaoPeriodo = t.duracao;
    r._periodoAberto = t.periodoAberto;
    r._semData = semData(r);
    r._tempoPausa = t.cli;
    r._bloqueio = t.bloqueio;
    r._bloqueioBruto = t.bloqueioBruto;
    r._pausaAberta = t.pausaAberta;
    r._pausas = t.pausas;
    r._slaEngenharia = t.eng;
    r._slaFornecedor = t.forn;
    r._responsavel = r.status_atual;
    /* Identidade auditavel: Eng + Forn + Cliente + Bloqueado == Duracao. */
    r._slaTotal = r._slaEngenharia + r._slaFornecedor + r._tempoPausa + r._bloqueio;

    /* ---- Disciplinas internas da Engenharia ---------------------------
     * Só fazem sentido em períodos que creditam tempo à Engenharia. O saldo
     * não distribuído fica explícito para que a diferença nunca suma. */
    const alocado = somarDisciplinas(r.disciplinas);
    r._disciplinasAlocado = alocado;
    r._disciplinasNaoAlocado = Math.max(0, r._slaEngenharia - alocado);
    r._aceitaDisciplinas = creditaEngenharia(r.status_atual);
    r._disciplinasCompleto = r._slaEngenharia > 0 && r._disciplinasNaoAlocado === 0;

    if (alocado > 0 && !r._aceitaDisciplinas) {
      alertas.push('Este período não credita tempo à Engenharia — as disciplinas informadas serão ignoradas.');
    } else if (alocado > r._slaEngenharia) {
      alertas.push('Disciplinas somam mais que os dias de Engenharia do período.');
    } else if (r._aceitaDisciplinas && r._slaEngenharia > 0 && alocado === 0) {
      alertas.push('Dias de Engenharia ainda não distribuídos entre as disciplinas.');
    } else if (r._disciplinasNaoAlocado > 0 && alocado > 0) {
      alertas.push('Faltam ' + r._disciplinasNaoAlocado + ' dia(s) para fechar a distribuição por disciplina.');
    }

    r._alertas = alertas;
    r._aprovado = r.status_atual === STATUS.APROVADO;
    return r;
  }

  /**
   * Lista canonica de pausas de um periodo.
   *
   * Aceita os DOIS formatos e nao reescreve nada no banco:
   *   novo    -> r.pausas = [{ inicio, fim, justificativa }, ...]
   *   antigo  -> r.data_inicio_pausa / r.data_fim_pausa / r.justificativa_pausa
   *
   * A adaptacao acontece na LEITURA, entao registros gravados antes do suporte
   * a multiplas pausas continuam calculando igual, sem migracao destrutiva.
   */
  function lerPausas(r) {
    if (r && Array.isArray(r.pausas)) {
      return r.pausas
        .map((p) => ({
          inicio: (p && p.inicio) || '',
          fim: (p && p.fim) || '',
          tipo: tipoPausaValido(p && p.tipo),
          justificativa: p && p.justificativa != null ? String(p.justificativa) : ''
        }))
        .filter((p) => p.inicio || p.fim);
    }
    if (r && (r.data_inicio_pausa || r.data_fim_pausa)) {
      /* Formato antigo nao tinha tipo: era sempre espera de Cliente. Manter
         esse padrao garante que nenhum numero historico mude. */
      return [{
        inicio: r.data_inicio_pausa || '',
        fim: r.data_fim_pausa || '',
        tipo: TIPO_PAUSA.CLIENTE,
        justificativa: r.justificativa_pausa || ''
      }];
    }
    return [];
  }

  /** Status que creditam tempo à Engenharia (e portanto aceitam disciplinas). */
  function creditaEngenharia(status) {
    return status === STATUS.ENGENHARIA || status === STATUS.APROVADO;
  }

  /**
   * Para quem o documento PASSA quando um período se encerra.
   *
   * Este é o ponto que separa "de quem foi o tempo" de "com quem está agora".
   * Um período "Com Fornecedor" que termina em 19/03 significa que o
   * fornecedor devolveu naquele dia — a partir de 19/03 a responsabilidade é
   * da Engenharia, e o relógio de 7 dias corre contra nós.
   */
  function proximoResponsavel(statusDoPeriodo) {
    switch (statusDoPeriodo) {
      case STATUS.ENGENHARIA: return STATUS.FORNECEDOR;   // devolvemos comentado
      case STATUS.FORNECEDOR: return STATUS.ENGENHARIA;   // fornecedor reenviou
      case STATUS.CLIENTE:    return STATUS.ENGENHARIA;   // cliente respondeu
      default:                return null;                // Aprovado: fim do ciclo
    }
  }

  /**
   * Próxima revisão de uma sequência: "REV 0" -> "REV 1", "REV A" -> "REV B".
   * Devolve '' quando o padrão não é reconhecido — melhor deixar o campo vazio
   * do que sugerir uma revisão inventada.
   *
   * Vive no motor porque a numeração de revisão é regra do domínio e é usada em
   * dois lugares: ao registrar a próxima rodada de um documento (formulário) e
   * ao trazer documentos da Lista de Documentos para uma nova remessa de ADF.
   */
  function proximaRevisao(rev) {
    if (!rev) return '';
    const m = /^(.*?)(\d+)\s*$/.exec(rev);
    if (m) return m[1] + (parseInt(m[2], 10) + 1);
    const l = /^(.*?)([A-Z])\s*$/.exec(up(rev));
    if (l && l[2] < 'Z') return l[1] + String.fromCharCode(l[2].charCodeAt(0) + 1);
    return '';
  }

  /** Soma os dias de um mapa de disciplinas, ignorando lixo. */
  function somarDisciplinas(mapa) {
    if (!mapa || typeof mapa !== 'object') return 0;
    return Object.keys(mapa).reduce((s, k) => {
      const v = Number(mapa[k]);
      return s + (isFinite(v) && v > 0 ? v : 0);
    }, 0);
  }

  /* =====================================================================
   * Cálculo por ciclo (prazo de 60 dias corridos)
   * =================================================================== */

  function calcularCiclos(registros, hoje, prazoDias, limiarAtencao) {
    const mapa = new Map();

    registros.forEach((r) => {
      let c = mapa.get(r._chaveCiclo);
      if (!c) {
        c = {
          chave: r._chaveCiclo,
          cliente: r.cliente,
          projeto: r.projeto,
          equipamento_tag: r.equipamento_tag,
          fase: r.fase,
          registros: [],
          cadeias: new Map()
        };
        mapa.set(r._chaveCiclo, c);
      }
      c.registros.push(r);
      /* `_ultimaDaCadeia` já foi resolvida em processar(), com a regra de
         encaixe das rodadas sem data. */
      if (r._ultimaDaCadeia) c.cadeias.set(r._chaveCadeia, r);
    });

    const ciclos = [];
    mapa.forEach((c) => {
      /* Início: primeiro recebimento registrado para o equipamento na fase. */
      const recebimentos = c.registros
        .map((r) => D.parse(r.data_recebimento))
        .filter(Boolean)
        .sort((a, b) => a - b);
      c.dataInicio = recebimentos[0] || null;
      c.dataPrevisao = c.dataInicio ? D.addDiasCorridos(c.dataInicio, prazoDias) : null;

      /* Conclusão:
       *   PATEC -> basta uma proposta ser aprovada (o concorrente vencedor).
       *   ADF   -> todos os documentos precisam estar CERTIFICADOS. Um
       *            documento só aprovado ainda está com o fornecedor tirando
       *            o certificado: o ciclo não acabou. */
      const ultimasDeCadeia = Array.from(c.cadeias.values());
      const encerrada = (r) => {
        if (docEncerrado(r) || docCancelado(r)) return true;
        if (docEmCertificacao(r)) return false;   // o fornecedor ainda certifica
        /* Sem Lista de Documentos, vale o comportamento histórico: o
           responsável "Aprovado (Fim do Ciclo)" encerrava a cadeia. */
        return r.status_atual === STATUS.APROVADO;
      };
      const encerradas = c.registros.filter(encerrada);
      let concluido = false;
      if (encerradas.length) {
        concluido = c.fase === 'PATEC'
          ? true
          : ultimasDeCadeia.every(encerrada);
      }
      c.concluido = concluido;
      c.dataConclusao = null;
      if (concluido) {
        const ultimaData = (lista) => lista
          .map((r) => D.parse(r.data_envio) || D.parse(r.data_recebimento))
          .filter(Boolean)
          .sort((a, b) => b - a)[0] || null;
        /* Se quem encerrou foi uma rodada sem data, vale a última data
           conhecida — sem ela o ciclo concluído seguiria contando até hoje. */
        c.dataConclusao = ultimaData(encerradas) || ultimaData(c.registros);
      }

      /* Situação do prazo. Ciclo concluído congela na data de conclusão. */
      const referencia = concluido && c.dataConclusao ? c.dataConclusao : hoje;
      c.diasRestantes = c.dataPrevisao ? D.diasCorridos(referencia, c.dataPrevisao) : null;
      c.diasAtraso = c.diasRestantes !== null && c.diasRestantes < 0 ? -c.diasRestantes : 0;
      c.emAtraso = c.diasAtraso > 0;
      c.diasDecorridos = c.dataInicio ? D.diasCorridos(c.dataInicio, referencia) : null;
      c.percentualPrazo = c.diasDecorridos !== null && prazoDias > 0
        ? Math.min(999, Math.round((c.diasDecorridos / prazoDias) * 100))
        : null;

      if (!c.dataPrevisao) {
        c.situacao = concluido ? 'concluido' : 'indefinido';
        c.situacaoTexto = concluido ? 'Concluído' : 'Sem data de início';
      } else if (concluido) {
        c.situacao = c.emAtraso ? 'concluido-atraso' : 'concluido';
        c.situacaoTexto = c.emAtraso
          ? 'Concluído com ' + D.fmtDias(c.diasAtraso) + ' de atraso'
          : 'Concluído no prazo';
      } else if (c.emAtraso) {
        c.situacao = 'atrasado';
        c.situacaoTexto = 'Atrasado há ' + D.fmtDias(c.diasAtraso);
      } else if (c.diasRestantes <= limiarAtencao) {
        c.situacao = 'atencao';
        c.situacaoTexto = 'Atenção — faltam ' + D.fmtDias(c.diasRestantes);
      } else {
        c.situacao = 'no-prazo';
        c.situacaoTexto = 'No prazo — faltam ' + D.fmtDias(c.diasRestantes);
      }

      /* Status corrente do ciclo = status da rodada mais recente. */
      const maisRecente = c.registros.slice().sort(ordenarRodadas).pop();
      c.statusAtual = maisRecente ? maisRecente.status_atual : null;

      /* SLA acumulado do ciclo — por REMESSA.
       * Somar registro a registro contaria o mesmo envelope de ADF uma vez
       * por documento dentro dele. */
      const soma = registrosParaSoma(c.registros);
      c.slaEngenharia = soma.reduce((s, r) => s + r._slaEngenharia, 0);
      c.slaFornecedor = soma.reduce((s, r) => s + r._slaFornecedor, 0);
      c.slaCliente = soma.reduce((s, r) => s + r._tempoPausa, 0);
      c.slaBloqueio = soma.reduce((s, r) => s + (r._bloqueio || 0), 0);
      c.slaTotal = c.slaEngenharia + c.slaFornecedor + c.slaCliente + c.slaBloqueio;
      /* Duração real do processo: união dos períodos, sem inflar por frentes
         paralelas. Difere de slaTotal sempre que há mais de um fornecedor. */
      c.tempoProcesso = uniaoDeIntervalos(c.registros);
      c.qtdRodadas = c.registros.length;
      c.qtdRemessas = soma.length;
      c.qtdCadeias = c.cadeias.size;

      delete c.cadeias; // não é necessário fora daqui e atrapalha o JSON.stringify
      ciclos.push(c);
    });

    ciclos.sort((a, b) => {
      if (a.emAtraso !== b.emAtraso) return a.emAtraso ? -1 : 1;
      return (b.diasAtraso || 0) - (a.diasAtraso || 0);
    });
    return ciclos;
  }

  /* =====================================================================
   * Cadeias (processos)
   * =================================================================== */

  function montarCadeias(registros) {
    const mapa = new Map();
    registros.forEach((r) => {
      let c = mapa.get(r._chaveCadeia);
      if (!c) {
        c = {
          chave: r._chaveCadeia,
          rotulo: rotuloCadeia(r),
          cliente: r.cliente,
          projeto: r.projeto,
          equipamento_tag: r.equipamento_tag,
          fase: r.fase,
          fornecedor: r.fornecedor,
          tipo_documento: r.tipo_documento,
          rodadas: []
        };
        mapa.set(r._chaveCadeia, c);
      }
      c.rodadas.push(r);
    });

    const lista = [];
    mapa.forEach((c) => {
      ordenarCadeia(c.rodadas);
      const ultima = c.rodadas[c.rodadas.length - 1];
      c.ultima = ultima;
      c.statusAtual = ultima.status_atual;

      /* Ciclo de vida do DOCUMENTO (ADF) × responsável do PERÍODO.
       *
       * `aprovada` era só "o último período tem status Aprovado". Em ADF a
       * aprovação saiu do responsável e virou o ciclo de vida do documento,
       * então quem encerra a cadeia é o CERTIFICADO. O critério antigo
       * continua valendo para PATEC e para registros de ADF gravados antes
       * desta mudança — daí o "ou". */
      c.statusDocumento = statusDocumento(ultima);
      c.aprovada = ultima.status_atual === STATUS.APROVADO;
      c.certificado = docEncerrado(ultima);
      c.emCertificacao = docEmCertificacao(ultima);
      c.cancelado = docCancelado(ultima);
      /* Concluída = não há mais nada a fazer com este documento. */
      c.concluida = c.certificado || c.cancelado ||
        (c.aprovada && !c.emCertificacao);
      c.qtdRodadas = c.rodadas.length;
      c.slaEngenharia = c.rodadas.reduce((s, r) => s + r._slaEngenharia, 0);
      c.slaFornecedor = c.rodadas.reduce((s, r) => s + r._slaFornecedor, 0);
      c.slaCliente = c.rodadas.reduce((s, r) => s + r._tempoPausa, 0);
      c.slaBloqueio = c.rodadas.reduce((s, r) => s + (r._bloqueio || 0), 0);
      c.slaTotal = c.slaEngenharia + c.slaFornecedor + c.slaCliente + c.slaBloqueio;
      /* Situação corrente: duração do último período, se ele é da Engenharia. */
      c.diasNaEngenharia = ultima.status_atual === STATUS.ENGENHARIA ? ultima._slaEngenharia : 0;
      c.periodoAbertoNoFim = !!ultima._periodoAberto;
      lista.push(c);
    });
    return lista;
  }

  /* =====================================================================
   * API pública
   * =================================================================== */

  /**
   * Processa a base inteira e devolve a visão enriquecida.
   * @param {Array} registrosBrutos
   * @returns {{registros:Array, cadeias:Array, ciclos:Array, hoje:Date}}
   */
  function processar(registrosBrutos) {
    const cfg = APP.Settings.get();
    const hoje = D.hoje();

    /* Cópia rasa: nunca mutamos o objeto persistido. */
    const registros = (registrosBrutos || []).map((r) => Object.assign({}, r));

    /* 1. Indexa por cadeia e resolve a rodada anterior de cada registro. */
    const porCadeia = new Map();
    registros.forEach((r) => {
      r._chaveCadeia = chaveCadeia(r);
      r._chaveCiclo = chaveCiclo(r);
      if (!porCadeia.has(r._chaveCadeia)) porCadeia.set(r._chaveCadeia, []);
      porCadeia.get(r._chaveCadeia).push(r);
    });
    porCadeia.forEach((arr) => {
      ordenarCadeia(arr);
      arr.forEach((r, i) => {
        r._ordem = i + 1;
        r._anterior = i > 0 ? arr[i - 1] : null;
        r._proxima = i < arr.length - 1 ? arr[i + 1] : null;
        r._primeiraDaCadeia = i === 0;
        r._ultimaDaCadeia = i === arr.length - 1;
      });
    });

    /* 2. SLA de cada período. */
    registros.forEach((r) => calcularRodada(r));

    /* 2b. Remessas: elege o portador do tempo de cada pacote.
     *
     * O critério é o tipo do documento em ordem alfabética — determinístico e
     * previsível (é a mesma ordem em que a grade lista os documentos do
     * grupo). Qual deles carrega o tempo é indiferente para o total: todos
     * compartilham as mesmas datas. */
    const porRemessa = new Map();
    registros.forEach((r) => {
      r._chaveRemessa = chaveRemessa(r);
      if (!porRemessa.has(r._chaveRemessa)) porRemessa.set(r._chaveRemessa, []);
      porRemessa.get(r._chaveRemessa).push(r);
    });
    porRemessa.forEach((arr) => {
      arr.sort((a, b) => {
        const t = (a.tipo_documento || '').localeCompare(b.tipo_documento || '', 'pt-BR');
        if (t) return t;
        const c = String(a.criado_em || '').localeCompare(String(b.criado_em || ''));
        return c || String(a.id_unico || '').localeCompare(String(b.id_unico || ''));
      });

      /* A PAUSA É DO ENVELOPE, não de um documento dele.
       *
       * Se o cliente parou o processo de 12/08 a 24/08, ele parou o pacote
       * inteiro — não só o desenho em que a pausa foi digitada. Sem isto, um
       * documento aparecia com 30 dias de Engenharia e 12 de Cliente enquanto
       * os irmãos mostravam 42 e 0, e a pausa sumia do dashboard sempre que
       * quem a carregava não era o portador do tempo.
       *
       * A união é feita na LEITURA: nada é reescrito no banco, e uma pausa
       * lançada em qualquer documento passa a valer para todos. Ao salvar pelo
       * formulário ela é materializada em todos, e as duas vias convergem. */
      if (arr.length > 1) {
        const uniao = unirPausas(arr);
        if (uniao.length) {
          arr.forEach((r) => {
            const proprias = lerPausas(r);
            if (proprias.length !== uniao.length) r._pausasHerdadas = true;
            r.pausas = uniao;
            calcularRodada(r);
          });
        }
      }

      arr.forEach((r, i) => {
        r._portadorDaRemessa = i === 0;
        r._qtdNaRemessa = arr.length;
        r._documentosDaRemessa = arr.map((x) => x.tipo_documento).filter(Boolean);
      });
    });

    /* 3. Cadeias e ciclos. */
    const cadeias = montarCadeias(registros);
    const ciclos = calcularCiclos(
      registros,
      hoje,
      cfg.prazoCicloDiasCorridos,
      cfg.limiarAtencaoDias
    );

    /* 4. Anexa o ciclo a cada rodada (para exibir prazo na grade). */
    const ciclosPorChave = new Map(ciclos.map((c) => [c.chave, c]));
    registros.forEach((r) => {
      r._ciclo = ciclosPorChave.get(r._chaveCiclo) || null;
      r._rotuloCadeia = rotuloCadeia(r);
    });

    return { registros, cadeias, ciclos, hoje };
  }

  /**
   * Agrega uma coleção já processada para alimentar KPIs e gráficos.
   * @param {Array} registros  rodadas já filtradas
   * @param {Array} cadeias    cadeias já filtradas
   * @param {Array} ciclos     ciclos já filtrados
   */
  function agregar(registros, cadeias, ciclos) {
    /* TUDO o que soma entre documentos usa esta lista: uma remessa de ADF
       entra uma vez, não uma vez por documento dentro dela. */
    const somaveis = registrosParaSoma(registros);

    const total = {
      engenharia: 0,
      fornecedor: 0,
      cliente: 0,
      bloqueio: 0
    };
    somaveis.forEach((r) => {
      total.engenharia += r._slaEngenharia;
      total.fornecedor += r._slaFornecedor;
      total.cliente += r._tempoPausa;
      total.bloqueio += r._bloqueio || 0;
    });
    total.geral = total.engenharia + total.fornecedor + total.cliente + total.bloqueio;

    /* Tempo de PROCESSO: soma das durações reais de cada ciclo.
     * É aditivo entre processos diferentes (dois equipamentos distintos de
     * 190 e 100 dias somam 290) mas NÃO infla dentro de um mesmo processo
     * quando há fornecedores em paralelo. É este o número que responde
     * "quanto tempo levou", e por isso ele encabeça o cartão. */
    total.processo = (ciclos || []).reduce((sm, c) => sm + (c.tempoProcesso || 0), 0);

    /* Tempo médio por equipamento.
     *
     * Cada parte tem seu PROPRIO denominador: a media da Engenharia divide
     * pelos periodos em que a Engenharia efetivamente consumiu tempo, nao
     * pelo total de periodos do equipamento. Dividir tudo pelo total diluia
     * a media de cada parte na proporcao das rodadas que nao eram dela --
     * de 8 periodos com a Engenharia entre 17, a media saia quase pela
     * metade do valor real.
     *
     * O criterio e "contribuiu com dias > 0", e nao "o responsavel era X",
     * porque so ele funciona igual para os quatro baldes: o tempo de Cliente
     * e de Bloqueio nasce de PAUSAS dentro de periodos de outro dono, entao
     * nao existe "periodo cujo responsavel e o Cliente" para todos os casos.
     */
    const porEquip = new Map();
    somaveis.forEach((r) => {
      const k = r.equipamento_tag || '(SEM TAG)';
      if (!porEquip.has(k)) {
        porEquip.set(k, {
          equipamento: k, n: 0,
          eng: 0, forn: 0, cli: 0, bloq: 0,
          nEng: 0, nForn: 0, nCli: 0, nBloq: 0
        });
      }
      const e = porEquip.get(k);
      e.n++;
      if (r._slaEngenharia > 0) { e.eng += r._slaEngenharia; e.nEng++; }
      if (r._slaFornecedor > 0) { e.forn += r._slaFornecedor; e.nForn++; }
      if (r._tempoPausa > 0) { e.cli += r._tempoPausa; e.nCli++; }
      if ((r._bloqueio || 0) > 0) { e.bloq += r._bloqueio; e.nBloq++; }
    });

    const medir = (soma, qtd) => (qtd ? soma / qtd : 0);
    const mediaPorEquipamento = Array.from(porEquip.values())
      .map((e) => {
        const mEng = medir(e.eng, e.nEng);
        const mForn = medir(e.forn, e.nForn);
        const mCli = medir(e.cli, e.nCli);
        const mBloq = medir(e.bloq, e.nBloq);
        return {
          equipamento: e.equipamento,
          rodadas: e.n,
          mediaEng: mEng,
          mediaForn: mForn,
          mediaCli: mCli,
          mediaBloq: mBloq,
          /* Quantos periodos entraram em cada media -- o denominador fica
             visivel no tooltip para o numero nunca ser uma caixa-preta. */
          periodosEng: e.nEng,
          periodosForn: e.nForn,
          periodosCli: e.nCli,
          periodosBloq: e.nBloq,
          /* Com denominadores diferentes, o total NAO e "media por periodo":
             e a SOMA das medias, ou seja, quanto dura uma ida-e-volta tipica
             completa. E o numero mais util, mas precisa ser rotulado assim. */
          mediaTotal: mEng + mForn + mCli + mBloq
        };
      })
      .sort((a, b) => b.mediaTotal - a.mediaTotal);

    const hojeGargalo = D.hoje();

    /* Comparativo PATEC x ADF. */
    const porFase = {
      PATEC: { eng: 0, forn: 0, cli: 0, bloq: 0, rodadas: 0 },
      ADF: { eng: 0, forn: 0, cli: 0, bloq: 0, rodadas: 0 }
    };
    somaveis.forEach((r) => {
      const f = porFase[r.fase];
      if (!f) return;
      f.eng += r._slaEngenharia;
      f.forn += r._slaFornecedor;
      f.cli += r._tempoPausa;
      f.bloq += r._bloqueio || 0;
      f.rodadas++;
    });

    /* Disciplinas internas: rateio do tempo de Engenharia. O saldo não
     * distribuído entra como uma barra própria, para que o gráfico continue
     * fechando com o total de Engenharia e a lacuna fique visível. */
    const porDisciplina = new Map();
    let naoAlocado = 0;
    const periodosEngenharia = [];

    somaveis.forEach((r) => {
      if (!r._aceitaDisciplinas || r._slaEngenharia <= 0) return;
      periodosEngenharia.push(r);
      naoAlocado += r._disciplinasNaoAlocado;
      const mapa = r.disciplinas || {};
      Object.keys(mapa).forEach((k) => {
        const v = Number(mapa[k]);
        if (!isFinite(v) || v <= 0) return;
        porDisciplina.set(k, (porDisciplina.get(k) || 0) + v);
      });
    });

    const disciplinas = {
      itens: Array.from(porDisciplina.entries())
        .map(([nome, dias]) => ({ nome: nome, dias: dias }))
        .sort((a, b) => b.dias - a.dias),
      naoAlocado: naoAlocado,
      totalEngenharia: total.engenharia,
      periodos: periodosEngenharia.sort((a, b) => b._slaEngenharia - a._slaEngenharia),
      pendentes: periodosEngenharia.filter((r) => r._disciplinasNaoAlocado > 0).length
    };

    /* =====================================================================
     * Rodada corrente: com quem o documento está AGORA e qual o prazo.
     *
     * Duas situações, e a segunda é a mais comum na prática:
     *
     *   1. Último período EM ABERTO  -> o documento está com o dono declarado,
     *      desde o INÍCIO daquele período.
     *
     *   2. Último período FECHADO    -> o documento foi DEVOLVIDO na data de
     *      fim e passou para o outro lado. Um período "Com Fornecedor" que
     *      termina em 19/03 quer dizer que o fornecedor entregou em 19/03 —
     *      a partir dali a responsabilidade é da ENGENHARIA.
     *
     * Nos dois casos o prazo é `desde + N dias corridos`.
     * =================================================================== */
    const cfgPrazo = APP.Settings.get('prazoRodadaDias') || {};
    const limiarRodada = APP.Settings.get('limiarAtencaoRodada');
    const hojeRef = hojeGargalo;

    const acoesRodada = cadeias
      .filter((c) => !c.concluida)
      .map((c) => {
        const u = c.ultima;
        const prazoDias = cfgPrazo[c.fase] === undefined ? 7 : cfgPrazo[c.fase];

        /* Quem está com o documento agora, e desde quando. */
        let responsavel, desdeISO, origem;
        if (u._periodoAberto) {
          responsavel = u.status_atual;
          desdeISO = u.data_recebimento;
          origem = 'periodo-aberto';
        } else {
          responsavel = proximoResponsavel(u.status_atual);
          desdeISO = u.data_envio;
          origem = 'apos-devolucao';
        }

        /* Documento APROVADO saiu das rodadas: a Engenharia já disse sim e ele
         * voltou ao FORNECEDOR para ser certificado. Quem está com ele é o
         * fornecedor, e o tempo corre para ele — mas não sob o relógio de 7
         * dias, que mede ida-e-volta de comentários, e não a emissão de um
         * certificado. */
        if (c.emCertificacao) {
          responsavel = STATUS.FORNECEDOR;
          if (!u._periodoAberto) origem = 'apos-aprovacao';
        }

        /* Rodada sem data é rodada já ocorrida: a bola passou para o outro
           lado, só não se sabe quando. Sem "quando" não há prazo a cobrar. */
        if (u._semData) origem = 'sem-data';

        const desde = D.parse(desdeISO);
        const diasNoPeriodo = desde ? D.diasCorridos(desde, hojeRef) : null;

        /* O prazo de N dias vale para a ida-e-volta Engenharia <-> Fornecedor.
         * Espera de cliente é acompanhada, mas não tem esse relógio — e
         * documento em certificação também não. */
        const temPrazo = !c.emCertificacao && !u._semData &&
          (responsavel === STATUS.ENGENHARIA || responsavel === STATUS.FORNECEDOR);

        /* O prazo da rodada CONGELA enquanto o processo esta bloqueado por
         * terceiro: nao faz sentido cobrar resposta de quem nao pode
         * responder. Os dias bloqueados do periodo em aberto empurram a data
         * limite para frente. (O prazo de 60 dias do ciclo NAO congela -- o
         * cliente continua esperando na data combinada.) */
        const diasBloqueados = u._periodoAberto ? (u._bloqueioBruto || 0) : 0;
        const dataLimite = (temPrazo && desde)
          ? D.addDiasCorridos(desde, prazoDias + diasBloqueados)
          : null;
        const diasRestantes = dataLimite ? D.diasCorridos(hojeRef, dataLimite) : null;

        let situacao;
        if (!temPrazo) situacao = 'sem-prazo';
        else if (diasRestantes === null) situacao = 'indefinido';
        else if (diasRestantes < 0) situacao = 'atrasado';
        else if (diasRestantes <= limiarRodada) situacao = 'atencao';
        else situacao = 'no-prazo';

        let tipo, acao;
        if (c.emCertificacao) { tipo = 'certificar'; acao = 'Aguardando certificação'; }
        else if (responsavel === STATUS.ENGENHARIA) { tipo = 'responder'; acao = 'Responder'; }
        else if (responsavel === STATUS.FORNECEDOR) { tipo = 'cobrar'; acao = 'Cobrar fornecedor'; }
        else { tipo = 'cliente'; acao = 'Aguardando cliente'; }

        return {
          id: u.id_unico,
          chave: c.chave,
          fase: c.fase,
          statusDocumento: c.statusDocumento,
          emCertificacao: !!c.emCertificacao,
          cliente: c.cliente,
          projeto: c.projeto,
          equipamento_tag: c.equipamento_tag,
          fornecedor: c.fornecedor,
          tipo_documento: c.tipo_documento,
          rodada_revisao: u.rodada_revisao,
          /* Em ADF o equipamento é o mesmo para dezenas de documentos — o que
             distingue uma barra da outra é o DOCUMENTO. Em PATEC quem compete
             pelo mesmo equipamento é o fornecedor, e ele já vem no detalhe. */
          rotulo: (c.fase === 'ADF' && c.tipo_documento ? c.tipo_documento : c.equipamento_tag) +
            ' (' + u.rodada_revisao + ')',
          detalhe: c.rotulo,
          responsavel: responsavel,
          statusPeriodoAnterior: u.status_atual,
          origem: origem,
          prazoDias: prazoDias,
          diasBloqueados: diasBloqueados,
          desde: desdeISO,
          dataLimite: dataLimite,
          diasRestantes: diasRestantes,
          diasAtraso: diasRestantes !== null && diasRestantes < 0 ? -diasRestantes : 0,
          diasNoPeriodo: diasNoPeriodo,
          situacao: situacao,
          tipo: tipo,
          acao: acao,
          /* Urgência: atrasado primeiro, depois atenção, depois o resto. */
          ordem: situacao === 'atrasado' ? 0 : (situacao === 'atencao' ? 1 : (temPrazo ? 2 : 3))
        };
      })
      .sort((a, b) => {
        if (a.ordem !== b.ordem) return a.ordem - b.ordem;
        const da = a.diasRestantes === null ? 9999 : a.diasRestantes;
        const db = b.diasRestantes === null ? 9999 : b.diasRestantes;
        if (da !== db) return da - db;
        return (b.diasNoPeriodo || 0) - (a.diasNoPeriodo || 0);
      });

    /* Contagem de PROCESSOS (cadeias) por quem está com o documento AGORA.
     *
     * Este cartão dizia "Com Engenharia" para uma cadeia cujo último período
     * era da Engenharia — ou seja, para um documento que a Engenharia JÁ
     * DEVOLVEU e que está com o fornecedor. Ele contradizia o painel de
     * gargalos, que sempre usou `proximoResponsavel`.
     *
     * É a mesma distinção de §5: de quem foi o tempo ≠ com quem está agora.
     * Um KPI de situação corrente tem de responder a segunda pergunta, e a
     * resposta já está calculada em `acoesRodada` — reusá-la garante que as
     * duas telas nunca mais divirjam. */
    const porStatus = {};
    APP.CONFIG.STATUS_LIST.forEach((s) => { porStatus[s] = 0; });
    cadeias.forEach((c) => { if (c.concluida) porStatus[STATUS.APROVADO]++; });
    acoesRodada.forEach((a) => {
      if (porStatus[a.responsavel] === undefined) porStatus[a.responsavel] = 0;
      porStatus[a.responsavel]++;
    });

    const resumoRodada = {
      responder: acoesRodada.filter((a) => a.tipo === 'responder').length,
      cobrar: acoesRodada.filter((a) => a.tipo === 'cobrar').length,
      cliente: acoesRodada.filter((a) => a.tipo === 'cliente').length,
      certificando: acoesRodada.filter((a) => a.tipo === 'certificar').length,
      atrasados: acoesRodada.filter((a) => a.situacao === 'atrasado').length,
      atencao: acoesRodada.filter((a) => a.situacao === 'atencao').length
    };

    /* Gargalos = a MESMA lista, ordenada por tempo parado em vez de urgência.
     * Cobre Engenharia e Fornecedor: o gargalo pode estar dos dois lados.
     * Este número é situação corrente (olha para hoje), não SLA.
     *
     * Documento em certificação fica FORA: ele já foi aprovado, não há rodada
     * para destravar, e como a espera pelo certificado costuma ser longa ele
     * dominava o ranking e escondia os gargalos de verdade. */
    const gargalos = acoesRodada
      .filter((a) => !a.emCertificacao)
      /* `>= 0`, não `> 0`.
       *
       * Com `> 0` um documento devolvido HOJE (0 dias parado) sumia do
       * gráfico — e quando era o único processo em andamento, o painel
       * anunciava "nenhum processo" logo acima da tabela que o listava. Zero
       * dia parado não é ausência de processo, é um processo que acabou de
       * chegar: ele tem prazo correndo e precisa aparecer.
       *
       * Negativo continua fora: só acontece com data de devolução no futuro,
       * que é erro de digitação, e desenharia uma barra para trás. */
      .filter((a) => a.diasNoPeriodo !== null && a.diasNoPeriodo >= 0)
      .slice()
      .sort((a, b) => b.diasNoPeriodo - a.diasNoPeriodo);

    /* Se todos os itens compartilham o mesmo prazo, o gráfico pode desenhar a
     * linha de referência. Com PATEC e ADF em prazos diferentes na mesma tela,
     * uma linha só seria ambígua — então ela é omitida. */
    const prazosDistintos = Array.from(new Set(
      gargalos.filter((g) => g.situacao !== 'sem-prazo').map((g) => g.prazoDias)
    ));
    const prazoReferencia = prazosDistintos.length === 1 ? prazosDistintos[0] : null;

    /* =====================================================================
     * FRENTES — o tempo de cada cadeia, lado a lado.
     *
     * A rosca agregada responde "onde o tempo foi consumido" no processo
     * inteiro, mas esconde a estrutura PARALELA: em PATEC dois fornecedores
     * correm ao mesmo tempo, e a soma das frentes é maior que a duração do
     * processo. Este recorte torna isso visível em vez de escondido — e
     * responde a pergunta que a rosca não responde: QUEM demorou mais, e onde.
     *
     * Aqui NÃO se aplica a deduplicação de remessa. Ela existe para não somar
     * o mesmo envelope N vezes no TOTAL; aqui cada frente mostra o tempo dos
     * próprios documentos, que é o número certo para comparar frentes entre si.
     * Por isso a soma das barras pode passar do tempo de processo — é o
     * paralelismo aparecendo, e o rótulo do gráfico diz isso.
     * =================================================================== */
    const porFrente = cadeias
      .map((c) => {
        const eng = c.rodadas.reduce((sm, r) => sm + r._slaEngenharia, 0);
        const forn = c.rodadas.reduce((sm, r) => sm + r._slaFornecedor, 0);
        const cli = c.rodadas.reduce((sm, r) => sm + r._tempoPausa, 0);
        const bloq = c.rodadas.reduce((sm, r) => sm + (r._bloqueio || 0), 0);
        /* Uma cadeia é sequencial por definição (rodadas do mesmo documento),
           então aqui a união e a soma coincidem — não há o que inflar. */
        return {
          chave: c.chave,
          /* O equipamento já está no filtro/título quando este gráfico
             aparece, então o rótulo carrega só o que distingue as frentes. */
          rotulo: c.fase === 'ADF' && c.tipo_documento
            ? c.fornecedor + ' · ' + c.tipo_documento
            : c.fornecedor,
          equipamento_tag: c.equipamento_tag,
          fase: c.fase,
          fornecedor: c.fornecedor,
          tipo_documento: c.tipo_documento,
          statusAtual: c.statusAtual,
          qtdRodadas: c.qtdRodadas,
          eng: eng, forn: forn, cli: cli, bloq: bloq,
          total: eng + forn + cli + bloq
        };
      })
      .filter((f) => f.total > 0)
      .sort((a, b) => b.total - a.total);

    /* Quantos equipamentos distintos estão no escopo. O gráfico por frente só
       faz sentido dentro de UM processo: comparar frentes de equipamentos
       diferentes seria comparar coisas que nunca correram juntas. */
    const equipamentosNoEscopo = Array.from(
      new Set(registros.map((r) => r.equipamento_tag).filter(Boolean))
    );

    /* Prazos. */

    const ciclosAbertos = ciclos.filter((c) => !c.concluido);
    const resumoPrazo = {
      total: ciclos.length,
      concluidos: ciclos.filter((c) => c.concluido).length,
      atrasados: ciclos.filter((c) => c.emAtraso && !c.concluido).length,
      atencao: ciclos.filter((c) => c.situacao === 'atencao').length,
      /* Mais crítico = menos dias restantes. Ordenar por dias de ATRASO
         deixava a ordem arbitrária entre os que não estão atrasados (todos
         com atraso 0); dias restantes trata atrasado (negativo) e no prazo
         (positivo) na mesma escala. */
      critico: ciclosAbertos.slice().sort((a, b) => {
        const da = a.diasRestantes === null ? 99999 : a.diasRestantes;
        const db = b.diasRestantes === null ? 99999 : b.diasRestantes;
        return da - db;
      })[0] || null,
      maisAntigo: ciclos
        .filter((c) => c.dataInicio)
        .sort((a, b) => a.dataInicio - b.dataInicio)[0] || null
    };

    return {
      total,
      porFrente,
      equipamentosNoEscopo,
      porStatus,
      mediaPorEquipamento,
      gargalos,
      porFase,
      disciplinas,
      acoesRodada,
      resumoRodada,
      prazoReferencia,
      resumoPrazo,
      qtdRodadas: registros.length,
      qtdProcessos: cadeias.length,
      qtdCiclos: ciclos.length
    };
  }

  APP.Engine = {
    processar,
    agregar,
    tempos,
    lerPausas,
    tipoPausaValido,
    pausaEhBloqueio,
    creditaEngenharia,
    somarDisciplinas,
    proximoResponsavel,
    proximaRevisao,
    usarStatusDocumentos,
    chaveCadeia,
    chaveCiclo,
    chaveRemessa,
    semData,
    registrosParaSoma,
    uniaoDeIntervalos,
    rotuloCadeia,
    compararRevisao,
    ordenarCadeia,
    ordenarRodadas
  };
})(window);
