import { describe, expect, it } from 'vitest'
import { amountsFromResult, summarizeUsage, usageSince, type UsageEntry } from '../src/shared/usage-log'

const entry = (at: string, task: string, cost: number, tokens = 100): UsageEntry => ({ at, task, model: 'm', input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, cost })

describe('registro de consumo de Claude', () => {
  it('suma todos los modelos y se queda con el que más gasta', () => {
    const u = amountsFromResult({
      total_cost_usd: 0.3,
      modelUsage: {
        haiku: { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 100, cacheCreationInputTokens: 0, costUSD: 0.01 },
        opus: { inputTokens: 20, outputTokens: 50, cacheReadInputTokens: 1000, cacheCreationInputTokens: 200, costUSD: 0.29 }
      }
    })
    expect(u).toEqual({ input: 30, output: 55, cacheRead: 1100, cacheWrite: 200, cost: 0.3, model: 'opus' })
  })

  it('sin datos no se inventa nada', () => {
    expect(amountsFromResult({})).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, model: '' })
  })

  it('en el chat cuenta solo lo de este mensaje', () => {
    const a = { input: 10, output: 10, cacheRead: 100, cacheWrite: 50, cost: 0.1 }
    const b = { input: 15, output: 30, cacheRead: 300, cacheWrite: 60, cost: 0.25 }
    expect(usageSince(null, a)).toEqual(a)
    const d = usageSince(a, b)
    expect(d.input).toBe(5)
    expect(d.output).toBe(20)
    expect(d.cacheRead).toBe(200)
    expect(d.cacheWrite).toBe(10)
    expect(d.cost).toBeCloseTo(0.15)
    // Si el total vuelve a empezar, cuenta lo nuevo entero.
    expect(usageSince(b, a)).toEqual(a)
  })

  it('agrupa hoy y la semana, de lo que más gasta a lo que menos', () => {
    const now = new Date(2026, 11, 21, 15, 0)
    const iso = (d: number, h: number) => new Date(2026, 11, d, h).toISOString()
    const s = summarizeUsage(
      [entry(iso(10, 9), 'Viejo', 5), entry(iso(16, 9), 'Jira', 1), entry(iso(21, 8), 'Jira', 0.5), entry(iso(21, 10), 'Chat', 2), entry(iso(21, 11), 'Chat', 1)],
      now
    )
    expect(s.today.map((r) => [r.task, r.times])).toEqual([
      ['Chat', 2],
      ['Jira', 1]
    ])
    expect(s.todayTotal.cost).toBeCloseTo(3.5)
    expect(s.week.find((r) => r.task === 'Jira')?.times).toBe(2)
    expect(s.week.some((r) => r.task === 'Viejo')).toBe(false)
    expect(s.weekTotal.tokens).toBe(400)
  })
})
