import crypto from "node:crypto";
import type { Escritorio } from "../db.js";
import type { LogAuditoria } from "../politica/auditoria.js";
import type { ConfigAgents } from "../workspace/schemas.js";
import type { GerenciadorSelos } from "./selos.js";

export type StatusFrente =
  | "na_fila"
  | "trabalhando"
  | "aguardando_voce"
  | "pronta"
  | "falhou"
  | "cancelada";

export type ComplexidadeTarefa = "simples" | "normal" | "dificil";

export interface FrenteTrabalho {
  id: string;
  pedidoId: string;
  conversaId: number | null;
  titulo: string;
  resumoSupervisor: string;
  ia: string;
  modelo: string;
  nivelModelo: string;
  motivoEscolha: string;
  canal: "cli" | "api";
  perfil: string;
  pasta: string;
  status: StatusFrente;
  exigeRevisao: boolean;
  revisor?: string;
  revisaoStatus?: "pendente" | "aprovado" | "precisa_ajuste";
  revisaoNotas?: string;
  entrega?: string;
  erro?: string;
  criadaEm: string;
  atualizadaEm: string;
}

export interface PlanoFrenteEntrada {
  titulo: string;
  resumoSupervisor: string;
  tipoTarefa?: string;
  complexidade?: ComplexidadeTarefa;
  iaPreferida?: string;
  perfil?: string;
  pasta?: string;
  origemRotina?: boolean;
  exigeRevisao?: boolean;
}

/**
 * Modo Coordenador (Versão 1):
 * - Supervisor fixo (padrão: Claude) conversa, divide o pedido em frentes paralelas e também executa partes.
 * - Estagiários (ex.: Codex) recebem frentes e fazem revisão cruzada.
 * - Travas:
 *   1. Apenas 1 nível: estagiário nunca abre frente nova (só o supervisor).
 *   2. Limite máximo de frentes simultâneas (`maxFrentes` do `agents.yaml`).
 *   3. "Terminou" não é "pronta": com revisão cruzada ativa, uma frente só vira "pronta" após revisão por OUTRA IA.
 *   4. Roteamento respeita o selo de detecção: IA em estado "erro" (ex.: deslogada) não recebe frentes.
 *   5. Parar tudo cancela todas as frentes ativas imediatamente.
 */
export class CoordenadorFrentes {
  private frentes = new Map<string, FrenteTrabalho>();

  constructor(
    private escritorio: Escritorio,
    private selos: GerenciadorSelos,
    private auditoria: LogAuditoria,
    private agents?: ConfigAgents,
  ) {}

  atualizarAgents(agents?: ConfigAgents) {
    this.agents = agents;
  }

  get supervisorId(): string {
    return this.agents?.supervisor?.ia ?? "claude";
  }

  get maxFrentes(): number {
    return this.agents?.maxFrentes ?? 4;
  }

  private ativas(): FrenteTrabalho[] {
    return [...this.frentes.values()].filter((f) =>
      f.status === "na_fila" || f.status === "trabalhando" || f.status === "aguardando_voce",
    );
  }

  /** Escolhe qual modelo de uma IA usar conforme a tabela de níveis do `agents.yaml`. */
  escolherModelo(ia: string, complexidade: ComplexidadeTarefa = "normal"): { modelo: string; nivelModelo: string } {
    if (ia === this.supervisorId && complexidade === "normal" && this.agents?.supervisor?.modelo) {
      return { modelo: this.agents.supervisor.modelo, nivelModelo: "padrao" };
    }
    const regras = this.agents?.regras ?? { simples: "basico", normal: "padrao", dificil: "dificil", podeDelegarParaClaude: ["basico", "economico"] };
    const nivel = (regras[complexidade] ?? "padrao") as "basico" | "economico" | "padrao" | "dificil";
    const mapaIa = this.agents?.niveis?.[ia];
    const escolhido = mapaIa?.[nivel] ?? mapaIa?.padrao ?? mapaIa?.basico ?? "padrao";
    return { modelo: escolhido, nivelModelo: nivel };
  }

