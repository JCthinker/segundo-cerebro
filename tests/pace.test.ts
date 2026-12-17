import { describe, expect, it } from 'vitest'
import { BRIEF_RETRY_AFTER, CONNECTOR_CAL_EVERY, DEFAULT_MORNING_HOUR, morningDue, waitedEnough } from '../src/shared/pace'

const MIN = 60_000
const at = 1_000_000

describe('cada cuánto gasta Claude la app sola', () => {
  it('la primera vez no espera', () => {
    expect(waitedEnough(null, BRIEF_RETRY_AFTER, at)).toBe(true)
    expect(waitedEnough(undefined, CONNECTOR_CAL_EVERY, at)).toBe(true)
  })
  it('el calendario se lee cada 2 horas, no cada media hora', () => {
    expect(waitedEnough(at, CONNECTOR_CAL_EVERY, at + 30 * MIN)).toBe(false)
    expect(waitedEnough(at, CONNECTOR_CAL_EVERY, at + 90 * MIN)).toBe(false)
    // La lectura termina un poco después de la vuelta del programador: la de las 2 horas no se salta.
    expect(waitedEnough(at, CONNECTOR_CAL_EVERY, at + 119 * MIN)).toBe(true)
  })
  it('si falla la preparación del día, espera una hora', () => {
    expect(waitedEnough(at, BRIEF_RETRY_AFTER, at + 5 * MIN)).toBe(false)
    expect(waitedEnough(at, BRIEF_RETRY_AFTER, at + 60 * MIN)).toBe(true)
  })
})

describe('una sola actualización por la mañana', () => {
  const h = (hour: number, min = 0) => new Date(2026, 11, 17, hour, min)
  it('por defecto, a las 7', () => {
    expect(DEFAULT_MORNING_HOUR).toBe(7)
  })
  it('antes de la hora no hace nada', () => {
    expect(morningDue(7, h(6, 55), false)).toBe(false)
  })
  it('a partir de la hora, una vez', () => {
    expect(morningDue(7, h(7, 0), false)).toBe(true)
    expect(morningDue(7, h(7, 5), true)).toBe(false)
  })
  it('si el Mac estaba dormido a esa hora, la hace al abrirse', () => {
    expect(morningDue(7, h(10, 30), false)).toBe(true)
  })
  it('en «Nunca» no se actualiza sola', () => {
    expect(morningDue(-1, h(9), false)).toBe(false)
  })
})
