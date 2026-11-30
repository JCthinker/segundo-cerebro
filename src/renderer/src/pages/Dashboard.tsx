import { useState } from 'react'
import type { AiStatus, Brief, CalendarEvent, FlowItem, ItemTag, MeetingInfo, ScoredItem, TodayView } from '@shared/types'
import { formatDayLong, parseDay, toDay } from '@shared/dates'
import { isDone, planDays, todayIds, type DayPlan, type PlanEntry } from '@shared/plan'
import { placeByMeeting } from '@shared/meetings'
import { itemTag, TAG_LABEL } from '@shared/tags'
import type { PastChat } from '@shared/chats'
import { call, useAction, useData } from '../api'
import { CheckButton, ItemRow, RowActions, TagLabel } from '../components/ItemRow'
import { Button, Card, ErrorNote, Icon, inputCls, SectionLabel, textareaCls } from '../components/ui'
import { useNav } from '../nav'

const time = (iso: string) => new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
const weekday = (day: string) => parseDay(day).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

type Filter = 'all' | ItemTag

export function Dashboard({ ai, shortcut }: { ai: AiStatus | null; shortcut: string | null }) {
  const { editItem, go } = useNav()
  const { data, error } = useData<TodayView>('today.get', [], ['items', 'events', 'brief', 'workflow', 'news'])
  const gen = useAction((useAI: boolean) => call<Brief>('brief.generate', useAI))
  const [filter, setFilter] = useState<Filter>('all')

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
  const placed = placeByMeeting(entries.map((e) => e.s.item), allEvents, new Date())
  const entryById = new Map(entries.map((e) => [e.s.item.id, e]))
  const eventById = new Map(allEvents.map((e) => [e.id, e]))
  const tasksFor: MeetingTasks = (eventId) => (placed.upcoming.get(eventId) ?? []).map((id) => entryById.get(id)!).filter(Boolean)
  const missed = placed.missed
    .map((m) => ({ e: entryById.get(m.itemId)!, event: eventById.get(m.eventId)! }))
    .filter((m) => m.e && m.event && !isDone(m.e.s))
  const inMeeting = new Set([...[...placed.upcoming.values()].flat(), ...placed.missed.map((m) => m.itemId)])

  // Arriba de hoy, lo que eligió Claude en el brief o, sin brief, lo más urgente.
  // Si le has cambiado la fecha a algo que eligió Claude, ya no toca hoy y va a su nuevo día.
  const forToday = todayIds(plan)
  const briefTop = (brief?.top ?? []).filter((t) => byId.has(t.itemId) && forToday.has(t.itemId) && !inMeeting.has(t.itemId))
  const topIds = new Set(briefTop.slice(0, 3).map((t) => t.itemId))
  const whyTop = new Map(briefTop.map((t) => [t.itemId, t.why]))
  const keep = (s: ScoredItem) => !inMeeting.has(s.item.id) && (filter === 'all' || itemTag(s.item) === filter)
  const visible = (list: PlanEntry[]) => list.filter((e) => keep(e.s))
  const todayEntries = visible(today.entries).sort((a, b) => Number(topIds.has(b.s.item.id)) - Number(topIds.has(a.s.item.id)))
  const flow = filter === 'jc' ? [] : data.flow

  const groups: { label: string; danger?: boolean; entries: PlanEntry[]; flow?: FlowItem[] }[] = [
    { label: 'Atrasado', danger: true, entries: visible(plan.overdue) },
    { label: 'Hoy', entries: todayEntries, flow },
    ...next.map((d, i) => ({ label: i === 0 ? 'Mañana' : weekday(d.day), entries: visible(d.entries) })),
    { label: 'Más adelante', entries: visible(plan.later) },
    { label: 'Sin fecha', entries: plan.undated.filter(keep).map((s) => ({ s, note: null })) }
  ]
  const counts = { all: 0, producto: data.flow.length, jc: 0 }
  for (const e of entries) {
    if (inMeeting.has(e.s.item.id) || isDone(e.s)) continue
    counts.all++
    counts[itemTag(e.s.item)]++
  }
  counts.all += data.flow.length

  const meetingsToday = today.events.filter((e) => !e.allDay)
  const pendingToday = plan.overdue.length + today.entries.filter((e) => !isDone(e.s) && !inMeeting.has(e.s.item.id)).length + data.flow.length
  const subtitle = [
    plural(meetingsToday.length, 'reunión', 'reuniones'),
    plural(pendingToday, 'cosa para hoy', 'cosas para hoy')
  ]
    .filter(Boolean)
    .join(' · ')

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

      {brief?.weekly ? <Weekly text={brief.weekly} answered={data.weeklyAnswered} /> : null}
      {brief ? <p className="font-voice mb-4 text-[16px] leading-relaxed text-muted">{brief.summary}</p> : null}

      <QuickBox ai={ai} shortcut={shortcut} />
      <PastChats />

      {data.lessonsNew >= 5 ? (
        <button className="mt-2 flex items-center gap-1.5 text-[12.5px] text-muted hover:text-ink" onClick={() => go('notes', 'mi-flujo')}>
          <Icon name="sparkles" className="h-3.5 w-3.5 text-clay" /> Claude ha aprendido {data.lessonsNew} cosas de tus correcciones · Convertirlas en reglas de Mi flujo →
        </button>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <SectionLabel
            right={
              <div className="flex gap-1">
                {(
                  [
                    ['all', 'Todas'],
                    ['producto', TAG_LABEL.producto],
                    ['jc', TAG_LABEL.jc]
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setFilter(id)}
                    className={`h-6 rounded-md px-2 text-[12px] ${filter === id ? 'bg-ink text-page' : 'text-muted hover:bg-hover hover:text-ink'}`}
                  >
                    {label} <span className="opacity-60">{counts[id]}</span>
                  </button>
                ))}
              </div>
            }
          >
            Tareas
          </SectionLabel>
          <Card className="px-4">
            {groups.some((g) => g.entries.length || g.flow?.length) ? (
              groups
                .filter((g) => g.entries.length || g.flow?.length)
                .map((g) => (
                  <div key={g.label}>
                    <div className={`border-b border-line pt-3 pb-1 text-[11.5px] font-medium tracking-wide uppercase first-letter:uppercase ${g.danger ? 'text-danger' : 'text-faint'}`}>{g.label}</div>
                    {g.flow?.map((f) => <FlowRow key={f.key} f={f} />)}
                    {g.entries.map((e) => (
                      <ItemRow key={e.s.item.id} scored={e.s} why={whyTop.get(e.s.item.id) ?? e.note ?? undefined} compact />
                    ))}
                  </div>
                ))
            ) : (
              <div className="py-6 text-center text-[13px] text-muted">Nada pendiente.</div>
            )}
          </Card>
        </div>

        <div className="lg:col-span-2">
          <SectionLabel>Calendario</SectionLabel>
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
      </div>
      <div className="h-10" />
    </div>
  )
}

