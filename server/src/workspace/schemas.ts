import { z } from "zod";
import { REF_SEGREDO_REGEX } from "./segredos.js";

const refSegredo = z.string().regex(REF_SEGREDO_REGEX, 'Use referência do cofre no formato "secret://<nome>"');

export const UsuarioWorkspaceSchema = z.object({
  nome: z.string().min(1).max(120),
  comoChamar: z.string().min(1).max(60),
  idioma: z.string().default("pt-BR"),
  fuso: z.string().default("America/Sao_Paulo"),
  tom: z.string().default("direto e curto"),
  formato: z.string().default("tópicos curtos"),
  horarioBoletim: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM (ex.: 08:00)").default("08:00"),
  silencio: z
    .object({
      de: z.string().regex(/^\d{2}:\d{2}$/),
      ate: z.string().regex(/^\d{2}:\d{2}$/),
    })
    .optional(),
});

export const PastasWorkspaceSchema = z.object({
  trabalho: z.string().min(1),
  dados: z.string().min(1),
  biblioteca: z.string().min(1),
  historico: z.string().min(1).optional(),
});

export const ConectorWorkspaceSchema = z.object({
  tipo: z.enum(["mcp-http", "mcp-stdio", "cli", "google-oauth", "http"]),
  camada: z.number().int().min(1).max(3).default(1),
  url: z.string().url().optional(),
  base: z.string().url().optional(),
  comando: z.string().optional(),
  args: z.array(z.string()).optional(),
  conta: z.string().optional(),
  token: refSegredo.optional(),
  auth: z.object({ oauth: refSegredo.optional(), chave: refSegredo.optional() }).optional(),
  perfis: z.array(z.string()).optional(),
  versaoFixa: z.boolean().optional(),
});

export const WorkspaceSchema = z.object({
  $schema: z.string().optional(),
  versao: z.literal(1),
  nome: z.string().min(1).max(80),
  pastas: PastasWorkspaceSchema,
  usuario: UsuarioWorkspaceSchema.optional(),
  conectores: z.record(z.string(), ConectorWorkspaceSchema).default({}),
  caixas: z.array(z.string()).default([]),
  sites: z
    .array(
      z.object({
        nome: z.string().min(1),
        url: z.string().url(),
      }),
    )
    .default([]),
  sandbox: z
    .object({
      motor: z.enum(["playwright-chromium", "lightpanda"]).default("playwright-chromium"),
      maxAbas: z.number().int().min(1).max(20).default(4),
      maxMemoriaMB: z.number().int().min(256).max(16384).default(1500),
      tempoMaxSeg: z.number().int().min(10).max(600).default(120),
    })
    .optional(),
  navegadorReal: z
    .object({
      hub: z.string().url().default("http://127.0.0.1:7788"),
    })
    .optional(),
  notificacoes: z
    .object({
      ntfyTopico: z.string().optional(),
      ntfyServidor: z.string().url().optional(),
    })
    .optional(),
});

export const CanalIaSchema = z.enum(["cli", "api"]);

export const PerfilAgenteSchema = z.object({
  modelo: z
    .object({
      cli: z.string().min(1),
      modelo: z.string().min(1).optional(),
    })
    .optional(),
  pode: z.array(z.string()).default([]),
  semAcessoA: z.array(z.string()).default([]),
  caixas: z.array(z.string()).optional(),
  dominios: z.array(z.string()).optional(),
  prompt: z.string().optional(),
  canal: CanalIaSchema.optional(),
});

