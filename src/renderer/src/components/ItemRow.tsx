import type { Item, ItemTag, Note, ScoredItem } from '@shared/types'
import { formatRelative } from '@shared/dates'
import { toolFromRef } from '@shared/dedupe'
import { isNewFromClaude, itemTag, TAG_LABEL } from '@shared/tags'
import type { JiraSnapshot } from '@shared/jira'
import { call, useData } from '../api'
import { useNav } from '../nav'
import { DismissButton } from './Dismiss'
import { Button, Icon, Pill } from './ui'

const tomorrow = () => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function DuePill({ item, atRisk }: { item: Item; atRisk?: boolean }) {
  if (!item.dueDate) return null
  const t = today()
  const rel = formatRelative(t, item.dueDate)
  const overdue = item.dueDate < t
  const soon = item.dueDate <= t || rel === 'mañana'
  const tone = overdue || atRisk ? 'danger' : soon ? 'warning' : 'neutral'
  return <Pill tone={tone}>{overdue ? `Atrasada · ${rel}` : atRisk ? `En riesgo · ${rel}` : rel}</Pill>
}

/** «Producto» (tiene que ver con Jira) o «JC» (cosas tuyas). */
export function TagPill({ item }: { item: Item }) {
  return <TagLabel tag={itemTag(item)} />
}

export function TagLabel({ tag }: { tag: ItemTag }) {
  return <Pill tone={tag === 'producto' ? 'clay' : 'info'}>{TAG_LABEL[tag]}</Pill>
}

/** Nombre de la nota de origen (o null si ya no existe). */
function useNoteTitle(id: string | null): string | null | undefined {
  const { data: notes } = useData<Note[]>('notes.list', [], ['notes'])
  if (!id || !notes) return undefined
  const n = notes.find((x) => x.id === id)
  return n ? n.title.trim() || 'Sin título' : null
}

/**
 * De dónde sale la tarea, con un enlace para abrir el original:
 * la nota dentro de la app, o la web (Slack, Gmail, Jira…) en el navegador.
 * `brief`: solo el enlace, sin la frase (para las filas del dashboard).
 */
export function SourceLine({ item, full, brief }: { item: Item; full?: boolean; brief?: boolean }) {
  const { openSourceNote } = useNav()
  const noteTitle = useNoteTitle(item.sourceType === 'note' ? item.sourceRef : null)
  if (!item.sourceSnippet && !item.sourceRef) return null
  const label: Record<Item['sourceType'], string> = {
    note: 'Nota', capture: 'Captura', calendar: 'Calendario', file: 'Archivo', transcript: 'Acta', mcp: '', manual: 'Manual'
  }
  // De una herramienta: su nombre (o nombres, si son varias: «Slack, Jira»).
  // Si no se sabe, no se inventa una etiqueta genérica: se enseña el origen tal cual.
  const name = item.sourceType === 'mcp' ? item.sourceTool || toolFromRef(item.sourceRef) : label[item.sourceType]
  const isUrl = !!item.sourceRef && /^https?:\/\//.test(item.sourceRef)
  const plainRef = item.sourceRef && !isUrl && item.sourceType !== 'note' && item.sourceRef !== name ? item.sourceRef : null
  const link = 'font-medium text-clay hover:underline'
  const parts: React.ReactNode[] = []
  if (item.sourceType === 'note' && item.sourceRef) {
    parts.push(
      noteTitle === null ? (
        <span key="n">Nota (ya no existe)</span>
      ) : (
        <button key="n" className={link} title="Abrir la nota" onClick={() => openSourceNote(item, item.sourceRef!)}>
          Ver la nota{noteTitle ? ` «${noteTitle}»` : ''} →
        </button>
      )
    )
  } else if (isUrl) {
    parts.push(
      <button key="u" className={link} title={item.sourceRef!} onClick={() => call('shell.open', item.sourceRef)}>
        {name ? `Ver en ${name} ↗` : 'Ver el original ↗'}
      </button>
    )
  } else if (name || plainRef) {
    parts.push(<span key="t">{[name, plainRef ? `«${plainRef}»` : null].filter(Boolean).join(' ')}</span>)
  }
  if (brief && (item.sourceType === 'note' || isUrl)) {
    return <div className="mt-0.5 truncate text-[12px] text-faint">{parts}</div>
  }
  if (brief) return null
  if (item.sourceSnippet) parts.push(<span key="s">{parts.length ? ' · ' : ''}«{item.sourceSnippet}»</span>)
  if (!parts.length) return null
  return <div className={`mt-0.5 text-[12px] text-faint ${full ? 'whitespace-pre-wrap break-words' : 'truncate'}`}>{parts}</div>
}

