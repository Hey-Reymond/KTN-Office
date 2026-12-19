import { mkdirSync } from "node:fs";
import type { Escritorio, Tarefa } from "./db.js";
import { equipeAtiva, localizar } from "./equipe/detectar.js";
import { criarFuncionario } from "./equipe/apis.js";
import { esperaDoErro } from "./cota.js";
import { dispararVencidos } from "./agenda.js";
import { PASTA_PADRAO, pastaDaTarefa, pastaDoChat, processarIntegracoes } from "./integracao.js";
import { CliAgent, type Funcionario, type ResultadoTrabalho } from "./equipe/funcionario.js";
import { carregarRegistro, modeloDisponivel, modelosDisponiveis, resolverModelo, salvarDeteccaoModelo, type ConfigCli } from "./equipe/registro.js";
import { limparBiblioteca, salvarEntregaNaBiblioteca } from "./biblioteca.js";
import { arquivarArquivoNaConversa } from "./historico.js";

/** Erros que querem dizer "esse modelo não está no seu plano" (não é falha da IA). */
export const ERRO_MODELO = /model.{0,80}(not supported|not available|does not exist|not found|unavailable|no access)|unknown model|invalid model|modelo .{0,40}(indispon|não (está )?dispon)/i;

export interface ConfigRunner {
  ligado: boolean;
  /** Quem conversa com você e distribui o trabalho. */
  coordenadora: string;
  /** Pasta onde as IAs trabalham (arquivos do projeto). */
  pastaTrabalho: string;
  intervaloSeg: number;
  /** Trava contra loop: máximo de execuções por IA por hora. */
  maxPorHora: number;
  /** Tentativas antes de desistir de uma tarefa e avisar você. */
  maxTentativas: number;
  timeoutMin: number;
  /** Minutos sem nenhum sinal da IA para considerar que ela travou (provável limite de tokens). */
  inatividadeMin: number;
  /** Modelo da coordenadora quando ela lê a caixa e decide (vazio = padrão do CLI/API). */
  modeloCoordenadora: string;
  /** Repassar sozinho as tarefas de uma IA que ficou sem cota ou travou para outra IA livre. */
  repassarAutomatico: boolean;
  /** Minutos de pausa depois de 3 falhas seguidas da mesma IA. */
  pausaAposFalhasMin: number;
}

/** "claude-opus-…" → "opus" (o nome que aparece na interface). */
export function apelidoDoModelo(cli: ConfigCli, modelo: string | undefined): string | undefined {
  if (!modelo) return undefined;
  return Object.entries(cli.modelos ?? {}).find(([k, m]) => k === modelo || m.id === modelo)?.[0] ?? modelo;
}

export const CONFIG_PADRAO: ConfigRunner = {
  ligado: false,
  coordenadora: "claude",
  pastaTrabalho: PASTA_PADRAO,
  intervaloSeg: 5,
  maxPorHora: 20,
  maxTentativas: 2,
  timeoutMin: 20,
  inatividadeMin: 8,
  repassarAutomatico: true,
  modeloCoordenadora: "",
  pausaAposFalhasMin: 10,
};

type Fabrica = (id: string, cfg: ConfigCli) => Funcionario;

/**
 * O "expediente" do escritório: de tempos em tempos acorda, sem você, cada IA que tem
 * tarefa aberta ou mensagem não lida, roda o CLI dela e registra o que aconteceu.
 */
export class Runner {
  private trabalhando = new Map<
    string,
    { desde: number; oque: string; modelo?: string; ultimoSinal: number; progresso: { quando: number; frase: string }[] }
  >();
  private execucoes = new Map<string, number[]>();
  private tentativas = new Map<number, number>();
  private timer?: NodeJS.Timeout;
  private emCurso = new Set<Promise<void>>();
  /** Falhas seguidas por IA: depois de 3, ela fica de molho por um tempo (evita loop de erro). */
  private falhas = new Map<string, { seguidas: number; pausadaAte: number }>();

  constructor(
    private escritorio: Escritorio,
    private fabrica: Fabrica = criarFuncionario,
  ) {}

