# Cronos — Plataforma de Suprimentos

Aplicação web de página única (SPA) para controlar o tempo gasto por
**Engenharia**, **Fornecedores** e **Cliente** durante a aprovação de
documentação técnica de engenharia, nas fases **PATEC** e **ADF**.

Substitui a solução anterior em Google Sheets / Apps Script.

---

## Como rodar

Dê duplo clique em **`index.html`**. É só isso — não há build, não há
`npm install`, não há servidor.

Os scripts são carregados como scripts clássicos (não ES modules) justamente
para que a aplicação funcione via `file://`. Se fossem módulos, o navegador
bloquearia por CORS ao abrir o arquivo direto do disco.

### Primeiro uso

A base começa vazia. Em **Configurações → Dados → Carregar dados de exemplo**
você popula 40 períodos em 3 clientes, com ciclos no prazo, em atenção e
estourados — bom para conferir os cálculos antes de cadastrar dados reais.

### Sem internet?

O único recurso externo é o **Chart.js** (via CDN). Sem internet, tudo funciona
menos os gráficos, e o dashboard avisa. Para deixar 100% offline:

1. Baixe `https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js`
2. Salve em `vendor/chart.umd.min.js`
3. No `index.html`, troque o `src` da tag do Chart.js por `vendor/chart.umd.min.js`

---

## Estrutura

```
Cronos/
├── index.html               Estrutura das 3 abas, modais e datalists
├── assets/
│   └── SANDECH-iN-Logo.png  Logo da marca (traço branco sobre transparência)
├── css/
│   └── styles.css           Design system (tokens, tema claro/escuro, componentes)
├── js/
│   ├── config.js            Enums, configurações padrão, paleta dos gráficos
│   ├── date-utils.js        Dias corridos, dias úteis, feriados  ← núcleo métrico
│   ├── store.js             CRUD, validação, normalização, Settings
│   ├── engine.js            Motor de SLA: períodos, cadeias, ciclos ← núcleo métrico
│   ├── ui-core.js           Abas, toasts, modais, UPPERCASE, tema, helpers
│   ├── disciplinas.js       Editor de rateio da Engenharia (form + dashboard)
│   ├── pausas.js            Editor de pausas de cliente (várias por período)
│   ├── lista-docs.js        Lista de Documentos da ADF (o escopo planejado)
│   ├── documentos.js        Editor de remessa: N documentos, N revisões
│   ├── form.js              Aba 1 — Formulário de Entrada
│   ├── table.js             Aba 2 — Dados Brutos
│   ├── dashboard.js         Aba 3 — Dashboard Gerencial
│   ├── seed.js              Massa de dados de exemplo
│   ├── importar.js          Importação de cadastros (JSON ou CSV), com prévia
│   ├── app.js               Bootstrap, configurações, exportação do backup
│   └── supabase-adapter.js  OPCIONAL — troca localStorage por Postgres
├── supabase-schema.sql      Schema, índices, RLS e views para o Supabase
└── README.md
```

> **Sobre a logo:** o arquivo é traço **branco** sobre transparência, feito
> para fundo escuro — por isso ela vai direto sobre o cabeçalho, sem placa.
> Na impressão, um `filter: invert(1)` transforma o traço em preto para não
> sumir no papel. Se um dia a logo mudar para uma versão escura, é preciso
> rever esses dois pontos em `css/styles.css`.

A separação de responsabilidades pedida está em `date-utils.js` (datas),
`store.js` (CRUD), `ui-core.js` + `form.js` + `table.js` (interface) e
`dashboard.js` (gráficos). O `engine.js` é a camada de regra de negócio que
liga as duas pontas.

---

## Persistência

Por padrão, **`localStorage`** do navegador — os dados ficam na máquina e no
navegador onde foram digitados. Faça backup por
**Configurações → Dados → Exportar JSON** com frequência.

São **duas chaves independentes**: `sla_eng_registros_v1` (os períodos, a
medição) e `sla_eng_lista_docs_v1` (a Lista de Documentos da ADF, o escopo
planejado). O backup JSON leva as duas. Um backup gerado antes da Lista de
Documentos não tem o campo `lista_documentos`, e nesse caso a importação
**preserva** a lista atual em vez de apagá-la — um arquivo que nem conhecia o
conceito não deveria poder destruí-lo.

### Importar cadastros

Serve para quem trabalhou no próprio PC trazer os processos para cá. O botão
**Importar** está em **Dados Brutos** e em **Configurações → Dados**.

1. No computador de origem: **Configurações → Dados → Exportar JSON**.
2. Aqui: **Importar**, escolher o arquivo, conferir o resumo e confirmar.

Nada é gravado antes da confirmação. Há dois modos:

| Modo | O que faz |
|---|---|
| **Somar** (padrão) | acrescenta o que falta e não apaga nada |
| **Substituir tudo** | troca a base inteira pelo arquivo (restaurar backup); só com JSON e com confirmação |

No modo **Somar**, cada registro do arquivo é comparado com a base:

| Situação | Resultado |
|---|---|
| Não existe aqui | entra |
| Igual ao daqui | ignorado — importar o mesmo arquivo duas vezes não duplica nada |
| Existe aqui, e o do arquivo é mais recente | atualizado (dá para desmarcar) |
| Existe aqui, e o daqui é mais recente | o daqui fica |
| Mesma rodada cadastrada nos dois lugares | não entra de novo |
| Inválido | não entra, e é listado com o motivo |

**Prefira o JSON.** O CSV também é aceito, mas leva só os registros filtrados na
grade e não leva a Lista de Documentos nem o status de cada documento. Backups
gerados quando o sistema ainda tinha o nome antigo continuam sendo lidos. As
configurações do arquivo (prazos, feriados) só são aplicadas em *Substituir
tudo*.

> Importar preenche a base **deste navegador**. Enquanto o Supabase não estiver
> ativado, cada pessoa que abre o site tem a própria base.

O `Store` usa o padrão *adapter* com API assíncrona, então trocar o backend não
exige mexer na interface. Para migrar para Postgres hospedado, siga as
instruções no topo de `js/supabase-adapter.js` e rode o `supabase-schema.sql`.
O schema replica as regras de negócio como *constraints* e traz duas políticas
de RLS — comece pela **Opção B** (só usuários autenticados) se os dados forem
reais, porque a chave `anon` é pública por natureza.

---

## O modelo: cada registro é um PERÍODO

Esta é a ideia central do sistema, e tudo o mais decorre dela.

> Um registro **não** é uma ida-e-volta do documento. É um **intervalo de
> tempo com um dono**. O campo de responsável não diz “onde o documento está
> agora” — diz **quem esteve com ele durante aquele intervalo**.

