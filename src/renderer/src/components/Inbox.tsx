import { useState } from 'react'
import type { JiraSnapshot } from '@shared/jira'
import { readAgo } from '@shared/jira'
import { explainNewsPrompt, newsKind, type NewsEntry, type NewsTarget } from '@shared/news'
import { itemTag } from '@shared/tags'
import { parseDay } from '@shared/dates'
import type { Item, ScoredItem } from '@shared/types'
import { call, useAction, useData } from '../api'
import { useNav } from '../nav'
import { DismissButton } from './Dismiss'
import { SourceLine, TagLabel, TagPill } from './ItemRow'
import { Button, Card, ErrorNote, Icon, inputCls, Pill, SectionLabel } from './ui'

interface NewsView {
  pending: NewsEntry[]
  running: boolean
  last: string | null
}

/**
 * El buzón: todo lo que Claude ha detectado y espera a que lo apruebes, en dos bloques:
 * - Tareas nuevas: al aprobarlas pasan a tu lista (las saque de una nota o de un mensaje, se ven igual).
 * - Para apuntar: información que va a Jira o a una tarea que ya tienes; no crea tareas.
 */
export function Inbox({ proposed, items }: { proposed: Item[]; items: ScoredItem[] }) {
  const { data } = useData<NewsView>('news.get', [], ['news'])
  const { data: jira } = useData<{ snapshot: JiraSnapshot | null }>('jira.get', [], ['jira'])
  const review = useAction(() => call('news.review'))
  const [all, setAll] = useState(false)
  if (!data) return null
  const busy = data.running || review.busy
  const targets: NewsTarget[] = [
    ...(jira?.snapshot?.initiatives.filter((i) => !/done/i.test(i.status)).map((i) => ({ kind: 'road' as const, id: i.key, title: i.title })) ?? []),
    ...items.map((s) => ({ kind: 'item' as const, id: s.item.id, title: s.item.title }))
  ]
  const newsTasks = data.pending.filter((n) => newsKind(n) === 'tarea')
  const notes = data.pending.filter((n) => newsKind(n) === 'apunte')
  const tasks = [...proposed.map((i) => <DetectedRow key={`i:${i.id}`} i={i} />), ...newsTasks.map((n) => <NewsTaskRow key={`n:${n.id}`} n={n} />)]
  const noteRows = notes.map((n) => <NoteRow key={n.id} n={n} targets={targets} />)
  const total = tasks.length + noteRows.length
  const rows = [...tasks, ...noteRows]
  const LIMIT = 4
  const confirmAll = async () => {
    for (const i of proposed) await call('items.update', i.id, { status: 'active' })
    for (const n of newsTasks) await call('news.decide', n.id, { how: 'accept' })
  }

  return (
    <>
      <SectionLabel
        right={
          <span className="flex items-center gap-2 text-[12px] text-faint">
            {tasks.length > 1 ? (
              <Button size="sm" variant="ghost" onClick={() => void confirmAll()} title="Pasa todas las tareas nuevas a tu lista">
                Aprobar las {tasks.length} tareas
              </Button>
            ) : null}
            {data.last ? `Leído ${readAgo(data.last, new Date())}` : null}
            <Button size="sm" variant="ghost" busy={busy} onClick={() => void review.run()}>
              {!busy ? <Icon name="refresh" /> : null} {busy ? 'Leyendo…' : 'Repasar ahora'}
            </Button>
          </span>
        }
      >
        Buzón{total ? ` (${total})` : ''}
      </SectionLabel>
      <ErrorNote>{review.error}</ErrorNote>
      {total ? (
        <Card className="px-4">
          {all ? rows : rows.slice(0, LIMIT)}
          {rows.length > LIMIT ? (
            <button className="w-full border-t border-line py-2.5 text-[12.5px] text-muted hover:text-ink" onClick={() => setAll(!all)}>
              {all ? 'Ver menos' : `Ver ${rows.length - LIMIT} más`}
            </button>
          ) : null}
        </Card>
      ) : (
        <Card className="px-4 py-4 text-center text-[13px] text-faint">
          {busy ? 'Claude está leyendo lo nuevo de tus herramientas…' : 'Nada que aprobar. Claude vuelve a mirar cada 2 horas.'}
        </Card>
      )}
    </>
  )
}

type Kind = 'tarea' | 'contexto' | 'iniciativa'

