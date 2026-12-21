/** Servidor MCP stdio mínimo usado em test/apis.ts (faz o papel do Playwright MCP). */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const s = new McpServer({ name: "playwright-falso", version: "1.0.0" });
s.registerTool("browser_navigate", { description: "Navega", inputSchema: { url: z.string() } }, async ({ url }) => ({
  content: [{ type: "text", text: `isolado em ${url} (proxy=${process.env.KTN_TESTE_AMBIENTE ?? "?"})` }],
}));
await s.connect(new StdioServerTransport());