/**
 * Una sola caja para hablar con Claude: lo que escribes va a la conversación de la derecha,
 * donde te contesta qué ha apuntado, qué ha hecho o qué necesita saber.
 */
function QuickBox({ ai, shortcut }: { ai: AiStatus | null; shortcut: string | null }) {
  const { talk } = useNav()
  const [text, setText] = useState('')
  const [title, setTitle] = useState('')
  const [transcript, setTranscript] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const noAi = ai?.ok === false

  const send = () => {
    const said = text.trim()
    if (!said) return
    talk(said)
    setText('')
    setMsg(null)
  }
  const note = useAction(async () => {
    if (!text.trim()) throw new Error('Pega el acta primero.')
    const n = await call<number>('transcript', text, title)
    setMsg(n ? `${plural(n, 'cosa apuntada', 'cosas apuntadas')} en tu lista.` : 'No he encontrado nada que hacer en esa acta.')
    setText('')
    setTitle('')
  })
  const fromFile = useAction(async () => {
    const n = await call<number | null>('file.import')
    if (n !== null) setMsg(n ? `${plural(n, 'cosa apuntada', 'cosas apuntadas')} del archivo en tu lista.` : 'No he encontrado nada que hacer en el archivo.')
  })

  return (
    <Card className="p-3">
      {transcript ? <input className={`${inputCls} mb-2`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Título de la reunión" /> : null}
      <textarea
        rows={transcript ? 6 : 2}
        className={`${textareaCls} border-0 bg-transparent`}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setMsg(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !transcript) {
            e.preventDefault()
            send()
          }
        }}
        placeholder={
          noAi
            ? 'Conecta Claude en Ajustes para hablar con él'
            : transcript
              ? 'Pega aquí el acta o la transcripción'
              : 'Dile algo a Claude: «le dije a Ana que el jueves le mando el informe», «¿qué tengo que preparar para mañana?», «avisa a Luis por Slack»…'
        }
      />
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <button className={`rounded-md px-2 py-1 text-[12px] ${transcript ? 'bg-selected text-ink' : 'text-muted hover:bg-hover'}`} onClick={() => setTranscript(!transcript)}>
          <Icon name="users" className="mr-1 inline h-3.5 w-3.5" />
          Acta de reunión
        </button>
        <button className="rounded-md px-2 py-1 text-[12px] text-muted hover:bg-hover" onClick={() => fromFile.run()}>
          <Icon name="file" className="mr-1 inline h-3.5 w-3.5" />
          {fromFile.busy ? 'Analizando…' : 'Analizar un archivo'}
        </button>
        <span className="text-[11.5px] text-faint">{transcript ? '' : 'Intro para enviar'}{shortcut ? `${transcript ? '' : ' · '}Desde cualquier app: ${shortcut}` : ''}</span>
        <div className="ml-auto flex gap-1.5">
          {transcript ? (
            <Button variant="claude" busy={note.busy} disabled={noAi || !text.trim()} onClick={() => note.run()}>
              <Icon name="sparkles" /> Sacar tareas del acta
            </Button>
          ) : (
            <Button variant="claude" disabled={noAi || !text.trim()} onClick={send}>
              <Icon name="arrow" /> Enviar a Claude
            </Button>
          )}
        </div>
      </div>
      <ErrorNote>{note.error || fromFile.error}</ErrorNote>
      {msg ? <p className="mt-2 px-1 text-[13px] text-success">{msg}</p> : null}
    </Card>
  )
}

