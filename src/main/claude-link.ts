import { createServer } from 'node:http'
import * as db from './db'
import { dataChanged } from './events'
import { handleRpc, isAllowedRequest, type RpcTool } from '../shared/mcp-rpc'
import { itemPatchFromClaude } from '../shared/item-status'
import { KIND_LABEL, type Item, type ItemStatus } from '../shared/types'

/** Puerto fijo para que Claude sepa dónde encontrar la app. En pruebas se puede cambiar con CEREBRO_MCP_PORT. */
export const CLAUDE_LINK_PORT = Number(process.env.CEREBRO_MCP_PORT) || 47821

const STATUS_LABEL: Record<ItemStatus, string> = {
  proposed: 'propuesta',
  active: 'pendiente',
  done: 'hecha',
  dismissed: 'descartada',
  renegotiated: 'renegociada'
}
const STATUS_BY_LABEL = Object.fromEntries(Object.entries(STATUS_LABEL).map(([k, v]) => [v, k])) as Record<string, ItemStatus>

const summary = (i: Item) => ({
  id: i.id,
  tipo: KIND_LABEL[i.kind],
  titulo: i.title,
  fecha: i.dueDate,
  estado: STATUS_LABEL[i.status],
  contexto: i.context ?? null,
  origen: i.sourceTool ?? i.sourceRef ?? null
})

function tools(): RpcTool[] {
  return [
    {
      name: 'listar_tareas',
      description: 'Lista las tareas, encargos, entregas y decisiones de la app Segundo Cerebro. Por defecto, las propuestas (sugeridas por la app, sin aceptar aún) y las pendientes.',
      inputSchema: {
        type: 'object',
        properties: {
          estados: {
            type: 'array',
            items: { type: 'string', enum: Object.values(STATUS_LABEL) },
            description: 'Qué estados incluir. Por defecto ["propuesta", "pendiente"].'
          }
        }
      },
      run: (a) => {
        const wanted = Array.isArray(a.estados) ? (a.estados as string[]).map((s) => STATUS_BY_LABEL[s]).filter(Boolean) : []
        return db.listItems({ status: wanted.length ? wanted : ['proposed', 'active'] }).map(summary)
      }
    },
    {
      name: 'ver_tarea',
      description: 'Muestra una tarea completa, con sus notas.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      run: (a) => {
        const item = db.getItem(String(a.id))
        if (!item) throw new Error('No existe esa tarea')
        return { ...summary(item), fragmento: item.sourceSnippet, notas: db.listItemNotes(item.id).map((n) => ({ fecha: n.createdAt, texto: n.text })) }
      }
    },
    {
      name: 'descartar_tarea',
      description: 'Descarta una tarea o propuesta que no tiene sentido para el usuario. Queda en el historial y la app aprende del motivo para no volver a proponer algo parecido. Mejor que borrar.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, motivo: { type: 'string', description: 'Por qué la descarta, en sus palabras' } },
        required: ['id']
      },
      run: (a) => {
        const item = db.getItem(String(a.id))
        if (!item) throw new Error('No existe esa tarea')
        db.updateItem(item.id, itemPatchFromClaude({ status: 'dismissed', reason: typeof a.motivo === 'string' ? a.motivo : undefined }))
        dataChanged('items')
        return { descartada: item.title }
      }
    },
    {
      name: 'aceptar_tarea',
      description: 'Acepta una propuesta: pasa a pendiente en la lista del usuario.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      run: (a) => {
        const item = db.getItem(String(a.id))
        if (!item) throw new Error('No existe esa tarea')
        db.updateItem(item.id, { status: 'active' })
        dataChanged('items')
        return { aceptada: item.title }
      }
    },
    {
      name: 'borrar_tarea',
      description: 'Borra una tarea de la app para siempre (con sus notas). Confirma antes con el usuario cuál es.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      run: (a) => {
        const item = db.getItem(String(a.id))
        if (!item) throw new Error('No existe esa tarea')
        db.deleteItem(item.id)
        dataChanged('items')
        return { borrada: item.title }
      }
    }
  ]
}

/** Mientras la app está abierta, Claude puede consultar, aceptar, descartar y borrar tareas en http://127.0.0.1:47821/mcp. */
export function startClaudeLink(): void {
  const port = CLAUDE_LINK_PORT
  const server = createServer((req, res) => {
    if (req.url !== '/mcp' || !isAllowedRequest(req.headers, port)) {
      res.writeHead(403).end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end()
      return
    }
    let body = ''
    req.on('data', (c) => {
      body += c
      if (body.length > 1_000_000) req.destroy()
    })
    req.on('end', () => {
      let msg: unknown
      try {
        msg = JSON.parse(body)
      } catch {
        res.writeHead(400).end()
        return
      }
      const list = tools()
      const replies = (Array.isArray(msg) ? msg : [msg]).map((m) => handleRpc(m, list)).filter((r) => r !== null)
      if (!replies.length) {
        res.writeHead(202).end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(Array.isArray(msg) ? replies : replies[0]))
    })
  })
  // Si el puerto está ocupado (otra copia de la app abierta), sigue sin conector.
  server.on('error', (e) => console.warn('Conexión con Claude no disponible:', (e as Error).message))
  server.listen(port, '127.0.0.1')
}