/** Etiqueta corta arriba de cada tarjeta: de un vistazo, qué es. */
const KIND: Record<Kind, { text: string; icon: 'check' | 'notes' | 'flag'; pill: string; bar: string }> = {
  tarea: { text: 'Tarea', icon: 'check', pill: 'bg-clay text-clay-ink', bar: 'border-clay' },
  contexto: { text: 'Contexto', icon: 'notes', pill: 'bg-warning text-page', bar: 'border-warning' },
  iniciativa: { text: 'Iniciativa', icon: 'flag', pill: 'bg-warning text-page', bar: 'border-warning' }
}

function KindLabel({ kind }: { kind: Kind }) {
  const k = KIND[kind]
  return (
    <span className={`mb-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${k.pill}`}>
      <Icon name={k.icon} className="h-3 w-3" />
      {k.text}
    </span>
  )
}

/** Cada tarjeta lleva una barra de color a la izquierda: roja para tareas, ámbar para contexto. */
const cardCls = 'flex items-start gap-3 border-b border-line py-3 last:border-0'
const innerCls = (kind: Kind) => `min-w-0 flex-1 border-l-2 pl-3 ${KIND[kind].bar}`

const dayLabel = (d: string) => parseDay(d).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })

/** La forma de toda tarea nueva del buzón: título, de qué va, etiqueta y fecha, de dónde viene; descartar o aprobar. */
function TaskShell({
  title,
  person,
  onOpen,
  context,
  pills,
  source,
  dismiss,
  onApprove,
  busy,
  extra
}: {
  title: string
  person?: string | null
  onOpen?: () => void
  context?: string | null
  pills: React.ReactNode
  source: React.ReactNode
  dismiss: React.ReactNode
  onApprove: () => void
  busy?: boolean
  extra?: React.ReactNode
}) {
  const head = (
    <>
      {title}
      {person ? <span className="font-normal text-clay"> → {person}</span> : null}
    </>
  )
  return (
    <div className={cardCls}>
      <div className={innerCls('tarea')}>
        <KindLabel kind="tarea" />
        {onOpen ? (
          <button className="text-left text-[13.5px] font-medium hover:underline" onClick={onOpen}>
            {head}
          </button>
        ) : (
          <div className="text-[13.5px] font-medium">{head}</div>
        )}
        {context ? <p className="mt-0.5 text-[13px] leading-snug text-muted">{context}</p> : null}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">{pills}</div>
        {source}
        {extra}
      </div>
      <div className="flex shrink-0 gap-1">
        {dismiss}
        <Button size="sm" variant="primary" busy={busy} onClick={onApprove}>
          <Icon name="check" /> Aprobar
        </Button>
      </div>
    </div>
  )
}

/** Una tarea que Claude ha sacado de tus notas o reuniones. */
function DetectedRow({ i }: { i: Item }) {
  const { editItem } = useNav()
  return (
    <TaskShell
      title={i.title}
      person={i.person}
      onOpen={() => editItem(i)}
      context={i.context}
      pills={
        <>
          <TagPill item={i} />
          {i.dueDate ? <Pill>Vence {dayLabel(i.dueDate)}</Pill> : null}
        </>
      }
      source={<SourceLine item={i} />}
      dismiss={<DismissButton item={i} />}
      onApprove={() => call('items.update', i.id, { status: 'active' })}
    />
  )
}

/** Una tarea que Claude ha sacado de un mensaje (Slack, correo…): se ve y se usa igual que las demás. */
function NewsTaskRow({ n }: { n: NewsEntry }) {
  const [open, setOpen] = useState(false)
  const decide = useNewsDecide(n)
  const title = n.title ?? n.summary
  const tag = itemTag({ title, context: [n.summary, n.context].filter(Boolean).join(' '), sourceRef: n.ref, sourceTool: n.tool })
  return (
    <>
      <TaskShell
        title={title}
        person={n.from}
        context={n.summary}
        pills={<TagLabel tag={tag} />}
        source={<NewsSource n={n} open={open} onToggle={() => setOpen(!open)} />}
        extra={
          <>
            {open ? <NewsDetail n={n} /> : null}
            <ErrorNote>{decide.error}</ErrorNote>
          </>
        }
        dismiss={<DismissButton onDismiss={(reason) => void decide.run({ how: 'dismiss', reason })} />}
        busy={decide.busy}
        onApprove={() => void decide.run({ how: 'accept' })}
      />
    </>
  )
}

function useNewsDecide(n: NewsEntry) {
  const { talk } = useNav()
  return useAction(async (d: unknown) => {
    const r = await call<{ talk: string | null }>('news.decide', n.id, d)
    if (r.talk) talk(r.talk)
  })
}