/** Debajo de la caja: las conversaciones anteriores con Claude, para releerlas o seguirlas en el panel de la derecha. */
function PastChats() {
  const { openChat } = useNav()
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const { data: chats } = useData<PastChat[]>('chats.list', [], ['runs'])
  if (!chats?.length) return null
  const shown = all ? chats : chats.slice(0, 8)
  return (
    <div className="mt-1.5 mb-4">
      <button className="flex items-center gap-1.5 px-1 text-[12.5px] text-muted hover:text-ink" onClick={() => setOpen(!open)}>
        <Icon name="history" className="h-3.5 w-3.5" />
        Conversaciones anteriores ({chats.length})
        <Icon name="chevron" className={`h-3 w-3 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open ? (
        <div className="mt-1.5 rounded-xl border border-line bg-raised">
          {shown.map((c) => (
            <button key={c.id} onClick={() => openChat(c.id)} className="flex w-full items-center gap-3 border-b border-line px-4 py-2 text-left last:border-0 hover:bg-hover">
              <Icon name="sparkles" className="h-3.5 w-3.5 shrink-0 text-clay" />
              <span className="min-w-0 flex-1 truncate text-[13.5px]">{c.title}</span>
              <span className="shrink-0 text-[12px] text-faint first-letter:uppercase">{c.when}</span>
            </button>
          ))}
          {chats.length > shown.length ? (
            <button className="w-full px-4 py-2 text-left text-[12.5px] text-muted hover:text-ink" onClick={() => setAll(true)}>
              Ver las {chats.length - shown.length} más antiguas
            </button>
          ) : null}
        </div>
      ) : null}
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

/** «Lo que toca esta semana»: la lectura de Claude, que puedes aceptar o corregir. */
function Weekly({ text, answered }: { text: string; answered: boolean }) {
  const [why, setWhy] = useState<string | null>(null)
  const react = useAction((agree: boolean, reason?: string) => call('brief.react', agree, reason))
  return (
    <Card className="mb-4 border-clay/30 bg-clay/5 px-5 py-4">
      <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-medium tracking-wide text-clay uppercase">
        <Icon name="sparkles" className="h-3.5 w-3.5" /> Lo que toca esta semana
      </div>
      <p className="font-voice text-[16px] leading-relaxed">{text}</p>
      {answered ? null : why === null ? (
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant="ghost" busy={react.busy} onClick={() => react.run(true)}>
            <Icon name="check" /> De acuerdo
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setWhy('')}>
            No lo veo así
          </Button>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <input
            autoFocus
            className={inputCls}
            value={why}
            onChange={(e) => setWhy(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && why.trim() && react.run(false, why)}
            placeholder="¿Qué es lo importante esta semana? Claude lo tendrá en cuenta"
          />
          <Button size="sm" variant="primary" busy={react.busy} disabled={!why.trim()} onClick={() => react.run(false, why)}>
            Enviar
          </Button>
        </div>
      )}
      <ErrorNote>{react.error}</ErrorNote>
    </Card>
  )
}

/**
 * Algo que hay que mover en Jira para que el flujo de producto siga. Se ve y se usa igual que
 * una tarea; la diferencia es que la calcula la app mirando Jira y desaparece sola cuando Jira está al día.
 */
function FlowRow({ f }: { f: FlowItem }) {
  const { talk, openInitiative } = useNav()
  const hide = (how: 'later' | 'notNeeded' | 'done') => call('flow.hide', f.key, how, f.title)
  return (
    <div className="group flex items-start gap-3 border-b border-line py-2.5 last:border-0">
      <CheckButton done={false} onClick={() => hide('done')} />
      <div className="min-w-0 flex-1">
        <div className="font-medium">
          {f.title}
          {f.ref ? (
            <button className="ml-2 text-[12px] font-normal text-faint hover:text-ink hover:underline" onClick={() => (/^[A-Z]+-\d+$/.test(f.ref ?? '') ? openInitiative(f.ref!) : f.url && call('shell.open', f.url))}>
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
