import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Escritorio } from "../db.js";
import { pastaDados } from "../memoria.js";
import type { ConfigAgents } from "../workspace/schemas.js";
import { PROVEDORES } from "./apis.js";
import { detectarEquipe, type Deteccao } from "./detectar.js";
import { catalogoComEstado } from "./modelos.js";
import { carregarRegistro } from "./registro.js";

export type EstadoSelo = "verificado" | "atencao" | "erro";

export interface SeloIA {
  id: string;
  nome: string;
  papel: "supervisor" | "estagiario";
  estado: EstadoSelo;
  modelosProntos: string[];
  modelosFalharam: string[];
  totalModelos: number;
  checadoEm: string;
  motivo?: string;
  acaoSugerida?: string;
  canal: "cli" | "api";
  conectado: boolean;
  local: boolean;
  versao?: string | null;
}

export interface ResumoSelos {
  checadoEm: string;
  supervisorId: string;
  supervisorBloqueado: boolean;
  avisoTopo?: string;
  selos: SeloIA[];
}

interface FalhaRuntime {
  estado: "atencao" | "erro";
  motivo: string;
  acaoSugerida?: string;
  quando: string;
}

/**
 * Gerencia a detecção de IAs e modelos (chips/selos no canto da tela principal)
 * e informa ao roteador quais IAs estão saudáveis para receber tarefas.
 */
export class GerenciadorSelos {
  private falhasRuntime = new Map<string, FalhaRuntime>();
  private ultimoResumo: ResumoSelos | null = null;
  private overridesDeteccao: Deteccao[] | null = null;

  constructor(
    private escritorio: Escritorio,
    private agents?: ConfigAgents,
    private dirDados?: string,
  ) {
    this.carregarSnapshot();
  }

  atualizarAgents(agents?: ConfigAgents) {
    this.agents = agents;
  }

  /** Usado em testes automatizados para simular instalação/login/logout sem depender dos binários reais. */
  definirDeteccaoSimulada(dados: Deteccao[] | null) {
    this.overridesDeteccao = dados;
  }

  /** Atualiza imediatamente o selo de uma IA quando uma tarefa falha por login expirado ou cota. */
  marcarFalha(id: string, estado: "atencao" | "erro", motivo: string, acaoSugerida?: string) {
    this.falhasRuntime.set(id, {
      estado,
      motivo: motivo.slice(0, 240),
      acaoSugerida: acaoSugerida?.slice(0, 240),
      quando: new Date().toISOString(),
    });
    if (this.ultimoResumo) {
      const selo = this.ultimoResumo.selos.find((s) => s.id === id);
      if (selo) {
        selo.estado = estado;
        selo.motivo = motivo.slice(0, 240);
        selo.acaoSugerida = acaoSugerida?.slice(0, 240);
        selo.checadoEm = new Date().toISOString();
      }
      this.recalcularSupervisor(this.ultimoResumo);
      this.salvarSnapshot(this.ultimoResumo);
    }
  }

  limparFalha(id: string) {
    this.falhasRuntime.delete(id);
  }

  private arquivoSnapshot(): string {
    const base = this.dirDados ? path.resolve(this.dirDados) : pastaDados();
    return path.join(base, "selos-deteccao.json");
  }

  private carregarSnapshot() {
    try {
      const arq = this.arquivoSnapshot();
      if (!existsSync(arq)) return;
      const bruto = JSON.parse(readFileSync(arq, "utf8")) as ResumoSelos;
      if (bruto && Array.isArray(bruto.selos)) this.ultimoResumo = bruto;
    } catch {
      // ignora cache corrompido
    }
  }

  private salvarSnapshot(resumo: ResumoSelos) {
    try {
      const arq = this.arquivoSnapshot();
      mkdirSync(path.dirname(arq), { recursive: true });
      writeFileSync(arq, JSON.stringify(resumo, null, 2) + "\n", "utf8");
    } catch {
      // falha de disco não quebra a detecção
    }
  }

  private recalcularSupervisor(resumo: ResumoSelos) {
    const sup = resumo.selos.find((s) => s.id === resumo.supervisorId);
    resumo.supervisorBloqueado = !sup || sup.estado === "erro";
    const motivoLimpo = (sup?.motivo || "não conectado").replace(/\.+$/, "");
    resumo.avisoTopo = resumo.supervisorBloqueado
      ? `Supervisor (${resumo.supervisorId}) indisponível: ${motivoLimpo}. Novas tarefas aguardam o supervisor voltar.`
      : undefined;
  }

