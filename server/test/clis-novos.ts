import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const tmp = mkdtempSync(path.join(tmpdir(), "ktn-clis-"));
process.env.HOME = tmp; process.env.USERPROFILE = tmp;
const { carregarRegistro } = await import("../src/equipe/registro.js");
const { CliAgent } = await import("../src/equipe/funcionario.js");
const { conectarAoOffice, trocarUrl } = await import("../src/equipe/instalar.js");
try {
  const reg = carregarRegistro();
  for (const id of ["copilot", "qwen", "opencode", "kimi", "muse"]) assert.ok(reg[id], `${id} no catálogo`);
  // Argumentos
  assert.deepEqual(new CliAgent("copilot", reg.copilot).montarArgs("oi", undefined, { nivel: "leitura" }),
    ["--allow-all-tools", "--deny-tool", "write", "--deny-tool", "shell", "-p", "oi", "-s", "--no-ask-user"]);
  assert.deepEqual(new CliAgent("qwen", reg.qwen).montarArgs("oi", "qwen3-coder-plus", { nivel: "edicao" }),
    ["-m", "qwen3-coder-plus", "--approval-mode", "auto-edit", "--output-format", "json", "-p", "oi"]);
  assert.deepEqual(new CliAgent("opencode", reg.opencode).montarArgs("oi", "ollama/qwen3", { nivel: "leitura" }),
    ["run", "--format", "json", "--agent", "plan", "--model", "ollama/qwen3", "oi"]);
  assert.deepEqual(new CliAgent("kimi", reg.kimi).montarArgs("oi"), ["-p", "oi"]);
  assert.deepEqual(new CliAgent("muse", reg.muse).montarArgs("oi", "muse-spark-1.3"),
    ["exec", "--json", "--disable-request-user-input", "--permission-profile", ":read-only", "--disable-write", "--disable-shell", "--model", "muse-spark-1.3", "oi"]);
  // Saída do Muse Code: só a resposta final e o último resumo de uso (executável falso)
  if (process.platform !== "win32") {
    const falso = path.join(tmp, "muse");
    const eventos = [
      { payload_type: "run.output.delta", payload: { text: "Res" } },
      { payload_type: "run.usage", payload: { models: { "muse-spark-1.3": { input_tokens: 10, output_tokens: 2 } } } },
      { payload_type: "run.usage", payload: { models: { "muse-spark-1.3": { input_tokens: 100, output_tokens: 20 }, "muse-ember-1.1": { input_tokens: 5, output_tokens: 1 } } } },
      { payload_type: "run.terminal.completed", payload: { terminal: "completed", text: "Resposta final" } },
    ];
    writeFileSync(falso, `#!/bin/sh\ncat <<'FIM'\n${eventos.map((e) => JSON.stringify(e)).join("\n")}\nFIM\n`, { mode: 0o755 });
    const r = await new CliAgent("muse", { ...reg.muse, executavel: falso }).trabalhar("oi");
    assert.equal(r.ok, true, r.erro);
    assert.equal(r.texto, "Resposta final");
    assert.deepEqual(r.tokens, { entrada: 105, saida: 21 });
  }
  // Conexão por arquivo JSON (preserva o que já existe)
  const url = "http://127.0.0.1:7777/mcp?agent=opencode";
  assert.deepEqual(trocarUrl({ a: ["{url}"], b: { url: "{url}" }, c: true }, "U"), { a: ["U"], b: { url: "U" }, c: true });
  await conectarAoOffice("opencode", reg.opencode, "opencode");
  const oc = JSON.parse(readFileSync(path.join(tmp, ".config/opencode/opencode.json"), "utf8"));
  assert.deepEqual(oc.mcp.office, { type: "remote", url, enabled: true });
  await conectarAoOffice("copilot", reg.copilot, "copilot");
  const cp = JSON.parse(readFileSync(path.join(tmp, ".copilot/mcp-config.json"), "utf8"));
  assert.equal(cp.mcpServers.office.type, "http");
  await conectarAoOffice("qwen", reg.qwen, "qwen");
  assert.equal(JSON.parse(readFileSync(path.join(tmp, ".qwen/settings.json"), "utf8")).mcpServers.office.trust, true);
  mkdirSync(path.join(tmp, ".config/muse"), { recursive: true });
  writeFileSync(path.join(tmp, ".config/muse/settings.json"), JSON.stringify({ tema: "escuro", mcp_servers: { outro: { transport: "stdio" } } }));
  await conectarAoOffice("muse", reg.muse, "muse");
  const mu = JSON.parse(readFileSync(path.join(tmp, ".config/muse/settings.json"), "utf8"));
  assert.equal(mu.tema, "escuro");
  assert.ok(mu.mcp_servers.outro);
  assert.deepEqual(mu.mcp_servers.office, { transport: "streamable_http", url: "http://127.0.0.1:7777/mcp?agent=muse", mode: "optional" });
  console.log("OK: novos CLIs (Copilot, Qwen Code, OpenCode, Kimi, Muse Code): argumentos e conexão ao escritório.");
} finally {
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 10 }); } catch { /* Windows: o banco aberto neste processo fica travado; a pasta temporária pode ficar */ }
}
