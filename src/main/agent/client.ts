import { app } from 'electron'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { messageContent } from '@shared/paste'
import { query, type CanUseTool, type EffortLevel, type McpServerConfig, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AiStatus } from '@shared/types'
import { serverKey } from '@shared/permissions'
import { antigravityModel } from '@shared/antigravity'
import { modelFor, type ModelTier } from '@shared/models'
import { getApiKey, getSettings } from '../settings'
import { askAntigravity } from './antigravity'
import { connectorToolAllowed, enabledConnectorNames, isConnectorTool, knownConnectorNames } from './connectors'
import { accountDir, claudeBinary, currentAccount, markExhausted } from '../accounts'
import { isLimitError } from '@shared/accounts'
import { amountsFromResult, totalTokens, type UsageAmounts } from '@shared/usage-log'
import { addUsage } from '../db'

export interface AgentEvent {
  type: 'text' | 'tool'
  text: string
  toolName?: string
  input?: unknown
}

export interface RunAgentOptions {
  /** Para qué es (sale en el registro de consumo): «Jira», «Resumen del día»… */
  task?: string
  prompt: string
  system: string
  mcpServers?: Record<string, McpServerConfig>
  /** Herramientas integradas de Claude Code permitidas (por defecto ninguna: solo MCP). */
  builtinTools?: string[]
  canUseTool?: CanUseTool
  /**
   * Conexiones de claude.ai que puede usar esta ejecución: 'enabled' = todas menos las que el usuario apagó,
   * o una lista concreta (siempre dentro de esas). Por defecto ninguna.
   */
  connectors?: 'enabled' | string[]
  outputSchema?: Record<string, unknown>
  /** «quick» (barato) para leer y decidir; «strong» (potente, por defecto) para proponer y ejecutar soluciones. */
  tier?: ModelTier
  /**
   * Si esta tarea usa herramientas de la app pero también puede hacerla un modelo sin ellas (Antigravity):
   * la petición completa para ese caso.
   */
  promptWithoutTools?: () => string
  effort?: EffortLevel
  maxTurns?: number
  onEvent?: (e: AgentEvent) => void
  abortController?: AbortController
}

export interface RunAgentResult {
  text: string
  structured: unknown
}

export class AiUnavailableError extends Error {}

/** La cuenta se ha quedado sin uso (resetsAt: cuándo se recupera, si Claude lo dice). */
export class LimitError extends Error {
  constructor(
    message: string,
    readonly resetsAt?: number
  ) {
    super(message)
  }
}

/** Con qué cuenta trabaja esta ejecución (la apunta agentEnv en CEREBRO_ACCOUNT). */
export const accountOf = (env: Record<string, string | undefined>) => env.CEREBRO_ACCOUNT

export function agentEnv(): Record<string, string | undefined> {
  const s = getSettings()
  const env: Record<string, string | undefined> = { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'segundo-cerebro/0.1.0' }
  if (s.aiMode === 'api-key') {
    const key = getApiKey()
    if (!key) throw new AiUnavailableError('Falta la API key. Añádela en Ajustes.')
    env.ANTHROPIC_API_KEY = key
  } else {
    // Modo cuenta de Claude: que no se cuele una API key del entorno.
    delete env.ANTHROPIC_API_KEY
    const id = currentAccount()
    env.CEREBRO_ACCOUNT = id
    const dir = accountDir(id)
    if (dir) env.CLAUDE_CONFIG_DIR = dir
  }
  return env
}

/**
 * En la app instalada, el ejecutable de Claude Code va fuera del paquete asar
 * (no se puede ejecutar desde dentro).
 */
export function claudeExecutable(): { pathToClaudeCodeExecutable?: string } {
  if (!app.isPackaged) return {}
  return { pathToClaudeCodeExecutable: claudeBinary() }
}

/** Por defecto solo se permiten las herramientas internas de la app. */
const internalOnly: CanUseTool = async (name, input) =>
  name.startsWith('mcp__cerebro__')
    ? { behavior: 'allow', updatedInput: input }
    : { behavior: 'deny', message: 'Esta tarea no puede usar herramientas externas.' }

/**
 * Ejecuta la petición y devuelve el texto final (y la salida estructurada si se pidió).
 * Leer y decidir va a Antigravity si se eligió uno de sus modelos; si falla, lo hace Claude para no perder nada.
 * Lo que necesita las conexiones de Claude (Jira, Slack, correo…) lo hace siempre Claude.
 */
