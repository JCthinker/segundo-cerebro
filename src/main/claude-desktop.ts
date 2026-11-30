import { app } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CLAUDE_LINK_PORT } from './claude-link'
import { bridgeScript, withCerebroServer } from '../shared/claude-desktop'

const BUNDLE_ID = 'com.segundocerebro.app'

/**
 * Deja Segundo Cerebro conectado a las conversaciones de la app de escritorio de Claude.
 * Solo en la app instalada (no en pruebas) y solo si Claude está instalado en este Mac.
 * Claude lo verá la próxima vez que se abra.
 */
export function connectClaudeDesktop(): void {
  if (!app.isPackaged || process.env.CEREBRO_DEMO || process.env.CEREBRO_DATA_DIR) return
  try {
    const claudeDir = join(homedir(), 'Library', 'Application Support', 'Claude')
    if (!existsSync(claudeDir)) return
    const bridge = join(app.getPath('userData'), 'claude-bridge.cjs')
    const script = bridgeScript(CLAUDE_LINK_PORT, BUNDLE_ID)
    if (!existsSync(bridge) || readFileSync(bridge, 'utf8') !== script) writeFileSync(bridge, script)

    const file = join(claudeDir, 'claude_desktop_config.json')
    let config: Record<string, unknown> = {}
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
      // Si no es lo que esperamos, mejor no tocarlo.
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
      config = parsed as Record<string, unknown>
    }
    const next = withCerebroServer(config, { command: process.execPath, args: [bridge], env: { ELECTRON_RUN_AS_NODE: '1' } })
    if (!next) return
    const tmp = `${file}.cerebro-tmp`
    writeFileSync(tmp, JSON.stringify(next, null, 2))
    renameSync(tmp, file)
  } catch (e) {
    // Si el archivo de Claude está roto o no se puede escribir, la app sigue igual.
    console.warn('No se pudo conectar con la app de Claude:', (e as Error).message)
  }
}
