import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const tmp = mkdtempSync(path.join(tmpdir(), "ktn-bib-"));
process.env.KTN_DADOS = path.join(tmp, "dados");
process.env.KTN_BIBLIOTECA = path.join(tmp, "bib");
const { abrirBanco, Escritorio } = await import("../src/db.js");
const bib = await import("../src/biblioteca.js");
const { salvarAnexos } = await import("../src/anexos.js");
const esc = new Escritorio(abrirBanco(path.join(tmp, "o.db")));
try {
  const c = esc.criarConversa("Placa de vídeo / até 3 mil");
  assert.equal(bib.nomeDoChat(esc, c.id), `${String(c.id).padStart(4, "0")}-placa-de-vídeo-até-3-mil`);

  // Entrega vira .md com IA e modelo
  const t = esc.criarTarefa("claude", "Benchmarks", "", "codex", "luna", c.id);
  esc.pegarTarefa("codex", t.id);
  esc.entregarTarefa("codex", t.id, "A RX 9060 XT ganha em 1440p.");
  const arq = bib.salvarEntregaNaBiblioteca(esc, esc.tarefa(t.id)!, "luna");
  const md = readFileSync(arq, "utf8");
  assert.match(md, /# Benchmarks/);
  assert.match(md, /IA: codex \(modelo luna\)/);
  assert.match(md, /RX 9060 XT/);

  // Anexo vai para anexos/<chat>/
  const [anexo] = await salvarAnexos(tmp, [{ nome: "nota.txt", dados: Buffer.from("planilha de preços").toString("base64") }], bib.pastaAnexos(esc, c.id));
  assert.ok(anexo.caminho.startsWith(path.join(tmp, "bib", "anexos")));
  assert.ok(!existsSync(path.join(tmp, ".ktn-anexos")), "com destino, não cria a pasta no chat");

  // Lista e busca (inclusive pelo texto da entrega)
  assert.equal(bib.listarBiblioteca(esc).length, 2);
  assert.deepEqual(bib.listarBiblioteca(esc, "1440p").map((i) => i.tipo), ["entrega"]);
  assert.deepEqual(bib.listarBiblioteca(esc, "", "anexo").map((i) => i.nome), [anexo.caminho.split(path.sep).at(-1)]);
  assert.equal(bib.listarBiblioteca(esc, "nada-disso").length, 0);

  // Leitura só dentro da biblioteca
  assert.match(bib.lerDaBiblioteca(esc, arq), /1440p/);
  assert.throws(() => bib.lerDaBiblioteca(esc, path.join(tmp, "o.db")), /dentro da biblioteca/);
  assert.throws(() => bib.lerDaBiblioteca(esc, "../o.db"), /dentro da biblioteca/);

  // Pasta configurável
  esc.gravarConfig("biblioteca", { pasta: path.join(tmp, "outra") });
  assert.equal(bib.pastaBiblioteca(esc), path.join(tmp, "outra"));
  console.log("OK: biblioteca (entregas com IA e modelo, anexos, busca no texto, leitura só dentro da pasta).");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
