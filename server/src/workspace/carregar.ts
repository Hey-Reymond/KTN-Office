import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import {
  AccountsSchema,
  AgentsSchema,
  PermissionsSchema,
  WorkspaceSchema,
  type ConfigAccounts,
  type ConfigAgents,
  type ConfigPermissions,
  type ConfigWorkspace,
  type PastasWorkspace,
  type UsuarioWorkspace,
} from "./schemas.js";
import { validarSemSegredos } from "./segredos.js";

export interface WorkspaceCarregado {
  dirConfig: string;
  workspace: ConfigWorkspace;
  agents: ConfigAgents;
  permissions: ConfigPermissions;
  accounts: ConfigAccounts;
  prompts: Record<string, string>;
}

function lerJsonSeguro(arquivo: string): unknown {
  const texto = readFileSync(arquivo, "utf8").replace(/^\uFEFF/, "");
  const obj = JSON.parse(texto);
  validarSemSegredos(obj, path.basename(arquivo));
  return obj;
}

function lerYamlSeguro(arquivo: string): unknown {
  const texto = readFileSync(arquivo, "utf8").replace(/^\uFEFF/, "");
  const obj = YAML.parse(texto);
  validarSemSegredos(obj, path.basename(arquivo));
  return obj;
}

/**
 * Carrega e valida os arquivos de configuração do workspace a partir de uma pasta:
 *   workspace.json, agents.yaml (ou .json), permissions.json e accounts.yaml (opcional).
 * Recusa o carregamento se qualquer arquivo contiver segredo literal ou violar o schema.
 */
export function carregarWorkspace(dirConfig: string): WorkspaceCarregado {
  const raiz = path.resolve(dirConfig);
  const arqWorkspace = path.join(raiz, "workspace.json");
  if (!existsSync(arqWorkspace)) {
    throw new Error(`Arquivo workspace.json não encontrado em ${raiz}.`);
  }
  const workspace = WorkspaceSchema.parse(lerJsonSeguro(arqWorkspace));

  const arqAgentsYaml = path.join(raiz, "agents.yaml");
  const arqAgentsYml = path.join(raiz, "agents.yml");
  const arqAgentsJson = path.join(raiz, "agents.json");
  let agentsBruto: unknown = { versao: 1 };
  if (existsSync(arqAgentsYaml)) agentsBruto = lerYamlSeguro(arqAgentsYaml);
  else if (existsSync(arqAgentsYml)) agentsBruto = lerYamlSeguro(arqAgentsYml);
  else if (existsSync(arqAgentsJson)) agentsBruto = lerJsonSeguro(arqAgentsJson);
  const agents = AgentsSchema.parse(agentsBruto);

  const arqPerms = path.join(raiz, "permissions.json");
  const permsBruto = existsSync(arqPerms) ? lerJsonSeguro(arqPerms) : { versao: 1 };
  const permissions = PermissionsSchema.parse(permsBruto);

  const arqAccountsYaml = path.join(raiz, "accounts.yaml");
  const arqAccountsYml = path.join(raiz, "accounts.yml");
  const arqAccountsJson = path.join(raiz, "accounts.json");
  let accountsBruto: unknown = { versao: 1 };
  if (existsSync(arqAccountsYaml)) accountsBruto = lerYamlSeguro(arqAccountsYaml);
  else if (existsSync(arqAccountsYml)) accountsBruto = lerYamlSeguro(arqAccountsYml);
  else if (existsSync(arqAccountsJson)) accountsBruto = lerJsonSeguro(arqAccountsJson);
  const accounts = AccountsSchema.parse(accountsBruto);

  // Carrega prompts internos referenciados nos perfis (também sem segredos).
  const prompts: Record<string, string> = {};
  for (const [perfil, cfg] of Object.entries(agents.perfis)) {
    if (!cfg.prompt) continue;
    const arqPrompt = path.resolve(raiz, cfg.prompt);
    if (!arqPrompt.startsWith(raiz + path.sep)) {
      throw new Error(`Prompt do perfil "${perfil}" aponta para fora da pasta de config.`);
    }
    if (existsSync(arqPrompt)) {
      const conteudo = readFileSync(arqPrompt, "utf8");
      validarSemSegredos(conteudo, `prompts.${perfil}`);
      prompts[perfil] = conteudo;
    }
  }

  return { dirConfig: raiz, workspace, agents, permissions, accounts, prompts };
}