  get config(): ConfigRunner {
    return { ...CONFIG_PADRAO, ...this.escritorio.lerConfig<Partial<ConfigRunner>>("runner", {}) };
  }

  atualizarConfig(parcial: Partial<ConfigRunner>) {
    const nova = { ...this.config, ...parcial };
    this.escritorio.gravarConfig("runner", nova);
    this.escritorio.registrarEvento(null, "config", `Configuração do expediente atualizada.`);
    this.agendar();
    return nova;
  }

  /** Controle para interromper quem está trabalhando (botão Parar). */
  private paradas = new Map<string, { ctrl: AbortController; tarefa?: number; conversa?: number | null }>();

  /**
   * Botão Parar de um pedido: cancela as partes pendentes e interrompe na hora as IAs que estão nelas
   * (e a coordenadora, se ela estiver respondendo esse chat).
   */
  pararPedido(pedidoId: number): { canceladas: number; interrompidas: string[] } {
    const pedido = this.escritorio.mensagem(pedidoId);
    if (!pedido) throw new Error(`Pedido #${pedidoId} não existe.`);
    const canceladas = this.escritorio.pararPedido(pedidoId);
    const ids = new Set(canceladas.map((t) => t.id));
    const interrompidas: string[] = [];
    for (const [ia, p] of this.paradas) {
      const caixaDoChat = !p.tarefa && p.conversa != null && p.conversa === pedido.conversa_id;
      if ((p.tarefa && ids.has(p.tarefa)) || caixaDoChat) { p.ctrl.abort(); interrompidas.push(ia); }
    }
    // A caixa da coordenadora também não precisa mais tratar esse pedido.
    if (pedido.lida === 0) this.escritorio.marcarLida(pedido.id);
    this.escritorio.enviarMensagem(
      "escritorio", "humano",
      `⏹ Pedido parado${canceladas.length ? `: ${canceladas.length} parte(s) cancelada(s)` : ""}${interrompidas.length ? `; interrompi ${interrompidas.join(", ")}` : ""}.`,
      null, pedido.conversa_id,
    );
    return { canceladas: canceladas.length, interrompidas };
  }

  /**
   * Botão "Parar tudo" (kill switch): interrompe imediatamente TODAS as IAs em execução
   * e cancela todas as tarefas abertas/em andamento e projetos pendentes.
   */
  pararTudo(motivo = "Parar tudo acionado pelo humano."): { tarefasCanceladas: number; interrompidas: string[] } {
    const interrompidas: string[] = [];
    for (const [ia, p] of this.paradas) {
      p.ctrl.abort();
      interrompidas.push(ia);
    }
    const abertas = [
      ...this.escritorio.listarTarefas({ status: "aberta" }),
      ...this.escritorio.listarTarefas({ status: "em_andamento" }),
    ];
    for (const t of abertas) {
      try {
        this.escritorio.cancelarTarefa(t.id, motivo);
      } catch {
        // já encerrada
      }
    }
    this.escritorio.registrarEvento(
      "humano",
      "parado",
      `PARAR TUDO: ${abertas.length} tarefa(s) cancelada(s); ${interrompidas.length} execução(ões) interrompida(s).`,
    );
    return { tarefasCanceladas: abertas.length, interrompidas };
  }

  estado() {
    const agora = Date.now();
    return {
      ...this.config,
      trabalhando: Object.fromEntries(this.trabalhando),
      pausadas: Object.fromEntries(
        [...this.falhas].filter(([, f]) => f.pausadaAte > agora).map(([id, f]) => [id, f.pausadaAte]),
      ),
    };
  }

  /** Tira a pausa de uma IA (botão na interface). */
  retomar(id: string) {
    this.falhas.delete(id);
    this.escritorio.registrarEvento(id, "config", `${id} foi liberada para voltar a trabalhar.`);
  }

  iniciar() {
    this.agendar();
  }

  parar() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private agendar() {
    this.parar();
    this.timer = setTimeout(() => {
      this.ciclo()
        .catch((e) => this.escritorio.registrarEvento(null, "erro", `Erro no expediente: ${e}`))
        .finally(() => this.agendar());
    }, this.config.intervaloSeg * 1000);
    this.timer.unref?.();
  }

