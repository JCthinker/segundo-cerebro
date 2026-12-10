import { describe, expect, it } from 'vitest'
import { isTableCommand } from '../src/shared/note-commands'

describe('atajo /tabla en notas', () => {
  it('reconoce «/tabla» aunque tenga mayúsculas o espacios', () => {
    expect(isTableCommand('/tabla')).toBe(true)
    expect(isTableCommand('  /Tabla ')).toBe(true)
  })
  it('no salta con otro texto en la línea', () => {
    expect(isTableCommand('tabla')).toBe(false)
    expect(isTableCommand('/tabla de precios')).toBe(false)
    expect(isTableCommand('mira la /tabla')).toBe(false)
    expect(isTableCommand('')).toBe(false)
  })
})
