import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { iniciarOffice } from "../src/index.js";

const tmp = mkdtempSync(path.join(os.tmpdir(), "ktn-office-hist-"));
const dirDados = path.join(tmp, "dados");
const dirBib = path.join(tmp, "biblioteca");
const dirHist1 = path.join(tmp, "historico-v1");
const dirHist2 = path.join(tmp, "historico-v2");
mkdirSync(dirDados, { recursive: true });
const dbArq = path.join(dirDados, "office.db");

process.env.KTN_DADOS = dirDados;
process.env.KTN_BIBLIOTECA = dirBib;
process.env.KTN_HISTORICO = dirHist1;

const srv = await iniciarOffice({
  porta: 0,
  arquivoDb: dbArq,
  iniciarRunner: false,
  exigirTokenAgente: false,
});

const base = `http://127.0.0.1:${srv.porta}`;

async function reqJson(rota: string, init?: RequestInit) {
  const r = await fetch(`${base}${rota}`, init);
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
}

try {
  // 1. Cria Chat 1 com 55 mensagens + anexo + memória
  const c1 = srv.escritorio.criarConversa("Projeto Site Institucional");
  const mAnexo = await reqJson("/api/mensagem", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-KTN": "1" },
    body: JSON.stringify({
      conversa_id: c1.id,
      texto: "Segue o briefing inicial da arquitetura.",
      anexos: [{ nome: "briefing-site.txt", dados: Buffer.from("Paleta azul petróleo e prazo sexta-feira.").toString("base64") }],
    }),
  });
  assert.equal(mAnexo.status, 200);

  for (let i = 2; i <= 55; i++) {
    if (i % 2 === 0) {
      srv.escritorio.enviarMensagem("claude", "humano", `Resposta #${i} sobre DNS e hospedagem.`, null, c1.id);
    } else {
      srv.escritorio.enviarMensagem("humano", "claude", `Pergunta #${i} sobre seção ${i}.`, null, c1.id);
    }
  }

  const rMem = await reqJson("/api/memoria", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-KTN": "1" },
    body: JSON.stringify({ id: c1.id, texto: "- Domínio principal usa Cloudflare.\n- Palavra-chave secreta: ORBITAL-99." }),
  });
  assert.equal(rMem.status, 200);

  // 2. Cria Chat 2 e enche com 420 mensagens para provar que Chat 1 NÃO some (mesmo passando do antigo limite de 400!)
  const c2 = srv.escritorio.criarConversa("Outro Assunto Paralelo");
  for (let i = 1; i <= 420; i++) {
    srv.escritorio.enviarMensagem("humano", "claude", `Mensagem paralela ${i}`, null, c2.id);
  }

  // 3. Paginação por cursor (scroll infinito para cima) no Chat 1: 55 msgs em páginas de 20 -> 20 + 20 + 15 = 55
  const p1 = await reqJson(`/api/conversa/${c1.id}/mensagens?limite=20`);
  assert.equal(p1.status, 200);
  assert.equal(p1.body.total, 55);
  assert.equal(p1.body.mensagens.length, 20);
  assert.equal(p1.body.temMais, true);
  assert.ok(p1.body.mensagens[19].texto.includes("Pergunta #55"));

  const p2 = await reqJson(`/api/conversa/${c1.id}/mensagens?antes=${p1.body.primeiroId}&limite=20`);
  assert.equal(p2.status, 200);
  assert.equal(p2.body.mensagens.length, 20);
  assert.equal(p2.body.temMais, true);
  assert.ok(p2.body.ultimoId < p1.body.primeiroId);

  const p3 = await reqJson(`/api/conversa/${c1.id}/mensagens?antes=${p2.body.primeiroId}&limite=20`);
  assert.equal(p3.status, 200);
  assert.equal(p3.body.mensagens.length, 15);
  assert.equal(p3.body.temMais, false);
  assert.ok(p3.body.mensagens[0].texto.includes("briefing inicial"));

  const todosIds = new Set([
    ...p3.body.mensagens.map((m: { id: number }) => m.id),
    ...p2.body.mensagens.map((m: { id: number }) => m.id),
    ...p1.body.mensagens.map((m: { id: number }) => m.id),
  ]);
  assert.equal(todosIds.size, 55);

  // 4. Arquivos arquivados + download + bloqueio de path traversal
  const rArqs = await reqJson(`/api/conversa/${c1.id}/arquivos`);
  assert.equal(rArqs.status, 200);
  assert.equal(rArqs.body.arquivos.length, 1);
  assert.ok(rArqs.body.arquivos[0].nome.endsWith("briefing-site.txt"));

  const rBaixar = await fetch(
    `${base}/api/conversa/${c1.id}/arquivo?nome=${encodeURIComponent(rArqs.body.arquivos[0].caminhoRelativo)}`,
  );
  assert.equal(rBaixar.status, 200);
  assert.ok((await rBaixar.text()).includes("Paleta azul petróleo"));

  const rTraversal = await fetch(`${base}/api/conversa/${c1.id}/arquivo?nome=../../office.db`);
  assert.equal(rTraversal.status, 404);

  // 5. Busca entre conversas (por mensagem, memória e nome de arquivo)
  const buscaMem = await reqJson("/api/conversas?busca=ORBITAL-99");
  assert.equal(buscaMem.status, 200);
  assert.equal(buscaMem.body.conversas.length, 1);
  assert.equal(buscaMem.body.conversas[0].id, c1.id);

  const buscaArq = await reqJson("/api/conversas?busca=briefing-site");
  assert.equal(buscaArq.body.conversas.length, 1);
  assert.equal(buscaArq.body.conversas[0].id, c1.id);

  // 6. Ferramentas MCP inter-conversas: uma IA em outro chat consulta Chat 1 completo (mensagens, memória e arquivo)
  const client = new Client({ name: "teste-ia-cross-chat", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp?agent=claude`));
  await client.connect(transport);
  try {
    const listaRes = await client.callTool({ name: "listar_conversas", arguments: {} });
    const listaJson = JSON.parse((listaRes.content as { text: string }[])[0].text);
    assert.equal(listaJson.conversas.length, 2);

    const buscaRes = await client.callTool({ name: "buscar_historico", arguments: { termo: "ORBITAL-99" } });
    const buscaJson = JSON.parse((buscaRes.content as { text: string }[])[0].text);
    assert.ok(buscaJson.resultados.some((r: { conversa_id: number; origem: string }) => r.conversa_id === c1.id && r.origem === "memoria"));

    const lerRes = await client.callTool({
      name: "ler_conversa_historico",
      arguments: { conversa_id: c1.id, limite: 10 },
    });
    const lerJson = JSON.parse((lerRes.content as { text: string }[])[0].text);
    assert.equal(lerJson.mensagens.length, 10);
    assert.equal(lerJson.temMais, true);
    assert.ok(lerJson.memoria.includes("ORBITAL-99"));
    assert.equal(lerJson.arquivos.length, 1);

    const arqRes = await client.callTool({
      name: "ler_arquivo_conversa",
      arguments: { conversa_id: c1.id, arquivo: lerJson.arquivos[0].caminhoRelativo },
    });
    const arqJson = JSON.parse((arqRes.content as { text: string }[])[0].text);
    assert.ok(arqJson.conteudo.includes("Paleta azul petróleo"));
  } finally {
    await client.close();
  }

  // 7. Troca dinâmica da pasta de histórico + sincronização completa para a nova pasta
  const rTroca = await reqJson("/api/historico/pasta", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-KTN": "1" },
    body: JSON.stringify({ pasta: dirHist2, sincronizar: true }),
  });
  assert.equal(rTroca.status, 200);
  assert.equal(rTroca.body.pasta, dirHist2);
  assert.equal(rTroca.body.totalConversas, 2);
  assert.equal(rTroca.body.totalMensagens, 475);
  assert.equal(rTroca.body.totalArquivos, 1);

  const pastaC1Novo = path.join(dirHist2, "conversas", "0001-projeto-site-institucional");
  assert.ok(existsSync(path.join(pastaC1Novo, "conversa.md")));
  assert.ok(existsSync(path.join(pastaC1Novo, "mensagens.jsonl")));
  assert.ok(existsSync(path.join(pastaC1Novo, "memoria.md")));
  const md = readFileSync(path.join(pastaC1Novo, "conversa.md"), "utf8");
  assert.ok(md.includes("Pergunta #55") && md.includes("briefing inicial"));

  console.log("OK: Histórico permanente, paginação infinita por cursor, busca inter-conversas (REST + MCP) e troca de pasta.");
} finally {
  await srv.fechar();
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }); } catch { /* Windows: arquivo ainda travado; a pasta temporária pode ficar */ }
}
