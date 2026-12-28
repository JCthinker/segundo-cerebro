import { useEffect, useState } from 'react'
import type { AiStatus, Brief, CalendarEvent, FlowItem, Item, ItemTag, MeetingInfo, ScoredItem, TodayView } from '@shared/types'
import { addDays, formatDayLong, parseDay, toDay } from '@shared/dates'
import { isDone, planDays, todayIds, type DayPlan, type PlanEntry } from '@shared/plan'
import { placeByMeeting } from '@shared/meetings'
import { itemTag, TAG_LABEL } from '@shared/tags'
import { applyOrder, flowOrderKey, moveInOrder, moveToDay } from '@shared/manual-order'
import { call, useAction, useData } from '../api'
import { CheckButton, ItemRow, RowActions, TagLabel } from '../components/ItemRow'
import { Button, Card, ErrorNote, Icon } from '../components/ui'
import { useNav } from '../nav'

const time = (iso: string) => new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
const weekday = (day: string) => parseDay(day).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

type Filter = 'all' | ItemTag

/** Una fila de la lista de tareas: una tarea tuya o un aviso del flujo de producto. */
type Row = { key: string; e?: PlanEntry; f?: FlowItem }
type Place = 'before' | 'after'
const placeFor = (ev: React.DragEvent<HTMLElement>): Place => {
  const r = ev.currentTarget.getBoundingClientRect()
  return ev.clientY - r.top < r.height / 2 ? 'before' : 'after'
}