  /** Espera todo mundo que está trabalhando terminar (usado em testes e ao desligar). */
  async aguardarOcioso() {
    while (this.emCurso.size) await Promise.all([...this.emCurso]);
  }

  /**
   * Uma volta pelo escritório: acorda quem tem trabalho e NÃO espera terminar.
   * Assim cada IA trabalha no seu ritmo, em paralelo; quem termina antes pega a próxima.
   */
  async ciclo(): Promise<void> {
    const cfg = this.config;
    if (!cfg.ligado) return;
    dispararVencidos(this.escritorio, cfg.coordenadora);
    const registro = carregarRegistro();
    const fora = this.escritorio.lerConfig<string[]>("foraDaEquipe", []);
    for (const [id, cli] of Object.entries(registro)) {
      if (cli.ativo === false || fora.includes(id) || this.trabalhando.has(id)) continue;
      if ((this.falhas.get(id)?.pausadaAte ?? 0) > Date.now()) continue;
      if (this.escritorio.semCotaAte(id)) continue; // esperando a cota renovar
      if (!localizar(cli)) continue;
      const trabalho = this.proximoTrabalho(id, cli);
      if (!trabalho) continue;
      if (!this.dentroDoLimite(id, cfg.maxPorHora)) continue;
      const p: Promise<void> = this.executar(id, cli, trabalho, cfg)
        .catch((e) => this.escritorio.registrarEvento(id, "erro", `Erro inesperado: ${e}`))
        .finally(() => this.emCurso.delete(p));
      this.emCurso.add(p);
    }
  }

  private modeloFixoCoordenadora(id: string, cli: ConfigCli): string | undefined {
    const m = this.config.modeloCoordenadora;
    return id === this.config.coordenadora && m && modeloDisponivel(cli, m) ? m : undefined;
  }

