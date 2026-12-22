import { antigravityModel } from './antigravity'
import type { Settings } from './types'

/** Para qué se usa Claude: «quick» = leer y decidir qué hacer; «strong» = proponer y ejecutar soluciones. */
export type ModelTier = 'quick' | 'strong'

export const DEFAULT_QUICK_MODEL = 'claude-haiku-5-5'
export const DEFAULT_STRONG_MODEL = 'claude-opus-5-6'

export interface ModelOption {
  id: string
  label: string
}

/** Los principales: salen siempre a la vista en el chat y en Ajustes. */
export const MAIN_MODELS: ModelOption[] = [
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5 · rápido y barato' },
  { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6 · equilibrado' },
  { id: 'claude-opus-5-6', label: 'Opus 5.6 · potente' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2 · el más potente (y caro)' }
]

/** El resto de modelos de Claude que se pueden usar, del más nuevo al más antiguo. Van en «Otros modelos». */
export const OTHER_MODELS: ModelOption[] = [
  { id: 'claude-fable-5-1', label: 'Fable 5.1' },
  { id: 'claude-fable-5', label: 'Fable 5' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-opus-5', label: 'Opus 5' },
  { id: 'claude-opus-4-8', label: 'Opus 4.8' },
  { id: 'claude-opus-4-7', label: 'Opus 4.7' },
  { id: 'claude-opus-4-6', label: 'Opus 4.6' },
  { id: 'claude-opus-4-5', label: 'Opus 4.5' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-sonnet-5', label: 'Sonnet 5' },
  { id: 'claude-sonnet-4-6', label: 'Sonnet 4.6' },
  { id: 'claude-haiku-4-5', label: 'Haiku 4.5' }
]

/** Todos los modelos de Claude que se pueden elegir. */
export const MODEL_OPTIONS: ModelOption[] = [...MAIN_MODELS, ...OTHER_MODELS]

/** Modelo de Claude. Si para decidir se eligió uno de Antigravity, lo que tenga que hacer Claude va con el barato. */
export function modelFor(tier: ModelTier, s: Pick<Settings, 'model' | 'quickModel'>): string {
  if (tier === 'strong') return s.model || DEFAULT_STRONG_MODEL
  return !s.quickModel || antigravityModel(s.quickModel) ? DEFAULT_QUICK_MODEL : s.quickModel
}

/** Modelo que se usa en una conversación del chat: el que elegiste en el panel si es uno conocido; si no, el potente de Ajustes. */
export function chatModel(picked: unknown, s: Pick<Settings, 'model' | 'quickModel'>): string {
  return typeof picked === 'string' && MODEL_OPTIONS.some((m) => m.id === picked) ? picked : modelFor('strong', s)
}

/** Nombre corto para enseñarlo en el chat: «Opus 5.5». */
export function modelShortLabel(id: string): string {
  const m = MODEL_OPTIONS.find((o) => o.id === id)
  return m ? m.label.split(' · ')[0] : id
}
