import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ActionRun, RunLogEntry } from '@shared/types'
import { KIND_LABEL } from '@shared/types'
import { requestTitle } from '@shared/history'
import { notesForPrompt } from '@shared/item-notes'
import { cleanImages } from '@shared/paste'
import { attachmentsLabel, attachmentsNote, cleanFiles } from '@shared/attachments'
import { chatNotesNote, cleanChatNotes } from '@shared/chat-notes'
import { app } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as db from '../db'
import { dataChanged, emit } from '../events'
import { cerebroServer, connectedToolsSummary, userMcpServers } from './app-mcp'
import { baseSystem } from './context'
import { friendlyError, markAiFailure, markAiOk, openSession, recordUsage, type AgentSession } from './client'
import { amountsFromResult, usageSince, type UsageAmounts } from '@shared/usage-log'
import { markExhausted } from '../accounts'
import { isLimitError } from '@shared/accounts'
import { makeGate } from './permissions-gate'
import { chatModel } from '@shared/models'
import { getSettings } from '../settings'
import { designPathFor } from '../designs'
import { DESIGN_TOOL } from '@shared/files'

/**
 * Conversaciones con Claude desde «Pedir algo» o «Resolver»: como en la app de Claude.
 * Le escribes, se pone a trabajar directamente y le puedes seguir hablando; al cerrar el panel,
 * la conversación termina. Lo que pasó queda en el Historial.
 */

const ROLE = `Eres el asistente personal del usuario dentro de su app «Segundo Cerebro». Trabajas como en la app de Claude: conversación natural y haces el trabajo directamente.
- Sus mensajes llevan al final «[Pantalla que tiene abierta…]»: úsalo para entender a qué se refiere con «esto», «esta iniciativa» o «esta nota». No lo menciones si no hace falta.
- No presentes planes para que los apruebe ni pidas permiso antes de empezar: ponte a ello. Si de verdad falta un dato imprescindible, pregúntalo una sola vez y en una frase.
- Tienes acceso a su ordenador (archivos y órdenes de terminal), a internet, a sus skills y a sus herramientas conectadas. Leer y buscar es libre.
- La app le pide OK automáticamente para lo que escribe, envía o cambia algo, según sus permisos de Mi flujo. Tú no le preguntes además en el chat: usa la herramienta y la app se encarga.
- Si una acción se rechaza o queda en borrador, no insistas ni la intentes de otra forma: sigue con lo demás y deja el contenido redactado en tu respuesta.
- Si te cuenta algo que tiene que hacer o un compromiso («le dije a Ana que el jueves le mando el informe»), apúntalo en su lista con cerebro add_item y dile qué has apuntado y para cuándo. No hagas nada más con ello hasta que te lo pida.
- Si te pregunta algo, búscalo (sus notas, tareas, agenda y herramientas) y contesta citando de dónde sale.
- Si no entiendes a qué se refiere o te falta contexto, pregúntale en una frase en vez de adivinar.
- Contesta SIEMPRE con un mensaje final: qué has hecho, qué has apuntado, qué no has podido hacer y por qué, o qué necesitas que te diga. Nunca termines en silencio.
- Si resuelves de verdad una tarea de su lista, márcala como hecha con cerebro update_item (status "done"). Si solo quedaron borradores, no la marques.
- Si te pide quitar, descartar o aplazar tareas, mira primero si son avisos del flujo de producto (cerebro list_flow → hide_flow) o elementos de su lista (cerebro list_items → update_item con status "dismissed"). Apunta siempre el motivo que te dé. Hazlo directamente, sin pedir confirmación, y dile cuáles has quitado.
- Responde breve, en español llano y sin jerga técnica: qué has hecho, qué quedó en borrador (con el texto completo) y qué le toca hacer a él.
- No inventes datos: si te falta algo, dilo.
- El chat muestra Markdown completo, como la app de Claude: tablas, listas, citas, bloques de código, enlaces e imágenes. Usa tablas cuando ayuden a comparar o resumir datos.
- Si te pide un boceto, una maqueta, un prototipo, una propuesta visual o cualquier cosa que se entienda mejor viéndola, dibújala como una página web y enséñasela con cerebro show_design: se abre en una ventana de la app. Que se vea cuidada y realista (textos en español, datos de ejemplo creíbles). Si te pide cambios, retócala y vuelve a enseñarla con el mismo título.
- Si menciona notas suyas con @, al final de su mensaje tienes cuáles son: léelas con cerebro get_note antes de contestar.
- Si te adjunta archivos, al final de su mensaje tienes dónde están en su Mac. Léelos si hace falta y, si te pide subirlos o mandarlos (a Jira, Slack, correo…), usa el archivo tal cual con la herramienta que toque. Si la herramienta no permite adjuntar archivos, díselo en una frase y propón la alternativa (p. ej. que lo arrastre él).
- Cuando crees, guardes o menciones un archivo de su ordenador, enlázalo con su ruta completa, p. ej. [informe.xlsx](/Users/…/informe.xlsx): en el chat se convierte en un botón que lo abre. Para enseñarle una imagen de su ordenador, usa ![descripción](/ruta/completa.png).`

