import { mkdirSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Request, Response } from "express";
import { montarApi } from "./api.js";
import { abrirBanco, Escritorio } from "./db.js";
import { detectarEquipe } from "./equipe/detectar.js";
import { GovernancaOffice, montarRotasGovernanca, type OpcoesGovernanca } from "./governanca.js";
import { definirFonteServidoresApi } from "./equipe/apis.js";
import { servidoresMcpParaApi } from "./ferramentas.js";
import { espelharMensagemNoHistorico } from "./historico.js";
import { ligarNotificacoes } from "./notificar.js";
import { Runner } from "./runner.js";
import { criarServidor } from "./tools.js";
import { aplicarPastasWorkspaceNoAmbiente, carregarWorkspace, resolverPastaPlataforma } from "./workspace/carregar.js";

export interface OpcoesServidorOffice extends OpcoesGovernanca {
  porta?: number;
  arquivoDb?: string;
  iniciarRunner?: boolean;
}

export interface ServidorOffice {
  servidor: http.Server;
  porta: number;
  escritorio: Escritorio;
  runner: Runner;
  governanca: GovernancaOffice;
  fechar: () => Promise<void>;
}

/** Nome do agente vem da URL: /mcp?agent=claude (ou do token de sessão quando exigido). */
function nomeDoAgenteQuery(req: Request): string | null {
  const nome = String(req.query.agent ?? "").trim().toLowerCase();
  return /^[a-z0-9_-]{1,32}$/.test(nome) ? nome : null;
}

function extrairArgWorkspace(argv: string[]): string | undefined {
  const idx = argv.indexOf("--workspace");
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1];
  const eq = argv.find((a) => a.startsWith("--workspace="));
  return eq ? eq.slice("--workspace=".length) : undefined;
}

export function criarAppOffice(opcoes: OpcoesServidorOffice = {}) {
  const porta = opcoes.porta ?? Number(process.env.KTN_PORT ?? 7777);
  const workspaceDir = opcoes.workspaceDir ?? extrairArgWorkspace(process.argv) ?? process.env.KTN_WORKSPACE_DIR;
  let arquivoDb = opcoes.arquivoDb ?? process.env.KTN_DB;
  if (!arquivoDb && workspaceDir) {
    const wsPre = carregarWorkspace(workspaceDir);
    aplicarPastasWorkspaceNoAmbiente(wsPre);
    const dirDados = resolverPastaPlataforma(wsPre.workspace.pastas.dados, "dados");
    mkdirSync(dirDados, { recursive: true });
    arquivoDb = path.join(dirDados, "office.db");
  }
  const escritorio = new Escritorio(abrirBanco(arquivoDb));
  const governanca = new GovernancaOffice(escritorio, {
    ...opcoes,
    workspaceDir,
  });
  escritorio.aoEnviarMensagem((m) => espelharMensagemNoHistorico(escritorio, m));
  // IAs por API usam as ferramentas extras ligadas (navegador real KTN Bridge, Playwright…).
  definirFonteServidoresApi(() => servidoresMcpParaApi(escritorio));

  const app = createMcpExpressApp(); // escuta só em 127.0.0.1, com proteção contra DNS rebinding
  const runner = new Runner(escritorio);
  montarApi(app, escritorio, runner);
  montarRotasGovernanca(app, escritorio, runner, governanca);
  ligarNotificacoes(escritorio);

  // Modo sem sessão: cada requisição cria um servidor leve; o estado fica todo no SQLite.
  app.post("/mcp", async (req: Request, res: Response) => {
    const tokenBruto = req.get("Authorization") || req.get("X-Agent-Token") || "";
    const sessao = tokenBruto ? governanca.tokens.validar(tokenBruto) : null;

    if (governanca.exigirTokenAgente && !sessao) {
      res.status(401).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Token de agente ausente ou inválido. Solicite um token de sessão ao KTN Office." },
        id: null,
      });
      return;
    }

    const agente = sessao?.agente ?? nomeDoAgenteQuery(req);
    if (!agente) {
      res.status(400).json({
        jsonrpc: "2.0",
        error: { code: -32602, message: "Informe o agente na URL: /mcp?agent=claude (ou envie Authorization: Bearer <token>)" },
        id: null,
      });
      return;
    }

    escritorio.registrarPresenca(agente);
    const server = criarServidor(escritorio, agente);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Erro interno" }, id: null });
      }
    }
  });

  const metodoNaoPermitido = (_req: Request, res: Response) => {
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Método não permitido" }, id: null });
  };
  app.get("/mcp", metodoNaoPermitido);
  app.delete("/mcp", metodoNaoPermitido);

  // Painel rápido (JSON) para você acompanhar pelo navegador.
  app.get("/status", (_req: Request, res: Response) => {
    res.json({
      ok: true,
      versaoOffice: governanca.versaoOffice,
      workspace: governanca.workspace?.workspace.nome ?? null,
      equipe: escritorio.statusEquipe(),
      tarefas: escritorio.listarTarefas(),
    });
  });

  // Detecção dos CLIs (pra interface do app usar depois).
  app.get("/equipe", async (_req: Request, res: Response) => {
    res.json(await detectarEquipe());
  });

  return { app, porta, escritorio, runner, governanca };
}

export async function iniciarOffice(opcoes: OpcoesServidorOffice = {}): Promise<ServidorOffice> {
  const { app, porta, escritorio, runner, governanca } = criarAppOffice(opcoes);
  const servidor = http.createServer(app);

  await new Promise<void>((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(porta, "127.0.0.1", () => resolve());
  });
  const addr = servidor.address();
  const portaReal = typeof addr === "object" && addr ? addr.port : porta;

  if (opcoes.iniciarRunner !== false) {
    runner.iniciar();
  }

  return {
    servidor,
    porta: portaReal,
    escritorio,
    runner,
    governanca,
    fechar: async () => {
      runner.parar();
      await new Promise<void>((resolve) => servidor.close(() => resolve()));
    },
  };
}

// Executa quando rodado diretamente (`npm start` / `node dist/index.js`)
const ehPrincipal =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop() || "");

if (ehPrincipal) {
  iniciarOffice().then(({ porta, governanca, fechar }) => {
    console.log(`KTN Office v${governanca.versaoOffice} rodando em http://127.0.0.1:${porta}/mcp?agent=<nome>`);
    if (governanca.workspace) {
      console.log(`Workspace: ${governanca.workspace.workspace.nome} (${governanca.workspace.dirConfig})`);
    }
    console.log(`Status: http://127.0.0.1:${porta}/status`);
    console.log(`Interface: http://127.0.0.1:${porta}/`);

    const encerrar = () => {
      fechar().finally(() => process.exit(0));
    };
    process.once("SIGTERM", encerrar);
    process.once("SIGINT", encerrar);
  });
}
