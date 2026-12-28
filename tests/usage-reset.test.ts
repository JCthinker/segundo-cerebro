import { describe, expect, it } from 'vitest'
import { resetLabel } from '../src/shared/usage-reset'

const now = Date.parse('2026-12-28T10:00:00Z')
const inMins = (m: number) => resetLabel(new Date(now + m * 60_000).toISOString(), now)

describe('resetLabel', () => {
  it('dice las horas y minutos que quedan', () => {
    expect(inMins(45)).toBe('se reinicia en 45 min')
    expect(inMins(120)).toBe('se reinicia en 2 h')
    expect(inMins(135)).toBe('se reinicia en 2 h 15 min')
  })
  it('con más de un día, días y horas', () => {
    expect(inMins(3 * 1440 + 4 * 60 + 20)).toBe('se reinicia en 3 d 4 h')
    expect(inMins(1440)).toBe('se reinicia en 1 d')
  })
  it('no dice nada si no se sabe o ya ha pasado', () => {
    expect(resetLabel(null, now)).toBe('')
    expect(resetLabel('nada', now)).toBe('')
    expect(inMins(0)).toBe('')
    expect(inMins(-5)).toBe('')
  })
})
