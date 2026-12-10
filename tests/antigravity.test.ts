import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { antigravityError, antigravityModel, parseAnswer, parseModels } from '@shared/antigravity'
import { DEFAULT_QUICK_MODEL, modelFor } from '@shared/models'
import { antigravityStatus, askAntigravity } from '../src/main/agent/antigravity'

const schema = { type: 'object', required: ['items'], properties: { items: { type: 'array' } } }

describe('elegir un modelo de Antigravity', () => {
  it('distingue los de Antigravity de los de Claude', () => {
    expect(antigravityModel('agy:gemini-3.8-flash-high')).toBe('gemini-3.8-flash-high')
    expect(antigravityModel('claude-haiku-5-5')).toBeNull()
    expect(antigravityModel('agy:--mode')).toBeNull()
  })
  it('lo que sigue haciendo Claude va con su modelo barato', () => {
    expect(modelFor('quick', { model: '', quickModel: 'agy:gemini-3.8-flash-high' })).toBe(DEFAULT_QUICK_MODEL)
  })
  it('lee la lista de modelos', () => {
    expect(parseModels('Available models:\ngemini-4-neon-high           Gemini 4 Neon (High)\n\n')).toEqual([{ id: 'agy:gemini-4-neon-high', label: 'Gemini 4 Neon (High)' }])
  })
})

describe('respuesta de Antigravity', () => {
  it('devuelve lo estructurado', () => {
    expect(parseAnswer('{"status":"SUCCESS","response":"x","structured_output":{"items":[]}}', schema).structured).toEqual({ items: [] })
  })
  it('falla si hubo error, si no hay respuesta o si falta el formato', () => {
    expect(() => parseAnswer('{"status":"ERROR","error":"quota exceeded"}')).toThrow('quota')
    expect(() => parseAnswer('')).toThrow()
    expect(() => parseAnswer('{"status":"SUCCESS","response":"hola"}', schema)).toThrow('formato')
    expect(() => parseAnswer('{"status":"SUCCESS","structured_output":{"items":"no"}}', schema)).toThrow('formato')
  })
  it('explica los fallos habituales', () => {
    expect(antigravityError('authentication required')).toMatch(/sesión iniciada/)
    expect(antigravityError('429 quota')).toMatch(/límite/)
  })
})

describe('programa de Antigravity (simulado)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-test-'))
  const fake = (body: string) => {
    const p = join(dir, `agy-${Math.random().toString(36).slice(2)}`)
    writeFileSync(p, `#!${process.execPath}\n${body}`)
    chmodSync(p, 0o755)
    process.env.CEREBRO_AGY = p
  }
  afterEach(() => void delete process.env.CEREBRO_AGY)

  it('manda el modelo y el texto, desde una carpeta vacía que luego se borra', async () => {
    const log = join(dir, 'log.json')
    fake(`require('fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));
console.log(JSON.stringify({ status: 'SUCCESS', response: '', structured_output: { items: [1] } }))`)
    const r = await askAntigravity({ model: 'gemini-x', system: 'Rol', prompt: 'Texto "raro" $HOME', schema })
    expect(r.structured).toEqual({ items: [1] })
    const { args, cwd } = JSON.parse(readFileSync(log, 'utf8'))
    expect(args[1]).toContain('Texto "raro" $HOME')
    expect(args).toEqual(expect.arrayContaining(['gemini-x', '--sandbox', JSON.stringify(schema)]))
    expect(args.join(' ')).not.toContain('dangerously')
    expect(existsSync(cwd)).toBe(false)
  })
  it('sin sesión, lo dice claro y Ajustes lo enseña sin filtrar el texto enviado', async () => {
    fake(`console.error('authentication required'); process.exit(1)`)
    await expect(askAntigravity({ model: 'gemini-x', system: 'Rol', prompt: 'secreto' })).rejects.toThrow('sesión iniciada')
    expect((await antigravityStatus()).error).toMatch(/sesión iniciada/)
  })
})