  /** Escolhe o canal (CLI para pedidos do usuário; API para segundo plano/rotinas). */
  escolherCanal(ia: string, origemRotina = false): "cli" | "api" {
    if (ia === this.supervisorId) {
      return origemRotina ? (this.agents?.supervisor?.canal.segundoPlano ?? "api") : (this.agents?.supervisor?.canal.conversa ?? "cli");
    }
    const est = this.agents?.estagiarios?.[ia];
    if (est) {
      return origemRotina ? est.canal.rotina : est.canal.pedido;
    }
    return origemRotina ? "api" : "cli";
  }

  /** Escolhe a IA disponível (saudável nos selos) para uma frente. */
  escolherIa(entrada: PlanoFrenteEntrada): { ia: string; motivo: string } {
    const estagiarios = Object.entries(this.agents?.estagiarios ?? {})
      .filter(([, cfg]) => cfg.conectado !== false)
      .map(([id]) => id);
    const candidatas = [this.supervisorId, ...estagiarios];
    const saudaveis = this.selos.filtrarDisponiveis(candidatas);

    if (entrada.iaPreferida) {
      if (saudaveis.includes(entrada.iaPreferida)) {
        return { ia: entrada.iaPreferida, motivo: `IA escolhida pelo plano (${entrada.iaPreferida}).` };
      }
      // Preferida está fora/erro: cai para outra IA saudável e avisa o motivo!
      const alternativa = saudaveis[0];
      if (!alternativa) {
        throw new Error(`Nenhuma IA saudável disponível (${entrada.iaPreferida} está indisponível).`);
      }
      return {
        ia: alternativa,
        motivo: `${entrada.iaPreferida} está indisponível/deslogada; repassado para ${alternativa}.`,
      };
    }

    if (entrada.tipoTarefa) {
      const estForte = Object.entries(this.agents?.estagiarios ?? {}).find(
        ([id, cfg]) => cfg.conectado !== false && saudaveis.includes(id) && cfg.forte.includes(entrada.tipoTarefa!),
      );
      if (estForte) {
        return { ia: estForte[0], motivo: `Especialidade "${entrada.tipoTarefa}" atribuída a ${estForte[0]}.` };
      }
    }

    const escolhida = saudaveis[0];
    if (!escolhida) {
      throw new Error("Nenhuma IA saudável disponível no momento.");
    }
    return { ia: escolhida, motivo: `Roteado para ${escolhida} (disponível e verificada).` };
  }

