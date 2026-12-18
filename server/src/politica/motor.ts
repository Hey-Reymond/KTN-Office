import type { ConfigAgents, ConfigPermissions, NivelPolitica } from "../workspace/schemas.js";

/** Lista padrão de domínios sensíveis protegidos (espelha a lista do KTN Bridge). */
export const DOMINIOS_PROTEGIDOS_PADRAO = [
  "itau.com.br",
  "bradesco.com.br",
  "bb.com.br",
  "santander.com.br",
  "caixa.gov.br",
  "nubank.com.br",
  "inter.co",
  "btgpactual.com",
  "c6bank.com.br",
  "sicredi.com.br",
  "sicoob.com.br",
  "banrisul.com.br",
  "original.com.br",
  "neon.com.br",
  "picpay.com",
  "mercadopago.com.br",
  "pagseguro.uol.com.br",
  "paypal.com",
  "stripe.com",
  "wise.com",
  "chase.com",
  "bankofamerica.com",
  "wellsfargo.com",
  "gov.br",
  "receita.fazenda.gov.br",
  "1password.com",
  "bitwarden.com",
  "lastpass.com",
  "dashlane.com",
  "keepersecurity.com",
  "nordpass.com",
  "accounts.google.com",
  "myaccount.google.com",
  "login.microsoftonline.com",
  "account.microsoft.com",
  "appleid.apple.com",
  "icloud.com",
];

/** Compara um padrão com curingas `*` (ex.: `api.*.ler*`, `browser_sandbox.*`) contra o nome da ferramenta. */
export function batePadraoFerramenta(ferramenta: string, padrao: string): boolean {
  const f = ferramenta.trim().toLowerCase();
  const p = padrao.trim().toLowerCase();
  if (!f || !p) return false;
  if (p === "*") return true;
  const escapado = p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escapado}$`).test(f);
}

function bateDominio(host: string, regra: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  const r = regra.toLowerCase().replace(/^\*\./, "").replace(/\.$/, "");
  if (!r) return false;
  return h === r || h.endsWith("." + r);
}

function normalizarHost(urlOuDominio: string): string {
  const s = urlOuDominio.trim().toLowerCase();
  if (!s) return "";
  try {
    const u = /^https?:\/\//i.test(s) ? new URL(s) : new URL(`https://${s}`);
    return u.hostname.replace(/\.$/, "");
  } catch {
    return s.replace(/^www\./, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  }
}

export interface ContextoAvaliacao {
  perfil: string;
  ferramenta: string;
  parametros?: Record<string, unknown>;
  dominio?: string;
  /** true quando a sessão leu conteúdo externo (e-mail de cliente, página web, WhatsApp). */
  conteudoExterno?: boolean;
}

export interface DecisaoPolitica {
  permitido: boolean;
  /** "bloqueado" = nunca executa (perfil sem acesso ou domínio protegido). */
  nivel: NivelPolitica | "bloqueado";
  /** true = precisa parar e aguardar clique do humano na fila única de aprovações. */
  precisaAprovacao: boolean;
  /** Trava inquebrável: ações vermelhas NUNCA oferecem "Sempre permitir". */
  podeSemprePermitir: boolean;
  /** true quando a decisão veio marcada por conteúdo externo (bloqueia autoaprovação). */
  marcadoConteudoExterno: boolean;
  motivo: string;
}

/**
 * Motor de política único (verde / amarelo / vermelho).
 * Pode ser usado tanto no Office (para aprovar) quanto no hub (para conferir antes de executar).
 *
 * Travas inquebráveis (não podem ser desligadas por arquivo):
 * 1. O que não tem regra cai em "vermelho".
 * 2. "vermelho" NUNCA permite "Sempre permitir".
 * 3. Domínios protegidos (bancos, gov.br, cofres, contas Google/Microsoft) continuam sempre bloqueados.
 * 4. Sessão marcada como "leu conteúdo externo" nunca autoaprova ação vermelha.
 */
export class MotorPolitica {
  private dominiosProtegidos: string[];

  constructor(
    private permissions: ConfigPermissions,
    private agents?: ConfigAgents,
  ) {
    const extra = Array.isArray(permissions.travas?.dominiosProtegidos)
      ? permissions.travas.dominiosProtegidos
      : [];
    this.dominiosProtegidos = [...new Set([...DOMINIOS_PROTEGIDOS_PADRAO, ...extra])];
  }

  ehDominioProtegido(urlOuDominio: string): boolean {
    const host = normalizarHost(urlOuDominio);
    if (!host) return false;
    return this.dominiosProtegidos.some((d) => bateDominio(host, d));
  }

