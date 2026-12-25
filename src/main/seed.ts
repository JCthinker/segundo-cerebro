import { textToDoc } from '@shared/plain-doc'
import { voiceNoteTitle } from '@shared/voice-notes'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addDays, toDay } from '@shared/dates'
import * as db from './db'
import type { RunLogEntry } from '@shared/types'

/** Plantilla de Mi flujo para quien empieza de cero. */
export const WORKFLOW_TEMPLATE = `# Cómo trabajo

Esta página la escribes tú. Claude la lee antes de cada brief y cada vez que resuelve algo por ti, como si fuera un skill. Escribe en lenguaje normal; no hace falta ningún formato especial salvo en «Permisos».

## Quién soy
- Mi rol y a qué me dedico.
- Mi horario habitual.

## Prioridades
1. Lo más importante este trimestre.
2. Lo que no se mueve (salud, familia…).

## Reglas
- Si no llego a una promesa, aviso con 2 días de antelación.
- Si un día tiene más de 3 reuniones, no planifiques trabajo profundo.
- Los viernes por la tarde, cierre semanal.

## Personas clave
- Nombre: qué suele pedir y con qué plazo.

## Permisos
Qué puede hacer Claude con tus herramientas. Una línea por herramienta o servidor: automático, requiere OK, solo borrador o prohibido. Sin regla, leer es automático y escribir o enviar algo requiere tu OK.
- cerebro: automático
- *delete*: prohibido
`

const DEMO_WORKFLOW = `# Cómo trabajo

## Quién soy
- Lucía, product manager de un equipo de 5 desarrolladores (Pablo, Sara, Iker, Nora y Dani).
- El backlog de producto está en Jira ROAD; las tareas técnicas, en FP.

## Reglas
- Antes de cada grooming, revisa que las iniciativas que se van a tratar tengan lo que necesitan.
- Antes de la sprint planning, las FP que entran tienen que estar descritas y estimadas.
- Lo que me pida otra persona va a mi lista, no a Jira.

## Permisos
- cerebro: automático
- jira: requiere OK
- slack: requiere OK
- *delete*: prohibido
`

export function seedTemplateOnly(): void {
  db.saveWorkflow(WORKFLOW_TEMPLATE)
}

/**
 * Datos de ejemplo de una product manager: iniciativas en Jira, reuniones (una ya pasada con
 * una tarea sin hacer), tareas de producto y suyas, y cosas en el buzón esperando aprobación.
 */
