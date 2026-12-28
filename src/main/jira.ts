import { applyAliases, linkEpicTasks, DEFAULT_PREFS, GROUP_OPTIONS, withPositions, type JiraPrefs, type JiraSnapshot } from '@shared/jira'
import { isReadOnlyTool } from '@shared/permissions'
import * as db from './db'
import { dataChanged } from './events'
import { getSettings } from './settings'
import { baseSystem } from './agent/context'
import { agentEnv, friendlyError, markAiFailure, markAiOk, runAgent, setupError } from './agent/client'
import { connectorLabel, enabledConnectorNames } from './agent/connectors'

/**
 * Copia de Jira (ROAD y FP) leída a través de la conexión de Jira/Atlassian de claude.ai.
 * La lee el modelo barato, solo con herramientas de lectura, y se guarda en la app
 * para que las pantallas carguen al momento y los avisos se calculen sin IA.
 */

const SNAPSHOT_KEY = 'jira.snapshot'
const ERROR_KEY = 'jira.error'
/** Cada cuánto se vuelve a leer sola mientras la app está abierta. */
export const JIRA_EVERY = 3 * 60 * 60_000

export function jiraPrefs(): JiraPrefs {
  let saved: Partial<JiraPrefs> = {}
  try {
    saved = JSON.parse(db.getSetting('jira.prefs') ?? '{}') as Partial<JiraPrefs>
  } catch {
    saved = {}
  }
  return {
    ...DEFAULT_PREFS,
    road: db.getSetting('jira.road') || DEFAULT_PREFS.road,
    fp: db.getSetting('jira.fp') || DEFAULT_PREFS.fp,
    ...saved
  }
}

/**
 * Guarda cómo quieres ver Jira. Solo cambia lo que llega: el resto se queda como estaba guardado,
 * así un cambio hecho con la pantalla aún sin refrescar no deshace otro (p. ej. volver a «Status»).
 * Devuelve true si hay que volver a leerlo (cambian proyectos o filtro).
 */
export function saveJiraPrefs(patch: Partial<JiraPrefs>): boolean {
  const before = jiraPrefs()
  const p: JiraPrefs = { ...before, ...patch }
  const clean: JiraPrefs = {
    road: p.road.trim().toUpperCase() || 'ROAD',
    fp: p.fp.trim().toUpperCase() || 'FP',
    filter: p.filter.trim(),
    hidden: p.hidden,
    aliases: p.aliases,
    groupBy: GROUP_OPTIONS.some((g) => g.id === p.groupBy) ? p.groupBy : 'status',
    groupField: (p.groupField ?? '').trim(),
    hiddenCols: { ...before.hiddenCols, ...patch.hiddenCols },
    sortField: (p.sortField ?? '').trim(),
    sortDesc: !!p.sortDesc,
    view: p.view === 'list' ? 'list' : 'board'
  }
  db.setSetting('jira.prefs', JSON.stringify(clean))
  dataChanged('jira')
  return (
    before.road !== clean.road ||
    before.fp !== clean.fp ||
    before.filter !== clean.filter ||
    (clean.groupBy === 'field' && !!clean.groupField && before.groupField !== clean.groupField) ||
    (clean.groupBy === 'field' && before.groupBy !== 'field') ||
    before.sortField !== clean.sortField ||
    (!!clean.sortField && before.sortDesc !== clean.sortDesc)
  )
}

/** El campo que hay que leer para las columnas (solo con «Otro campo de Jira»). */
export function groupFieldOf(p: JiraPrefs): string {
  return p.groupBy === 'field' ? p.groupField : ''
}

export function jiraProjects(): { road: string; fp: string } {
  const p = jiraPrefs()
  return { road: p.road, fp: p.fp }
}

export function isJiraConnector(name: string): boolean {
  return /atlassian|jira/i.test(connectorLabel(name))
}

export async function jiraConnector(): Promise<string | null> {
  if (getSettings().aiMode === 'api-key') return null
  const names = await enabledConnectorNames(agentEnv()).catch(() => [] as string[])
  return names.find(isJiraConnector) ?? null
}

/** La copia de Jira, con tus estados renombrados ya traducidos a los pasos de ROAD. */
export function getSnapshot(): JiraSnapshot | null {
  const raw = db.getSetting(SNAPSHOT_KEY)
  if (!raw) return null
  try {
    return applyAliases(linkEpicTasks(JSON.parse(raw) as JiraSnapshot), jiraPrefs().aliases)
  } catch {
    return null
  }
}

export function lastJiraError(): string | null {
  return db.getSetting(ERROR_KEY)
}

