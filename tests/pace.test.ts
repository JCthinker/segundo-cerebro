import { describe, expect, it } from 'vitest'
import { BRIEF_RETRY_AFTER, CONNECTOR_CAL_EVERY, waitedEnough } from '../src/shared/pace'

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
