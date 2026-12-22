import { describe, expect, it } from 'vitest'
import { addPendingNote, decidedLabel, deleteNoteQuestion, detectedRef, reorderIds, REPLACED_BY_REVIEW, settlePendingNote, sortNotes, splitDetected } from '../src/shared/notes'
import type { Item } from '../src/shared/types'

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

describe('tareas detectadas en una nota', () => {
  const item = (id: string, p: Partial<Item> = {}) => ({ id, sourceRef: 'n1', status: 'active', ...p }) as Item
  const ids = (l: Item[]) => l.map((i) => i.id)

  it('separa lo que falta por aceptar o rechazar de lo ya aceptado o hecho', () => {
    const r = splitDetected([item('nueva', { needsReview: true }), item('aceptada'), item('hecha', { needsReview: true, status: 'done' }), item('otra', { sourceRef: 'n2', needsReview: true })], 'n1')
    expect(ids(r.toReview)).toEqual(['nueva'])
    expect(ids(r.accepted)).toEqual(['aceptada', 'hecha'])
  })

  it('lo rechazado se queda en la nota para recuperarlo; lo recién rechazado no se mueve de sitio', () => {
    const items = [item('a', { needsReview: true, status: 'dismissed' })]
    expect(splitDetected(items, 'n1')).toEqual({ toReview: [], accepted: [], rejected: items })
    expect(ids(splitDetected(items, 'n1', ['a']).toReview)).toEqual(['a'])
    expect(splitDetected(items, 'n1', ['a']).rejected).toEqual([])
  })

  it('lo sustituido al revisar y repartir no cuenta como rechazado', () => {
    const items = [item('a', { status: 'dismissed', dismissReason: REPLACED_BY_REVIEW })]
    expect(splitDetected(items, 'n1')).toEqual({ toReview: [], accepted: [], rejected: [] })
  })

  it('resume lo ya decidido en una línea', () => {
    expect(decidedLabel(3, 1)).toBe('3 aceptadas · 1 rechazada')
    expect(decidedLabel(1, 0)).toBe('1 aceptada')
    expect(decidedLabel(0, 2)).toBe('2 rechazadas')
  })

  it('lo que sale de una nota apunta a la nota aunque mencione un ticket o un enlace', () => {
    expect(detectedRef('note', 'n1', 'https://docs.google.com/document/d/x')).toBe('n1')
    expect(detectedRef('note', 'n1', 'FP-12')).toBe('n1')
    expect(detectedRef('mcp', null, 'FP-12')).toBe('FP-12')
    expect(detectedRef('transcript', 'Acta', null)).toBe('Acta')
  })
})

describe('orden de las notas', () => {
  const n = (id: string, title: string, createdAt: string, extra: Partial<{ pinned: boolean; position: number | null; updatedAt: string }> = {}) => ({
    id, title, createdAt, updatedAt: extra.updatedAt ?? createdAt, pinned: extra.pinned ?? false, position: extra.position ?? null
  })
  const a = n('a', 'Zapatos', '2026-01-01')
  const b = n('b', 'árbol', '2026-03-01')
  const c = n('c', 'Mesa', '2026-02-01')
  const ids = (l: { id: string }[]) => l.map((x) => x.id)

  it('de más nuevas a más antiguas y al revés', () => {
    expect(ids(sortNotes([a, b, c], 'newest'))).toEqual(['b', 'c', 'a'])
    expect(ids(sortNotes([a, b, c], 'oldest'))).toEqual(['a', 'c', 'b'])
  })

  it('por nombre, sin que importen tildes ni mayúsculas', () => {
    expect(ids(sortNotes([a, b, c], 'alpha'))).toEqual(['b', 'c', 'a'])
  })

  it('las fijadas siempre arriba, sea cual sea el orden', () => {
    const pa = { ...a, pinned: true }
    for (const s of ['manual', 'newest', 'oldest', 'alpha'] as const) expect(sortNotes([b, c, pa], s)[0].id).toBe('a')
  })

  it('a mi gusto: primero las colocadas a mano, luego el resto por última edición', () => {
    const list = [n('x', 'X', '2026-01-01', { updatedAt: '2026-05-01' }), n('y', 'Y', '2026-01-01', { position: 1 }), n('z', 'Z', '2026-01-01', { position: 0 })]
    expect(ids(sortNotes(list, 'manual'))).toEqual(['z', 'y', 'x'])
  })

  it('reordenar al soltar antes o después de otra', () => {
    expect(reorderIds(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b'])
    expect(reorderIds(['a', 'b', 'c'], 'a', 'c', 'after')).toEqual(['b', 'c', 'a'])
    expect(reorderIds(['a', 'b'], 'x', 'a', 'after')).toEqual(['a', 'x', 'b'])
  })
})