Um documento que ficou de 05/10 a 10/10 com o fornecedor vira um registro
`05/10 → 10/10` com responsável **Com Fornecedor**, e esses 5 dias são
creditados ao fornecedor. Simples assim.

Uma cadeia típica é uma sequência de períodos contíguos, onde o fim de um é o
início do próximo:

| Período | Responsável | Vai para |
|---|---|---|
| 01/10 → 05/10 | Com Engenharia | Engenharia: 4 |
| 05/10 → 10/10 | Com Fornecedor | Fornecedor: 5 |
| 10/10 → 14/10 | Com Engenharia | Engenharia: 4 |
| 14/10 → 20/10 | Aguardando Cliente | Cliente: 6 |

Assim o tempo do processo fica coberto sem buracos e sem sobreposição, e cada
dia tem um único responsável.

### Nada é contado até a data de hoje

Um período **sem data final não entra no SLA**. Na grade ele aparece com “—”
em todas as colunas de tempo, e no formulário a prévia avisa. O indicador
reflete apenas intervalos efetivamente registrados — nenhum contador fica
correndo sozinho contra o relógio.

### As fórmulas

```
Duração  = dias (Início do Período → Fim do Período)
Pausa    = dias (Início da Pausa → Fim da Pausa)      [opcional]
Líquido  = Duração − Pausa                            [nunca negativo]
```

O responsável do período recebe o **Líquido**; a pausa vai sempre para o
Cliente:

| Responsável | Engenharia | Fornecedor | Cliente | Bloqueado |
|---|---|---|---|---|
| Com Engenharia | Líquido | 0 | Pausa de cliente | Pausa de bloqueio |
| Com Fornecedor | 0 | Líquido | Pausa de cliente | Pausa de bloqueio |
| Aguardando Cliente | 0 | 0 | Duração − Bloqueado | Pausa de bloqueio |
| Aprovado (Fim do Ciclo) | Líquido | 0 | Pausa de cliente | Pausa de bloqueio |

**Engenharia + Fornecedor + Cliente + Bloqueado é sempre igual à Duração.**
É essa identidade que torna a apuração auditável: nada se perde e nada duplica.

### Bloqueado — o tempo que não é de ninguém

Nem todo tempo parado tem dono. O caso clássico: o fornecedor **A** já
entregou, mas o pacote só pode seguir quando o fornecedor **B** fechar a parte
dele. Na cadeia de A, esse tempo não é da Engenharia (que não podia trabalhar),
não é de A (que já cumpriu) e não é do Cliente (que só aguarda a versão final).

Cada pausa tem um **tipo**, e é ele que decide o destino dos dias:

| Tipo da pausa | Os dias vão para |
|---|---|
| Aguardando o Cliente *(padrão)* | **Cliente** |
| Aguardando outro fornecedor | **Bloqueado** |
| Outro motivo | **Bloqueado** |

> **Não há dupla contagem.** O sistema soma tempo **por cadeia**, não numa
> linha do tempo única — se a Engenharia analisa dois fornecedores em paralelo
> por 5 dias, o dashboard mostra 10 dias-engenharia. O tempo de B já está
> medido na cadeia de B; marcar a cadeia de A como bloqueada é outra medição,
> de outro objeto. O único caminho que geraria duplicação de verdade seria
> creditar esse bloqueio como “Fornecedor” dentro da cadeia de A — e é
> justamente por isso que ele tem balde próprio.

**Consequências de prazo:**

- O **prazo de 7 dias da rodada congela** enquanto o processo está bloqueado —
  não faz sentido cobrar resposta de quem não pode responder. Os dias
  bloqueados empurram a data limite para frente.
- O **prazo de 60 dias do ciclo NÃO congela** — o cliente continua esperando
  na data combinada, seja qual for o motivo interno.

**No gráfico**, “Bloqueado” aparece em **cinza sem matiz**, e a fatia só existe
quando há bloqueio. A ausência de cor é o recado: não é uma série, é tempo sem
dono — a mesma convenção do “Não alocado” das disciplinas.

> **Cuidado de governança:** um balde que significa “culpa de ninguém” é um
> lugar atraente para despejar atraso. Se ele crescer demais, o SLA da
> Engenharia fica bom artificialmente. A justificativa de cada pausa existe
> para isso — e o balde é sempre visível, nunca somado dentro de outro.

“Aprovado” credita à Engenharia porque o período que termina em aprovação é
o da análise final.

### Disciplinas: rastreabilidade dentro da Engenharia

Cada período que credita tempo à Engenharia pode ter esse tempo **rateado entre
as disciplinas internas**. Um período de 10 dias com a Engenharia vira, por
exemplo, 5 dias de MECÂNICA, 2 de ELÉTRICA e 3 de PROCESSOS.

O rateio é editável em **dois lugares, com o mesmo componente**:

1. **No formulário**, junto do período que está sendo cadastrado — é onde o dado
   nasce, com a duração já conhecida.
2. **No dashboard**, clicando na fatia **Engenharia** da rosca (ou no botão
   “Disciplinas”, ou no item de legenda). Ali você vê o consolidado e ainda
   descobre **quais períodos faltam ratear** — que é o trabalho de recuperar o
   histórico.

**Regras:**

- Só existe em períodos com responsável **Com Engenharia** ou **Aprovado**.
  Trocar o responsável para Fornecedor ou Cliente limpa o rateio.
- **Somar mais que o total é erro duro** — inventaria tempo que não existe, e o
  sistema recusa salvar.
- **Somar menos é permitido.** O saldo vira **“Não alocado”**, visível no
  formulário, na grade, no detalhe e como uma barra cinza no gráfico. Foi uma
  decisão deliberada: travar o cadastro de quem ainda não levantou o rateio
  atrapalharia mais do que ajudaria. A lacuna nunca some — ela fica à mostra.
- Os nomes são normalizados em UPPERCASE, então “Mecanica”, “mecânica ” e
  “MECANICA” caem na mesma disciplina.

**De onde vêm os dias não alocados?** Três caminhos levam ao mesmo lugar:
clicar na **barra cinza** do gráfico, o botão **“Ver de onde vêm”** no cartão
Não alocado, ou o filtro **Pendentes** sobre a lista de períodos. Qualquer um
deles reduz a lista aos períodos que ainda precisam de rateio, com destaque
temporário para você não se perder.