export function Dashboard({ ai }: { ai: AiStatus | null }) {
  const { editItem, go } = useNav()
  const { data, error } = useData<TodayView>('today.get', [], ['items', 'events', 'brief', 'workflow', 'news'])
  const gen = useAction((useAI: boolean) => call<Brief>('brief.generate', useAI))
  const [filter, setFilter] = useState<Filter>('all')
  const [view, setView] = useState<'tasks' | 'calendar'>('tasks')
  // Orden a mano: se ve al momento al soltar, mientras se guarda.
  const [localOrder, setLocalOrder] = useState<string[] | null>(null)
  useEffect(() => setLocalOrder(null), [data?.order])
  // Lo que arrastras: una tarea se puede llevar a otro día (cambia su fecha); un aviso, solo dentro de Hoy.
  const [drag, setDrag] = useState<{ key: string; group: string; item: Item | null } | null>(null)
  const [dropOn, setDropOn] = useState<{ key: string; place: Place } | null>(null)
  // Mientras arrastras una tarea salen también los días vacíos, para poder soltarla ahí.
  const [showEmpty, setShowEmpty] = useState(false)

  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!data) return null
  const { ranked, brief, date } = data
  const plan = planDays([...ranked, ...data.doneToday], data.events, date)
  const [today, ...next] = plan.days
  const byId = new Map(ranked.map((s) => [s.item.id, s]))
  const checklists: Checklists = new Map((brief?.prepare ?? []).map((p) => [p.eventId, { items: p.checklist, done: new Set(p.done ?? []) }]))

  // Las tareas que hablan de una reunión («Llevar la propuesta al grooming») solo salen debajo de ella.
  // Si la reunión pasa y no se hicieron, quedan como pendientes en el calendario.
  const entries = [...plan.overdue, ...plan.days.flatMap((d) => d.entries), ...plan.later, ...plan.undated.map((s) => ({ s, note: null }))]
  const allEvents = [...data.pastEvents.filter((p) => !data.events.some((e) => e.id === p.id)), ...data.events]
  const placed = placeByMeeting(
    entries.map((e) => e.s.item),
    allEvents,
    new Date()
  )
  const entryById = new Map(entries.map((e) => [e.s.item.id, e]))
  const eventById = new Map(allEvents.map((e) => [e.id, e]))
  const tasksFor: MeetingTasks = (eventId) => (placed.upcoming.get(eventId) ?? []).map((id) => entryById.get(id)!).filter(Boolean)
  const missed = placed.missed.map((m) => ({ e: entryById.get(m.itemId)!, event: eventById.get(m.eventId)! })).filter((m) => m.e && m.event && !isDone(m.e.s))
  const inMeeting = new Set([...[...placed.upcoming.values()].flat(), ...placed.missed.map((m) => m.itemId)])

  // Arriba de hoy, lo que eligió Claude en el brief o, sin brief, lo más urgente.
  // Si le has cambiado la fecha a algo que eligió Claude, ya no toca hoy y va a su nuevo día.
  const forToday = todayIds(plan)
  const briefTop = (brief?.top ?? []).filter((t) => byId.has(t.itemId) && forToday.has(t.itemId) && !inMeeting.has(t.itemId))
  const topIds = new Set(briefTop.slice(0, 3).map((t) => t.itemId))
  const whyTop = new Map(briefTop.map((t) => [t.itemId, t.why]))
  const outOfMeetings = (list: PlanEntry[]) => list.filter((e) => !inMeeting.has(e.s.item.id))
  const rowsOf = (list: PlanEntry[]): Row[] => outOfMeetings(list).map((e) => ({ key: e.s.item.id, e }))
  const todayEntries = outOfMeetings(today.entries).sort((a, b) => Number(topIds.has(b.s.item.id)) - Number(topIds.has(a.s.item.id)))

  // Cada bloque, en el orden en que lo has dejado arrastrando (lo nuevo entra al final del bloque).
  const order = localOrder ?? data.order
  // `due`: la fecha que toma una tarea al soltarla en ese bloque (null = sin fecha; sin `due`, ahí no se puede soltar).
  const groups: { label: string; danger?: boolean; due?: string | null; rows: Row[] }[] = [
    { label: 'Atrasado', danger: true, rows: rowsOf(plan.overdue) },
    { label: 'Hoy', due: date, rows: [...data.flow.map((f) => ({ key: flowOrderKey(f.key), f })), ...rowsOf(todayEntries)] },
    ...next.map((d, i) => ({ label: i === 0 ? 'Mañana' : weekday(d.day), due: d.day, rows: rowsOf(d.entries) })),
    { label: 'Más adelante', due: addDays(plan.days[plan.days.length - 1].day, 1), rows: rowsOf(plan.later) },
    { label: 'Sin fecha', due: null, rows: rowsOf(plan.undated.map((s) => ({ s, note: null }))) }
  ].map((g) => ({ ...g, rows: applyOrder(g.rows, (r) => r.key, order) }))
  const passes = (r: Row) => (r.f ? filter !== 'jc' : filter === 'all' || itemTag(r.e!.s.item) === filter)
  const canDrop = (g: { label: string; due?: string | null }) => !!drag && (drag.group === g.label || (!!drag.item && g.due !== undefined))
  const shownGroups = groups
    .map((g) => ({ ...g, rows: g.rows.filter(passes) }))
    .filter((g) => g.rows.length || (showEmpty && canDrop(g)))

  const endDrag = () => {
    setDrag(null)
    setDropOn(null)
    setShowEmpty(false)
  }
  // `target` null: soltada en la cabecera del bloque, va la primera (o sola, si el bloque estaba vacío).
  const dropAt = (g: (typeof groups)[number], target: string | null, place: Place) => {
    const d = drag
    endDrag()
    if (!d || !canDrop(g) || d.key === target) return
    const first = shownGroups.find((x) => x.label === g.label)?.rows.find((r) => r.key !== d.key)?.key
    const to = target ?? first
    const all = groups.flatMap((x) => x.rows.map((r) => r.key))
    const saved = to ? moveInOrder(all, d.key, to, target ? place : 'before') : [...all.filter((k) => k !== d.key), d.key]
    setLocalOrder(saved)
    void call('today.setOrder', saved)
    if (d.group !== g.label && d.item) void call('items.update', d.item.id, moveToDay(d.item, g.due ?? null))
  }
  const counts = { all: 0, producto: data.flow.length, jc: 0 }
  for (const e of entries) {
    if (inMeeting.has(e.s.item.id) || isDone(e.s)) continue
    counts.all++
    counts[itemTag(e.s.item)]++
  }
  counts.all += data.flow.length

  const meetingsToday = today.events.filter((e) => !e.allDay)
  const pendingToday = plan.overdue.length + today.entries.filter((e) => !isDone(e.s) && !inMeeting.has(e.s.item.id)).length + data.flow.length
  const subtitle = [plural(meetingsToday.length, 'reunión', 'reuniones'), plural(pendingToday, 'cosa para hoy', 'cosas para hoy')].filter(Boolean).join(' · ')

  // La próxima reunión de hoy, para verla en la pestaña aunque estés en Tareas.
  const now = Date.now()
  const nextMeeting = meetingsToday.find((e) => new Date(e.end ?? e.start).getTime() > now)
  const calendarHint = missed.length
    ? `${missed.length} pendiente${missed.length === 1 ? '' : 's'}`
    : nextMeeting
      ? new Date(nextMeeting.start).getTime() <= now
        ? 'ahora'
        : time(nextMeeting.start)
      : null

  return (
    <div>
      <div className="mb-5 flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-[26px] font-semibold tracking-tight first-letter:uppercase">{formatDayLong(date)}</h1>
          <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>
        </div>
        <Button variant="ghost" onClick={() => editItem(null)}>
          <Icon name="plus" /> Añadir
        </Button>
        <Button variant="claude" busy={gen.busy} onClick={() => gen.run(ai?.ok !== false)} title="Claude repasa tu contexto y reordena el día">
          <Icon name="refresh" /> {brief ? 'Repasar el día' : 'Preparar el día'}
        </Button>
      </div>
      <ErrorNote>{gen.error}</ErrorNote>

      {data.lessonsNew >= 5 ? (
        <button className="mt-2 flex items-center gap-1.5 text-[12.5px] text-muted hover:text-ink" onClick={() => go('notes', 'mi-flujo')}>
          <Icon name="sparkles" className="h-3.5 w-3.5 text-clay" /> Claude ha aprendido {data.lessonsNew} cosas de tus correcciones · Convertirlas en reglas de Mi flujo →
        </button>
      ) : null}

      {/* Tareas y Calendario, en pestañas: cada una con todo el ancho. */}
      <div className="mt-6 mb-3 flex items-end gap-1 border-b border-line">
        {(
          [
            ['tasks', 'Tareas', String(counts.all), false],
            ['calendar', 'Calendario', calendarHint, missed.length > 0]
          ] as const
        ).map(([id, label, hint, warn]) => (
          <button
            key={id}
            onClick={() => setView(id)}
            className={`-mb-px flex items-center gap-2 border-b-2 px-3 pb-2 text-[14px] ${view === id ? 'border-ink font-semibold text-ink' : 'border-transparent text-muted hover:text-ink'}`}
          >
            {label}
            {hint ? <span className={`rounded-full px-1.5 text-[11.5px] font-medium ${warn ? 'bg-warning-bg text-warning' : 'bg-hover text-muted'}`}>{hint}</span> : null}
          </button>
        ))}
        {view === 'tasks' ? (
          <div className="mb-1.5 ml-auto">
            <div className="flex gap-1">
              {(
                [
                  ['all', 'Todas'],
                  ['producto', TAG_LABEL.producto],
                  ['jc', TAG_LABEL.jc]
                ] as const
              ).map(([id, label]) => (
                <button key={id} onClick={() => setFilter(id)} className={`h-6 rounded-md px-2 text-[12px] ${filter === id ? 'bg-ink text-page' : 'text-muted hover:bg-hover hover:text-ink'}`}>
                  {label} <span className="opacity-60">{counts[id]}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {view === 'tasks' ? (
        <div>
          <Card className="px-4">
            {shownGroups.length ? (
              shownGroups.map((g) => (
                <div key={g.label}>
                  {/* La cabecera también recibe: soltar aquí la deja la primera del bloque. */}
                  <div
                    onDragOver={(ev) => {
                      if (!canDrop(g)) return
                      ev.preventDefault()
                      setDropOn((d) => (d?.key === `head:${g.label}` ? d : { key: `head:${g.label}`, place: 'after' }))
                    }}
                    onDragLeave={() => setDropOn((d) => (d?.key === `head:${g.label}` ? null : d))}
                    onDrop={(ev) => {
                      ev.preventDefault()
                      dropAt(g, null, 'before')
                    }}
                    className={`relative border-b border-line pt-3 pb-1 text-[11.5px] font-medium tracking-wide uppercase first-letter:uppercase ${g.danger ? 'text-danger' : 'text-faint'}`}
                  >
                    {g.label}
                    {dropOn?.key === `head:${g.label}` ? <div className="pointer-events-none absolute right-0 -bottom-px left-0 z-10 h-0.5 rounded bg-clay" /> : null}
                  </div>
                  {!g.rows.length ? (
                    <div
                      onDragOver={(ev) => {
                        if (!canDrop(g)) return
                        ev.preventDefault()
                        setDropOn((d) => (d?.key === `head:${g.label}` ? d : { key: `head:${g.label}`, place: 'after' }))
                      }}
                      onDrop={(ev) => {
                        ev.preventDefault()
                        dropAt(g, null, 'before')
                      }}
                      className="py-3 text-center text-[12.5px] text-faint"
                    >
                      {g.due === null ? 'Suelta aquí para quitarle la fecha' : 'Suelta aquí para pasarla a este día'}
                    </div>
                  ) : null}
                  {/* Se arrastran para ordenarlas a tu gusto; una tarea llevada a otro día cambia de fecha. */}
                  {g.rows.map((r) => (
                    <div
                      key={r.key}
                      draggable
                      onDragStart={(ev) => {
                        ev.dataTransfer.effectAllowed = 'move'
                        const item = r.e && !isDone(r.e.s) ? r.e.s.item : null
                        setDrag({ key: r.key, group: g.label, item })
                        // Después de empezar a arrastrar: si la página cambia justo al empezar, el arrastre se corta.
                        if (item) setTimeout(() => setShowEmpty(true), 0)
                      }}
                      onDragEnd={endDrag}
                      onDragOver={(ev) => {
                        if (!canDrop(g) || drag?.key === r.key) return
                        ev.preventDefault()
                        const place = placeFor(ev)
                        setDropOn((d) => (d?.key === r.key && d.place === place ? d : { key: r.key, place }))
                      }}
                      onDragLeave={() => setDropOn((d) => (d?.key === r.key ? null : d))}
                      onDrop={(ev) => {
                        ev.preventDefault()
                        dropAt(g, r.key, placeFor(ev))
                      }}
                      className={`relative border-b border-line last:border-0 ${drag?.key === r.key ? 'opacity-50' : ''}`}
                    >
                      {dropOn?.key === r.key ? (
                        <div className={`pointer-events-none absolute right-0 left-0 z-10 h-0.5 rounded bg-clay ${dropOn.place === 'before' ? '-top-px' : '-bottom-px'}`} />
                      ) : null}
                      {r.f ? <FlowRow f={r.f} /> : <ItemRow scored={r.e!.s} why={whyTop.get(r.e!.s.item.id) ?? r.e!.note ?? undefined} compact />}
                    </div>
                  ))}
                </div>
              ))
            ) : (
              <div className="py-6 text-center text-[13px] text-muted">Nada pendiente.</div>
            )}
          </Card>
        </div>
      ) : (
        <div>
          {missed.length ? (
            <Card className="mb-3 border-warning/40 px-4 py-2">
              <div className="pb-1 text-[11.5px] font-medium tracking-wide text-warning uppercase">Pendiente de reuniones pasadas</div>
              {missed.map(({ e, event }) => (
                <MiniRow key={e.s.item.id} s={e.s} note={`Era para «${event.title}» · ${weekday(toDay(new Date(event.start)))} ${time(event.start)}`} />
              ))}
            </Card>
          ) : null}
          <Card className="divide-y divide-line px-4">
            <div className="pt-3 text-[11.5px] font-medium tracking-wide text-faint uppercase">Hoy</div>
            {today.events.length ? (
              today.events.map((e) => <Meeting key={e.id} e={e} checklist={checklists.get(e.id)} info={data.meetings?.[e.id]} tasks={tasksFor(e.id)} />)
            ) : (
              <div className="py-4 text-center text-[13px] text-faint">Sin reuniones hoy</div>
            )}
            {next
              .filter((d) => d.events.length)
              .map((d) => (
                <DayMeetings key={d.day} d={d} label={d.day === next[0]?.day ? 'Mañana' : weekday(d.day)} checklists={checklists} meetings={data.meetings ?? {}} tasksFor={tasksFor} />
              ))}
          </Card>
        </div>
      )}
      <div className="h-10" />
    </div>
  )
}

type Checklists = Map<string, { items: string[]; done: Set<string> }>
type MeetingTasks = (eventId: string) => PlanEntry[]

/** Un punto de la checklist de una reunión: se marca y desmarca; tachado hasta que acaba el día. */
function CheckItem({ eventId, text, done }: { eventId: string; text: string; done: boolean }) {
  return (
    <li className="flex items-start gap-2">
      <CheckButton small done={done} onClick={() => call('brief.check', eventId, text, !done)} />
      <span className={done ? 'text-faint line-through' : ''}>{text}</span>
    </li>
  )
}

/** Las reuniones de un día próximo, con lo que hay que llevar y las tareas que van debajo. */
function DayMeetings({ d, label, checklists, meetings, tasksFor }: { d: DayPlan; label: string; checklists: Checklists; meetings: Record<string, MeetingInfo>; tasksFor: MeetingTasks }) {
  const { go } = useNav()
  return (
    <div className="py-2.5">
      <div className="mb-1 text-[11.5px] font-medium tracking-wide text-faint uppercase first-letter:uppercase">{label}</div>
      {d.events.map((e) => {
        const list = checklists.get(e.id)
        return (
          <div key={e.id} className="py-1 text-[12.5px]">
            <div className="flex gap-2">
              <span className="w-10 shrink-0 tabular-nums text-faint">{e.allDay ? 'Día' : time(e.start)}</span>
              <button
                className="min-w-0 flex-1 truncate text-left hover:underline"
                title={meetings[e.id]?.noteId ? 'Ver notas' : 'Tomar notas'}
                onClick={async () => !e.allDay && go('notes', await call<string>('meeting.note', e.id))}
              >
                {e.title}
              </button>
              {meetings[e.id] && meetings[e.id].type !== 'other' ? <span className="shrink-0 text-[11px] text-clay">{meetings[e.id].label}</span> : null}
            </div>
            {meetings[e.id]?.jira.length ? (
              <ul className="ml-12 list-disc pl-3 text-[11.5px] text-faint">
                {meetings[e.id].jira.slice(0, 3).map((j) => (
                  <li key={j}>{j}</li>
                ))}
              </ul>
            ) : null}
            {list?.items.length ? (
              <ul className="ml-12 space-y-0.5 text-muted">
                {list.items.map((c) => (
                  <CheckItem key={c} eventId={e.id} text={c} done={list.done.has(c)} />
                ))}
              </ul>
            ) : null}
            {tasksFor(e.id).length ? (
              <div className="ml-12">
                {tasksFor(e.id).map((t) => (
                  <MiniRow key={t.s.item.id} s={t.s} note={t.note} />
                ))}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

function MiniRow({ s, note }: { s: ScoredItem; note: string | null }) {
  const { editItem } = useNav()
  const item = s.item
  const done = isDone(s)
  return (
    <div className="flex items-start gap-2 py-1 text-[13px]">
      <CheckButton small done={done} onClick={() => call('items.update', item.id, { status: done ? 'active' : 'done' })} />
      <div className="min-w-0 flex-1">
        <button className={`text-left hover:underline ${done ? 'text-faint line-through' : ''}`} onClick={() => editItem(item)} title={item.context ?? undefined}>
          {item.title}
        </button>
        {note && !done ? <div className="text-[11.5px] text-faint">{note}</div> : null}
      </div>
    </div>
  )
}

function Meeting({ e, checklist, info, tasks }: { e: CalendarEvent; checklist?: { items: string[]; done: Set<string> }; info?: MeetingInfo; tasks: PlanEntry[] }) {
  const { go, talk } = useNav()
  const openNote = useAction(async () => go('notes', await call<string>('meeting.note', e.id)))
  const typed = info && info.type !== 'other'
  return (
    <div className="py-2.5">
      <div className="flex items-baseline gap-3">
        <span className="w-11 shrink-0 text-[13px] font-medium tabular-nums">{e.allDay ? 'Día' : time(e.start)}</span>
        <div className="min-w-0 flex-1">
          <div className="font-medium">
            {e.title}
            {typed ? <span className="ml-2 text-[11.5px] font-normal text-clay">{info.label}</span> : null}
          </div>
          {e.attendees.length || e.location ? (
            <div className="truncate text-[12px] text-faint">
              {[e.location, e.attendees.length === 1 ? `Con ${e.attendees[0]}` : e.attendees.length ? `${e.attendees.length} personas` : null].filter(Boolean).join(' · ')}
            </div>
          ) : null}
        </div>
      </div>
      {info?.jira.length ? (
        <div className="mt-1.5 ml-14">
          <div className="text-[11px] font-medium tracking-wide text-faint uppercase">Llevar, según Jira</div>
          <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-[12.5px] text-muted">
            {info.jira.map((j) => (
              <li key={j}>{j}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {checklist?.items.length ? (
        <ul className="mt-1 ml-14 space-y-0.5 text-[12.5px] text-muted">
          {checklist.items.map((c) => (
            <CheckItem key={c} eventId={e.id} text={c} done={checklist.done.has(c)} />
          ))}
        </ul>
      ) : null}
      {tasks.length ? (
        <div className="mt-1 ml-14">
          <div className="text-[11px] font-medium tracking-wide text-faint uppercase">Tus tareas para esta reunión</div>
          {tasks.map((t) => (
            <MiniRow key={t.s.item.id} s={t.s} note={t.note} />
          ))}
        </div>
      ) : null}
      {e.allDay ? null : (
        <div className="mt-1.5 ml-14 flex gap-1.5">
          <Button size="sm" variant="ghost" busy={openNote.busy} onClick={() => openNote.run()}>
            <Icon name="notes" /> {info?.noteId ? 'Ver notas' : 'Tomar notas'}
          </Button>
          {typed ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                talk(
                  `Ayúdame a preparar la reunión «${e.title}» (${info.label}, ${new Date(e.start).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}). Busca en mis notas de la app y en las transcripciones de Google Drive lo que tenga que ver, mira las iniciativas en Jira y dime qué llevar.`
                )
              }
            >
              <Icon name="sparkles" className="text-clay" /> Preparar con Claude
            </Button>
          ) : null}
        </div>
      )}
      <ErrorNote>{openNote.error}</ErrorNote>
    </div>
  )
}

/**
 * Algo que hay que mover en Jira para que el flujo de producto siga. Se ve y se usa igual que
 * una tarea; la diferencia es que la calcula la app mirando Jira y desaparece sola cuando Jira está al día.
 */
export function FlowRow({ f }: { f: FlowItem }) {
  const { talk, openInitiative } = useNav()
  const hide = (how: 'later' | 'notNeeded' | 'done') => call('flow.hide', f.key, how, f.title)
  return (
    <div className="group flex items-start gap-3 border-b border-line py-2.5 last:border-0">
      <CheckButton done={false} onClick={() => hide('done')} />
      <div className="min-w-0 flex-1">
        <div className="font-medium">
          {f.title}
          {f.ref ? (
            <button
              className="ml-2 text-[12px] font-normal text-faint hover:text-ink hover:underline"
              onClick={() => (/^[A-Z]+-\d+$/.test(f.ref ?? '') ? openInitiative(f.ref!) : f.url && call('shell.open', f.url))}
            >
              {f.ref}
            </button>
          ) : null}
        </div>
        <div className="line-clamp-2 text-[12.5px] leading-snug text-muted">{f.why}</div>
        <RowActions
          onResolve={() => talk(`Ayúdame con esto del flujo de producto: «${f.title}»${f.ref ? ` (${f.ref})` : ''}. ${f.why}`)}
          onLater={() => hide('later')}
          dismiss={
            <Button size="sm" variant="ghost" onClick={() => hide('notNeeded')} title="Claude lo apunta para no volver a proponerlo así">
              No hace falta
            </Button>
          }
        />
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <TagLabel tag="producto" />
      </div>
    </div>
  )
}
