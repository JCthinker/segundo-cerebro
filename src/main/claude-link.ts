import { createServer } from 'node:http'
import * as db from './db'
import { dataChanged } from './events'
import { handleRpc, isAllowedRequest, type RpcTool } from '../shared/mcp-rpc'
import { currentFlow, hideCurrentFlow } from './flow-now'
import { itemPatchFromClaude } from '../shared/item-status'
import { KIND_LABEL, type Item, type ItemStatus } from '../shared/types'
import { findSameOpen, KIND_CHOICES, newItemFromClaude } from '../shared/claude-desktop'
import { filterVoiceNotes } from '../shared/voice-notes'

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
      name: 'listar_avisos',
      description: 'Lista los avisos del flujo de producto que se ven en la sección «Tareas» del dashboard: los calcula la app desde Jira o los propone Claude cada mañana. No están en listar_tareas.',
      inputSchema: { type: 'object', properties: {} },
      run: () => currentFlow().map((f) => ({ clave: f.key, titulo: f.title, porque: f.why, jira: f.ref, propuestoPorClaude: f.key.startsWith('ai:') }))
    },
    {
      name: 'quitar_aviso',
      description: 'Quita avisos del flujo de producto del dashboard. como: "no_hace_falta" (no vuelve salvo que la iniciativa cambie de fase en Jira; la app aprende el motivo), "ahora_no" (hasta mañana) o "hecho".',
      inputSchema: {
        type: 'object',
        properties: {
          claves: { type: 'array', items: { type: 'string' }, description: 'Las claves de listar_avisos' },
          como: { type: 'string', enum: ['no_hace_falta', 'ahora_no', 'hecho'] },
          motivo: { type: 'string' }
        },
        required: ['claves', 'como']
      },
      run: (a) => {
        const how = a.como === 'ahora_no' ? 'later' : a.como === 'hecho' ? 'done' : 'notNeeded'
        const keys = Array.isArray(a.claves) ? (a.claves as unknown[]).map(String) : []
        const quitados = keys.map((k) => hideCurrentFlow(k, how, typeof a.motivo === 'string' ? a.motivo : undefined)).filter(Boolean)
        if (!quitados.length) throw new Error('No encuentro esos avisos en el dashboard')
        dataChanged('brief')
        return { quitados }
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
      name: 'crear_tarea',
      description:
        'Apunta una tarea nueva en Segundo Cerebro, por ejemplo una conclusión de esta conversación. Entra como propuesta: el usuario la ve en su dashboard y la acepta o descarta. Si ya hay una igual abierta, no la duplica: añádele una nota con anotar_en_tarea.',
      inputSchema: {
        type: 'object',
        properties: {
          titulo: { type: 'string', description: 'Acción concreta y corta: «Enviar a Ana el informe trimestral»' },
          tipo: { type: 'string', enum: KIND_CHOICES, description: 'Por defecto «tarea». «encargo»: algo que prometió a alguien; «entrega»: con fecha límite; «decisión»: algo que hay que decidir.' },
          fecha: { type: 'string', description: 'Fecha límite, AAAA-MM-DD, si la hay' },
          contexto: { type: 'string', description: 'Una o dos frases: qué se habló y qué hay que hacer' },
          origen: { type: 'string', description: 'Frase de la conversación de la que sale, si ayuda a recordarla' }
        },
        required: ['titulo']
      },
      run: (a) => {
        const data = newItemFromClaude(a)
        const same = findSameOpen(data.title, db.listItems({ status: ['proposed', 'active'] }))
        if (same) return { yaExistia: summary(same), consejo: 'Usa anotar_en_tarea para añadirle lo nuevo' }
        const item = db.createItem(data)
        dataChanged('items')
        return { creada: summary(item) }
      }
    },
    {
      name: 'anotar_en_tarea',
      description: 'Añade una nota a una tarea que ya existe: qué se ha hablado, qué se ha decidido, qué falta.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, texto: { type: 'string' } }, required: ['id', 'texto'] },
      run: (a) => {
        const item = db.getItem(String(a.id))
        if (!item) throw new Error('No existe esa tarea')
        if (!db.addItemNote(item.id, String(a.texto ?? ''))) throw new Error('La nota está vacía')
        dataChanged('items')
        return { anotada: item.title }
      }
    },
    {
      name: 'completar_tarea',
      description: 'Marca una tarea como hecha.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      run: (a) => {
        const item = db.getItem(String(a.id))
        if (!item) throw new Error('No existe esa tarea')
        db.updateItem(item.id, { status: 'done' })
        dataChanged('items')
        return { hecha: item.title }
      }
    },
    {
      name: 'buscar_notas_voz',
      description:
        'Busca en las notas de voz (lo que el usuario dicta desde la ventanita de Segundo Cerebro). Filtra por texto (sin mirar mayúsculas ni tildes) y por días, todo opcional. Devuelve las más recientes primero. Las notas privadas no salen.',
      inputSchema: {
        type: 'object',
        properties: {
          texto: { type: 'string', description: 'Palabras que tiene que tener la nota (todas).' },
          desde: { type: 'string', description: 'Día inicial, AAAA-MM-DD (incluido).' },
          hasta: { type: 'string', description: 'Día final, AAAA-MM-DD (incluido).' },
          limite: { type: 'number', description: 'Cuántas devolver como mucho. Por defecto 20, máximo 100.' }
        }
      },
      run: (a) => {
        const day = (v: unknown, name: string) => {
          if (v === undefined || v === null || v === '') return undefined
          if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`«${name}» tiene que ser un día AAAA-MM-DD`)
          return v
        }
        const found = filterVoiceNotes(
          db.listVoiceNotes().filter((n) => n.aiReadable),
          {
            texto: typeof a.texto === 'string' ? a.texto : undefined,
            desde: day(a.desde, 'desde'),
            hasta: day(a.hasta, 'hasta'),
            limite: typeof a.limite === 'number' ? a.limite : undefined
          }
        )
        return found.map((n) => ({ id: n.id, creada_en: n.createdAt, texto: n.plain.length > 300 ? `${n.plain.slice(0, 300)}…` : n.plain }))
      }
    },
    {
      name: 'ver_nota_voz',
      description: 'Muestra una nota de voz completa por su id.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      run: (a) => {
        const n = db.getNote(String(a.id))
        if (!n || n.kind !== 'voz') throw new Error('No existe esa nota de voz')
        if (!n.aiReadable) throw new Error('Es una nota privada: el usuario no deja que Claude la lea.')
        return { id: n.id, tipo: 'voz', origen: n.origin, creada_en: n.createdAt, actualizada_en: n.updatedAt, texto: n.plain }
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

/** Mientras la app está abierta, Claude puede consultar, crear, anotar, aceptar, descartar y borrar tareas, y leer notas de voz, en http://127.0.0.1:47821/mcp. */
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
