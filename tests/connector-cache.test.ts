import { describe, expect, it } from 'vitest'
import { connectorListFresh } from '../src/shared/connector-cache'

describe('lista de conexiones guardada', () => {
  const at = 1_000_000
  it('con conexiones, se fía 10 minutos', () => {
    expect(connectorListFresh(at, 3, at + 9 * 60_000)).toBe(true)
    expect(connectorListFresh(at, 3, at + 11 * 60_000)).toBe(false)
  })
  it('vacía, vuelve a preguntar enseguida', () => {
    expect(connectorListFresh(at, 0, at + 10_000)).toBe(true)
    expect(connectorListFresh(at, 0, at + 60_000)).toBe(false)
  })
})
