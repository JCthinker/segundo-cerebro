import { describe, expect, it } from 'vitest'
import { addPendingNote, decidedLabel, deleteNoteQuestion, detectedRef, REPLACED_BY_REVIEW, settlePendingNote, splitDetected } from '../src/shared/notes'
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
