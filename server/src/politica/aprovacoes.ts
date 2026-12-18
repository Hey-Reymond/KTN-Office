import crypto from "node:crypto";
import type { LogAuditoria } from "./auditoria.js";
import type { DecisaoPolitica, MotorPolitica } from "./motor.js";
import type { SessaoAgente } from "./tokens.js";

export interface ItemAprovacao {
  id: string;
  agente: string;
  perfil: string;
  ferramenta: string;
  parametros: Record<string, unknown>;
  impacto: string;
  nivel: "verde" | "amarelo" | "vermelho";
  origem: "local" | "remoto" | "rotina" | "sistema";
  conteudoExterno: boolean;
  podeSemprePermitir: boolean;
  status: "pendente" | "aprovado" | "recusado" | "expirado" | "cancelado";
  criadoEm: string;
  resolvidoEm?: string;
}

export interface EventoAprovacao {
  tipo: "criada" | "resolvida" | "cancelada_tudo";
  item?: ItemAprovacao;
}

/**
 * Fila única de aprovações (verde / amarelo / vermelho).
 * - Verde: executa e registra na auditoria.
 * - Amarelo: executa, registra e notifica na tela.
 * - Vermelho: pausa aguardando 1 clique do humano; NUNCA oferece "Sempre permitir".
 */
export class FilaAprovacoes {
  private itens = new Map<string, ItemAprovacao>();
  private esperas = new Map<string, { resolver: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }>();
  private ouvintes: ((ev: EventoAprovacao) => void)[] = [];

  constructor(
    private motor: MotorPolitica,
    private auditoria: LogAuditoria,
  ) {}

  atualizarMotor(motor: MotorPolitica) {
    this.motor = motor;
  }

  aoMudar(fn: (ev: EventoAprovacao) => void) {
    this.ouvintes.push(fn);
  }

  private emitir(ev: EventoAprovacao) {
    for (const fn of this.ouvintes) {
      try {
        fn(ev);
      } catch {
        // ouvinte não quebra a fila
      }
    }
  }

