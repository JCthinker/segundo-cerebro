import { KIND_LABEL, type Item, type ItemKind } from './types'
import { sameTask } from './dedupe'

/**
 * Lo que necesita la app de escritorio de Claude (sus conversaciones normales) para
 * hablar con Segundo Cerebro, y cómo convertir lo que pide Claude en tareas.
 */

export const DESKTOP_SERVER_NAME = 'segundo-cerebro'

const KIND_BY_LABEL = Object.fromEntries(
  Object.entries(KIND_LABEL).map(([k, v]) => [v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), k])
) as Record<string, ItemKind>

/** Tipos que Claude puede usar al crear: «tarea», «encargo», «entrega», «decisión». */
export const KIND_CHOICES = Object.values(KIND_LABEL).map((l) => l.toLowerCase())

type NewFromClaude = Pick<Item, 'kind' | 'title' | 'dueDate' | 'status' | 'sourceType' | 'sourceTool' | 'context' | 'sourceSnippet'>

/**
 * Una tarea que Claude apunta desde una conversación. Entra como propuesta:
 * el usuario la ve en el dashboard y la acepta o descarta con un clic.
 */
export function newItemFromClaude(a: Record<string, unknown>): NewFromClaude {
  const title = typeof a.titulo === 'string' ? a.titulo.trim() : ''
  if (!title) throw new Error('Falta el título de la tarea')
  const tipo = typeof a.tipo === 'string' ? a.tipo.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim() : ''
  const kind = tipo ? KIND_BY_LABEL[tipo] : 'task'
  if (!kind) throw new Error(`Tipo no válido: usa ${KIND_CHOICES.join(', ')}`)
  let dueDate: string | null = null
  if (typeof a.fecha === 'string' && a.fecha.trim()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.fecha.trim())) throw new Error('La fecha tiene que ir como AAAA-MM-DD')
    dueDate = a.fecha.trim()
  }
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return {
    kind,
    title,
    dueDate,
    status: 'proposed',
    sourceType: 'mcp',
    sourceTool: 'Claude',
    context: text(a.contexto),
    sourceSnippet: text(a.origen)
  }
}

/** Si ya hay una tarea abierta que es la misma, la devuelve para no duplicarla. */
export function findSameOpen<T extends Pick<Item, 'title' | 'status'>>(title: string, items: T[]): T | null {
  return items.find((i) => (i.status === 'proposed' || i.status === 'active') && sameTask({ title }, i)) ?? null
}

export interface DesktopServerEntry {
  command: string
  args: string[]
  env: Record<string, string>
}

/**
 * Añade (o pone al día) Segundo Cerebro en la configuración de la app de Claude,
 * sin tocar nada más. Devuelve null si ya estaba bien.
 */
export function withCerebroServer(config: Record<string, unknown>, entry: DesktopServerEntry): Record<string, unknown> | null {
  const raw = config.mcpServers
  const servers = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  if (JSON.stringify(servers[DESKTOP_SERVER_NAME]) === JSON.stringify(entry)) return null
  return { ...config, mcpServers: { ...servers, [DESKTOP_SERVER_NAME]: entry } }
}

/**
 * Pequeño programa que la app de Claude arranca para hablar con Segundo Cerebro:
 * pasa cada mensaje a la app (que escucha en este Mac) y devuelve la respuesta.
 * Si la app está cerrada, la abre en segundo plano y espera un poco.
 */
export function bridgeScript(port: number, bundleId: string): string {
  return `// Generado por Segundo Cerebro. Conecta la app de Claude con Segundo Cerebro.
'use strict'
const http = require('node:http')
const readline = require('node:readline')
const { execFile } = require('node:child_process')
const PORT = ${JSON.stringify(port)}
const BUNDLE = ${JSON.stringify(bundleId)}
let opened = false
let pending = 0
let closing = false

function post(body) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: PORT, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (c) => (data += c))
        res.on('end', () => resolve({ status: res.statusCode, body: data }))
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

async function send(body) {
  for (let i = 0; i < 40; i++) {
    try {
      return await post(body)
    } catch (e) {
      if (!opened && BUNDLE) {
        opened = true
        execFile('open', ['-g', '-b', BUNDLE], () => {})
      }
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  throw new Error('sin respuesta')
}

function done() {
  pending--
  if (closing && pending === 0) process.exit(0)
}

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  pending++
  try {
    const r = await send(line)
    if (r.status === 200 && r.body) process.stdout.write(r.body.replace(/\\n/g, ' ') + '\\n')
  } catch {
    for (const m of Array.isArray(msg) ? msg : [msg]) {
      if (m && m.id !== undefined && m.id !== null)
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'Segundo Cerebro no está abierto en este Mac. Ábrelo y vuelve a intentarlo.' } }) + '\\n')
    }
  }
  done()
}).on('close', () => {
  closing = true
  if (pending === 0) process.exit(0)
})
`
}
