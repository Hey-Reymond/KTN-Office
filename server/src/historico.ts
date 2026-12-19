import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { nomeSeguro } from "./anexos.js";
import { nomeDoChat, pastaBiblioteca } from "./biblioteca.js";
import type { Conversa, Escritorio, Mensagem } from "./db.js";
import { lerMemoria, pastaDados } from "./memoria.js";

export interface ArquivoConversa {
  nome: string;
  categoria: "anexos" | "entregas";
  caminhoRelativo: string;
  bytes: number;
  modificado: number;
}

export interface StatusHistorico {
  pasta: string;
  totalConversas: number;
  totalMensagens: number;
  totalArquivos: number;
  bytesTotais: number;
}

const slug = (s: string) =>
  String(s)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50) || "sem-titulo";

/** Pasta raiz onde ficam salvos permanentemente todas as conversas, memórias e arquivos. */
export function pastaHistorico(esc?: Escritorio): string {
  const cfg = esc?.lerConfig<string>("historicoPasta", "")?.trim();
  if (cfg) return path.resolve(cfg);
  if (process.env.KTN_HISTORICO?.trim()) return path.resolve(process.env.KTN_HISTORICO.trim());
  return path.join(pastaDados(), "historico");
}

/** Altera em tempo real a pasta de histórico e garante que ela exista no disco. */
export function definirPastaHistorico(esc: Escritorio, novaPasta: string): string {
  const limpa = novaPasta.trim().replace(/^"(.*)"$/, "$1");
  if (!limpa) throw new Error("Informe o caminho da pasta de histórico.");
  const resolvida = path.resolve(limpa);
  mkdirSync(path.join(resolvida, "conversas"), { recursive: true });
  esc.gravarConfig("historicoPasta", resolvida);
  process.env.KTN_HISTORICO = resolvida;
  return resolvida;
}

/** Localiza (ou cria) a pasta permanente de uma conversa usando prefixo numérico fixo `<id>-<slug>`. */
export function pastaConversaHistorico(esc: Escritorio, conversaId: number, tituloFallback?: string): string {
  const raiz = path.join(pastaHistorico(esc), "conversas");
  const prefixo = `${String(conversaId).padStart(4, "0")}-`;
  if (existsSync(raiz)) {
    try {
      const existente = readdirSync(raiz, { withFileTypes: true }).find(
        (d) => d.isDirectory() && d.name.startsWith(prefixo),
      );
      if (existente) return path.join(raiz, existente.name);
    } catch {
      // ignora erro de leitura
    }
  }
  const conv = esc.conversa(conversaId);
  const nome = `${prefixo}${slug(conv?.titulo ?? tituloFallback ?? `chat-${conversaId}`)}`;
  return path.join(raiz, nome);
}

function formatarMensagemMd(m: Mensagem): string {
  const autor =
    m.de === "humano"
      ? "Você"
      : m.de === "agenda"
        ? "Agendamento"
        : m.de === "escritorio"
          ? "Sistema"
          : m.de;
  const destino = m.para && m.para !== "humano" ? ` → ${m.para}` : "";
  const data = m.criada_em || new Date().toISOString();
  return `### ${autor}${destino} · \`${data}\` (#${m.id})\n\n${m.texto.trim()}\n\n---\n\n`;
}

