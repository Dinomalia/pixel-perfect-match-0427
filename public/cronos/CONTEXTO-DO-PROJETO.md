# Cronos — Contexto do Projeto

> **Para que serve este arquivo:** dar a qualquer pessoa (ou a uma nova sessão
> de IA) todo o contexto necessário para continuar o projeto sem precisar
> reler o histórico da conversa. Ele guarda **o que foi decidido e por quê** —
> a parte que não está óbvia lendo o código.
>
> O `README.md` explica **como o sistema funciona**. Este arquivo explica
> **como chegamos aqui** e **o que não pode ser quebrado**.
>
> Última atualização: dezembro/2026 · Fase **PATEC concluída** ·
> Frente **ADF em andamento** (remessa multi-documento, Lista de Documentos e
> ciclo de vida do documento entregues — ver §15)

---

## 1. Leia isto primeiro (regras inegociáveis)

Estas cinco regras foram construídas ao longo do projeto e várias delas
custaram uma correção. Quebrar qualquer uma é regressão grave.

| # | Regra | Por quê |
|---|---|---|
| 1 | **Nunca apagar ou migrar o banco do usuário.** A chave é `sla_eng_registros_v1` e **não pode mudar** de nome. A Lista de Documentos vive em chave separada (`sla_eng_lista_docs_v1`) e **nunca escreve** na primeira. | Há centenas de registros reais em `localStorage`. Renomear a chave faz o sistema abrir vazio, como se os dados tivessem sumido. |
| 2 | **Compatibilidade é feita na LEITURA, nunca reescrevendo registros.** | Formatos antigos (pausa única, pausa sem tipo) são adaptados por `APP.Engine.lerPausas()`. Nenhum registro precisa ser migrado. |
| 3 | **`Engenharia + Fornecedor + Cliente + Bloqueado === Duração do Período`**, sempre — **por registro**. Ao SOMAR entre documentos, use `Engine.registrosParaSoma()`: em ADF a remessa é um envelope só e seria contada N vezes. | É a identidade que torna a apuração auditável. Todo teste verifica isso em todos os registros. Ver §15, decisão 1b. |
| 4 | **SLA nunca olha para "hoje". Prazos sempre olham.** | Ver §5. Misturar os dois foi o erro conceitual mais caro do projeto. |
| 4b | **Duração de processo é UNIÃO de intervalos, nunca soma.** Use `Engine.uniaoDeIntervalos()` / `total.processo`. | Em PATEC as frentes correm em paralelo: somar dois fornecedores de 190 dias daria 380, mas o processo durou 190. Dias não são aditivos no calendário. |
| 5 | **A paleta dos gráficos é validada, não escolhida no olho.** | Ver §8. Trocar um matiz exige revalidar contraste e daltonismo. |

**Protocolo antes de qualquer alteração:** exportar o JSON
(Configurações → Dados → Exportar JSON). Depois da alteração, conferir por
hash quais arquivos realmente mudaram.

---

## 2. O que é o produto

**Cronos** — plataforma de suprimentos da SANDECH Engenharia. Hoje ela
mede o tempo gasto por **Engenharia**, **Fornecedor** e **Cliente** na
elaboração e análise de documentação técnica, nas fases **PATEC** e **ADF**.

Substituiu uma solução em Google Sheets / Apps Script.

- **Aplicação de página única**, sem build, sem servidor. Abre com duplo clique
  no `index.html`.
- Scripts carregados como **scripts clássicos** (não ES modules) — de
  propósito: módulos seriam bloqueados por CORS em `file://`.
- Única dependência externa: **Chart.js** via CDN. Sem internet, tudo funciona
  menos os gráficos (e o dashboard avisa).

### As duas fases

| Fase | O que é |
|---|---|
| **PATEC** | Parecer Técnico. Concorrência: vários fornecedores enviam propostas para o mesmo equipamento. **Frente concluída.** |
| **ADF** | Análise de Documentação do Fornecedor. Depois que um fornecedor vence, ele envia a documentação detalhada. **Frente em andamento.** |

---

## 3. O modelo de dados — cada registro é um PERÍODO

Esta é a ideia central. Tudo o mais decorre dela.

> Um registro **não** é uma ida-e-volta do documento. É um **intervalo de tempo
> com um dono**. O campo de responsável não diz "onde o documento está agora" —
> diz **quem esteve com ele durante aquele intervalo**.

Um documento que ficou de 05/10 a 10/10 com o fornecedor vira um registro
`05/10 → 10/10` com responsável **Com Fornecedor**, e esses 5 dias são
creditados ao fornecedor.

### Schema do registro

```js
{
  id_unico,            // uuid
  cliente, projeto, equipamento_tag, fornecedor, rodada_revisao,  // UPPERCASE
  tipo_documento,      // UPPERCASE — só existe na fase ADF
  grd,                 // UPPERCASE — Guia de Remessa; só ADF; nomeia a remessa
  fase,                // 'PATEC' | 'ADF'
  data_recebimento,    // INÍCIO do período (obrigatório, salvo sem_data)
  data_envio,          // FIM do período (vazio = período em aberto)
  sem_data,            // true = rodada retroativa sem data; só ADF (§15, 15)
  remessa_id,          // preenchido SÓ quando sem_data; identifica o envelope
  status_atual,        // quem esteve com o documento NESTE período
  disciplinas,         // { 'MECANICA': 5, 'ELETRICA': 2 }  — rateio da Engenharia
  pausas,              // [{ inicio, fim, tipo, justificativa }]
  // --- espelho legado, mantido por compatibilidade (ver §7) ---
  data_inicio_pausa, data_fim_pausa, justificativa_pausa,
  criado_em, atualizado_em
}
```

### Os quatro status

`Com Engenharia` · `Com Fornecedor` · `Aguardando Cliente` · `Aprovado (Fim do Ciclo)`

### Cadeia e Ciclo — dois agrupamentos diferentes

| Conceito | Chave | Para que serve |
|---|---|---|
| **CADEIA** | PATEC: `CLIENTE·PROJETO·EQUIPAMENTO·PATEC·FORNECEDOR`<br>ADF: `…·ADF·FORNECEDOR·TIPO_DOCUMENTO` | Linha do tempo de um documento. Alimenta a prévia, a sugestão de responsável, os gargalos e a contagem de processos. |
| **CICLO** | `CLIENTE·PROJETO·EQUIPAMENTO·FASE` | Escopo do prazo de 60 dias. |

**Por que o fornecedor entra na chave da cadeia:** em PATEC vários
fornecedores concorrem pelo mesmo equipamento ao mesmo tempo, cada um com sua
própria linha do tempo.

**Por que o tipo de documento entra em ADF:** folha de dados e desenho
dimensional tramitam em paralelo, com ciclos de revisão independentes.

> **A cadeia NÃO entra no cálculo do tempo.** Cada registro se basta: a conta
> usa só as datas e o responsável daquela linha. Se a chave estiver errada por
> erro de digitação, os SLAs continuam corretos.

**Encerramento do ciclo:**
- **PATEC** — basta **uma** proposta chegar a "Aprovado" (o vencedor).
- **ADF** — **todos** os documentos precisam estar CERTIFICADOS (ver §15,
  decisão 12). Só aprovado não encerra: o fornecedor ainda está tirando o
  certificado.