**Sobre o gráfico:** o detalhamento usa **barras horizontais ordenadas**, não
uma pizza dentro da pizza. Com 5–8 disciplinas de tamanho parecido, setores
ficam ilegíveis; barras respondem “quem consome meu tempo” de imediato. Série
única, uma cor só (o azul da Engenharia, amarrando com a fatia de origem), e o
saldo não alocado em cinza — ausência de dado, sempre rotulada, nunca só cor.

### As pausas são opcionais — e podem ser várias

O jeito limpo de registrar espera de cliente é um **período próprio** com
responsável “Aguardando Cliente”. Os campos de pausa existem para o caso em
que a espera acontece *no meio* de um período que já tem outro dono. Nesse
caso os dias são descontados do responsável e creditados ao Cliente.

Um mesmo período pode ter **quantas pausas forem necessárias** — o cliente
para, responde, o trabalho segue, e mais adiante ele para de novo. Use
“Adicionar pausa” para cada intervalo. Cada pausa tem suas próprias datas e
sua própria justificativa, e todas somam no tempo do Cliente.

O sistema recusa salvar quando duas pausas **se sobrepõem** (os dias em comum
seriam contados duas vezes) ou quando alguma cai **fora do período**. Pausa
sem data final não é contabilizada, do mesmo jeito que um período em aberto.

> **Compatibilidade:** registros gravados antes desta mudança usavam um único
> par de datas. Eles continuam funcionando sem nenhuma migração — a leitura
> converte o formato antigo em uma pausa só. Ao salvar, o sistema grava a
> lista nova **e** mantém os campos antigos espelhando a primeira pausa, para
> que um backup gerado hoje continue legível por qualquer versão anterior.

### Unidade de contagem

**Dias corridos** por padrão — todos os dias do calendário, incluindo fins de
semana. Em **Configurações** dá para trocar para dias úteis (e, aí sim,
descontar feriados nacionais, Carnaval, Sexta-feira Santa e Corpus Christi
calculados pela Páscoa).

Há também a convenção de ponta:

| Convenção | Mesmo dia | 05/10 → 10/10 |
|------|-----------|-----------|
| **Duração** (padrão) | 0 | 5 |
| **Inclusiva** | 1 | 6 |

### Prazo da rodada — quando responder e quando cobrar

Cada ida-e-volta tem um prazo próprio, em **dias corridos**. O padrão é
**7 dias**, configurável e **separado por fase** (PATEC e ADF têm campos
próprios em Configurações).

**De quem foi o tempo ≠ com quem o documento está.** Essa distinção é o
coração do cálculo, e é fácil de errar:

> Um período **“Com Fornecedor” que termina em 19/03** significa que o
> fornecedor **devolveu** naquele dia. A partir de 19/03 a responsabilidade
> passa a ser da **Engenharia** — e o relógio de 7 dias corre contra nós,
> vencendo em 26/03.

O sistema resolve isso em duas situações:

| Último período da cadeia | Com quem está agora | Desde | Prazo |
|---|---|---|---|
| **Fechado** — “Com Fornecedor”, fim 19/03 | Engenharia | 19/03 (devolução) | 26/03 |
| **Fechado** — “Com Engenharia”, fim 26/03 | Fornecedor | 26/03 (devolução) | 02/04 |
| **Fechado** — “Aguardando Cliente”, fim 19/03 | Engenharia | 19/03 (resposta) | 26/03 |
| **Aberto** — “Com Fornecedor”, início 19/03 | Fornecedor | 19/03 (início) | 26/03 |

Ou seja: **período fechado passa a bola para o outro lado; período aberto
mantém com o dono declarado.** Nos dois casos o prazo é `desde + N dias`.

Espera de cliente em aberto aparece na lista, mas **sem** prazo de rodada — os
7 dias são o acordo entre Engenharia e Fornecedor, não com o cliente.

Isso alimenta o cartão **“Gargalos Atuais — Prazo de Resposta e Cobrança”**:
um gráfico dos processos mais parados (cor por quem está com o documento,
linha tracejada marcando o prazo) e, logo abaixo, a lista de trabalho ordenada
por urgência, com filtros Responder / Cobrar / Atrasados. Clicar em uma barra
ou em uma linha abre o período no formulário.

A coluna **Desde** diz sempre *por que* a responsabilidade é de quem é —
“devolvido por Fornecedor” ou “período em aberto”.

### Na visão ADF o mesmo cartão vira o Controle da Documentação

Em PATEC a pergunta é *“quais processos estão parados”*. Em ADF ela é outra:
*“de tudo o que o fornecedor tem para entregar, o que já veio, em que revisão
está cada um, com quem está, e o que ainda nem foi emitido”*. A última parte
não existe nos registros — só a **Lista de Documentos** responde.

Por isso, na visão **ADF**, o cartão muda de título para
**“Controle da Documentação — Lista de Documentos, Revisão e Prazo”** e a
tabela passa a ter **uma linha por documento da LD**, incluindo os que ainda
não chegaram:

| Coluna | O que traz |
|---|---|
| Documento | numeração e nome; marca **“fora da LD”** quando foi registrado sem constar da lista |
| Revisão | a revisão corrente e quantos períodos já teve — ou a revisão *prevista*, se ainda não foi emitido |
| **Status do documento** | o ciclo de vida, **editável aqui**: Para aprovação / Recusado → Aprovado (com ou sem comentários) → Certificado |
| Com quem está | Engenharia, Fornecedor, Cliente — ou **Não enviado** / **Encerrado** |
| Desde / Prazo / Dias | os mesmos do painel de gargalos, herdados da cadeia |
| Situação | o que fazer, com o atraso em dias |

Acima da tabela, uma **barra de progresso do escopo**: quanto da lista já está
**certificado**. Só isso conta como avanço — um documento em análise na REV 0
não está emitido, está tramitando; um aprovado ainda espera o certificado. O
vazio da barra é exatamente o que falta. Os filtros ganham **Não enviados**,
**Certificando** e **Certificados**.

Documentos não enviados aparecem em texto recessivo e **não são clicáveis** —
não há período para abrir. Os demais levam ao formulário, como sempre.

### Prazo total do ciclo
```
primeiro Início de Período do equipamento na fase + 60 dias corridos
```
Configurável. O sistema alerta quando estoura e o ciclo não está aprovado.

> **Este é o único indicador que ainda olha para a data de hoje**, porque um
> prazo só faz sentido comparado ao presente — é ele que avisa que um processo
> passou do limite. Se você preferir que ele também congele no último período
> registrado, é uma linha em `engine.js` (`calcularCiclos`, variável
> `referencia`). Me avise.

---

## Decisões de modelagem (leia isto)

O cálculo do SLA depende só do próprio registro, mas o sistema ainda agrupa os
períodos em dois escopos — para a linha do tempo, os filtros e o prazo.

