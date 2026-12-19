import { situacaoCota } from "./cota.js";
import { exigePerguntar } from "./ferramentas.js";
import { proximaExecucao, validar, type Agendamento, type NovoAgendamento } from "./agenda.js";
import Database from "better-sqlite3";
import path from "node:path";

/** Estados possíveis de uma tarefa no quadro do escritório. */
export type StatusTarefa = "aberta" | "em_andamento" | "entregue" | "cancelada";

export interface Tarefa {
  id: number;
  /** Mensagem do humano que originou esta parte (agrupa o "quem trabalhou" no chat). */
  pedido_id?: number | null;
  titulo: string;
  descricao: string;
  criada_por: string;
  para: string | null; // null = qualquer agente pode pegar
  modelo: string | null; // modelo sugerido pela coordenação (ex.: "carbon", "haiku")
  projeto_id: number | null; // parte de qual projeto (null = tarefa avulsa)
  conversa_id: number | null; // chat de onde veio o pedido
  pasta: string | null; // cópia de trabalho (git worktree) desta tarefa, se houver
  branch: string | null;
  base: string | null; // commit de partida, para revisão/diff
  revisa: number | null; // se for uma revisão: qual tarefa está sendo revisada
  status: StatusTarefa;
  responsavel: string | null;
  resultado: string | null;
  criada_em: string;
  atualizada_em: string;
}

export interface Conversa {
  id: number;
  titulo: string;
  /** Pasta (projeto) em que as IAs trabalham neste chat. null = pasta padrão do expediente. */
  pasta: string | null;
  criada_em: string;
  atualizada_em: string;
}

export interface Mensagem {
  id: number;
  de: string;
  para: string;
  texto: string;
  tarefa_id: number | null;
  conversa_id: number | null;
  /** Modo manual: JSON com as IAs que o humano escolheu para este pedido. null = automático. */
  equipe?: string | null;
  modo?: string | null;
  modelo?: string | null;
  lida: number;
  criada_em: string;
}

export interface ConversaResumo extends Conversa {
  totalMensagens: number;
  ultimaMensagem: string;
  ultimaEm: string;
}

export interface PaginaMensagens {
  mensagens: Mensagem[];
  temMais: boolean;
  total: number;
  primeiroId: number | null;
  ultimoId: number | null;
}

export type StatusProjeto = "dividindo" | "em_andamento" | "integrando" | "consolidando" | "concluido" | "cancelado";

export interface Projeto {
  id: number;
  /** "comparar": cada IA respondeu a mesma pergunta; a coordenadora compara em vez de juntar partes. */
  tipo?: string | null;
  pedido_id?: number | null;
  titulo: string;
  pedido: string;
  coordenadora: string;
  status: StatusProjeto;
  conversa_id: number | null;
  pasta_final: string | null; // cópia onde as partes foram juntadas
  branch_final: string | null;
  resultado: string | null;
  criado_em: string;
  atualizado_em: string;
}

export type NivelPermissao = "leitura" | "edicao" | "comandos";
export const NIVEIS: NivelPermissao[] = ["leitura", "edicao", "comandos"];

export interface PedidoPermissao {
  id: number;
  agente: string;
  /** Ferramenta exata (ex.: "Edit", "Bash") ou categoria (ex.: "edicao"). */
  ferramenta: string;
  /** O que a IA quer fazer (arquivo, comando, motivo), pra você decidir. */
  detalhe: string;
  /** espera = a IA está parada aguardando a resposta (Claude). */
  tipo: "espera" | "recado";
  status: "pendente" | "permitido" | "negado" | "expirado";
  sempre: number;
  tarefa_id: number | null;
  criado_em: string;
}

export interface ParteProjeto {
  para: string;
  titulo: string;
  descricao: string;
  modelo?: string | null;
  pasta?: string | null;
  branch?: string | null;
  base?: string | null;
}

