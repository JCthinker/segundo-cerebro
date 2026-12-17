import { describe, expect, it } from 'vitest'
import { accountLabel, hasFreeAccount, isLimitError, MAIN_ACCOUNT, pickAccount, restUntil } from '@shared/accounts'

const now = Date.parse('2026-12-17T10:00:00Z')
const later = '2026-12-17T12:00:00Z'
const past = '2026-12-17T09:00:00Z'

describe('pickAccount', () => {
  it('usa la primera si no está agotada', () => {
    expect(pickAccount(['main', 'b'], {}, now)).toBe('main')
  })
  it('pasa a la siguiente cuando la primera está agotada', () => {
    expect(pickAccount(['main', 'b', 'c'], { main: later }, now)).toBe('b')
    expect(pickAccount(['main', 'b', 'c'], { main: later, b: later }, now)).toBe('c')
  })
  it('vuelve a la primera cuando se recupera', () => {
    expect(pickAccount(['main', 'b'], { main: past }, now)).toBe('main')
  })
  it('si están todas agotadas, la que se recupera antes', () => {
    expect(pickAccount(['main', 'b'], { main: '2026-12-17T15:00:00Z', b: later }, now)).toBe('b')
  })
  it('sin cuentas, la de este Mac', () => {
    expect(pickAccount([], {}, now)).toBe(MAIN_ACCOUNT)
  })
})

describe('hasFreeAccount', () => {
  it('dice si queda alguna libre', () => {
    expect(hasFreeAccount(['main', 'b'], { main: later }, now)).toBe(true)
    expect(hasFreeAccount(['main', 'b'], { main: later, b: later }, now)).toBe(false)
  })
})

describe('restUntil', () => {
  it('usa la hora que da Claude, en segundos o en milisegundos', () => {
    const t = Date.parse(later)
    expect(restUntil(t / 1000, now)).toBe(new Date(t).toISOString())
    expect(restUntil(t, now)).toBe(new Date(t).toISOString())
    expect(restUntil(later, now)).toBe(new Date(t).toISOString())
  })
  it('sin hora (o ya pasada), una hora', () => {
    expect(restUntil(undefined, now)).toBe('2026-12-17T11:00:00.000Z')
    expect(restUntil(Date.parse(past), now)).toBe('2026-12-17T11:00:00.000Z')
  })
})

describe('isLimitError', () => {
  it('reconoce los avisos de límite de uso', () => {
    expect(isLimitError("You've hit your limit · resets 3pm")).toBe(true)
    expect(isLimitError('API Error: 429 rate_limit_error')).toBe(true)
    expect(isLimitError('Claude AI usage limit reached|1734450000')).toBe(true)
  })
  it('no confunde otros errores', () => {
    expect(isLimitError('fetch failed')).toBe(false)
    expect(isLimitError('Not logged in · Please run /login')).toBe(false)
  })
})

describe('accountLabel', () => {
  it('enseña el correo o un nombre', () => {
    expect(accountLabel({ id: 'x', email: 'a@b.com' }, 1)).toBe('a@b.com')
    expect(accountLabel({ id: 'x', email: null }, 1)).toBe('Cuenta 2')
    expect(accountLabel({ id: MAIN_ACCOUNT, email: null }, 0)).toBe('La cuenta de este Mac')
  })
})
