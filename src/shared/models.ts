import { antigravityModel } from './antigravity'
import type { Settings } from './types'

/** Para qué se usa Claude: «quick» = leer y decidir qué hacer; «strong» = proponer y ejecutar soluciones. */
export type ModelTier = 'quick' | 'strong'

export const DEFAULT_QUICK_MODEL = 'claude-haiku-5-5'
export const DEFAULT_STRONG_MODEL = 'claude-opus-5-5'

/** Modelos que se ofrecen en Ajustes. */
export const MODEL_OPTIONS: { id: string; label: string }[] = [
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5 · rápido y barato' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5 · equilibrado' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5 · el más potente' }
]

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
