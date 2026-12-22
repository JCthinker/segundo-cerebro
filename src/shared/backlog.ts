/**
 * Backlog: tus tareas (y los avisos del flujo) colocadas en el flujo de producto.
 * Cada tarea se une a su iniciativa de ROAD por la clave de Jira que menciona (ROAD-12 o una FP
 * que cuelga de ella). Solo cálculos, sin IA.
 */
import { buildBoard, type BoardCard, type JiraSnapshot, type StageId, type Warning } from './jira'
import { stagePath, type PathStep } from './initiative'
import type { FlowItem, Item } from './types'

export type PhaseId = 'descubrir' | 'decidir' | 'construir' | 'medir' | 'sueltas'

/** Las fases del flujo, agrupando los pasos de ROAD. «Sueltas»: lo que no es de ninguna iniciativa. */
export const PHASES: { id: PhaseId; label: string; hint: string }[] = [
  { id: 'descubrir', label: 'Descubrir', hint: 'Backlog y Discovery' },
  { id: 'decidir', label: 'Decidir', hint: 'Ready to refine' },
  { id: 'construir', label: 'Construir', hint: 'Ready to dev y WIP' },
  { id: 'medir', label: 'Medir', hint: 'Done' },
  { id: 'sueltas', label: 'Encargos y sueltas', hint: 'Sin iniciativa de ROAD' }
]

export function phaseOf(stage: StageId): PhaseId {
  switch (stage) {
    case 'backlog3':
    case 'backlog2':
    case 'backlog':
    case 'discovery':
      return 'descubrir'
    case 'refine':
      return 'decidir'
    case 'dev':
    case 'wip':
      return 'construir'
    case 'done':
      return 'medir'
    default:
      return 'sueltas'
  }
}

const KEY = /\b([A-Z][A-Z0-9]+-\d+)\b/g

/** Claves de Jira que menciona una tarea: la que tiene asignada, y las del título, contexto u origen. */
export function jiraKeysOf(item: Pick<Item, 'title' | 'context' | 'sourceRef' | 'targetKey'>): string[] {
  const out: string[] = []
  for (const text of [item.targetKey, item.title, item.context, item.sourceRef]) {
    for (const m of (text ?? '').toUpperCase().matchAll(KEY)) if (!out.includes(m[1])) out.push(m[1])
  }
  return out
}

/** La iniciativa de ROAD a la que pertenece una clave: ella misma, o la que contiene esa FP o su épica. */
export function initiativeKeyFor(key: string, snap: JiraSnapshot | null): string | null {
  if (!snap) return null
  const k = key.toUpperCase()
  const eq = (x: string | null | undefined) => !!x && x.toUpperCase() === k
  const direct = snap.initiatives.find((i) => eq(i.key))
  if (direct) return direct.key
  const byTask = snap.initiatives.find((i) => i.taskKeys.some(eq) || eq(i.epicKey))
  if (byTask) return byTask.key
  const road = snap.epics.find((e) => eq(e.key) || e.taskKeys.some(eq))?.roadKey?.toUpperCase()
  return (road && snap.initiatives.find((i) => i.key.toUpperCase() === road)?.key) || null
}

/** Una línea del backlog: una tarea tuya o un aviso del flujo. */
export type BacklogTask =
  | { type: 'item'; id: string; item: Item; ref: string | null; due: string | null }
  | { type: 'flow'; id: string; flow: FlowItem; ref: string | null; due: null }

export interface BacklogInitiative {
  key: string
  title: string
  status: string
  quarter: string | null
  url: string | null
  stage: StageId
  phase: PhaseId
  path: PathStep[]
  warnings: Warning[]
  tasks: BacklogTask[]
}

export interface Backlog {
  /** Las iniciativas que tienen algo tuyo o están en marcha (de Discovery a WIP). */
  initiatives: BacklogInitiative[]
  /** Tareas que no son de ninguna iniciativa conocida. */
  loose: BacklogTask[]
}

