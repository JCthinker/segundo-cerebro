import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { mergeAttributes, Node } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { Suggestion, type SuggestionOptions } from '@tiptap/suggestion'
import { formatDayLong, toDay } from '@shared/dates'
import { dateMentionLabel, mentionText, type MentionKind, type MentionOption } from '@shared/mentions'
import type { Note } from '@shared/types'
import { call } from '../api'
import { useNav } from '../nav'
import { Icon } from './ui'

/** Las notas que hay, para que cada mención muestre siempre el título actual. */
export const MentionNotes = createContext<Note[]>([])

/** Los tickets de Jira de la última lectura, con el título actual. */
export interface TicketInfo {
  key: string
  title: string
  url: string | null
  /** Iniciativa de ROAD: se abre su ficha en la app. Las tareas y épicas se abren en Jira. */
  initiative: boolean
  done: boolean
}
export const MentionTickets = createContext<TicketInfo[]>([])

// La fecha recién puesta con «Elegir fecha…» abre el calendario en cuanto aparece.
let openPicker = false

const attr = (name: string) => ({
  default: '',
  parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`) ?? '',
  renderHTML: (a: Record<string, unknown>) => ({ [`data-${name}`]: a[name] })
})

/** Una mención dentro de la nota: una fecha u otra nota. */
export const Mention = Node.create<{ suggestion: Omit<SuggestionOptions<MentionOption, MentionOption>, 'editor'> }>({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  // Antes que las listas y las tablas, para que Intro y las flechas muevan el menú de la @.
  priority: 101,
  addOptions: () => ({ suggestion: {} }),
  addAttributes: () => ({ kind: attr('kind'), id: attr('id'), label: attr('label') }),
  parseHTML: () => [{ tag: 'span[data-type="mention"]' }],
  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-type': 'mention' }, HTMLAttributes), plain(node.attrs)]
  },
  renderText: ({ node }) => plain(node.attrs),
  addNodeView: () => ReactNodeViewRenderer(MentionChip, { as: 'span' }),
  addProseMirrorPlugins() {
    return [
      Suggestion<MentionOption, MentionOption>({
        editor: this.editor,
        char: '@',
        allowSpaces: true,
        allow: ({ editor }) => !editor.isActive('codeBlock') && !editor.isActive('code'),
        command: ({ editor, range, props }) => {
          openPicker = !!props.pick
          const label = props.kind === 'date' ? '' : props.label
          editor
            .chain()
            .focus()
            .insertContentAt(range, [
              { type: 'mention', attrs: { kind: props.kind, id: props.id, label } },
              { type: 'text', text: ' ' }
            ])
            .run()
        },
        ...this.options.suggestion
      })
    ]
  }
})

const plain = (a: Record<string, unknown>) => mentionText(a.kind as MentionKind, String(a.id), String(a.label ?? ''))

function MentionChip(props: NodeViewProps) {
  return (
    <NodeViewWrapper as="span" className="mention-wrap">
      {props.node.attrs.kind === 'date' ? <DateChip {...props} /> : props.node.attrs.kind === 'jira' ? <JiraChip {...props} /> : <NoteChip {...props} />}
    </NodeViewWrapper>
  )
}

function NoteChip({ node }: NodeViewProps) {
  const { go } = useNav()
  const note = useContext(MentionNotes).find((n) => n.id === node.attrs.id)
  if (!note)
    return (
      <span className="mention mention-gone" title="Esta nota ya no existe">
        <Icon name="notes" className="h-3.5 w-3.5" />
        {node.attrs.label || 'Sin título'}
      </span>
    )
  return (
    <button type="button" className="mention" title="Abrir esta nota" onClick={() => go('notes', note.id)}>
      <Icon name="notes" className="h-3.5 w-3.5" />
      {note.title || 'Sin título'}
    </button>
  )
}

/** Un ticket de Jira: la clave y el título de ahora; al pulsarlo se abre. */
function JiraChip({ node }: NodeViewProps) {
  const { openInitiative } = useNav()
  const key = String(node.attrs.id)
  const t = useContext(MentionTickets).find((x) => x.key === key)
  const title = t?.title || String(node.attrs.label ?? '')
  const open = () => {
    if (t?.initiative) openInitiative(key)
    else if (t?.url) void call('shell.open', t.url)
  }
  const canOpen = !!t && (t.initiative || !!t.url)
  return (
    <button
      type="button"
      className={`mention${t?.done ? ' mention-done' : ''}`}
      title={canOpen ? (t?.initiative ? 'Abrir esta iniciativa' : 'Abrir en Jira') : 'Este ticket no está en la última lectura de Jira'}
      onClick={open}
      disabled={!canOpen}
    >
      <Icon name="route" className="h-3.5 w-3.5" />
      <span className="mention-key">{key}</span>
      {title}
    </button>
  )
}

/** Una fecha: al pulsarla sale el calendario para cambiarla. */
function DateChip({ node, updateAttributes }: NodeViewProps) {
  const day = String(node.attrs.id)
  const input = useRef<HTMLInputElement>(null)
  const open = () => {
    try {
      input.current?.showPicker()
    } catch {
      /* el calendario solo se puede abrir justo después de un clic o una tecla */
    }
  }
  useEffect(() => {
    if (!openPicker) return
    // Un instante después, cuando la fecha ya está en su sitio: si no, el calendario sale en una esquina.
    const t = setTimeout(() => {
      openPicker = false
      open()
    }, 60)
    return () => clearTimeout(t)
  }, [])
  return (
    <span className="mention-date">
      <button type="button" className="mention" title={`${formatDayLong(day)} · pulsa para cambiarla`} onClick={open}>
        <Icon name="calendar" className="h-3.5 w-3.5" />
        {dateMentionLabel(day, toDay(new Date()))}
      </button>
      <input ref={input} type="date" tabIndex={-1} aria-label="Cambiar la fecha" value={day} onChange={(e) => e.target.value && updateAttributes({ id: e.target.value })} />
    </span>
  )
}

export interface MentionMenuState {
  items: MentionOption[]
  rect: () => DOMRect | null
  choose: (o: MentionOption) => void
}

const MENU_TITLES: Record<MentionKind, string> = { date: 'Fecha', note: 'Notas', jira: 'Jira' }
const MENU_ICONS = { date: 'calendar', note: 'notes', jira: 'route' } as const

/** El menú que sale al escribir @, pegado al cursor. */
export function MentionMenu({ menu, index, onHover }: { menu: MentionMenuState; index: number; onHover: (i: number) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const place = () => {
      const r = menu.rect()
      const el = box.current
      if (!r || !el) return
      // Debajo del cursor; si no cabe, encima.
      const below = r.bottom + 6
      const top = below + el.offsetHeight > window.innerHeight - 8 ? Math.max(8, r.top - el.offsetHeight - 6) : below
      setPos({ top, left: Math.max(8, Math.min(r.left, window.innerWidth - el.offsetWidth - 8)) })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [menu])
  return createPortal(
    <div ref={box} role="listbox" aria-label="Mencionar" className="mention-menu" style={pos ?? { visibility: 'hidden', left: 0, top: 0 }}>
      {menu.items.map((o, i) => (
        <div key={`${o.kind}-${o.id}-${o.label}`}>
          {i === 0 || menu.items[i - 1].kind !== o.kind ? <div className="mention-menu-title">{MENU_TITLES[o.kind]}</div> : null}
          <button
            type="button"
            role="option"
            aria-selected={i === index}
            className={i === index ? 'on' : ''}
            // Si el menú aparece debajo del ratón quieto, no cambia lo marcado.
            onMouseMove={(e) => (e.movementX || e.movementY) && onHover(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => menu.choose(o)}
          >
            <Icon name={MENU_ICONS[o.kind]} className="h-3.5 w-3.5 shrink-0 text-faint" />
            <span className="min-w-0 truncate">{o.label}</span>
            {o.hint ? <span className="ml-auto shrink-0 pl-3 text-[11.5px] text-faint">{o.hint}</span> : null}
          </button>
        </div>
      ))}
    </div>,
    document.body
  )
}
