import { useEffect, useState } from 'react'
import { byPhase, stageLine, type Backlog as BacklogData, type BacklogInitiative, type BacklogTask } from '@shared/backlog'
import { readAgo, type JiraPrefs, type JiraSnapshot } from '@shared/jira'
import { call, useAction, useData } from '../api'
import { setScreenDetail } from '../screen'
import { useNav } from '../nav'
import { JiraCustomize } from '../components/JiraCustomize'
import { CheckButton, DuePill, ItemRow } from '../components/ItemRow'
import { Button, Card, ErrorNote, Icon, PageHeader } from '../components/ui'
import { FlowRow } from './Dashboard'

interface JiraView {
  snapshot: JiraSnapshot | null
  connector: string | null
  syncing: boolean
  error: string | null
  projects: { road: string; fp: string }
  prefs: JiraPrefs
}

type View = 'fase' | 'iniciativa' | 'tablero'

const VIEWS: { id: View; label: string; detail: string }[] = [
  { id: 'fase', label: 'Por fase', detail: 'lista por fase' },
  { id: 'iniciativa', label: 'Por iniciativa', detail: 'por iniciativa, con su recorrido' },
  { id: 'tablero', label: 'Tablero', detail: 'tablero por fases' }
]

const VIEW_KEY = 'backlog.view'

/** Tu backlog: tus tareas y los avisos del flujo colocados en el flujo de producto, con su referencia de Jira. */
export function Backlog() {
  const { data: jira } = useData<JiraView>('jira.get', [], ['jira'])
  const { data, error } = useData<BacklogData>('backlog.get', [], ['items', 'jira', 'brief', 'workflow'])
  const sync = useAction(() => call('jira.sync'))
  const [customizing, setCustomizing] = useState(false)
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) as View) || 'iniciativa')
  const choose = (v: View) => {
    setView(v)
    localStorage.setItem(VIEW_KEY, v)
  }
  useEffect(() => {
    setScreenDetail(`vista ${VIEWS.find((v) => v.id === view)?.detail}`)
  }, [view])

  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!data || !jira) return null
  const snap = jira.snapshot
  const busy = jira.syncing || sync.busy

  return (
    <div>
      <PageHeader
        title="Backlog"
        subtitle={`Tus tareas colocadas en el flujo de producto, con su referencia de Jira.${snap ? ` Jira leído ${readAgo(snap.at, new Date())}.` : ''}`}
        right={
          <div className="flex gap-1.5">
            <div className="flex overflow-hidden rounded-lg border border-line-strong text-[13px]" role="group" aria-label="Cómo ver el backlog">
              {VIEWS.map((v) => (
                <button key={v.id} onClick={() => choose(v.id)} className={`h-8 px-3 ${view === v.id ? 'bg-ink text-page' : 'text-muted hover:text-ink'}`}>
                  {v.label}
                </button>
              ))}
            </div>
            <Button variant="ghost" onClick={() => setCustomizing(true)} title="Qué proyectos de Jira se leen y cómo se llaman sus pasos">
              <Icon name="settings" />
            </Button>
            {jira.connector ? (
              <Button onClick={() => void sync.run()} busy={busy} title="Volver a leer Jira">
                {!busy ? <Icon name="refresh" /> : null}
                {busy ? 'Leyendo Jira…' : 'Actualizar'}
              </Button>
            ) : null}
          </div>
        }
      />
      {customizing ? <JiraCustomize prefs={jira.prefs} snap={snap} onClose={() => setCustomizing(false)} /> : null}
      <ErrorNote>{sync.error ?? jira.error}</ErrorNote>
      {!snap ? (
        <p className="mb-4 text-[13px] text-muted">
          {jira.connector
            ? 'Aún no se ha leído Jira: pulsa Actualizar para colocar tus tareas en sus iniciativas.'
            : 'Jira no está conectado en tu cuenta de Claude, así que de momento todas tus tareas salen como sueltas.'}
        </p>
      ) : null}

      {view === 'fase' ? <PhaseList data={data} /> : view === 'tablero' ? <Board data={data} /> : <ByInitiative data={data} />}
    </div>
  )
}

function TaskRow({ task }: { task: BacklogTask }) {
  return task.type === 'item' ? <ItemRow item={task.item} compact /> : <FlowRow f={task.flow} />
}

function KeyButton({ k }: { k: string }) {
  const { openInitiative } = useNav()
  return (
    <button className="font-mono text-[11.5px] text-faint hover:text-ink hover:underline" onClick={() => openInitiative(k)} title="Abrir la ficha de la iniciativa">
      {k}
    </button>
  )
}