let running: Promise<JiraSnapshot> | null = null
export const jiraSyncing = () => !!running

const str = { type: 'string' } as const
const strOrNull = { type: ['string', 'null'] } as const

const INITIATIVES_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['initiatives'],
  properties: {
    initiatives: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'title', 'status', 'quarter', 'url', 'developers', 'taskKeys', 'epicKey', 'updated', 'kpi', 'sortValue', 'groupValue'],
        properties: {
          key: str,
          title: str,
          status: { type: 'string', description: 'Valor del campo personalizado «Status» de la iniciativa (Backlog 3, Backlog 2, Backlog, Discovery, Ready to refine, Ready to dev, WIP, Done)' },
          quarter: { ...strOrNull, description: 'Valor del campo Quarter, p. ej. «Q1 - 2027»' },
          url: strOrNull,
          developers: { type: 'array', items: str, description: 'Desarrolladores que participan (responsable u otros asignados)' },
          taskKeys: { type: 'array', items: str, description: 'Claves de las tareas FP enlazadas (no la épica)' },
          epicKey: { ...strOrNull, description: 'Épica de FP enlazada que replica esta iniciativa' },
          updated: { ...strOrNull, description: 'Última actualización, ISO 8601' },
          kpi: { ...strOrNull, description: 'El KPI o métrica que se quiere mover, tal como aparece en la descripción o en un campo; null si no lo hay' },
          sortValue: { ...strOrNull, description: 'Valor del campo por el que se ordena, tal como lo muestra Jira; null si no se pidió orden o está vacío' },
          groupValue: { ...strOrNull, description: 'Valor del campo pedido para las columnas, tal como lo muestra Jira; null si no se pidió o está vacío' }
        }
      }
    }
  }
} as const

const FP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['tasks', 'epics'],
  properties: {
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'title', 'status', 'url', 'hasDescription', 'estimated', 'epicKey', 'sprint', 'roadKeys'],
        properties: {
          key: str,
          title: str,
          status: str,
          url: strOrNull,
          hasDescription: { type: 'boolean', description: 'Tiene una descripción con contenido real' },
          estimated: { type: 'boolean', description: 'Tiene puntos de historia o estimación' },
          epicKey: { ...strOrNull, description: 'Épica padre (campo parent)' },
          sprint: { ...strOrNull, description: 'Nombre del sprint activo o futuro en el que está' },
          roadKeys: { type: 'array', items: str, description: 'Iniciativas de ROAD enlazadas a esta tarea (enlaces de cualquier tipo)' }
        }
      }
    },
    epics: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'title', 'url', 'roadKey', 'taskKeys'],
        properties: {
          key: str,
          title: str,
          url: strOrNull,
          roadKey: { ...strOrNull, description: 'Iniciativa de ROAD que replica (por enlace o, si no lo hay, por el mismo título)' },
          taskKeys: { type: 'array', items: str, description: 'Tareas hijas de la épica (parent = esta épica)' }
        }
      }
    }
  }
} as const

/** Instrucciones para leer las iniciativas de ROAD. */
export function role(road: string, fp: string, filter = '', sortField = '', sortDesc = false, groupField = ''): string {
  const group = groupField
    ? `COLUMNAS: en "groupValue" pon el valor del campo «${groupField}» de cada iniciativa, tal como lo muestra Jira (si tiene varios valores, sepáralos con comas; si el nombre no coincide exacto, usa el campo que más se le parezca).\n\n`
    : 'En "groupValue" pon siempre null.\n\n'
  const dir = sortDesc ? 'DESC' : 'ASC'
  const order = sortField
    ? `ORDEN: devuelve las iniciativas de ${road} EXACTAMENTE en el orden que da Jira con «ORDER BY "${sortField}" ${dir}» (si ese campo no existe con ese nombre, busca el campo que más se le parezca, como Prioridad/Priority o Rank/Clasificación, y úsalo). Respeta ese orden en la lista "initiatives", también al paginar. En "sortValue" pon el valor de ese campo tal como lo muestra Jira.\n\n`
    : 'En "sortValue" pon siempre null.\n\n'
  return `Eres el lector de Jira del «segundo cerebro». Usa SOLO herramientas de lectura de Jira. No crees, cambies ni borres nada.

Devuelve una copia resumida de las iniciativas del proyecto ${road}: todas las que no están en Done y las que pasaron a Done en los últimos 120 días.
Por ejemplo, con JQL: project = ${road} AND (statusCategory != Done OR updated >= -120d)
- "status": el valor del campo personalizado llamado «Status» (no el estado de flujo de Jira, que suele ser «Parking lot»): Backlog 3, Backlog 2, Backlog, Discovery, Ready to refine, Ready to dev, WIP o Done.
- "quarter": el valor del campo personalizado llamado Quarter (formato «Q1 - 2027»), o null.
- "developers": el responsable y cualquier desarrollador asignado o mencionado como participante en los campos del ticket.
- "kpi": el KPI o métrica que la iniciativa quiere mover, si está en un campo o en la descripción (resúmelo en pocas palabras).
- "taskKeys" y "epicKey": pide el campo «issuelinks» de cada iniciativa (incluido en la búsqueda, sin abrirlas una a una). Cada enlace a un ticket de ${fp} (sobre todo «Polaris work item link» / «is implemented by», pero también cualquier otro tipo) cuenta: si el ticket enlazado es de tipo Epic va en "epicKey"; si no, en "taskKeys". Incluye TODOS los enlaces a ${fp}, sin dejarte ninguno.

${filter ? `Aplica además este filtro a la consulta: AND (${filter})\n\n` : ''}${order}${group}Pide a Jira solo los campos que necesitas y pagina hasta tenerlo todo. No inventes datos: si no sabes algo, pon null o una lista vacía.`
}

