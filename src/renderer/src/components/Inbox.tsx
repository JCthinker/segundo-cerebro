import { useState } from 'react'
import type { JiraSnapshot } from '@shared/jira'
import { readAgo } from '@shared/jira'
import { explainNewsPrompt, type NewsEntry, type NewsTarget } from '@shared/news'
import { parseDay } from '@shared/dates'
import type { Item, ScoredItem } from '@shared/types'
import { call, useAction, useData } from '../api'
import { useNav } from '../nav'
import { DismissButton } from './Dismiss'
import { SourceLine, TagPill } from './ItemRow'
import { Button, Card, ErrorNote, Icon, inputCls, Pill, SectionLabel } from './ui'

interface NewsView {
  pending: NewsEntry[]
  running: boolean
  last: string | null
}

/**
 * El buzón: todo lo que Claude ha detectado (en tus notas, reuniones y herramientas) y espera
 * a que lo apruebes. Nada cuenta como tarea hasta que dices que sí.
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
  const rows = [...proposed.map((i) => ({ key: `i:${i.id}`, el: <DetectedRow key={i.id} i={i} /> })), ...data.pending.map((n) => ({ key: `n:${n.id}`, el: <NewsRow key={n.id} n={n} targets={targets} /> }))]
  const shown = all ? rows : rows.slice(0, 4)
  const confirmAll = async () => {
    for (const i of proposed) await call('items.update', i.id, { status: 'active' })
  }

  return (
    <>
      <SectionLabel
        right={
          <span className="flex items-center gap-2 text-[12px] text-faint">
            {proposed.length > 1 ? (
              <Button size="sm" variant="ghost" onClick={() => void confirmAll()} title="Aprueba todas las tareas detectadas">
                Aprobar las {proposed.length} tareas
              </Button>
            ) : null}
            {data.last ? `Leído ${readAgo(data.last, new Date())}` : null}
            <Button size="sm" variant="ghost" busy={busy} onClick={() => void review.run()}>
              {!busy ? <Icon name="refresh" /> : null} {busy ? 'Leyendo…' : 'Repasar ahora'}
            </Button>
          </span>
        }
      >
        Buzón{rows.length ? ` (${rows.length})` : ''}
      </SectionLabel>
      <ErrorNote>{review.error}</ErrorNote>
      {rows.length ? (
        <Card className="px-4">
          {shown.map((r) => r.el)}
          {rows.length > 4 ? (
            <button className="w-full py-2.5 text-[12.5px] text-muted hover:text-ink" onClick={() => setAll(!all)}>
              {all ? 'Ver menos' : `Ver ${rows.length - 4} más`}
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

/** Una tarea que Claude ha sacado de tus notas o reuniones: la apruebas y pasa a tu lista. */
function DetectedRow({ i }: { i: Item }) {
  const { editItem } = useNav()
  return (
    <div className="flex items-start gap-3 border-b border-line py-3 last:border-0">
      <div className="min-w-0 flex-1">
        <button className="text-left text-[13.5px] font-medium hover:underline" onClick={() => editItem(i)}>
          {i.title}
          {i.person ? <span className="font-normal text-clay"> → {i.person}</span> : null}
        </button>
        {i.context ? <p className="mt-0.5 text-[13px] leading-snug text-muted">{i.context}</p> : null}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <TagPill item={i} />
          {i.dueDate ? <Pill>Vence {parseDay(i.dueDate).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}</Pill> : null}
        </div>
        <SourceLine item={i} />
      </div>
      <div className="flex shrink-0 gap-1">
        <DismissButton item={i} />
        <Button size="sm" variant="primary" onClick={() => call('items.update', i.id, { status: 'active' })}>
          <Icon name="check" /> Aprobar
        </Button>
      </div>
    </div>
  )
}