export async function runAgent(o: RunAgentOptions): Promise<RunAgentResult> {
  const model = o.tier === 'quick' ? antigravityModel(getSettings().quickModel) : null
  const selfContained = !o.connectors?.length && !o.builtinTools?.length && (!o.mcpServers || !!o.promptWithoutTools)
  if (model && selfContained) {
    try {
      return await askAntigravity({ model, system: o.system, prompt: o.promptWithoutTools?.() ?? o.prompt, schema: o.outputSchema, signal: o.abortController?.signal })
    } catch (e) {
      if (o.abortController?.signal.aborted) throw e
    }
  }
  return runClaude(o)
}

/** Si la cuenta se queda sin uso, lo vuelve a intentar con la siguiente (mientras quede alguna libre). */
async function runClaude(o: RunAgentOptions): Promise<RunAgentResult> {
  for (;;) {
    const env = agentEnv()
    try {
      return await runClaudeWith(o, env)
    } catch (e) {
      const account = accountOf(env)
      const limited = e instanceof LimitError || isLimitError(e instanceof Error ? e.message : String(e))
      if (!limited || !account || o.abortController?.signal.aborted) throw e
      if (!markExhausted(account, e instanceof LimitError ? e.resetsAt : undefined)) throw e
    }
  }
}

async function runClaudeWith(o: RunAgentOptions, env: Record<string, string | undefined>): Promise<RunAgentResult> {
  const s = getSettings()
  // Para saber qué conexiones hay (y quitar las apagadas) se buscan una vez y se guardan en caché.
  const usable = s.aiMode === 'claude-code' && o.connectors?.length ? await enabledConnectorNames(env) : []
  const allowed = o.connectors === 'enabled' ? usable : (o.connectors ?? []).filter((n) => usable.includes(n))
  // Sin conexiones permitidas, Claude Code no las carga. Con alguna, las demás se quitan.
  if (!allowed.length) env.ENABLE_CLAUDEAI_MCP_SERVERS = 'false'
  const disallowedTools = knownConnectorNames()
    .filter((n) => !allowed.includes(n))
    .map((n) => `mcp__${serverKey(n)}`)
  const gate = o.canUseTool ?? internalOnly
  const canUseTool: CanUseTool = async (name, input, ctx) =>
    isConnectorTool(name) && !connectorToolAllowed(name, allowed)
      ? { behavior: 'deny', message: 'Esa conexión no está activada para la app.' }
      : gate(name, input, ctx)

  // Con conexiones de claude.ai, el mensaje se envía cuando ya están conectadas
  // (si no, Claude empieza sin verlas). Las que no se usan se apagan.
  let start: () => void = () => undefined
  let finish: () => void = () => undefined
  const started = new Promise<void>((r) => (start = r))
  const finished = new Promise<void>((r) => (finish = r))
  async function* streamed(): AsyncGenerator<SDKUserMessage> {
    await started
    yield { type: 'user', message: { role: 'user', content: o.prompt }, parent_tool_use_id: null }
    await finished
  }

  const q = query({
    prompt: allowed.length ? streamed() : o.prompt,
    options: {
      model: modelFor(o.tier ?? 'strong', s),
      systemPrompt: o.system,
      tools: o.builtinTools ?? [],
      mcpServers: o.mcpServers ?? {},
      canUseTool,
      disallowedTools,
      permissionMode: 'default',
      settingSources: s.useClaudeCodeConnections ? ['user'] : [],
      persistSession: false,
      maxTurns: o.maxTurns ?? 12,
      effort: o.effort ?? 'medium',
      env,
      ...claudeExecutable(),
      abortController: o.abortController,
      ...(o.outputSchema ? { outputFormat: { type: 'json_schema' as const, schema: o.outputSchema } } : {})
    }
  })

  if (allowed.length) {
    try {
      await waitForConnectors(q, allowed)
    } finally {
      start()
    }
  }

  try {
    return await consume(q, o)
  } finally {
    finish()
    if (allowed.length) q.close()
  }
}

export interface SessionOptions {
  system: string
  mcpServers?: Record<string, McpServerConfig>
  canUseTool: CanUseTool
  connectors?: 'enabled' | string[]
  tier?: ModelTier
  /** Modelo concreto (p. ej. el elegido en el chat); si falta, el del «tier». */
  model?: string
  effort?: EffortLevel
  /** Carpeta desde la que trabaja (por defecto, tu carpeta personal). */
  cwd?: string
}

export interface AgentSession {
  q: Query
  /** La cuenta de Claude con la que habla (si se usa cuenta y no API key). */
  account?: string
  /** Le manda un mensaje (con imágenes, si las hay): si está trabajando, lo lee al terminar el paso en curso. */
  send(text: string, images?: string[]): void
  /** Termina la conversación (no queda guardada en Claude Code). */
  close(): void
}

