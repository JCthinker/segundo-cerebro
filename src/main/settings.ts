import type { Settings } from '@shared/types'
import * as db from './db'
import { decrypt, encrypt } from './secrets'
import { DEFAULT_QUICK_MODEL, DEFAULT_STRONG_MODEL } from '@shared/models'
import { DEFAULT_MORNING_HOUR } from '@shared/pace'


export function getSettings(): Settings {
  return {
    aiMode: (db.getSetting('aiMode') as Settings['aiMode']) ?? 'claude-code',
    hasApiKey: !!db.getSetting('apiKey'),
    model: db.getSetting('model') ?? DEFAULT_STRONG_MODEL,
    quickModel: db.getSetting('quickModel') ?? DEFAULT_QUICK_MODEL,
    briefHour: Number(db.getSetting('briefHour') ?? DEFAULT_MORNING_HOUR),
    dayUpdates: db.getSetting('dayUpdates') === '1',
    useClaudeCodeConnections: db.getSetting('useClaudeCodeConnections') === '1',
    claudeConnectorsOff: parseList(db.getSetting('claudeConnectorsOff')),
    onboarded: db.getSetting('onboarded') === '1'
  }
}

export function updateSettings(patch: Partial<Settings> & { apiKey?: string | null }): Settings {
  if (patch.aiMode) db.setSetting('aiMode', patch.aiMode)
  if (patch.model !== undefined) db.setSetting('model', patch.model.trim() || DEFAULT_STRONG_MODEL)
  if (patch.quickModel !== undefined) db.setSetting('quickModel', patch.quickModel.trim() || DEFAULT_QUICK_MODEL)
  if (patch.briefHour !== undefined) db.setSetting('briefHour', String(patch.briefHour))
  if (patch.dayUpdates !== undefined) db.setSetting('dayUpdates', patch.dayUpdates ? '1' : '0')
  if (patch.useClaudeCodeConnections !== undefined) db.setSetting('useClaudeCodeConnections', patch.useClaudeCodeConnections ? '1' : '0')
  if (patch.claudeConnectorsOff !== undefined) db.setSetting('claudeConnectorsOff', JSON.stringify([...new Set(patch.claudeConnectorsOff)]))
  if (patch.onboarded !== undefined) db.setSetting('onboarded', patch.onboarded ? '1' : '0')
  if (patch.apiKey !== undefined) db.setSetting('apiKey', patch.apiKey ? encrypt(patch.apiKey.trim()) : null)
  return getSettings()
}

/**
 * Una sola vez: se pasa a «una actualización por la mañana, a las 7».
 * Si tenías la hora de antes por defecto (las 8), pasa a las 7; si elegiste otra, se respeta.
 */
export function moveToMorningOnly(): void {
  if (db.getSetting('morningOnlyV1')) return
  if (db.getSetting('briefHour') === '8') db.setSetting('briefHour', String(DEFAULT_MORNING_HOUR))
  db.setSetting('morningOnlyV1', '1')
}

export function getApiKey(): string | null {
  const v = db.getSetting('apiKey')
  return v ? decrypt(v) : null
}

function parseList(v: string | null | undefined): string[] {
  try {
    const a = JSON.parse(v ?? '[]')
    return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}