  /** Filtra quais ferramentas um perfil tem direito de enxergar. */
  ferramentasVisiveisParaPerfil(perfil: string, todasFerramentas: string[]): string[] {
    const cfg = this.agents?.perfis?.[perfil];
    if (!cfg) return [];
    return todasFerramentas.filter((f) => this.perfilPodeUsar(perfil, f).ok);
  }

  private perfilPodeUsar(perfil: string, ferramenta: string): { ok: boolean; motivo?: string } {
    if (!this.agents || !Object.keys(this.agents.perfis).length) return { ok: true };
    const cfg = this.agents.perfis[perfil];
    if (!cfg) {
      return { ok: false, motivo: `Perfil "${perfil}" não existe em agents.yaml.` };
    }
    if (cfg.semAcessoA.some((p) => batePadraoFerramenta(ferramenta, p))) {
      return { ok: false, motivo: `Perfil "${perfil}" tem acesso proibido à ferramenta "${ferramenta}".` };
    }
    if (cfg.pode.length && !cfg.pode.some((p) => batePadraoFerramenta(ferramenta, p))) {
      return { ok: false, motivo: `Perfil "${perfil}" não tem "${ferramenta}" na lista permitida.` };
    }
    return { ok: true };
  }

  avaliar(ctx: ContextoAvaliacao): DecisaoPolitica {
    const ferramenta = ctx.ferramenta.trim();
    const marcadoExterno = !!ctx.conteudoExterno;

    // 1. Perfil tem acesso a essa ferramenta?
    const acessoPerfil = this.perfilPodeUsar(ctx.perfil, ferramenta);
    if (!acessoPerfil.ok) {
      return {
        permitido: false,
        nivel: "bloqueado",
        precisaAprovacao: false,
        podeSemprePermitir: false,
        marcadoConteudoExterno: marcadoExterno,
        motivo: acessoPerfil.motivo!,
      };
    }

    // 2. Domínio protegido ou fora da lista do perfil?
    if (ctx.dominio) {
      if (this.ehDominioProtegido(ctx.dominio)) {
        return {
          permitido: false,
          nivel: "bloqueado",
          precisaAprovacao: false,
          podeSemprePermitir: false,
          marcadoConteudoExterno: marcadoExterno,
          motivo: `Domínio "${normalizarHost(ctx.dominio)}" é protegido e nunca pode ser controlado por IA.`,
        };
      }
      const dominiosPerfil = this.agents?.perfis?.[ctx.perfil]?.dominios;
      if (dominiosPerfil?.length) {
        const host = normalizarHost(ctx.dominio);
        if (!dominiosPerfil.some((d) => bateDominio(host, d))) {
          return {
            permitido: false,
            nivel: "bloqueado",
            precisaAprovacao: false,
            podeSemprePermitir: false,
            marcadoConteudoExterno: marcadoExterno,
            motivo: `Perfil "${ctx.perfil}" só pode operar nos domínios: ${dominiosPerfil.join(", ")}.`,
          };
        }
      }
    }

    // 3. Classifica por regra (mais específica vence; sem regra -> "vermelho").
    const correspondentes = this.permissions.regras.filter((r) => batePadraoFerramenta(ferramenta, r.ferramenta));
    // Ordena: mais caracteres literais (sem '*') = mais específica.
    correspondentes.sort((a, b) => b.ferramenta.replace(/\*/g, "").length - a.ferramenta.replace(/\*/g, "").length);

    let nivel: NivelPolitica = "vermelho"; // trava: sem regra cai em vermelho
    const regra = correspondentes[0];
    if (regra) {
      nivel = regra.nivel;
      const envia = !!(ctx.parametros?.pressionarEnter || ctx.parametros?.enviar || ctx.parametros?.submit);
      if (regra.seEnviar === "vermelho" && envia) {
        nivel = "vermelho";
      }
    }

    const precisaAprovacao = nivel === "vermelho";
    return {
      permitido: true,
      nivel,
      precisaAprovacao,
      // Trava inquebrável: vermelho NUNCA ganha "Sempre permitir".
      podeSemprePermitir: nivel !== "vermelho" && !marcadoExterno,
      marcadoConteudoExterno: marcadoExterno,
      motivo:
        nivel === "vermelho"
          ? `Ação nível vermelho (${ferramenta}): aguarda aprovação explícita do humano.`
          : nivel === "amarelo"
            ? `Ação nível amarelo (${ferramenta}): executa, registra e avisa na tela.`
            : `Ação nível verde (${ferramenta}): leitura/operação segura, executa e registra.`,
    };
  }
}
