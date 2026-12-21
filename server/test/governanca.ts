/**
 * Testes de governança genérica do KTN Office (Fases 2, 3 e 4):
 * - Workspace (schemas, recusa de segredo literal, cofre, raízes de pasta, perfil e contas)
 * - Modo coordenador (supervisor + estagiário, 1 nível, limite de frentes, revisão cruzada, selos de detecção e fallback)
 * - Segurança (token de agente, política verde/amarelo/vermelho, trava vermelhoNuncaSempre, auditoria JSONL em disco, Parar tudo)
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { iniciarOffice } from "../src/index.js";
import { LogAuditoria } from "../src/politica/auditoria.js";
import { carregarWorkspace, validarCaminhoRaiz } from "../src/workspace/carregar.js";
import { CofreMemoria, resolverSegredo, validarSemSegredos } from "../src/workspace/segredos.js";

const tmp = mkdtempSync(path.join(tmpdir(), "ktn-office-gov-"));
const dirConfig = path.join(tmp, "config");
const dirTrabalho = path.join(tmp, "trabalho");
const dirDados = path.join(tmp, "dados");
const dirBiblioteca = path.join(tmp, "biblioteca");
mkdirSync(dirConfig, { recursive: true });
mkdirSync(dirTrabalho, { recursive: true });
mkdirSync(dirDados, { recursive: true });
mkdirSync(dirBiblioteca, { recursive: true });

writeFileSync(
  path.join(dirConfig, "workspace.json"),
  JSON.stringify(
    {
      versao: 1,
      nome: "workspace-teste",
      pastas: { trabalho: dirTrabalho, dados: dirDados, biblioteca: dirBiblioteca },
      usuario: {
        nome: "Pessoa Teste",
        comoChamar: "Tester",
        idioma: "pt-BR",
        fuso: "America/Sao_Paulo",
        tom: "direto e curto",
        formato: "tópicos curtos",
        horarioBoletim: "08:00",
      },
      conectores: {
        gmail: { tipo: "google-oauth", conta: "teste@exemplo.com", token: "secret://gmail-oauth", camada: 1 },
      },
      caixas: ["contato@", "suporte@"],
    },
    null,
    2,
  ),
);

writeFileSync(
  path.join(dirConfig, "agents.yaml"),
  `versao: 1
supervisor:
  ia: claude
  modelo: opus
  canal: { conversa: cli, segundoPlano: api }
  tambemExecuta: true
estagiarios:
  codex:
    canal: { pedido: cli, rotina: api }
    forte: [codigo-web, revisao]
    conectado: true
maxFrentes: 3
revisaoCruzadaObrigatoria: true
niveis:
  claude: { basico: haiku, economico: sonnet, padrao: opus, dificil: fable }
  codex:  { basico: luna,  economico: terra,  padrao: sol,  dificil: astra }
perfis:
  orquestrador:
    pode: ["office.*"]
  secretario:
    pode: ["api.gmail.ler", "api.gmail.rascunho", "api.gmail.enviar"]
  pesquisador:
    pode: ["browser_sandbox.*"]
    semAcessoA: ["api.*", "browser_real.*"]
  operador:
    pode: ["browser_real.*"]
    dominios: ["example.com"]
`,
);

writeFileSync(
  path.join(dirConfig, "permissions.json"),
  JSON.stringify(
    {
      versao: 1,
      padrao: "vermelho",
      regras: [
        { ferramenta: "browser_sandbox.*", nivel: "verde" },
        { ferramenta: "api.*.ler*", nivel: "verde" },
        { ferramenta: "api.gmail.rascunho", nivel: "amarelo" },
        { ferramenta: "api.gmail.enviar", nivel: "vermelho" },
        { ferramenta: "browser_real.digitar", nivel: "amarelo", seEnviar: "vermelho" },
        { ferramenta: "browser_real.clicar", nivel: "vermelho" },
      ],
      travas: {
        vermelhoNuncaSempre: true,
        conteudoExternoBloqueiaAutoAprovacao: true,
        dominiosProtegidos: "lista-padrao-do-bridge",
      },
    },
    null,
    2,
  ),
);

writeFileSync(
  path.join(dirConfig, "accounts.yaml"),
  `versao: 1
emails:
  - endereco: contato@exemplo.com
    serve_para: primeiro contato
telefones:
  - numero: "+55 00 00000-0000"
    tipo: whatsapp-business
    serve_para: atendimento
    canal_do_jarvis: nao
contas:
  - servico: github
    usuario: "@exemplo"
    serve_para: repos
    login: secret://github-token
`,
);

const srv = await iniciarOffice({
  porta: 0,
  arquivoDb: path.join(tmp, "office.db"),
  workspaceDir: dirConfig,
  exigirTokenAgente: true,
  iniciarRunner: false,
});

const BASE = `http://127.0.0.1:${srv.porta}`;
async function reqJson(rota: string, corpo?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(BASE + rota, {
    method: corpo === undefined ? "GET" : "POST",
    headers: { ...(corpo !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  return { status: r.status, body: await r.json() };
}

try {
  // ===== FASE 2: Config, recusa de segredos, cofre e raízes =====
  assert.throws(
    () => validarSemSegredos({ token: "sk-ant-1234567890abcdefghijklmnop" }),
    /Segredo recusado/,
    "chave literal no JSON deve ser recusada",
  );
  assert.throws(
    () => validarSemSegredos({ contas: [{ login: "minha-senha-123" }] }),
    /Segredo recusado/,
    "campo sensível sem secret:// deve ser recusado",
  );
  // Pasta com segredo literal no workspace.json é recusada ao carregar
  const dirConfigVazado = path.join(tmp, "config-vazado");
  mkdirSync(dirConfigVazado, { recursive: true });
  writeFileSync(
    path.join(dirConfigVazado, "workspace.json"),
    JSON.stringify({
      versao: 1,
      nome: "vazado",
      pastas: { trabalho: dirTrabalho, dados: dirDados, biblioteca: dirBiblioteca },
      conectores: { claude: { tipo: "http", base: "https://api.anthropic.com", token: "sk-ant-9999999999999999999999" } },
    }),
  );
  assert.throws(() => carregarWorkspace(dirConfigVazado), /Segredo recusado/);

  // Cofre resolve secret://
  const cofre = new CofreMemoria({ "gmail-oauth": "token-de-teste-no-cofre" });
  assert.equal(resolverSegredo("secret://gmail-oauth", cofre), "token-de-teste-no-cofre");

  // Raízes de pasta: dentro OK, fora ou traversal bloqueado
  const okPath = validarCaminhoRaiz(srv.governanca.workspace!.workspace.pastas, path.join(dirTrabalho, "projeto-a", "index.ts"), "escrever");
  assert.ok(okPath.startsWith(dirTrabalho));
  assert.throws(
    () => validarCaminhoRaiz(srv.governanca.workspace!.workspace.pastas, "/etc/passwd", "escrever"),
    /fora das pastas permitidas/,
  );
  assert.throws(
    () => validarCaminhoRaiz(srv.governanca.workspace!.workspace.pastas, path.join(dirTrabalho, "..", "..", "fora.txt"), "escrever"),
    /fora das pastas permitidas/,
  );

  // API de Perfil e Contas (recusa segredo em Contas!)
  const perfilRes = await reqJson(
    "/api/v1/workspace/usuario",
    { nome: "Usuario Teste", comoChamar: "Chefe", idioma: "pt-BR", fuso: "America/Sao_Paulo", tom: "direto", formato: "tópicos", horarioBoletim: "08:00" },
    { "X-KTN": "1" },
  );
  assert.equal(perfilRes.status, 200);
  assert.equal(perfilRes.body.usuario.comoChamar, "Chefe");

  const contaVazada = await reqJson(
    "/api/v1/workspace/contas",
    { versao: 1, emails: [], telefones: [], contas: [{ servico: "x", serve_para: "teste", login: "senha-em-texto" }] },
    { "X-KTN": "1" },
  );
  assert.equal(contaVazada.status, 403);

  // ===== FASE 3: Supervisor + 1 estagiário (Codex), frentes, revisão cruzada e selos =====
  srv.governanca.selos.definirDeteccaoSimulada([
    { id: "claude", nome: "Claude Code", instalado: true, caminho: "/usr/bin/claude", versao: "2.0", login: "provavel", office: "conectado", podeInstalar: true, problemas: [] },
    { id: "codex", nome: "Codex CLI", instalado: true, caminho: "/usr/bin/codex", versao: "1.0", login: "provavel", office: "conectado", podeInstalar: true, problemas: [] },
    { id: "ollama", nome: "Ollama", instalado: true, caminho: "http://127.0.0.1:11434/v1", versao: "API", login: "provavel", office: "conectado", podeInstalar: false, api: true, problemas: [] },
  ]);
  const selosRes = await reqJson("/api/v1/selos?apenasConectadas=1&semLocais=1&atualizar=1");
  assert.equal(selosRes.status, 200);
  assert.equal(selosRes.body.selos.length, 2, "apenas supervisor (claude) e estagiário conectado (codex)");
  assert.equal(selosRes.body.selos[0].id, "claude");
  assert.equal(selosRes.body.selos[0].papel, "supervisor");
  assert.equal(selosRes.body.selos[0].estado, "verificado");
  assert.equal(selosRes.body.selos[1].id, "codex");
  assert.equal(selosRes.body.selos[1].estado, "verificado");

  // Estagiário não pode abrir frente (trava: só 1 nível)
  const estAbre = await reqJson(
    "/api/v1/frentes/abrir",
    { quemChama: "codex", frentes: [{ titulo: "Subfrente", resumoSupervisor: "não permitido" }] },
    { "X-KTN": "1" },
  );
  assert.equal(estAbre.status, 400);
  assert.match(estAbre.body.erro, /Apenas o supervisor/);

  // Supervisor abre 2 frentes (uma no Claude, outra no Codex) no mesmo chat
  const chat = srv.escritorio.criarConversa("Teste Frentes");
  const abriu = await reqJson(
    "/api/v1/frentes/abrir",
    {
      quemChama: "claude",
      conversaId: chat.id,
      frentes: [
        { titulo: "Backend API", resumoSupervisor: "Criar rotas", iaPreferida: "claude", complexidade: "normal" },
        { titulo: "Frontend UI", resumoSupervisor: "Criar tela", tipoTarefa: "codigo-web", complexidade: "normal" },
      ],
    },
    { "X-KTN": "1" },
  );
  assert.equal(abriu.status, 200);
  assert.equal(abriu.body.frentes.length, 2);
  const [fClaude, fCodex] = abriu.body.frentes;
  assert.equal(fClaude.ia, "claude");
  assert.equal(fCodex.ia, "codex");

  // Entregar frente do Codex -> ainda NÃO vira pronta: exige revisão cruzada pelo Claude
  const entCodex = await reqJson("/api/v1/frentes/entregar", { id: fCodex.id, entrega: "Tela pronta" }, { "X-KTN": "1" });
  assert.equal(entCodex.body.status, "trabalhando");
  assert.equal(entCodex.body.revisor, "claude");
  assert.equal(entCodex.body.revisaoStatus, "pendente");

  // Autorrevisão recusada!
  const autoRev = await reqJson(
    "/api/v1/frentes/revisar",
    { id: fCodex.id, revisor: "codex", aprovado: true, notas: "auto" },
    { "X-KTN": "1" },
  );
  assert.equal(autoRev.status, 400);

  // Revisão cruzada real (Claude revisa Codex; Codex revisa Claude)
  const revCodex = await reqJson(
    "/api/v1/frentes/revisar",
    { id: fCodex.id, revisor: "claude", aprovado: true, notas: "APROVADO sem ressalvas" },
    { "X-KTN": "1" },
  );
  assert.equal(revCodex.body.status, "pronta");

  await reqJson("/api/v1/frentes/entregar", { id: fClaude.id, entrega: "API pronta" }, { "X-KTN": "1" });
  const revClaude = await reqJson(
    "/api/v1/frentes/revisar",
    { id: fClaude.id, revisor: "codex", aprovado: true, notas: "APROVADO" },
    { "X-KTN": "1" },
  );
  assert.equal(revClaude.body.status, "pronta");

  // Consolidar devolve a resposta na conversa principal
  const cons = await reqJson("/api/v1/frentes/consolidar", { pedidoId: abriu.body.pedidoId }, { "X-KTN": "1" });
  assert.equal(cons.status, 200);
  assert.match(cons.body.texto, /Backend API/);
  assert.match(cons.body.texto, /Frontend UI/);
  const msgsChat = srv.escritorio.historicoConversa(chat.id);
  assert.ok(msgsChat.some((m) => m.de === "claude" && m.para === "humano" && m.texto.includes("Frontend UI")));

  // Sair do login do Codex deixa o selo vermelho e o roteador para de mandar tarefa para ele
  srv.governanca.selos.definirDeteccaoSimulada([
    { id: "claude", nome: "Claude Code", instalado: true, caminho: "/usr/bin/claude", versao: "2.0", login: "provavel", office: "conectado", podeInstalar: true, problemas: [] },
    { id: "codex", nome: "Codex CLI", instalado: true, caminho: "/usr/bin/codex", versao: "1.0", login: "nao", office: "conectado", podeInstalar: true, problemas: [] },
  ]);
  const selosDeslog = await reqJson("/api/v1/selos?apenasConectadas=1&semLocais=1&atualizar=1");
  const seloCodex = selosDeslog.body.selos.find((s: any) => s.id === "codex");
  assert.equal(seloCodex.estado, "erro");

  const semCodex = await reqJson(
    "/api/v1/frentes/abrir",
    {
      quemChama: "claude",
      frentes: [{ titulo: "Página web", resumoSupervisor: "Criar página", iaPreferida: "codex" }],
    },
    { "X-KTN": "1" },
  );
  assert.equal(semCodex.status, 200);
  assert.equal(semCodex.body.frentes[0].ia, "claude", "roteador não manda tarefa para Codex com selo vermelho");
  assert.match(semCodex.body.frentes[0].motivoEscolha, /indisponível|deslogada/);

  // ===== FASE 4: Token de agente, fila única de aprovações, auditoria em disco e Parar tudo =====
  // 1. Sem token -> recusado com 401 no /mcp e em /api/v1/aprovacoes/solicitar
  const mcpSemToken = await reqJson("/mcp?agent=operador", { jsonrpc: "2.0", method: "ping", id: 1 });
  assert.equal(mcpSemToken.status, 401);

  const aprSemToken = await reqJson("/api/v1/aprovacoes/solicitar", { ferramenta: "api.gmail.ler", impacto: "Ler caixa" });
  assert.equal(aprSemToken.status, 401);

  // 2. Emitir token para o perfil secretario
  const tokRes = await reqJson("/api/v1/tokens/emitir", { agente: "claude", perfil: "secretario" }, { "X-KTN": "1" });
  assert.equal(tokRes.status, 200);
  const tokenSec = tokRes.body.token as string;
  assert.ok(tokenSec.startsWith("ktn_ag_"));

  // Verde: executa imediatamente
  const verdeRes = await reqJson(
    "/api/v1/aprovacoes/solicitar",
    { ferramenta: "api.gmail.ler", impacto: "Ler e-mails novos de contato@" },
    { Authorization: `Bearer ${tokenSec}` },
  );
  assert.equal(verdeRes.status, 200);
  assert.equal(verdeRes.body.aprovado, true);
  assert.equal(verdeRes.body.decisao.nivel, "verde");

  // Perfil sem acesso (secretario tentando browser_real.clicar) -> bloqueado 403
  const bloqPerfil = await reqJson(
    "/api/v1/aprovacoes/solicitar",
    { ferramenta: "browser_real.clicar", impacto: "Clicar" },
    { Authorization: `Bearer ${tokenSec}` },
  );
  assert.equal(bloqPerfil.status, 403);
  assert.equal(bloqPerfil.body.decisao.nivel, "bloqueado");

  // Domínio protegido (operador tentando nubank.com.br) -> bloqueado 403
  const tokOp = (await reqJson("/api/v1/tokens/emitir", { agente: "claude", perfil: "operador" }, { "X-KTN": "1" })).body.token as string;
  const bloqBanco = await reqJson(
    "/api/v1/aprovacoes/solicitar",
    { ferramenta: "browser_real.clicar", dominio: "https://app.nubank.com.br", impacto: "Clicar em banco" },
    { Authorization: `Bearer ${tokOp}` },
  );
  assert.equal(bloqBanco.status, 403);
  assert.equal(bloqBanco.body.decisao.nivel, "bloqueado");

  // Vermelho: espera clique (e NUNCA aceita sempre: true!)
  await reqJson("/api/v1/tokens/marcar-externo", {}, { Authorization: `Bearer ${tokenSec}` });
  const vermProm = reqJson(
    "/api/v1/aprovacoes/solicitar",
    {
      ferramenta: "api.gmail.enviar",
      parametros: { para: "cliente@exemplo.com", assunto: "Proposta" },
      impacto: "Enviar e-mail para cliente@exemplo.com",
      aguardar: true,
    },
    { Authorization: `Bearer ${tokenSec}` },
  );
  await new Promise((r) => setTimeout(r, 80));
  const fila = await reqJson("/api/v1/aprovacoes");
  assert.equal(fila.body.pendentes.length, 1);
  const itemVerm = fila.body.pendentes[0];
  assert.equal(itemVerm.nivel, "vermelho");
  assert.equal(itemVerm.podeSemprePermitir, false);
  assert.equal(itemVerm.conteudoExterno, true);

  // Tentar aprovar vermelho com sempre: true é recusado!
  const sempreNegado = await reqJson(
    "/api/v1/aprovacoes/responder",
    { id: itemVerm.id, aprovar: true, sempre: true },
    { "X-KTN": "1" },
  );
  assert.equal(sempreNegado.status, 403);
  assert.match(sempreNegado.body.erro, /nunca podem/i);

  // Aprovar em 1 clique (sem sempre) libera a chamada
  const aprOk = await reqJson(
    "/api/v1/aprovacoes/responder",
    { id: itemVerm.id, aprovar: true },
    { "X-KTN": "1" },
  );
  assert.equal(aprOk.status, 200);
  const vermRes = await vermProm;
  assert.equal(vermRes.status, 200);
  assert.equal(vermRes.body.aprovado, true);

  // 3. Parar tudo corta frentes ativas, aprovações pendentes e revoga tokens
  const pendenteParaCortar = reqJson(
    "/api/v1/aprovacoes/solicitar",
    { ferramenta: "api.gmail.enviar", impacto: "Envio que será cortado", aguardar: true },
    { Authorization: `Bearer ${tokenSec}` },
  );
  await new Promise((r) => setTimeout(r, 80));
  const parou = await reqJson("/api/v1/parar-tudo", { motivo: "Teste kill switch" }, { "X-KTN": "1" });
  assert.equal(parou.status, 200);
  assert.ok(parou.body.frentesCanceladas >= 1, "frente ativa deve ser cancelada");
  assert.equal(parou.body.aprovacoesCanceladas, 1, "aprovação pendente deve ser cancelada");
  assert.ok(parou.body.tokensRevogados >= 1, "tokens ativos devem ser revogados");

  const cortadoRes = await pendenteParaCortar;
  assert.equal(cortadoRes.status, 403);
  assert.equal(cortadoRes.body.aprovado, false);

  // Token revogado após Parar tudo não funciona mais
  const posParar = await reqJson(
    "/api/v1/aprovacoes/solicitar",
    { ferramenta: "api.gmail.ler", impacto: "Após parar tudo" },
    { Authorization: `Bearer ${tokenSec}` },
  );
  assert.equal(posParar.status, 401);

  // 4. Auditoria em disco (JSONL mensal) existe, mascara segredos e sobrevive ao reiniciar
  const audRes = await reqJson("/api/v1/auditoria");
  assert.ok(existsSync(audRes.body.arquivo), "arquivo de auditoria JSONL deve existir em disco");
  const linhasAud = readFileSync(audRes.body.arquivo, "utf8").trim().split("\n").filter(Boolean);
  assert.ok(linhasAud.length >= 5);
  const audRecarregada = new LogAuditoria(path.join(dirDados, "auditoria"));
  assert.ok(audRecarregada.listar(100).length >= linhasAud.length);

  console.log("OK: governança (workspace, recusa de segredos, raízes, supervisor+Codex, frentes, revisão cruzada, selos, tokens, política verde/amarelo/vermelho, auditoria JSONL e Parar tudo).");
} finally {
  await srv.fechar();
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }); } catch { /* Windows: arquivo ainda travado; a pasta temporária pode ficar */ }
}
