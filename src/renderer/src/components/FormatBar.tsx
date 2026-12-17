import { useEffect, useRef, useState } from 'react'
import { useEditorState } from '@tiptap/react'
import type { Editor } from '@tiptap/react'

/** Colores de letra: se leen bien sobre el fondo oscuro de la app. */
const TEXT_COLORS = [
  { name: 'Rojo', value: '#f2777a' },
  { name: 'Naranja', value: '#f0b45a' },
  { name: 'Verde', value: '#5fc98a' },
  { name: 'Azul', value: '#6aa8f0' },
  { name: 'Morado', value: '#b48cf0' },
  { name: 'Gris', value: '#8a8a90' }
]

/** Colores de fondo para resaltar: suaves para que el texto siga leyéndose. */
const HIGHLIGHTS = [
  { name: 'Amarillo', value: 'rgb(240 200 80 / 0.32)' },
  { name: 'Verde', value: 'rgb(95 201 138 / 0.28)' },
  { name: 'Azul', value: 'rgb(106 168 240 / 0.3)' },
  { name: 'Rosa', value: 'rgb(242 119 122 / 0.3)' },
  { name: 'Morado', value: 'rgb(180 140 240 / 0.3)' }
]

/** Barra con botones de formato encima de la nota: títulos, negrita, color, resaltado y listas. */
export function FormatBar({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      color: (e.getAttributes('textStyle').color as string | undefined) ?? null,
      highlight: (e.getAttributes('highlight').color as string | undefined) ?? null,
      bullets: e.isActive('bulletList'),
      numbers: e.isActive('orderedList'),
      tasks: e.isActive('taskList')
    })
  })
  const c = () => editor.chain().focus()

  return (
    <div className="format-bar" onMouseDown={(e) => (e.target as HTMLElement).closest('button') && e.preventDefault()}>
      <Btn on={s.h1} title="Título" onClick={() => c().toggleHeading({ level: 1 }).run()}>
        T1
      </Btn>
      <Btn on={s.h2} title="Subtítulo" onClick={() => c().toggleHeading({ level: 2 }).run()}>
        T2
      </Btn>
      <Sep />
      <Btn on={s.bold} title="Negrita (⌘B)" onClick={() => c().toggleBold().run()}>
        <b>B</b>
      </Btn>
      <Btn on={s.italic} title="Cursiva (⌘I)" onClick={() => c().toggleItalic().run()}>
        <i>I</i>
      </Btn>
      <Btn on={s.underline} title="Subrayado (⌘U)" onClick={() => c().toggleUnderline().run()}>
        <u>S</u>
      </Btn>
      <Btn on={s.strike} title="Tachado" onClick={() => c().toggleStrike().run()}>
        <s>T</s>
      </Btn>
      <Sep />
      <Palette
        title="Color de letra"
        label={<span style={{ color: s.color ?? undefined, borderBottom: `3px solid ${s.color ?? 'var(--muted)'}` }}>A</span>}
        colors={TEXT_COLORS}
        current={s.color}
        swatch={(v) => ({ color: v, fontWeight: 600 })}
        swatchText="A"
        onPick={(v) => c().setColor(v).run()}
        onClear={() => c().unsetColor().run()}
      />
      <Palette
        title="Resaltar"
        label={<span style={{ background: s.highlight ?? 'rgb(240 200 80 / 0.32)', padding: '0 4px', borderRadius: 3 }}>ab</span>}
        colors={HIGHLIGHTS}
        current={s.highlight}
        swatch={(v) => ({ background: v })}
        swatchText=""
        onPick={(v) => c().setHighlight({ color: v }).run()}
        onClear={() => c().unsetHighlight().run()}
      />
      <Sep />
      <Btn on={s.bullets} title="Viñetas" onClick={() => c().toggleBulletList().run()}>
        •≡
      </Btn>
      <Btn on={s.numbers} title="Lista numerada" onClick={() => c().toggleOrderedList().run()}>
        1≡
      </Btn>
      <Btn on={s.tasks} title="Lista de tareas" onClick={() => c().toggleTaskList().run()}>
        ☑
      </Btn>
      <Sep />
      <Btn title="Quitar todo el formato del texto elegido" onClick={() => c().unsetAllMarks().clearNodes().run()}>
        Limpiar
      </Btn>
    </div>
  )
}

function Btn({ on, title, onClick, children }: { on?: boolean; title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" title={title} aria-pressed={on} className={on ? 'on' : ''} onClick={onClick}>
      {children}
    </button>
  )
}

function Sep() {
  return <span className="format-bar-sep" />
}

/** Botón que abre una fila de colores para elegir. */
function Palette({ title, label, colors, current, swatch, swatchText, onPick, onClear }: {
  title: string
  label: React.ReactNode
  colors: { name: string; value: string }[]
  current: string | null
  swatch: (v: string) => React.CSSProperties
  swatchText: string
  onPick: (v: string) => void
  onClear: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const pick = (fn: () => void) => {
    fn()
    setOpen(false)
  }
  return (
    <div className="format-bar-palette" ref={ref}>
      <button type="button" title={title} className={open ? 'on' : ''} onClick={() => setOpen(!open)}>
        {label} <span className="format-bar-caret">▾</span>
      </button>
      {open ? (
        <div className="format-bar-pop">
          {colors.map((col) => (
            <button
              key={col.value}
              type="button"
              title={col.name}
              className={`format-bar-swatch ${current === col.value ? 'on' : ''}`}
              style={swatch(col.value)}
              onClick={() => pick(() => onPick(col.value))}
            >
              {swatchText}
            </button>
          ))}
          <button type="button" className="format-bar-clear" onClick={() => pick(onClear)}>
            Sin color
          </button>
        </div>
      ) : null}
    </div>
  )
}
