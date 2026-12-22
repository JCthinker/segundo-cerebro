import { describe, expect, it } from 'vitest'
import { chatNote, chatNotesNote, cleanChatNotes, noteOptions, noteQuery, notesInText, splitChatNotes } from '../src/shared/chat-notes'

const plan = { id: 'a', title: 'Plan' }
const planQ1 = { id: 'b', title: 'Plan Q1' }

describe('mencionar notas en el chat', () => {
  it('sabe cuándo se está escribiendo una mención', () => {
    expect(noteQuery('@', 1, [])).toEqual({ from: 0, query: '' })
    expect(noteQuery('resume @plan q', 14, [])).toEqual({ from: 7, query: 'plan q' })
    expect(noteQuery('escribe a ana@empresa', 21, [])).toBeNull()
    expect(noteQuery('@plan\notra cosa', 15, [])).toBeNull()
    expect(noteQuery('hola', 4, [])).toBeNull()
    expect(noteQuery('@plan', 0, [])).toBeNull()
  })
  it('una vez elegida, seguir escribiendo no vuelve a abrir el menú, pero otra @ sí', () => {
    expect(noteQuery('@Plan ', 6, [plan])).toBeNull()
    expect(noteQuery('@Plan resúmela', 14, [plan])).toBeNull()
    expect(noteQuery('@Plan y @gro', 12, [plan])).toEqual({ from: 8, query: 'gro' })
  })
  it('ofrece solo notas, y nunca las privadas', () => {
    const notes = [
      { id: 'a', title: 'Reunión de hoy', aiReadable: true },
      { id: 'b', title: 'Reunión sueldo', aiReadable: false }
    ]
    expect(noteOptions('reunion', notes, '2026-12-22').map((o) => o.id)).toEqual(['a'])
    expect(noteOptions('', notes, '2026-12-22').map((o) => o.id)).toEqual(['a'])
    expect(noteOptions('hoy', notes, '2026-12-22').every((o) => o.kind === 'note')).toBe(true)
  })
  it('distingue títulos parecidos y palabras que solo empiezan igual', () => {
    expect(splitChatNotes('Mira @Plan Q1, y ya', [plan, planQ1])).toEqual([{ text: 'Mira ' }, { text: '@Plan Q1', note: planQ1 }, { text: ', y ya' }])
    expect(notesInText('@Plan Q1', [plan, planQ1])).toEqual([planQ1])
    expect(notesInText('@Planificación', [plan])).toEqual([])
  })
  it('dos notas con el mismo título cuentan las dos', () => {
    const other = { id: 'c', title: 'Plan' }
    expect(notesInText('compara @Plan con @Plan', [plan, other])).toEqual([plan, other])
  })
  it('si se borra la mención, la nota no se manda', () => {
    expect(notesInText('nada', [plan])).toEqual([])
    expect(notesInText('@Plan y otra vez @Plan', [plan])).toEqual([plan])
  })
  it('descarta las que no existen o son privadas', () => {
    const get = (id: string) => (id === 'a' ? { aiReadable: true } : id === 'b' ? { aiReadable: false } : null)
    expect(cleanChatNotes([plan, plan, planQ1, { id: 'zz', title: 'x' }, null, 3], get)).toEqual([plan])
    expect(cleanChatNotes(undefined, get)).toEqual([])
  })
  it('a Claude le dice qué nota es', () => {
    expect(chatNotesNote([])).toBe('')
    expect(chatNotesNote([plan])).toContain('«Plan» (id a)')
    expect(chatNote({ id: 'a', title: '  ' }).title).toBe('Sin título')
  })
})