/**
 * Una conversación viva con Claude, como en la app de Claude: le escribes, trabaja, le contestas y
 * sigue donde estaba. Tiene las herramientas de Claude Code (tu ordenador, internet, tus skills),
 * siempre pasando por tus permisos.
 */
export async function openSession(o: SessionOptions): Promise<AgentSession> {
  const s = getSettings()
  const env = agentEnv()
  const usable = s.aiMode === 'claude-code' && o.connectors?.length ? await enabledConnectorNames(env) : []
  const allowed = o.connectors === 'enabled' ? usable : (o.connectors ?? []).filter((n) => usable.includes(n))
  if (!allowed.length) env.ENABLE_CLAUDEAI_MCP_SERVERS = 'false'
  const disallowedTools = knownConnectorNames()
    .filter((n) => !allowed.includes(n))
    .map((n) => `mcp__${serverKey(n)}`)
    // El chat no usa el «modo plan»: Claude se pone a trabajar directamente (y así no se queda esperando un OK que no se ve).
    .concat(['EnterPlanMode', 'ExitPlanMode'])
  const canUseTool: CanUseTool = async (name, input, ctx) =>
    isConnectorTool(name) && !connectorToolAllowed(name, allowed)
      ? { behavior: 'deny', message: 'Esa conexión no está activada para la app.' }
      : o.canUseTool(name, input, ctx)

  const inbox: SDKUserMessage[] = []
  let wake: (() => void) | null = null
  let closed = false
  let start: () => void = () => undefined
  const started = new Promise<void>((r) => (start = r))
  async function* input(): AsyncGenerator<SDKUserMessage> {
    await started
    while (!closed) {
      const next = inbox.shift()
      if (next) yield next
      else await new Promise<void>((r) => (wake = r))
    }
  }
  const poke = () => {
    const w = wake
    wake = null
    w?.()
  }

  const q = query({
    prompt: input(),
    options: {
      model: o.model ?? modelFor(o.tier ?? 'strong', s),
      systemPrompt: { type: 'preset', preset: 'claude_code', append: o.system },
      tools: { type: 'preset', preset: 'claude_code' },
      skills: 'all',
      mcpServers: o.mcpServers ?? {},
      canUseTool,
      disallowedTools,
      permissionMode: 'default',
      settingSources: ['user'],
      persistSession: false,
      cwd: o.cwd ?? homedir(),
      maxTurns: 200,
      effort: o.effort ?? 'high',
      env,
      ...claudeExecutable()
    }
  })

  if (allowed.length) {
    try {
      await waitForConnectors(q, allowed)
    } finally {
      start()
    }
  } else start()

  return {
    q,
    account: accountOf(env),
    send(text, images) {
      inbox.push({ type: 'user', message: { role: 'user', content: messageContent(text, images) }, parent_tool_use_id: null })
      poke()
    },
    close() {
      closed = true
      poke()
      q.close()
    }
  }
}

/**
 * Espera a que las conexiones permitidas estén listas. (No usar toggleMcpServer para apagar
 * las demás: Claude Code guarda ese cambio en ~/.claude.json y afectaría al usuario fuera de la app.)
 */
async function waitForConnectors(q: Query, allowed: string[]): Promise<void> {
  for (let i = 0; i < 30; i++) {
    const status = await q.mcpServerStatus()
    const mine = status.filter((st) => allowed.includes(st.name))
    if (mine.length === allowed.length && mine.every((st) => st.status !== 'pending')) return
    await new Promise((r) => setTimeout(r, 500))
  }
}

async function consume(q: Query, o: RunAgentOptions): Promise<RunAgentResult> {
  let lastText = ''
  let limit: { resetsAt?: number } | null = null
  const fail = (m: string) => (limit || isLimitError(m) ? new LimitError(m, limit?.resetsAt) : new Error(m))
  for await (const msg of q as AsyncIterable<SDKMessage>) {
    if (msg.type === 'rate_limit_event') {
      if (msg.rate_limit_info.status === 'rejected') limit = { resetsAt: msg.rate_limit_info.resetsAt }
    } else if (msg.type === 'assistant') {
      if (msg.error === 'rate_limit') limit ??= {}
      for (const block of msg.message.content) {
        if (block.type === 'text' && block.text.trim() && !/not logged in|please run \/login/i.test(block.text)) {
          lastText = block.text
          o.onEvent?.({ type: 'text', text: block.text })
        } else if (block.type === 'tool_use') {
          o.onEvent?.({ type: 'tool', text: block.name, toolName: block.name, input: block.input })
        }
      }
    } else if (msg.type === 'result') {
      recordUsage(o.task ?? 'Otros', msg)
      if (msg.subtype === 'success') {
        // Sin sesión o con error de API, el SDK devuelve "success" con is_error y el aviso como texto.
        if (msg.is_error || /not logged in|please run \/login/i.test(msg.result ?? '')) {
          if (msg.api_error_status === 429) limit ??= {}
          throw fail(msg.result || `Error de la API (${msg.api_error_status ?? 'desconocido'})`)
        }
        return { text: msg.result || lastText, structured: msg.structured_output ?? null }
      }
      const errors = 'errors' in msg && Array.isArray(msg.errors) ? msg.errors.join('; ') : ''
      throw fail(explain(msg.subtype, errors))
    }
  }
  throw new Error('El agente terminó sin dar resultado.')
}