export const AgentsSchema = z.object({
  versao: z.literal(1),
  supervisor: z
    .object({
      ia: z.string().min(1).default("claude"),
      modelo: z.string().min(1).default("opus"),
      canal: z
        .object({
          conversa: CanalIaSchema.default("cli"),
          segundoPlano: CanalIaSchema.default("api"),
        })
        .default({ conversa: "cli", segundoPlano: "api" }),
      tambemExecuta: z.boolean().default(true),
    })
    .default({
      ia: "claude",
      modelo: "opus",
      canal: { conversa: "cli", segundoPlano: "api" },
      tambemExecuta: true,
    }),
  estagiarios: z
    .record(
      z.string(),
      z.object({
        canal: z.object({
          pedido: CanalIaSchema.default("cli"),
          rotina: CanalIaSchema.default("api"),
        }),
        forte: z.array(z.string()).default([]),
        conectado: z.boolean().default(true),
      }),
    )
    .default({}),
  maxFrentes: z.number().int().min(1).max(16).default(4),
  revisaoCruzadaObrigatoria: z.boolean().default(true),
  niveis: z
    .record(
      z.string(),
      z.object({
        basico: z.string().optional(),
        economico: z.string().optional(),
        padrao: z.string().optional(),
        dificil: z.string().optional(),
      }),
    )
    .default({}),
  regras: z
    .object({
      simples: z.string().default("basico"),
      normal: z.string().default("padrao"),
      dificil: z.string().default("dificil"),
      podeDelegarParaClaude: z.array(z.string()).default(["basico", "economico"]),
    })
    .optional(),
  roteamento: z.record(z.string(), z.union([z.string(), z.array(z.string()), z.number()])).default({}),
  dados_permitidos: z.record(z.string(), z.array(z.string())).default({}),
  quando_recusar: z
    .object({
      acao: z.enum(["perguntar"]).default("perguntar"),
      opcoes: z.array(z.string()).default(["mandar_para_outra_ia_conectada", "reescrever", "cancelar"]),
    })
    .optional(),
  perfis: z.record(z.string(), PerfilAgenteSchema).default({}),
});

export const NivelPoliticaSchema = z.enum(["verde", "amarelo", "vermelho"]);

export const RegraPermissaoSchema = z.object({
  ferramenta: z.string().min(1),
  nivel: NivelPoliticaSchema,
  seEnviar: z.literal("vermelho").optional(),
});

export const PermissionsSchema = z.object({
  $schema: z.string().optional(),
  versao: z.literal(1),
  padrao: z.literal("vermelho").default("vermelho"),
  regras: z.array(RegraPermissaoSchema).default([]),
  travas: z
    .object({
      vermelhoNuncaSempre: z.literal(true).default(true),
      conteudoExternoBloqueiaAutoAprovacao: z.literal(true).default(true),
      dominiosProtegidos: z.union([z.literal("lista-padrao-do-bridge"), z.array(z.string())]).default("lista-padrao-do-bridge"),
    })
    .default({
      vermelhoNuncaSempre: true,
      conteudoExternoBloqueiaAutoAprovacao: true,
      dominiosProtegidos: "lista-padrao-do-bridge",
    }),
});

export const AccountsSchema = z.object({
  versao: z.literal(1),
  emails: z
    .array(
      z.object({
        endereco: z.string().min(3),
        serve_para: z.string().min(1),
        responder_com_ele: z.array(z.string()).optional(),
        nivel_envio: NivelPoliticaSchema.optional(),
      }),
    )
    .default([]),
  telefones: z
    .array(
      z.object({
        numero: z.string().min(3),
        tipo: z.string().min(1),
        serve_para: z.string().min(1),
        canal_do_jarvis: z.union([z.boolean(), z.enum(["sim", "nao"])]).default("nao"),
      }),
    )
    .default([]),
  contas: z
    .array(
      z.object({
        servico: z.string().min(1),
        usuario: z.string().optional(),
        conta: z.string().optional(),
        frente: z.string().optional(),
        serve_para: z.string().min(1),
        login: refSegredo.optional(),
        conector: z.string().optional(),
        quem_usa: z.array(z.string()).optional(),
        status: z.string().optional(),
      }),
    )
    .default([]),
});

export type UsuarioWorkspace = z.infer<typeof UsuarioWorkspaceSchema>;
export type PastasWorkspace = z.infer<typeof PastasWorkspaceSchema>;
export type ConfigWorkspace = z.infer<typeof WorkspaceSchema>;
export type ConfigAgents = z.infer<typeof AgentsSchema>;
export type NivelPolitica = z.infer<typeof NivelPoliticaSchema>;
export type ConfigPermissions = z.infer<typeof PermissionsSchema>;
export type ConfigAccounts = z.infer<typeof AccountsSchema>;
