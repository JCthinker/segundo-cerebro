import { describe, expect, it } from 'vitest'
import { acceptNews, newsToTask, rememberSeen, type NewsEntry } from '../src/shared/news'

const n = (p: Partial<NewsEntry>): NewsEntry => ({
  id: 'x', at: '2026-11-24T10:00:00Z', ref: 'slack:1', tool: 'Slack', from: 'Ana', summary: 'Algo', action: 'encargo', target: null, title: 'Algo', why: '', ...p
})

describe('novedades', () => {
  it('no deja pasar ruido, repetidos ni lo ya visto', () => {
    const got = acceptNews([n({ ref: 'a' }), n({ ref: 'a' }), n({ ref: 'b', action: 'noise' }), n({ ref: 'c' }), n({ ref: 'd' })], [n({ ref: 'd' })], ['c'])
    expect(got.map((x) => x.ref)).toEqual(['a'])
  })
  it('recuerda lo leído con un límite', () => {
    expect(rememberSeen(['a', 'b'], ['c', 'a', ' '], 3)).toEqual(['c', 'a', 'b'])
  })
})

describe('explainNewsPrompt', () => {
  it('incluye lo que se sabe y pide no escribir nada', async () => {
    const { explainNewsPrompt } = await import('../src/shared/news')
    const p = explainNewsPrompt({
      id: '1', at: '', ref: 'https://slack.com/x', tool: 'Slack', from: 'Ana', summary: 'Ana pide el informe',
      action: 'encargo', target: null, title: 'Informe', why: 'te lo pide a ti', context: 'Lo necesita el viernes.', quote: '¿me pasas el informe?'
    })
    expect(p).toContain('de Ana')
    expect(p).toContain('Lo necesita el viernes.')
    expect(p).toContain('«¿me pasas el informe?»')
    expect(p).toContain('No escribas ni envíes nada')
  })
})

describe('lo leído entra directo en tu lista', () => {
  it('lo que te piden es una tarea tuya', () => {
    const r = newsToTask(n({ action: 'encargo', title: 'Mandar el informe', from: 'Luis' }))
    expect(r && 'draft' in r && r.draft).toMatchObject({ kind: 'promise', title: 'Mandar el informe', targetKey: null })
    expect(r && 'draft' in r && r.draft.context).toMatch(/^De Luis\./)
  })
  it('el contexto para Jira es una tarea con el ticket propuesto', () => {
    const r = newsToTask(n({ action: 'add', summary: 'FP-204 bloqueada', target: { kind: 'road', id: 'ROAD-20', title: 'Pagos' } }))
    expect(r && 'draft' in r && r.draft).toMatchObject({ title: 'Añadir contexto: FP-204 bloqueada', targetKey: 'ROAD-20', tag: 'producto' })
  })
  it('el contexto para una tarea tuya se le añade sin crear otra', () => {
    expect(newsToTask(n({ action: 'add', target: { kind: 'item', id: 'i1', title: 'Informe' } }))).toEqual({ appendTo: 'i1' })
  })
  it('el ruido no crea nada', () => {
    expect(newsToTask(n({ action: 'noise' }))).toBeNull()
  })
})