  private proximoTrabalho(id: string, cli: ConfigCli): { prompt: string; modelo?: string; tarefa?: Tarefa; oque: string; pasta: string } | null {
    const tarefa = this.escritorio.tarefasAbertasPara(id)[0];
    if (tarefa) {
      // A coordenadora tem modelo fixo (escolhido pelo humano); as outras usam o que a coordenadora pediu.
      const modelo = this.modeloFixoCoordenadora(id, cli) ?? (tarefa.modelo && modeloDisponivel(cli, tarefa.modelo) ? tarefa.modelo : undefined);
      return {
        tarefa,
        modelo,
        oque: `tarefa #${tarefa.id}`,
        pasta: pastaDaTarefa(this.escritorio, tarefa),
        prompt: [
          `Você é "${id}" no KTN Office. Use as ferramentas do servidor MCP "office".`,
          `1. pegar_tarefa com id ${tarefa.id}.`,
          `2. Faça o trabalho: "${tarefa.titulo}".`,
          `   Antes de pesquisar na internet ou clonar, veja a ferramenta biblioteca (pode já ter isso de outro chat).`,
          `3. entregar_tarefa com um resultado completo (o que fez, arquivos, pendências).`,
          `4. registrar_uso com uma estimativa dos tokens gastos.`,
          `Se precisar de ajuda de outra IA, crie uma tarefa para ela e entregue a sua dizendo o que ficou pendente.`,
          `Se uma ação for bloqueada por falta de permissão (editar arquivos, rodar comandos), chame solicitar_permissao`,
          `explicando o que e por quê, NÃO entregue a tarefa e encerre: você será acordado com a resposta do humano.`,
          ...(tarefa.conversa_id
            ? [`Contexto: este trabalho é do chat #${tarefa.conversa_id}. Se precisar, use ler_memoria e historico_conversa com conversa_id ${tarefa.conversa_id}.`]
            : []),
          ...(tarefa.revisa
            ? [`Esta é uma REVISÃO CRUZADA: leia a descrição da tarefa, revise com cuidado e comece a entrega com APROVADO ou PRECISA AJUSTE.`]
            : []),
          ...(tarefa.branch
            ? [`Você está numa CÓPIA PRÓPRIA do projeto (git worktree, branch ${tarefa.branch}). Edite os arquivos aqui à vontade:`,
               `outras IAs trabalham em cópias separadas. Não precisa fazer commit; o escritório salva quando você entregar.`]
            : []),
        ].join("\n"),
      };
    }
    if (this.escritorio.temNaoLidas(id) > 0) {
      return {
        oque: "caixa de entrada",
        pasta: this.pastaDaCaixa(id),
        modelo: this.modeloFixoCoordenadora(id, cli),
        prompt: [
          `Você é "${id}" no KTN Office. Use as ferramentas do servidor MCP "office".`,
          `Leia sua caixa (ler_caixa) e dê continuidade:`,
          ...(id === this.config.coordenadora
            ? [
                `- Você é a COORDENADORA. Cada pedido do humano vem com "modo":`,
                `  * "manual" (com equipe_escolhida): divida OBRIGATORIAMENTE entre exatamente essas IAs, uma parte para cada,`,
                `    mesmo que seja simples (criar_projeto + distribuir_projeto). Se só você foi escolhida, faça sozinha.`,
                `  * "automatico": você decide. Pergunta simples: responda direto. Área específica: dê para a IA mais`,
                `    competente nela (criar_tarefa). Trabalho pesado: criar_projeto + distribuir_projeto com uma parte para cada IA.`,
                `  Seu modelo é fixo (o humano escolheu). Você escolhe o modelo das OUTRAS IAs a cada pergunta, pelo tamanho DESTA`,
                `  pergunta: no mesmo chat, uma difícil pede modelo forte e a seguinte, simples, um barato (veja modelos_equipe).`,
                `  Não repita o modelo do pedido anterior só porque foi usado antes.`,
                `- Aviso de que todas as partes de um projeto terminaram: status_projeto, junte tudo com a sua parte (merge),`,
                `  revise a qualidade e finalize com concluir_projeto (o resultado vai para o humano).`,
                `- Cota: veja "cota" no status_equipe. Quem está "baixa" recebe partes menores/modelos mais baratos;`,
                `  quem está "sem_cota" fica fora da divisão até renovar.`,
              ]
            : [`- Pedido do humano: resolva ou responda; se precisar de outra IA, crie uma tarefa para ela.`]),
          `- Entrega de outra IA (tarefa avulsa): use o resultado para concluir o trabalho.`,
          `- Mensagem de "agenda" é um pedido que o humano agendou: trate como pedido dele e responda ao humano no mesmo chat.`,
          `- Se o humano pedir algo recorrente ("todo dia", "toda segunda", "daqui a 2h"), use agendar.`,
          `- Cada mensagem do humano tem conversa_id (o chat). Antes de agir, leia ler_memoria (e historico_conversa se precisar)`,
          `  desse chat. Responda com mandar_mensagem para "humano" passando o mesmo conversa_id, e use esse conversa_id em criar_projeto.`,
          `- Antes de pesquisar na internet ou clonar um repositório, procure na biblioteca (ferramenta biblioteca):`,
          `  anexos, repositórios e entregas de outros chats ficam lá e podem já ter a resposta.`,
          `- Anote com escrever_memoria o que vale lembrar nas próximas vezes (decisões, preferências, caminhos de arquivos).`,
          `Não fique esperando: o escritório te acorda de novo quando chegar algo.`,
        ].join("\n"),
      };
    }
    return null;
  }

  /**
   * Repassa as tarefas pendentes de uma IA para outras livres: com cota, sem pausa, sem trabalho em andamento,
   * preferindo quem tem menos coisa na fila. A coordenadora nunca é tirada do papel dela.
   */
  private repassarTarefas(de: string, porque: string): { tarefa: number; para: string }[] {
    const fora = this.escritorio.lerConfig<string[]>("foraDaEquipe", []);
    const candidatas = equipeAtiva(fora).filter(
      (a) => a !== de && !this.escritorio.semCotaAte(a) && (this.falhas.get(a)?.pausadaAte ?? 0) <= Date.now(),
    );
    const feitas: { tarefa: number; para: string }[] = [];
    for (const t of this.escritorio.tarefasPendentesDe(de)) {
      // Revisão: qualquer outra IA serve, menos o autor do trabalho revisado.
      const autor = t.revisa ? this.escritorio.tarefa(t.revisa)?.responsavel : null;
      const fila = (a: string) => this.escritorio.tarefasAbertasPara(a).length + (this.trabalhando.has(a) ? 1 : 0);
      const para = candidatas.filter((a) => a !== autor).sort((x, y) => fila(x) - fila(y))[0];
      if (!para) continue;
      try {
        this.escritorio.reatribuirTarefa(t.id, para, `${de} ${porque}`);
        feitas.push({ tarefa: t.id, para });
      } catch { /* mudou de estado no meio do caminho */ }
    }
    return feitas;
  }

