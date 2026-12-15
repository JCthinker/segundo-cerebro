import { describe, expect, it } from 'vitest'
import { addPendingNote, deleteNoteQuestion, settlePendingNote } from '../src/shared/notes'

describe('deleteNoteQuestion', () => {
  it('pregunta aunque la nota no tenga nada dentro', () => {
    expect(deleteNoteQuestion('Ideas', 0)).toBe('¿Borrar «Ideas»? No se puede deshacer.')
  })

  it('nombra las notas sin título', () => {
    expect(deleteNoteQuestion('  ', 0)).toBe('¿Borrar esta nota sin título? No se puede deshacer.')
  })

  it('avisa de las notas que tiene dentro', () => {
    expect(deleteNoteQuestion('Proyecto', 1)).toContain('También se borrarán la nota que tiene dentro.')
    expect(deleteNoteQuestion('Proyecto', 3)).toContain('También se borrarán las 3 notas que tiene dentro.')
  })
})

describe('notas pendientes de que Claude las lea al cerrarlas', () => {
  it('editar varias veces la misma nota la apunta una sola vez', () => {
    expect(addPendingNote(addPendingNote(addPendingNote([], 'a'), 'a'), 'b')).toEqual(['a', 'b'])
  })

  it('al leerla deja de estar pendiente', () => {
    expect(settlePendingNote(['a', 'b'], 'a', 'v1', 'v1')).toEqual(['b'])
  })

  it('si se editó mientras Claude la leía, sigue pendiente', () => {
    expect(settlePendingNote(['a'], 'a', 'v1', 'v2')).toEqual(['a'])
  })

  it('una nota borrada no se queda pendiente', () => {
    expect(settlePendingNote(['a'], 'a', 'v1', null)).toEqual([])
  })
})