/** Los pasos de ROAD en una barrita: hechos, el actual (más oscuro) y los que faltan. */
function Path({ i }: { i: BacklogInitiative }) {
  return (
    <div className="flex gap-[3px]" title={i.path.map((p) => p.label).join(' → ')}>
      {i.path.map((p) => (
        <span key={p.id} className={`h-1.5 w-5 rounded-full ${p.state === 'current' ? 'bg-clay' : p.state === 'done' ? 'bg-clay/40' : 'bg-line-strong'}`} />
      ))}
    </div>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-2.5 text-[13px] text-faint">{children}</p>
}

/** B · Cada iniciativa con su recorrido, lo que le falta y tus tareas para que avance. */
function ByInitiative({ data }: { data: BacklogData }) {
  return (
    <div className="space-y-3">
      {data.initiatives.map((i) => (
        <Card key={i.key} className="px-5 py-4">
          <div className="flex items-center gap-2">
            <h2 className="min-w-0 truncate text-[15px] font-semibold">{i.title}</h2>
            <KeyButton k={i.key} />
            {i.quarter ? <span className="ml-auto text-[12px] text-faint">{i.quarter}</span> : null}
          </div>
          <div className="mt-1.5 mb-1 flex items-center gap-3">
            <Path i={i} />
            <span className={`text-[12.5px] ${i.warnings.some((w) => w.tone === 'danger') ? 'text-danger' : i.warnings.length ? 'text-warning' : 'text-muted'}`}>{stageLine(i)}</span>
          </div>
          {i.tasks.length ? i.tasks.map((t) => <TaskRow key={t.id} task={t} />) : <Empty>No tienes nada pendiente para esta iniciativa.</Empty>}
        </Card>
      ))}
      <Card className="px-5 py-4">
        <h2 className="text-[15px] font-semibold">Encargos y sueltas</h2>
        <p className="mb-1 text-[12.5px] text-muted">Lo que no es de ninguna iniciativa de ROAD.</p>
        {data.loose.length ? data.loose.map((t) => <TaskRow key={t.id} task={t} />) : <Empty>Nada suelto.</Empty>}
      </Card>
    </div>
  )
}

/** A · Lista por fase; dentro de cada fase, tus tareas agrupadas por iniciativa. */
function PhaseList({ data }: { data: BacklogData }) {
  return (
    <div className="space-y-3">
      {byPhase(data).map((p) => {
        const groups: { initiative: BacklogInitiative | null; tasks: BacklogTask[] }[] = []
        for (const { task, initiative } of p.tasks) {
          const g = groups.find((x) => x.initiative?.key === initiative?.key)
          if (g) g.tasks.push(task)
          else groups.push({ initiative, tasks: [task] })
        }
        return (
          <Card key={p.id} className="px-5 py-4">
            <div className="flex items-baseline gap-2">
              <h2 className="text-[15px] font-semibold">{p.label}</h2>
              <span className="text-[12.5px] text-faint">{p.hint}</span>
              <span className="ml-auto text-[12.5px] text-faint">{p.tasks.length}</span>
            </div>
            {groups.length ? (
              groups.map((g) => (
                <div key={g.initiative?.key ?? 'sueltas'} className="mt-2">
                  {g.initiative ? (
                    <div className="flex items-center gap-2 text-[12.5px] text-muted">
                      <span className="font-medium text-ink">{g.initiative.title}</span>
                      <KeyButton k={g.initiative.key} />
                      <span>· {g.initiative.status}</span>
                    </div>
                  ) : null}
                  {g.tasks.map((t) => (
                    <TaskRow key={t.id} task={t} />
                  ))}
                </div>
              ))
            ) : (
              <Empty>Nada en esta fase.</Empty>
            )}
          </Card>
        )
      })}
    </div>
  )
}

/** C · Tablero: una columna por fase con tus tareas en tarjetas. */
function Board({ data }: { data: BacklogData }) {
  return (
    <div className="grid grid-cols-5 gap-3">
      {byPhase(data).map((p) => (
        <div key={p.id} className="min-w-0 rounded-xl bg-panel p-2.5">
          <div className="mb-2 px-1">
            <div className="flex items-baseline gap-1.5">
              <h2 className="text-[13.5px] font-semibold">{p.label}</h2>
              <span className="ml-auto text-[12px] text-faint">{p.tasks.length}</span>
            </div>
            <div className="text-[11.5px] text-faint">{p.hint}</div>
          </div>
          <div className="space-y-2">
            {p.tasks.map(({ task, initiative }) => (
              <BoardCard key={task.id} task={task} initiative={initiative} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function BoardCard({ task, initiative }: { task: BacklogTask; initiative: BacklogInitiative | null }) {
  const { editItem, talk } = useNav()
  const title = task.type === 'item' ? task.item.title : task.flow.title
  const done = () => (task.type === 'item' ? call('items.update', task.item.id, { status: 'done' }) : call('flow.hide', task.flow.key, 'done', task.flow.title))
  const openIt = () =>
    task.type === 'item'
      ? editItem(task.item)
      : talk(`Ayúdame con esto del flujo de producto: «${task.flow.title}»${task.flow.ref ? ` (${task.flow.ref})` : ''}. ${task.flow.why}`)
  return (
    <div className="rounded-lg border border-line bg-raised p-2.5">
      <div className="flex items-start gap-2">
        <CheckButton done={false} onClick={() => void done()} small />
        <button className="min-w-0 flex-1 text-left text-[13px] leading-snug font-medium hover:underline" onClick={openIt}>
          {title}
        </button>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-5.5">
        {initiative ? <KeyButton k={initiative.key} /> : task.ref ? <span className="font-mono text-[11.5px] text-faint">{task.ref}</span> : null}
        {initiative ? <span className="min-w-0 truncate text-[11.5px] text-muted">{initiative.title}</span> : null}
        {task.type === 'item' ? <DuePill item={task.item} /> : null}
      </div>
    </div>
  )
}
