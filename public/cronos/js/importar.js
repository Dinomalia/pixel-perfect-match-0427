/* =============================================================================
 * importar.js — Importação de cadastros (JSON ou CSV).
 *
 * O CASO DE USO: alguém trabalhou na própria máquina, com a própria base, e
 * quer trazer o que cadastrou para cá. Por isso o padrão é SOMAR — a base
 * daqui também tem trabalho, e substituí-la seria trocar uma perda por outra.
 * "Substituir tudo" continua existindo, para restaurar um backup.
 *
 * Nada é gravado ao escolher o arquivo: primeiro ele é ANALISADO e a tela diz
 * o que vai acontecer com cada registro. Só o botão final grava.
 *
 * Como cada registro do arquivo é classificado (modo somar):
 *   novo        o ID não existe aqui                       -> entra
 *   igual       mesmo ID, mesmo conteúdo                   -> nada a fazer
 *   atualizado  mesmo ID, conteúdo diferente, e a versão
 *               do arquivo é a mais recente                -> troca (opcional)
 *   mantido     mesmo ID, conteúdo diferente, mas a versão
 *               daqui é mais recente (ou não dá para saber) -> fica a daqui
 *   repetido    outro ID, mas é a mesma rodada: mesmo documento,
 *               revisão, datas, responsável e GRD          -> não entra
 *   inválido    não passa na validação do formulário       -> não entra, listado
 *
 * Importar o mesmo arquivo duas vezes, portanto, não duplica nada.
 * =========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});
  const UI = APP.UI;
  const D = APP.DateUtils;
  const { $, esc } = UI;
  const { STATUS_LIST, FASES } = APP.CONFIG;

  const MAX_INVALIDOS_NA_TELA = 8;

  let plano = null;          // resultado de analisar(), à espera do "Importar"
  let aoConcluir = null;

  /* =====================================================================
   * Leitura do arquivo
   * =================================================================== */

  /** O CSV salvo pelo Excel costuma voltar em Windows-1252, não em UTF-8. */
  async function lerTexto(arquivo) {
    const bytes = await arquivo.arrayBuffer();
    let texto;
    try {
      texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (e) {
      texto = new TextDecoder('windows-1252').decode(bytes);
    }
    return texto.charCodeAt(0) === 0xFEFF ? texto.slice(1) : texto;
  }

  /** CSV -> matriz. Respeita aspas, aspas duplicadas e quebras de linha. */
  function lerCSV(texto) {
    const cabecalho = texto.split(/\r?\n/, 1)[0];
    const sep = [';', '\t', ','].sort((a, b) =>
      cabecalho.split(b).length - cabecalho.split(a).length)[0];

    const linhas = [];
    let linha = [];
    let campo = '';
    let aspas = false;
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (aspas) {
        if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
        else if (c === '"') aspas = false;
        else campo += c;
      } else if (c === '"' && campo === '') aspas = true;
      else if (c === sep) { linha.push(campo); campo = ''; }
      else if (c === '\n') { linha.push(campo); linhas.push(linha); linha = []; campo = ''; }
      else if (c !== '\r') campo += c;
    }
    if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
    return linhas.filter((l) => l.some((v) => v.trim() !== ''));
  }

  /** dd/mm/aaaa -> aaaa-mm-dd. O que não for data volta como veio: a
      validação recusa e mostra o motivo, em vez de o valor sumir. */
  function dataDoCSV(v) {
    const s = String(v || '').trim();
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    return m ? m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0') : s;
  }

  /** Desfaz as colunas de pausa montadas em table.js (exportarCSV). */
  function pausasDoCSV(intervalos, justificativas) {
    const trechos = String(intervalos || '').split(' | ').map((s) => s.trim()).filter(Boolean);
    const txt = String(justificativas || '').replace(/\r\n/g, '\n');
    const porNumero = {};
    if (trechos.length > 1) {
      txt.split(/(?:^|\n\n)(?=\[Pausa \d+\] )/).forEach((t) => {
        const m = /^\[Pausa (\d+)\] ([\s\S]*)$/.exec(t);
        if (m) porNumero[m[1]] = m[2];
      });
    } else {
      porNumero[1] = txt;
    }
    return trechos.map((t, i) => {
      const m = /^(.+?) a (.+?)(?: \[(\w+)\])?$/.exec(t);
      if (!m) return { inicio: t, fim: '', justificativa: '' };
      return {
        inicio: m[1] === '?' ? '' : dataDoCSV(m[1]),
        fim: m[2] === 'em aberto' ? '' : dataDoCSV(m[2]),
        tipo: m[3],
        justificativa: porNumero[i + 1] || ''
      };
    });
  }

  function disciplinasDoCSV(v) {
    const mapa = {};
    String(v || '').split(' | ').forEach((t) => {
      const m = /^(.+):\s*([\d.,]+)$/.exec(t.trim());
      if (m) mapa[m[1]] = Number(m[2].replace(',', '.'));
    });
    return mapa;
  }

  function registrosDoCSV(texto) {
    const linhas = lerCSV(texto);
    const cab = (linhas.shift() || []).map((h) => h.trim().toUpperCase());
    const col = (nome) => cab.indexOf(nome);
    if (col('CLIENTE') < 0 || col('EQUIPAMENTO/TAG') < 0 || col('RODADA/REVISAO') < 0) return null;

    return linhas.map((l) => {
      const v = (nome) => (col(nome) >= 0 ? (l[col(nome)] || '').trim() : '');
      return {
        id_unico: v('ID'),
        fase: v('FASE'),
        cliente: v('CLIENTE'),
        projeto: v('PROJETO'),
        equipamento_tag: v('EQUIPAMENTO/TAG'),
        fornecedor: v('FORNECEDOR'),
        grd: v('GRD'),
        tipo_documento: v('TIPO DOCUMENTO'),
        rodada_revisao: v('RODADA/REVISAO'),
        data_recebimento: dataDoCSV(v('INICIO DO PERIODO')),
        data_envio: dataDoCSV(v('FIM DO PERIODO')),
        pausas: pausasDoCSV(v('PAUSAS (INTERVALOS)'), v('JUSTIFICATIVAS DAS PAUSAS')),
        status_atual: v('RESPONSAVEL NO PERIODO'),
        disciplinas: disciplinasDoCSV(v('DISCIPLINAS')),
        remessa_id: v('ID DA REMESSA SEM DATA')
      };
    });
  }

  /**
   * @returns {{formato:string, registros:Array, listaDocs:Array|null, configuracoes:object|null}}
   * @throws {Error} com mensagem pronta para a tela
   */
  async function lerArquivo(arquivo) {
    const texto = await lerTexto(arquivo);
    const naoReconhecido = 'O arquivo não é uma exportação deste sistema. Use o .json de ' +
      '“Exportar JSON” ou o .csv de “Exportar CSV”.';

    if (/^\s*[[{]/.test(texto)) {
      let dados;
      try {
        dados = JSON.parse(texto);
      } catch (e) {
        throw new Error('O JSON está incompleto ou corrompido. Exporte o arquivo de novo.');
      }
      const registros = Array.isArray(dados) ? dados : dados.registros;
      if (!Array.isArray(registros)) throw new Error(naoReconhecido);
      return {
        formato: 'json',
        registros: registros.filter((r) => r && typeof r === 'object'),
        /* null = o arquivo nem conhecia a Lista de Documentos. É diferente de
           uma lista vazia: ausente nunca pode apagar a que existe aqui. */
        listaDocs: Array.isArray(dados.lista_documentos)
          ? dados.lista_documentos.filter((i) => i && typeof i === 'object') : null,
        configuracoes: dados.configuracoes || null
      };
    }

    const registros = registrosDoCSV(texto);
    if (!registros) throw new Error(naoReconhecido);
    return { formato: 'csv', registros: registros, listaDocs: null, configuracoes: null };
  }

  /* =====================================================================
   * Análise
   * =================================================================== */

  /** Ajustes que só fazem sentido para dados vindos de fora. */
  function preparar(bruto) {
    const b = Object.assign({}, bruto);
    const status = String(b.status_atual || '').trim().toUpperCase();
    b.status_atual = STATUS_LIST.find((s) => s.toUpperCase() === status) || b.status_atual;
    /* ADF sem data nenhuma só pode ser uma rodada sem data. */
    if (String(b.fase || '').trim().toUpperCase() === 'ADF' &&
        !b.data_recebimento && !b.data_envio) b.sem_data = true;
    return b;
  }

  function validar(bruto, r) {
    const erros = APP.Store.validar(r);
    /* `normalizar` troca uma fase desconhecida por PATEC. Para o formulário é
       inofensivo; aqui mudaria a fase de um registro sem ninguém saber. */
    if (FASES.indexOf(String(bruto.fase || '').trim().toUpperCase()) < 0) erros.push('Fase inválida.');
    if (STATUS_LIST.indexOf(r.status_atual) < 0) erros.push('Responsável do período inválido.');
    return erros;
  }

  function conteudo(r) {
    const disc = r.disciplinas || {};
    return JSON.stringify([
      r.cliente, r.projeto, r.equipamento_tag, r.fase, r.fornecedor, r.rodada_revisao,
      r.tipo_documento, r.grd || '', r.data_recebimento, r.data_envio, r.status_atual,
      !!r.sem_data,
      Object.keys(disc).sort().map((k) => [k, disc[k]]),
      APP.Engine.lerPausas(r).map((p) => [p.inicio, p.fim, p.tipo, p.justificativa]).sort()
    ]);
  }

  /** A mesma rodada, ainda que cadastrada duas vezes com IDs diferentes. */
  function mesmaRodada(r) {
    return JSON.stringify([APP.Engine.chaveCadeia(r), r.rodada_revisao, r.data_recebimento,
      r.data_envio, r.status_atual, r.grd || '']);
  }

  function maisRecente(doArquivo, daqui) {
    const a = Date.parse(doArquivo.atualizado_em);
    const b = Date.parse(daqui.atualizado_em);
    return !isNaN(a) && !isNaN(b) && a > b;
  }

  function rotulo(r) {
    return [r.equipamento_tag, r.fornecedor, r.tipo_documento, r.rodada_revisao]
      .filter(Boolean).join(' · ') || '(sem identificação)';
  }

  function analisar(pacote) {
    const base = APP.Store.cache();
    const porId = new Map(base.map((r) => [r.id_unico, r]));
    /* Normaliza antes de comparar: registros antigos daqui não têm os campos
       mais novos, e a diferença de formato não é diferença de conteúdo. */
    const rodadas = new Set(base.map((r) => mesmaRodada(APP.Store.normalizar(r))));
    const idsDoArquivo = new Map();

    const saida = {
      pacote: pacote, novos: [], atualizados: [], iguais: 0, mantidos: 0, repetidos: 0,
      invalidos: [], ld: { novos: [], atualizados: [], iguais: 0, mantidos: 0 }
    };

    pacote.registros.forEach((original) => {
      const bruto = preparar(original);
      const r = APP.Store.normalizar(bruto);
      if (bruto.atualizado_em) r.atualizado_em = bruto.atualizado_em;

      const erros = validar(bruto, r);
      if (erros.length) {
        saida.invalidos.push({ rotulo: rotulo(r), erros: erros });
        return;
      }

      /* Linha copiada no Excel: mesmo ID duas vezes no arquivo. Se for a mesma
         coisa, ignora; se não, é outro registro e precisa de ID próprio. */
      if (idsDoArquivo.has(r.id_unico)) {
        if (idsDoArquivo.get(r.id_unico) === conteudo(r)) { saida.repetidos++; return; }
        r.id_unico = APP.Store.uuid();
      }
      idsDoArquivo.set(r.id_unico, conteudo(r));

      const daqui = porId.get(r.id_unico);
      if (daqui) {
        if (conteudo(APP.Store.normalizar(daqui)) === conteudo(r)) saida.iguais++;
        else if (maisRecente(r, daqui)) saida.atualizados.push(r);
        else saida.mantidos++;
      } else if (rodadas.has(mesmaRodada(r))) {
        saida.repetidos++;
      } else {
        saida.novos.push(r);
      }
    });

    /* Lista de Documentos: a identidade é o documento dentro do pacote, não o
       ID — é a mesma regra que o cadastro dela usa para recusar repetidos. */
    const LD = APP.ListaDocs;
    const chaveLD = (i) => LD.chaveEscopo(i) + '|' + i.tipo_documento;
    const conteudoLD = (i) => JSON.stringify([i.numeracao, i.revisao_prevista, i.status, i.observacao]);
    const listaDaqui = new Map(LD.cache().map((i) => [chaveLD(i), i]));
    (pacote.listaDocs || []).forEach((bruto) => {
      const i = LD.normalizarItem(bruto);
      if (!i.cliente || !i.projeto || !i.equipamento_tag || !i.fornecedor || !i.tipo_documento) return;
      const daqui = listaDaqui.get(chaveLD(i));
      if (!daqui) {
        saida.ld.novos.push(i);
        listaDaqui.set(chaveLD(i), i);
      } else if (conteudoLD(daqui) === conteudoLD(i)) saida.ld.iguais++;
      else if (maisRecente(bruto, daqui)) saida.ld.atualizados.push(Object.assign(i, { id: daqui.id }));
      else saida.ld.mantidos++;
    });

    return saida;
  }

  /* =====================================================================
   * Tela
   * =================================================================== */

  const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);

  function modoEscolhido() {
    const marcado = document.querySelector('#modal-importar input[name="imp-modo"]:checked');
    return marcado ? marcado.value : 'somar';
  }

  function reiniciar() {
    plano = null;
    $('#imp-arquivo').value = '';
    $('#imp-nome').textContent = 'Nenhum arquivo escolhido.';
    $('#imp-erro').classList.add('is-hidden');
    $('#imp-analise').classList.add('is-hidden');
    $('#imp-confirmar').disabled = true;
    $('#imp-confirmar').textContent = 'Importar';
  }

  function abrir() {
    reiniciar();
    UI.abrirModal('modal-importar');
  }

  async function escolher(arquivo) {
    reiniciar();
    $('#imp-nome').textContent = arquivo.name;
    try {
      plano = analisar(await lerArquivo(arquivo));
    } catch (e) {
      $('#imp-erro').textContent = e.message;
      $('#imp-erro').classList.remove('is-hidden');
      return;
    }
    document.querySelector('#modal-importar input[value="somar"]').checked = true;
    $('#imp-atualizar').checked = true;
    /* O CSV só leva o que estava filtrado na grade, e não leva a Lista de
       Documentos: trocar a base inteira por ele perderia dados sempre. */
    $('#wrap-imp-substituir').classList.toggle('is-hidden', plano.pacote.formato !== 'json');
    $('#imp-analise').classList.remove('is-hidden');
    renderResumo();
  }

  function renderResumo() {
    const p = plano;
    const substituir = modoEscolhido() === 'substituir';
    const atualizar = $('#imp-atualizar').checked;
    const nLD = p.pacote.listaDocs ? p.pacote.listaDocs.length : 0;
    const nAtualizar = p.atualizados.length + p.ld.atualizados.length;
    const itens = [];

    $('#wrap-imp-atualizar').classList.toggle('is-hidden', substituir || !nAtualizar);

    if (substituir) {
      itens.push('<strong>' + plural(p.pacote.registros.length, 'registro', 'registros') +
        '</strong> do arquivo no lugar dos ' + APP.Store.cache().length + ' atuais');
      itens.push(p.pacote.listaDocs
        ? '<strong>' + plural(nLD, 'documento', 'documentos') + '</strong> na Lista de Documentos, ' +
          'no lugar dos ' + APP.ListaDocs.cache().length + ' atuais'
        : 'A Lista de Documentos atual será mantida (o arquivo não traz uma)');
    } else {
      itens.push('<strong>' + plural(p.novos.length, 'registro novo', 'registros novos') +
        '</strong> para acrescentar');
      if (p.atualizados.length) {
        itens.push('<strong>' + plural(p.atualizados.length, 'registro', 'registros') + '</strong> ' +
          (atualizar ? 'para atualizar: a versão do arquivo é mais recente'
            : 'com versão mais recente no arquivo, sem alterar aqui'));
      }
      if (p.iguais) itens.push(plural(p.iguais, 'registro já está aqui', 'registros já estão aqui') + ', sem diferença');
      if (p.mantidos) {
        itens.push(plural(p.mantidos, 'registro diferente', 'registros diferentes') +
          ': fica a versão daqui' + (p.pacote.formato === 'csv'
            ? ' (o CSV não informa qual é a mais recente)' : ', que é a mais recente'));
      }
      if (p.repetidos) {
        itens.push(plural(p.repetidos, 'rodada repetida', 'rodadas repetidas') +
          (p.repetidos === 1 ? ', que não entra de novo' : ', que não entram de novo'));
      }
      if (p.pacote.listaDocs) {
        itens.push('Lista de Documentos: ' + plural(p.ld.novos.length, 'novo', 'novos') +
          (p.ld.atualizados.length && atualizar ? ', ' + plural(p.ld.atualizados.length, 'atualizado', 'atualizados') : '') +
          (p.ld.iguais ? ', ' + plural(p.ld.iguais, 'sem diferença', 'sem diferença') : '') +
          (p.ld.mantidos ? ', ' + plural(p.ld.mantidos, 'mantido como está aqui', 'mantidos como estão aqui') : ''));
      }
    }
    $('#imp-resumo').innerHTML = itens.map((t) => '<li>' + t + '</li>').join('');

    const inv = $('#imp-invalidos');
    inv.classList.toggle('is-hidden', substituir || !p.invalidos.length);
    inv.innerHTML = '<strong>' + plural(p.invalidos.length, 'registro não será importado',
      'registros não serão importados') + ':</strong><ul>' +
      p.invalidos.slice(0, MAX_INVALIDOS_NA_TELA).map((i) =>
        '<li>' + esc(i.rotulo) + ': ' + esc(i.erros.join(' ')) + '</li>').join('') +
      (p.invalidos.length > MAX_INVALIDOS_NA_TELA
        ? '<li>e mais ' + (p.invalidos.length - MAX_INVALIDOS_NA_TELA) + '</li>' : '') + '</ul>';

    $('#imp-nota-csv').classList.toggle('is-hidden', p.pacote.formato !== 'csv');

    const nGravar = p.novos.length + p.ld.novos.length + (atualizar ? nAtualizar : 0);
    const btn = $('#imp-confirmar');
    btn.disabled = substituir ? !p.pacote.registros.length : !nGravar;
    btn.textContent = substituir ? 'Substituir tudo' : (nGravar ? 'Importar' : 'Nada a importar');
  }

  /* =====================================================================
   * Gravação
   * =================================================================== */

  async function confirmar() {
    if (!plano) return;
    const p = plano;
    const substituir = modoEscolhido() === 'substituir';

    if (substituir) {
      const ok = await UI.confirmar(
        'Apagar os ' + APP.Store.cache().length + ' registros atuais' +
        (p.pacote.listaDocs
          ? ' e os ' + APP.ListaDocs.cache().length + ' documentos da Lista de Documentos' : '') +
        ' e colocar os do arquivo no lugar? Esta ação não pode ser desfeita. ' +
        'Exporte um backup antes se precisar.',
        'Substituir tudo'
      );
      if (!ok) return;
    }

    const btn = $('#imp-confirmar');
    btn.disabled = true;
    try {
      let resumo;
      if (substituir) {
        await APP.Store.substituirTudo(p.pacote.registros);
        if (p.pacote.listaDocs) await APP.ListaDocs.substituirTudo(p.pacote.listaDocs);
        if (p.pacote.configuracoes) APP.Settings.salvar(p.pacote.configuracoes);
        resumo = 'A base agora tem ' + plural(p.pacote.registros.length, 'registro', 'registros') + '.';
      } else {
        const atualizar = $('#imp-atualizar').checked;
        const reg = { novos: p.novos, atualizados: atualizar ? p.atualizados : [] };
        const ld = { novos: p.ld.novos, atualizados: atualizar ? p.ld.atualizados : [] };
        if (reg.novos.length || reg.atualizados.length) await APP.Store.mesclar(reg);
        if (ld.novos.length || ld.atualizados.length) await APP.ListaDocs.mesclar(ld);
        resumo = plural(reg.novos.length, 'registro acrescentado', 'registros acrescentados') +
          (reg.atualizados.length ? ', ' + plural(reg.atualizados.length, 'atualizado', 'atualizados') : '') +
          (ld.novos.length + ld.atualizados.length
            ? ' e ' + plural(ld.novos.length + ld.atualizados.length, 'documento', 'documentos') +
              ' na Lista de Documentos' : '') + '.';
      }
      UI.fecharModal('modal-importar');
      UI.fecharModal('modal-config');
      UI.toast('Importação concluída', resumo, 'ok', 6000);
      reiniciar();
      if (aoConcluir) aoConcluir();
    } catch (e) {
      /* Se parte já entrou, refazer a análise mostra exatamente o que falta. */
      console.error(e);
      plano = analisar(p.pacote);
      renderResumo();
      $('#imp-erro').textContent = e.message || 'Falha inesperada ao importar.';
      $('#imp-erro').classList.remove('is-hidden');
    }
  }

  function init(opcoes) {
    aoConcluir = opcoes && opcoes.aoConcluir;
    $('#btn-importar').addEventListener('click', abrir);
    $('#btn-importar-json').addEventListener('click', abrir);
    $('#imp-escolher').addEventListener('click', () => $('#imp-arquivo').click());
    $('#imp-arquivo').addEventListener('change', function () {
      if (this.files && this.files[0]) escolher(this.files[0]);
    });
    $('#modal-importar').addEventListener('change', (ev) => {
      if (plano && (ev.target.name === 'imp-modo' || ev.target.id === 'imp-atualizar')) renderResumo();
    });
    $('#imp-confirmar').addEventListener('click', confirmar);
  }

  APP.Importar = { init, abrir, lerArquivo, analisar };
})(window);