---

## 4. As fórmulas

```
Duração  = dias (Início do Período → Fim do Período)
Pausa    = soma das pausas do período
Líquido  = Duração − Pausa                          [nunca negativo]
```

O responsável recebe o **Líquido**. As pausas vão para Cliente ou Bloqueado,
conforme o **tipo** de cada uma:

| Responsável do período | Engenharia | Fornecedor | Cliente | Bloqueado |
|---|---|---|---|---|
| Com Engenharia | Líquido | 0 | Pausa de cliente | Pausa de bloqueio |
| Com Fornecedor | 0 | Líquido | Pausa de cliente | Pausa de bloqueio |
| Aguardando Cliente | 0 | 0 | Duração − Bloqueado | Pausa de bloqueio |
| Aprovado (Fim do Ciclo) | Líquido | 0 | Pausa de cliente | Pausa de bloqueio |

"Aprovado" credita à Engenharia porque o período que termina em aprovação é o
da análise final.

### Unidade de contagem

**Dias corridos** por padrão. Configurável para dias úteis (e aí feriados
nacionais, com Carnaval / Sexta-feira Santa / Corpus Christi calculados pela
Páscoa via algoritmo de Meeus).

Convenção de ponta: **duração** (mesmo dia = 0; 05/10 → 10/10 = 5). Existe
opção "inclusiva" (= `NETWORKDAYS`) para reproduzir planilha antiga.

### Período em aberto

Um período **sem data final não entra no SLA**. Na grade aparece "—" em todas
as colunas de tempo. Mas ele **é** o marcador de "onde o documento está agora"
e alimenta os prazos.

---

## 5. SLA × Prazo — a distinção mais importante

Este foi o erro conceitual mais caro do projeto. Está resolvido, mas precisa
ser respeitado em qualquer indicador novo.

| Indicador | Olha para hoje? | Por quê |
|---|---|---|
| SLA (Eng / Forn / Cliente / Bloqueado) | **Não** | Só soma intervalos fechados e registrados |
| Rateio por disciplina | **Não** | É uma partição do SLA |
| Prazo da rodada (7 dias) | **Sim** | Um prazo só significa algo contra o presente |
| Prazo do ciclo (60 dias) | **Sim** | Idem |
| Gargalos atuais | **Sim** | Mede há quanto tempo algo está parado *agora* |

### Prazo da rodada — quem responde e quem cobra

Cada ida-e-volta tem prazo próprio em dias corridos. **Padrão 7 dias,
configurável e separado por fase.**

> **De quem foi o tempo ≠ com quem o documento está.** Um período
> "Com Fornecedor" que **termina** em 19/03 significa que o fornecedor
> **devolveu** naquele dia. A partir de 19/03 a bola é da **Engenharia**.

| Último período da cadeia | Com quem está agora | Desde | Prazo |
|---|---|---|---|
| **Fechado** — "Com Fornecedor", fim 19/03 | Engenharia | 19/03 | 26/03 |
| **Fechado** — "Com Engenharia", fim 26/03 | Fornecedor | 26/03 | 02/04 |
| **Fechado** — "Aguardando Cliente", fim 19/03 | Engenharia | 19/03 | 26/03 |
| **Aberto** — "Com Fornecedor", início 19/03 | Fornecedor | 19/03 | 26/03 |

Período fechado **passa a bola**; período aberto **mantém** com o dono
declarado. Implementado em `APP.Engine.proximoResponsavel()`.

Espera de cliente em aberto aparece na lista **sem** prazo — os 7 dias são o
acordo entre Engenharia e Fornecedor.

**O prazo de 7 dias CONGELA durante bloqueio** (os dias bloqueados empurram a
data limite). **O prazo de 60 dias NÃO congela** — o cliente continua
esperando na data combinada.

---

## 5b. Duração × Atenção — duas perguntas, dois números

Depois do SLA×Prazo, esta é a segunda distinção que não pode ser confundida.

| Pergunta | Medida | Onde aparece |
|---|---|---|
| Quanto tempo o processo levou? | **União** dos intervalos (`total.processo`) | Número grande do cartão "Tempo de Processo" |
| Como o tempo se distribuiu entre as partes? | **Soma** por período (`total.geral`) | Nota do cartão, barra empilhada, rosca |

Um equipamento PATEC com 2 fornecedores de 190 dias cada dá **190 de processo**
e **380 de atenção**. Os dois números estão certos — respondem perguntas
diferentes. O erro é deixar um só responder as duas.

**A soma continua sendo a medida certa para composição:** se a Engenharia
atendeu 2 fornecedores ao mesmo tempo, isso é genuinamente o dobro de atenção.
Por isso a rosca não mudou.

**O tempo de processo é aditivo ENTRE processos, não dentro deles.** Dois
equipamentos de 30 e 20 dias somam 50; dois fornecedores paralelos de 30 dias
dão 30. É o que mantém o consolidado coerente.

> **Cuidado:** a união usa só períodos FECHADOS. Span (`início → hoje`)
> pareceria mais simples, mas olharia para hoje e quebraria a regra 4.

### Tempo por Frente

Quando o escopo é **um equipamento com 2+ frentes**, aparece um gráfico de
barras empilhadas, uma linha por cadeia. Ele existe porque a rosca agregada
esconde a estrutura paralela — e responde o que ela não responde: *quem*
demorou mais, e onde.

Barras e não N roscas, de propósito: comparar ângulos entre gráficos separados
é difícil, e pizza mostra proporção mas não magnitude (uma frente de 190 dias e
outra de 60 desenhariam roscas do mesmo tamanho).

Neste gráfico a deduplicação de remessa **não** se aplica: cada frente mostra o
tempo dos próprios documentos, que é o número certo para comparar frentes entre
si. A soma das barras passa do tempo de processo — é o paralelismo aparecendo,
e o subtítulo diz isso.

---

## 6. Bloqueado — o tempo que não é de ninguém


Caso que originou o conceito: o fornecedor **A** já entregou, mas o pacote só
segue quando o fornecedor **B** fechar a parte dele. Na cadeia de A, esse
tempo não é da Engenharia (que não podia trabalhar), não é de A (que já
cumpriu) e não é do Cliente (que só aguarda a versão final).

Cada pausa tem um **tipo** que decide o destino dos dias:

| Tipo | Vai para |
|---|---|
| `CLIENTE` — Aguardando o Cliente *(padrão)* | **Cliente** |
| `FORNECEDOR` — Aguardando outro fornecedor | **Bloqueado** |
| `OUTRO` — Outro motivo | **Bloqueado** |

### Não há dupla contagem — e vale entender por quê

O sistema soma tempo **por cadeia**, não numa linha do tempo única. Se a
Engenharia analisa dois fornecedores em paralelo por 5 dias, o dashboard
mostra **10 dias-engenharia**. Isso foi verificado: num cenário de 38 dias de
calendário, a soma do dashboard deu 76.

Logo, o tempo de B já está medido na cadeia de B; marcar a cadeia de A como
bloqueada é **outra medição, de outro objeto**. O único caminho que geraria
duplicação real seria creditar o bloqueio como "Fornecedor" dentro da cadeia
de A — por isso ele tem balde próprio.

