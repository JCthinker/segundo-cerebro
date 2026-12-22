import { describe, expect, it } from 'vitest'
import { buildBacklog, byPhase, initiativeKeyFor, jiraKeysOf, phaseOf, stageLine } from '../src/shared/backlog'
import type { JiraInitiative, JiraSnapshot } from '../src/shared/jira'
import type { FlowItem, Item } from '../src/shared/types'

const ini = (p: Partial<JiraInitiative>): JiraInitiative => ({
  key: 'ROAD-1', title: 'Pagos', status: 'Backlog', quarter: null, url: null, developers: [], taskKeys: [], epicKey: null, updated: null, ...p
})
const item = (p: Partial<Item>): Item => ({
  id: p.title ?? 'x', kind: 'task', title: 'Tarea', dueDate: null, prepDays: 0, status: 'active', sourceType: 'manual',
  sourceRef: null, sourceSnippet: null, createdAt: '', updatedAt: '', doneAt: null, ...p
})
const snap: JiraSnapshot = {
  at: '',
  initiatives: [
    ini({ key: 'ROAD-1', title: 'Pagos', status: 'Discovery', developers: ['Ana'] }),
    ini({ key: 'ROAD-2', title: 'Checkout', status: 'WIP', taskKeys: ['FP-10'], epicKey: 'FP-9' }),
    ini({ key: 'ROAD-3', title: 'Idea suelta', status: 'Backlog 3' }),
    ini({ key: 'ROAD-4', title: 'Lanzado', status: 'Done' })
  ],
  tasks: [{ key: 'FP-10', title: 't', status: 'To do', url: null, hasDescription: true, estimated: true, epicKey: 'FP-9', sprint: null }],
  epics: [{ key: 'FP-9', title: 'e', url: null, roadKey: 'ROAD-2', taskKeys: ['FP-10', 'FP-11'] }]
}
const now = new Date(2026, 11, 22)

describe('jiraKeysOf', () => {
  it('saca las claves del ticket asignado, título, contexto y origen, sin repetir', () => {
    expect(jiraKeysOf({ targetKey: 'ROAD-1', title: 'Revisar road-1 y FP-10', context: null, sourceRef: 'https://x.atlassian.net/browse/FP-11' })).toEqual([
      'ROAD-1',
      'FP-10',
      'FP-11'
    ])
  })
})

describe('initiativeKeyFor', () => {
  it('une una FP a su iniciativa por sus tareas, su épica o la épica de FP', () => {
    expect(initiativeKeyFor('road-1', snap)).toBe('ROAD-1')
    expect(initiativeKeyFor('FP-10', snap)).toBe('ROAD-2')
    expect(initiativeKeyFor('FP-9', snap)).toBe('ROAD-2')
    expect(initiativeKeyFor('FP-11', snap)).toBe('ROAD-2')
    expect(initiativeKeyFor('FP-99', snap)).toBeNull()
    expect(initiativeKeyFor('ROAD-1', null)).toBeNull()
  })
})

describe('buildBacklog', () => {
  const items = [
    item({ title: 'Boceto de pagos ROAD-1', dueDate: '2026-12-30' }),
    item({ title: 'Invitar dev', targetKey: 'ROAD-1', dueDate: '2026-12-23' }),
    item({ title: 'Revisar FP-10' }),
    item({ title: 'Pasar datos a Marta' })
  ]
  const flow: FlowItem[] = [{ key: 'measure:ROAD-4', title: 'Medir', why: '', ref: 'ROAD-4', url: null }]
  const b = buildBacklog(items, flow, snap, now)

  it('pone cada tarea en su iniciativa, ordenada por fecha, y las demás como sueltas', () => {
    const pagos = b.initiatives.find((i) => i.key === 'ROAD-1')!
    expect(pagos.tasks.map((t) => t.type === 'item' && t.item.title)).toEqual(['Invitar dev', 'Boceto de pagos ROAD-1'])
    expect(b.initiatives.find((i) => i.key === 'ROAD-2')!.tasks).toHaveLength(1)
    expect(b.loose.map((t) => t.type === 'item' && t.item.title)).toEqual(['Pasar datos a Marta'])
  })
  it('enseña las que están en marcha o tienen algo tuyo, no las ideas sin tareas', () => {
    expect(b.initiatives.map((i) => i.key).sort()).toEqual(['ROAD-1', 'ROAD-2', 'ROAD-4'])
  })
  it('primero las más cerca de salir', () => {
    expect(b.initiatives.map((i) => i.key)).toEqual(['ROAD-4', 'ROAD-2', 'ROAD-1'])
  })
  it('sin copia de Jira, todo queda suelto', () => {
    expect(buildBacklog(items, [], null, now).loose).toHaveLength(4)
  })
})

describe('byPhase', () => {
  it('reparte las tareas en las cinco fases', () => {
    const g = byPhase(buildBacklog([item({ title: 'a ROAD-1' }), item({ title: 'b FP-10' }), item({ title: 'c' })], [], snap, now))
    expect(g.map((x) => x.id)).toEqual(['descubrir', 'decidir', 'construir', 'medir', 'sueltas'])
    expect(g.map((x) => x.tasks.length)).toEqual([1, 0, 1, 0, 1])
    expect(g[2].tasks[0].initiative?.key).toBe('ROAD-2')
  })
})

describe('phaseOf y stageLine', () => {
  it('agrupa los pasos de ROAD en fases', () => {
    expect(phaseOf('backlog2')).toBe('descubrir')
    expect(phaseOf('refine')).toBe('decidir')
    expect(phaseOf('wip')).toBe('construir')
    expect(phaseOf('done')).toBe('medir')
  })
  it('dice lo que le falta a la iniciativa', () => {
    expect(stageLine({ status: 'Discovery', stage: 'discovery', warnings: [{ text: 'Discovery sin desarrollador', tone: 'danger' }] })).toBe(
      'Discovery · Discovery sin desarrollador'
    )
    expect(stageLine({ status: 'Done', stage: 'done', warnings: [] })).toMatch(/medir/)
  })
})
