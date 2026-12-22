import { describe, expect, it } from 'vitest'
import { chatModel, DEFAULT_QUICK_MODEL, DEFAULT_STRONG_MODEL, MAIN_MODELS, MODEL_OPTIONS, modelFor, modelShortLabel } from '@shared/models'

describe('modelFor', () => {
  it('usa el modelo barato para decidir y el potente para resolver', () => {
    const s = { model: 'claude-opus-5-5', quickModel: 'claude-haiku-5-5' }
    expect(modelFor('quick', s)).toBe('claude-haiku-5-5')
    expect(modelFor('strong', s)).toBe('claude-opus-5-5')
  })
  it('si falta alguno, usa el de por defecto', () => {
    const s = { model: '', quickModel: '' }
    expect(modelFor('quick', s)).toBe(DEFAULT_QUICK_MODEL)
    expect(modelFor('strong', s)).toBe(DEFAULT_STRONG_MODEL)
  })
})

describe('chatModel', () => {
  const s = { model: 'claude-opus-5-5', quickModel: 'claude-haiku-5-5' }
  it('usa el modelo elegido en el chat', () => {
    expect(chatModel('claude-sonnet-5-5', s)).toBe('claude-sonnet-5-5')
  })
  it('si no eligió ninguno o no es válido, usa el potente de Ajustes', () => {
    expect(chatModel(undefined, s)).toBe('claude-opus-5-5')
    expect(chatModel('modelo-raro', s)).toBe('claude-opus-5-5')
    expect(chatModel(42, s)).toBe('claude-opus-5-5')
  })
  it('acepta también los modelos de «Otros modelos»', () => {
    expect(chatModel('claude-haiku-4-5', s)).toBe('claude-haiku-4-5')
    expect(modelShortLabel('claude-opus-4-8')).toBe('Opus 4.8')
  })
  it('da un nombre corto para el chat', () => {
    expect(modelShortLabel('claude-haiku-5-5')).toBe('Haiku 5.5')
    expect(modelShortLabel('otro')).toBe('otro')
  })
})

describe('lista de modelos', () => {
  it('no repite ninguno y los de por defecto están entre los principales', () => {
    const ids = MODEL_OPTIONS.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(MAIN_MODELS.map((m) => m.id)).toEqual(expect.arrayContaining([DEFAULT_QUICK_MODEL, DEFAULT_STRONG_MODEL]))
  })
})
