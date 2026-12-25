import { describe, expect, it } from 'vitest'
import {
  cleanVoiceText,
  dayHeading,
  ENTER_QUIET_MS,
  enterSaves,
  filterVoiceNotes,
  groupByDay,
  matchesQuery,
  parseDraft,
  shortcutFromKey,
  shortcutSymbols,
  voiceNoteTitle
} from '../src/shared/voice-notes'

const note = (plain: string, createdAt: string) => ({ plain, createdAt })
const key = (code: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) => ({
  key: code, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods
})

describe('buscar notas de voz', () => {
  it('«reunion» encuentra «Reunión», sin mirar mayúsculas ni tildes', () => {
    expect(matchesQuery(note('Mañana REUNIÓN con Ana', '2026-12-20T10:00:00Z'), 'reunion')).toBe(true)
    expect(matchesQuery(note('Reunión', '2026-12-20T10:00:00Z'), 'REUNIÓN')).toBe(true)
  })

  it('tienen que estar todas las palabras, en cualquier orden', () => {
    const n = note('Llamar a Ana por el presupuesto', '2026-12-20T10:00:00Z')
    expect(matchesQuery(n, 'presupuesto ana')).toBe(true)
    expect(matchesQuery(n, 'presupuesto luis')).toBe(false)
  })

  it('sin texto, valen todas', () => {
    expect(matchesQuery(note('lo que sea', '2026-12-20T10:00:00Z'), '   ')).toBe(true)
  })

  it('filtra por días (incluidos los dos) y pone las más recientes primero', () => {
    const list = [
      note('a', new Date(2026, 11, 18, 9).toISOString()),
      note('b', new Date(2026, 11, 20, 9).toISOString()),
      note('c', new Date(2026, 11, 20, 18).toISOString()),
      note('d', new Date(2026, 11, 22, 9).toISOString())
    ]
    expect(filterVoiceNotes(list, { desde: '2026-12-20', hasta: '2026-12-20' }).map((n) => n.plain)).toEqual(['c', 'b'])
    expect(filterVoiceNotes(list, { desde: '2026-12-19' }).map((n) => n.plain)).toEqual(['d', 'c', 'b'])
    expect(filterVoiceNotes(list).map((n) => n.plain)).toEqual(['d', 'c', 'b', 'a'])
  })

  it('respeta el límite de resultados', () => {
    const list = Array.from({ length: 30 }, (_, i) => note(`n${i}`, new Date(2026, 0, 1, 0, i).toISOString()))
    expect(filterVoiceNotes(list, { limite: 3 })).toHaveLength(3)
    expect(filterVoiceNotes(list)).toHaveLength(20)
    expect(filterVoiceNotes(list, { limite: 0 })).toHaveLength(1)
  })
})

describe('lista por días', () => {
  it('agrupa por día, de más reciente a más antiguo', () => {
    const g = groupByDay([
      { createdAt: new Date(2026, 11, 20, 9).toISOString() },
      { createdAt: new Date(2026, 11, 22, 9).toISOString() },
      { createdAt: new Date(2026, 11, 20, 18).toISOString() }
    ])
    expect(g.map((x) => [x.day, x.notes.length])).toEqual([
      ['2026-12-22', 1],
      ['2026-12-20', 2]
    ])
  })

  it('llama «Hoy» y «Ayer» a los días cercanos', () => {
    expect(dayHeading('2026-12-25', '2026-12-25', '2026-12-24')).toBe('Hoy')
    expect(dayHeading('2026-12-24', '2026-12-25', '2026-12-24')).toBe('Ayer')
    expect(dayHeading('2026-12-22', '2026-12-25', '2026-12-24')).toBe("Martes, 22 de diciembre")
    expect(dayHeading('2025-12-22', '2026-12-25', '2026-12-24')).toContain('2025')
  })
})

describe('guardar con Enter', () => {
  it('no guarda si acaba de entrar texto (un salto de párrafo del dictado)', () => {
    expect(enterSaves('hola', 1000, 1000 + ENTER_QUIET_MS - 1)).toBe(false)
  })
  it('guarda cuando el texto lleva un momento quieto', () => {
    expect(enterSaves('hola', 1000, 1000 + ENTER_QUIET_MS)).toBe(true)
  })
  it('con el campo vacío no hace nada', () => {
    expect(enterSaves('  \n ', 0, 10_000)).toBe(false)
  })
})

describe('borrador', () => {
  it('recupera lo guardado', () => {
    expect(parseDraft(JSON.stringify({ text: 'idea', privada: true, at: '2026-12-25T10:00:00Z' }))).toEqual({ text: 'idea', privada: true, at: '2026-12-25T10:00:00Z' })
  })
  it('vacío, roto o sin texto: no hay borrador', () => {
    expect(parseDraft(null)).toBeNull()
    expect(parseDraft('{roto')).toBeNull()
    expect(parseDraft(JSON.stringify({ text: '   ' }))).toBeNull()
  })
})

describe('texto y título de la nota', () => {
  it('quita espacios y líneas sobrantes en los bordes, pero no los párrafos de dentro', () => {
    expect(cleanVoiceText('\n  uno\r\n\r\ndos  \n')).toBe('uno\n\ndos')
  })
  it('el título lleva día y hora', () => {
    expect(voiceNoteTitle(new Date(2026, 11, 25, 9, 5))).toBe('Nota de voz · 25 dic, 09:05')
  })
})

describe('atajo', () => {
  it('se arma con los modificadores en orden fijo', () => {
    expect(shortcutFromKey(key('KeyN', { ctrlKey: true, altKey: true, metaKey: true }))).toBe('Control+Alt+Command+N')
    expect(shortcutFromKey(key('Digit5', { metaKey: true, shiftKey: true }))).toBe('Shift+Command+5')
    expect(shortcutFromKey(key('F13', { ctrlKey: true }))).toBe('Control+F13')
  })
  it('con Opción, usa la tecla física aunque el carácter sea raro', () => {
    expect(shortcutFromKey({ ...key('KeyN', { altKey: true, ctrlKey: true }), key: '˜' })).toBe('Control+Alt+N')
  })
  it('sin Ctrl, Opción ni Cmd no vale (chocaría al escribir)', () => {
    expect(shortcutFromKey(key('KeyN'))).toBeNull()
    expect(shortcutFromKey(key('KeyN', { shiftKey: true }))).toBeNull()
  })
  it('solo modificadores: aún no hay atajo', () => {
    expect(shortcutFromKey({ ...key('MetaLeft', { metaKey: true }), key: 'Meta' })).toBeNull()
  })
  it('se enseña con los símbolos del Mac', () => {
    expect(shortcutSymbols('Control+Alt+Command+N')).toBe('⌃⌥⌘N')
    expect(shortcutSymbols(null)).toBeNull()
  })
})