/** Resolve um caminho relativo ou absoluto e garante que está dentro de uma das raízes do workspace. */
export function validarCaminhoRaiz(
  pastas: PastasWorkspace,
  caminhoAlvo: string,
  modo: "ler" | "escrever" = "escrever",
  raizesPermitidas: (keyof PastasWorkspace)[] = ["trabalho", "dados", "biblioteca", "historico"],
): string {
  const alvo = path.resolve(caminhoAlvo);
  const raizes = raizesPermitidas
    .map((k) => pastas[k])
    .filter((v): v is string => !!v)
    .map((v) => path.resolve(v));
  const dentroDeAlguma = raizes.some((r) => alvo === r || alvo.startsWith(r + path.sep));
  if (!dentroDeAlguma) {
    throw new Error(
      `Acesso negado (${modo}): "${alvo}" está fora das pastas permitidas do workspace (${raizes.join(", ")}).`,
    );
  }
  return alvo;
}

/** Atualiza `usuario` (tela Perfil) no workspace.json, validando schema e ausência de segredos. */
export function salvarUsuarioWorkspace(ws: WorkspaceCarregado, usuario: UsuarioWorkspace): WorkspaceCarregado {
  const novoWorkspace = WorkspaceSchema.parse({ ...ws.workspace, usuario });
  validarSemSegredos(novoWorkspace, "workspace.json");
  const arq = path.join(ws.dirConfig, "workspace.json");
  mkdirSync(ws.dirConfig, { recursive: true });
  writeFileSync(arq, JSON.stringify(novoWorkspace, null, 2) + "\n", "utf8");
  ws.workspace = novoWorkspace;
  return ws;
}

/** Atualiza `pastas` (tela Configurações → Pastas) no workspace.json. */
export function salvarPastasWorkspace(ws: WorkspaceCarregado, pastas: PastasWorkspace): WorkspaceCarregado {
  const novoWorkspace = WorkspaceSchema.parse({ ...ws.workspace, pastas });
  validarSemSegredos(novoWorkspace, "workspace.json");
  const arq = path.join(ws.dirConfig, "workspace.json");
  mkdirSync(ws.dirConfig, { recursive: true });
  writeFileSync(arq, JSON.stringify(novoWorkspace, null, 2) + "\n", "utf8");
  ws.workspace = novoWorkspace;
  return ws;
}

/** Atualiza `accounts.yaml` (tela Contas), recusando qualquer valor com cara de senha/token. */
export function salvarAccountsWorkspace(ws: WorkspaceCarregado, accounts: ConfigAccounts): WorkspaceCarregado {
  validarSemSegredos(accounts, "accounts.yaml");
  const validado = AccountsSchema.parse(accounts);
  const arq = path.join(ws.dirConfig, "accounts.yaml");
  mkdirSync(ws.dirConfig, { recursive: true });
  writeFileSync(arq, YAML.stringify(validado), "utf8");
  ws.accounts = validado;
  return ws;
}

/**
 * Resolve uma pasta do workspace respeitando a plataforma atual:
 * no Windows usa o caminho configurado (ex.: D:/KTN/dados);
 * em Linux/macOS, se o caminho tiver letra de drive Windows (ex.: D:/...), mapeia para ~/KTN/<subpasta>
 * (ou KTN_ROOT_DIR/<subpasta>) para não criar pastas literais "D:" no repositório.
 */
export function resolverPastaPlataforma(caminho: string, subpastaFallback: string): string {
  if (process.platform !== "win32" && /^[A-Za-z]:[\\/]/.test(caminho.trim())) {
    const base = process.env.KTN_ROOT_DIR ? path.resolve(process.env.KTN_ROOT_DIR) : path.join(os.homedir(), "KTN");
    return path.join(base, subpastaFallback);
  }
  return path.resolve(caminho);
}

/** Aplica as pastas do workspace nas variáveis de ambiente padrão do KTN-Office. */
export function aplicarPastasWorkspaceNoAmbiente(ws: WorkspaceCarregado) {
  const dados = resolverPastaPlataforma(ws.workspace.pastas.dados, "dados");
  process.env.KTN_DADOS = dados;
  process.env.KTN_BIBLIOTECA = resolverPastaPlataforma(ws.workspace.pastas.biblioteca, "biblioteca");
  process.env.KTN_TRABALHO = resolverPastaPlataforma(ws.workspace.pastas.trabalho, "trabalho");
  process.env.KTN_HISTORICO = ws.workspace.pastas.historico
    ? resolverPastaPlataforma(ws.workspace.pastas.historico, "historico")
    : path.join(dados, "historico");
}