> **Risco de governança (documentado de propósito):** um balde que significa
> "culpa de ninguém" é um lugar atraente para despejar atraso. Se crescer
> demais, o SLA da Engenharia fica bom artificialmente. Mitigações: cada pausa
> tem justificativa, e o balde é sempre visível, nunca somado dentro de outro.

---

## 7. Camadas de compatibilidade (não remover)

O sistema lê **três gerações de formato** sem migração:

| Geração | Formato | Como é lido |
|---|---|---|
| 1ª | `data_inicio_pausa` / `data_fim_pausa` / `justificativa_pausa` | `lerPausas()` converte em uma pausa do tipo `CLIENTE` |
| 2ª | `pausas: [{inicio, fim, justificativa}]` sem tipo | `tipoPausaValido()` assume `CLIENTE` |
| 3ª | `pausas: [{inicio, fim, tipo, justificativa}]` | direto |

**Espelho legado:** ao salvar, os campos antigos recebem a **primeira pausa de
CLIENTE** (nunca uma de bloqueio — uma versão antiga releria aqueles dias como
tempo de cliente, exatamente o erro que estamos corrigindo).

---

## 8. Design system

### Paleta dos gráficos — validada, não escolhida no olho

As três séries usam os **slots 1–3** de uma paleta categórica validada contra
as superfícies reais do app, nos dois temas:

| Série | Claro | Escuro |
|---|---|---|
| Engenharia | `#2a78d6` | `#3987e5` |
| Fornecedor | `#eb6834` | `#d95926` |
| Cliente | `#1baf7a` | `#199e70` |
| **Bloqueado** | `#8a94a6` | `#7c8aa3` |

**Resultados da validação:** banda de luminosidade ✓, croma mínimo ✓,
separação sob protanopia/deuteranopia ΔE 9,2 (claro) / 9,4 (escuro) ✓, visão
normal ΔE 24,0 / 20,9 ✓.