interface Session {
  agent: AgentSession | null
  /** Mensajes escritos antes de que la conversación esté lista. */
  waiting: { text: string; images: string[] }[]
  drafts: boolean
  /** Mensajes que Claude todavía no ha terminado de contestar. */
  outstanding: number
  /** Lo gastado hasta ahora en esta conversación (Claude da el total acumulado). */
  spent?: UsageAmounts
  stopping: boolean
  /** Modelo con el que habla ahora (se puede cambiar a mitad de conversación). */
  model: string
}

const sessions = new Map<string, Session>()

function describeItem(itemId: string | null): string {
  const item = itemId ? db.getItem(itemId) : null
  return item
    ? `Tarea de su lista (id ${item.id}):
- Tipo: ${KIND_LABEL[item.kind]}
- Título: ${item.title}${item.context ? `\n- Contexto: ${item.context}` : ''}
- Vence: ${item.dueDate ?? 'sin fecha'}
- Origen: ${item.sourceTool ?? item.sourceType}${item.sourceRef ? ` (${item.sourceRef})` : ''}${item.sourceSnippet ? `\n- Frase de origen: «${item.sourceSnippet}»` : ''}${notesForPrompt(db.listItemNotes(item.id))}`
    : ''
}

const DRAFTS_NOTE = '\n\n(Modo solo borradores: no envíes ni cambies nada; prepáralo todo para que lo revise.)'

function log(runId: string, e: RunLogEntry): void {
  db.appendRunLog(runId, e)
  emit('run-updated', db.getRun(runId))
}

function setStatus(runId: string, status: ActionRun['status']): void {
  db.setRunStatus(runId, status)
  emit('run-updated', db.getRun(runId))
  dataChanged('runs')
}

/** Empieza una conversación nueva. Devuelve enseguida; Claude contesta por «run-updated». */
/** Lo que tiene en pantalla, para que «esto» o «esta iniciativa» se entiendan. No se guarda en el historial. */
const screenNote = (where?: string) => (where?.trim() ? `\n\n[Pantalla que tiene abierta en la app: ${where.trim()}]` : '')

export function chatStart(itemId: string | null, text: string, drafts: boolean, where?: string, rawImages?: unknown, pickedModel?: unknown, rawFiles?: unknown, rawNotes?: unknown): ActionRun {
  const item = itemId ? db.getItem(itemId) : null
  const images = cleanImages(rawImages)
  const files = cleanFiles(rawFiles)
  const notes = cleanChatNotes(rawNotes, db.getNote)
  const said = text.trim()
  const run = db.createRun(itemId, item ? item.title : said ? requestTitle(said) : files.length ? 'Archivos para Claude' : images.length ? 'Imagen para Claude' : requestTitle(said), drafts ? 'drafts' : 'normal')
  if (said || images.length || files.length) log(run.id, { at: new Date().toISOString(), type: 'user', text: said, ...(images.length ? { images } : {}), ...(files.length ? { files } : {}), ...(notes.length ? { notes } : {}) })
  const ask = said || emptyAsk(images, files)
  const first = [describeItem(itemId), ask ? `Lo que te pide: ${ask}` : 'Resuélvelo.'].filter(Boolean).join('\n\n')
  open(run.id, itemId, first + chatNotesNote(notes) + attachmentsNote([...files, ...savePasted(images)]) + screenNote(where) + (drafts ? DRAFTS_NOTE : ''), drafts, chatModel(pickedModel, getSettings()), images)
  dataChanged('runs')
  return db.getRun(run.id)!
}