function gravarMeta(dir: string, conv: Conversa) {
  const arq = path.join(dir, "meta.json");
  writeFileSync(
    arq,
    JSON.stringify(
      {
        id: conv.id,
        titulo: conv.titulo,
        pastaTrabalho: conv.pasta,
        criada_em: conv.criada_em,
        atualizada_em: conv.atualizada_em,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
}

/**
 * Espelha uma mensagem enviada/recebida nos arquivos permanentes da conversa:
 *   - conversa.md (leitura humana)
 *   - mensagens.jsonl (log estruturado completo)
 */
export function espelharMensagemNoHistorico(esc: Escritorio, m: Mensagem): void {
  if (!m.conversa_id) return;
  if (m.de !== "humano" && m.de !== "agenda" && m.de !== "escritorio" && m.para !== "humano") return;
  try {
    const conv = esc.conversa(m.conversa_id);
    if (!conv) return;
    const dir = pastaConversaHistorico(esc, conv.id, conv.titulo);
    mkdirSync(dir, { recursive: true });
    gravarMeta(dir, conv);

    const arqMd = path.join(dir, "conversa.md");
    if (!existsSync(arqMd)) {
      writeFileSync(arqMd, `# ${conv.titulo}\n\n- Chat #${conv.id}\n- Criado em: ${conv.criada_em}\n\n---\n\n`, "utf8");
    }
    appendFileSync(arqMd, formatarMensagemMd(m), "utf8");

    const arqJsonl = path.join(dir, "mensagens.jsonl");
    appendFileSync(
      arqJsonl,
      JSON.stringify({
        id: m.id,
        de: m.de,
        para: m.para,
        texto: m.texto,
        tarefa_id: m.tarefa_id,
        equipe: m.equipe ?? null,
        modo: m.modo ?? null,
        criada_em: m.criada_em,
      }) + "\n",
      "utf8",
    );
  } catch {
    // espelhamento em disco nunca deve travar o envio de mensagens no chat
  }
}

/** Sincroniza o arquivo `memoria.md` de uma conversa para a pasta permanente de histórico. */
export function sincronizarMemoriaNoHistorico(esc: Escritorio, conversaId: number): void {
  try {
    const conv = esc.conversa(conversaId);
    if (!conv) return;
    const conteudo = lerMemoria(conversaId);
    if (!conteudo) return;
    const dir = pastaConversaHistorico(esc, conv.id, conv.titulo);
    mkdirSync(dir, { recursive: true });
    gravarMeta(dir, conv);
    writeFileSync(path.join(dir, "memoria.md"), conteudo, "utf8");
  } catch {
    // ignora falha silenciosa de disco
  }
}

/** Copia um anexo enviado ou uma entrega de IA para `arquivos/<categoria>/` dentro do histórico da conversa. */
export function arquivarArquivoNaConversa(
  esc: Escritorio,
  conversaId: number | null | undefined,
  caminhoOrigem: string,
  categoria: "anexos" | "entregas",
): string | null {
  if (!conversaId || !caminhoOrigem || !existsSync(caminhoOrigem)) return null;
  try {
    const conv = esc.conversa(conversaId);
    if (!conv) return null;
    const dir = pastaConversaHistorico(esc, conv.id, conv.titulo);
    const destinoDir = path.join(dir, "arquivos", categoria);
    mkdirSync(destinoDir, { recursive: true });
    gravarMeta(dir, conv);
    const nome = nomeSeguro(path.basename(caminhoOrigem));
    const destino = path.join(destinoDir, nome);
    if (!existsSync(destino)) {
      copyFileSync(caminhoOrigem, destino);
    }
    return destino;
  } catch {
    return null;
  }
}

/** Regrava `meta.json` quando a conversa é renomeada (sem mover nem perder arquivos). */
export function atualizarMetaConversaHistorico(esc: Escritorio, conversaId: number): void {
  try {
    const conv = esc.conversa(conversaId);
    if (!conv) return;
    const dir = pastaConversaHistorico(esc, conv.id, conv.titulo);
    if (!existsSync(dir)) return;
    gravarMeta(dir, conv);
  } catch {
    // ignora
  }
}

/** Remove o histórico em disco quando o usuário apaga explicitamente uma conversa. */
export function apagarHistoricoConversa(esc: Escritorio, conversaId: number): void {
  try {
    const raiz = path.join(pastaHistorico(esc), "conversas");
    if (!existsSync(raiz)) return;
    const prefixo = `${String(conversaId).padStart(4, "0")}-`;
    for (const d of readdirSync(raiz, { withFileTypes: true })) {
      if (d.isDirectory() && d.name.startsWith(prefixo)) {
        rmSync(path.join(raiz, d.name), { recursive: true, force: true });
      }
    }
  } catch {
    // ignora
  }
}

/** Lista todos os arquivos (anexos e entregas) preservados no histórico de uma conversa. */
export function listarArquivosDaConversa(esc: Escritorio, conversaId: number): ArquivoConversa[] {
  const dir = pastaConversaHistorico(esc, conversaId);
  const raizArquivos = path.join(dir, "arquivos");
  const itens: ArquivoConversa[] = [];
  for (const categoria of ["anexos", "entregas"] as const) {
    const sub = path.join(raizArquivos, categoria);
    if (!existsSync(sub)) continue;
    for (const arq of readdirSync(sub, { withFileTypes: true })) {
      if (!arq.isFile()) continue;
      const full = path.join(sub, arq.name);
      const st = statSync(full);
      itens.push({
        nome: arq.name,
        categoria,
        caminhoRelativo: `${categoria}/${arq.name}`,
        bytes: st.size,
        modificado: st.mtimeMs,
      });
    }
  }
  return itens.sort((a, b) => b.modificado - a.modificado);
}

const MIME_POR_EXT: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jsonl": "application/x-ndjson; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

/** Lê com segurança um arquivo arquivado de uma conversa (bloqueando path traversal). */
export function lerArquivoDaConversa(
  esc: Escritorio,
  conversaId: number,
  caminhoRelativo: string,
): { caminho: string; nome: string; bytes: number; mime: string; buffer: Buffer } {
  const dir = pastaConversaHistorico(esc, conversaId);
  const raiz = path.resolve(path.join(dir, "arquivos"));
  const alvo = path.resolve(raiz, caminhoRelativo.replace(/^[/\\]+/, ""));
  if (!alvo.startsWith(raiz + path.sep) || !existsSync(alvo) || !statSync(alvo).isFile()) {
    throw new Error("Arquivo não encontrado no histórico desta conversa.");
  }
  const st = statSync(alvo);
  if (st.size > 25 * 1024 * 1024) {
    throw new Error("Arquivo acima de 25 MB para visualização direta.");
  }
  const ext = path.extname(alvo).toLowerCase();
  return {
    caminho: alvo,
    nome: path.basename(alvo),
    bytes: st.size,
    mime: MIME_POR_EXT[ext] ?? "application/octet-stream",
    buffer: readFileSync(alvo),
  };
}

/**
 * Sincroniza (ou migra) TODAS as conversas do banco, memórias e anexos/entregas da Biblioteca
 * para a pasta de histórico atualmente configurada.
 */
export function sincronizarTodoHistorico(esc: Escritorio): StatusHistorico {
  const raiz = pastaHistorico(esc);
  mkdirSync(path.join(raiz, "conversas"), { recursive: true });

  const conversas = esc.listarConversas();
  for (const conv of conversas) {
    const dir = pastaConversaHistorico(esc, conv.id, conv.titulo);
    mkdirSync(dir, { recursive: true });
    gravarMeta(dir, conv);

    // Reescreve conversa.md e mensagens.jsonl completos a partir do SQLite (sem limite de 400!)
    const todas = esc.todasMensagensConversa(conv.id);
    const mdCab = `# ${conv.titulo}\n\n- Chat #${conv.id}\n- Criado em: ${conv.criada_em}\n\n---\n\n`;
    writeFileSync(path.join(dir, "conversa.md"), mdCab + todas.map(formatarMensagemMd).join(""), "utf8");
    writeFileSync(
      path.join(dir, "mensagens.jsonl"),
      todas
        .map((m) =>
          JSON.stringify({
            id: m.id,
            de: m.de,
            para: m.para,
            texto: m.texto,
            tarefa_id: m.tarefa_id,
            equipe: m.equipe ?? null,
            modo: m.modo ?? null,
            criada_em: m.criada_em,
          }),
        )
        .join("\n") + (todas.length ? "\n" : ""),
      "utf8",
    );

    // Espelha memoria.md
    sincronizarMemoriaNoHistorico(esc, conv.id);

    // Copia anexos e entregas já existentes na Biblioteca para esta conversa
    const pastaBib = pastaBiblioteca(esc);
    const nomeChatBib = nomeDoChat(esc, conv.id);
    for (const cat of ["anexos", "entregas"] as const) {
      const origem = path.join(pastaBib, cat, nomeChatBib);
      if (!existsSync(origem)) continue;
      for (const f of readdirSync(origem, { withFileTypes: true })) {
        if (f.isFile()) arquivarArquivoNaConversa(esc, conv.id, path.join(origem, f.name), cat);
      }
    }
  }

  return statusHistorico(esc);
}

function somarTamanhoPasta(dir: string): { arquivos: number; bytes: number } {
  if (!existsSync(dir)) return { arquivos: 0, bytes: 0 };
  let arquivos = 0;
  let bytes = 0;
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      const sub = somarTamanhoPasta(full);
      arquivos += sub.arquivos;
      bytes += sub.bytes;
    } else if (item.isFile()) {
      arquivos += 1;
      bytes += statSync(full).size;
    }
  }
  return { arquivos, bytes };
}

/** Retorna resumo atual da pasta de histórico configurada. */
export function statusHistorico(esc: Escritorio): StatusHistorico {
  const pasta = pastaHistorico(esc);
  const conversas = esc.listarConversas();
  let totalMensagens = 0;
  let totalArquivos = 0;
  for (const c of conversas) {
    totalMensagens += esc.contarMensagensConversa(c.id);
    totalArquivos += listarArquivosDaConversa(esc, c.id).length;
  }
  const { bytes } = somarTamanhoPasta(path.join(pasta, "conversas"));
  return {
    pasta,
    totalConversas: conversas.length,
    totalMensagens,
    totalArquivos,
    bytesTotais: bytes,
  };
}
