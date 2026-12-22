import { connectorLabel, enabledConnectorNames } from './connectors'
import { agentEnv } from './client'
import { createSdkMcpServer, tool, type McpServerConfig, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { textForAi } from '@shared/mentions'
import * as db from '../db'
import { dataChanged } from '../events'
import { getSettings } from '../settings'
import { itemPatchFromClaude } from '../../shared/item-status'
import { currentFlow, hideCurrentFlow } from '../flow-now'
import { showDesign } from '../designs'

const json = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, null, 2) }] })

/**
 * Herramientas internas: Claude trata tu segundo cerebro igual que Jira o Slack.
 * Nombres finales: mcp__cerebro__<herramienta>.
 */
export function cerebroServer(opts: { allowWrites: boolean; onChange?: () => void }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tools: SdkMcpToolDefinition<any>[] = [
    tool('search_notes', 'Busca en las notas del usuario por palabras. Devuelve id, título y un fragmento.', { query: z.string() }, async ({ query }) =>
      json(db.searchNotes(query, 8, true))
    ),
    tool('get_note', 'Lee una nota completa por id.', { id: z.string() }, async ({ id }) => {
      const n = db.getNote(id)
      if (n && !n.aiReadable) return json({ error: 'Nota privada: el usuario no deja que la IA la lea. No la busques por otro camino.' })
      return json(n ? { id: n.id, title: n.title, text: textForAi(n, db.getNote), updatedAt: n.updatedAt } : { error: 'No existe' })
    }),
    tool(
      'list_items',
      'Lista promesas, entregas, tareas y decisiones. Por defecto, las propuestas (sugeridas por la app, sin aceptar aún) y las activas.',
      {
        status: z.array(z.enum(['proposed', 'active', 'done', 'dismissed', 'renegotiated'])).optional(),
        kind: z.array(z.enum(['promise', 'deadline', 'task', 'decision'])).optional()
      },
      async ({ status, kind }) => {
        return json(
          db.listItems({ status: status ?? ['proposed', 'active'], kind }).map((i) => ({
            id: i.id, kind: i.kind, title: i.title, dueDate: i.dueDate, prepDays: i.prepDays,
            status: i.status, source: i.sourceSnippet
          }))
        )
      }
    ),
    tool(
      'list_flow',
      'Lista los avisos del flujo de producto que se ven ahora en la sección «Tareas» del dashboard (calculados desde Jira o propuestos por Claude en el brief). Devuelve key, título, porqué y clave de Jira.',
      {},
      async () => json(currentFlow().map((f) => ({ key: f.key, title: f.title, why: f.why, jira: f.ref, proposedByClaude: f.key.startsWith('ai:') })))
    ),
    tool('get_workflow', 'Lee la página «Mi flujo» del usuario: sus prioridades, reglas, personas clave y permisos.', {}, async () =>
      json({ markdown: db.getWorkflow().markdown })
    ),
    tool(
      'get_events',
      'Eventos del calendario entre dos fechas (ISO 8601).',
      { from: z.string(), to: z.string() },
      async ({ from, to }) => json(db.listEvents(from, to))
    )
  ]

  if (opts.allowWrites) {
    tools.push(
      tool(
        'show_design',
        'Le enseña un diseño (boceto, maqueta, prototipo, propuesta visual, gráfico…) en una ventana de la app. Manda html: una página completa y autónoma (CSS y JS dentro; puedes cargar librerías de un CDN). Para retocarlo, vuelve a llamar con el mismo title y el html nuevo, o edita el archivo que devuelve (la ventana se actualiza sola). file sirve para abrir una página .html que ya exista en su ordenador.',
        {
          title: z.string().describe('Nombre corto del diseño, p. ej. «Pantalla de pagos»'),
          html: z.string().optional(),
          file: z.string().optional().describe('Ruta completa de un .html ya guardado')
        },
        async (a) => {
          try {
            const path = await showDesign(a)
            return json({ ok: true, file: path, note: 'Abierto en una ventana de la app. Enlaza este archivo en tu respuesta para que pueda volver a abrirlo.' })
          } catch (e) {
            return json({ error: e instanceof Error ? e.message : String(e) })
          }
        }
      ),
      tool(
        'add_item',
        'Apunta un elemento nuevo (promesa, entrega, tarea o decisión) en la lista del usuario. Queda activo directamente, sin pedirle confirmación. Apuntarlo no es hacerlo: no actúes sobre él hasta que te lo pida.',
        {
          kind: z.enum(['promise', 'deadline', 'task', 'decision']),
          title: z.string(),
          context: z.string().optional().describe('Una o dos frases: qué ha pasado y qué hay que hacer'),
          dueDate: z.string().nullable().optional().describe('YYYY-MM-DD'),
          prepDays: z.number().int().min(0).optional(),
          snippet: z.string().optional()
        },
        async (a) => {
          const item = db.createItem({
            kind: a.kind, title: a.title, dueDate: a.dueDate ?? null, prepDays: a.prepDays ?? 0,
            status: 'active', sourceType: 'manual', sourceSnippet: a.snippet ?? null, context: a.context ?? null
          })
          opts.onChange?.()
          return json({ ok: true, id: item.id })
        }
      ),
      tool(
        'hide_flow',
        'Quita del dashboard avisos del flujo de producto (los de list_flow). how: "notNeeded" si no tiene sentido (no vuelve a salir salvo que la iniciativa cambie de fase en Jira; la app aprende el motivo), "later" para aplazar a mañana, "done" si ya está hecho.',
        {
          keys: z.array(z.string()).min(1).describe('Las key de list_flow'),
          how: z.enum(['notNeeded', 'later', 'done']),
          reason: z.string().optional().describe('Por qué, en palabras del usuario')
        },
        async ({ keys, how, reason }) => {
          const hidden: string[] = []
          const missing: string[] = []
          for (const k of keys) {
            const t = hideCurrentFlow(k, how, reason)
            if (t) hidden.push(t)
            else missing.push(k)
          }
          if (hidden.length) dataChanged('brief')
          return json({ hidden, ...(missing.length ? { notFound: missing } : {}) })
        }
      ),
      tool(
        'update_item',
        'Actualiza un elemento existente, también las propuestas. status "done": hecho. status "active": aceptar una propuesta. status "dismissed": descartarlo (si el usuario dice que no tiene sentido o que lo quites); pon en reason por qué, en sus palabras, para no volver a proponer algo parecido.',
        {
          id: z.string(),
          status: z.enum(['active', 'done', 'dismissed', 'renegotiated']).optional(),
          reason: z.string().optional().describe('Motivo al descartar'),
          dueDate: z.string().nullable().optional(),
          title: z.string().optional()
        },
        async ({ id, ...a }) => {
          const r = db.updateItem(id, itemPatchFromClaude(a))
          opts.onChange?.()
          return json(r ? { ok: true } : { error: 'No existe' })
        }
      )
    )
  }

  return createSdkMcpServer({ name: 'cerebro', version: '0.1.0', tools })
}

/** Servidores MCP del usuario activos, en el formato que espera el SDK. */
export function userMcpServers(only?: string[]): Record<string, McpServerConfig> {
  const out: Record<string, McpServerConfig> = {}
  for (const s of db.listMcpServers()) {
    if (!s.enabled) continue
    if (only && !only.includes(s.name)) continue
    out[s.name] = s.config as McpServerConfig
  }
  return out
}

export async function connectedToolsSummary(): Promise<string> {
  const connectors = await enabledConnectorNames(agentEnv()).catch(() => [] as string[])
  const names = [...Object.keys(userMcpServers()), ...connectors.map(connectorLabel)]
  const extra = getSettings().useClaudeCodeConnections ? ' y las conexiones que tengas en Claude Code' : ''
  return names.length ? `Herramientas conectadas: ${names.join(', ')}${extra}.` : `No hay herramientas externas conectadas${extra}.`
}
