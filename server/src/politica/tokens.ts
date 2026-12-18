import crypto from "node:crypto";

export interface SessaoAgente {
  token: string;
  agente: string;
  perfil: string;
  conversaId?: number | null;
  tarefaId?: number | null;
  frenteId?: string | null;
  conteudoExterno: boolean;
  criadoEm: number;
  expiraEm: number;
}

/**
 * Emite e valida tokens criptográficos por sessão de agente.
 * Substitui o `?agent=<nome>` falsificável: cada agente recebe um token vinculado ao seu perfil
 * e à sua sessão; sem token válido, a chamada é recusada.
 */
export class GerenciadorTokensAgente {
  private sessoes = new Map<string, SessaoAgente>();

  emitir(dados: {
    agente: string;
    perfil: string;
    conversaId?: number | null;
    tarefaId?: number | null;
    frenteId?: string | null;
    ttlMs?: number;
  }): SessaoAgente {
    const token = "ktn_ag_" + crypto.randomBytes(24).toString("hex");
    const agora = Date.now();
    const sessao: SessaoAgente = {
      token,
      agente: dados.agente.trim().toLowerCase(),
      perfil: dados.perfil.trim().toLowerCase(),
      conversaId: dados.conversaId ?? null,
      tarefaId: dados.tarefaId ?? null,
      frenteId: dados.frenteId ?? null,
      conteudoExterno: false,
      criadoEm: agora,
      expiraEm: agora + (dados.ttlMs ?? 4 * 3_600_000),
    };
    this.sessoes.set(token, sessao);
    return sessao;
  }

  /** Valida um token em tempo constante e devolve a sessão (ou null se inválido/expirado). */
  validar(token: string | undefined | null): SessaoAgente | null {
    if (!token || typeof token !== "string") return null;
    const limpo = token.replace(/^Bearer\s+/i, "").trim();
    if (!limpo) return null;
    const agora = Date.now();
    const alvo = Buffer.from(limpo);
    for (const [chave, sessao] of this.sessoes.entries()) {
      const ref = Buffer.from(chave);
      if (ref.length === alvo.length && crypto.timingSafeEqual(ref, alvo)) {
        if (sessao.expiraEm <= agora) {
          this.sessoes.delete(chave);
          return null;
        }
        return sessao;
      }
    }
    return null;
  }

  /** Marca a sessão como "leu conteúdo externo" (bloqueia autoaprovação e aparece no cartão). */
  marcarConteudoExterno(token: string): boolean {
    const s = this.validar(token);
    if (!s) return false;
    s.conteudoExterno = true;
    return true;
  }

  revogar(token: string): boolean {
    return this.sessoes.delete(token.replace(/^Bearer\s+/i, "").trim());
  }

  /** Chamado no "Parar tudo": invalida imediatamente todos os tokens ativos. */
  revogarTodos(): number {
    const qtd = this.sessoes.size;
    this.sessoes.clear();
    return qtd;
  }

  ativos(): Omit<SessaoAgente, "token">[] {
    const agora = Date.now();
    const lista: Omit<SessaoAgente, "token">[] = [];
    for (const [chave, s] of this.sessoes.entries()) {
      if (s.expiraEm <= agora) {
        this.sessoes.delete(chave);
        continue;
      }
      const { token: _oculto, ...publico } = s;
      lista.push(publico);
    }
    return lista;
  }
}