### CADEIA — a linha do tempo de um documento

| Fase | Chave |
|------|-------|
| PATEC | `CLIENTE · PROJETO · EQUIPAMENTO · PATEC · FORNECEDOR` |
| ADF | `CLIENTE · PROJETO · EQUIPAMENTO · ADF · FORNECEDOR · TIPO_DOCUMENTO` |

**Por que o fornecedor entra na chave:** em PATEC vários fornecedores concorrem
pelo mesmo equipamento ao mesmo tempo, e cada um tem sua própria linha do tempo.

**Por que o tipo de documento entra em ADF:** folha de dados e desenho
dimensional tramitam em paralelo e têm ciclos de revisão independentes.

A cadeia alimenta a linha do tempo da prévia, a sugestão de responsável, o
gráfico de gargalos e a contagem de processos nos KPIs. Ela **não** entra mais
no cálculo do tempo de cada período — se a chave estiver errada por um erro de
digitação, os SLAs continuam corretos.

### ADF: uma remessa, vários documentos, uma revisão para cada

Em PATEC cada período é um documento só — a proposta de um fornecedor. Em ADF
não: o fornecedor entrega **pacotes**. Uma remessa traz um desenho na REV 2,
uma folha de dados na REV 3 e um plano de pintura na REV 0, tudo na mesma
data. E a remessa seguinte é outro conjunto — as rodadas **não** são certinhas
a cada envio:

| Envio | O que veio |
|---|---|
| 1º | A, B, C |
| 2º | A, D, E |
| 3º | B, C, D, F |

Por isso o formulário de ADF tem uma **lista de documentos da remessa**, cada
linha com sua própria revisão, e ao salvar ele cria **um registro por
documento** — todos com as mesmas datas, o mesmo responsável e as mesmas
pausas.

Isso não é uma conveniência de interface, é o que o modelo exige:

- a cadeia da ADF é `…·FORNECEDOR·TIPO_DOCUMENTO`, ou seja, **cada documento
  tem linha do tempo e sequência de revisões próprias**. Se o fornecedor
  reenviar só o desenho, é só a cadeia do desenho que anda;
- a identidade auditável **Engenharia + Fornecedor + Cliente + Bloqueado =
  Duração** vale por registro. Um registro com três documentos não teria uma
  duração só.

### GRD — o nome da remessa

A **GRD** (Guia de Remessa de Documentos) é o número da entrega. Ela é o
*nome* da remessa: preenchida uma vez no formulário, vale para todos os
documentos daquele envelope.

**Ela entra na identidade da remessa.** Duas guias emitidas no mesmo dia, para
o mesmo equipamento e fornecedor, são duas entregas distintas — sem a GRD na
chave elas se fundiriam numa só e o tempo de uma sumiria. Entregas antigas, sem
GRD, continuam agrupando pelas datas exatamente como antes.

Onde ela aparece:

- **Formulário**, na Identificação, só em ADF (em PATEC não há envelope).
  O campo sugere as GRDs já usadas; o número é do fornecedor, então o sistema
  não chuta o próximo.
- **Dados Brutos**, como etiqueta no início de cada linha de remessa — dá para
  correr o olho pela coluna e achar a guia — e como coluna própria, ordenável.
  Uma remessa sem GRD mostra um *“sem GRD”* discreto: a entrega está correta,
  só não foi identificada.
- **Filtro GRD** na barra de filtros da visão ADF, dependente dos filtros
  acima (a guia é de um fornecedor para um equipamento).
- **Painel de Controle da Documentação**, sob a revisão de cada documento —
  responde “esta revisão veio em qual guia”.
- **CSV**, em coluna própria.

> Desde que a remessa passou a ter nome, **toda** remessa ganha cabeçalho na
> grade, inclusive a de um documento só. Antes elas saíam como linha comum, o
> que economizava um clique mas escondia a identidade de algumas entregas.

### Rodada sem data — o cadastro retroativo da ADF

Em ADF a gestão dos documentos importa mais que o SLA. Para registrar uma
rodada que já passou sem inventar datas, marque **“Cadastrar esta rodada sem
data”** no formulário. A opção não existe em PATEC, onde a data é obrigatória.

A rodada sem data:

- aparece no histórico, na sequência de revisões e na Lista de Documentos;
- conta como **já concluída**: o documento passa para o outro lado;
- **não** entra no SLA, nos prazos, nos alertas nem no gráfico de gargalos, e
  não dá início ao ciclo de 60 dias;
- não tem pausas nem rateio de disciplinas, porque não há duração para dividir.

A posição na linha do tempo vem da **revisão**: ela fica antes da primeira
rodada datada de revisão igual ou maior. Se a data aparecer depois, edite a
rodada, desmarque a opção e preencha — ela passa a contar normalmente.

### O tempo é da REMESSA, não do documento

Um pacote de 3 documentos que ficou 45 dias com a Engenharia consumiu
**45 dias — não 135**. Foi um envelope só, aberto e devolvido de uma vez.

Isso é diferente do caso do PATEC: lá dois fornecedores concorrem em paralelo,
e a Engenharia realmente analisou duas propostas — dois objetos distintos —
então 5 + 5 = 10 dias-engenharia mede carga real. Aqui é o mesmo intervalo,
e somá-lo por documento seria contá-lo várias vezes.

Por isso cada remessa elege **um registro portador do tempo**. Ele entra nas
somas — dashboard, prazo de 60 dias, médias por equipamento, rateio de
disciplinas; os irmãos mantêm os próprios números, porque a pergunta *“quanto
tempo levou a folha de dados?”* continua tendo a resposta 45, mas não somam de
novo.

| Onde | Unidade |
|---|---|
| SLA do dashboard, ciclo de 60 dias, médias, disciplinas | **remessa** (uma vez) |
| Linha do tempo de um documento, revisão, com quem está, prazo da rodada | **documento** |

Na grade, o cabeçalho da remessa traz o número autoritativo —
*“45 dias — SLA da remessa”*. Os documentos do envelope aparecem **todos
iguais**: mesma fonte, mesmo número. Nenhum é “o principal” — eleger um
portador do tempo é detalhe interno da agregação, e transformar isso em
hierarquia visual sugeria que um documento vale mais que os outros. No CSV há
a coluna **`Conta no SLA`** (SIM/NAO) — sem ela, um `SOMA()` no Excel repetiria
o erro que o dashboard deixou de cometer.

### Pausas e edição também são do envelope

