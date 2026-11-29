import { describe, expect, it } from 'vitest'
import { itemTag } from '../src/shared/tags'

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