/** Instrucciones para leer las tareas y épicas de FP. */
export function fpRole(road: string, fp: string, filter = ''): string {
  return `Eres el lector de Jira del «segundo cerebro». Usa SOLO herramientas de lectura de Jira. No crees, cambies ni borres nada.

Devuelve una copia resumida del proyecto ${fp} (tareas técnicas y épicas): las que no están terminadas y las terminadas en los últimos 30 días, y además todas las épicas que no estén terminadas aunque sean antiguas.
Por ejemplo: project = ${fp} AND (statusCategory != Done OR updated >= -30d OR (issuetype = Epic AND statusCategory != Done))
Pide en la búsqueda los campos summary, status, issuetype, parent, issuelinks, description, sprint y la estimación (story points), y pagina hasta tenerlo todo.
- Las de tipo Epic van en "epics": "taskKeys" son sus hijas (las tareas cuyo parent es esa épica); "roadKey" es la iniciativa de ${road} enlazada a la épica (si no tiene enlace, la iniciativa de ${road} con el mismo título, si la conoces; si no, null).
- El resto va en "tasks": "epicKey" es su parent si es una épica; "roadKeys" son las iniciativas de ${road} que aparecen en sus enlaces (issuelinks); "hasDescription" es true si la descripción tiene contenido real; "estimated" si tiene puntos o estimación.

${filter ? `Aplica además este filtro a la consulta: AND (${filter})\n\n` : ''}No inventes datos: si no sabes algo, pon null o una lista vacía. Es muy importante no dejarse ninguna tarea ni épica: si la lista sale vacía, algo ha ido mal.`
}

/** Lee Jira y guarda la copia. Si ya se está leyendo, espera a esa lectura. */
export function syncJira(): Promise<JiraSnapshot> {
  if (!running) {
    running = doSync().finally(() => {
      running = null
      dataChanged('jira')
    })
    dataChanged('jira')
  }
  return running
}

function readOnly(task: string, connector: string, system: string, prompt: string, schema: unknown) {
  return runAgent({
    task,
    system: baseSystem(system),
    prompt,
    connectors: [connector],
    canUseTool: async (toolName, input) =>
      isReadOnlyTool(toolName)
        ? { behavior: 'allow', updatedInput: input }
        : { behavior: 'deny', message: 'Esta lectura de Jira es de solo lectura.' },
    outputSchema: schema as Record<string, unknown>,
    tier: 'quick',
    effort: 'low',
    maxTurns: 40
  })
}