Se o cliente parou o processo de 12/08 a 24/08, ele parou o **pacote inteiro**
— não só o desenho em que a pausa foi digitada. Uma pausa lançada em qualquer
documento da remessa **vale para todos**, e a leitura une o que estiver
lançado em cada um (pausas idênticas não são contadas duas vezes). Isso é feito
na leitura, sem reescrever nada: pausas antigas, lançadas num documento só,
passam a valer para o envelope imediatamente.

Pelo mesmo motivo, **editar um documento abre a remessa inteira**: datas,
responsável e pausas são do envelope, e mudá-los em um documento só deixaria
os irmãos com valores diferentes — a ponto de eles deixarem de ser a mesma
remessa. O formulário mostra os N documentos, atualiza todos de uma vez (tudo
ou nada) e ainda aceita acréscimos na mesma tela.

Consequência: em ADF o botão **Excluir** apaga a remessa inteira, listando
tudo na confirmação. Para tirar **um** documento, use a lixeira da linha dele
na aba Dados Brutos.

Em PATEC nada disso se aplica: cada período já é um documento, cada registro é
sua própria remessa, e **nenhum número mudou**.

Cada linha da remessa mostra **em que revisão aquele documento parou e com
quem ele está**, lido das cadeias já registradas — é o que evita lançar a
REV 3 de algo que ainda está na REV 1. Ao digitar o tipo do documento, a
revisão seguinte é sugerida sozinha.

**Documento repetido na mesma remessa é erro duro**, e a remessa é **tudo ou
nada**: se um documento não passar na validação, nenhum é gravado. Meia remessa
salva seria pior que nenhuma — a segunda tentativa duplicaria o que já entrou.

No modo **Atualizar** aparecem **todos os documentos da remessa**, marcados
*“já registrado”* e sem botão de remover (excluir é outra ação). As linhas que
você **acrescentar** viram registros novos no mesmo envelope, herdando datas,
responsável e pausas: é o caminho para “esqueci um documento nesta entrega”. O
rodapé diz exatamente o que vai acontecer — *“3 atualizados, 1 novo”*.

Acrescentar um documento que **já faz parte daquela remessa** é recusado, com o
nome dele na mensagem: seriam dois períodos idênticos na mesma cadeia, tempo
contado em dobro. Pelo mesmo motivo, o seletor da Lista de Documentos não
reoferece os documentos que já vieram naquela entrega.

### CICLO — escopo do prazo de 60 dias

```
CLIENTE · PROJETO · EQUIPAMENTO · FASE
```

O relógio de 60 dias vale para o **equipamento dentro da fase**,
independentemente de fornecedor ou tipo de documento — é o prazo do processo,
não de cada documento. PATEC e ADF têm relógios separados, coerente com a
separação estrita entre as duas frentes.

**Quando o ciclo é considerado encerrado:**

- **PATEC** — basta **uma** proposta chegar a “Aprovado (Fim do Ciclo)”
  (o fornecedor vencedor). Os concorrentes derrotados simplesmente param.
- **ADF** — **todas** as cadeias (todos os tipos de documento) precisam estar
  aprovadas.

Encerrado o ciclo, o cálculo de atraso congela na data de conclusão em vez de
continuar correndo contra hoje.

### Por que o modelo de períodos substituiu o de encadeamento

A primeira versão derivava o tempo do fornecedor por **encadeamento**: olhava a
rodada vizinha na cadeia e media o intervalo entre elas. Isso trazia dois
problemas que o modelo de períodos elimina de vez:

1. O número dependia de um registro que talvez nem existisse ainda, então um
   documento parado com o fornecedor mostrava `0`.
2. Um erro de digitação na identificação (fornecedor grafado diferente, por
   exemplo) quebrava a cadeia e zerava o SLA silenciosamente.

No modelo de períodos **cada registro se basta**: a conta usa só as datas e o
responsável daquela linha. Nenhum registro depende de outro para ter seu tempo
apurado.

### A Lista de Documentos — o escopo combinado da ADF

No início de uma ADF o fornecedor entrega a **Lista de Documentos (LD)**: tudo
o que ele pretende emitir até o fim do processo. A LD é cadastrada antes de
qualquer documento chegar, e é ela que responde à pergunta que os registros
sozinhos não respondem — **o que ainda não foi enviado**.

> **A LD é PLANO; os registros são MEDIÇÃO.** Ela vive em uma chave própria
> (`sla_eng_lista_docs_v1`) e **nenhuma operação sobre ela toca nos registros**:
> cadastrar, corrigir ou apagar documentos da lista não altera um único dia de
> SLA. Só muda o que o painel espera encontrar.

Um documento previsto e ainda não emitido **não é um registro** — não tem
intervalo, não tem responsável, não consome tempo de ninguém. Transformá-lo em
registro exigiria datas falsas, poluiria o ciclo de 60 dias (que começa no
*primeiro recebimento*) e quebraria a identidade do período.

**Onde cadastrar:** botão **“Lista de Documentos”** no cartão de controle da
visão ADF do dashboard, ou pelo próprio formulário (botão “Lista de
Documentos” no bloco da remessa).

O cadastro é por **campos**: numeração, documento, revisão e status, com
<kbd>Enter</kbd> incluindo a linha e devolvendo o cursor ao início — a LD é
digitada em série. Só o nome do documento é obrigatório. Tudo continua
editável depois, direto na tabela.

Para uma LD de 40 linhas há o atalho **“Colar vários de uma vez (do Excel)”**,
recolhido abaixo dos campos. Um documento por linha:

```
NUMERAÇÃO ⇥ NOME ⇥ REV     ← colado direto do Excel
NUMERAÇÃO | NOME
NOME
```

O separador pode ser tabulação, `|` ou `;`. Linhas de cabeçalho de planilha são
descartadas, documentos já presentes são ignorados, e a prévia diz quantos
foram reconhecidos antes de você confirmar.

**O seletor no topo** abre em *Todas as listas* quando não há um pacote óbvio,
para que abrir a LD nunca mostre uma tela vazia tendo dados cadastrados; se
existe uma lista só, ela abre direto.

### O ciclo de vida do documento

É o campo **Status** que registra em que ponto do processo o documento está:

| Status | O que significa | Rodada corre? |
|---|---|---|
| **Para aprovação** | vai e volta nas rodadas normais: a Engenharia comenta, o fornecedor revisa | sim |
| **Recusado** | recusamos e devolvemos para o fornecedor ajustar com base nos comentários | sim |
| **Aprovado** | a Engenharia aprovou; voltou ao **fornecedor para certificar** — o tempo corre para ele | não |
| **Aprovado com comentários** | aprovado, com ajustes simples pendentes; o fornecedor atende e devolve **certificado** | não |
| **Certificado** | a Engenharia aceitou o certificado e emitiu o documento: **fim do processo** | não |
| **Cancelado** | saída lateral: retirado do escopo combinado | não |

