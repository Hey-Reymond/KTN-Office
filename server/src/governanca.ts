import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { Escritorio } from "./db.js";
import { CoordenadorFrentes } from "./equipe/frentes.js";
import { GerenciadorSelos } from "./equipe/selos.js";
import { definirPastaHistorico, sincronizarTodoHistorico } from "./historico.js";
import { pastaDoChat } from "./integracao.js";
import { FilaAprovacoes } from "./politica/aprovacoes.js";
import { LogAuditoria } from "./politica/auditoria.js";
import { MotorPolitica } from "./politica/motor.js";
import { GerenciadorTokensAgente } from "./politica/tokens.js";
import type { Runner } from "./runner.js";
import {
  aplicarPastasWorkspaceNoAmbiente,
  carregarWorkspace,
  resolverPastaPlataforma,
  salvarAccountsWorkspace,
  salvarPastasWorkspace,
  salvarUsuarioWorkspace,
  validarCaminhoRaiz,
  type WorkspaceCarregado,
} from "./workspace/carregar.js";
import {
  AccountsSchema,
  PastasWorkspaceSchema,
  PermissionsSchema,
  UsuarioWorkspaceSchema,
} from "./workspace/schemas.js";
import { validarSemSegredos } from "./workspace/segredos.js";

export interface OpcoesGovernanca {
  workspaceDir?: string;
  dirAuditoria?: string;
  exigirTokenAgente?: boolean;
  versaoOffice?: string;
}

/**
 * Controlador de governança genérico do KTN-Office:
 * une workspace, motor de política, tokens de agente, fila única de aprovações,
 * auditoria JSONL, selos de detecção e modo coordenador de frentes.
 */
export class GovernancaOffice {
  workspace: WorkspaceCarregado | null = null;
  readonly motor: MotorPolitica;
  readonly tokens: GerenciadorTokensAgente;
  readonly auditoria: LogAuditoria;
  readonly aprovacoes: FilaAprovacoes;
  readonly selos: GerenciadorSelos;
  readonly frentes: CoordenadorFrentes;
  readonly exigirTokenAgente: boolean;
  readonly versaoOffice: string;

  constructor(
    private escritorio: Escritorio,
    opcoes: OpcoesGovernanca = {},
  ) {
    this.versaoOffice = opcoes.versaoOffice ?? "0.8.0";
    const wsDir = opcoes.workspaceDir || process.env.KTN_WORKSPACE_DIR;
    if (wsDir) {
      this.workspace = carregarWorkspace(wsDir);
      aplicarPastasWorkspaceNoAmbiente(this.workspace);
    }

    const dadosEfetivo = this.workspace
      ? resolverPastaPlataforma(this.workspace.workspace.pastas.dados, "dados")
      : undefined;
    const perms = this.workspace?.permissions ?? PermissionsSchema.parse({ versao: 1 });
    this.motor = new MotorPolitica(perms, this.workspace?.agents);
    this.tokens = new GerenciadorTokensAgente();
    const dirAud = opcoes.dirAuditoria ?? (dadosEfetivo ? `${dadosEfetivo}/auditoria` : undefined);
    this.auditoria = new LogAuditoria(dirAud);
    this.aprovacoes = new FilaAprovacoes(this.motor, this.auditoria);
    this.selos = new GerenciadorSelos(escritorio, this.workspace?.agents, dadosEfetivo);
    this.frentes = new CoordenadorFrentes(escritorio, this.selos, this.auditoria, this.workspace?.agents);
    this.exigirTokenAgente = opcoes.exigirTokenAgente ?? process.env.KTN_EXIGIR_TOKEN_AGENTE === "1";

    // Avisa o humano (e ntfy, se ligado) quando uma ação vermelha entra na fila.
    this.aprovacoes.aoMudar((ev) => {
      if (ev.tipo === "criada" && ev.item) {
        this.escritorio.registrarEvento(
          ev.item.agente,
          "permissao",
          `Aprovação vermelha #${ev.item.id}: ${ev.item.ferramenta} — ${ev.item.impacto}`,
        );
      }
    });
  }

