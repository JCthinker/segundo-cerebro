import { describe, expect, it } from 'vitest'
import { applyOrder, flowOrderKey, moveInOrder, moveToDay } from '../src/shared/manual-order'

const id = (s: string) => s

describe('applyOrder', () => {
  it('sin orden guardado, deja el de siempre', () => {
    expect(applyOrder(['a', 'b', 'c'], id, [])).toEqual(['a', 'b', 'c'])
  })
  it('lo colocado va en tu orden y lo nuevo entra detrás, en el orden de siempre', () => {
    expect(applyOrder(['a', 'b', 'nuevo1', 'c', 'nuevo2'], id, ['c', 'a', 'b'])).toEqual(['c', 'a', 'b', 'nuevo1', 'nuevo2'])
  })
  it('ignora claves guardadas que ya no están', () => {
    expect(applyOrder(['a', 'b'], id, ['borrada', 'b', 'a'])).toEqual(['b', 'a'])
  })
})

describe('moveInOrder', () => {
  const shown = ['x1', 'x2', flowOrderKey('ROAD-1'), 'h1', 'h2', 'm1']
  it('mueve una tarea encima de otra', () => {
    expect(moveInOrder(shown, 'h2', flowOrderKey('ROAD-1'), 'before')).toEqual(['x1', 'x2', 'h2', 'flow:ROAD-1', 'h1', 'm1'])
  })
  it('mueve una tarea debajo de otra', () => {
    expect(moveInOrder(shown, 'flow:ROAD-1', 'h2', 'after')).toEqual(['x1', 'x2', 'h1', 'h2', 'flow:ROAD-1', 'm1'])
  })
  it('soltarla sobre sí misma no cambia nada', () => {
    expect(moveInOrder(shown, 'h1', 'h1', 'after')).toEqual(shown)
  })
  it('después de moverla, el bloque se ve en el orden nuevo', () => {
    const saved = moveInOrder(shown, 'h2', 'h1', 'before')
    expect(applyOrder(['h1', 'h2', 'h3'], id, saved)).toEqual(['h2', 'h1', 'h3'])
  })
})

describe('moveToDay', () => {
  it('pone la fecha del día donde la sueltas', () => {
    expect(moveToDay({ prepDays: 0 }, '2026-12-29')).toEqual({ dueDate: '2026-12-29' })
  })
  it('quita los días de preparación para que salga justo ese día', () => {
    expect(moveToDay({ prepDays: 3 }, '2026-12-29')).toEqual({ dueDate: '2026-12-29', prepDays: 0 })
  })
  it('en «Sin fecha», le quita la fecha', () => {
    expect(moveToDay({ prepDays: 0 }, null)).toEqual({ dueDate: null })
  })
})