/** De dónde viene el mensaje, con «Ver el mensaje» para leerlo sin salir. */
function NewsSource({ n, open, onToggle }: { n: NewsEntry; open: boolean; onToggle: () => void }) {
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-faint">
      <span>{[n.tool, n.quote ? `«${n.quote}»` : null].filter(Boolean).join(' · ')}</span>
      <button className="hover:text-ink hover:underline" onClick={onToggle}>
        {open ? 'Ocultar el mensaje' : 'Ver el mensaje'}
      </button>
      {n.ref.startsWith('http') ? (
        <button className="hover:text-ink hover:underline" onClick={() => call('shell.open', n.ref)}>
          Ver el original ↗
        </button>
      ) : null}
    </div>
  )
}

function NewsDetail({ n }: { n: NewsEntry }) {
  const { talk } = useNav()
  return (
    <div className="mt-2 space-y-2 rounded-lg bg-panel px-3 py-2.5 text-[13px] leading-relaxed">
      {n.context ? <p className="whitespace-pre-wrap">{n.context}</p> : null}
      {n.quote ? <blockquote className="border-l-2 border-line-strong pl-2.5 whitespace-pre-wrap text-muted italic">«{n.quote}»</blockquote> : null}
      {n.why ? (
        <p>
          <span className="font-medium">Por qué Claude propone esto:</span> <span className="text-muted">{n.why}</span>
        </p>
      ) : null}
      {!n.context && !n.quote ? <p className="text-faint">Este mensaje se leyó antes de que Claude guardara más contexto. Pregúntale y te lo explica.</p> : null}
      <Button size="sm" variant="ghost" onClick={() => talk(explainNewsPrompt(n))}>
        <Icon name="chat" /> Pregúntale a Claude
      </Button>
    </div>
  )
}

/**
 * Contexto que Claude propone añadir a un ticket de Jira (o a una tarea tuya). No crea tareas.
 * El desplegable viene con el ticket que propone Claude y se puede cambiar antes de añadir.
 */
function NoteRow({ n, targets }: { n: NewsEntry; targets: NewsTarget[] }) {
  const [open, setOpen] = useState(false)
  const decide = useNewsDecide(n)
  const key = (t: NewsTarget) => `${t.kind}:${t.id}`
  const isIdea = n.action === 'product'
  const proposed = n.action === 'add' && n.target ? n.target : null
  const options = proposed && !targets.some((t) => key(t) === key(proposed)) ? [proposed, ...targets] : targets
  const initial = isIdea ? 'new' : proposed ? key(proposed) : ''
  const [pick, setPick] = useState(initial)
  const add = () => {
    if (pick === initial) return decide.run({ how: 'accept' })
    return decide.run({ how: 'retarget', target: options.find((t) => key(t) === pick) })
  }
  return (
    <div className={cardCls}>
      <div className={innerCls(isIdea ? 'iniciativa' : 'contexto')}>
        <KindLabel kind={isIdea ? 'iniciativa' : 'contexto'} />
        <div className="text-[13.5px] font-medium">
          {n.summary}
          {n.from ? <span className="font-normal text-muted"> · {n.from}</span> : null}
        </div>
        {n.why ? <p className="mt-0.5 text-[13px] leading-snug text-muted">{n.why}</p> : null}
        <NewsSource n={n} open={open} onToggle={() => setOpen(!open)} />
        {open ? <NewsDetail n={n} /> : null}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[12.5px] text-muted">Añadir en</span>
          <select className={`${inputCls} !w-auto max-w-[22rem]`} value={pick} onChange={(e) => setPick(e.target.value)}>
            {isIdea ? <option value="new">Una iniciativa nueva: «{n.title ?? n.summary}»</option> : null}
            {!initial ? <option value="">Elige dónde…</option> : null}
            {options.map((t) => (
              <option key={key(t)} value={key(t)}>
                {t.kind === 'road' ? `${t.id} · ${t.title}` : `Tu tarea · ${t.title}`}
                {proposed && key(t) === key(proposed) ? ' (propuesto)' : ''}
              </option>
            ))}
          </select>
          <Button size="sm" variant="primary" disabled={!pick} busy={decide.busy} onClick={() => void add()}>
            <Icon name="check" /> Añadir
          </Button>
          <Button size="sm" variant="ghost" onClick={() => decide.run({ how: 'asEncargo' })}>
            Es una tarea mía
          </Button>
        </div>
        <ErrorNote>{decide.error}</ErrorNote>
      </div>
      <div className="flex shrink-0 gap-1">
        <DismissButton onDismiss={(reason) => void decide.run({ how: 'dismiss', reason })} />
      </div>
    </div>
  )
}