/** Apunta lo que ha gastado esta vez (si falla al apuntar, no pasa nada). */
export function recordUsage(task: string, msg: Parameters<typeof amountsFromResult>[0], amounts?: UsageAmounts): void {
  try {
    const all = amountsFromResult(msg)
    const u = amounts ?? all
    if (!totalTokens(u) && !u.cost) return
    addUsage({ at: new Date().toISOString(), task, model: all.model, input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, cost: u.cost })
  } catch {
    // El registro es solo informativo.
  }
}

function explain(subtype: string, detail: string): string {
  if (subtype === 'error_max_turns') return 'Claude necesitó más pasos de los permitidos. Prueba con una petición más concreta.'
  if (subtype === 'error_max_structured_output_retries') return 'Claude no devolvió el formato esperado. Vuelve a intentarlo.'
  return `Error del agente (${subtype})${detail ? ': ' + detail : ''}`
}

/** Traduce errores habituales (sin sesión, sin red…) a algo comprensible. */
export function friendlyError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (e instanceof LimitError || isLimitError(m)) return 'Has llegado al límite de uso de Claude en todas tus cuentas. Inténtalo más tarde o añade otra en Ajustes.'
  if (/not logged in|login|authenticat|401|invalid api key|oauth/i.test(m)) {
    return getSettings().aiMode === 'api-key'
      ? 'La API key no es válida. Revísala en Ajustes.'
      : 'No hay sesión de Claude Code. Abre una terminal, ejecuta «claude» e inicia sesión, o usa una API key en Ajustes.'
  }
  if (/ENOTFOUND|ECONNREFUSED|network|fetch failed/i.test(m)) return 'No hay conexión con Claude. Revisa tu conexión a internet.'
  return m
}

let lastStatus: AiStatus | null = null

export function cachedAiStatus(): AiStatus | null {
  return lastStatus
}

/** Comprueba que Claude responde con una petición mínima (y Antigravity, si está elegido). */
export async function testAi(): Promise<AiStatus> {
  try {
    const r = await runClaude({
      task: 'Probar conexión',
      prompt: 'Responde solo con la palabra: listo',
      system: 'Eres una comprobación de conexión. Responde con una sola palabra.',
      tier: 'quick',
      effort: 'low',
      maxTurns: 1
    })
    const mode = getSettings().aiMode === 'api-key' ? 'API key' : 'tu cuenta de Claude (Claude Code)'
    lastStatus = { ok: true, detail: `Conectado con ${mode}. Respuesta: «${r.text.trim().slice(0, 40)}»` }
  } catch (e) {
    lastStatus = { ok: false, detail: friendlyError(e) }
  }
  const model = antigravityModel(getSettings().quickModel)
  if (!model) return lastStatus
  // El resultado de Antigravity solo se cuenta aquí: si falla, Claude sigue funcionando y la app no se da por caída.
  try {
    await askAntigravity({ model, system: 'Eres una comprobación de conexión.', prompt: 'Responde solo con la palabra: listo' })
    return { ok: lastStatus.ok, detail: `${lastStatus.detail} Antigravity también responde.` }
  } catch (e) {
    return { ok: false, detail: `${lastStatus.detail} Antigravity no responde: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** Un error que no es de Claude (falta una conexión, una nota vacía…): no marca a Claude como caído. */
export function setupError(message: string): Error {
  return Object.assign(new Error(message), { notAi: true })
}

export function markAiFailure(e: unknown): void {
  if (e && typeof e === 'object' && (e as { notAi?: boolean }).notAi) return
  lastStatus = { ok: false, detail: friendlyError(e) }
}
export function markAiOk(): void {
  if (!lastStatus?.ok) lastStatus = { ok: true, detail: 'Conectado' }
}