export function seedDemo(): void {
  const today = toDay(new Date())
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  const at = (dayOffset: number, h: number, m = 0) => {
    const d = new Date()
    d.setDate(d.getDate() + dayOffset)
    d.setHours(h, m, 0, 0)
    return d.toISOString()
  }
  db.saveWorkflow(DEMO_WORKFLOW)

  const n1 = db.createNote('Grooming · notas')
  const n1Text = `Grooming del equipo.
ROAD-12 (alta de comercios): falta la propuesta visual; la llevamos al siguiente grooming.
Pablo duda de la estimación de FP-210, hay que revisarla con él.`
  db.saveNote(n1.id, n1.title, toDoc(n1Text), n1Text)
  db.markNoteExtracted(n1.id)

  // Notas de voz de ejemplo, de hoy y de días anteriores.
  const voice = (text: string, dayOffset: number, h: number, m: number, privada = false) => {
    const at = new Date(at_(dayOffset, h, m))
    const v = db.createVoiceNote(text, voiceNoteTitle(at), !privada, 'escritorio', at.toISOString())
    db.markNoteExtracted(v.id)
  }
  const at_ = (dayOffset: number, h: number, m: number) => {
    const d = new Date()
    d.setDate(d.getDate() + dayOffset)
    d.setHours(h, m, 0, 0)
    return d.toISOString()
  }
  voice('Idea para la reunión con Marta: proponer que el alta de comercios se haga en dos pasos.', 0, 9, 12)
  voice('Recordar pedirle a Pablo los números del piloto antes del viernes.', 0, 11, 40)
  voice('Para la retro: el despliegue del martes salió bien pero tardamos mucho en avisar a soporte.\n\nProbar a mandar el aviso automático desde Jira la próxima vez. Y preguntar a Lucía si soporte prefiere un canal propio o seguir con el general, porque ahora se pierden los mensajes entre tanto ruido.', -1, 17, 5)
  voice('Regalo para mamá: mirar la librería de la plaza.', -3, 20, 30, true)

  const task = (p: Parameters<typeof db.createItem>[0], createdDaysAgo = 1) => {
    const i = db.createItem(p)
    db.setItemCreatedAt(i.id, ago(createdDaysAgo))
    return i
  }

  // Producto (Jira)
  task({ kind: 'task', title: 'Escribir el KPI de ROAD-15 antes de contarlo en el grooming', dueDate: today, context: 'Es un problema nuevo: sin KPI no se puede presentar.', sourceType: 'manual' })
  task({ kind: 'task', title: 'Dejar en ROAD-12 las conclusiones de la reunión de contexto', dueDate: addDays(today, -1), sourceType: 'manual' })
  task({ kind: 'task', title: 'Llevar la propuesta visual de ROAD-12 al grooming', context: 'Se quedó pendiente en el último grooming.', sourceType: 'note', sourceRef: n1.id, sourceSnippet: 'falta la propuesta visual' }, 6)
  task({ kind: 'task', title: 'Proponer en la sprint planning el objetivo del sprint (ROAD-20)', sourceType: 'manual' })
  task({ kind: 'task', title: 'Revisar con datos de PostHog el embudo de ROAD-16', dueDate: addDays(today, 3), sourceType: 'manual' })
  // JC (tuyas)
  task({ kind: 'promise', title: 'Mandar a Luis el presupuesto de formación', dueDate: addDays(today, 2), sourceType: 'capture', sourceSnippet: 'te lo paso esta semana' })
  task({ kind: 'task', title: 'Comentar con Ana el cambio de precios', sourceType: 'manual' })
  task({ kind: 'task', title: 'Preparar la evaluación de Marta', dueDate: addDays(today, 10), prepDays: 3, sourceType: 'manual' })
  task({ kind: 'task', title: 'Renovar el portátil con IT', sourceType: 'manual' })

  // Detectado por Claude: entra directo en la lista (con la marca «Nueva»)
  db.createItem({ kind: 'task', title: 'Revisar con Pablo la estimación de FP-210', status: 'active', context: 'En el grooming Pablo dudó de la estimación.', sourceType: 'note', sourceRef: n1.id, sourceSnippet: 'Pablo duda de la estimación de FP-210' })
  db.createItem({ kind: 'promise', title: 'Pasar a Sara el acceso a Metabase', dueDate: addDays(today, 1), status: 'active', sourceType: 'mcp', sourceTool: 'Slack', sourceSnippet: '¿me das acceso a Metabase?' })
  db.setSetting('news.pending', JSON.stringify([
    { id: 'demo-n1', at: ago(0), ref: 'demo:slack:1', tool: 'Slack', from: 'Pablo', summary: 'Pablo dice que FP-204 está bloqueada esperando a la API de pagos.', action: 'add', target: { kind: 'road', id: 'ROAD-20', title: 'Pagos recurrentes' }, title: null, why: 'Es un bloqueo de una tarea del sprint de ROAD-20.', context: 'Lo comentó en #equipo-pagos. Sin la API no pueden seguir.', quote: 'FP-204 parada hasta que pagos nos dé la API' },
    { id: 'demo-n2', at: ago(0), ref: 'demo:gmail:1', tool: 'Gmail', from: 'Luis', summary: 'Luis te pide el informe de horas del mes.', action: 'encargo', target: null, title: 'Mandar a Luis el informe de horas', why: 'Te lo pide a ti directamente.', context: null, quote: '¿Me pasas el informe de horas antes del viernes?' }
  ]))
  db.setSetting('news.lastAt', new Date().toISOString())

  // Jira, para que el flujo de producto tenga algo que decir
  db.setSetting('jira.snapshot', JSON.stringify({
    at: new Date().toISOString(),
    initiatives: [
      { key: 'ROAD-8', title: 'Facturas en PDF', status: 'Ready to dev', quarter: null, url: null, developers: ['Iker'], taskKeys: [], epicKey: null, updated: null },
      { key: 'ROAD-12', title: 'Alta de comercios', status: 'Discovery', quarter: null, url: null, developers: [], taskKeys: [], epicKey: null, updated: null },
      { key: 'ROAD-15', title: 'Checkout en un paso', status: 'Backlog', quarter: null, url: null, developers: [], taskKeys: [], epicKey: null, updated: null },
      { key: 'ROAD-16', title: 'Abandono en el registro', status: 'Backlog', quarter: null, url: null, developers: [], taskKeys: [], epicKey: null, updated: null },
      { key: 'ROAD-20', title: 'Pagos recurrentes', status: 'WIP', quarter: null, url: null, developers: ['Pablo', 'Sara'], taskKeys: ['FP-201', 'FP-204'], epicKey: 'FP-200', updated: null }
    ],
    tasks: [
      { key: 'FP-201', title: 'Guardar tarjeta', status: 'In progress', url: null, hasDescription: true, estimated: true, epicKey: 'FP-200', sprint: 'Sprint 42' },
      { key: 'FP-204', title: 'Cobro mensual', status: 'To do', url: null, hasDescription: true, estimated: true, epicKey: 'FP-200', sprint: 'Sprint 42' }
    ],
    epics: [{ key: 'FP-200', title: 'Pagos recurrentes', url: null, roadKey: 'ROAD-20', taskKeys: ['FP-201', 'FP-204'] }]
  }))

  const src = db.upsertSource({ kind: 'ics', name: 'Calendario de ejemplo', config: { url: '', demo: true }, enabled: true })
  const ev = (id: string, title: string, start: string, end: string, attendees: string[] = []) => ({ id, sourceId: src.id, title, start, end, allDay: false, location: null, attendees, description: null })
  db.replaceEvents(src.id, [
    ev('demo-g0', 'Grooming', at(-3, 10), at(-3, 11), ['Pablo', 'Sara', 'Iker', 'Nora', 'Dani']),
    ev('demo-d0', 'Daily', at(0, 9, 30), at(0, 9, 45)),
    ev('demo-a', '1:1 Ana', at(0, 17), at(0, 17, 30), ['ana.garcia@empresa.com', 'lucia@empresa.com']),
    ev('demo-p', 'Sprint planning', at(1, 10), at(1, 11, 30), ['Pablo', 'Sara', 'Iker', 'Nora', 'Dani']),
    ev('demo-c', 'Discovery + alta de comercios con ventas', at(1, 12), at(1, 13), ['Marta', 'Pablo']),
    ev('demo-g1', 'Grooming', at(3, 10), at(3, 11), ['Pablo', 'Sara', 'Iker', 'Nora', 'Dani'])
  ])
  db.markSourceSynced(src.id, null)

  // Un par de conversaciones con Claude, para ver «Conversaciones anteriores».
  const chat = (goal: string, when: string, lines: [RunLogEntry['type'], string][]) => {
    const r = db.createRun(null, goal, 'normal', 'done')
    for (const [type, text] of lines) db.appendRunLog(r.id, { at: when, type, text })
  }
  chat('¿Qué tengo que preparar para mañana?', at(-1, 18), [
    ['user', '¿Qué tengo que preparar para mañana?'],
    ['result', 'Mañana tienes el **Sprint planning** a las 10:00. Te conviene llevar escrito el KPI de ROAD-15, que sigue pendiente.']
  ])
  chat('Le dije a Ana que el jueves le mando el informe', at(-2, 11), [
    ['user', 'Le dije a Ana que el jueves le mando el informe'],
    ['result', 'Apuntado: «Mandar el informe a Ana», para el jueves.'],
    ['user', 'Gracias'],
    ['result', '¡De nada!']
  ])

  // Una con tabla, código y un archivo creado, para ver cómo se pinta todo como en la app de Claude.
  const csv = join(process.env.CEREBRO_DATA_DIR ?? tmpdir(), 'sprint-42.csv')
  writeFileSync(csv, 'Tarea,Estado,Responsable\nFP-201 Guardar tarjeta,En curso,Pablo\nFP-204 Cobro mensual,Por hacer,Sara\n')
  const r = db.createRun(null, 'Resúmeme el sprint en una tabla', 'normal', 'done')
  const when = at(0, 9)
  db.appendRunLog(r.id, { at: when, type: 'user', text: 'Resúmeme el sprint en una tabla y guárdamelo en un archivo' })
  db.appendRunLog(r.id, { at: when, type: 'tool', text: 'Write', toolName: 'Write', input: { file_path: csv, content: '' } })
  db.appendRunLog(r.id, {
    at: when,
    type: 'result',
    text: `Así va el **Sprint 42**:

| Tarea | Estado | Responsable |
|---|---|---|
| FP-201 Guardar tarjeta | En curso | Pablo |
| FP-204 Cobro mensual | Por hacer | Sara |

> Ojo: *Cobro mensual* aún no ha empezado y el sprint acaba el viernes.

Pendiente:
- [x] Revisar estimaciones
- [ ] Hablar con Sara sobre ~~el viernes~~ el jueves

Te lo he guardado en [sprint-42.csv](${csv}). Para filtrarlo en Jira:

\`\`\`sql
project = FP AND sprint = "Sprint 42" AND status != Done
\`\`\`

Más información en [la guía de Jira](https://support.atlassian.com/jira-software-cloud/).`
  })
}

export const toDoc = textToDoc