  /**
   * Abre uma ou mais frentes paralelas a partir de um pedido do humano.
   * Só o supervisor pode chamar; estagiário tentando abrir frente recebe erro.
   */
  abrirFrentes(
    quemChama: string,
    opcoes: {
      conversaId?: number | null;
      pastaPadrao: string;
      frentes: PlanoFrenteEntrada[];
    },
  ): { pedidoId: string; frentes: FrenteTrabalho[] } {
    if (quemChama.trim().toLowerCase() !== this.supervisorId) {
      throw new Error(`Apenas o supervisor (${this.supervisorId}) pode abrir frentes; estagiário "${quemChama}" não pode subdividir.`);
    }
    if (this.selos.supervisorEstaBloqueado()) {
      throw new Error(`Supervisor (${this.supervisorId}) está indisponível. Tarefas novas estão seguras até ele voltar.`);
    }
    if (!opcoes.frentes.length) {
      throw new Error("Informe pelo menos uma frente.");
    }
    const ativasAgora = this.ativas().length;
    if (ativasAgora + opcoes.frentes.length > this.maxFrentes) {
      throw new Error(`Limite de frentes simultâneas atingido (${ativasAgora} ativas + ${opcoes.frentes.length} novas > máximo ${this.maxFrentes}).`);
    }

    const pedidoId = "ped_" + crypto.randomBytes(5).toString("hex");
    const agora = new Date().toISOString();
    const criadas: FrenteTrabalho[] = [];

    for (const item of opcoes.frentes) {
      const { ia, motivo } = this.escolherIa(item);
      const complexidade = item.complexidade ?? "normal";
      const { modelo, nivelModelo } = this.escolherModelo(ia, complexidade);
      const canal = this.escolherCanal(ia, item.origemRotina);
      const frente: FrenteTrabalho = {
        id: "fr_" + crypto.randomBytes(5).toString("hex"),
        pedidoId,
        conversaId: opcoes.conversaId ?? null,
        titulo: item.titulo.trim().slice(0, 140),
        resumoSupervisor: item.resumoSupervisor.trim().slice(0, 2000),
        ia,
        modelo,
        nivelModelo,
        motivoEscolha: `${motivo} Nível ${nivelModelo} (${modelo}).`,
        canal,
        perfil: item.perfil ?? "orquestrador",
        pasta: item.pasta ?? opcoes.pastaPadrao,
        status: "na_fila",
        exigeRevisao: item.exigeRevisao ?? (this.agents?.revisaoCruzadaObrigatoria ?? true),
        criadaEm: agora,
        atualizadaEm: agora,
      };
      this.frentes.set(frente.id, frente);
      criadas.push(frente);
      this.auditoria.registrar({
        agente: ia,
        perfil: frente.perfil,
        acao: "abrir_frente",
        nivel: "verde",
        status: "executado",
        impacto: `Frente "${frente.titulo}" atribuída a ${ia}/${modelo} (${canal}).`,
        origem: item.origemRotina ? "rotina" : "local",
        detalhes: { frenteId: frente.id, pedidoId },
      });
    }

    return { pedidoId, frentes: criadas };
  }

  atualizarStatus(frenteId: string, status: Exclude<StatusFrente, "pronta">, detalhe?: string): FrenteTrabalho {
    const f = this.frentes.get(frenteId);
    if (!f) throw new Error(`Frente "${frenteId}" não existe.`);
    f.status = status;
    if (status === "falhou" && detalhe) f.erro = detalhe;
    f.atualizadaEm = new Date().toISOString();
    return f;
  }

  /** Escolhe um revisor de OUTRA IA saudável (quem revisa nunca é quem escreveu). */
  escolherRevisor(autorIa: string): string | null {
    const estagiarios = Object.entries(this.agents?.estagiarios ?? {})
      .filter(([, cfg]) => cfg.conectado !== false)
      .map(([id]) => id);
    const candidatas = [this.supervisorId, ...estagiarios].filter((id) => id !== autorIa);
    const saudaveis = this.selos.filtrarDisponiveis(candidatas);
    return saudaveis[0] ?? null;
  }

  /**
   * Registra a entrega de uma frente.
   * Se exigir revisão cruzada e houver outra IA saudável, a frente NÃO vira "pronta" ainda:
   * fica aguardando revisão cruzada (regra "terminou não é está certo").
   */
  registrarEntrega(frenteId: string, entrega: string): FrenteTrabalho {
    const f = this.frentes.get(frenteId);
    if (!f) throw new Error(`Frente "${frenteId}" não existe.`);
    f.entrega = entrega;
    f.atualizadaEm = new Date().toISOString();

    if (f.exigeRevisao) {
      const revisor = this.escolherRevisor(f.ia);
      if (revisor) {
        f.revisor = revisor;
        f.revisaoStatus = "pendente";
        f.status = "trabalhando";
        this.auditoria.registrar({
          agente: f.ia,
          perfil: f.perfil,
          acao: "entregar_para_revisao",
          nivel: "verde",
          status: "executado",
          impacto: `Frente "${f.titulo}" entregue por ${f.ia}; aguardando revisão cruzada de ${revisor}.`,
          detalhes: { frenteId: f.id, revisor },
        });
        return f;
      }
    }

    f.status = "pronta";
    this.auditoria.registrar({
      agente: f.ia,
      perfil: f.perfil,
      acao: "concluir_frente",
      nivel: "verde",
      status: "executado",
      impacto: `Frente "${f.titulo}" marcada como pronta.`,
      detalhes: { frenteId: f.id },
    });
    return f;
  }