  /**
   * Avalia a chamada contra o MotorPolitica.
   * - Se bloqueado: registra e devolve `{ aprovado: false, decisao }`.
   * - Se verde ou amarelo: registra e devolve `{ aprovado: true, decisao }` imediatamente.
   * - Se vermelho: cria item pendente na fila e devolve `{ aprovado: false, pendente: item, aguardar }`
   *   para o chamador esperar a decisão do humano (1 clique).
   */
  solicitar(dados: {
    sessao: Pick<SessaoAgente, "agente" | "perfil" | "conteudoExterno">;
    ferramenta: string;
    parametros?: Record<string, unknown>;
    impacto: string;
    dominio?: string;
    origem?: ItemAprovacao["origem"];
    timeoutMs?: number;
  }): {
    aprovado: boolean;
    decisao: DecisaoPolitica;
    item?: ItemAprovacao;
    aguardar?: Promise<boolean>;
  } {
    const origem = dados.origem ?? "local";
    const parametros = dados.parametros ?? {};
    const decisao = this.motor.avaliar({
      perfil: dados.sessao.perfil,
      ferramenta: dados.ferramenta,
      parametros,
      dominio: dados.dominio,
      conteudoExterno: dados.sessao.conteudoExterno,
    });

    if (!decisao.permitido || decisao.nivel === "bloqueado") {
      this.auditoria.registrar({
        agente: dados.sessao.agente,
        perfil: dados.sessao.perfil,
        acao: "avaliar_politica",
        ferramenta: dados.ferramenta,
        nivel: "bloqueado",
        status: "bloqueado",
        impacto: `${dados.impacto} (${decisao.motivo})`,
        origem,
        conteudoExterno: decisao.marcadoConteudoExterno,
        detalhes: { parametros },
      });
      return { aprovado: false, decisao };
    }

    if (!decisao.precisaAprovacao) {
      this.auditoria.registrar({
        agente: dados.sessao.agente,
        perfil: dados.sessao.perfil,
        acao: "executar_ferramenta",
        ferramenta: dados.ferramenta,
        nivel: decisao.nivel,
        status: "executado",
        impacto: dados.impacto,
        origem,
        conteudoExterno: decisao.marcadoConteudoExterno,
        detalhes: { parametros },
      });
      return { aprovado: true, decisao };
    }

    const id = "apr_" + crypto.randomBytes(6).toString("hex");
    const item: ItemAprovacao = {
      id,
      agente: dados.sessao.agente,
      perfil: dados.sessao.perfil,
      ferramenta: dados.ferramenta,
      parametros,
      impacto: dados.impacto.slice(0, 300),
      nivel: "vermelho",
      origem,
      conteudoExterno: decisao.marcadoConteudoExterno,
      podeSemprePermitir: false, // trava inquebrável: vermelho nunca oferece "Sempre permitir"
      status: "pendente",
      criadoEm: new Date().toISOString(),
    };
    this.itens.set(id, item);
    this.auditoria.registrar({
      agente: item.agente,
      perfil: item.perfil,
      acao: "pedir_aprovacao",
      ferramenta: item.ferramenta,
      nivel: "vermelho",
      status: "aguardando",
      impacto: item.impacto,
      origem,
      conteudoExterno: item.conteudoExterno,
      detalhes: { aprovacaoId: id, parametros },
    });
    this.emitir({ tipo: "criada", item });

    const timeoutMs = dados.timeoutMs ?? 5 * 60_000;
    const aguardar = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        if (!this.esperas.has(id)) return;
        this.esperas.delete(id);
        item.status = "expirado";
        item.resolvidoEm = new Date().toISOString();
        this.auditoria.registrar({
          agente: item.agente,
          perfil: item.perfil,
          acao: "expirar_aprovacao",
          ferramenta: item.ferramenta,
          nivel: "vermelho",
          status: "recusado",
          impacto: `Expirou sem resposta: ${item.impacto}`,
          origem,
          conteudoExterno: item.conteudoExterno,
          detalhes: { aprovacaoId: id },
        });
        this.emitir({ tipo: "resolvida", item });
        resolve(false);
      }, timeoutMs);
      timer.unref();
      this.esperas.set(id, { resolver: resolve, timer });
    });

    return { aprovado: false, decisao, item, aguardar };
  }

  responder(id: string, aprovar: boolean, sempre = false): ItemAprovacao {
    const item = this.itens.get(id);
    if (!item) throw new Error(`Aprovação "${id}" não encontrada.`);
    if (item.status !== "pendente") throw new Error(`Aprovação "${id}" já foi resolvida (${item.status}).`);
    if (sempre && item.nivel === "vermelho") {
      throw new Error('Ações de nível vermelho nunca podem receber "Sempre permitir".');
    }
    const espera = this.esperas.get(id);
    if (espera) {
      clearTimeout(espera.timer);
      this.esperas.delete(id);
    }
    item.status = aprovar ? "aprovado" : "recusado";
    item.resolvidoEm = new Date().toISOString();
    this.auditoria.registrar({
      agente: item.agente,
      perfil: item.perfil,
      acao: "responder_aprovacao",
      ferramenta: item.ferramenta,
      nivel: item.nivel,
      status: aprovar ? "aprovado" : "recusado",
      impacto: `${aprovar ? "Aprovado" : "Recusado"} pelo humano: ${item.impacto}`,
      origem: item.origem,
      conteudoExterno: item.conteudoExterno,
      detalhes: { aprovacaoId: id },
    });
    this.emitir({ tipo: "resolvida", item });
    espera?.resolver(aprovar);
    return item;
  }

  /** Cancela todas as aprovações pendentes imediatamente (acionado no "Parar tudo"). */
  cancelarTodas(motivo = "Parar tudo acionado pelo humano."): number {
    let qtd = 0;
    for (const [id, espera] of this.esperas.entries()) {
      clearTimeout(espera.timer);
      this.esperas.delete(id);
      const item = this.itens.get(id);
      if (item && item.status === "pendente") {
        item.status = "cancelado";
        item.resolvidoEm = new Date().toISOString();
        this.auditoria.registrar({
          agente: item.agente,
          perfil: item.perfil,
          acao: "cancelar_aprovacao",
          ferramenta: item.ferramenta,
          nivel: item.nivel,
          status: "parado",
          impacto: `${motivo} (${item.impacto})`,
          origem: "sistema",
          detalhes: { aprovacaoId: id },
        });
      }
      espera.resolver(false);
      qtd++;
    }
    if (qtd > 0) this.emitir({ tipo: "cancelada_tudo" });
    return qtd;
  }

  pendentes(): ItemAprovacao[] {
    return [...this.itens.values()].filter((i) => i.status === "pendente");
  }

  historico(limite = 50): ItemAprovacao[] {
    return [...this.itens.values()].reverse().slice(0, limite);
  }

  obter(id: string): ItemAprovacao | undefined {
    return this.itens.get(id);
  }
}
