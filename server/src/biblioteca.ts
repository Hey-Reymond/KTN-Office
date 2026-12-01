import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { nomeSeguro } from "./anexos.js";
import type { Escritorio, Tarefa } from "./db.js";

/**
 * Biblioteca: uma pasta no PC compartilhada por TODOS os chats e TODAS as IAs.
 *   repos/<dono>/<repo>   clones do GitHub (clona uma vez, depois só atualiza)
 *   anexos/<chat>/        arquivos que o humano anexou
 *   entregas/<chat>/      o resultado de cada parte, em .md (qual IA, qual modelo)
 * Só entra o que o humano anexa e o que as IAs entregam: nada de senhas ou login dos CLIs.
 */
export function pastaBiblioteca(esc?: Escritorio): string {
  return esc?.lerConfig<{ pasta?: string }>("biblioteca", {}).pasta || process.env.KTN_BIBLIOTECA || path.join(os.homedir(), "KTN-Office-biblioteca");
}

/** "Placa de vídeo / até 3 mil" → "placa-de-vídeo-até-3-mil" (só letras e números, seguro no Windows). */
const slug = (s: string) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "sem-titulo";

/** "0007-melhor-placa-de-video": o mesmo nome em anexos/ e entregas/. */
export function nomeDoChat(esc: Escritorio, conversaId: number | null | undefined): string {
  const c = conversaId ? esc.conversa(conversaId) : undefined;
  return c ? `${String(c.id).padStart(4, "0")}-${slug(c.titulo)}` : "sem-chat";
}

export const pastaAnexos = (esc: Escritorio, conversaId: number | null | undefined) =>
  path.join(pastaBiblioteca(esc), "anexos", nomeDoChat(esc, conversaId));

export function pastaRepo(esc: Escritorio, repo: string): string {
  const [dono, nome] = repo.split("/");
  return path.join(pastaBiblioteca(esc), "repos", nomeSeguro(dono), nomeSeguro(nome));
}

/** Salva o resultado de uma parte entregue. Devolve o caminho do .md. */
export function salvarEntregaNaBiblioteca(esc: Escritorio, t: Tarefa, modelo?: string): string {
  const pasta = path.join(pastaBiblioteca(esc), "entregas", nomeDoChat(esc, t.conversa_id));
  mkdirSync(pasta, { recursive: true });
  const arq = path.join(pasta, `${String(t.id).padStart(5, "0")}-${slug(t.titulo)}.md`);
  const ia = t.responsavel || t.para || "?";
  const cab = [
    `# ${t.titulo}`,
    "",
    `- IA: ${ia}${modelo ? ` (modelo ${modelo})` : ""}`,
    `- Tarefa: #${t.id}${t.projeto_id ? ` do projeto #${t.projeto_id}` : ""}`,
    `- Chat: ${esc.conversa(t.conversa_id ?? 0)?.titulo ?? "—"}`,
    `- Entregue em: ${new Date().toLocaleString("pt-BR")}`,
    "",
    "---",
    "",
  ].join("\n");
  writeFileSync(arq, cab + (t.resultado ?? "") + "\n");
  return arq;
}

export type TipoItem = "repo" | "anexo" | "entrega";
export interface ItemBiblioteca { tipo: TipoItem; nome: string; chat: string; caminho: string; bytes: number; modificado: number }

function arquivosDe(raiz: string, tipo: TipoItem): ItemBiblioteca[] {
  if (!existsSync(raiz)) return [];
  const itens: ItemBiblioteca[] = [];
  for (const grupo of readdirSync(raiz, { withFileTypes: true })) {
    if (!grupo.isDirectory()) continue;
    for (const f of readdirSync(path.join(raiz, grupo.name), { withFileTypes: true })) {
      const caminho = path.join(raiz, grupo.name, f.name);
      const st = statSync(caminho);
      if (tipo === "repo" ? !f.isDirectory() : !f.isFile()) continue;
      itens.push({ tipo, nome: tipo === "repo" ? `${grupo.name}/${f.name}` : f.name, chat: tipo === "repo" ? "" : grupo.name, caminho, bytes: tipo === "repo" ? 0 : st.size, modificado: st.mtimeMs });
    }
  }
  return itens;
}

/** Lista (e procura) o que está na biblioteca. A busca olha o nome, o chat e o texto das entregas. */
export function listarBiblioteca(esc: Escritorio, busca = "", tipo?: TipoItem, limite = 200): ItemBiblioteca[] {
  const raiz = pastaBiblioteca(esc);
  let itens = [
    ...arquivosDe(path.join(raiz, "repos"), "repo"),
    ...arquivosDe(path.join(raiz, "anexos"), "anexo"),
    ...arquivosDe(path.join(raiz, "entregas"), "entrega"),
  ];
  if (tipo) itens = itens.filter((i) => i.tipo === tipo);
  const termos = busca.toLowerCase().split(/\s+/).filter(Boolean);
  if (termos.length) {
    itens = itens.filter((i) => {
      let alvo = `${i.nome} ${i.chat}`.toLowerCase();
      if (i.tipo === "entrega" && i.bytes < 1024 * 1024) alvo += " " + readFileSync(i.caminho, "utf8").toLowerCase();
      return termos.every((t) => alvo.includes(t));
    });
  }
  return itens.sort((a, b) => b.modificado - a.modificado).slice(0, limite);
}

/** Garante que o caminho está DENTRO da biblioteca (nada de ../ para fora). */
export function dentroDaBiblioteca(esc: Escritorio, caminho: string): string {
  const raiz = path.resolve(pastaBiblioteca(esc));
  const alvo = path.resolve(raiz, caminho);
  if (alvo !== raiz && !alvo.startsWith(raiz + path.sep)) throw new Error("Esse caminho não fica dentro da biblioteca.");
  if (!existsSync(alvo)) throw new Error(`Não existe: ${alvo}`);
  return alvo;
}

/** Texto de uma entrega ou anexo de texto (até 200 KB). */
export function lerDaBiblioteca(esc: Escritorio, caminho: string): string {
  const alvo = dentroDaBiblioteca(esc, caminho);
  const st = statSync(alvo);
  if (st.isDirectory()) return readdirSync(alvo).join("\n");
  const buf = readFileSync(alvo);
  if (buf.subarray(0, 8000).includes(0)) return `(arquivo binário, ${st.size} bytes: abra pelo caminho ${alvo})`;
  const txt = buf.toString("utf8");
  return txt.length > 200_000 ? txt.slice(0, 200_000) + "\n…(cortado)" : txt;
}

/** Abre um arquivo ou pasta da biblioteca no programa padrão do sistema. */
export function abrirNoSistema(esc: Escritorio, caminho: string) {
  const alvo = dentroDaBiblioteca(esc, caminho);
  const [cmd, args] = process.platform === "win32" ? ["explorer.exe", [alvo]] : process.platform === "darwin" ? ["open", [alvo]] : ["xdg-open", [alvo]];
  spawn(cmd, args as string[], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}
