import { useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import type { Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Placeholder from '@tiptap/extension-placeholder'
import Image from '@tiptap/extension-image'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { TextStyle, Color } from '@tiptap/extension-text-style'
import Highlight from '@tiptap/extension-highlight'
import { FormatBar } from './FormatBar'
import { parseCsv, shouldPasteAsImage } from '@shared/paste'
import { isTableCommand, NEW_TABLE } from '@shared/note-commands'
import { mentionOptions } from '@shared/mentions'
import { toDay } from '@shared/dates'
import { stageOf, type JiraSnapshot } from '@shared/jira'
import type { Note } from '@shared/types'
import { useData } from '../api'
import { imageFiles, toDataUrl } from '../images'
import { Mention, MentionMenu, MentionNotes, MentionTickets, type MentionMenuState, type TicketInfo } from './Mentions'

export function NoteEditor({
  noteId,
  contentJson,
  notes,
  onChange
}: {
  noteId: string
  /** Todas las notas, para poder mencionarlas con @. */
  notes: Note[]
  contentJson: string
  onChange: (json: string, plain: string) => void
}) {
  const notesRef = useRef(notes)
  notesRef.current = notes
  const tickets = useTickets()
  const ticketsRef = useRef(tickets)
  ticketsRef.current = tickets
  // El menú de la @: las teclas llegan por el editor, así que lo último se guarda también en una referencia.
  const [menu, setMenuState] = useState<{ state: MentionMenuState; index: number } | null>(null)
  const menuRef = useRef(menu)
  const setMenu = (m: typeof menu) => {
    menuRef.current = m
    setMenuState(m)
  }
  const showMenu = (p: { items: MentionMenuState['items']; clientRect?: (() => DOMRect | null) | null; command: MentionMenuState['choose'] }) =>
    setMenu(p.items.length ? { state: { items: p.items, rect: () => p.clientRect?.() ?? null, choose: p.command }, index: 0 } : null)

  const editor = useEditor(
    {
      extensions: [
        StarterKit,
        TaskList,
        TaskItem.configure({ nested: true }),
        Placeholder.configure({ placeholder: 'Escribe… Usa # para títulos, - para listas, [] para tareas, /tabla para una tabla, @ para una fecha, otra nota o un ticket de Jira. Puedes pegar imágenes y tablas.' }),
        Image.configure({ allowBase64: true }),
        Table.configure({ resizable: true, cellMinWidth: 60 }),
        TableRow,
        TableHeader,
        TableCell,
        TextStyle,
        Color,
        Highlight.configure({ multicolor: true }),
        Mention.configure({
          suggestion: {
            items: ({ query }) => mentionOptions(query, notesRef.current, noteId, toDay(new Date()), ticketsRef.current),
            render: () => ({
              onStart: showMenu,
              onUpdate: showMenu,
              onExit: () => setMenu(null),
              onKeyDown: ({ event }) => {
                const m = menuRef.current
                if (!m) return false
                const n = m.state.items.length
                if (event.key === 'ArrowDown') setMenu({ ...m, index: (m.index + 1) % n })
                else if (event.key === 'ArrowUp') setMenu({ ...m, index: (m.index + n - 1) % n })
                else if (event.key === 'Enter' || event.key === 'Tab') m.state.choose(m.state.items[m.index])
                else return false
                return true
              }
            })
          }
        })
      ],
      content: parse(contentJson),
      editorProps: {
        handleKeyDown: (view, event) => {
          // «/tabla» + Intro en una línea sola la cambia por una tabla vacía.
          if (event.key !== 'Enter' || event.shiftKey) return false
          const { $from, empty } = view.state.selection
          const ed = editorRef.current
          if (!ed || !empty || $from.parent.type.name !== 'paragraph' || ed.isActive('table')) return false
          if ($from.parentOffset !== $from.parent.content.size || !isTableCommand($from.parent.textContent)) return false
          event.preventDefault()
          ed.chain()
            .focus()
            .deleteRange({ from: $from.start(), to: $from.end() })
            .insertTable({ ...NEW_TABLE, withHeaderRow: true })
            .run()
          return true
        },
        handlePaste: (_view, event) => {
          const data = event.clipboardData
          if (!data) return false
          const files = imageFiles(data.files)
          const text = data.getData('text/plain')
          if (!shouldPasteAsImage(files.map((f) => ({ mime: f.type })), text)) {
            // Un CSV pegado como texto (sin la tabla que ya trae Excel) se convierte en tabla.
            const ed = editorRef.current
            const rows = data.getData('text/html') || !ed || ed.isActive('codeBlock') ? null : parseCsv(text)
            if (!rows) return false
            event.preventDefault()
            ed!.chain().focus().insertContent(csvTable(rows)).run()
            return true
          }
          event.preventDefault()
          files.forEach((f) => insertImage(editorRef.current, f))
          return true
        },
        handleDrop: (view, event) => {
          const files = imageFiles(event.dataTransfer?.files)
          if (files.length === 0) return false
          event.preventDefault()
          const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
          files.forEach((f) => insertImage(editorRef.current, f, pos))
          return true
        }
      },
      onBlur: () => setMenu(null),
      onUpdate: ({ editor }) => onChange(JSON.stringify(editor.getJSON()), editor.getText({ blockSeparator: '\n' }))
    },
    [noteId]
  )
  editorRef.current = editor

  useEffect(() => () => editor?.destroy(), [editor])
  return (
    <div className="note-editor">
      {editor && <FormatBar editor={editor} />}
      <MentionNotes.Provider value={notes}>
        <MentionTickets.Provider value={tickets}>
          <EditorContent editor={editor} />
        </MentionTickets.Provider>
      </MentionNotes.Provider>
      {menu ? <MentionMenu menu={menu.state} index={menu.index} onHover={(index) => setMenu({ ...menu, index })} /> : null}
      {editor && <TableMenu editor={editor} />}
    </div>
  )
}

/** Botones encima de la tabla en la que está el cursor: añadir o quitar filas y columnas, o borrarla. */
function TableMenu({ editor }: { editor: Editor }) {
  const run = (fn: (c: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => fn(editor.chain().focus()).run()
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="tableMenu"
      shouldShow={({ editor }) => editor.isEditable && editor.isActive('table')}
      getReferencedVirtualElement={() => currentTable(editor)}
      appendTo={() => editor.view.dom.parentElement?.parentElement ?? document.body}
      options={{ placement: 'top-start', offset: 6, flip: false }}
      className="table-menu"
    >
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => run((c) => c.addRowAfter())}>
        + Fila
      </button>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => run((c) => c.deleteRow())}>
        − Fila
      </button>
      <span className="table-menu-sep" />
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => run((c) => c.addColumnAfter())}>
        + Columna
      </button>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => run((c) => c.deleteColumn())}>
        − Columna
      </button>
      <span className="table-menu-sep" />
      <button type="button" className="danger" onMouseDown={(e) => e.preventDefault()} onClick={() => run((c) => c.deleteTable())}>
        Borrar tabla
      </button>
    </BubbleMenu>
  )
}

