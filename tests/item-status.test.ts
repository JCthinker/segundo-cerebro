import { describe, expect, it } from 'vitest'
import { DEFAULT_DISMISS_REASON, itemPatchFromClaude } from '../src/shared/item-status'

describe('itemPatchFromClaude', () => {
  it('descartar guarda el motivo que da el usuario', () => {
    expect(itemPatchFromClaude({ status: 'dismissed', reason: ' No es mío ' })).toEqual({ status: 'dismissed', dismissReason: 'No es mío' })
  })
  it('descartar sin motivo deja uno por defecto', () => {
    expect(itemPatchFromClaude({ status: 'dismissed' })).toEqual({ status: 'dismissed', dismissReason: DEFAULT_DISMISS_REASON })
  })
  it('aceptar una propuesta la deja activa sin motivo', () => {
    expect(itemPatchFromClaude({ status: 'active', reason: 'da igual' })).toEqual({ status: 'active' })
  })
  it('solo incluye lo que cambia', () => {
    expect(itemPatchFromClaude({ dueDate: null, title: '  ' })).toEqual({ dueDate: null })
  })
})
