import { describe, expect, it } from 'vitest'
import { isNewFromClaude, itemTag } from '../src/shared/tags'

const it0 = { title: 'Algo', context: null, sourceRef: null, sourceTool: null }

describe('itemTag', () => {
  it('es Producto si menciona o viene de Jira', () => {
    expect(itemTag({ ...it0, title: 'Revisar ROAD-142 antes del grooming' })).toBe('producto')
    expect(itemTag({ ...it0, context: 'Sale de FP-31' })).toBe('producto')
    expect(itemTag({ ...it0, sourceTool: 'Jira' })).toBe('producto')
    expect(itemTag({ ...it0, sourceRef: 'https://empresa.atlassian.net/browse/X-1' })).toBe('producto')
  })

  it('es JC si es algo tuyo', () => {
    expect(itemTag({ ...it0, title: 'Mandar el informe a Ana', sourceTool: 'Slack' })).toBe('jc')
  })

  it('respeta la que eliges a mano', () => {
    expect(itemTag({ ...it0, title: 'ROAD-1', tag: 'jc' })).toBe('jc')
    expect(itemTag({ ...it0, tag: 'producto' })).toBe('producto')
  })
})

describe('marca «Nueva»', () => {
  const now = new Date('2026-11-29T12:00:00Z')
  it('sale en lo que añade Claude los dos primeros días', () => {
    expect(isNewFromClaude({ sourceType: 'mcp', createdAt: '2026-11-28T12:00:00Z' }, now)).toBe(true)
    expect(isNewFromClaude({ sourceType: 'note', createdAt: '2026-11-26T12:00:00Z' }, now)).toBe(false)
  })
  it('no sale en lo que añades tú', () => {
    expect(isNewFromClaude({ sourceType: 'manual', createdAt: '2026-11-29T11:00:00Z' }, now)).toBe(false)
  })
})