/** La tabla donde está el cursor, para colocar los botones justo encima. */
function currentTable(editor: Editor): { getBoundingClientRect: () => DOMRect } | null {
  const { from } = editor.state.selection
  let el: Node | null = editor.view.domAtPos(from).node
  while (el && !(el instanceof HTMLElement && el.tagName === 'TABLE')) el = el.parentNode
  const table = el as HTMLElement | null
  return table ? { getBoundingClientRect: () => table.getBoundingClientRect() } : null
}

// El editor activo, para poder insertar la imagen cuando termina de procesarse.
const editorRef: { current: Editor | null } = { current: null }

/** Reduce la imagen si es muy grande y la mete en la nota. */
async function insertImage(editor: Editor | null, file: File, pos?: number): Promise<void> {
  if (!editor) return
  const src = await toDataUrl(file)
  const chain = editor.chain().focus()
  if (pos !== undefined) chain.insertContentAt(pos, { type: 'image', attrs: { src } }).run()
  else chain.setImage({ src }).run()
}

/** La tabla de la nota a partir de las filas del CSV; la primera fila hace de cabecera. */
function csvTable(rows: string[][]): object {
  const cell = (type: string, text: string) => ({
    type,
    // Los saltos de línea dentro de una celda se mantienen como saltos de línea.
    content: [{ type: 'paragraph', content: text.split('\n').flatMap((t, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(t ? [{ type: 'text', text: t }] : [])]) }]
  })
  return {
    type: 'table',
    content: rows.map((r, i) => ({ type: 'tableRow', content: r.map((t) => cell(i === 0 ? 'tableHeader' : 'tableCell', t)) }))
  }
}

function parse(json: string): object | string {
  if (!json) return ''
  try {
    return JSON.parse(json)
  } catch {
    return json
  }
}

/** Los tickets de Jira de la última lectura (iniciativas de ROAD, épicas y tareas de FP), sin repetir. */
function useTickets(): TicketInfo[] {
  const { data } = useData<{ snapshot: JiraSnapshot | null }>('jira.get', [], ['jira'])
  return useMemo(() => {
    const snap = data?.snapshot
    if (!snap) return []
    const out = new Map<string, TicketInfo>()
    const add = (t: TicketInfo) => !out.has(t.key) && out.set(t.key, t)
    for (const i of snap.initiatives) add({ key: i.key, title: i.title, url: i.url, initiative: true, done: stageOf(i.status) === 'done' })
    for (const e of snap.epics) add({ key: e.key, title: e.title, url: e.url, initiative: false, done: false })
    for (const t of snap.tasks) add({ key: t.key, title: t.title, url: t.url, initiative: false, done: /done|hecho|cerrad|finaliz/i.test(t.status) })
    return [...out.values()]
  }, [data])
}