**Recusado continua tramitando.** Recusar é devolver para o fornecedor
ajustar — uma rodada como qualquer outra. O status existe para registrar o
*desfecho da última análise*, não para mudar o comportamento do prazo.

**Os dois “aprovado” seguem o mesmo caminho.** Em ambos a Engenharia já
concluiu a análise e a bola está com o fornecedor para tirar o certificado; a
diferença é só se sobraram comentários a atender. Por isso os dois saem do
relógio de 7 dias — não há nova rodada de análise para cobrar — e aparecem
como *“Aguardando certificação há N dias”* (ou *“Atendendo comentários e
certificando”*), com o fornecedor.

> **Aprovação NÃO é um responsável de período.** Isso é o erro que o campo
> *Status* existe para evitar. Marcar “Aprovado (Fim do Ciclo)” no responsável
> de um período de ADF tinha dois efeitos colaterais graves: **desmembrava a
> remessa** (a chave dela inclui o responsável, então o documento aprovado se
> soltava do envelope e os irmãos ficavam soltos na grade) e **jogava todo o
> tempo daquele período na Engenharia**, independentemente de quem realmente
> estava com o documento.
>
> Ciclo de vida é do **documento**; responsável é do **período** e existe para
> medir tempo. Por isso, em ADF, “Aprovado (Fim do Ciclo)” não aparece mais no
> campo de responsável.

**Onde marcar:** direto na coluna *Status do documento* do painel de Controle
da Documentação — é onde o trabalho acontece — ou na Lista de Documentos. Um
documento que ainda não está na Lista é incluído nela automaticamente ao ser
aprovado.

**Situação** é a outra coluna, e o sistema é quem preenche: onde o documento
está agora, lido dos períodos registrados. Status é o que **você declara**;
situação é o que o motor **calcula**. Elas nunca competem.

Um documento **cancelado** sai de todas as contas do escopo (total, não
enviados, % certificado) mas continua listado, riscado: o histórico do que foi
combinado importa. O tempo que ele já consumiu **permanece no SLA** — foi
gasto de verdade.

### O ciclo de 60 dias fecha com CERTIFICADO

Um documento apenas aprovado ainda está com o fornecedor tirando o
certificado — o processo não acabou. Em ADF o ciclo só é dado como concluído
quando **todos** os documentos estão certificados (ou cancelados).

Registros gravados antes desta mudança, com “Aprovado (Fim do Ciclo)” no
responsável, continuam sendo lidos como encerrados — não é preciso reeditar
nada. Eles também voltam a agrupar com seus irmãos de remessa, porque esse
status credita o tempo à Engenharia exatamente como “Com Engenharia”.

**O cruzamento é feito na leitura**, nunca por escrita: para cada documento da
lista o sistema procura a cadeia correspondente e herda dela a revisão
corrente, com quem está e o prazo. O caminho inverso também é coberto — um
documento **registrado que não consta da LD** aparece marcado como
**“fora da LD”**, com um botão para incluí-lo. Nada some do painel por não ter
sido planejado.

### Contagem de “processos” nos KPIs

Os cartões contam **cadeias** (processos), não rodadas — um documento com 4
revisões conta como 1 processo, não 4.

O status considerado é **com quem o documento está agora**, o mesmo critério do
painel de gargalos. Antes eles usavam o responsável do último período — o que
fazia o cartão dizer “Com Engenharia” para um documento que a Engenharia já
tinha devolvido, contradizendo o painel logo abaixo. É a distinção de sempre:
*de quem foi o tempo ≠ com quem está agora*. Um KPI de situação corrente
responde à segunda pergunta.

Já o subtítulo (“N dias acumulados”) é **SLA**, portanto olha só para o
passado. Os dois números do cartão respondem a perguntas diferentes de
propósito: quantos processos estão com cada parte **hoje**, e quantos dias cada
parte **já consumiu**.

---

## Aba 1 — Formulário de Entrada

- Chave **Criar Novo** / **Atualizar Existente**. No modo atualizar, o
  dropdown lista só o que ainda não foi aprovado, com o tempo em aberto ao lado.
- `.trim().toUpperCase()` automático e ao vivo em cliente, projeto,
  equipamento, fornecedor, revisão e tipo de documento — com preservação da
  posição do cursor. **`justificativa_pausa` é a exceção**: mantém a formatação
  original, inclusive quebras de linha.
- **Documentos da Remessa** só aparece quando a fase é **ADF** — e aí o campo
  geral de *Rodada / Revisão* sai de cena, porque em ADF a revisão pertence a
  cada documento. Em PATEC é o oposto: um documento (a proposta), uma revisão.
  O botão **“Da Lista de Documentos”** traz os itens do pacote que ainda não
  estão na remessa, já com a revisão seguinte sugerida — marque o que veio
  nesta entrega.
- **Responsável sugerido por alternância**: se o período anterior da cadeia foi
  “Com Engenharia”, o próximo costuma ser “Com Fornecedor”, e vice-versa. É só
  uma sugestão — as datas **não** definem o responsável, quem define é você. A
  sugestão para de agir assim que você escolhe manualmente.
- **Prévia do Cálculo** na lateral: a duração do período e para quem ela vai,
  prazo do ciclo e a linha do tempo da cadeia, tudo recalculado a cada tecla —
  usando o mesmo motor da gravação, não uma aproximação. Período sem data final
  aparece como “—”, com o aviso de que não entra no SLA.
- Validação cruzada de datas antes de salvar (fim ≥ início, pausa dentro do
  período, etc.).

## Aba 2 — Dados Brutos

Grade com todo o histórico, filtros por cliente, projeto, equipamento,
fornecedor, status e busca livre, mais separação **Todos / PATEC / ADF**. Os
filtros são dependentes: escolher um cliente restringe os projetos oferecidos.

### Em ADF, a grade agrupa por remessa

Uma entrega de 20 documentos produz 20 registros idênticos em tudo menos no
tipo e na revisão. Lidos um a um viram ruído, então a visão **ADF** agrupa por
**remessa** — mesma identificação, mesmas datas, mesmo responsável.

A linha de grupo carrega o que é comum (o período, a duração, quem está com
ele, o prazo do ciclo) e a **relação dos documentos com suas revisões**, que é
a informação nova. Ela responde sozinha, sem expandir; clicar abre os registros
individuais, com as colunas de SLA e as ações de sempre. Há um botão para
expandir ou recolher todas de uma vez, e o agrupamento pode ser desligado no
interruptor ao lado do seletor de fase.