  /** Conclui a revisão cruzada de uma frente; recusa autorrevisão. */
  registrarRevisao(frenteId: string, revisor: string, aprovado: boolean, notas: string): FrenteTrabalho {
    const f = this.frentes.get(frenteId);
    if (!f) throw new Error(`Frente "${frenteId}" não existe.`);
    if (revisor.trim().toLowerCase() === f.ia) {
      throw new Error(`Revisão cruzada exige outra IA: ${revisor} não pode revisar a própria frente.`);
    }
    f.revisor = revisor;
    f.revisaoStatus = aprovado ? "aprovado" : "precisa_ajuste";
    f.revisaoNotas = notas;
    f.status = aprovado ? "pronta" : "trabalhando";
    f.atualizadaEm = new Date().toISOString();
    this.auditoria.registrar({
      agente: revisor,
      acao: "revisao_cruzada",
      nivel: "verde",
      status: "executado",
      impacto: `Revisão de "${f.titulo}" por ${revisor}: ${aprovado ? "APROVADO" : "PRECISA AJUSTE"}.`,
      detalhes: { frenteId: f.id, autor: f.ia, aprovado },
    });
    return f;
  }

  /** Consolida todas as frentes prontas de um pedido e devolve a resposta na conversa principal. */
  consolidarPedido(pedidoId: string, resumoFinal?: string): { texto: string; frentes: FrenteTrabalho[] } {
    const lista = [...this.frentes.values()].filter((f) => f.pedidoId === pedidoId);
    if (!lista.length) throw new Error(`Pedido "${pedidoId}" não encontrado.`);
    const pendentes = lista.filter((f) => f.status !== "pronta" && f.status !== "cancelada");
    if (pendentes.length) {
      throw new Error(`Ainda há ${pendentes.length} frente(s) não pronta(s): ${pendentes.map((f) => `${f.titulo} (${f.status})`).join(", ")}.`);
    }
    const linhas = [
      resumoFinal?.trim() || `Resumo do pedido ${pedidoId} (${lista.length} frente(s)):`,
      "",
      ...lista.map((f) => {
        const rev = f.revisor ? ` · revisada por ${f.revisor} (${f.revisaoStatus})` : "";
        return `- **${f.titulo}** [${f.ia}/${f.modelo}${rev}]: ${(f.entrega ?? f.status).slice(0, 300)}`;
      }),
    ];
    const texto = linhas.join("\n");
    const conversaId = lista[0].conversaId;
    if (conversaId && this.escritorio.conversa(conversaId)) {
      this.escritorio.enviarMensagem(this.supervisorId, "humano", texto, null, conversaId);
    }
    return { texto, frentes: lista };
  }

  /** Cancela imediatamente todas as frentes não finalizadas (acionado no "Parar tudo"). */
  pararTodas(motivo = "Parar tudo acionado pelo humano."): number {
    let canceladas = 0;
    const agora = new Date().toISOString();
    for (const f of this.frentes.values()) {
      if (f.status === "pronta" || f.status === "cancelada" || f.status === "falhou") continue;
      f.status = "cancelada";
      f.erro = motivo;
      f.atualizadaEm = agora;
      canceladas++;
    }
    return canceladas;
  }

  listar(pedidoId?: string): FrenteTrabalho[] {
    const todos = [...this.frentes.values()];
    const filtrados = pedidoId ? todos.filter((f) => f.pedidoId === pedidoId) : todos;
    return filtrados.reverse();
  }

  obter(frenteId: string): FrenteTrabalho | undefined {
    return this.frentes.get(frenteId);
  }
}