  pararTudo(runner: Runner, motivo = "Parar tudo acionado pelo humano.") {
    const r = runner.pararTudo(motivo);
    const frentesCanceladas = this.frentes.pararTodas(motivo);
    const aprovacoesCanceladas = this.aprovacoes.cancelarTodas(motivo);
    const tokensRevogados = this.tokens.revogarTodos();
    this.auditoria.registrar({
      agente: "humano",
      acao: "parar_tudo",
      nivel: "sistema",
      status: "parado",
      impacto: `${motivo} (frentes=${frentesCanceladas}, tarefas=${r.tarefasCanceladas}, aprovações=${aprovacoesCanceladas}, tokens=${tokensRevogados})`,
      origem: "local",
    });
    return {
      ok: true,
      frentesCanceladas,
      tarefasCanceladas: r.tarefasCanceladas,
      interrompidas: r.interrompidas,
      aprovacoesCanceladas,
      tokensRevogados,
    };
  }
}

export function montarRotasGovernanca(
  app: Express,
  escritorio: Escritorio,
  runner: Runner,
  gov: GovernancaOffice,
) {
  const protegido = (req: Request, res: Response, next: NextFunction) => {
    if (req.get("X-KTN") !== "1") {
      res.status(403).json({ erro: "Cabeçalho X-KTN obrigatório." });
      return;
    }
    next();
  };

  const tentar =
    (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => async (req: Request, res: Response) => {
      try {
        const resultado = await fn(req, res);
        if (!res.headersSent) res.json(resultado ?? { ok: true });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const status = /recusado|negado|fora das pastas|não encontrada|nunca podem/i.test(msg) ? 403 : 400;
        if (!res.headersSent) res.status(status).json({ erro: msg });
      }
    };

  const v1 = express.Router();
  v1.use(express.json({ limit: "20mb" }));

  // ---------- Saúde e contrato ----------
  v1.get("/saude", (_req, res) => {
    res.json({
      ok: true,
      versaoOffice: gov.versaoOffice,
      workspaceCarregado: !!gov.workspace,
      workspaceNome: gov.workspace?.workspace.nome ?? null,
      exigirTokenAgente: gov.exigirTokenAgente,
      supervisorId: gov.frentes.supervisorId,
      supervisorBloqueado: gov.selos.supervisorEstaBloqueado(),
      aprovacoesPendentes: gov.aprovacoes.pendentes().length,
      frentesAtivas: gov.frentes.listar().filter((f) => f.status === "na_fila" || f.status === "trabalhando" || f.status === "aguardando_voce").length,
    });
  });

  // ---------- Workspace (Config, Perfil, Pastas, Contas) ----------
  v1.get("/workspace", (_req, res) => {
    if (!gov.workspace) {
      res.status(404).json({ erro: "Nenhum workspace carregado." });
      return;
    }
    res.json({
      dirConfig: gov.workspace.dirConfig,
      workspace: gov.workspace.workspace,
      agents: gov.workspace.agents,
      permissions: gov.workspace.permissions,
      accounts: gov.workspace.accounts,
    });
  });

  v1.post(
    "/workspace/usuario",
    protegido,
    tentar((req) => {
      if (!gov.workspace) throw new Error("Nenhum workspace carregado.");
      const usuario = UsuarioWorkspaceSchema.parse(req.body);
      salvarUsuarioWorkspace(gov.workspace, usuario);
      gov.auditoria.registrar({
        agente: "humano",
        acao: "atualizar_perfil",
        nivel: "verde",
        status: "executado",
        impacto: `Perfil atualizado (${usuario.comoChamar}).`,
        origem: "local",
      });
      return { usuario: gov.workspace.workspace.usuario };
    }),
  );

  v1.post(
    "/workspace/pastas",
    protegido,
    tentar((req) => {
      if (!gov.workspace) throw new Error("Nenhum workspace carregado.");
      const pastas = PastasWorkspaceSchema.parse(req.body);
      salvarPastasWorkspace(gov.workspace, pastas);
      aplicarPastasWorkspaceNoAmbiente(gov.workspace);
      runner.atualizarConfig({ pastaTrabalho: pastas.trabalho });
      let historicoStatus = null;
      if (pastas.historico) {
        const resolvidoHist = resolverPastaPlataforma(pastas.historico, "historico");
        definirPastaHistorico(escritorio, resolvidoHist);
        historicoStatus = sincronizarTodoHistorico(escritorio);
      }
      gov.auditoria.registrar({
        agente: "humano",
        acao: "atualizar_pastas",
        nivel: "amarelo",
        status: "executado",
        impacto: `Raízes do workspace atualizadas (trabalho=${pastas.trabalho}${pastas.historico ? `, historico=${pastas.historico}` : ""}).`,
        origem: "local",
      });
      return { pastas: gov.workspace.workspace.pastas, historico: historicoStatus };
    }),
  );

  v1.post(
    "/workspace/contas",
    protegido,
    tentar((req) => {
      if (!gov.workspace) throw new Error("Nenhum workspace carregado.");
      validarSemSegredos(req.body, "accounts.yaml");
      salvarAccountsWorkspace(gov.workspace, AccountsSchema.parse(req.body));
      gov.auditoria.registrar({
        agente: "humano",
        acao: "atualizar_contas",
        nivel: "amarelo",
        status: "executado",
        impacto: "Cadastro de contas (accounts.yaml) atualizado.",
        origem: "local",
      });
      return { accounts: gov.workspace.accounts };
    }),
  );

  v1.post(
    "/workspace/validar-caminho",
    tentar((req) => {
      if (!gov.workspace) throw new Error("Nenhum workspace carregado.");
      const caminho = String(req.body?.caminho ?? "");
      const modo = req.body?.modo === "ler" ? "ler" : "escrever";
      const resolvido = validarCaminhoRaiz(gov.workspace.workspace.pastas, caminho, modo);
      return { permitido: true, caminho: resolvido };
    }),
  );

  // ---------- Selos e detecção de IAs/modelos ----------
  v1.get(
    "/selos",
    tentar(async (req) => {
      const apenasConectadas = req.query.apenasConectadas === "1";
      const semLocais = req.query.semLocais === "1";
      const atualizar = req.query.atualizar === "1";
      if (!atualizar && gov.selos.ultimo()) return gov.selos.ultimo();
      return gov.selos.checar({ apenasConectadas, semLocais });
    }),
  );

  v1.post(
    "/selos/checar",
    protegido,
    tentar((req) =>
      gov.selos.checar({
        apenasConectadas: !!req.body?.apenasConectadas,
        semLocais: !!req.body?.semLocais,
      }),
    ),
  );

  // ---------- Tokens de sessão de agente ----------
  v1.post(
    "/tokens/emitir",
    protegido,
    tentar((req) => {
      const agente = String(req.body?.agente ?? "").trim();
      const perfil = String(req.body?.perfil ?? "").trim();
      if (!agente || !perfil) throw new Error("Informe agente e perfil.");
      const sessao = gov.tokens.emitir({
        agente,
        perfil,
        conversaId: req.body?.conversaId ?? null,
        tarefaId: req.body?.tarefaId ?? null,
        frenteId: req.body?.frenteId ?? null,
        ttlMs: Number(req.body?.ttlMs) || undefined,
      });
      return sessao;
    }),
  );

  v1.get("/tokens/ativos", (_req, res) => {
    res.json({ sessoes: gov.tokens.ativos() });
  });

  v1.post(
    "/tokens/marcar-externo",
    tentar((req) => {
      const tok = req.get("Authorization") || req.get("X-Agent-Token") || String(req.body?.token ?? "");
      if (!gov.tokens.marcarConteudoExterno(tok)) {
        throw new Error("Token de agente inválido ou expirado.");
      }
      return { ok: true };
    }),
  );

  // ---------- Fila única de aprovações (verde / amarelo / vermelho) ----------
  v1.get("/aprovacoes", (_req, res) => {
    res.json({
      pendentes: gov.aprovacoes.pendentes(),
      historico: gov.aprovacoes.historico(50),
    });
  });

  v1.post("/aprovacoes/solicitar", async (req: Request, res: Response) => {
    const tokenBruto = req.get("Authorization") || req.get("X-Agent-Token") || "";
    const sessao = gov.tokens.validar(tokenBruto);
    if (!sessao) {
      res.status(401).json({ erro: "Token de agente ausente, inválido ou revogado." });
      return;
    }
    const ferramenta = String(req.body?.ferramenta ?? "").trim();
    const impacto = String(req.body?.impacto ?? ferramenta).trim();
    if (!ferramenta) {
      res.status(400).json({ erro: "Informe o nome da ferramenta." });
      return;
    }
    const parametros =
      req.body?.parametros && typeof req.body.parametros === "object"
        ? (req.body.parametros as Record<string, unknown>)
        : {};
    const dominio = typeof req.body?.dominio === "string" ? req.body.dominio : undefined;
    const aguardar = req.body?.aguardar === true;
    const timeoutMs = Number(req.body?.timeoutMs) || undefined;

    const r = gov.aprovacoes.solicitar({
      sessao,
      ferramenta,
      parametros,
      impacto,
      dominio,
      origem: req.body?.origem,
      timeoutMs,
    });

    if (!r.decisao.permitido) {
      res.status(403).json({ aprovado: false, decisao: r.decisao });
      return;
    }
    if (r.aprovado) {
      res.json({ aprovado: true, decisao: r.decisao });
      return;
    }
    if (!aguardar) {
      res.status(202).json({ aprovado: false, status: "pendente", decisao: r.decisao, item: r.item });
      return;
    }
    const ok = await r.aguardar!;
    res.status(ok ? 200 : 403).json({
      aprovado: ok,
      decisao: r.decisao,
      item: gov.aprovacoes.obter(r.item!.id),
    });
  });

  v1.post(
    "/aprovacoes/responder",
    protegido,
    tentar((req) => {
      const id = String(req.body?.id ?? "").trim();
      const aprovar = !!req.body?.aprovar;
      const sempre = !!req.body?.sempre;
      const item = gov.aprovacoes.responder(id, aprovar, sempre);
      return { item };
    }),
  );

  // ---------- Log de auditoria em disco ----------
  v1.get("/auditoria", (req, res) => {
    const limite = Math.min(Math.max(Number(req.query.limite) || 100, 1), 500);
    res.json({
      arquivo: gov.auditoria.arquivoAtual(),
      registros: gov.auditoria.listar(limite),
    });
  });

  // ---------- Frentes (modo coordenador) ----------
  v1.get("/frentes", (req, res) => {
    const pedidoId = typeof req.query.pedidoId === "string" ? req.query.pedidoId : undefined;
    res.json({
      supervisorId: gov.frentes.supervisorId,
      maxFrentes: gov.frentes.maxFrentes,
      frentes: gov.frentes.listar(pedidoId),
    });
  });

  v1.post(
    "/frentes/abrir",
    protegido,
    tentar((req) => {
      const quemChama = String(req.body?.quemChama ?? gov.frentes.supervisorId);
      const conversaId = req.body?.conversaId != null ? Number(req.body.conversaId) : null;
      const frentes = Array.isArray(req.body?.frentes) ? req.body.frentes : [];
      return gov.frentes.abrirFrentes(quemChama, {
        conversaId,
        pastaPadrao: gov.workspace?.workspace.pastas.trabalho ?? pastaDoChat(escritorio, conversaId),
        frentes,
      });
    }),
  );

  v1.post(
    "/frentes/entregar",
    protegido,
    tentar((req) => gov.frentes.registrarEntrega(String(req.body?.id ?? ""), String(req.body?.entrega ?? ""))),
  );

  v1.post(
    "/frentes/revisar",
    protegido,
    tentar((req) =>
      gov.frentes.registrarRevisao(
        String(req.body?.id ?? ""),
        String(req.body?.revisor ?? ""),
        !!req.body?.aprovado,
        String(req.body?.notas ?? ""),
      ),
    ),
  );

  v1.post(
    "/frentes/consolidar",
    protegido,
    tentar((req) => gov.frentes.consolidarPedido(String(req.body?.pedidoId ?? ""), req.body?.resumoFinal)),
  );

  // ---------- Kill switch: Parar tudo ----------
  v1.post(
    "/parar-tudo",
    protegido,
    tentar((req) => gov.pararTudo(runner, typeof req.body?.motivo === "string" ? req.body.motivo : undefined)),
  );

  app.use("/api/v1", v1);
}