/** Le escribe algo más. Si la conversación ya no estaba abierta (p. ej. tras reiniciar), la retoma con lo anterior. */
export function chatSend(runId: string, text: string, drafts: boolean, where?: string, rawImages?: unknown, pickedModel?: unknown, rawFiles?: unknown, rawNotes?: unknown): void {
  const images = cleanImages(rawImages)
  const files = cleanFiles(rawFiles)
  const notes = cleanChatNotes(rawNotes, db.getNote)
  const said = text.trim()
  const run = db.getRun(runId)
  if ((!said && !images.length && !files.length) || !run) return
  log(runId, { at: new Date().toISOString(), type: 'user', text: said, ...(images.length ? { images } : {}), ...(files.length ? { files } : {}), ...(notes.length ? { notes } : {}) })
  const msg = (said || emptyAsk(images, files)) + chatNotesNote(notes) + attachmentsNote([...files, ...savePasted(images)]) + screenNote(where) + (drafts ? DRAFTS_NOTE : '')
  const model = chatModel(pickedModel, getSettings())
  const s = sessions.get(runId)
  if (!s) {
    const before = run.log
      .filter((e) => e.type === 'user' || e.type === 'result')
      .slice(0, -1)
      .map((e) => `${e.type === 'user' ? 'Usuario' : 'Tú'}: ${e.text}${e.images?.length ? ' [con imagen]' : ''}${attachmentsLabel(e.files ?? [])}${chatNotesNote(e.notes ?? [])}`)
      .join('\n\n')
    open(runId, run.itemId, `${describeItem(run.itemId)}\n\nConversación hasta ahora:\n${before}\n\nAhora te dice: ${msg}`, drafts, model, images)
    return
  }
  s.drafts = drafts
  if (model !== s.model) {
    // Si cambió de modelo en el chat, sigue la misma conversación con el nuevo.
    s.model = model
    void s.agent?.q.setModel(model).catch(() => undefined)
  }
  s.outstanding++
  setStatus(runId, 'running')
  if (s.agent) s.agent.send(msg, images)
  else s.waiting.push({ text: msg, images })
}

/** Si solo manda archivos o imágenes, sin escribir nada. */
const emptyAsk = (images: string[], files: string[]) => (files.length ? 'Mira los archivos que te he adjuntado.' : images.length ? 'Mira la imagen que te he pegado.' : '')

/**
 * Las imágenes pegadas también se guardan como archivo, para que Claude pueda subirlas a Jira,
 * mandarlas por Slack… (una captura pegada no está en ningún sitio de tu Mac). Devuelve dónde quedan.
 */
function savePasted(images: string[]): string[] {
  if (!images.length) return []
  try {
    const dir = join(app.getPath('userData'), 'adjuntos')
    mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    return images.flatMap((url, i) => {
      const m = /^data:image\/([a-z+]+);base64,(.+)$/.exec(url)
      if (!m) return []
      const path = join(dir, `imagen-${stamp}-${i + 1}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`)
      writeFileSync(path, Buffer.from(m[2], 'base64'))
      return [path]
    })
  } catch {
    return []
  }
}

/** «Detener»: para lo que está haciendo, pero la conversación sigue abierta. */
export async function chatStop(runId: string): Promise<void> {
  const s = sessions.get(runId)
  if (!s?.agent || !s.outstanding) return
  s.stopping = true
  await s.agent.q.interrupt().catch(() => undefined)
}

/** Al cerrar el panel: la conversación termina. */
export function chatClose(runId: string): void {
  const s = sessions.get(runId)
  if (!s) return
  sessions.delete(runId)
  s.agent?.close()
  if (s.outstanding) setStatus(runId, 'cancelled')
}