> A remessa é **derivada, não gravada** (a única exceção é a rodada sem data,
> que guarda um `remessa_id` por não ter datas que a identifiquem),
> então registros antigos e registros lançados um a um se agrupam do mesmo
> jeito, sem migração. Remessas de um documento só entram como linha normal —
> não há o que dobrar.

Colunas calculadas: SLA Engenharia, SLA Fornecedor, Cliente, Total e situação
do prazo. **Períodos sem data final aparecem com “—”** em todas as colunas de
tempo: eles não entram no SLA. Linhas de ciclos estourados ganham uma faixa
vermelha à esquerda.

**Ordenação cronológica por padrão.** As rodadas andam em pares — o fornecedor
devolve a REV n, a engenharia comenta a REV n, o fornecedor devolve a REV n+1 —
então a grade abre ordenada por **Início**, do mais antigo para o mais recente,
e a linha do tempo se lê de cima para baixo.

O desempate é **cronológico e acompanha a direção da coluna ordenada** — é isso
que faz a tabela funcionar nos dois sentidos de leitura:

| Ordenação | Topo | Como ler a linha do tempo |
|---|---|---|
| Revisão (ou Início) **crescente** | REV 1 | de **cima para baixo** |
| Revisão (ou Início) **decrescente** | REV 4 | de **baixo para cima** |

Nos dois casos cada “Fim” encosta no “Início” da linha seguinte, sem nenhum par
invertido no meio. Se o desempate fosse fixo em ascendente, a tabela ficaria
coerente em um sentido e quebrada no outro.

Quando dois períodos começam no mesmo dia, quem termina antes vem primeiro na
ordem crescente. O período em aberto (sem data final) é o mais recente daquele
dia, então fica na ponta “mais nova”: embaixo na crescente, em cima na
decrescente.

### Os dois “+” da ADF

Em ADF cada linha tem **duas** ações de acréscimo, e confundi-las custa caro:

| Botão | O que faz |
|---|---|
| **Adicionar documento a esta remessa** | outro documento no **mesmo envelope** — mesmas datas, mesmo responsável, mesmas pausas |
| **Registrar próxima remessa** | a **entrega seguinte** do pacote, com datas novas e a revisão incrementada |

Os dois também estão no cabeçalho do grupo (agindo sobre a remessa inteira) e
no modal de detalhe. Em PATEC não existe envelope, então continua havendo um
único “+”, com o significado de sempre: registrar a próxima rodada.

Ordenação por qualquer coluna, exportação CSV
 (separador `;` e BOM, abre
direto no Excel pt-BR, com colunas de duração e de período em aberto), e três
ações por linha: editar, **registrar próximo período** (copia a identificação e
incrementa a revisão) e excluir. Clicar na linha abre o detalhe completo, com a
decomposição do cálculo.

## Aba 3 — Dashboard Gerencial

Filtros globais no topo (cliente, projeto, equipamento, fornecedor) e visão
**Consolidado / PATEC / ADF**. Tudo reage aos mesmos filtros.

**Cartões:** processos com Engenharia, com Fornecedor, aguardando Cliente e
aprovados; SLA total consumido com composição; e o cartão de prazo — que mostra
ficha detalhada quando há um único ciclo no filtro, ou o resumo
(atrasados / em atenção / concluídos) mais o ciclo mais crítico quando há vários.

Na ficha detalhada, a linha **“Status atual” não aparece em ADF**: o ciclo tem
dezenas de documentos e, a qualquer momento, uns estão com a Engenharia e
outros com o fornecedor — um rótulo único ali seria o status de um documento
arbitrário se passando pelo do processo. Quem responde a isso em ADF é o painel
de Controle da Documentação. Pelo mesmo motivo, “Rodadas no ciclo” vira
**“Remessas no ciclo”**, que é a unidade que o SLA soma.

**Gráficos:**

1. **Rosca** — distribuição do tempo total entre Engenharia, Fornecedor e
   Cliente. A fatia **Engenharia é clicável**: abre o detalhamento por
   disciplina, com o gráfico consolidado, a lista de períodos e o editor de
   rateio.
2. **Barras (ranking) + lista de trabalho** — gargalos atuais, cobrindo
   **Engenharia e Fornecedor**: quanto tempo cada documento está parado desde
   a última devolução, com a linha tracejada do prazo de 7 dias e a tabela de
   quem responder / quem cobrar. Este número é situação corrente, **não SLA**
   — por isso olha para hoje, como os demais indicadores de prazo.
   Em ADF as barras são rotuladas pelo **documento**, não pelo equipamento:
   dezenas de documentos dividem o mesmo equipamento, e o rótulo precisa
   distinguir uma barra da outra. Documentos **aprovados ou certificados ficam
   de fora** do gráfico — não há rodada para destravar, e como a espera pelo
   certificado costuma ser longa eles dominavam o ranking e escondiam os
   gargalos de verdade. Eles continuam na tabela abaixo.

   Um documento **devolvido hoje entra no gráfico com zero dia** — zero dia
   parado não é ausência de processo, é um processo que acabou de chegar e já
   tem prazo correndo. O gráfico e a tabela do cartão leem a mesma lista e não
   podem se contradizer; quando o gráfico está vazio, a mensagem diz **por
   quê** (tudo em certificação, ou nada em andamento).
3. **Barras empilhadas** — tempo médio por equipamento, decomposto por parte.
   **Cada parte tem seu próprio denominador:** a média da Engenharia divide
   pelos períodos em que a Engenharia consumiu tempo, não pelo total de
   períodos do equipamento. Dividir tudo pelo total diluía cada média na
   proporção das rodadas que não eram daquela parte — com 8 períodos de
   Engenharia entre 17, a média saía quase pela metade do valor real.
   O denominador aparece no tooltip, e a barra total é a **soma das médias**
   (quanto dura uma ida-e-volta típica completa), não uma média por período.

4. **Comparativo PATEC × ADF** — aparece só na visão consolidada.

Abaixo dos gráficos vem a tabela **Prazos por Ciclo** (o relógio de 60 dias,
visão tabular dos mesmos números).

### SLA e prazo são coisas diferentes — e só uma olha para hoje

| Indicador | Olha para hoje? | Por quê |
|---|---|---|
| SLA (Engenharia / Fornecedor / Cliente / Bloqueado) | **Não** | Só soma intervalos fechados e registrados |
| Rateio por disciplina | **Não** | É uma partição do SLA |
| Prazo da rodada (7 dias) | **Sim** | Um prazo só significa algo contra o presente |
| Prazo do ciclo (60 dias) | **Sim** | Idem |
| Gargalos atuais | **Sim** | Mede há quanto tempo algo está parado *agora* |

