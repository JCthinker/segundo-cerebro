import { useEffect } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Placeholder from '@tiptap/extension-placeholder'
import Image from '@tiptap/extension-image'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { fitSize, shouldPasteAsImage } from '@shared/paste'

export function NoteEditor({
  noteId,
  contentJson,
  onChange
}: {
  noteId: string
  contentJson: string
  onChange: (json: string, plain: string) => void
}) {
  const editor = useEditor(
    {
      extensions: [
        StarterKit,
        TaskList,
        TaskItem.configure({ nested: true }),
        Placeholder.configure({ placeholder: 'Escribe… Usa # para títulos, - para listas, [] para tareas. Puedes pegar imágenes y tablas.' }),
        Image.configure({ allowBase64: true }),
        Table.configure({ resizable: false }),
        TableRow,
        TableHeader,
        TableCell
      ],
      content: parse(contentJson),
      editorProps: {
        handlePaste: (_view, event) => {
          const data = event.clipboardData
          if (!data) return false
          const files = imageFiles(data.files)
          if (!shouldPasteAsImage(files.map((f) => ({ mime: f.type })), data.getData('text/plain'))) return false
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
      onUpdate: ({ editor }) => onChange(JSON.stringify(editor.getJSON()), editor.getText({ blockSeparator: '\n' }))
    },
    [noteId]
  )
  editorRef.current = editor

  useEffect(() => () => editor?.destroy(), [editor])
  return <EditorContent editor={editor} />
}

// El editor activo, para poder insertar la imagen cuando termina de procesarse.
const editorRef: { current: Editor | null } = { current: null }

function imageFiles(list: FileList | null | undefined): File[] {
  return Array.from(list ?? []).filter((f) => f.type.startsWith('image/'))
}

/** Reduce la imagen si es muy grande y la mete en la nota. */
async function insertImage(editor: Editor | null, file: File, pos?: number): Promise<void> {
  if (!editor) return
  const src = await toDataUrl(file)
  const chain = editor.chain().focus()
  if (pos !== undefined) chain.insertContentAt(pos, { type: 'image', attrs: { src } }).run()
  else chain.setImage({ src }).run()
}

async function toDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const { width, height } = fitSize(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return canvas.toDataURL('image/webp', 0.85)
}

function parse(json: string): object | string {
  if (!json) return ''
  try {
    return JSON.parse(json)
  } catch {
    return json
  }
}