  /**
   * Executa a checagem de detecção (sem gastar cota) e monta os selos de cada IA.
   * Com `apenasConectadas: true` e `semLocais: true`, espelha a regra do KTN-AI.
   */
  async checar(opcoes: { apenasConectadas?: boolean; semLocais?: boolean } = {}): Promise<ResumoSelos> {
    const deteccoes = this.overridesDeteccao ?? (await detectarEquipe());
    const catalogo = new Map(catalogoComEstado().map((c) => [c.cli, c]));
    const registro = carregarRegistro();
    const supervisorId = this.agents?.supervisor?.ia ?? this.escritorio.lerConfig<{ coordenadora?: string }>("runner", {}).coordenadora ?? "claude";
    const estagiariosCfg = this.agents?.estagiarios ?? {};
    const agora = new Date().toISOString();

    const selos: SeloIA[] = [];
    for (const d of deteccoes) {
      const cfg = registro[d.id];
      const prov = cfg?.api?.provedor ? PROVEDORES[cfg.api.provedor] : undefined;
      const ehLocal = !!prov?.local;
      if (opcoes.semLocais && ehLocal) continue;

      const ehSupervisor = d.id === supervisorId;
      const ehEstagiarioConfigurado = d.id in estagiariosCfg && estagiariosCfg[d.id]?.conectado !== false;
      const conectado = ehSupervisor || ehEstagiarioConfigurado || (d.instalado && d.login === "provavel" && d.office === "conectado");

      if (opcoes.apenasConectadas && !ehSupervisor && !ehEstagiarioConfigurado) {
        continue;
      }

      const cat = catalogo.get(d.id);
      const modelosProntos = (cat?.modelos ?? []).filter((m) => m.estado === "ligado").map((m) => m.apelido);
      const modelosFalharam = (cat?.modelos ?? []).filter((m) => m.estado === "indisponivel").map((m) => m.apelido);
      const totalModelos = cat?.modelos.length ?? 0;

      const cota = this.escritorio.cota(d.id);
      const falhaRuntime = this.falhasRuntime.get(d.id);

      let estado: EstadoSelo = "verificado";
      let motivo: string | undefined;
      let acaoSugerida: string | undefined;

      if (falhaRuntime) {
        estado = falhaRuntime.estado;
        motivo = falhaRuntime.motivo;
        acaoSugerida = falhaRuntime.acaoSugerida;
      } else if (!d.instalado) {
        estado = "erro";
        motivo = `${d.nome} não está instalado no PC.`;
        acaoSugerida = `Instale ${d.nome} nas configurações ou pelo terminal.`;
      } else if (d.login === "nao") {
        estado = "erro";
        motivo = `Login de ${d.nome} ausente ou expirado.`;
        acaoSugerida = d.dicaLogin || `Entre de novo em ${d.nome}.`;
      } else if (cota.situacao === "sem_cota") {
        estado = "atencao";
        motivo = `Sem cota no plano até ${cota.renova_em || "renovar"}.`;
        acaoSugerida = "Aguarde a renovação da cota ou use outra IA conectada.";
      } else if (modelosFalharam.length > 0 && modelosProntos.length === 0 && totalModelos > 0) {
        estado = "erro";
        motivo = `Nenhum modelo de ${d.nome} respondeu ao teste.`;
        acaoSugerida = `Clique em "Testar de novo" ou verifique a conta de ${d.nome}.`;
      } else if (modelosFalharam.length > 0 || cota.situacao === "baixa") {
        estado = "atencao";
        motivo =
          modelosFalharam.length > 0
            ? `Modelo(s) indisponível(is): ${modelosFalharam.join(", ")}. O roteador pula só eles.`
            : "Cota baixa no plano.";
      }

      selos.push({
        id: d.id,
        nome: d.nome,
        papel: ehSupervisor ? "supervisor" : "estagiario",
        estado,
        modelosProntos,
        modelosFalharam,
        totalModelos,
        checadoEm: agora,
        motivo,
        acaoSugerida,
        canal: d.api ? "api" : "cli",
        conectado,
        local: ehLocal,
        versao: d.versao,
      });
    }

    // Supervisor sempre primeiro na barra de selos.
    selos.sort((a, b) => (a.papel === "supervisor" ? -1 : b.papel === "supervisor" ? 1 : a.id.localeCompare(b.id)));

    const resumo: ResumoSelos = {
      checadoEm: agora,
      supervisorId,
      supervisorBloqueado: false,
      selos,
    };
    this.recalcularSupervisor(resumo);
    this.ultimoResumo = resumo;
    this.salvarSnapshot(resumo);
    return resumo;
  }

  ultimo(): ResumoSelos | null {
    return this.ultimoResumo;
  }

  /** Retorna true se a IA está apta a receber novas tarefas (não está em erro). */
  estaSaudavel(id: string): boolean {
    const falha = this.falhasRuntime.get(id);
    if (falha?.estado === "erro") return false;
    if (!this.ultimoResumo) return true;
    const selo = this.ultimoResumo.selos.find((s) => s.id === id);
    if (!selo) return false;
    return selo.estado !== "erro";
  }

  supervisorEstaBloqueado(): boolean {
    if (!this.ultimoResumo) return false;
    return this.ultimoResumo.supervisorBloqueado;
  }

  /** Filtra uma lista de IAs candidatas deixando apenas as que não estão com selo vermelho. */
  filtrarDisponiveis(candidatas: string[]): string[] {
    return candidatas.filter((id) => this.estaSaudavel(id));
  }
}
