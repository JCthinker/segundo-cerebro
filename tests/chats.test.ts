import { describe, expect, it } from 'vitest'
import type { ActionRun, RunLogEntry } from '../src/shared/types'
import { pastChats } from '../src/shared/chats'

const now = new Date(2026, 10, 30, 12, 0)
const at = (d: number, h: number) => new Date(2026, 10, d, h, 0).toISOString()
const run = (id: string, status: ActionRun['status'], log: Partial<RunLogEntry>[], createdAt = at(30, 9)): ActionRun => ({
  id, itemId: null, goal: `Conversación ${id}`, mode: 'normal', status, createdAt,
  log: log.map((e) => ({ at: createdAt, type: 'user', text: 'hola', ...e }) as RunLogEntry)
})

describe('pastChats', () => {
  it('quita los planes sin lanzar y las conversaciones vacías', () => {
    const out = pastChats([run('a', 'planned', [{ type: 'plan' }]), run('b', 'error', []), run('c', 'done', [{ type: 'user' }])], now)
    expect(out.map((c) => c.id)).toEqual(['c'])
  })
  it('ordena por el último mensaje, la más reciente primero', () => {
    const viejaPeroSeguida = run('a', 'done', [{ type: 'user', at: at(28, 9) }, { type: 'user', at: at(30, 11) }], at(28, 9))
    const nueva = run('b', 'done', [{ type: 'user', at: at(30, 10) }], at(30, 10))
    expect(pastChats([nueva, viejaPeroSeguida], now).map((c) => c.id)).toEqual(['a', 'b'])
  })
  it('dice cuándo fue en llano y cuántos mensajes le escribiste', () => {
    const [hoy, ayer, antes] = pastChats(
      [
        run('a', 'done', [{ type: 'user', at: at(30, 9) }, { type: 'result', at: at(30, 9) }, { type: 'user', at: at(30, 9) }]),
        run('b', 'done', [{ type: 'user', at: at(29, 18) }]),
        run('c', 'done', [{ type: 'user', at: at(24, 8) }])
      ],
      now
    )
    expect(hoy.when).toMatch(/^hoy 09:00$/)
    expect(hoy.messages).toBe(2)
    expect(ayer.when).toMatch(/^ayer 18:00$/)
    expect(antes.when).toMatch(/24/)
  })
})