async function doSync(): Promise<JiraSnapshot> {
  const connector = await jiraConnector()
  if (!connector) throw setupError('Tu cuenta de Claude no tiene Jira conectado. Conéctalo en claude.ai → Ajustes → Conectores → Atlassian (Jira) y vuelve a intentarlo.')
  const { road, fp } = jiraProjects()
  const prefs = jiraPrefs()
  try {
    // ROAD y FP se leen por separado (y a la vez): leídos juntos, la lectura de FP se quedaba a medias o vacía.
    const [roadRes, fpRes] = await Promise.allSettled([
      readOnly('Jira (ROAD)', connector, role(road, fp, prefs.filter, prefs.sortField, prefs.sortDesc, groupFieldOf(prefs)), `Lee ${road} y devuelve la copia.`, INITIATIVES_SCHEMA),
      readOnly('Jira (FP)', connector, fpRole(road, fp, prefs.filter), `Lee ${fp} y devuelve la copia.`, FP_SCHEMA)
    ])
    if (roadRes.status === 'rejected') throw roadRes.reason
    const ini = roadRes.value.structured as Pick<JiraSnapshot, 'initiatives'> | null
    if (!ini?.initiatives) throw new Error('Claude no devolvió los datos de Jira.')
    const fpData = fpRes.status === 'fulfilled' ? (fpRes.value.structured as Pick<JiraSnapshot, 'tasks' | 'epics'> | null) : null
    const fpOk = !!fpData && (fpData.tasks.length > 0 || fpData.epics.length > 0)
    // Si FP falló o vino vacío, se conserva lo último bueno y no se avisa de tareas ni épicas.
    const prev = getSnapshot()
    const tasks = fpOk ? fpData!.tasks : (prev?.tasks ?? [])
    const epics = fpOk ? fpData!.epics : (prev?.epics ?? [])
    const snap: JiraSnapshot = withPositions({
      at: new Date().toISOString(),
      initiatives: ini.initiatives,
      tasks,
      epics,
      fpOk,
      sortField: prefs.sortField,
      sortDesc: prefs.sortDesc,
      groupField: groupFieldOf(prefs)
    })
    db.setSetting(SNAPSHOT_KEY, JSON.stringify(snap))
    db.setSetting(ERROR_KEY, fpOk ? null : `No se pudieron leer las tareas de ${fp}; mientras tanto no se avisa de tareas ni épicas.`)
    markAiOk()
    return snap
  } catch (e) {
    markAiFailure(e)
    db.setSetting(ERROR_KEY, friendlyError(e))
    throw new Error(friendlyError(e))
  }
}

/** Para el programador: vuelve a leer si la copia tiene más de 3 horas o se leyó con otra configuración. */
export async function maybeSyncJira(): Promise<void> {
  const snap = getSnapshot()
  const p = jiraPrefs()
  const sameSetup = !!snap && (snap.groupField ?? '') === groupFieldOf(p) && (snap.sortField ?? '') === p.sortField
  if (snap && sameSetup && Date.now() - new Date(snap.at).getTime() < JIRA_EVERY) return
  if (!(await jiraConnector())) return
  await syncJira().catch(() => undefined)
}

export interface JiraGuess {
  road: string | null
  fp: string | null
  /** Estados de las iniciativas y el paso de ROAD al que corresponden. */
  statuses: { status: string; stage: string }[]
  note: string
}

const GUESS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['road', 'fp', 'statuses', 'note'],
  properties: {
    road: { ...strOrNull, description: 'Clave del proyecto de iniciativas de producto (roadmap)' },
    fp: { ...strOrNull, description: 'Clave del proyecto de tareas técnicas y épicas del equipo' },
    statuses: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['status', 'stage'],
        properties: {
          status: str,
          stage: { type: 'string', enum: ['backlog3', 'backlog2', 'backlog', 'discovery', 'refine', 'dev', 'wip', 'done', 'other'] }
        }
      }
    },
    note: { type: 'string', description: 'Una o dos frases: qué has visto y qué conviene revisar' }
  }
} as const

/** Claude mira tu Jira (solo lectura) y propone proyectos y a qué paso corresponde cada estado. */
export async function guessJira(): Promise<JiraGuess> {
  const connector = await jiraConnector()
  if (!connector) throw setupError('Tu cuenta de Claude no tiene Jira conectado. Conéctalo en claude.ai → Ajustes → Conectores → Atlassian (Jira) y vuelve a intentarlo.')
  const p = jiraPrefs()
  const r = await runAgent({
    task: 'Jira (configurar)',
    system: baseSystem(`Miras el Jira del usuario, un product manager, usando SOLO herramientas de lectura. Sus pasos de producto son: Backlog 3, Backlog 2, Backlog, Discovery, Ready to refine, Ready to dev, WIP, Done. Encuentra su proyecto de iniciativas (ahora cree que es ${p.road}) y el de tareas técnicas y épicas (ahora ${p.fp}), y lista los estados (Status) que usan las iniciativas con el paso al que corresponde cada uno.`),
    prompt: 'Deduce la configuración.',
    connectors: [connector],
    canUseTool: async (toolName, input) =>
      isReadOnlyTool(toolName) ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Solo lectura.' },
    outputSchema: GUESS_SCHEMA as unknown as Record<string, unknown>,
    tier: 'quick',
    effort: 'low',
    maxTurns: 15
  })
  const out = r.structured as JiraGuess | null
  if (!out) throw new Error('Claude no pudo deducir la configuración.')
  return out
}
