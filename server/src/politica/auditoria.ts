import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pastaDados } from "../memoria.js";
import { mascararSegredos } from "../workspace/segredos.js";

export interface RegistroAuditoria {
  id: number;
  quando: string;
  agente: string;
  perfil?: string;
  acao: string;
  ferramenta?: string;
  nivel?: "verde" | "amarelo" | "vermelho" | "bloqueado" | "sistema";
  status: "executado" | "aguardando" | "aprovado" | "recusado" | "bloqueado" | "parado" | "erro";
  impacto: string;
  origem?: "local" | "remoto" | "rotina" | "sistema";
  conteudoExterno?: boolean;
  detalhes?: Record<string, unknown>;
}

/**
 * Log de auditoria persistente em disco (JSONL, um arquivo por mês: `auditoria/AAAA-MM.jsonl`).
 * Nunca grava segredos literais (aplica mascaramento automático) e sobrevive ao reiniciar o servidor.
 */
export class LogAuditoria {
  private recentes: RegistroAuditoria[] = [];
  private seq = 1;
  private dirAuditoria: string;

  constructor(dirAuditoria?: string) {
    this.dirAuditoria = dirAuditoria
      ? path.resolve(dirAuditoria)
      : path.join(pastaDados(), "auditoria");
    this.carregarDisco();
  }

  private arquivoMes(data = new Date()): string {
    return path.join(this.dirAuditoria, `${data.toISOString().slice(0, 7)}.jsonl`);
  }

  arquivoAtual(): string {
    return this.arquivoMes();
  }

  private carregarDisco() {
    try {
      if (!existsSync(this.dirAuditoria)) return;
      const arquivos = readdirSync(this.dirAuditoria)
        .filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f))
        .sort()
        .slice(-2);
      const lidos: RegistroAuditoria[] = [];
      for (const arq of arquivos) {
        const linhas = readFileSync(path.join(this.dirAuditoria, arq), "utf8").split("\n");
        for (const linha of linhas) {
          const limpa = linha.trim();
          if (!limpa) continue;
          try {
            const item = JSON.parse(limpa) as RegistroAuditoria;
            if (item && typeof item.quando === "string" && typeof item.acao === "string") {
              lidos.push(item);
            }
          } catch {
            // ignora linha corrompida
          }
        }
      }
      if (lidos.length) {
        const ultimos = lidos.slice(-1000);
        this.recentes = ultimos.reverse();
        const maxId = ultimos.reduce((m, r) => (typeof r.id === "number" && r.id > m ? r.id : m), 0);
        this.seq = maxId + 1;
      }
    } catch {
      // falha ao ler disco não bloqueia a inicialização
    }
  }

  registrar(dados: Omit<RegistroAuditoria, "id" | "quando">): RegistroAuditoria {
    const entrada: RegistroAuditoria = {
      id: this.seq++,
      quando: new Date().toISOString(),
      ...dados,
      impacto: mascararSegredos(dados.impacto).slice(0, 500),
      detalhes: dados.detalhes
        ? (JSON.parse(mascararSegredos(JSON.stringify(dados.detalhes))) as Record<string, unknown>)
        : undefined,
    };
    this.recentes.unshift(entrada);
    if (this.recentes.length > 1000) this.recentes.length = 1000;
    try {
      mkdirSync(this.dirAuditoria, { recursive: true, mode: 0o700 });
      appendFileSync(this.arquivoMes(new Date(entrada.quando)), JSON.stringify(entrada) + "\n", { mode: 0o600 });
    } catch {
      // não derruba o servidor se disco falhar
    }
    return entrada;
  }

  listar(limite = 100): RegistroAuditoria[] {
    return this.recentes.slice(0, limite);
  }
}
