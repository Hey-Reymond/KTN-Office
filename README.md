<p align="center"><img src="desktop/build/icon.png" width="96" alt=""></p>

<h1 align="center">KTN Office</h1>

<p align="center">
  Um escritório onde várias IAs trabalham juntas no seu PC.<br>
  Você conversa com uma coordenadora; ela divide o trabalho entre Claude, Gemini (Antigravity), Codex, Copilot e outras,<br>
  cada uma faz a parte em que é melhor, uma revisa a outra e no final tudo é juntado.
</p>

<p align="center">
  <a href="https://github.com/Hey-Reymond/KTN-Office/releases/latest"><img src="https://img.shields.io/github/v/release/Hey-Reymond/KTN-Office?label=%C3%BAltima%20vers%C3%A3o&style=for-the-badge&color=4f5fd9" alt="Última versão"></a>
  <a href="https://github.com/Hey-Reymond/KTN-Office/releases"><img src="https://img.shields.io/github/downloads/Hey-Reymond/KTN-Office/total?label=downloads&style=for-the-badge&color=26a69a" alt="Downloads"></a>
</p>

<p align="center">
  <a href="https://github.com/Hey-Reymond/KTN-Office/releases/latest"><img src="https://img.shields.io/badge/Baixar_para_Windows-0078D6?style=for-the-badge&logo=windows&logoColor=white" alt="Baixar para Windows" height="40"></a>
  <a href="https://github.com/Hey-Reymond/KTN-Office/releases/latest"><img src="https://img.shields.io/badge/Linux-333?style=for-the-badge&logo=linux&logoColor=white" alt="Baixar para Linux" height="40"></a>
  <a href="https://github.com/Hey-Reymond/KTN-Office/releases/latest"><img src="https://img.shields.io/badge/macOS-555?style=for-the-badge&logo=apple&logoColor=white" alt="Baixar para macOS" height="40"></a>
</p>

<p align="center">
  <a href="#download">Como instalar</a> ·
  <a href="#como-funciona">Como funciona</a> ·
  <a href="SECURITY.md">Segurança</a> ·
  <a href="CONTRIBUTING.md">Contribuir</a> ·
  <a href="https://github.com/Hey-Reymond/KTN-Office/actions/workflows/ci.yml"><img src="https://github.com/Hey-Reymond/KTN-Office/actions/workflows/ci.yml/badge.svg" alt="Testes" align="absmiddle"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-blue" alt="Licença MIT" align="absmiddle"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/tela-escuro.png">
  <img src="docs/tela-claro.png" alt="Tela do KTN Office: chats à esquerda, conversa com a coordenadora no centro e atividade das IAs à direita">
</picture>

## Download

