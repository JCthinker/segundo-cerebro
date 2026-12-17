import { app } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import * as db from './db'
import { dataChanged } from './events'
import { hasFreeAccount, MAIN_ACCOUNT, pickAccount, restUntil, type ClaudeAccount, type Exhausted } from '@shared/accounts'

/**
 * Cuentas de Claude que usa la app. La primera es la de Claude Code en este Mac; las demás
 * se añaden en Ajustes y cada una guarda su sesión en su propia carpeta, sin tocar la tuya.
 */

/** Hasta cuándo está agotada cada cuenta. Solo en memoria: al reabrir la app se vuelve a probar. */
const exhausted: Exhausted = {}
let mainEmail: string | null = null

function extraAccounts(): ClaudeAccount[] {
  try {
    const v = JSON.parse(db.getSetting('claudeAccounts') ?? '[]')
    return Array.isArray(v) ? v.filter((a) => a && typeof a.id === 'string') : []
  } catch {
    return []
  }
}

function saveExtras(list: ClaudeAccount[]): void {
  db.setSetting('claudeAccounts', JSON.stringify(list))
}

export function allAccounts(): ClaudeAccount[] {
  return [{ id: MAIN_ACCOUNT, email: mainEmail }, ...extraAccounts()]
}

/** La cuenta que toca usar ahora. */
export function currentAccount(): string {
  return pickAccount(allAccounts().map((a) => a.id), exhausted, Date.now())
}

/** Se ha quedado sin uso: hasta que se recupere, se usa la siguiente. Devuelve si queda otra libre. */
export function markExhausted(id: string, resetsAt?: number | string | null): boolean {
  const before = currentAccount()
  exhausted[id] = restUntil(resetsAt, Date.now())
  if (currentAccount() !== before) dataChanged('settings')
  return hasFreeAccount(allAccounts().map((a) => a.id), exhausted, Date.now())
}

export function exhaustedUntil(id: string): string | null {
  const t = exhausted[id]
  return t && Date.parse(t) > Date.now() ? t : null
}

/** Carpeta de la sesión de una cuenta añadida (la de este Mac usa la normal de Claude Code). */
export function accountDir(id: string): string | undefined {
  if (id === MAIN_ACCOUNT) return undefined
  const dir = join(app.getPath('userData'), 'claude-cuentas', id)
  mkdirSync(dir, { recursive: true })
  shareUserSetup(dir)
  return dir
}

/** Tus skills, ajustes y plugins de Claude Code también valen con las otras cuentas. */
function shareUserSetup(dir: string): void {
  const home = join(homedir(), '.claude')
  for (const name of ['settings.json', 'CLAUDE.md', 'skills', 'agents', 'commands', 'plugins']) {
    const from = join(home, name)
    const to = join(dir, name)
    if (existsSync(from) && !existsSync(to)) {
      try {
        symlinkSync(from, to)
      } catch {
        // si no se puede, esa cuenta funciona igual, solo que sin eso
      }
    }
  }
}

export function claudeBinary(): string {
  const base = app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked') : app.getAppPath()
  return join(base, 'node_modules', '@anthropic-ai', `claude-agent-sdk-${process.platform}-${process.arch}`, 'claude')
}

function authEnv(dir: string | undefined): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.ANTHROPIC_API_KEY
  if (dir) env.CLAUDE_CONFIG_DIR = dir
  return env
}

async function authStatus(dir: string | undefined): Promise<{ loggedIn: boolean; email: string | null }> {
  return new Promise((resolve) => {
    execFile(claudeBinary(), ['auth', 'status', '--json'], { env: authEnv(dir), timeout: 20_000 }, (_err, stdout) => {
      try {
        const s = JSON.parse(stdout)
        resolve({ loggedIn: !!s.loggedIn, email: typeof s.email === 'string' ? s.email : null })
      } catch {
        resolve({ loggedIn: false, email: null })
      }
    })
  })
}

/** Averigua el correo de la cuenta de este Mac, para enseñarlo en Ajustes. */
export async function refreshMainEmail(): Promise<void> {
  const s = await authStatus(undefined)
  mainEmail = s.loggedIn ? s.email : null
}

let adding: Promise<ClaudeAccount> | null = null

/** Abre el navegador para iniciar sesión con otra cuenta y la guarda cuando termina. */
export function addAccount(): Promise<ClaudeAccount> {
  adding ??= doAdd().finally(() => (adding = null))
  return adding
}

async function doAdd(): Promise<ClaudeAccount> {
  const id = randomUUID().slice(0, 8)
  const dir = accountDir(id)!
  const fail = (msg: string) => {
    rmSync(dir, { recursive: true, force: true })
    return new Error(msg)
  }
  await new Promise<void>((resolve, reject) => {
    const p = spawn(claudeBinary(), ['auth', 'login', '--claudeai'], { env: authEnv(dir), stdio: ['ignore', 'ignore', 'ignore'] })
    const t = setTimeout(() => p.kill(), 10 * 60_000)
    p.on('error', (e) => {
      clearTimeout(t)
      reject(e)
    })
    p.on('exit', () => {
      clearTimeout(t)
      resolve()
    })
  }).catch(() => {
    throw fail('No se pudo abrir el inicio de sesión de Claude.')
  })
  const s = await authStatus(dir)
  if (!s.loggedIn) throw fail('No se completó el inicio de sesión. Vuelve a intentarlo.')
  await refreshMainEmail().catch(() => undefined)
  const all = allAccounts()
  if (s.email && all.some((a) => a.email === s.email)) {
    await logout(dir)
    throw fail(`La cuenta ${s.email} ya estaba añadida. Inicia sesión con otra.`)
  }
  const account = { id, email: s.email }
  saveExtras([...extraAccounts(), account])
  dataChanged('settings')
  return account
}

function logout(dir: string): Promise<void> {
  return new Promise((resolve) => execFile(claudeBinary(), ['auth', 'logout'], { env: authEnv(dir), timeout: 20_000 }, () => resolve()))
}

/** Quita una cuenta añadida: cierra su sesión y borra su carpeta. La de este Mac no se quita. */
export async function removeAccount(id: string): Promise<void> {
  if (id === MAIN_ACCOUNT) return
  const dir = join(app.getPath('userData'), 'claude-cuentas', id)
  if (existsSync(dir)) {
    await logout(dir)
    rmSync(dir, { recursive: true, force: true })
  }
  delete exhausted[id]
  saveExtras(extraAccounts().filter((a) => a.id !== id))
  dataChanged('settings')
}

/** Para Ajustes: las cuentas en orden, cuál se está usando y cuáles están agotadas. */
export function accountsView(): { accounts: (ClaudeAccount & { inUse: boolean; restUntil: string | null })[] } {
  const now = currentAccount()
  return { accounts: allAccounts().map((a) => ({ ...a, inUse: a.id === now, restUntil: exhaustedUntil(a.id) })) }
}