export function ItemRow({
  scored,
  item: plain,
  index,
  why,
  compact
}: {
  scored?: ScoredItem
  item?: Item
  index?: number
  why?: string
  compact?: boolean
}) {
  const { resolve, editItem } = useNav()
  const item = scored?.item ?? plain!
  const reasons = why ?? scored?.reasons.join(' · ')
  const isDone = item.status === 'done'
  const done = () => call('items.update', item.id, { status: 'done' })

  if (isDone) {
    return (
      <div className="flex items-start gap-3 border-b border-line py-2.5 last:border-0">
        <CheckButton done onClick={() => call('items.update', item.id, { status: 'active' })} />
        <button className="min-w-0 flex-1 text-left text-muted line-through hover:underline" onClick={() => editItem(item)}>
          {item.title}
        </button>
      </div>
    )
  }

  return (
    <div className="group flex items-start gap-3 border-b border-line py-2.5 last:border-0">
      {index !== undefined ? (
        <span className="mt-0.5 w-4 text-[13px] font-semibold text-faint">{index}</span>
      ) : (
        <button
          onClick={done}
          aria-label="Marcar como hecho"
          className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-line-strong text-transparent hover:border-success hover:text-success"
        >
          <Icon name="check" className="h-3 w-3" />
        </button>
      )}
      <div className="min-w-0 flex-1">
        <button className="text-left font-medium hover:underline" onClick={() => editItem(item)}>
          {item.title}
        </button>
        {item.context ? <div className={`text-[12.5px] leading-snug text-muted ${compact ? 'line-clamp-2' : ''}`}>{item.context}</div> : null}
        {reasons ? <div className="text-[12.5px] text-muted">{reasons}</div> : null}
        <SourceLine item={item} brief={compact} />
        {item.targetKey ? <TargetPicker item={item} onAdd={() => resolve(item, contextGoal(item))} /> : null}
        <RowActions
          onResolve={item.targetKey ? undefined : () => resolve(item)}
          onLater={!item.dueDate || item.dueDate <= today() ? () => call('items.update', item.id, { dueDate: tomorrow() }) : undefined}
          dismiss={<DismissButton item={item} label="No hace falta" align="left" />}
        />
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {isNewFromClaude(item, new Date()) ? <Pill tone="success">Nueva</Pill> : null}
        <TagPill item={item} />
        <DuePill item={item} atRisk={scored?.atRisk} />
        {index !== undefined ? (
          <Button size="sm" variant="ghost" className="opacity-0 group-hover:opacity-100" onClick={done} title="Marcar como hecho">
            <Icon name="check" />
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** Para «Añadir contexto»: lo que Claude hace al resolver (y pide OK antes de escribir en Jira). */
const contextGoal = (item: Item) =>
  `Añade este contexto como comentario en ${item.targetKey}: ${item.context ?? item.title}.${item.sourceRef ? ` Origen: ${item.sourceRef}.` : ''} Enséñame el comentario y pídeme OK antes de escribirlo.`

/** El ticket donde va el contexto: viene el que propone Claude y se puede cambiar. */
function TargetPicker({ item, onAdd }: { item: Item; onAdd: () => void }) {
  const { data } = useData<{ snapshot: JiraSnapshot | null }>('jira.get', [], ['jira'])
  const open = data?.snapshot?.initiatives.filter((i) => !/done/i.test(i.status)) ?? []
  const options = open.some((i) => i.key === item.targetKey) ? open : [{ key: item.targetKey!, title: '' }, ...open]
  return (
    <div className="mt-1 flex items-center gap-1.5 text-[12.5px] text-muted">
      Añadir en
      <select
        className="max-w-[20rem] rounded-md border border-line-strong bg-raised px-1.5 py-0.5 text-[12.5px] text-ink outline-none focus:border-accent"
        value={item.targetKey ?? ''}
        onChange={(e) => void call('items.retarget', item.id, e.target.value)}
      >
        {options.map((i) => (
          <option key={i.key} value={i.key}>
            {i.key}
            {i.title ? ` · ${i.title}` : ''}
          </option>
        ))}
      </select>
      <Button size="sm" variant="primary" onClick={onAdd} title="Claude prepara el comentario en ese ticket y te pide OK antes de escribirlo">
        <Icon name="check" /> Añadir
      </Button>
    </div>
  )
}

/**
 * Lo mismo en todas las filas de tareas, al pasar el ratón: resolver con Claude,
 * dejarlo para mañana y quitarlo porque no hace falta (Claude aprende de esto).
 */
export function RowActions({ onResolve, onLater, dismiss }: { onResolve?: () => void; onLater?: () => void; dismiss: React.ReactNode }) {
  return (
    <div className="-ml-2 mt-1 hidden flex-wrap items-center gap-0.5 group-hover:flex focus-within:flex">
      {onResolve ? (
        <Button size="sm" variant="ghost" onClick={onResolve} title="Resolver con Claude">
          <Icon name="sparkles" className="text-clay" /> Resolver
        </Button>
      ) : null}
      {onLater ? (
        <Button size="sm" variant="ghost" onClick={onLater} title="Pasa a mañana">
          Ahora no
        </Button>
      ) : null}
      {dismiss}
    </div>
  )
}

/** Círculo para marcar como hecho; si ya está hecho, se ve marcado y al pulsarlo se desmarca. */
export function CheckButton({ done, onClick, small }: { done: boolean; onClick: () => void; small?: boolean }) {
  const size = small ? 'mt-[3px] h-3.5 w-3.5' : 'mt-0.5 h-4 w-4'
  return (
    <button
      onClick={onClick}
      aria-label={done ? 'Desmarcar' : 'Marcar como hecho'}
      title={done ? 'Desmarcar' : 'Marcar como hecho'}
      className={`flex ${size} shrink-0 items-center justify-center rounded-full border ${
        done ? 'border-success bg-success text-white' : 'border-line-strong text-transparent hover:border-success hover:text-success'
      }`}
    >
      <Icon name="check" className={small ? 'h-2.5 w-2.5' : 'h-3 w-3'} />
    </button>
  )
}