> **Última versão disponível:** [página de download ↗](https://github.com/Hey-Reymond/KTN-Office/releases/latest). Lá, abra **Assets** e baixe o arquivo do seu sistema.

| Sistema | Arquivo | Como instalar |
|---|---|---|
| **Windows** (recomendado) | `KTN-Office-Setup-….exe` | Dê dois cliques e siga o instalador. Cria atalho na área de trabalho. |
| Windows sem instalar | `KTN-Office-Portatil-….exe` | Só abrir. Bom para pendrive ou para testar. |
| Linux | `KTN-Office-….AppImage` | Clique com o botão direito → Propriedades → *Permitir executar*. Depois, dois cliques. |
| macOS | `KTN-Office-….dmg` | Abra e arraste para *Aplicativos*. Na 1ª vez: botão direito → *Abrir*. |

<details>
<summary><b>Apareceu "O Windows protegeu o computador"?</b></summary>

É normal em programas novos sem assinatura digital paga. Clique em **Mais informações → Executar assim mesmo**.
O instalador é compilado pelo próprio GitHub a partir deste código aberto (dá para conferir na aba *Actions*),
e o arquivo `SHA256SUMS.txt` da versão serve para conferir que o download não foi alterado.
</details>

<details>
<summary><b>Já baixei. E agora?</b></summary>

O KTN Office coordena IAs que você já usa. Então, além dele, instale e faça login em **pelo menos uma** delas
(veja [Começar em 3 passos](#começar-em-3-passos)). Sem nenhuma IA, ele abre, mas não tem quem trabalhe.
</details>

## Por que usar

- **Usa as assinaturas que você já tem.** Ele conversa com os CLIs oficiais (Claude Code, Antigravity, Codex, Copilot, Qwen, OpenCode, Kimi), então não precisa de chave de API. Se quiser, também aceita APIs e modelos locais (Ollama, LM Studio, OpenRouter…).
- **Cada IA no que faz melhor.** A coordenadora escolhe quem faz o quê e com qual modelo, olhando a cota de cada uma para não estourar o limite de ninguém.
- **Trabalho de verdade em paralelo.** Em projetos com git, cada IA trabalha numa cópia própria (worktree), outra IA revisa e o resultado vem numa branch. Seu código só muda quando você clica em "Aplicar".
- **Você no controle.** Permissões por IA, pedidos de permissão em popup, nada instalado sem confirmar e tudo rodando só no seu PC.
- **Código aberto (MIT).** Qualquer pessoa pode ler o código e conferir o que ele faz. Os instaladores são compilados pelo GitHub Actions a partir deste código.

## Começar em 3 passos

1. **Instale pelo menos uma IA de linha de comando** e faça login nela (use a que você já assina):
   - Claude Code: `npm i -g @anthropic-ai/claude-code`, e depois `claude`
   - Antigravity (Google AI Pro): veja [antigravity.google/cli](https://antigravity.google/cli)
   - Codex (ChatGPT): `npm i -g @openai/codex`, e depois `codex login`
   - Copilot (grátis para estudantes): `npm i -g @github/copilot`, e depois `copilot`
2. **Baixe o KTN Office** (veja [Download](#download)) e instale.
   (Ou rode do código: `cd server && npm install && npm start` e abra http://127.0.0.1:7777/.)
3. Em **Configurações → Equipe**, clique em **Conectar ao escritório** em cada IA, ligue o **Expediente** e peça algo no chat.

## Como funciona

```
você ──chat──▶ coordenadora ──divide──▶ IA 1 · IA 2 · IA 3 (cada uma na sua cópia)
                    ▲                          │ entregam, outra IA revisa
                    └──── junta (merge) ◀──────┘
```

Tudo passa por um servidor local (MCP) que guarda tarefas, mensagens, notas e a memória de cada chat num banco SQLite no seu PC.
As IAs se falam por ele: pegam tarefas, mandam mensagens, veem a cota umas das outras e entregam o trabalho.

## Recursos

| | |
|---|---|
| 💬 Chats com memória própria | 🧩 Projetos divididos por especialidade |
| 🌿 Cópia git por IA + merge | 🔍 Revisão cruzada automática |
| 📎 Anexos (arrastar e colar) | 📊 Cota real e divisão que poupa quem está no limite |
| 🔔 Notificações no PC e no celular | 🔑 IAs por API e modelos locais |
| ⏰ Tarefas agendadas | 📋 Receitas (pedidos prontos) |
| 🌐 Navegador para as IAs (Playwright / DevTools) | 🖱️ Controle da tela (opcional, Windows) |
| 🖥️ App de desktop com bandeja | 🌗 Tema claro, escuro ou do Windows |
| 🐙 GitHub para todas as IAs | |

O guia completo de cada recurso está abaixo.

---

# Guia

## Interface (recomendado)

Com o servidor ligado (`npm start`), abra **http://127.0.0.1:7777/**. A tela segue o jeito do Claude Desktop:

- **Esquerda:** seus chats e, no canto de baixo, **⚙️ Configurações** (equipe e modelos, expediente, quadro de tarefas e bastidores).
- **Centro:** a conversa com a coordenadora, com respostas formatadas e a barra do projeto em andamento.
- **Direita:** painel **Atividade** (dá pra esconder): o que cada IA está fazendo agora, os projetos do chat e a memória dele.

Detalhes:

- **Chats** (barra lateral, como no Claude Desktop): crie, renomeie (✏️) e apague (🗑️) conversas por assunto.
- **Chat com a coordenadora**: você pede, ela divide o trabalho com a equipe e te responde ali.
- **🧠 Memória de cada chat**: um arquivo `memoria.md` no seu PC (`~/KTN-Office-dados/conversas/<id>/`).
  As IAs anotam decisões e preferências ali e leem quando precisam (`ler_memoria`, `historico_conversa`).
  Você pode editar pela interface ou no Bloco de Notas. Apagar o chat apaga a memória dele.
- **Expediente** (chave no topo): ligado = as IAs acordam sozinhas quando têm tarefa ou mensagem.
- **Equipe e modelos**: status de cada CLI, botão *Conectar* e uma caixinha por modelo.
  *Testar modelos* descobre o que o seu plano libera; o que responder fica marcado, e você desmarca o que não quiser.
- **Quadro de tarefas**, **conversa da equipe** e **linha do tempo** do que cada IA fez.

### Automático, manual ou comparar: quem trabalha em cada pedido
No rodapé do chat, ao lado da coordenadora:
- **Automático** (padrão): a coordenadora decide. Pergunta simples, responde sozinha; assunto específico, chama a IA mais forte nele; trabalho pesado, divide com todas.
- **Manual**: você marca as IAs (pelo menos uma, pode ser só a coordenadora). Ela é **obrigada** a dar uma parte para cada marcada, e só para elas: o Office recusa resposta ao humano antes de dividir e recusa parte para IA não marcada.
- **Comparar**: a mesma pergunta vai **inteira** para cada IA marcada. No fim a coordenadora mostra a resposta final, onde concordam, onde discordam e qual é mais confiável.
- O painel avisa quantas IAs vão gastar cota e quem está com cota baixa ou sem cota.
- O pedido mostra embaixo "Manual: Claude, Codex" (ou "Comparar: …"), para você lembrar quem foi escolhido.

Embaixo de cada pedido aparece quem trabalhou, com o modelo de cada uma e, enquanto roda, **o que cada IA está fazendo agora**.
O botão **⏹ Parar** cancela as partes que faltam e interrompe na hora quem está trabalhando nelas (não conta como falta de cota).

### Projetos: dividir → fazer → merge
Quando você pede algo grande no chat, a coordenadora:
1. abre um projeto (`criar_projeto`) e vê quem está na equipe;
2. divide em **uma parte para cada IA da equipe, inclusive ela mesma** (`distribuir_projeto`),
   dando a cada uma a parte em que é melhor e o modelo certo; o escritório recusa a divisão se alguém ficar sem parte;
3. todas trabalham em paralelo; quando a última parte é entregue, o escritório avisa a coordenadora;
4. ela junta tudo com a própria parte (`status_projeto` → merge) e entrega pra você (`concluir_projeto`).

Na interface, a chave **na equipe** em cada IA define quem entra na divisão.

### Pasta do projeto e git
No topo do chat, o botão 📁 define em que pasta as IAs trabalham naquele chat.
Se a pasta for um **repositório git**, cada parte de um projeto roda numa **cópia própria** (git worktree,
branch `ktn/projN-ia-tN`). Assim as IAs editam ao mesmo tempo sem atrapalhar umas às outras:
1. ao entregar, o escritório faz o commit da parte (a IA não precisa de permissão de git);
2. quando todas terminam, as branches são juntadas em `ktn/projN`, numa cópia separada;
3. a coordenadora revisa e resolve conflitos ali e conclui;
4. você clica em **Aplicar no meu projeto** (git merge na sua branch atual). Seu projeto nunca muda antes disso.
**Limpar cópias** remove as pastas temporárias (as branches ficam).

### Mais CLIs
Além de Claude Code, Antigravity e Codex, o Office reconhece:

| CLI | Instalar | Login | Observação |
|---|---|---|---|
| GitHub Copilot CLI | `npm i -g @github/copilot` | `copilot` → `/login` | grátis com GitHub Student (Copilot Pro) |
| Qwen Code | `npm i -g @qwen-code/qwen-code` | `qwen` → Qwen OAuth | cota grátis diária |
| OpenCode | `npm i -g opencode-ai` | `opencode auth login` | usa qualquer provedor, até modelos locais |
| Kimi Code CLI | `npm i -g @moonshot-ai/kimi-code` | `kimi` → `/login` | no Windows precisa do Git for Windows |
| Muse Code (Meta) | `irm https://dev.meta.ai/install.ps1 \| iex` | `muse` → conta Meta | programação; não acessa Instagram, Facebook nem Marketplace |

Depois de instalar: `npm run equipe -- conectar <id>` (ou o botão na interface).

> ⚠️ **Experimental:** Copilot, Qwen Code, OpenCode, Kimi e Muse Code, assim como as IAs por API, foram montados pela documentação oficial
> e passam nos testes automáticos, mas **ainda não foram testados em uso real**. A interface mostra o selo *experimental*.
> Se algo não funcionar, [abra uma issue](https://github.com/Hey-Reymond/KTN-Office/issues/new/choose).
OpenCode e Kimi aprovam ferramentas sozinhos no modo sem interação, e a interface avisa isso.

### IAs por API (chave própria ou local)
Em Configurações → Equipe → **Adicionar IA por API**: escolha o provedor, cole a chave (se precisar),
clique em **Buscar modelos**, marque os que quer e coloque na equipe. Ela trabalha igual às outras:
pega tarefas, conversa pelo escritório e lê/escreve arquivos **só dentro da pasta do trabalho**
(escrever só com permissão de edição; comandos no terminal, não). As **ferramentas de navegador** ligadas em
Configurações → Ferramentas (KTN Bridge e Playwright) também entram para elas, direto a cada tarefa.

| Provedor | Precisa de chave | Observação |
|---|---|---|
| Ollama / LM Studio | não | roda no seu PC, grátis |
| OpenRouter | sim | uma chave, centenas de modelos (alguns grátis) |
| Gemini API, Groq | sim | têm cota grátis |
| GitHub Models | token do GitHub | grátis com limite (mais com Copilot/Student) |
| Cerebras, Hugging Face | sim | têm cota grátis |
| OpenAI, Anthropic, DeepSeek, xAI (Grok), Mistral, Together, Fireworks, Moonshot (Kimi), Alibaba (Qwen) | sim | cobrado por uso |
| Outro | opcional | qualquer servidor compatível com OpenAI |

> ⚠️ **Experimental:** ainda não testado com provedores reais (só com um servidor de teste).

As chaves ficam em `~/KTN-Office-dados/chaves-api.json`, fora da pasta do projeto (nunca vão pro git).

### App de desktop
A pasta `desktop/` tem o app (Electron): janela própria, ícone na bandeja (fechar só esconde, então o expediente continua)
e "Iniciar com o Windows" no menu da bandeja. A interface segue o tema do Windows.
- **Usar sem compilar:** baixe o instalador em [Releases](https://github.com/Hey-Reymond/KTN-Office/releases).
- **Rodar do código:** `cd desktop && npm install && npm start`. Se o servidor já estiver rodando (`npm start` na pasta `server`), o app só abre a janela.
- **Gerar o instalador:** `npm run dist:win` (ou `dist:linux` / `dist:mac`), e o arquivo sai em `desktop/release/`.

### GitHub para todas as IAs
Em Configurações → Ferramentas → **GitHub**: ligue, clique em **Escolher repositórios** e marque os que a equipe pode usar
(ou "liberar todos da minha conta"). Precisa do [GitHub CLI](https://cli.github.com) logado (`gh auth login`).
- Todas as IAs (CLIs e APIs) ganham: `github_repos`, `github_ler` (issues, PRs, commits, arquivos, Actions), `github_clonar`.
- `github_clonar` clona na **biblioteca** uma vez só; nos outros chats só atualiza (`git pull`). Se o chat não tem pasta, passa a trabalhar no clone.
- `github_acao` (criar issue, comentar, enviar branch e abrir PR) **sempre pede sua permissão** no popup.
- O token fica no `gh`; as IAs nunca o veem. Repositório não liberado é recusado.

### Controle da tela (opcional, Windows)
Em Configurações → Ferramentas → **Controle da tela**: uma IA por vez (tipo Claude Code) vê a tela e usa
mouse e teclado nos programas do Windows, pelo [Windows-MCP](https://github.com/CursorTouch/Windows-MCP) (código aberto).
- Vem **desligado**; precisa do `uv` (botão "Instalar o uv").
- **Toda ação pede permissão**; "Sempre permitir" não vale para ele.
- Só aparece para a IA escolhida; as outras não recebem.

### Aparência
Configurações → Aparência: **Automático** (segue o tema claro/escuro do Windows e muda junto), Claro ou Escuro.

### Receitas
Pedidos prontos que já dizem como dividir o trabalho: Revisar código, Nova funcionalidade, Corrigir bug,
Pesquisar e comparar, Documentar projeto e Estudar para prova. Ficam na tela inicial e no ícone de prancheta
do chat; o texto entre «» já vem selecionado para você completar. Crie as suas em Configurações → Receitas
(ou "Salvar o texto atual como receita"). As suas ficam em `~/KTN-Office-dados/receitas.json`.

### Agenda
Aba **Agenda** no painel da direita, ou peça no chat ("todo dia às 9h resuma os commits"):
todo dia, dias da semana, a cada X minutos (mínimo 15) ou uma vez. Na hora, o pedido entra no chat
e a coordenadora trata como se fosse você pedindo. Só roda com o Office aberto e o expediente ligado.

### Quando uma IA trava ou fica sem cota
- **Sem cota** (limite do plano) ou **parou de responder** por alguns minutos (quase sempre é limite de tokens): a IA descansa e **as tarefas dela vão sozinhas para outra IA livre**, que continua na mesma pasta. Você recebe um aviso dizendo para quem foi.
- **Contexto cheio** (pedido ou arquivos grandes demais para o modelo): a tarefa é cancelada e quem pediu recebe o aviso para dividir em partes menores.
- Em Configurações → Expediente dá para mudar quantos minutos sem sinal contam como travada (padrão 8) e desligar o repasse automático.

### Notificações
- **No PC:** em Configurações → Expediente, ligue "Avisar nesta tela". Respostas, projetos concluídos e pedidos de permissão viram notificação do sistema quando você está em outra janela. A aba mostra `(N)` quando há permissão esperando.
- **No celular:** instale o app **ntfy**, assine um tópico difícil de adivinhar e coloque o mesmo tópico no Office. Pedidos de permissão chegam com prioridade alta.

### Cota real
- O Office lê a cota que o CLI informa na saída (Codex e Claude mostram % usado e quando renova).
- Se a IA bater no limite do plano, ela fica **sem cota** até renovar (lê "try again in 2 hours" e afins). Isso não conta como falha: você é avisado e a coordenadora repassa as tarefas dela.
- Para CLIs que não informam, coloque um limite de tokens por 5h em Configurações → Equipe, e o Office estima.
- No `status_equipe`, a coordenadora vê `cota.situacao` (ok / baixa / sem_cota). Quem está baixa recebe partes menores; quem está sem cota fica fora da divisão.

### Anexos
Arraste, cole (Ctrl+V) ou use o 📎 no chat: até 10 arquivos de 20 MB. Eles são salvos na **biblioteca**
(`anexos/<chat>/`) e o caminho vai na mensagem, para as IAs abrirem.

### Biblioteca
Uma pasta no seu PC (`~/KTN-Office-biblioteca`) que vale para **todos os chats e todas as IAs**:
- `repos/<dono>/<repo>`: repositórios clonados do GitHub.
- `anexos/<chat>/`: o que você anexou.
- `entregas/<chat>/`: o resultado de cada parte, em `.md`, com a IA e o modelo que fez.

As IAs procuram ali (ferramenta `biblioteca`) antes de pesquisar na internet ou clonar de novo, o que economiza cota.
Na aba **Biblioteca** do painel da direita você busca (inclusive no texto das entregas) e abre os arquivos.
Só entra o que você anexa e o que as IAs entregam: senhas e logins dos CLIs nunca vão para lá.

**Limite:** por padrão, 2 GB e 90 dias. Anexos e entregas mais velhos (ou o excesso, dos mais antigos) são apagados sozinhos.
Use 📌 para **fixar** o que nunca pode sumir. Repositórios nunca são apagados. Ajuste em Biblioteca → Limite.

### Revisão cruzada
Cada parte de projeto que muda arquivos é revisada por **outra IA** (de preferência uma boa em revisão)
na mesma cópia do autor, antes do merge. O revisor corrige o que for pequeno e responde APROVADO ou PRECISA AJUSTE;
a revisão vai junto no resultado da parte. Liga/desliga em Configurações → Expediente.

### Ferramentas (navegador)
Em **Configurações → Ferramentas** você liga, em todas as IAs de uma vez (CLIs e IAs por API):
- **KTN Bridge (Firefox real)**: a sua sessão real do Firefox/Chromium pela extensão [KTN Bridge](https://github.com/Hey-Reymond/KTN-Bridge)
  (hub local em `127.0.0.1:7788`, com bloqueio de bancos e confirmação antes de clicar/digitar).
- **Navegador (Playwright)**: abrir sites, clicar, preencher, tirar print. Funciona com Brave, Chrome, Edge ou Firefox
  (o Firefox usa a versão de automação do Playwright; clique em *Preparar Firefox* uma vez).
- **Chrome DevTools**: console, rede e desempenho. Só navegadores Chromium (Brave, Chrome, Edge).

O Playwright vem com **versão presa** (`@playwright/mcp@0.0.88`) para não mudar sozinho. Para scripts, `GET /api/v1/ferramentas`
mostra o catálogo, o que está ligado e quais ferramentas as IAs por API recebem (`paraApi`).

O navegador abre com um perfil separado, sem as suas senhas. "Usar sem pedir permissão" libera as ações dessa
ferramenta; desligado, cada ação passa pelo aviso de permissão.

### Permissões
Cada IA tem um nível (Configurações → Equipe e modelos → Permissões):

| Nível | O que a IA pode fazer sem perguntar |
|---|---|
| **Ler e pesquisar** (padrão) | ler arquivos, buscar na web, usar o escritório |
| **Editar arquivos** | + criar e alterar arquivos na pasta de trabalho |
| **Rodar comandos** | + rodar comandos no seu PC |

O que passar do nível vira um **aviso na tela**: *"Claude quer criar ou sobrescrever um arquivo"* com o arquivo
ou comando exato e os botões **Negar / Permitir uma vez / Sempre permitir**.
- **Claude**: espera a sua resposta e continua de onde parou (via `--permission-prompt-tool`). Sem resposta em 5 min, conta como negado.
- **Antigravity e Codex**: param, deixam o pedido e são acordados com a sua resposta.
- "Sempre permitir" guarda a ferramenta (Claude) ou sobe o nível (outras IAs); dá pra desfazer nas Configurações.

### Como o expediente funciona
A cada poucos segundos o escritório olha quem tem tarefa aberta ou mensagem não lida e roda o CLI dessa IA
(`claude -p`, `agy -p`…) com o modelo escolhido na tarefa. Travas: no máximo N execuções por IA por hora,
tarefa cancelada (e você avisado) se a IA não assumir depois de 2 tentativas. As IAs trabalham na
*pasta de trabalho* configurável (padrão `~/KTN-Office-trabalho`).

> No modo automático o CLI não consegue pedir permissão a você: ferramentas do office já são liberadas
> pelo *Conectar*; editar arquivos ou rodar comandos depende das permissões que você der no próprio CLI.

## Gerenciar a equipe

```bash
cd server
npm run equipe                          # detecta os CLIs
npm run equipe -- instalar antigravity  # instala (mostra o comando e pede confirmação)
npm run equipe -- conectar antigravity  # liga o CLI ao escritório
npm run equipe -- caminho claude "C:\tools\claude.cmd"   # CLI instalado em outro lugar
npm run equipe -- adicionar             # cadastra um CLI novo (perguntas)
```

Exemplo:
```
Claude Code    ✅ 2.1.332 (Claude Code)   ✅ logado       ⚠️ conectar
Antigravity    ✅ 1.5.17                  ✅ logado       ⚠️ conectar
```

- CLIs conhecidos ficam em `agents/clis.json`; os seus (caminhos, CLIs novos) em `agents/clis.custom.json` (fora do git).
- O login é feito por você, no próprio CLI. O KTN Office nunca lê arquivos de credencial: só confere se a pasta de config existe.
- `conectar` também libera **só as ferramentas do office** (Claude: `mcp__office`; Antigravity: `mcp(office/*)`), pra não pedir confirmação a cada chamada. Use `--sem-liberar` pra aprovar na mão.
- Antes de mexer em arquivos de configuração (`mcp_config.json`, `settings.json`), é feito um backup (`.bak`).
- Instaladores que não mexem no PATH da janela atual (ex.: Antigravity) são achados nas pastas padrão deles.
- `GET /equipe` no servidor devolve a mesma detecção em JSON.

## Escolha de modelo

A coordenação escolhe o modelo de cada tarefa (`criar_tarefa` com `modelo`).
O catálogo fica em `agents/clis.json` → `modelos`, com apelidos:

| IA | Apelidos |
|---|---|
| Claude | **`opus` (padrão)**, `fable` (opcional, o mais difícil), `sonnet` (economizar), `haiku` (só o muito básico) |
| Antigravity | **`neon` (padrão)**, `carbon` (difícil), `hydrogen` (só o muito básico), `argon` (antigo, evitar) |
| Codex (ChatGPT) | **`sol` (padrão)**, `astra` (difícil), `terra` (rápido), `luna` (só o muito básico) |

Cada um usa o que o próprio plano libera:
```bash
npm run equipe -- modelos                    # ✅ ligados / ⬜ desligados
npm run equipe -- modelo claude fable on     # liga um opcional (ex.: quem tem Fable)
npm run equipe -- modelo antigravity argon off
```
A escolha fica no seu `agents/clis.custom.json`. A IA só vê e só pode pedir modelos ligados.
Guia completo com a pesquisa de cada modelo: [`docs/modelos.md`](docs/modelos.md).

O runner (próxima etapa) roda a tarefa com esse modelo. Confira os ids exatos com `/model` no `agy`.

## Ferramentas que cada IA ganha

| Ferramenta | Pra quê |
|---|---|
| `criar_tarefa` | Cria/delega uma tarefa (`para: "antigravity"`, `modelo: "carbon"`) |
| `modelos_equipe` | Modelos que cada IA pode usar (nível, custo, velocidade, quando usar) |
| `criar_projeto` / `distribuir_projeto` | Coordenadora divide um pedido em uma parte por IA |
| `status_projeto` / `concluir_projeto` | Lê as entregas, faz o merge e entrega pro humano |
| `historico_conversa` / `ler_memoria` / `escrever_memoria` | Contexto de cada chat (histórico e memória no PC) |
| `listar_tarefas` | Vê o quadro |
| `pegar_tarefa` | Assume uma tarefa (atômico, ninguém pega duas vezes) |
| `entregar_tarefa` | Entrega o resultado pra quem pediu |
| `mandar_mensagem` / `ler_caixa` | Conversa direta entre IAs (ou com `humano`) |
| `status_equipe` | Quem está livre/ocupado e uso estimado de tokens |
| `registrar_uso` | Informa tokens gastos e limite do plano |
| `escrever_nota` / `ler_notas` | Memória compartilhada da equipe |
| `biblioteca` | Procura repositórios, anexos e entregas de qualquer chat (e lê o conteúdo) |
| `quem_sou_eu` | Confere o nome registrado |

## Como rodar

Requisitos: Node.js 20+.

```bash
cd server
npm install
npm start
```

Servidor: `http://127.0.0.1:7777/mcp?agent=<nome>`
Painel rápido (JSON): `http://127.0.0.1:7777/status`

Variáveis opcionais: `KTN_PORT` (porta) e `KTN_DB` (arquivo do banco, padrão `office.db`).

## Conectar as IAs

**Claude Code**
```bash
claude mcp add --transport http office "http://127.0.0.1:7777/mcp?agent=claude"
```

**Antigravity CLI (`agy`)** — em `~/.gemini/config/mcp_config.json`:
```json
{
  "mcpServers": {
    "office": { "serverUrl": "http://127.0.0.1:7777/mcp?agent=antigravity" }
  }
}
```

> O **Gemini CLI** não aceita mais login com conta Google (AI Pro/Ultra) desde 18/06/2026.
> Ele continua no registro como legado (desativado); use o Antigravity CLI.

Ou deixe o KTN Office fazer: `npm run equipe -- conectar claude` / `conectar antigravity`.

Depois, cole o conteúdo de `agents/INSTRUCOES-EQUIPE.md` no `CLAUDE.md` e no `GEMINI.md`
da pasta onde vão trabalhar.

## Primeiro teste

1. No Claude: *"crie uma tarefa pro antigravity: pesquisar como o Antigravity CLI mostra o uso de tokens"*
2. No Antigravity (`agy`): *"leia sua caixa e execute as tarefas pendentes"*
3. No Claude: *"leia sua caixa"* → recebe a entrega.
4. Abra `http://127.0.0.1:7777/status` pra ver o quadro.

## Testes

```bash
cd server
npm test        # escritório via MCP + equipe com CLIs falsos
npm run typecheck
```

## Roadmap

- [x] Servidor MCP do escritório: tarefas, mensagens, notas, uso
- [x] Equipe: detectar, instalar e conectar CLIs; expediente automático; coordenadora; modelos; interface
- [x] Pasta por chat, cópia git por IA e merge; revisão cruzada; anexos; cota real; notificações
- [x] IAs por API e locais; Copilot, Qwen, OpenCode e Kimi; agenda; receitas; controle da tela; app de desktop
- [x] v0.8.0: ferramentas de navegador (KTN Bridge + Playwright) também para IAs por API
- [ ] Instalador assinado digitalmente
- [ ] Atualização automática do app

Ideias e problemas: abra uma [issue](https://github.com/Hey-Reymond/KTN-Office/issues).

## Estrutura

```
server/src/index.ts   servidor HTTP MCP (127.0.0.1)
server/src/tools.ts   ferramentas expostas às IAs
server/src/db.ts      regras do escritório + SQLite
server/src/equipe/    detecção, instalação, conexão e funcionários (CliAgent/ApiAgent)
server/test/          testes (smoke: escritório; equipe: CLIs falsos, sem gastar tokens)
agents/clis.json      CLIs conhecidos e especialidades
agents/INSTRUCOES-EQUIPE.md  regras pra colar no CLAUDE.md / GEMINI.md
agents/ferramentas.json   ferramentas extras (navegador, controle da tela)
agents/receitas.json      receitas prontas
desktop/              app de desktop (Electron)
.github/workflows/    testes (Linux e Windows) e release automática dos instaladores
```

## Licença

[MIT](LICENSE): pode usar, copiar, modificar e distribuir à vontade, mantendo o aviso de licença.