/** Primero lo que tiene fecha (la más cercana antes); luego los avisos y lo que no tiene fecha. */
const byDue = (a: BacklogTask, b: BacklogTask) => (a.due ?? '9999').localeCompare(b.due ?? '9999')

/** Las iniciativas que siempre salen aunque no tengas nada suyo: las que están en marcha. */
const IN_FLIGHT: StageId[] = ['discovery', 'refine', 'dev', 'wip']

export function buildBacklog(items: Item[], flow: FlowItem[], snap: JiraSnapshot | null, today: Date): Backlog {
  const cards = new Map<string, BoardCard>()
  if (snap) for (const col of buildBoard(snap, today)) for (const c of col.cards) cards.set(c.key, c)
  const byInitiative = new Map<string, BacklogTask[]>()
  const loose: BacklogTask[] = []

  const place = (task: BacklogTask, keys: string[]) => {
    const ini = keys.map((k) => initiativeKeyFor(k, snap)).find((k): k is string => !!k)
    if (ini) byInitiative.set(ini, [...(byInitiative.get(ini) ?? []), task])
    else loose.push(task)
  }
  for (const item of items) {
    const keys = jiraKeysOf(item)
    place({ type: 'item', id: item.id, item, ref: keys[0] ?? null, due: item.dueDate }, keys)
  }
  for (const f of flow) {
    const keys = f.ref ? [f.ref.toUpperCase()] : []
    place({ type: 'flow', id: f.key, flow: f, ref: f.ref, due: null }, keys)
  }

  // El orden de la copia de Jira (trimestre actual primero, o el campo que elegiste), y dentro, las que están más cerca de salir.
  const order = [...cards.values()]
  const initiatives: BacklogInitiative[] = order
    .filter((c) => byInitiative.has(c.key) || IN_FLIGHT.includes(c.stage))
    .sort((a, b) => a.quarterRank - b.quarterRank || stageRank(b.stage) - stageRank(a.stage) || order.indexOf(a) - order.indexOf(b))
    .map((c) => ({
      key: c.key,
      title: c.title,
      status: c.status,
      quarter: c.quarter,
      url: c.url,
      stage: c.stage,
      phase: phaseOf(c.stage),
      path: stagePath(c.status),
      warnings: c.warnings,
      tasks: (byInitiative.get(c.key) ?? []).sort(byDue)
    }))
  return { initiatives, loose: loose.sort(byDue) }
}

const STAGE_ORDER: StageId[] = ['other', 'backlog3', 'backlog2', 'backlog', 'discovery', 'refine', 'dev', 'wip', 'done']
const stageRank = (s: StageId) => STAGE_ORDER.indexOf(s)

export interface PhaseGroup {
  id: PhaseId
  label: string
  hint: string
  tasks: { task: BacklogTask; initiative: BacklogInitiative | null }[]
}

/** Tus tareas repartidas por fase (para la lista y el tablero). Las fases vacías también salen. */
export function byPhase(b: Backlog): PhaseGroup[] {
  return PHASES.map((p) => ({
    ...p,
    tasks:
      p.id === 'sueltas'
        ? b.loose.map((task) => ({ task, initiative: null }))
        : b.initiatives
            .filter((i) => i.phase === p.id)
            .flatMap((i) => i.tasks.map((task) => ({ task, initiative: i })))
            .sort((x, y) => byDue(x.task, y.task))
  }))
}

/** Para la línea de cada iniciativa: lo que le falta o, si no le falta nada, el paso en que está. */
export function stageLine(i: Pick<BacklogInitiative, 'status' | 'stage' | 'warnings'>): string {
  if (i.warnings.length) return `${i.status} · ${i.warnings.map((w) => w.text).join(' · ')}`
  if (i.stage === 'done') return `${i.status} · toca medir si movió el KPI`
  return i.status
}