Essa separação é o que faz os números serem auditáveis e, ao mesmo tempo,
acionáveis. Nenhum contador infla o SLA sozinho.

---

## Identidade visual SANDECH

A logo entra em dois lugares: no cabeçalho e no topo da impressão / PDF. O
arquivo é **`assets/SANDECH-iN-Logo.png`** — enquanto ele não existir, o
cabeçalho mostra um fallback tipográfico, sem imagem quebrada.

**A logo atual é traço branco sobre transparência**, desenhada para fundo
escuro. Por isso ela vai **direto sobre o cabeçalho, sem placa**. Na impressão
o fundo é branco e ela sumiria, então um `filter: invert(1)` transforma o traço
em preto — funciona porque a arte é monocromática e tem canal alfa.

> Se a logo um dia mudar para uma versão escura, os dois pontos a revisar em
> `css/styles.css` são: a ausência de placa em `.brand-plate` e o `invert(1)`
> no bloco `@media print`.

### Os tons vieram dos pixels da logo, não de estimativa

As faixas da marca foram amostradas direto da logo SANDECH anterior (a
marca vermelha em faixas). A logo atual é monocromática, então estes tons
seguem sendo a referência de identidade:

| Papel | Hex | Origem |
|---|---|---|
| Faixa mais clara | `#eb3236` | topo do gradiente |
| **Tom principal** | `#c82e32` | meio do gradiente — 5,39:1 no branco |
| Faixa mais escura | `#8e282c` | base do gradiente (tom mais frequente) |
| Wordmark | `#373435` | grafite do texto “sandech” |

Tudo vive em **um único token**, então corrigir o tom é uma linha:

```css
/* css/styles.css */
--sandech-red: #c82e32;   /* tema claro  */
--sandech-red: #ef4d51;   /* tema escuro */
```

O tema escuro usa um passo mais claro **por necessidade**: nenhum tom da logo
alcança 4,5:1 contra a superfície escura (o `#eb3236` para em 4,09:1). O
`#ef4d51` é o passo mais próximo do vermelho real que ainda passa como texto.

### Sobre o arquivo da logo

`SANDECH-iN-Logo.png` é 1024×1024, RGBA: **86,9% transparente**, traço opaco em
`#F7F7F8` (branco). É a marca **iN!** com “Powered by sandech” abaixo.

Ele pesa 1,5 MB para ser exibido a 52 px. Num app local isso é irrelevante,
mas se a plataforma um dia for para a rede, vale gerar uma cópia de ~160 px.

### Onde o vermelho aparece

Filete de gradiente sob o cabeçalho (repete as faixas da logo), sublinhado da
aba ativa, botões primários, anel de foco, acento antes dos títulos de seção e
das legendas de grupo, ícones dos títulos de card, borda superior dos modais e
seleção de texto.

**Onde ele NÃO aparece:** dicas e botões informativos. No cartão “Distribuição
do Tempo Total”, a dica de clique e o botão “Disciplinas” usam tons neutros —
vermelho ali era lido como erro, quando a mensagem só explica que a fatia é
clicável. Vermelho sinaliza marca ou risco, nunca informação corriqueira.

**Nem em botões de confirmação secundários.** “Registrar remessa com estes
documentos” e “Adicionar selecionados” eram vermelho-claro com texto vermelho —
e um botão de confirmar em vermelho sobre vermelho é lido como erro, o oposto
do que ele faz. `.btn--secondary` virou um **sólido neutro com texto branco**
(`--btn-2`, 10,4:1 no claro e 7,2:1 no escuro): continua claramente um botão,
continua subordinado ao primário — que é o vermelho da marca — e não toma
emprestada nenhuma cor das séries dos gráficos.

### Onde o vermelho NÃO aparece — e por quê

**Dentro dos gráficos.** O vermelho da marca fica a ΔE 8–14 do laranja das
séries, abaixo do piso de 15 — uma barra vermelha ao lado de uma laranja seria
lida como dado relacionado. A paleta de dados continua azul / laranja /
verde-água, intocada.

**Duas ressalvas honestas:**

1. O vermelho da marca ficou a **ΔE 1,7 do vermelho de perigo** — na prática, a
   mesma cor. Quem separa os dois agora é o **peso**: a marca só aparece em
   filetes finos e botões de ação, enquanto “Atrasado” virou o único chip com
   preenchimento sólido, em texto branco e sempre com o número de dias ao lado.
   Funciona, mas se você quiser separação total, o caminho é mover o alerta de
   atraso para um bordô bem mais escuro. É uma linha de CSS (`--danger`).
2. As colunas de SLA na grade **não** usam vermelho — usam o azul da série
   Engenharia e o laranja da série Fornecedor, para amarrar número e gráfico.
   Vermelho ali seria lido como erro.

### Sobre as cores dos gráficos

A paleta categórica (azul / laranja / verde-água) não foi escolhida no olho:
ela foi validada contra as superfícies reais da aplicação nos dois temas —
banda de luminosidade, croma mínimo, separação sob protanopia e deuteranopia
(ΔE 9,2 no claro / 9,4 no escuro) e sob visão normal (ΔE 24,0 / 20,9). A cor
segue a **entidade** (Engenharia, Fornecedor, Cliente), nunca o ranking, então
aplicar um filtro não repinta as séries que sobraram.

Todo gráfico traz o valor exato em rótulo direto ou na legenda — o tooltip
complementa, nunca é o único caminho para ler o número.

**Se você trocar `--eng`, `--forn` ou `--cli` no CSS, revalide a paleta.**

---

## Limitações conhecidas

- **Sem multiusuário no modo padrão.** `localStorage` é por navegador e por
  máquina. Duas pessoas digitando em computadores diferentes terão bases
  independentes. Para trabalho em equipe, ative o Supabase.
- **Sem trilha de auditoria.** Guardamos `criado_em` e `atualizado_em`, mas não
  o histórico de quem alterou o quê.
- **Sem autenticação no modo padrão.** Quem abre o arquivo vê tudo.
- **Períodos com buraco ou sobreposição não são detectados.** Se um período
  termina em 10/10 e o seguinte começa em 15/10, os 5 dias no meio simplesmente
  não pertencem a ninguém e somem do SLA. O sistema não avisa. A prática segura
  é encadear os períodos: o fim de um é o início do próximo.
- Períodos sem data final ficam fora do SLA por decisão de projeto. Se muitos
  registros ficarem em aberto, os totais do dashboard subestimam o real —
  confira a coluna “Fim” na grade de tempos em tempos.