function NewsRow({ n, targets }: { n: NewsEntry; targets: NewsTarget[] }) {
  const { talk } = useNav()
  const [mode, setMode] = useState<null | 'other' | 'dismiss'>(null)
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState('')
  const [reason, setReason] = useState('')
  const decide = useAction(async (d: unknown) => {
    const r = await call<{ talk: string | null }>('news.decide', n.id, d)
    if (r.talk) talk(r.talk)
  })

  const proposal =
    n.action === 'add' && n.target
      ? { text: `Añadir a ${n.target.kind === 'road' ? `${n.target.id} ` : ''}«${n.target.title}»`, button: 'Añadir' }
      : n.action === 'product'
        ? { text: `Para producto: «${n.title}»`, button: 'Llevar a producto' }
        : { text: `Nueva tarea (JC): «${n.title}»`, button: 'Crear tarea' }

  return (
    <div className="border-b border-line py-3 last:border-0">
      <button className="flex w-full items-start gap-1.5 text-left" onClick={() => setOpen(!open)} title={open ? 'Cerrar' : 'Ver el contexto'}>
        <Icon name="chevron" className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-faint transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="text-[13.5px] hover:underline">{n.summary}</span>
      </button>
      <div className="mt-0.5 pl-5 text-[12px] text-faint">
        {[n.from, n.tool].filter(Boolean).join(' · ')}
        {n.ref.startsWith('http') ? (
          <button className="ml-2 hover:text-ink hover:underline" onClick={() => call('shell.open', n.ref)}>
            Ver el original ↗
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="mt-2 ml-5 space-y-2 rounded-lg bg-panel px-3 py-2.5 text-[13px] leading-relaxed">
          {n.context ? <p className="whitespace-pre-wrap">{n.context}</p> : null}
          {n.quote ? <blockquote className="border-l-2 border-line-strong pl-2.5 whitespace-pre-wrap text-muted italic">«{n.quote}»</blockquote> : null}
          {n.why ? (
            <p>
              <span className="font-medium">Por qué Claude propone esto:</span> <span className="text-muted">{n.why}</span>
            </p>
          ) : null}
          {!n.context && !n.quote ? <p className="text-faint">Esta novedad se leyó antes de que Claude guardara más contexto. Pregúntale y te lo explica.</p> : null}
          <Button size="sm" variant="ghost" onClick={() => talk(explainNewsPrompt(n))}>
            <Icon name="chat" /> Pregúntale a Claude
          </Button>
        </div>
      ) : null}
      <div className="mt-1.5 flex items-start gap-1.5 text-[12.5px]">
        <Icon name="sparkles" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-clay" />
        <span>
          <span className="font-medium">{proposal.text}</span>
          {n.why && !open ? <span className="text-muted"> · {n.why}</span> : null}
        </span>
      </div>
      {mode === 'other' ? (
        <div className="mt-2 flex gap-2">
          <select className={inputCls} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">¿A qué lo añado?</option>
            {targets.map((t) => (
              <option key={`${t.kind}:${t.id}`} value={`${t.kind}:${t.id}`}>
                {t.kind === 'road' ? `${t.id} · ` : ''}
                {t.title}
              </option>
            ))}
          </select>
          <Button size="sm" variant="primary" disabled={!pick} busy={decide.busy} onClick={() => decide.run({ how: 'retarget', target: targets.find((t) => `${t.kind}:${t.id}` === pick) })}>
            Añadir
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode(null)}>
            Cancelar
          </Button>
        </div>
      ) : mode === 'dismiss' ? (
        <div className="mt-2 flex gap-2">
          <input autoFocus className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="¿Por qué? (opcional, Claude aprende de esto)" onKeyDown={(e) => e.key === 'Enter' && decide.run({ how: 'dismiss', reason })} />
          <Button size="sm" variant="primary" busy={decide.busy} onClick={() => decide.run({ how: 'dismiss', reason })}>
            Descartar
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode(null)}>
            Cancelar
          </Button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button size="sm" variant="primary" busy={decide.busy} onClick={() => decide.run({ how: 'accept' })}>
            <Icon name="check" /> {proposal.button}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode('other')}>
            A otra
          </Button>
          {n.action !== 'encargo' ? (
            <Button size="sm" variant="ghost" onClick={() => decide.run({ how: 'asEncargo' })}>
              Es una tarea mía
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setMode('dismiss')}>
            Descartar
          </Button>
        </div>
      )}
      <ErrorNote>{decide.error}</ErrorNote>
    </div>
  )
}