  /** Pasta para ler a caixa: a cópia final do projeto em fechamento, ou a pasta do chat da mensagem mais recente. */
  private pastaDaCaixa(id: string): string {
    const conversa = this.escritorio.conversaDaProximaMensagem(id);
    const fechando = this.escritorio.projetosEm("consolidando").find((p) => p.coordenadora === id && p.pasta_final && (!conversa || p.conversa_id === conversa));
    return fechando?.pasta_final ?? pastaDoChat(this.escritorio, conversa);
  }

  private dentroDoLimite(id: string, maxPorHora: number) {
    const umaHora = Date.now() - 3_600_000;
    const lista = (this.execucoes.get(id) ?? []).filter((t) => t > umaHora);
    this.execucoes.set(id, lista);
    if (lista.length < maxPorHora) return true;
    if (lista.length === maxPorHora) {
      lista.push(Date.now()); // avisa uma vez só
      this.escritorio.registrarEvento(id, "limite", `${id} atingiu ${maxPorHora} execuções na última hora; pausado.`);
      this.escritorio.enviarMensagem("escritorio", "humano", `${id} foi pausado: atingiu o limite de ${maxPorHora} execuções/hora.`);
    }
    return false;
  }

  private async executar(
    id: string,
    cli: ConfigCli,
    trabalho: { prompt: string; modelo?: string; tarefa?: Tarefa; oque: string; pasta: string },
    cfg: ConfigRunner,
  ) {
    const modeloReal = resolverModelo(cli, trabalho.modelo);
    const msgAntes = this.escritorio.ultimaMensagemId();
    const estado = { desde: Date.now(), oque: trabalho.oque, modelo: modeloReal, ultimoSinal: Date.now(), progresso: [] as { quando: number; frase: string }[] };
    this.trabalhando.set(id, estado);
    const ctrl = new AbortController();
    this.paradas.set(id, { ctrl, tarefa: trabalho.tarefa?.id, conversa: trabalho.tarefa ? trabalho.tarefa.conversa_id : this.escritorio.conversaAtualCom(id) });
    this.execucoes.get(id)?.push(Date.now()) ?? this.execucoes.set(id, [Date.now()]);
    this.escritorio.registrarEvento(id, "inicio", `Começou ${trabalho.oque}${modeloReal ? ` (modelo ${modeloReal})` : ""}.`);
    let r: ResultadoTrabalho;
    try {
      mkdirSync(trabalho.pasta, { recursive: true });
      const nivel = this.escritorio.tomarUmaVez(id) ?? this.escritorio.nivelDe(id);
      const progredir = (frase: string) => {
        estado.ultimoSinal = Date.now();
        if (estado.progresso.at(-1)?.frase === frase) return;
        estado.progresso.push({ quando: Date.now(), frase });
        if (estado.progresso.length > 12) estado.progresso.shift();
      };
      r = await this.fabrica(id, cli).trabalhar(trabalho.prompt, {
        modelo: trabalho.modelo,
        nivel,
        ferramentas: this.escritorio.sempreDe(id),
        cwd: trabalho.pasta,
        timeoutMs: cfg.timeoutMin * 60_000,
        inatividadeMs: cfg.inatividadeMin * 60_000,
        aoProgredir: progredir,
        signal: ctrl.signal,
      });
      // Modelo recusado pelo plano: aprende (marca indisponível) e tenta o próximo modelo liberado.
      // Também cobre o caso em que o PRÓPRIO padrão do CLI não está no plano (o erro cita o id do modelo).
      const tentados = new Set<string>();
      let atual = trabalho.modelo;
      for (let i = 0; i < 5 && !r.ok && !ctrl.signal.aborted && ERRO_MODELO.test(r.erro ?? ""); i++) {
        const motivo = (r.erro ?? "").slice(0, 200);
        const cfgAtual = carregarRegistro()[id] ?? cli;
        const recusado =
          atual ?? Object.entries(cfgAtual.modelos ?? {}).find(([k, m]) => (r.erro ?? "").includes(m.id ?? k))?.[0];
        if (recusado) {
          salvarDeteccaoModelo(id, recusado, motivo);
          tentados.add(recusado);
        }
        const proximo = Object.keys(modelosDisponiveis(carregarRegistro()[id] ?? cli)).find((k) => !tentados.has(k));
        if (!proximo && atual === undefined) break; // já tentou o padrão do CLI e não sobrou nada
        this.escritorio.registrarEvento(id, "config", `Modelo ${recusado ?? "padrão"} não está no seu plano; marcado como indisponível. Tentando ${proximo ?? "o modelo padrão do CLI"}.`);
        estado.progresso.push({ quando: Date.now(), frase: `🔁 ${recusado ?? "padrão"} não está no plano; tentando ${proximo ?? "o padrão"}` });
        atual = proximo;
        estado.modelo = proximo;
        r = await this.fabrica(id, carregarRegistro()[id] ?? cli).trabalhar(trabalho.prompt, {
          modelo: proximo,
          nivel,
          ferramentas: this.escritorio.sempreDe(id),
          cwd: trabalho.pasta,
          timeoutMs: cfg.timeoutMin * 60_000,
          inatividadeMs: cfg.inatividadeMin * 60_000,
          aoProgredir: progredir,
          signal: ctrl.signal,
        });
      }
    } catch (e) {
      r = { ok: false, texto: "", erro: String(e) };
    } finally {
      this.trabalhando.delete(id);
      this.paradas.delete(id);
    }
    if (ctrl.signal.aborted) {
      // Parado pelo humano: não é falha nem falta de cota; nada de repassar.
      this.escritorio.registrarEvento(id, "parado", `Interrompida pelo humano (${trabalho.oque}).`);
      return;
    }

    // Registra o modelo que de fato rodou (nome curto, ex.: "opus"), para o chat mostrar quem usou o quê.
    const usado = apelidoDoModelo(cli, estado.modelo) ?? "padrão do CLI";
    if (trabalho.tarefa) this.escritorio.registrarModeloUsado(trabalho.tarefa.id, usado);
    this.escritorio.marcarModeloMensagens(id, msgAntes, usado);
    // Parte entregue: vira um .md na biblioteca, para qualquer IA (de qualquer chat) reaproveitar.
    const entregue = trabalho.tarefa ? this.escritorio.tarefa(trabalho.tarefa.id) : undefined;
    if (entregue?.status === "entregue" && entregue.resultado) {
      try {
        const arqEntrega = salvarEntregaNaBiblioteca(this.escritorio, entregue, usado);
        arquivarArquivoNaConversa(this.escritorio, entregue.conversa_id, arqEntrega, "entregas");
        limparBiblioteca(this.escritorio);
      } catch { /* biblioteca é ajuda, não trava a equipe */ }
    }
    if (r.tokens) this.escritorio.registrarUso(id, r.tokens.entrada + r.tokens.saida);
    else this.escritorio.registrarUso(id, 0); // conta a execução mesmo sem tokens informados
    if (r.cota) this.escritorio.atualizarCota(id, r.cota.percentual, r.cota.renovaEm);
    const erroCurto = (r.erro ?? "").split("\n").slice(0, 3).join(" ").slice(0, 300);
    if (!r.ok && (r.semCota || r.motivo === "travou")) {
      // Limite do plano (ou parou de responder, que quase sempre é isso): não é falha da IA.
      // Ela espera renovar e as tarefas dela vão para outra IA livre, sem ninguém precisar mandar.
      const travou = r.motivo === "travou" && !r.semCota;
      const ate = travou ? Date.now() + 15 * 60_000 : esperaDoErro(r.erro ?? "");
      this.escritorio.marcarSemCota(id, ate);
      const hora = new Date(ate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      const porque = travou ? "parou de responder (provável limite de tokens)" : "atingiu o limite de uso do plano";
      this.escritorio.registrarEvento(id, "limite", `${id} ${porque}; volta por volta das ${hora}.`);
      const repassadas = cfg.repassarAutomatico ? this.repassarTarefas(id, porque) : [];
      this.escritorio.enviarMensagem(
        "escritorio",
        "humano",
        `⏳ ${id} ${porque} e volta por volta das ${hora}.` +
          (repassadas.length ? ` Repassei ${repassadas.map((x) => `#${x.tarefa} para ${x.para}`).join(", ")}.` : " As tarefas dela esperam (ninguém livre para repassar)."),
      );
      if (id !== this.config.coordenadora && !repassadas.length) {
        this.escritorio.enviarMensagem("escritorio", this.config.coordenadora, `${id} ${porque} até ${hora} e não achei outra IA livre para as tarefas dela. Decida se espera ou divide de outro jeito.`);
      }
      return;
    }
    if (!r.ok && r.motivo === "contexto") {
      // A conversa/arquivos não couberam no modelo: avisa quem pediu para dividir em partes menores.
      const t = trabalho.tarefa;
      const quem = t?.criada_por && t.criada_por !== "escritorio" ? t.criada_por : this.config.coordenadora;
      this.escritorio.registrarEvento(id, "limite", `${id}: o pedido ficou grande demais para o modelo (contexto cheio).`);
      if (t) {
        this.escritorio.cancelarTarefa(t.id, `Grande demais para ${id} (contexto do modelo estourou). Divida em partes menores.`);
        if (quem !== id) this.escritorio.enviarMensagem("escritorio", quem, `A tarefa #${t.id} ficou grande demais para ${id} (o contexto do modelo estourou). Divida em partes menores ou mande para uma IA com mais contexto.`);
      }
      return;
    }
    if (r.ok) {
      this.falhas.delete(id);
      this.escritorio.registrarEvento(id, "fim", `Terminou ${trabalho.oque}. ${r.texto.slice(0, 300)}`);
    } else {
      this.escritorio.registrarEvento(id, "erro", `Falhou em ${trabalho.oque}: ${erroCurto}`);
      const f = this.falhas.get(id) ?? { seguidas: 0, pausadaAte: 0 };
      f.seguidas++;
      if (f.seguidas >= 3) {
        f.pausadaAte = Date.now() + cfg.pausaAposFalhasMin * 60_000;
        f.seguidas = 0;
        this.escritorio.registrarEvento(id, "limite", `${id} falhou 3 vezes seguidas; pausada por ${cfg.pausaAposFalhasMin} min.`);
        this.escritorio.enviarMensagem(
          "escritorio",
          "humano",
          `⚠️ ${id} falhou 3 vezes seguidas e foi pausada por ${cfg.pausaAposFalhasMin} min. Último erro: ${erroCurto}`,
        );
      }
      this.falhas.set(id, f);
    }

    await processarIntegracoes(this.escritorio).catch(() => {});
    // Tarefa que continua aberta = a IA não pegou. Conta tentativa e desiste depois do limite.
    if (trabalho.tarefa && this.escritorio.tarefa(trabalho.tarefa.id)?.status === "aberta") {
      const n = (this.tentativas.get(trabalho.tarefa.id) ?? 0) + 1;
      this.tentativas.set(trabalho.tarefa.id, n);
      if (n >= cfg.maxTentativas) {
        const motivo = `Cancelada após ${n} tentativas sem ${id} assumir. Último erro: ${erroCurto || "nenhum"}`;
        this.escritorio.cancelarTarefa(trabalho.tarefa.id, motivo);
        this.escritorio.enviarMensagem("escritorio", "humano", `Tarefa #${trabalho.tarefa.id}: ${motivo}`, trabalho.tarefa.id);
        this.escritorio.registrarEvento(id, "erro", motivo);
        await processarIntegracoes(this.escritorio).catch(() => {});
      }
    }
  }
}
