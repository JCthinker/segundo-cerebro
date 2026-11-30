/**
 * Lo mínimo del protocolo MCP (JSON-RPC) para que Claude Code / Claude Desktop
 * puedan usar la app como conector. Sin dependencias: solo traduce mensajes.
 */

export interface RpcTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  run: (args: Record<string, unknown>) => unknown
}

type RpcMessage = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }
type RpcReply = { jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: { code: number; message: string } }

export const MCP_PROTOCOL = '2025-06-18'

const ok = (id: RpcMessage['id'], result: unknown): RpcReply => ({ jsonrpc: '2.0', id: id ?? null, result })
const fail = (id: RpcMessage['id'], code: number, message: string): RpcReply => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

/** Responde a un mensaje. Devuelve null para avisos que no llevan respuesta. */
export function handleRpc(msg: RpcMessage, tools: RpcTool[]): RpcReply | null {
  if (!msg || typeof msg.method !== 'string') return fail(msg?.id, -32600, 'Mensaje no válido')
  const isNotification = msg.id === undefined || msg.id === null
  switch (msg.method) {
    case 'initialize':
      return ok(msg.id, {
        protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : MCP_PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: 'segundo-cerebro', version: '1.0.0' },
        instructions: 'Tareas, encargos, entregas y decisiones del usuario en su app Segundo Cerebro. Antes de borrar, confirma con el usuario qué tarea es.'
      })
    case 'ping':
      return ok(msg.id, {})
    case 'tools/list':
      return ok(msg.id, { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
    case 'tools/call': {
      const tool = tools.find((t) => t.name === msg.params?.name)
      if (!tool) return fail(msg.id, -32602, `No existe la herramienta ${String(msg.params?.name)}`)
      try {
        const out = tool.run((msg.params?.arguments as Record<string, unknown>) ?? {})
        return ok(msg.id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] })
      } catch (e) {
        return ok(msg.id, { content: [{ type: 'text', text: (e as Error).message }], isError: true })
      }
    }
    default:
      if (isNotification) return null
      return fail(msg.id, -32601, `Método no soportado: ${msg.method}`)
  }
}

/**
 * Solo aceptamos llamadas de programas de este Mac (Claude Code, Claude Desktop),
 * nunca de una página web: las webs mandan cabecera Origin y no usan "localhost" como Host real.
 */
export function isAllowedRequest(headers: { host?: string; origin?: string }, port: number): boolean {
  if (headers.origin) return false
  return headers.host === `127.0.0.1:${port}` || headers.host === `localhost:${port}`
}