- A primeira tentativa (azul/laranja/**roxo**) **reprovou**: azul e roxo ficam
  a ΔE 2,3 sob protanopia — indistinguíveis.
- **Bloqueado é cinza sem matiz de propósito.** Não é uma série categórica; a
  ausência de cor é o recado. Mesma convenção do "Não alocado" das
  disciplinas. Por isso não exigiu revalidar o conjunto.
- Uma **quarta cor categórica não cabe**: o slot 4 (amarelo) colide com o
  laranja do Fornecedor quando todas as fatias se comparam entre si.

### Vermelho da marca SANDECH

| Papel | Hex |
|---|---|
| Principal | `#c82e32` (5,39:1 no branco) |
| Mais clara | `#eb3236` |
| Mais escura | `#8e282c` |
| Tema escuro | `#ef4d51` (4,74:1 no card escuro) |

Amostrados dos pixels da logo SANDECH **anterior**. A logo atual é
monocromática branca, mas esses tons seguem sendo a referência da marca.

**Onde o vermelho aparece:** filete sob o cabeçalho, aba ativa, botões
primários, anel de foco, acentos de título, seleção de texto.

**Onde NÃO aparece:** dicas e botões informativos. Vermelho ali era lido como
erro. Regra: **vermelho sinaliza marca ou risco, nunca informação corriqueira.**

O vermelho **nunca entra na área dos gráficos** — fica a ΔE 8–14 do laranja
das séries e seria confundido com dado.

### Logo

`assets/SANDECH-iN-Logo.png` — 1024×1024, RGBA, **86,9% transparente**, traço
branco `#F7F7F8`. É a marca **iN!** com "Powered by sandech" abaixo.

- **Feita para fundo escuro** → vai direto sobre o cabeçalho, **sem placa**.
- **Na impressão** (papel branco) um `filter: invert(1)` transforma o traço em
  preto. Funciona porque é monocromática com alfa.
- Se a logo mudar para versão escura, revisar esses dois pontos em
  `css/styles.css`.
- Pesa 1,5 MB para exibir a 52 px — irrelevante local, mas vale otimizar se
  for para a rede.

---

## 9. Regras de interface consolidadas

### Ordenação da grade

Cada revisão gera um **par** de períodos (fornecedor devolve, engenharia
comenta). O desempate é **cronológico e acompanha a direção da coluna
ordenada**:

| Ordenação | Topo | Leitura da linha do tempo |
|---|---|---|
| crescente | REV 1 | de **cima para baixo** |
| decrescente | REV 4 | de **baixo para cima** |

Se o desempate fosse fixo em ascendente, a tabela ficaria coerente num sentido
e quebrada no outro. Período em aberto fica na ponta "mais nova".

### Médias por equipamento

**Cada parte tem seu próprio denominador.** A média da Engenharia divide pelos
períodos em que a Engenharia consumiu tempo, não pelo total.

O critério é **"contribuiu com dias > 0"**, não "o responsável era X" — só ele
funciona igual para os quatro baldes, porque Cliente e Bloqueado nascem de
pausas dentro de períodos de outro dono.

Consequência: a barra total é a **soma das médias** (quanto dura uma
ida-e-volta típica completa), **não** uma média por período. O rótulo diz isso,
e o tooltip mostra o denominador de cada parte.

### Disciplinas da Engenharia

Rateio interno editável em **dois lugares com o mesmo componente**: no
formulário e no dashboard (clicando na fatia Engenharia da rosca).

- Só em períodos com responsável **Com Engenharia** ou **Aprovado**.
- **Somar mais que o total é erro duro.** Somar menos é permitido → vira
  **"Não alocado"** (cinza, sempre visível).
- Três caminhos levam aos períodos pendentes: barra cinza do gráfico, botão
  "Ver de onde vêm", filtro "Pendentes".
- Gráfico é **barras horizontais ordenadas**, não pizza dentro de pizza.

### Pausas

Várias por período, cada uma com datas, tipo e justificativa próprias.
Sobreposição e pausa fora do período são **erro duro**.

---

## 10. Arquitetura e arquivos

```
Cronos/
├── index.html                  3 abas, modais, datalists
├── CONTEXTO-DO-PROJETO.md      ← este arquivo
├── README.md                   Como o sistema funciona (manual)
├── assets/SANDECH-iN-Logo.png
├── css/styles.css              Design system, tokens, temas
├── js/
│   ├── config.js               Enums, settings padrão, paleta
│   ├── date-utils.js           Dias corridos/úteis, feriados     ← núcleo métrico
│   ├── store.js                CRUD, validação, normalização
│   ├── engine.js               Motor de SLA                       ← núcleo métrico
│   ├── ui-core.js              Abas, toasts, modais, UPPERCASE
│   ├── disciplinas.js          Editor de rateio (form + dashboard)
│   ├── pausas.js               Editor de pausas
│   ├── lista-docs.js           LD da ADF: store próprio + consolidação
│   ├── documentos.js           Editor de remessa (N docs, N revisões)
│   ├── form.js                 Aba 1 — Formulário
│   ├── table.js                Aba 2 — Dados Brutos
│   ├── dashboard.js            Aba 3 — Dashboard
│   ├── seed.js                 Massa de exemplo
│   ├── importar.js             Importação (JSON/CSV): analisa, mostra, grava
│   ├── app.js                  Bootstrap, config, exportação do backup
│   └── supabase-adapter.js     OPCIONAL — Postgres hospedado
└── supabase-schema.sql         Schema, constraints, RLS, views
```

**Ordem de carga dos scripts importa** (namespace global `window.APP`):
`config → date-utils → store → engine → ui-core → disciplinas → pausas →
lista-docs → documentos → form → table → dashboard → seed → importar → app`

### APIs internas

```js
APP.Engine = { processar, agregar, tempos, lerPausas, tipoPausaValido,
               pausaEhBloqueio, creditaEngenharia, somarDisciplinas,
               proximoResponsavel, proximaRevisao, usarStatusDocumentos,
               chaveCadeia, chaveCiclo, chaveRemessa, registrosParaSoma,
               rotuloCadeia, ordenarRodadas, ordenarCadeia,
               compararRevisao, semData }

APP.DateUtils = { parse, toISO, toBR, hoje, diasCorridos, addDiasCorridos,
                  diasUteis, addDiasUteis, dias, unidade, tipoContagemAtual,
                  domingoDePascoa, configurar, fmtDias, ... }

APP.Store  = { init, listar, obter, criar, criarVarios, atualizar,
               atualizarVarios, remover, mesclar,
               substituirTudo, limparTudo, normalizar, validar, usarAdapter }
APP.Form   = { init, carregar, novaRodadaDe, novaRemessaDe,
               adicionarDocumentoNaRemessa, definirModo, limpar,
               atualizarPreview }
APP.Tabela = { init, render, abrirDetalhe }
APP.Dashboard = { init, render, recolorir, abrirListaDocs }
APP.Disciplinas = { criar, atualizarSugestoes }
APP.Pausas = { criar }
APP.Documentos = { criar }
APP.ListaDocs = { init, cache, listar, porEscopo, escopos, adicionarVarios,
                  provedorDeStatus, statusDoDocumento, emTramitacao,
                  emCertificacaoStatus, foraDasRodadas,
                  atualizar, remover, removerEscopo, mesclar,
                  substituirTudo, limparTudo,
                  onChange, usarAdapter, chaveEscopo, rotuloEscopo,
                  chaveCadeiaDoItem, statusDoDocumento, foraDasRodadas,
                  normalizarItem, parsear, consolidar,
                  SITUACAO, STATUS_LD, STATUS_LD_LISTA }
APP.Importar = { init, abrir, lerArquivo, analisar }   // analisar não grava
```

### Campos calculados (prefixo `_`, nunca persistidos)

`_duracaoPeriodo` `_periodoAberto` `_slaEngenharia` `_slaFornecedor`
`_tempoPausa` `_bloqueio` `_bloqueioBruto` `_slaTotal` `_alertas`
`_disciplinasAlocado` `_disciplinasNaoAlocado` `_aceitaDisciplinas`
`_chaveCadeia` `_chaveCiclo` `_ciclo` `_anterior` `_proxima` `_ordem`
`_primeiraDaCadeia` `_ultimaDaCadeia` `_pausas` `_pausaAberta`
`_chaveRemessa` `_portadorDaRemessa` `_qtdNaRemessa` `_documentosDaRemessa`
`_pausasHerdadas`

Na CADEIA (nao no registro): `statusDocumento` `certificado` `emCertificacao`
`concluida`

---

## 11. Como testar (método consolidado)

O app roda em `file://` e o painel de preview carrega como `data:` URL, então
**caminhos relativos não resolvem**. A solução usada em todo o projeto:

1. Gerar um **HTML único com tudo inline** (CSS + todos os JS + logo em
   base64) via script Perl.
2. Abrir esse arquivo no navegador.
3. Rodar asserções com `javascript_tool`, verificando o **DOM real**.
4. **Apagar o arquivo de teste** ao final.

**`localStorage` é bloqueado em `data:` URL** — o app trata isso e degrada
com elegância. Para os testes, injeta-se um adapter em memória **nos dois
armazenamentos**:

```js
let memReg = [], memLD = [];
APP.Store.usarAdapter({ nome:'mem',
  carregar: async()=>memReg, gravar: async(l)=>{memReg=l.slice();return true;} });
APP.ListaDocs.usarAdapter({ nome:'mem',
  carregar: async()=>memLD,  gravar: async(l)=>{memLD=l.slice();return true;} });
```

Isso garante que **nenhum teste toca o banco real** (origens diferentes).

### Suíte de regressão mínima

Toda alteração deve reverificar:

- Datas: `dias('2026-10-05','2026-10-10') === 5`; Páscoa 2026 = `2026-04-05`;
  `+60 corridos`; `parse('2026-02-31') === null`
- Atribuição dos 4 status
- Período sem fim não conta no SLA
- Pausa no formato antigo **inalterada**
- Pausa de bloqueio separa os baldes
- **Identidade `soma === duração` em TODOS os registros**
- Disciplinas fecham com o total de Engenharia
- Excesso de disciplina / pausas sobrepostas = erro duro
- Responsabilidade após devolução + prazo de 7 dias (com e sem congelamento)
- Ordenação nos dois sentidos
- Médias com denominador próprio
- Sem overflow horizontal nas 3 abas (ADF agrupado inclusive)
- 4 gráficos renderizam
- CSV monta sem erro

**ADF (marcos 12 e 13):**

- Remessa de 3 documentos com revisões diferentes → **3 registros**, 3 cadeias,
  mesmas datas e mesmo responsável
- Remessa com documento inválido ou repetido → **nada gravado**
- Modo atualizar: editor travado em 1 documento, sem adicionar/remover
- Rodadas irregulares (A,B,C → A,D,E → B,C,D,F) → cada documento com sua
  revisão e seu número de períodos
- Grade ADF: agrupa, expande, recolhe, e o `colspan` bate com o nº de colunas
- **Remessa de N documentos conta o tempo UMA vez** — 2 docs × 45 dias = 45,
  não 90 (total, ciclo, médias, disciplinas)
- **PATEC não mudou nenhum número**: cada registro é sua própria remessa
- KPIs de status batem com o painel de gargalos (quem está com o documento
  agora, não quem teve)
- Editar um envio: acrescentar documentos cria registros novos na mesma
  remessa; acrescentar um que **já está** nela é recusado
- Os dois "+" da ADF fazem coisas diferentes (mesmo envelope × próxima entrega)
- **Aprovar um documento NÃO desmembra a remessa nem move o SLA**
- `APROVADO` → com o Fornecedor, sem prazo de 7 dias; `CERTIFICADO` → fora das
  rodadas e encerra a cadeia
- Ciclo de ADF só fecha com **todos** certificados (só aprovado não basta)
- Registro legado com "Aprovado" no responsável: lido como certificado e
  reagrupado na remessa, sem edição
- `PREVISTO` / `EM EMISSAO` migram para `PARA APROVACAO` na leitura
- **Pausa lançada em UM documento vale para toda a remessa** e aparece no
  dashboard; pausas idênticas em documentos diferentes não dobram
- **Editar um documento de ADF abre a remessa inteira**; salvar aplica a todos
  (tudo ou nada) e o Excluir do formulário apaga a remessa
- Todos os documentos de um envelope mostram os **mesmos números e a mesma
  fonte** — nenhum é "o principal"
- Aprovado/certificado fora do gráfico de gargalos, mas presentes na tabela
- **Documento devolvido HOJE (0 dias) aparece no gráfico** — gráfico e tabela
  do cartão nunca podem se contradizer
- Cartão de prazo em ADF: sem "Status atual", com "Remessas no ciclo"
- **GRD entra na chave da remessa**: duas guias no mesmo dia = duas remessas;
  sem GRD agrupa pelas datas, como antes (PATEC nunca tem GRD)
- Toda remessa tem cabeçalho na grade, inclusive a de um documento só
- `RECUSADO` tramita (prazo corre); `APROVADO COM COMENTARIOS` certifica
  (prazo não corre) — use `emTramitacao()` / `emCertificacaoStatus()`, nunca
  comparação direta com um valor
- Parser da LD: `NOME`, `NUM⇥NOME`, `NUM⇥NOME⇥REV`, `|`, `;`, `NUM - NOME`;
  cabeçalho de planilha descartado; nome com hífen **não** vira numeração
- LD gravada com `codigo` continua sendo lida como `numeracao`
- `CANCELADO` sai do total, dos não enviados e do % aprovado — e continua
  listado
- Abrir a LD sem escopo definido cai em "Todas as listas", nunca em tela vazia
- `.btn--secondary` com texto branco e contraste ≥ 4,5:1 nos dois temas
- Consolidação: `enviados + naoEnviados == total`; documento fora da LD é
  sinalizado, não escondido
- Coluna **Desde** atribui a devolução a quem devolveu (não a quem recebeu)
- Apagar a LD **não** altera nenhum registro
- Importar backup v1 (sem `lista_documentos`) **preserva** a LD
- **Base sem nenhuma rodada sem data dá exatamente os mesmos números** de antes
  do marco 19
- `sem_data` só existe em ADF; em PATEC a opção some e a data é obrigatória
- Rodada sem data: SLA zero, sem alerta, prazo, gargalo nem início de ciclo; a
  bola passa para o outro lado
- Duas remessas sem data da mesma cadeia **não** se fundem; excluir uma não
  toca na outra
- Dar data a uma rodada sem data apaga `remessa_id` e ela volta a contar
- Importar o mesmo arquivo duas vezes: na segunda, "Nada a importar"
- Importar (Somar) nunca apaga, nunca troca registro mais novo por mais antigo
  e não mexe nas configurações
- Exportar CSV e reimportar: nenhuma diferença

### Armadilhas conhecidas de ferramental

- **Perl com `<<'EOF'`**: `\n` dentro de string JS pode virar quebra de linha
  real e quebrar o arquivo. Já aconteceu duas vezes. Preferir
  `String.fromCharCode(10)` ou conferir depois.
- **`$(` em replacement Perl** é interpretado como variável (`$(` = GID). Nunca
  usar `$('#id')` sem escapar.
- **Encoding**: ler/escrever em `:raw`, nunca com `:encoding(UTF-8)` nos dois
  lados — duplica os acentos.
- **`viewport: 0`** no painel de preview é artefato; remedir depois de
  `resize_window`.

---

## 12. Persistência

**Padrão:** `localStorage`, chave `sla_eng_registros_v1`. Dados ficam na
máquina e no navegador onde foram digitados.

**Padrão adapter com API assíncrona** — trocar o backend não exige mexer na
interface. `js/supabase-adapter.js` + `supabase-schema.sql` trazem a migração
para Postgres hospedado, com as regras de negócio replicadas como constraints
e duas políticas de RLS (usar a **Opção B**, só autenticados).

Backup: **Configurações → Dados → Exportar JSON**.

**Importação** (`js/importar.js`): analisa o arquivo, mostra o que vai acontecer
e só grava na confirmação. O padrão é **somar**; substituir a base inteira é
opção à parte, com confirmação. Antes do marco 19, "Importar JSON" sempre
substituía tudo — não voltar a isso: apagaria o trabalho de quem recebe.
- A comparação é por `id_unico`; a mesma rodada com outro ID é tratada como
  repetida. `atualizado_em` decide o conflito, por isso é **preservado** na
  importação (registros e LD).
- O CSV é lido pelo **nome** das colunas. Colunas novas entram no fim da
  exportação; renomear uma existente quebra a leitura de arquivos antigos.

---

## 13. Limitações conhecidas

- **Sem multiusuário** no modo padrão (localStorage é por navegador/máquina).
- **Sem trilha de auditoria** — só `criado_em` / `atualizado_em`.
- **Sem autenticação** no modo padrão.
- **Buracos e sobreposições entre PERÍODOS não são detectados.** Se um período
  termina 10/10 e o seguinte começa 15/10, os 5 dias no meio somem do SLA sem
  aviso. (Sobreposição entre *pausas* **é** detectada.)
- **A Lista de Documentos não influencia o SLA nem o encerramento do ciclo.**
  Um ciclo de ADF fecha com todas as *cadeias registradas* aprovadas, mesmo
  que a LD ainda liste documentos não enviados. É deliberado (a LD é plano,
  não medição), mas quem olhar só o KPI de aprovados pode achar que acabou.
  O painel de ADF mostra o `% aprovado` sobre a LD justamente para isso.
- **A LD não tem "documento cancelado".** Documento retirado do escopo precisa
  ser removido da lista à mão, senão fica eternamente como "não enviado".
- Períodos sem data final ficam fora do SLA por decisão de projeto — se muitos
  ficarem em aberto, os totais subestimam o real.

---

## 14. Marcos do projeto

| # | Marco | O que mudou / por quê |
|---|---|---|
| 1 | **Entrega inicial** | SPA com 3 abas, motor de SLA, dashboard. Modelo original: rodada com encadeamento entre registros. |
| 2 | **Identidade SANDECH** | Logo, vermelho da marca amostrado dos pixels, tema claro/escuro. Paleta de gráficos **revalidada** (azul/roxo reprovou por daltonismo). |
| 3 | **Bug do SLA Fornecedor = 0** | Diagnóstico: o encadeamento só materializava o tempo quando a rodada seguinte chegava. |
| 4 | **Remodelagem para PERÍODOS** ⭐ | Cada registro passou a ser um intervalo com um dono. Eliminou a dependência entre registros. Também: dias corridos como padrão, e nada mais conta até hoje. |
| 5 | **Disciplinas da Engenharia** | Rateio interno com componente único usado no formulário e no dashboard. Balde "Não alocado" visível. |
| 6 | **Prazo de rodada (7 dias)** | Painel de resposta/cobrança. Correção conceitual: período **fechado passa a bola** para o outro lado. |
| 7 | **Ordenação cronológica** | Duas iterações: primeiro desempate fixo ascendente, depois acompanhando a direção da coluna. |
| 8 | **Múltiplas pausas por período** | Lista com datas e justificativa próprias. Compatibilidade na leitura. |
| 9 | **Bloqueado (tempo morto)** ⭐ | Pausa com tipo. Resolveu o caso "fornecedor A parado esperando o B". Prazo de 7 dias congela; 60 dias não. |
| 10 | **Médias com denominador próprio** | Cada parte divide pelos períodos em que participou. |
| 12 | **Duração × Atenção** ⭐ | O total inflava com frentes paralelas (380 em vez de 190). Nasceu `total.processo` (união de intervalos) e o gráfico "Tempo por Frente". Cartão de prazo passou a mostrar o processo mais **crítico** em vez do mais antigo. |
| 11 | **Renome para iN Supplier** | Nova logo (branca, para fundo escuro), favicon, remoção do vermelho de elementos informativos. |
| 12 | **Remessa multi-documento (ADF)** ⭐ | Uma entrega vira N registros, um por documento, cada um com revisão própria. Grade agrupa por remessa. |
| 13 | **Lista de Documentos (ADF)** ⭐ | Armazenamento separado para o escopo planejado. O painel de gargalos vira Controle da Documentação e passa a mostrar o que ainda não foi enviado. |
| 14 | **LD por campos + status** | Cadastro deixou de ser textarea (a colagem virou atalho recolhido). `codigo` → `numeracao`. Status declarado (Previsto / Em emissão / Cancelado), separado da situação calculada. Editar um envio passou a permitir acrescentar documentos à remessa. `.btn--secondary` deixou de ser vermelho sobre vermelho. |
| 15 | **O tempo é da REMESSA** ⭐ | Corrigiu a dupla contagem: um pacote de N documentos consumia N × a duração. Cada remessa elege um portador do tempo; `registrosParaSoma()` passou a ser obrigatório em toda soma entre documentos. Junto: KPIs passaram a contar quem está com o documento **agora** (concordando com o painel de gargalos), "emitido" saiu da barra de progresso, e o "+" dentro de uma remessa virou "acrescentar documento". |
| 16 | **Ciclo de vida do documento** ⭐ | Aprovar deixou de ser um responsável de período (que desmembrava a remessa e sequestrava o tempo para a Engenharia) e virou o `status` da LD: Para aprovação → Aprovado → Certificado. Aprovado e certificado saem do relógio de 7 dias; o ciclo de ADF passou a fechar com todos certificados. O motor recebe o ciclo de vida por injeção. |
| 17 | **A remessa é o envelope, inteira** | Pausas passaram a valer para todos os documentos do pacote (união na leitura, materialização na escrita); editar um documento abre a remessa inteira; os irmãos deixaram de ter fonte destacada — nenhum é "o principal". Aprovado/certificado saiu do gráfico de gargalos e "Status atual" saiu do cartão de prazo em ADF. |
| 18 | **GRD e status ampliados** | A remessa ganhou nome (GRD), que entra na chave dela e permite distinguir duas guias do mesmo dia; grade, filtro, CSV e painel passaram a mostrá-la, e toda remessa passou a ter cabeçalho. Status da LD foram a seis, com RECUSADO e APROVADO COM COMENTARIOS. |
| 19 | **Cronos, rodada sem data e importação** | O produto passou a se chamar **Cronos** (chaves do banco **não** mudaram). Em ADF a rodada pode ser cadastrada sem data, para lançamentos retroativos. Importação que soma à base em vez de substituí-la, por JSON ou CSV. O adapter do Supabase passou a gravar `grd`, que faltava; o schema mudou junto e **ainda não foi executado em um banco real**. |

⭐ = mudanças conceituais que redefiniram o modelo.

---

## 15. A frente ADF

### O que já existia

Tudo o que foi construído é **agnóstico de fase**. ADF já tinha cadeia por tipo
de documento, ciclo de 60 dias por equipamento × fase, prazo de rodada próprio
(`prazoRodadaDias.ADF`), encerramento exigindo **todas** as cadeias aprovadas,
filtros, gráficos e o comparativo PATEC × ADF.

### O que mudou (marcos 12 e 13)

O que o PATEC não previu foi o **volume e a irregularidade** da ADF: o
fornecedor entrega pacotes, não documentos, e cada envio traz um conjunto
diferente — 1º A, B, C; 2º A, D, E; 3º B, C, D, F.

### Decisões que não podem ser desfeitas sem quebrar o modelo

**1. Uma remessa vira N registros, um por documento.** Não um registro com
lista de documentos. Duas razões independentes, cada uma suficiente:

- a cadeia da ADF é `…·FORNECEDOR·TIPO_DOCUMENTO` — cada documento tem linha
  do tempo e sequência de revisões próprias. Um registro multi-documento não
  teria uma chave de cadeia;
- a identidade **Eng+Forn+Cliente+Bloqueado = Duração** (regra 3) vale por
  registro. Três documentos em um registro não têm uma duração só.

A mudança é de **formulário**, não de schema: o registro não ganhou nenhum
campo. O rateio de disciplinas é copiado igual para os N registros — é o único
jeito de `alocado ≤ eng` continuar valendo em cada um.

**1b. O TEMPO É DA REMESSA, NÃO DO DOCUMENTO.** ⭐ *(correção de um erro que
esta frente introduziu)*

A primeira versão somava registro a registro e alegava que 3 documentos × 7
dias = 21 dias-engenharia, "pela mesma lógica de soma por cadeia da §6".
**Estava errado.** A §6 fala de PATEC, onde dois fornecedores concorrem em
paralelo: ali a Engenharia analisou de fato duas propostas, dois objetos
distintos, e 5 + 5 = 10 mede carga real. Em ADF a remessa é **um envelope só**,
aberto e devolvido de uma vez — somar por documento conta o mesmo intervalo
várias vezes. Um pacote de 2 documentos parado 45 dias virava 90 no dashboard.

A correção: cada remessa elege **um registro portador do tempo**
(`_portadorDaRemessa`), e tudo que soma entre documentos passa por
`Engine.registrosParaSoma()`. O que muda e o que não muda:

| Escopo | Unidade | Onde |
|---|---|---|
| soma entre documentos | **remessa**, uma vez | `agregar` (total, médias, porFase, disciplinas), `calcularCiclos` |
| história de um documento | **documento** | `montarCadeias`, prazo da rodada, gargalos |

A identidade da regra 3 continua valendo **por registro** — ela nunca foi uma
regra de agregação. O que mudou foi só quem entra na soma.

Chave da remessa (derivada): identificação + datas + responsável. Portador =
primeiro em ordem alfabética de `tipo_documento`. **Em PATEC cada registro é
sua própria remessa**, então nenhum número da frente concluída mudou.

Na grade os documentos do envelope aparecem **todos iguais** — mesma fonte,
mesmo número. O portador é detalhe interno da agregação; virar hierarquia
visual sugeria que um documento vale mais que os outros. Quem diz que o total
conta uma vez é o cabeçalho da remessa e a coluna `Conta no SLA` do CSV — sem
ela um `SOMA()` no Excel repetiria o erro.

**1c. PAUSAS E EDIÇÃO TAMBÉM SÃO DO ENVELOPE.**

Se o cliente parou o processo, ele parou o pacote inteiro — não só o documento
em que a pausa foi digitada. Antes, uma pausa lançada num documento que não
fosse o portador do tempo **sumia do dashboard**, e os irmãos mostravam
números diferentes (30/12 num, 42/0 nos outros) para o mesmo envelope.

- **Leitura:** `processar()` une as pausas de todos os documentos da remessa
  (`unirPausas`, dedup por início|fim|tipo) e recalcula todos com essa união.
  Nada é reescrito — pausas antigas passam a valer imediatamente. Quem herdou
  fica marcado com `_pausasHerdadas`.
- **Escrita:** editar um documento **carrega a remessa inteira**
  (`idsEmEdicao`), e salvar aplica datas, responsável, pausas e disciplinas a
  todos via `Store.atualizarVarios` (tudo ou nada). Materializa o que a
  leitura já unia.
- Consequência: em ADF o botão **Excluir** apaga a remessa inteira (a
  confirmação lista tudo). Tirar um documento só é pela lixeira da linha em
  Dados Brutos — no formulário não haveria como dizer qual dos N o botão
  apagaria.

**2. A remessa é tudo ou nada** (`Store.criarVarios`). Valida os N antes de
gravar qualquer um, grava uma vez e emite um evento só. Meia remessa salva é
pior que nenhuma: a segunda tentativa duplicaria o que já entrou.

**3. O agrupamento por remessa na grade é DERIVADO, não gravado.**
Chave: identificação + `data_recebimento` + `data_envio` + `status_atual`.
Não existe `lote_id`. Assim registros antigos e registros lançados um a um
agrupam igual, sem migração — e editar as datas de um documento simplesmente o
separa do grupo, que é o comportamento certo.

**4. A Lista de Documentos é PLANO, não MEDIÇÃO.** Chave própria
(`sla_eng_lista_docs_v1`), e **nenhuma operação da LD escreve nos registros**.
Um documento previsto e não emitido não é um período: não tem datas, não tem
dono, não consome tempo. Se virasse registro, precisaria de datas falsas,
entraria no cálculo do início do ciclo de 60 dias (que é o *primeiro
recebimento*) e quebraria a identidade do período.

O cruzamento acontece na **leitura**, em `ListaDocs.consolidar()`, e é um
`FULL JOIN` conceitual: o lado do plano traz o que nunca chegou
(`nao-enviado`), o lado dos registros traz o que ninguém previu (`foraDaLD`).
Um `INNER JOIN` esconderia justamente as duas anomalias que interessam.

**5. Importar um backup v1 NÃO apaga a LD.** `lista_documentos` ausente
significa "arquivo antigo", não "lista vazia".

**6. STATUS (na lista) ≠ SITUAÇÃO (calculada).** O status é o que o usuário
declara sobre o plano — `PREVISTO` · `EM EMISSAO` · `CANCELADO`. A situação sai
dos registros. Assim que existe um período, é a situação que manda na tela: o
status **nunca** compete com o motor por "onde o documento está". Sem essa
separação a LD viraria uma segunda fonte da verdade sobre o SLA.

`CANCELADO` tira o documento das contas do escopo (total, não enviados,
% aprovado) sem apagá-lo. O tempo que ele já consumiu **permanece no SLA** — foi
gasto de verdade. Isso fecha a lacuna do "documento cancelado no meio da ADF".

**7. Editar um envio permite ACRESCENTAR documentos à mesma remessa.** A
primeira linha é o registro aberto (atualizada); as seguintes viram registros
novos com as mesmas datas e o mesmo responsável.

O ponto delicado: o editor mostra só o registro aberto, então **não enxerga os
irmãos da remessa**. Sem a checagem de `validarAcrescimos()`, acrescentar um
documento que já está lá criaria dois períodos idênticos na mesma cadeia —
tempo contado em dobro, sem aviso. A checagem existe no salvamento e, por
prevenção, o seletor da LD já não reoferece o que veio naquela entrega.

**8. `codigo` virou `numeracao`.** Compatibilidade na LEITURA
(`normalizarItem` cai para `b.codigo` quando `numeracao` está vazio), como em
`lerPausas()`. Nenhum item é reescrito.

**9. Os KPIs passaram a contar QUEM ESTÁ COM O DOCUMENTO AGORA.** Eles usavam
o responsável do último período, então diziam "Com Engenharia" para um
documento que a Engenharia já tinha devolvido — contradizendo o painel de
gargalos na mesma tela. Agora `porStatus` é derivado de `acoesRodada`, a mesma
fonte do painel, e as duas leituras não podem mais divergir. O subtítulo do
cartão ("N dias acumulados") segue sendo SLA, ou seja, passado.

**10. "Emitido" saiu da barra de progresso.** Ela contava como emitido todo
documento com ao menos um período. No vocabulário do processo isso é falso: um
desenho na REV 0 em análise não foi emitido, está tramitando. A barra passou a
medir só **aprovado**; quem está com o quê já está nos chips acima.

**11. Os dois "+" da ADF.** Dentro de uma remessa, o "+" acrescenta um
documento ao **mesmo envelope** (`Form.adicionarDocumentoNaRemessa`); o outro
botão abre a **entrega seguinte** (`Form.novaRodadaDe`). Em PATEC segue
havendo um só.

**12. APROVAÇÃO É CICLO DE VIDA DO DOCUMENTO, NÃO RESPONSÁVEL DE PERÍODO.** ⭐
*(correção de um erro desta frente)*

Marcar "Aprovado (Fim do Ciclo)" no responsável de um período de ADF causava
dois estragos simultâneos:

- **desmembrava a remessa** — a chave dela inclui o responsável, então o
  documento aprovado se soltava do envelope e os irmãos ficavam soltos na
  grade;
- **jogava todo o tempo do período na Engenharia**, independentemente de quem
  realmente estava com o documento.

A ADF tem três estágios, e eles viraram o campo `status` da LD:

| Status | Significado | Prazo de 7 dias? |
|---|---|---|
| `PARA APROVACAO` | vai e volta nas rodadas normais | sim |
| `APROVADO` | voltou ao fornecedor para **certificar** | **não** |
| `CERTIFICADO` | certificado aceito, documento emitido: fim | **não** |
| `CANCELADO` | fora do escopo | **não** |

Consequências no motor:

- `montarCadeias` ganhou `statusDocumento` / `certificado` / `emCertificacao` /
  `concluida`. `acoesRodada` filtra por `concluida`, não mais por `aprovada`.
- Documento em certificação: responsável forçado a **Fornecedor**, sem prazo.
- **Ciclo de ADF fecha com todos CERTIFICADOS.** Só aprovado não encerra.
- `chaveRemessa` normaliza `Aprovado → Com Engenharia` em ADF: como esse
  status credita o tempo à Engenharia igual a "Com Engenharia", para
  AGRUPAMENTO é o mesmo estado — e as remessas já gravadas com o erro voltam a
  ficar inteiras sem reescrever nada.
- O formulário esconde "Aprovado (Fim do Ciclo)" em ADF (a opção reaparece se
  o registro já estiver gravado assim, com aviso). **Em PATEC nada mudou** —
  lá a proposta vencedora é aprovada no próprio período.

**Como o motor sabe do ciclo de vida sem conhecer a LD:** por injeção.
`Engine.usarStatusDocumentos(fn)`, ligado em `app.js` a
`ListaDocs.statusDoDocumento`. Sem provedor, o motor funciona como antes — a
LD continua sendo plano, e a dependência é explícita em vez de o motor ir
buscá-la.

Migração na leitura: `PREVISTO` e `EM EMISSAO` (estágios anteriores desta
coluna) viram `PARA APROVACAO`.

**12b. GRD — a remessa ganhou nome.** Campo novo no registro (`grd`,
UPPERCASE, só ADF), preenchido uma vez e válido para todos os documentos do
envelope. **Entra em `chaveRemessa`**: duas guias emitidas no mesmo dia para o
mesmo equipamento são duas entregas, e sem ela se fundiriam. Entregas antigas
têm GRD vazia e agrupam pelas datas como antes — nenhuma migração.

Consequência de interface: **toda** remessa passou a ter cabeçalho na grade,
inclusive a de um documento só. Antes elas saíam como linha comum; desde que a
remessa tem nome, isso escondia a identidade de algumas entregas.

**12c. Os status da LD passaram a seis.** `RECUSADO` (recusamos, voltou para o
fornecedor ajustar) e `APROVADO COM COMENTARIOS` entraram. As duas famílias
que importam para o motor:

- `emTramitacao()` — PARA APROVACAO e RECUSADO: rodada normal, prazo correndo.
  Recusar é devolver para ajustar, ou seja, é uma rodada; o status registra o
  *desfecho da análise*, não muda o comportamento do prazo.
- `emCertificacaoStatus()` — APROVADO e APROVADO COM COMENTARIOS: a Engenharia
  concluiu, a bola está com o fornecedor para certificar. Fora do relógio de
  7 dias, tempo correndo para o fornecedor.

Usar essas funções em vez de comparar com um valor específico é o que impede
que um status novo passe despercebido por metade do código.

**12d. O motor pergunta a CLASSIFICAÇÃO, nunca o nome do status.**
`Engine.usarStatusDocumentos()` passou a receber um PROVEDOR
(`ListaDocs.provedorDeStatus()`) com `status` · `emCertificacao` · `encerrado`
· `cancelado`, em vez de uma função que devolvia a string.

O motivo é um bug real: o motor comparava com `'APROVADO'` e `'CERTIFICADO'`
na unha, então bastou nascer o `APROVADO COM COMENTARIOS` para o documento
voltar a ser cobrado como se estivesse em rodada — com prazo, no gráfico de
gargalos e fora da certificação. Quem conhece o enum é a Lista de Documentos;
o motor só precisa saber se ainda há ida-e-volta para medir.

**Regra para status novos:** acrescente ao enum e às funções de classificação
em `lista-docs.js`. Se você precisar tocar em `engine.js` para um status novo
funcionar, a abstração vazou — conserte a classificação em vez de comparar
strings lá dentro.

**12e. O gráfico de gargalos aceita ZERO dia parado.** O filtro era
`diasNoPeriodo > 0`, então um documento devolvido HOJE sumia do gráfico — e
quando era o único processo em andamento, o painel anunciava "nenhum processo"
logo acima da tabela que o listava. Zero dia parado não é ausência de
processo: é um processo que acabou de chegar, com prazo correndo. Passou a
`>= 0`; negativo (data de devolução no futuro, erro de digitação) segue fora,
porque desenharia uma barra para trás.

**Regra geral:** o gráfico e a tabela do mesmo cartão leem a MESMA lista. Se
divergirem, o usuário perde a confiança no painel inteiro — a mensagem de
vazio também precisa dizer por que está vazio (tudo em certificação × nada em
andamento).

**13. Documento aprovado/certificado sai do GRÁFICO de gargalos.** Ele já não
tem rodada para destravar, e como a espera pelo certificado é longa ele
dominava o ranking e escondia os gargalos reais. Continua na tabela — o filtro
está em `gargalos`, não em `acoesRodada`.

**14. "Status atual" some do cartão de prazo em ADF.** Um ciclo de ADF tem
dezenas de documentos, uns com a Engenharia e outros com o fornecedor ao mesmo
tempo; o rótulo único mostrava o status de um documento arbitrário como se
fosse o do processo. "Rodadas no ciclo" virou "Remessas no ciclo" — a unidade
que o SLA realmente soma.

**15. Rodada sem data é fato passado, não período em aberto.** Em ADF a gestão
do documento importa mais que o SLA, e exigir data no cadastro retroativo
enchia a base de datas inventadas. Consequências:

- `data_recebimento` vazio só é válido com `sem_data: true`. Falta de data sem a
  marca continua sendo erro — é ela que distingue decisão de esquecimento.
- Conta como concluída: `proximoResponsavel` passa a bola. Como não há data de
  devolução, também não há prazo (`origem = 'sem-data'`).
- `ordenarCadeia` a posiciona pela **revisão**, antes da primeira rodada datada
  de revisão igual ou maior. Só é a última se a revisão dela for a maior.
- **`remessa_id` é a exceção à regra "a remessa é derivada".** A chave da
  remessa vem das datas; sem elas, todas as entregas sem data do mesmo
  fornecedor virariam um envelope só. Rodada datada nunca tem `remessa_id`.

### Perguntas ainda em aberto

1. **O prazo de rodada da ADF é mesmo 7 dias?** Segue 7 por herança do PATEC.
2. **O ciclo de 60 dias vale para ADF?** Hoje sim, com relógio separado.
3. **Tipos de documento têm prazos diferentes entre si?** Uma folha de dados e
   um data book provavelmente não têm o mesmo SLA. Hoje o prazo é por fase.
4. **Existe hierarquia entre documentos?** Ex.: o desenho depende da folha de
   dados aprovada. As cadeias seguem independentes.
5. **Documento cancelado com períodos já registrados.** O status `CANCELADO`
   tira o documento das contas da LD, mas a **cadeia dele continua existindo** —
   e o encerramento do ciclo segue exigindo que *todas* as cadeias registradas
   estejam aprovadas. Na prática, cancelar um documento que já tramitou não
   destrava o ciclo. Resolver isso mexe em `calcularCiclos`.
6. **A LD deveria bloquear o encerramento do ciclo?** Hoje **não**: o ciclo
   fecha quando todas as *cadeias registradas* estão aprovadas, mesmo que a LD
   ainda tenha documentos não enviados. Foi decisão deliberada — a LD não
   entra no motor de SLA. Se isso mudar, mexe em `calcularCiclos`.
7. **Precisa de status "Aprovado com comentários"?** Comum em ADF.

---

## 16. Como retomar em uma sessão nova

Sugestão de primeira mensagem:

> Estou continuando o projeto **Cronos** (pasta `Cronos`). Leia
> `CONTEXTO-DO-PROJETO.md` antes de qualquer coisa — ele tem o modelo, as
> decisões e as regras que não podem ser quebradas. Hoje quero trabalhar a
> frente **ADF** (ver §15). **Não apague meu banco de dados** — são duas
> chaves: `sla_eng_registros_v1` e `sla_eng_lista_docs_v1`.

E então descrever o problema específico. Vale colar um print do dashboard —
imagem de dado real foi o que mais acelerou o diagnóstico neste projeto.

---

*Documento gerado ao final da frente PATEC. Manter atualizado a cada marco.*