function open(runId: string, itemId: string | null, firstMessage: string, drafts: boolean, model: string, images: string[] = []): void {
  const s: Session = { agent: null, waiting: [{ text: firstMessage, images }], drafts, outstanding: 1, stopping: false, model }
  sessions.set(runId, s)
  setStatus(runId, 'running')
  const logger = (e: RunLogEntry) => log(runId, e)

  void (async () => {
    try {
      const agent = await openSession({
        system: baseSystem(ROLE) + `\n\n${await connectedToolsSummary()}${itemId ? '\n\nLa conversación es sobre una tarea de su lista (te la describe en su primer mensaje).' : ''}`,
        mcpServers: { cerebro: cerebroServer({ allowWrites: true, onChange: () => dataChanged('items') }), ...userMcpServers() },
        canUseTool: makeGate(runId, { draftsOnly: () => s.drafts, log: logger }),
        connectors: 'enabled',
        model: s.model
      })
      if (sessions.get(runId) !== s) return agent.close()
      // Si cambió de modelo mientras se abría la conversación.
      if (s.model !== model) await agent.q.setModel(s.model).catch(() => undefined)
      s.agent = agent
      for (const m of s.waiting.splice(0)) agent.send(m.text, m.images)
      for await (const msg of agent.q as AsyncIterable<SDKMessage>) handle(runId, s, msg)
    } catch (e) {
      if (sessions.get(runId) !== s) return
      markAiFailure(e)
      logger({ at: new Date().toISOString(), type: 'error', text: friendlyError(e) })
      s.outstanding = 0
      setStatus(runId, 'error')
      sessions.delete(runId)
    }
  })()
}

/** Lo que se guarda de un paso: de un diseño, su título y dónde queda (no la página entera). */
function loggedInput(name: string, input: unknown): unknown {
  if (name !== DESIGN_TOOL) return input
  const a = (input ?? {}) as { title?: unknown; html?: unknown; file?: unknown }
  const title = typeof a.title === 'string' ? a.title : 'Diseño'
  const html = typeof a.html === 'string' ? a.html : undefined
  const file = typeof a.file === 'string' ? a.file : undefined
  return { title, file: designPathFor({ title, html, file }) }
}

function handle(runId: string, s: Session, msg: SDKMessage): void {
  const at = new Date().toISOString()
  if (msg.type === 'assistant') {
    // Lo que hacen los ayudantes de Claude por dentro no se enseña: solo lo suyo.
    if (msg.parent_tool_use_id) return
    for (const block of msg.message.content) {
      if (block.type === 'text' && block.text.trim()) log(runId, { at, type: 'text', text: block.text })
      else if (block.type === 'tool_use') log(runId, { at, type: 'tool', text: block.name, toolName: block.name, input: loggedInput(block.name, block.input) })
    }
    return
  }
  if (msg.type !== 'result') return
  const spent = amountsFromResult(msg)
  recordUsage('Chat', msg, usageSince(s.spent ?? null, spent))
  s.spent = spent
  s.outstanding = Math.max(0, s.outstanding - 1)
  if (s.stopping) {
    s.stopping = false
    s.outstanding = 0
    setStatus(runId, 'cancelled')
    return
  }
  if (msg.subtype === 'success' && !msg.is_error) {
    markAiOk()
    log(runId, { at, type: 'result', text: msg.result })
  } else {
    const detail = msg.subtype === 'success' ? msg.result : 'errors' in msg && Array.isArray(msg.errors) ? msg.errors.join('; ') : msg.subtype
    // Si esta cuenta se ha quedado sin uso y hay otra, la conversación siguiente ya va con esa.
    const switched = isLimitError(detail ?? '') && s.agent?.account && markExhausted(s.agent.account)
    log(runId, {
      at,
      type: 'error',
      text: switched ? 'Esta cuenta de Claude se ha quedado sin uso. Abre una conversación nueva y seguirá con tu otra cuenta.' : friendlyError(new Error(detail || 'Algo ha fallado.'))
    })
  }
  if (!s.outstanding) setStatus(runId, msg.subtype === 'success' && !msg.is_error ? 'done' : 'error')
  dataChanged('items')
}
