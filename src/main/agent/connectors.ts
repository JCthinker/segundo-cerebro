import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { CLAUDE_AI_PREFIX, serverKey, serverOf } from '@shared/permissions'
import type { ClaudeConnector } from '@shared/types'
import { getSettings } from '../settings'
import { claudeExecutable } from './client'
import { connectorListFresh } from '@shared/connector-cache'

/**
 * Conexiones de la cuenta de claude.ai (Gmail, Google Drive, Notion…).
 * Claude Code las carga solo en cada ejecución cuando hay sesión con claude.ai.
 * Por defecto la app puede usarlas todas; el usuario puede apagar las que no quiera en Entradas.
 */

type Cached = { at: number; list: Omit<ClaudeConnector, 'enabled'>[] }
/** Cada cuenta de Claude tiene sus propias conexiones. */
const caches = new Map<string, Cached>()
/** Búsqueda en curso: si dos partes de la app preguntan a la vez, comparten la misma. */
const inFlight = new Map<string, Promise<void>>()
const accountKey = (env: Record<string, string | undefined>) => env.CEREBRO_ACCOUNT ?? 'main'

export function isConnectorName(name: string): boolean {
  return /^claude\.ai\s/i.test(name)
}

export function connectorLabel(name: string): string {
  return name.replace(/^claude\.ai\s+/i, '')
}

/** Arranca Claude Code sin enviar nada al modelo y pregunta qué conexiones tiene. */
export async function listClaudeConnectors(env: Record<string, string | undefined>, refresh = false): Promise<ClaudeConnector[]> {
  const off = new Set(getSettings().claudeConnectorsOff)
  if (getSettings().aiMode === 'api-key') return []
  const key = accountKey(env)
  const cache = caches.get(key)
  if (!cache || refresh || !connectorListFresh(cache.at, cache.list.length, Date.now())) {
    let p = inFlight.get(key)
    if (!p) {
      p = fetchConnectors(env, key).finally(() => inFlight.delete(key))
      inFlight.set(key, p)
    }
    await p
  }
  return (caches.get(key)?.list ?? []).map((c) => ({ ...c, enabled: !off.has(c.name) }))
}

async function fetchConnectors(env: Record<string, string | undefined>, key: string): Promise<void> {
  let release: () => void = () => undefined
  async function* idle(): AsyncGenerator<SDKUserMessage> {
    await new Promise<void>((r) => (release = r))
  }
  const q = query({ prompt: idle(), options: { tools: [], settingSources: [], persistSession: false, env, ...claudeExecutable() } })
  try {
    // Las conexiones aparecen y se conectan pasados unos segundos: esperamos a que se asienten.
    let status = await q.mcpServerStatus()
    for (let i = 0; i < 15; i++) {
      const mine = status.filter((s) => isConnectorName(s.name))
      if (i >= 3 && mine.length && !mine.some((s) => s.status === 'pending')) break
      await new Promise((r) => setTimeout(r, 1000))
      status = await q.mcpServerStatus()
    }
    caches.set(key, {
      at: Date.now(),
      list: status
        .filter((s) => isConnectorName(s.name))
        .map((s) => ({ name: s.name, label: connectorLabel(s.name), status: s.status, tools: s.tools?.length ?? 0 }))
    })
  } finally {
    release()
    q.close()
  }
}

/** Conexiones que la app puede usar: todas las de la cuenta menos las apagadas. Las busca si aún no se conocen. */
export async function enabledConnectorNames(env: Record<string, string | undefined>): Promise<string[]> {
  if (getSettings().aiMode === 'api-key') return []
  // Pregunta otra vez si la lista es vieja o salió vacía (p. ej. al arrancar, antes de que la cuenta contestara).
  await listClaudeConnectors(env).catch(() => undefined)
  const off = new Set(getSettings().claudeConnectorsOff)
  return (caches.get(accountKey(env))?.list ?? []).map((c) => c.name).filter((n) => !off.has(n))
}

/** Todas las conexiones conocidas, de cualquier cuenta (para apagar las que no tocan). */
export function knownConnectorNames(): string[] {
  return [...new Set([...caches.values()].flatMap((c) => c.list.map((x) => x.name)))]
}

/** ¿Es una herramienta de una conexión de claude.ai? */
export function isConnectorTool(toolName: string): boolean {
  return (serverOf(toolName) ?? '').startsWith(CLAUDE_AI_PREFIX)
}

/** ¿Puede esta ejecución usar esta herramienta de claude.ai? */
export function connectorToolAllowed(toolName: string, allowed: string[]): boolean {
  const server = serverOf(toolName)
  return !!server && allowed.some((n) => serverKey(n) === server)
}