export function abrirBanco(arquivo = process.env.KTN_DB ?? path.resolve("office.db")) {
  const db = new Database(arquivo);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS tarefas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titulo TEXT NOT NULL,
      descricao TEXT NOT NULL DEFAULT '',
      criada_por TEXT NOT NULL,
      para TEXT,
      status TEXT NOT NULL DEFAULT 'aberta',
      responsavel TEXT,
      resultado TEXT,
      criada_em TEXT NOT NULL DEFAULT (datetime('now')),
      atualizada_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS mensagens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      de TEXT NOT NULL,
      para TEXT NOT NULL,
      texto TEXT NOT NULL,
      tarefa_id INTEGER REFERENCES tarefas(id),
      lida INTEGER NOT NULL DEFAULT 0,
      criada_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS agentes (
      nome TEXT PRIMARY KEY,
      visto_em TEXT NOT NULL DEFAULT (datetime('now')),
      uso_estimado INTEGER NOT NULL DEFAULT 0,
      limite_estimado INTEGER,
      observacao TEXT
    );
    CREATE TABLE IF NOT EXISTS conversas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titulo TEXT NOT NULL,
      criada_em TEXT NOT NULL DEFAULT (datetime('now')),
      atualizada_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS projetos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titulo TEXT NOT NULL,
      pedido TEXT NOT NULL DEFAULT '',
      coordenadora TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'dividindo',
      resultado TEXT,
      criado_em TEXT NOT NULL DEFAULT (datetime('now')),
      atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS eventos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agente TEXT,
      tipo TEXT NOT NULL,
      texto TEXT NOT NULL,
      criado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS permissoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agente TEXT NOT NULL,
      ferramenta TEXT NOT NULL,
      detalhe TEXT NOT NULL DEFAULT '',
      tipo TEXT NOT NULL DEFAULT 'recado',
      status TEXT NOT NULL DEFAULT 'pendente',
      sempre INTEGER NOT NULL DEFAULT 0,
      tarefa_id INTEGER,
      criado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS config (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notas (
      chave TEXT PRIMARY KEY,
      conteudo TEXT NOT NULL,
      autor TEXT NOT NULL,
      atualizada_em TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  // Migração: bancos da fase 1 não têm a coluna "modelo".
  const colunas = db.prepare(`PRAGMA table_info(tarefas)`).all() as { name: string }[];
  if (!colunas.some((c) => c.name === "modelo")) db.exec(`ALTER TABLE tarefas ADD COLUMN modelo TEXT`);
  if (!colunas.some((c) => c.name === "projeto_id")) db.exec(`ALTER TABLE tarefas ADD COLUMN projeto_id INTEGER`);
  const temColuna = (tabela: string, coluna: string) =>
    (db.prepare(`PRAGMA table_info(${tabela})`).all() as { name: string }[]).some((c) => c.name === coluna);
  for (const tabela of ["tarefas", "mensagens", "projetos"]) {
    if (!temColuna(tabela, "conversa_id")) db.exec(`ALTER TABLE ${tabela} ADD COLUMN conversa_id INTEGER`);
  }
  const novas: [string, string][] = [
    ["conversas", "pasta TEXT"], ["tarefas", "pasta TEXT"], ["tarefas", "branch TEXT"], ["tarefas", "base TEXT"],
    ["projetos", "pasta_final TEXT"], ["projetos", "branch_final TEXT"], ["tarefas", "revisa INTEGER"], ["tarefas", "modelo_usado TEXT"], ["mensagens", "modelo TEXT"], ["mensagens", "equipe TEXT"], ["mensagens", "modo TEXT"],
    ["tarefas", "pedido_id INTEGER"], ["projetos", "pedido_id INTEGER"], ["projetos", "tipo TEXT"],
    ["agentes", "cota_percentual INTEGER"], ["agentes", "cota_renova INTEGER"], ["agentes", "cota_lida_em INTEGER"],
    ["agentes", "sem_cota_ate INTEGER"], ["agentes", "limite_5h INTEGER"],
  ];
  for (const [tabela, def] of novas) if (!temColuna(tabela, def.split(" ")[0])) db.exec(`ALTER TABLE ${tabela} ADD COLUMN ${def}`);
  db.exec(`CREATE TABLE IF NOT EXISTS agendamentos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversa_id INTEGER,
    para TEXT,
    texto TEXT NOT NULL,
    tipo TEXT NOT NULL,
    minutos INTEGER, hora TEXT, dias TEXT, data TEXT,
    proxima INTEGER,
    ultima INTEGER,
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_por TEXT NOT NULL DEFAULT 'humano'
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS uso (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agente TEXT NOT NULL,
    tokens INTEGER NOT NULL DEFAULT 0,
    criado_em INTEGER NOT NULL
  ); CREATE INDEX IF NOT EXISTS uso_agente ON uso (agente, criado_em);`);
  // Mensagens antigas com o humano (antes dos chats existirem) vão para a "Conversa 1".
  const orfas = db.prepare(`SELECT COUNT(*) AS n FROM mensagens WHERE conversa_id IS NULL AND (de = 'humano' OR para = 'humano')`).get() as { n: number };
  if (orfas.n > 0) {
    const id = Number(db.prepare(`INSERT INTO conversas (titulo) VALUES ('Conversa 1')`).run().lastInsertRowid);
    db.prepare(`UPDATE mensagens SET conversa_id = ? WHERE conversa_id IS NULL AND (de = 'humano' OR para = 'humano')`).run(id);
    db.prepare(`UPDATE projetos SET conversa_id = ? WHERE conversa_id IS NULL`).run(id);
  }
  return db;
}

export type Banco = ReturnType<typeof abrirBanco>;

/** Camada de acesso ao escritório. Toda regra de negócio fica aqui, fora do MCP. */
export interface AvisoHumano { titulo: string; texto: string; urgente: boolean }

export class Escritorio {
  constructor(private db: Banco) {}

  private ouvintes: ((a: AvisoHumano) => void)[] = [];
  private ouvintesMensagem: ((m: Mensagem) => void)[] = [];
  /** Quem quer saber quando o humano precisa ser avisado (ntfy, app de desktop…). */
  aoAvisarHumano(fn: (a: AvisoHumano) => void) {
    this.ouvintes.push(fn);
  }
  /** Quem quer saber toda vez que uma mensagem é gravada (ex.: espelho em arquivo do histórico). */
  aoEnviarMensagem(fn: (m: Mensagem) => void) {
    this.ouvintesMensagem.push(fn);
  }
  private avisarHumano(a: AvisoHumano) {
    for (const fn of this.ouvintes) {
      try { fn(a); } catch { /* aviso nunca quebra o escritório */ }
    }
  }
  private notificarMensagem(m: Mensagem) {
    for (const fn of this.ouvintesMensagem) {
      try { fn(m); } catch { /* espelho de histórico nunca quebra o envio */ }
    }
  }

  registrarPresenca(agente: string) {
    this.db
      .prepare(
        `INSERT INTO agentes (nome) VALUES (?)
         ON CONFLICT(nome) DO UPDATE SET visto_em = datetime('now')`,
      )
      .run(agente);
  }

  criarTarefa(
    criadaPor: string,
    titulo: string,
    descricao: string,
    para: string | null,
    modelo: string | null = null,
    conversaId: number | null = null,
  ): Tarefa {
    const info = this.db
      .prepare(`INSERT INTO tarefas (titulo, descricao, criada_por, para, modelo, conversa_id, pedido_id) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(titulo, descricao, criadaPor, para, modelo, conversaId, this.ultimoPedidoId(conversaId));
    const tarefa = this.tarefa(Number(info.lastInsertRowid))!;
    if (para) {
      const sugestao = modelo ? ` (modelo sugerido: ${modelo})` : "";
      this.enviarMensagem(criadaPor, para, `Nova tarefa #${tarefa.id} pra você: ${titulo}${sugestao}`, tarefa.id);
    }
    return tarefa;
  }

  tarefa(id: number): Tarefa | undefined {
    return this.db.prepare(`SELECT * FROM tarefas WHERE id = ?`).get(id) as Tarefa | undefined;
  }

  listarTarefas(filtro: { status?: StatusTarefa; para?: string } = {}): Tarefa[] {
    const cond: string[] = [];
    const args: unknown[] = [];
    if (filtro.status) {
      cond.push("status = ?");
      args.push(filtro.status);
    }
    if (filtro.para) {
      cond.push("(para = ? OR para IS NULL)");
      args.push(filtro.para);
    }
    const where = cond.length ? `WHERE ${cond.join(" AND ")}` : "";
    return this.db.prepare(`SELECT * FROM tarefas ${where} ORDER BY id`).all(...args) as Tarefa[];
  }

  /**
   * Pega uma tarefa aberta. Atômico: duas IAs nunca pegam a mesma tarefa.
   * Sem id, pega a mais antiga destinada ao agente (ou sem destinatário).
   */
  pegarTarefa(agente: string, id?: number): Tarefa {
    const pegar = this.db.transaction(() => {
      const alvo = id
        ? this.tarefa(id)
        : (this.db
            .prepare(
              `SELECT * FROM tarefas WHERE status = 'aberta' AND (para = ? OR para IS NULL)
               ORDER BY (para IS NULL), id LIMIT 1`,
            )
            .get(agente) as Tarefa | undefined);
      if (!alvo) throw new Error(id ? `Tarefa #${id} não existe.` : "Nenhuma tarefa aberta pra você.");
      if (alvo.status !== "aberta") throw new Error(`Tarefa #${alvo.id} não está aberta (status: ${alvo.status}).`);
      if (alvo.para && alvo.para !== agente) throw new Error(`Tarefa #${alvo.id} é destinada a ${alvo.para}.`);
      this.db
        .prepare(
          `UPDATE tarefas SET status = 'em_andamento', responsavel = ?, atualizada_em = datetime('now') WHERE id = ?`,
        )
        .run(agente, alvo.id);
      // O aviso de "nova tarefa" já cumpriu o papel: não precisa acordar a IA de novo por ele.
      this.db
        .prepare(`UPDATE mensagens SET lida = 1 WHERE para = ? AND tarefa_id = ? AND texto LIKE 'Nova tarefa #%'`)
        .run(agente, alvo.id);
      return this.tarefa(alvo.id)!;
    });
    return pegar();
  }

  entregarTarefa(agente: string, id: number, resultado: string): Tarefa {
    const t = this.tarefa(id);
    if (!t) throw new Error(`Tarefa #${id} não existe.`);
    if (t.status !== "em_andamento") throw new Error(`Tarefa #${id} não está em andamento (status: ${t.status}).`);
    if (t.responsavel !== agente) throw new Error(`Tarefa #${id} está com ${t.responsavel}, não com ${agente}.`);
    this.db
      .prepare(`UPDATE tarefas SET status = 'entregue', resultado = ?, atualizada_em = datetime('now') WHERE id = ?`)
      .run(resultado, id);
    // Parte de projeto: quem junta é a coordenadora, que é avisada quando TODAS as partes chegarem.
    if (!t.projeto_id) this.enviarMensagem(agente, t.criada_por, `Tarefa #${id} entregue: ${t.titulo}\n\n${resultado}`, id);
    this.verificarProjeto(t.projeto_id);
    return this.tarefa(id)!;
  }

  enviarMensagem(
    de: string,
    para: string,
    texto: string,
    tarefaId: number | null = null,
    conversaId: number | null = null,
    equipe: string[] | null = null,
    modo: "manual" | "comparar" | null = null,
  ): Mensagem {
    // Resposta pro humano sem chat informado: vai pro último chat em que o humano falou com essa IA.
    let conversa = conversaId;
    if (conversa === null && tarefaId) conversa = this.tarefa(tarefaId)?.conversa_id ?? null;
    if (conversa === null && para === "humano") conversa = this.conversaAtualCom(de);
    if (conversa !== null) {
      if (!this.conversa(conversa)) throw new Error(`Chat #${conversa} não existe.`);
      this.db.prepare(`UPDATE conversas SET atualizada_em = datetime('now') WHERE id = ?`).run(conversa);
    }
    const info = this.db
      .prepare(`INSERT INTO mensagens (de, para, texto, tarefa_id, conversa_id, equipe, modo) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(de, para, texto, tarefaId, conversa, equipe?.length ? JSON.stringify(equipe) : null, equipe?.length ? (modo ?? "manual") : null);
    const m = this.db.prepare(`SELECT * FROM mensagens WHERE id = ?`).get(info.lastInsertRowid) as Mensagem;
    this.notificarMensagem(m);
    if (para === "humano") this.avisarHumano({ titulo: de === "escritorio" ? "KTN Office" : `${de} respondeu`, texto, urgente: false });
    return m;
  }

  /**
   * Modo manual do último pedido do humano neste chat: as IAs que ele escolheu e a quem pediu.
   * null = modo automático (a coordenadora decide quem participa).
   */
  equipeEscolhida(conversaId: number | null | undefined): { ias: string[]; para: string; desde: string } | null {
    if (!conversaId) return null;
    const m = this.db
      .prepare(`SELECT para, equipe, criada_em FROM mensagens WHERE conversa_id = ? AND de = 'humano' ORDER BY id DESC LIMIT 1`)
      .get(conversaId) as { para: string; equipe: string | null; criada_em: string } | undefined;
    if (!m?.equipe) return null;
    try { return { ias: JSON.parse(m.equipe), para: m.para, desde: m.criada_em }; } catch { return null; }
  }

  /** Para um pedido: cancela os projetos e as partes que ainda não terminaram. Devolve as tarefas canceladas. */
  pararPedido(pedidoId: number): Tarefa[] {
    const pendentes = this.db
      .prepare(`SELECT * FROM tarefas WHERE pedido_id = ? AND status IN ('aberta', 'em_andamento')`)
      .all(pedidoId) as Tarefa[];
    // Projetos primeiro: assim cancelar as partes não acorda a coordenadora para juntar nada.
    this.db.prepare(`UPDATE projetos SET status = 'cancelado', atualizado_em = datetime('now') WHERE pedido_id = ? AND status NOT IN ('concluido', 'cancelado')`).run(pedidoId);
    for (const t of pendentes) this.cancelarTarefa(t.id, "Parado pelo humano.");
    return pendentes;
  }

  mensagem(id: number): Mensagem | undefined {
    return this.db.prepare(`SELECT * FROM mensagens WHERE id = ?`).get(id) as Mensagem | undefined;
  }

  marcarLida(mensagemId: number) {
    this.db.prepare(`UPDATE mensagens SET lida = 1 WHERE id = ?`).run(mensagemId);
  }

  /**
   * Modo Comparar: a MESMA pergunta vai inteira para cada IA escolhida (uma parte por IA), e no fim
   * a coordenadora compara as respostas. Criado direto pelo escritório, sem depender da coordenadora dividir.
   */
  abrirComparacao(coordenadora: string, conversaId: number, pergunta: string, ias: string[]): Projeto {
    const titulo = `Comparar: ${pergunta.split("\n")[0].slice(0, 60)}`;
    const p = this.criarProjeto(coordenadora, titulo, pergunta, conversaId);
    this.db.prepare(`UPDATE projetos SET tipo = 'comparar' WHERE id = ?`).run(p.id);
    this.distribuirProjeto(
      coordenadora,
      p.id,
      ias.map((para) => ({
        para,
        titulo: `Sua resposta: ${pergunta.split("\n")[0].slice(0, 60)}`,
        descricao:
          `MODO COMPARAR: outras IAs recebem esta mesma pergunta. Responda por completo e de forma independente, ` +
          `com o seu melhor raciocínio. Cite fontes se pesquisar e diga o quanto tem certeza. Não edite arquivos do projeto.\n\n` +
          `Pergunta do humano:\n${pergunta}`,
      })),
      ias,
      ias,
    );
    return this.projeto(p.id)!;
  }

  /** Último pedido (mensagem do humano ou da agenda) de um chat: é a ele que novas partes pertencem. */
  ultimoPedidoId(conversaId: number | null | undefined): number | null {
    if (!conversaId) return null;
    const r = this.db.prepare(`SELECT id FROM mensagens WHERE conversa_id = ? AND de IN ('humano', 'agenda') ORDER BY id DESC LIMIT 1`).get(conversaId) as { id: number } | undefined;
    return r?.id ?? null;
  }

  /** IAs que já receberam alguma tarefa neste chat desde um momento (para conferir a divisão manual). */
  iasComTarefaDesde(conversaId: number, desde: string): string[] {
    const rs = this.db.prepare(`SELECT DISTINCT para FROM tarefas WHERE conversa_id = ? AND criada_em >= ? AND para IS NOT NULL`).all(conversaId, desde) as { para: string }[];
    return rs.map((r) => r.para);
  }

  // ---------- Chats (conversas com o humano) ----------

  criarConversa(titulo = "Novo chat"): Conversa {
    const info = this.db.prepare(`INSERT INTO conversas (titulo) VALUES (?)`).run(titulo.trim() || "Novo chat");
    return this.conversa(Number(info.lastInsertRowid))!;
  }

  conversa(id: number): Conversa | undefined {
    return this.db.prepare(`SELECT * FROM conversas WHERE id = ?`).get(id) as Conversa | undefined;
  }

  listarConversas(): Conversa[] {
    return this.db.prepare(`SELECT * FROM conversas ORDER BY atualizada_em DESC, id DESC`).all() as Conversa[];
  }

  /** Lista todas as conversas com contagem de mensagens e prévia da última mensagem (com filtro opcional por texto). */
  listarConversasComResumo(busca = ""): ConversaResumo[] {
    const termo = busca.trim().toLowerCase();
    const filtroSql = termo
      ? `WHERE lower(c.titulo) LIKE ? OR EXISTS (
           SELECT 1 FROM mensagens m
           WHERE m.conversa_id = c.id
             AND (m.de IN ('humano', 'agenda', 'escritorio') OR m.para = 'humano')
             AND lower(m.texto) LIKE ?
         )`
      : "";
    const params = termo ? [`%${termo}%`, `%${termo}%`] : [];
    const linhas = this.db
      .prepare(
        `SELECT
           c.*,
           (SELECT COUNT(*) FROM mensagens m
            WHERE m.conversa_id = c.id
              AND (m.de IN ('humano', 'agenda', 'escritorio') OR m.para = 'humano')) AS totalMensagens,
           COALESCE(
             (SELECT m.texto FROM mensagens m
              WHERE m.conversa_id = c.id
                AND (m.de IN ('humano', 'agenda', 'escritorio') OR m.para = 'humano')
              ORDER BY m.id DESC LIMIT 1),
             ''
           ) AS ultimaMensagem,
           COALESCE(
             (SELECT m.criada_em FROM mensagens m
              WHERE m.conversa_id = c.id
                AND (m.de IN ('humano', 'agenda', 'escritorio') OR m.para = 'humano')
              ORDER BY m.id DESC LIMIT 1),
             c.atualizada_em
           ) AS ultimaEm
         FROM conversas c
         ${filtroSql}
         ORDER BY ultimaEm DESC, c.id DESC`,
      )
      .all(...params) as ConversaResumo[];
    return linhas.map((c) => ({
      ...c,
      ultimaMensagem: String(c.ultimaMensagem || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 140),
    }));
  }

  renomearConversa(id: number, titulo: string) {
    if (!titulo.trim()) throw new Error("Título vazio.");
    if (!this.conversa(id)) throw new Error(`Chat #${id} não existe.`);
    this.db.prepare(`UPDATE conversas SET titulo = ? WHERE id = ?`).run(titulo.trim().slice(0, 120), id);
  }

  /** Apaga o chat e as mensagens dele. Projetos e tarefas ficam no histórico, só perdem o vínculo. */
  apagarConversa(id: number) {
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM mensagens WHERE conversa_id = ?`).run(id);
      this.db.prepare(`UPDATE projetos SET conversa_id = NULL WHERE conversa_id = ?`).run(id);
      this.db.prepare(`UPDATE tarefas SET conversa_id = NULL WHERE conversa_id = ?`).run(id);
      this.db.prepare(`DELETE FROM conversas WHERE id = ?`).run(id);
    })();
  }

  /** Mensagens entre o humano e as IAs num chat (o "histórico" que as IAs podem ler). */
  historicoConversa(id: number, limite = 40): Mensagem[] {
    return (
      this.db
        .prepare(`SELECT * FROM mensagens WHERE conversa_id = ? AND (de IN ('humano', 'agenda') OR para = 'humano') ORDER BY id DESC LIMIT ?`)
        .all(id, limite) as Mensagem[]
    ).reverse();
  }

  contarMensagensConversa(id: number): number {
    const r = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM mensagens
         WHERE conversa_id = ? AND (de IN ('humano', 'agenda', 'escritorio') OR para = 'humano')`,
      )
      .get(id) as { n: number };
    return r?.n ?? 0;
  }

  /** Todas as mensagens visíveis de uma conversa em ordem cronológica (para espelho permanente em disco). */
  todasMensagensConversa(id: number): Mensagem[] {
    return this.db
      .prepare(
        `SELECT * FROM mensagens
         WHERE conversa_id = ? AND (de IN ('humano', 'agenda', 'escritorio') OR para = 'humano')
         ORDER BY id ASC`,
      )
      .all(id) as Mensagem[];
  }

  /**
   * Paginação por cursor (infinite scroll para cima, estilo WhatsApp / Claude Desktop / Gemini):
   * - Sem `antesId`: traz as últimas `limite` mensagens da conversa.
   * - Com `antesId`: traz as `limite` mensagens imediatamente anteriores a `antesId`.
   * Devolve sempre em ordem cronológica (mais antiga → mais recente da página) + `temMais`.
   */
  mensagensDaConversaPaginadas(
    id: number,
    opcoes: { antesId?: number | null; limite?: number } = {},
  ): PaginaMensagens {
    const limite = Math.max(1, Math.min(200, Math.floor(opcoes.limite ?? 40)));
    const total = this.contarMensagensConversa(id);
    const linhas =
      opcoes.antesId && Number.isFinite(opcoes.antesId)
        ? (this.db
            .prepare(
              `SELECT * FROM mensagens
               WHERE conversa_id = ?
                 AND (de IN ('humano', 'agenda', 'escritorio') OR para = 'humano')
                 AND id < ?
               ORDER BY id DESC
               LIMIT ?`,
            )
            .all(id, opcoes.antesId, limite + 1) as Mensagem[])
        : (this.db
            .prepare(
              `SELECT * FROM mensagens
               WHERE conversa_id = ?
                 AND (de IN ('humano', 'agenda', 'escritorio') OR para = 'humano')
               ORDER BY id DESC
               LIMIT ?`,
            )
            .all(id, limite + 1) as Mensagem[]);

    const temMais = linhas.length > limite;
    const pagina = (temMais ? linhas.slice(0, limite) : linhas).reverse();
    return {
      mensagens: pagina,
      temMais,
      total,
      primeiroId: pagina[0]?.id ?? null,
      ultimoId: pagina[pagina.length - 1]?.id ?? null,
    };
  }

  /** Chat da próxima mensagem não lida de uma IA (para saber em que pasta ela vai trabalhar). */
  conversaDaProximaMensagem(agente: string): number | null {
    const r = this.db
      .prepare(`SELECT conversa_id FROM mensagens WHERE para = ? AND lida = 0 AND conversa_id IS NOT NULL ORDER BY id LIMIT 1`)
      .get(agente) as { conversa_id: number } | undefined;
    return r?.conversa_id ?? null;
  }

  conversaAtualCom(agente: string): number | null {
    const r = this.db
      .prepare(`SELECT conversa_id FROM mensagens WHERE de = 'humano' AND para = ? AND conversa_id IS NOT NULL ORDER BY id DESC LIMIT 1`)
      .get(agente) as { conversa_id: number } | undefined;
    if (r) return r.conversa_id;
    const ultima = this.db.prepare(`SELECT id FROM conversas ORDER BY atualizada_em DESC, id DESC LIMIT 1`).get() as
      | { id: number }
      | undefined;
    return ultima?.id ?? null;
  }

  /** Lê as mensagens não lidas do agente e marca como lidas. */
  lerCaixa(agente: string): Mensagem[] {
    const ler = this.db.transaction(() => {
      const msgs = this.db
        .prepare(`SELECT * FROM mensagens WHERE para = ? AND lida = 0 ORDER BY id`)
        .all(agente) as Mensagem[];
      this.db.prepare(`UPDATE mensagens SET lida = 1 WHERE para = ? AND lida = 0`).run(agente);
      return msgs;
    });
    return ler();
  }

  registrarUso(agente: string, tokens: number, limite?: number, observacao?: string) {
    this.registrarPresenca(agente);
    this.db
      .prepare(
        `UPDATE agentes SET uso_estimado = uso_estimado + ?,
           limite_estimado = COALESCE(?, limite_estimado),
           observacao = COALESCE(?, observacao)
         WHERE nome = ?`,
      )
      .run(tokens, limite ?? null, observacao ?? null, agente);
    this.db.prepare(`INSERT INTO uso (agente, tokens, criado_em) VALUES (?, ?, ?)`).run(agente, Math.max(0, Math.round(tokens)), Date.now());
  }

  // ---------- Agenda ----------

  criarAgendamento(criadoPor: string, n: NovoAgendamento, agora = Date.now()): Agendamento {
    validar(n);
    if (n.conversa_id && !this.conversa(n.conversa_id)) throw new Error(`Chat #${n.conversa_id} não existe.`);
    const base = { tipo: n.tipo, minutos: n.minutos ?? null, hora: n.hora ?? null, dias: n.dias?.join(",") ?? null, data: n.data ?? null };
    const proxima = proximaExecucao(base, agora);
    if (proxima === null) throw new Error("Essa data/hora já passou.");
    const info = this.db
      .prepare(`INSERT INTO agendamentos (conversa_id, para, texto, tipo, minutos, hora, dias, data, proxima, criado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(n.conversa_id ?? null, n.para ?? null, n.texto.trim(), base.tipo, base.minutos, base.hora, base.dias, base.data, proxima, criadoPor);
    return this.agendamento(Number(info.lastInsertRowid))!;
  }
  agendamento(id: number): Agendamento | undefined {
    return this.db.prepare(`SELECT * FROM agendamentos WHERE id = ?`).get(id) as Agendamento | undefined;
  }
  listarAgendamentos(conversaId?: number | null): Agendamento[] {
    return (conversaId
      ? this.db.prepare(`SELECT * FROM agendamentos WHERE conversa_id = ? ORDER BY ativo DESC, proxima`).all(conversaId)
      : this.db.prepare(`SELECT * FROM agendamentos ORDER BY ativo DESC, proxima`).all()) as Agendamento[];
  }
  agendamentosVencidos(agora = Date.now()): Agendamento[] {
    return this.db.prepare(`SELECT * FROM agendamentos WHERE ativo = 1 AND proxima IS NOT NULL AND proxima <= ? ORDER BY proxima`).all(agora) as Agendamento[];
  }
  marcarAgendamentoFeito(id: number, proxima: number | null, agora: number, conversa: number) {
    this.db
      .prepare(`UPDATE agendamentos SET ultima = ?, proxima = ?, ativo = CASE WHEN ? IS NULL THEN 0 ELSE ativo END, conversa_id = ? WHERE id = ?`)
      .run(agora, proxima, proxima, conversa, id);
  }
  alternarAgendamento(id: number, ativo: boolean, agora = Date.now()) {
    const a = this.agendamento(id);
    if (!a) throw new Error(`Agendamento #${id} não existe.`);
    const proxima = ativo ? proximaExecucao(a, agora) : a.proxima;
    if (ativo && proxima === null) throw new Error("Esse agendamento era de uma vez só e já passou.");
    this.db.prepare(`UPDATE agendamentos SET ativo = ?, proxima = ? WHERE id = ?`).run(ativo ? 1 : 0, proxima, id);
  }
  apagarAgendamento(id: number) {
    if (!this.db.prepare(`DELETE FROM agendamentos WHERE id = ?`).run(id).changes) throw new Error(`Agendamento #${id} não existe.`);
  }

  /** Uso nas últimas 5 horas (a janela de limite da maioria dos planos). */
  uso5h(agente: string, agora = Date.now()) {
    return this.db
      .prepare(`SELECT COALESCE(SUM(tokens), 0) AS tokens, COUNT(*) AS execucoes FROM uso WHERE agente = ? AND criado_em > ?`)
      .get(agente, agora - 5 * 3_600_000) as { tokens: number; execucoes: number };
  }

  /** Cota informada pelo próprio CLI (percentual usado da janela e quando renova). */
  atualizarCota(agente: string, percentual: number | undefined, renovaEm: number | undefined) {
    this.registrarPresenca(agente);
    this.db
      .prepare(`UPDATE agentes SET cota_percentual = COALESCE(?, cota_percentual), cota_renova = COALESCE(?, cota_renova), cota_lida_em = ? WHERE nome = ?`)
      .run(percentual ?? null, renovaEm ?? null, Date.now(), agente);
  }

  marcarSemCota(agente: string, ate: number | null) {
    this.registrarPresenca(agente);
    this.db.prepare(`UPDATE agentes SET sem_cota_ate = ? WHERE nome = ?`).run(ate, agente);
  }

  semCotaAte(agente: string, agora = Date.now()): number | null {
    const r = this.db.prepare(`SELECT sem_cota_ate FROM agentes WHERE nome = ?`).get(agente) as { sem_cota_ate: number | null } | undefined;
    return r?.sem_cota_ate && r.sem_cota_ate > agora ? r.sem_cota_ate : null;
  }

  /** Limite de tokens por 5h que o humano informou (opcional), para estimar o percentual quando o CLI não informa. */
  definirLimite5h(agente: string, limite: number | null) {
    this.registrarPresenca(agente);
    this.db.prepare(`UPDATE agentes SET limite_5h = ? WHERE nome = ?`).run(limite && limite > 0 ? Math.round(limite) : null, agente);
  }

  cota(agente: string, agora = Date.now()) {
    const a = this.db
      .prepare(`SELECT cota_percentual, cota_renova, cota_lida_em, sem_cota_ate, limite_5h FROM agentes WHERE nome = ?`)
      .get(agente) as { cota_percentual: number | null; cota_renova: number | null; cota_lida_em: number | null; sem_cota_ate: number | null; limite_5h: number | null } | undefined;
    const u = this.uso5h(agente, agora);
    // Leitura do CLI vale até a janela renovar (ou por 5h se ele não disse quando).
    const real = a?.cota_percentual != null && a.cota_lida_em && (a.cota_renova ? a.cota_renova > agora : agora - a.cota_lida_em < 5 * 3_600_000);
    const percentual = real ? a!.cota_percentual : a?.limite_5h ? Math.min(100, Math.round((u.tokens / a.limite_5h) * 100)) : null;
    const semCota = a?.sem_cota_ate && a.sem_cota_ate > agora ? a.sem_cota_ate : null;
    return {
      situacao: situacaoCota(percentual, semCota, agora),
      percentual_usado: percentual,
      fonte: real ? "informada pelo CLI" : percentual != null ? "estimada pelo limite que o humano definiu" : "desconhecida",
      renova_em: semCota ? new Date(semCota).toISOString() : real && a!.cota_renova ? new Date(a!.cota_renova).toISOString() : null,
      tokens_5h: u.tokens,
      execucoes_5h: u.execucoes,
      limite_5h: a?.limite_5h ?? null,
    };
  }

  statusEquipe() {
    const agentes = this.db.prepare(`SELECT * FROM agentes ORDER BY nome`).all() as {
      nome: string;
      visto_em: string;
      uso_estimado: number;
      limite_estimado: number | null;
      observacao: string | null;
    }[];
    return agentes.map((a) => {
      const emAndamento = this.db
        .prepare(`SELECT id, titulo FROM tarefas WHERE responsavel = ? AND status = 'em_andamento'`)
        .all(a.nome);
      const pendentes = (
        this.db
          .prepare(`SELECT COUNT(*) AS n FROM tarefas WHERE status = 'aberta' AND para = ?`)
          .get(a.nome) as { n: number }
      ).n;
      const naoLidas = (
        this.db.prepare(`SELECT COUNT(*) AS n FROM mensagens WHERE para = ? AND lida = 0`).get(a.nome) as {
          n: number;
        }
      ).n;
      return {
        agente: a.nome,
        situacao: emAndamento.length ? "ocupado" : "livre",
        trabalhando_em: emAndamento,
        tarefas_pendentes: pendentes,
        mensagens_nao_lidas: naoLidas,
        uso_estimado_tokens: a.uso_estimado,
        limite_estimado_tokens: a.limite_estimado,
        uso_percentual: a.limite_estimado ? Math.round((a.uso_estimado / a.limite_estimado) * 100) : null,
        cota: this.cota(a.nome),
        observacao: a.observacao,
        visto_em: a.visto_em,
      };
    });
  }

  escreverNota(autor: string, chave: string, conteudo: string) {
    this.db
      .prepare(
        `INSERT INTO notas (chave, conteudo, autor) VALUES (?, ?, ?)
         ON CONFLICT(chave) DO UPDATE SET conteudo = excluded.conteudo, autor = excluded.autor,
           atualizada_em = datetime('now')`,
      )
      .run(chave, conteudo, autor);
  }

  /** Linha do tempo pra interface (o que o runner e as IAs fizeram). */
  registrarEvento(agente: string | null, tipo: string, texto: string) {
    this.db.prepare(`INSERT INTO eventos (agente, tipo, texto) VALUES (?, ?, ?)`).run(agente, tipo, texto.slice(0, 2000));
  }

  eventosRecentes(limite = 50) {
    return this.db.prepare(`SELECT * FROM eventos ORDER BY id DESC LIMIT ?`).all(limite);
  }

  mensagensRecentes(limite = 100): Mensagem[] {
    return (this.db.prepare(`SELECT * FROM mensagens ORDER BY id DESC LIMIT ?`).all(limite) as Mensagem[]).reverse();
  }

  /** Mensagens não lidas de um agente, sem marcar como lidas (o runner só espia). */
  temNaoLidas(agente: string): number {
    return (
      this.db.prepare(`SELECT COUNT(*) AS n FROM mensagens WHERE para = ? AND lida = 0 AND de != ?`).get(agente, agente) as {
        n: number;
      }
    ).n;
  }

  tarefasAbertasPara(agente: string): Tarefa[] {
    return this.db
      .prepare(`SELECT * FROM tarefas WHERE status = 'aberta' AND para = ? ORDER BY id`)
      .all(agente) as Tarefa[];
  }

  /** Qual modelo a IA de fato usou nesta tarefa (pode ser diferente do pedido, se o plano não liberava). */
  registrarModeloUsado(tarefaId: number, modelo: string) {
    this.db.prepare(`UPDATE tarefas SET modelo_usado = ? WHERE id = ?`).run(modelo, tarefaId);
  }

  ultimaMensagemId(): number {
    return (this.db.prepare(`SELECT COALESCE(MAX(id), 0) AS n FROM mensagens`).get() as { n: number }).n;
  }

  /** Marca com o modelo usado as mensagens que a IA mandou durante uma execução (aparece no chat). */
  marcarModeloMensagens(agente: string, desdeId: number, modelo: string) {
    this.db.prepare(`UPDATE mensagens SET modelo = ? WHERE de = ? AND id > ? AND modelo IS NULL`).run(modelo, agente, desdeId);
  }

  /** Tarefas que uma IA tinha (abertas ou em andamento) e que podem ir para outra. */
  tarefasPendentesDe(agente: string): Tarefa[] {
    return this.db
      .prepare(`SELECT * FROM tarefas WHERE status IN ('aberta', 'em_andamento') AND (para = ? OR responsavel = ?) ORDER BY id`)
      .all(agente, agente) as Tarefa[];
  }

  /** Passa a tarefa para outra IA (mesma pasta/branch: ela continua de onde a outra parou). */
  reatribuirTarefa(id: number, para: string, motivo: string): Tarefa {
    const t = this.tarefa(id);
    if (!t || !["aberta", "em_andamento"].includes(t.status)) throw new Error(`Tarefa #${id} não pode ser repassada.`);
    this.db
      .prepare(`UPDATE tarefas SET para = ?, responsavel = NULL, status = 'aberta', atualizada_em = datetime('now') WHERE id = ?`)
      .run(para, id);
    const de = t.responsavel ?? t.para ?? "?";
    this.enviarMensagem("escritorio", para, `Nova tarefa #${id} pra você (repassada de ${de}: ${motivo}). Se houver arquivos já mexidos na pasta, continue de onde parou.`, id);
    this.registrarEvento(para, "tarefa", `Tarefa #${id} repassada de ${de} para ${para}: ${motivo}`);
    return this.tarefa(id)!;
  }

  cancelarTarefa(id: number, motivo: string) {
    this.db
      .prepare(`UPDATE tarefas SET status = 'cancelada', resultado = ?, atualizada_em = datetime('now') WHERE id = ?`)
      .run(motivo, id);
    this.verificarProjeto(this.tarefa(id)?.projeto_id ?? null);
  }

  // ---------- Projetos: a coordenadora divide, cada IA faz uma parte, a coordenadora junta ----------

  criarProjeto(coordenadora: string, titulo: string, pedido: string, conversaId: number | null = null): Projeto {
    const conversa = conversaId ?? this.conversaAtualCom(coordenadora);
    const info = this.db
      .prepare(`INSERT INTO projetos (titulo, pedido, coordenadora, conversa_id, pedido_id) VALUES (?, ?, ?, ?, ?)`)
      .run(titulo, pedido, coordenadora, conversa, this.ultimoPedidoId(conversa));
    this.registrarEvento(coordenadora, "projeto", `Abriu o projeto #${info.lastInsertRowid}: ${titulo}`);
    return this.projeto(Number(info.lastInsertRowid))!;
  }

  projeto(id: number): Projeto | undefined {
    return this.db.prepare(`SELECT * FROM projetos WHERE id = ?`).get(id) as Projeto | undefined;
  }

  partesDoProjeto(id: number): Tarefa[] {
    return this.db.prepare(`SELECT * FROM tarefas WHERE projeto_id = ? ORDER BY id`).all(id) as Tarefa[];
  }

  listarProjetos(limite = 20) {
    const projetos = this.db.prepare(`SELECT * FROM projetos ORDER BY id DESC LIMIT ?`).all(limite) as Projeto[];
    return projetos.map((p) => ({ ...p, partes: this.partesDoProjeto(p.id) }));
  }

  /**
   * Distribui o projeto: uma parte por IA da equipe (incluindo a coordenadora).
   * `equipe` é quem está disponível agora; toda IA da equipe precisa receber pelo menos uma parte.
   */
  /**
   * `equipe`: quem pode receber parte. `obrigatorias`: quem PRECISA receber (no modo manual, as escolhidas;
   * no automático, ninguém em especial: a coordenadora escolhe uma IA ou todas).
   */
  distribuirProjeto(coordenadora: string, id: number, partes: ParteProjeto[], equipe: string[], obrigatorias: string[] = equipe): Tarefa[] {
    const p = this.projeto(id);
    if (!p) throw new Error(`Projeto #${id} não existe.`);
    if (p.coordenadora !== coordenadora) throw new Error(`Só ${p.coordenadora} distribui o projeto #${id}.`);
    if (p.status !== "dividindo") throw new Error(`Projeto #${id} já foi distribuído (status: ${p.status}).`);
    const fora = partes.filter((x) => !equipe.includes(x.para)).map((x) => x.para);
    if (fora.length) throw new Error(`Não estão na equipe: ${[...new Set(fora)].join(", ")}. Equipe: ${equipe.join(", ")}`);
    const semParte = obrigatorias.filter((a) => !partes.some((x) => x.para === a));
    if (semParte.length) {
      throw new Error(`Toda IA escolhida precisa de uma parte. Faltou: ${semParte.join(", ")}.`);
    }
    const criar = this.db.transaction(() => {
      const tarefas = partes.map((x) => {
        const info = this.db
          .prepare(`INSERT INTO tarefas (titulo, descricao, criada_por, para, modelo, projeto_id, conversa_id, pasta, branch, base, pedido_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(x.titulo, x.descricao, coordenadora, x.para, x.modelo ?? null, id, p.conversa_id, x.pasta ?? null, x.branch ?? null, x.base ?? null, p.pedido_id ?? this.ultimoPedidoId(p.conversa_id));
        return this.tarefa(Number(info.lastInsertRowid))!;
      });
      this.db.prepare(`UPDATE projetos SET status = 'em_andamento', atualizado_em = datetime('now') WHERE id = ?`).run(id);
      return tarefas;
    });
    const tarefas = criar();
    for (const t of tarefas) {
      if (t.para !== coordenadora) {
        this.enviarMensagem(coordenadora, t.para!, `Nova tarefa #${t.id} pra você (projeto #${id}): ${t.titulo}`, t.id);
      }
    }
    this.registrarEvento(coordenadora, "projeto", `Projeto #${id} dividido em ${tarefas.length} partes: ${tarefas.map((t) => `${t.para}${t.modelo ? `/${t.modelo}` : ""}`).join(", ")}.`);
    return tarefas;
  }

  /** Quando a última parte termina, avisa a coordenadora pra juntar tudo. */
  private verificarProjeto(id: number | null) {
    if (!id) return;
    const p = this.projeto(id);
    if (!p || p.status !== "em_andamento") return;
    const partes = this.partesDoProjeto(id);
    if (!partes.length || partes.some((t) => t.status === "aberta" || t.status === "em_andamento")) return;
    if (partes.some((t) => t.branch)) {
      // Partes com git: antes de avisar a coordenadora, o escritório junta as branches (ver integracao.ts).
      this.db.prepare(`UPDATE projetos SET status = 'integrando', atualizado_em = datetime('now') WHERE id = ?`).run(id);
      this.registrarEvento(p.coordenadora, "projeto", `Projeto #${id}: todas as partes chegaram; juntando as branches.`);
      return;
    }
    this.avisarConsolidacao(id);
  }

  /** Passa o projeto para a coordenadora juntar e revisar. `extra` traz o resultado do git, se houver. */
  avisarConsolidacao(id: number, extra = "") {
    const p = this.projeto(id)!;
    const partes = this.partesDoProjeto(id);
    this.db.prepare(`UPDATE projetos SET status = 'consolidando', atualizado_em = datetime('now') WHERE id = ?`).run(id);
    const canceladas = partes.filter((t) => t.status === "cancelada").length;
    const comparar = p.tipo === "comparar";
    this.enviarMensagem(
      "escritorio",
      p.coordenadora,
      `Projeto #${id} (${p.titulo}): todas as ${partes.length} partes terminaram${canceladas ? ` (${canceladas} cancelada(s))` : ""}. ` +
        (comparar
          ? `MODO COMPARAR: cada IA respondeu a MESMA pergunta. Leia com status_projeto e finalize com concluir_projeto trazendo: ` +
            `a resposta final; onde as IAs concordam; onde discordam (quem disse o quê); e qual resposta é mais confiável e por quê.`
          : `Use status_projeto para ler as entregas, faça o merge com a sua parte e finalize com concluir_projeto.`) +
        `${extra ? `\n\n${extra}` : ""}`,
      null,
      p.conversa_id,
    );
    this.registrarEvento(p.coordenadora, "projeto", `Projeto #${id}: todas as partes chegaram; hora do merge.`);
  }

  definirPastaConversa(id: number, pasta: string | null) {
    if (!this.conversa(id)) throw new Error(`Chat #${id} não existe.`);
    this.db.prepare(`UPDATE conversas SET pasta = ? WHERE id = ?`).run(pasta, id);
  }

  definirIntegracao(id: number, pasta: string | null, branch: string | null) {
    this.db.prepare(`UPDATE projetos SET pasta_final = ?, branch_final = ? WHERE id = ?`).run(pasta, branch, id);
  }

  projetosEm(status: StatusProjeto): Projeto[] {
    return this.db.prepare(`SELECT * FROM projetos WHERE status = ?`).all(status) as Projeto[];
  }

  /**
   * Revisão cruzada: outra IA revisa a parte entregue, na mesma cópia (worktree) do autor.
   * Fica no mesmo projeto, então o projeto só fecha depois da revisão.
   */
  criarRevisao(t: Tarefa, revisor: string): Tarefa {
    const descricao = [
      `Revise o trabalho de ${t.responsavel} na tarefa #${t.id} ("${t.titulo}").`,
      t.branch ? `Você está na cópia dele (branch ${t.branch}). Veja as mudanças com: git diff ${t.base}...HEAD` : `Os arquivos estão na pasta de trabalho.`,
      `O que olhar: bugs, casos esquecidos, segurança, código confuso e se a tarefa foi mesmo cumprida.`,
      `Corrija direto os problemas pequenos (se tiver permissão de editar). Na entrega, comece com APROVADO ou PRECISA AJUSTE`,
      `e liste o que encontrou e o que corrigiu.`,
    ].join("\n");
    const info = this.db
      .prepare(`INSERT INTO tarefas (titulo, descricao, criada_por, para, projeto_id, conversa_id, pasta, base, revisa, pedido_id) VALUES (?, ?, 'escritorio', ?, ?, ?, ?, ?, ?, ?)`)
      .run(`Revisar: ${t.titulo}`, descricao, revisor, t.projeto_id, t.conversa_id, t.pasta, t.base, t.id, t.pedido_id ?? null);
    const r = this.tarefa(Number(info.lastInsertRowid))!;
    this.enviarMensagem("escritorio", revisor, `Nova tarefa #${r.id} pra você: revisar o trabalho de ${t.responsavel} (#${t.id}).`, r.id);
    this.registrarEvento(revisor, "projeto", `Revisão cruzada: ${revisor} vai revisar a tarefa #${t.id} de ${t.responsavel}.`);
    return r;
  }

  /** Acrescenta texto ao resultado de uma tarefa já entregue (ex.: arquivos alterados, revisão). */
  anexarAoResultado(id: number, texto: string) {
    this.db.prepare(`UPDATE tarefas SET resultado = COALESCE(resultado, '') || ? WHERE id = ?`).run(texto, id);
  }

  concluirProjeto(coordenadora: string, id: number, resultado: string): Projeto {
    const p = this.projeto(id);
    if (!p) throw new Error(`Projeto #${id} não existe.`);
    if (p.coordenadora !== coordenadora) throw new Error(`Só ${p.coordenadora} conclui o projeto #${id}.`);
    const pendentes = this.partesDoProjeto(id).filter((t) => t.status === "aberta" || t.status === "em_andamento");
    if (pendentes.length) throw new Error(`Ainda faltam partes: ${pendentes.map((t) => `#${t.id} (${t.para})`).join(", ")}.`);
    this.db
      .prepare(`UPDATE projetos SET status = 'concluido', resultado = ?, atualizado_em = datetime('now') WHERE id = ?`)
      .run(resultado, id);
    this.enviarMensagem(coordenadora, "humano", `✅ Projeto #${id} concluído: ${p.titulo}\n\n${resultado}`, null, p.conversa_id);
    this.registrarEvento(coordenadora, "projeto", `Concluiu o projeto #${id}.`);
    return this.projeto(id)!;
  }

  lerConfig<T>(chave: string, padrao: T): T {
    const r = this.db.prepare(`SELECT valor FROM config WHERE chave = ?`).get(chave) as { valor: string } | undefined;
    return r ? (JSON.parse(r.valor) as T) : padrao;
  }

  gravarConfig(chave: string, valor: unknown) {
    this.db
      .prepare(`INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor`)
      .run(chave, JSON.stringify(valor));
  }

  // ---------- Permissões ----------

  nivelDe(agente: string): NivelPermissao {
    return this.lerConfig<Record<string, NivelPermissao>>("niveis", {})[agente] ?? "leitura";
  }

  definirNivel(agente: string, nivel: NivelPermissao) {
    if (!NIVEIS.includes(nivel)) throw new Error(`Nível inválido: ${nivel}`);
    this.gravarConfig("niveis", { ...this.lerConfig<Record<string, NivelPermissao>>("niveis", {}), [agente]: nivel });
    this.registrarEvento(agente, "config", `Permissão de ${agente}: ${nivel}.`);
  }

  /** Ferramentas que você mandou "sempre permitir" pra uma IA. */
  sempreDe(agente: string): string[] {
    return this.lerConfig<Record<string, string[]>>("sempre", {})[agente] ?? [];
  }

  definirSempre(agente: string, ferramentasLista: string[]) {
    // Ferramentas como o controle da tela nunca ficam liberadas de vez.
    const ferramentas = ferramentasLista.filter((f) => !exigePerguntar(f));
    this.gravarConfig("sempre", { ...this.lerConfig<Record<string, string[]>>("sempre", {}), [agente]: [...new Set(ferramentas)] });
  }

  /** Nível liberado só para a próxima execução daquela IA ("permitir uma vez"). */
  tomarUmaVez(agente: string): NivelPermissao | null {
    const mapa = this.lerConfig<Record<string, NivelPermissao>>("umaVez", {});
    const nivel = mapa[agente] ?? null;
    if (nivel) {
      delete mapa[agente];
      this.gravarConfig("umaVez", mapa);
    }
    return nivel;
  }

  pedirPermissao(
    agente: string,
    ferramenta: string,
    detalhe: string,
    tipo: "espera" | "recado",
    tarefaId: number | null = null,
  ): PedidoPermissao {
    const info = this.db
      .prepare(`INSERT INTO permissoes (agente, ferramenta, detalhe, tipo, tarefa_id) VALUES (?, ?, ?, ?, ?)`)
      .run(agente, ferramenta, detalhe.slice(0, 2000), tipo, tarefaId);
    this.registrarEvento(agente, "permissao", `${agente} pediu permissão: ${ferramenta}. ${detalhe.slice(0, 200)}`);
    this.avisarHumano({ titulo: `${agente} pede permissão`, texto: `${ferramenta}: ${detalhe.slice(0, 300)}\nAbra o KTN Office para responder.`, urgente: true });
    return this.pedido(Number(info.lastInsertRowid))!;
  }

  pedido(id: number): PedidoPermissao | undefined {
    return this.db.prepare(`SELECT * FROM permissoes WHERE id = ?`).get(id) as PedidoPermissao | undefined;
  }

  pedidosPendentes(): PedidoPermissao[] {
    return this.db.prepare(`SELECT * FROM permissoes WHERE status = 'pendente' ORDER BY id`).all() as PedidoPermissao[];
  }

  /**
   * Sua resposta ao pop-up. "Sempre": ferramenta exata entra na lista da IA, ou o nível dela sobe.
   * "Uma vez" num recado: o nível vale só para a próxima execução. A IA é avisada para continuar.
   */
  responderPermissao(id: number, permitir: boolean, sempre = false) {
    const p = this.pedido(id);
    if (!p) throw new Error(`Pedido #${id} não existe.`);
    if (p.status !== "pendente") throw new Error(`Pedido #${id} já foi respondido.`);
    this.db.prepare(`UPDATE permissoes SET status = ?, sempre = ? WHERE id = ?`).run(permitir ? "permitido" : "negado", sempre ? 1 : 0, id);
    const ehNivel = (NIVEIS as string[]).includes(p.ferramenta);
    if (permitir && sempre) {
      if (ehNivel) {
        const atual = NIVEIS.indexOf(this.nivelDe(p.agente));
        if (NIVEIS.indexOf(p.ferramenta as NivelPermissao) > atual) this.definirNivel(p.agente, p.ferramenta as NivelPermissao);
      } else this.definirSempre(p.agente, [...this.sempreDe(p.agente), p.ferramenta]);
    } else if (permitir && ehNivel) {
      this.gravarConfig("umaVez", { ...this.lerConfig<Record<string, string>>("umaVez", {}), [p.agente]: p.ferramenta });
    }
    this.registrarEvento(p.agente, "permissao", `Você ${permitir ? (sempre ? "sempre permitiu" : "permitiu uma vez") : "negou"}: ${p.ferramenta}.`);
    // Quem deixou recado não está esperando: precisa ser acordado com a resposta.
    if (p.tipo === "recado") {
      const tarefa = p.tarefa_id ? ` da tarefa #${p.tarefa_id} (ela continua com você; entregue com entregar_tarefa ao terminar)` : "";
      this.enviarMensagem(
        "escritorio",
        p.agente,
        permitir
          ? `O humano PERMITIU "${p.ferramenta}" (${sempre ? "sempre" : "só desta vez"}). Continue o trabalho${tarefa} de onde parou.`
          : `O humano NEGOU "${p.ferramenta}". Continue o trabalho${tarefa} sem isso, ou explique na entrega o que ficou faltando.`,
        p.tarefa_id,
      );
    }
  }

  expirarPedido(id: number) {
    this.db.prepare(`UPDATE permissoes SET status = 'expirado' WHERE id = ? AND status = 'pendente'`).run(id);
  }

  lerNotas(chave?: string) {
    return chave
      ? this.db.prepare(`SELECT * FROM notas WHERE chave = ?`).all(chave)
      : this.db.prepare(`SELECT chave, autor, atualizada_em, substr(conteudo, 1, 200) AS resumo FROM notas ORDER BY chave`).all();
  }
}
