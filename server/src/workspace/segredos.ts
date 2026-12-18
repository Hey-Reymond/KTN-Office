import { execFileSync } from "node:child_process";

/**
 * Padrões que indicam segredo/credencial em texto puro (token, chave de API, senha, chave privada).
 * Arquivos de workspace (mesmo em repositórios privados) nunca podem conter segredos literais:
 * use sempre referências `secret://<nome>` apontando para o cofre do sistema.
 */
const PADROES_SEGREDO: { nome: string; regex: RegExp }[] = [
  { nome: "chave Anthropic/OpenAI (sk-...)", regex: /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/ },
  { nome: "token GitHub (ghp_/gho_/github_pat_)", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { nome: "chave Google API (AIza...)", regex: /\bAIza[0-9A-Za-z_-]{25,}\b/ },
  { nome: "chave xAI (xai-...)", regex: /\bxai-[A-Za-z0-9_-]{16,}\b/ },
  { nome: "chave Resend (re_...)", regex: /\bre_[A-Za-z0-9_-]{16,}\b/ },
  { nome: "chave AWS (AKIA...)", regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { nome: "cabeçalho Bearer/Basic", regex: /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}\b/i },
  { nome: "token JWT", regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { nome: "chave privada PEM", regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { nome: "URL com credencial embutida", regex: /\bhttps?:\/\/[^/\s:@]+:[^/\s@]{4,}@[^\s/]+/i },
];

const CHAVES_SENSIVEIS = /^(?:senha|password|passwd|secret|segredo|token|api[_-]?key|chave|login|oauth|credencial|credential|private[_-]?key|access[_-]?token|refresh[_-]?token|cookie|pin|totp|2fa|recovery)$/i;

export const REF_SEGREDO_REGEX = /^secret:\/\/[a-z0-9][a-z0-9._-]{0,127}$/i;

export function ehReferenciaSegredo(valor: string): boolean {
  return REF_SEGREDO_REGEX.test(valor.trim());
}

export function nomeDoSegredo(referencia: string): string {
  const limpo = referencia.trim();
  if (!ehReferenciaSegredo(limpo)) {
    throw new Error(`Referência de segredo inválida: "${referencia}". Use o formato secret://<nome>.`);
  }
  return limpo.slice("secret://".length);
}

/** Verifica se uma string isolada parece conter um segredo literal. */
export function detectarSegredoNoTexto(texto: string): string | null {
  const limpo = texto.trim();
  if (!limpo || ehReferenciaSegredo(limpo)) return null;
  for (const p of PADROES_SEGREDO) {
    if (p.regex.test(limpo)) return p.nome;
  }
  return null;
}

/**
 * Varre recursivamente um objeto de configuração (JSON/YAML) e lança erro se encontrar
 * qualquer segredo literal ou campo sensível que não use `secret://<nome>`.
 */
export function validarSemSegredos(valor: unknown, caminho = "raiz"): void {
  if (typeof valor === "string") {
    const achado = detectarSegredoNoTexto(valor);
    if (achado) {
      throw new Error(
        `Segredo recusado em "${caminho}": valor parece conter ${achado}. Guarde no cofre do sistema e use "secret://<nome>".`,
      );
    }
    return;
  }
  if (Array.isArray(valor)) {
    valor.forEach((item, idx) => validarSemSegredos(item, `${caminho}[${idx}]`));
    return;
  }
  if (valor && typeof valor === "object") {
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
      const prox = `${caminho}.${k}`;
      if (CHAVES_SENSIVEIS.test(k) && typeof v === "string" && v.trim() !== "") {
        if (!ehReferenciaSegredo(v)) {
          throw new Error(
            `Segredo recusado em "${prox}": campo sensível deve apontar para o cofre no formato "secret://<nome>", nunca valor literal.`,
          );
        }
        continue;
      }
      validarSemSegredos(v, prox);
    }
  }
}

/** Remove ou mascara valores parecidos com segredo antes de gravar em logs. */
export function mascararSegredos(texto: string): string {
  let out = texto;
  for (const p of PADROES_SEGREDO) {
    out = out.replace(new RegExp(p.regex.source, p.regex.flags.includes("g") ? p.regex.flags : p.regex.flags + "g"), "[segredo-oculto]");
  }
  return out;
}

/** Interface do cofre do sistema (Credential Manager no Windows, Keychain no macOS, Secret Service no Linux). */
export interface CofreSegredos {
  obter(nome: string): string | null;
  definir(nome: string, valor: string): void;
  remover(nome: string): boolean;
  existe(nome: string): boolean;
}

/** Cofre em memória para testes automatizados e ambientes sem serviço gráfico de keyring. */
export class CofreMemoria implements CofreSegredos {
  private mapa = new Map<string, string>();
  constructor(iniciais: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(iniciais)) this.mapa.set(k, v);
  }
  obter(nome: string): string | null {
    return this.mapa.get(nome) ?? null;
  }
  definir(nome: string, valor: string): void {
    if (!/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(nome)) throw new Error(`Nome de segredo inválido: "${nome}".`);
    this.mapa.set(nome, valor);
  }
  remover(nome: string): boolean {
    return this.mapa.delete(nome);
  }
  existe(nome: string): boolean {
    return this.mapa.has(nome);
  }
}

/**
 * Cofre integrado ao sistema operacional (sem gravar segredos em arquivos do repositório).
 * - Windows: Windows Credential Manager via PowerShell (PasswordVault / cmdkey fallback)
 * - macOS: Keychain (`security`)
 * - Linux: Secret Service (`secret-tool`)
 * Também aceita sobrescrita via variável de ambiente `KTN_SECRET_<NOME>` (útil em CI/testes).
 */
export class CofreSistema implements CofreSegredos {
  constructor(private servico = "ktn-workspace") {}

  private validarNome(nome: string) {
    if (!/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(nome)) {
      throw new Error(`Nome de segredo inválido: "${nome}".`);
    }
  }

  private envKey(nome: string): string {
    return "KTN_SECRET_" + nome.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  }

  obter(nome: string): string | null {
    this.validarNome(nome);
    const deEnv = process.env[this.envKey(nome)];
    if (deEnv) return deEnv;
    try {
      if (process.platform === "darwin") {
        return execFileSync("security", ["find-generic-password", "-s", this.servico, "-a", nome, "-w"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 5000,
        }).trim();
      }
      if (process.platform === "linux") {
        return execFileSync("secret-tool", ["lookup", "service", this.servico, "account", nome], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 5000,
        }).trim();
      }
      if (process.platform === "win32") {
        const script = `
          $vault = New-Object Windows.Security.Credentials.PasswordVault
          $cred = $vault.Retrieve('${this.servico}', '${nome}')
          $cred.RetrievePassword()
          Write-Output $cred.Password
        `;
        return execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 8000,
        }).trim();
      }
    } catch {
      return null;
    }
    return null;
  }

  definir(nome: string, valor: string): void {
    this.validarNome(nome);
    if (process.platform === "darwin") {
      execFileSync("security", ["add-generic-password", "-U", "-s", this.servico, "-a", nome, "-w", valor], {
        stdio: "ignore",
        timeout: 5000,
      });
      return;
    }
    if (process.platform === "linux") {
      execFileSync("secret-tool", ["store", `--label=${this.servico}:${nome}`, "service", this.servico, "account", nome], {
        input: valor,
        stdio: ["pipe", "ignore", "ignore"],
        timeout: 5000,
      });
      return;
    }
    if (process.platform === "win32") {
      const script = `
        $vault = New-Object Windows.Security.Credentials.PasswordVault
        $pw = [Console]::In.ReadToEnd()
        $cred = New-Object Windows.Security.Credentials.PasswordCredential('${this.servico}', '${nome}', $pw)
        $vault.Add($cred)
      `;
      execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
        input: valor,
        stdio: ["pipe", "ignore", "ignore"],
        timeout: 8000,
      });
      return;
    }
    throw new Error(`Cofre nativo não suportado nesta plataforma (${process.platform}).`);
  }

  remover(nome: string): boolean {
    this.validarNome(nome);
    try {
      if (process.platform === "darwin") {
        execFileSync("security", ["delete-generic-password", "-s", this.servico, "-a", nome], { stdio: "ignore", timeout: 5000 });
        return true;
      }
      if (process.platform === "linux") {
        execFileSync("secret-tool", ["clear", "service", this.servico, "account", nome], { stdio: "ignore", timeout: 5000 });
        return true;
      }
      if (process.platform === "win32") {
        const script = `
          $vault = New-Object Windows.Security.Credentials.PasswordVault
          $cred = $vault.Retrieve('${this.servico}', '${nome}')
          $vault.Remove($cred)
        `;
        execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "ignore", timeout: 8000 });
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  existe(nome: string): boolean {
    return this.obter(nome) !== null;
  }
}

/** Resolve uma string `secret://<nome>` no cofre informado; devolve null se não existir. */
export function resolverSegredo(referencia: string, cofre: CofreSegredos): string | null {
  const nome = nomeDoSegredo(referencia);
  return cofre.obter(nome);
}
