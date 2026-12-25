import { useEffect, useMemo, useRef, useState } from 'react'
import type { Note } from '@shared/types'
import { addDays, toDay } from '@shared/dates'
import { dayHeading, groupByDay, matchesQuery, shortcutSymbols } from '@shared/voice-notes'
import { call, useData } from '../api'
import { setScreenDetail } from '../screen'
import { Button, Empty, ErrorNote, Icon, inputCls, Pill } from './ui'

/** A partir de aquí una nota se enseña recortada, con «Ver entera». */
const LONG = 280

/** Sección «Notas de voz» dentro de Notas: lo dictado desde la ventanita, por días. */
export function VoiceNotes({ highlight }: { highlight: string | null }) {
  const { data: notes } = useData<Note[]>('voice.list', [], ['notes'])
  const { data: settings } = useData<{ voiceShortcut: string | null }>('settings.get', [], ['settings'])
  const [q, setQ] = useState('')

  useEffect(() => {
    setScreenDetail('Notas de voz')
    return () => setScreenDetail(null)
  }, [])

  const shown = useMemo(() => (notes ?? []).filter((n) => matchesQuery(n, q)), [notes, q])
  const groups = useMemo(() => groupByDay(shown), [shown])
  const today = toDay(new Date())
  const yesterday = addDays(today, -1)
  const shortcut = shortcutSymbols(settings?.voiceShortcut ?? null)

  if (!notes) return null
  return (
    <div className="mx-auto max-w-3xl px-10 py-8">
      <div className="mb-5 flex items-center gap-3">
        <Icon name="mic" className="h-5 w-5 text-clay" />
        <h1 className="text-[22px] font-semibold">Notas de voz</h1>
        <span className="ml-auto text-[12.5px] text-faint">
          {shortcut ? `Nueva desde cualquier app: ${shortcut}` : 'Atajo desactivado (en Ajustes)'}
        </span>
      </div>

      {notes.length ? (
        <input className={`${inputCls} mb-6`} placeholder="Buscar en notas de voz" value={q} onChange={(e) => setQ(e.target.value)} />
      ) : (
        <Empty title="Aún no hay notas de voz">
          {shortcut ? (
            <>
              Pulsa <strong>{shortcut}</strong> desde cualquier app, dicta y pulsa Enter. La nota aparecerá aquí, con su fecha.
            </>
          ) : (
            <>Activa el atajo de notas de voz en Ajustes para dictar desde cualquier app.</>
          )}
        </Empty>
      )}

      {notes.length && !shown.length ? <p className="py-6 text-[13px] text-faint">Ninguna nota de voz tiene «{q.trim()}».</p> : null}

      {groups.map((g) => (
        <section key={g.day} className="mb-7">
          <h2 className="mb-2 text-[12px] font-semibold tracking-wide text-muted uppercase">{dayHeading(g.day, today, yesterday)}</h2>
          <div className="space-y-2">
            {g.notes.map((n) => (
              <VoiceNoteCard key={n.id} note={n} highlight={n.id === highlight} />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function VoiceNoteCard({ note, highlight }: { note: Note; highlight: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(highlight)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(note.plain)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Si vienes desde «Ver la nota» de una tarea, se lleva a la vista.
  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView({ block: 'center' })
  }, [highlight])

  const time = new Date(note.createdAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  const long = note.plain.length > LONG || note.plain.split('\n').length > 4
  const edited = note.updatedAt.slice(0, 16) !== note.createdAt.slice(0, 16)

  const save = async () => {
    try {
      await call('voice.update', note.id, draft)
      setEditing(false)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const remove = async () => {
    if (!window.confirm('¿Borrar esta nota de voz? No se puede deshacer.')) return
    await call('voice.delete', note.id)
  }
  const copy = async () => {
    await navigator.clipboard.writeText(note.plain)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div
      ref={ref}
      className={`group rounded-xl border bg-raised px-4 py-3 ${highlight ? 'border-clay' : 'border-line'}`}
    >
      <div className="mb-1 flex items-center gap-2 text-[12px] text-faint">
        <span className="font-medium text-muted">{time}</span>
        {edited ? <span>· editada</span> : null}
        {!note.aiReadable ? <Pill>Privada</Pill> : null}
        {!editing ? (
          <span className="ml-auto flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            <button className="rounded px-1.5 py-0.5 hover:bg-hover hover:text-ink" onClick={() => void copy()}>
              {copied ? 'Copiada' : 'Copiar'}
            </button>
            <button
              className="rounded px-1.5 py-0.5 hover:bg-hover hover:text-ink"
              onClick={() => {
                setDraft(note.plain)
                setEditing(true)
              }}
            >
              Editar
            </button>
            <button
              className="rounded px-1.5 py-0.5 hover:bg-hover hover:text-ink"
              title={note.aiReadable ? 'Que la IA no la lea ni la encuentre' : 'Dejar que la IA la lea'}
              onClick={() => void call('notes.setAiReadable', note.id, !note.aiReadable)}
            >
              {note.aiReadable ? 'Hacer privada' : 'Dejar leer a la IA'}
            </button>
            <button className="rounded px-1.5 py-0.5 hover:bg-hover hover:text-danger" title="Borrar nota" aria-label="Borrar nota" onClick={() => void remove()}>
              <Icon name="trash" className="h-3.5 w-3.5" />
            </button>
          </span>
        ) : null}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditing(false)
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save()
            }}
            rows={Math.min(12, Math.max(3, draft.split('\n').length + 1))}
            className="w-full resize-y rounded-lg border border-line-strong bg-page px-3 py-2 text-[14px] leading-relaxed outline-none focus:border-accent"
          />
          <div className="flex items-center gap-2">
            <Button size="sm" variant="primary" onClick={() => void save()}>
              Guardar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancelar
            </Button>
            <span className="text-[12px] text-faint">⌘ Enter guarda · Esc cancela</span>
          </div>
          <ErrorNote>{error}</ErrorNote>
        </div>
      ) : (
        <>
          <p className={`text-[14px] leading-relaxed whitespace-pre-wrap ${long && !expanded ? 'line-clamp-4' : ''}`}>{note.plain}</p>
          {long ? (
            <button className="mt-1 text-[12.5px] text-clay hover:underline" onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Ver menos' : 'Ver entera'}
            </button>
          ) : null}
        </>
      )}
    </div>
  )
}
