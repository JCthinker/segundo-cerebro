import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { antigravityError, parseAnswer, parseModels, type AntigravityStatus } from '@shared/antigravity'

/**
 * Antigravity se usa siempre a través de su programa oficial («agy»), con la sesión que el usuario
 * inició en él: es lo que permiten las condiciones de Google. La app nunca lee ni guarda esa sesión.
 */
function executable(): string | null {
  const places = [process.env.CEREBRO_AGY, join(homedir(), '.local/bin/agy'), '/opt/homebrew/bin/agy', '/usr/local/bin/agy']
  return places.find((p): p is string => !!p && existsSync(p)) ?? null
}

function run(args: string[], cwd: string, timeout: number, signal?: AbortSignal): Promise<string> {
  const bin = executable()
  if (!bin) return Promise.reject(new Error('ENOENT'))
  const env = { ...process.env }
  delete env.ANTHROPIC_API_KEY
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { cwd, env, timeout, signal, maxBuffer: 20_000_000 }, (err, stdout, stderr) => {
      // Si falla, el motivo puede venir en la respuesta (JSON) o en los avisos. No usar err.message: lleva dentro el texto enviado.
      if (!err || stdout.trim().startsWith('{')) resolve(stdout)
      else reject(new Error(err.killed ? 'timeout' : stderr.trim() || `Antigravity falló (${err.code ?? 'sin código'})`))
    })
    child.stdin?.end()
  })
}

let lastError: string | null = null

/** Una pregunta suelta a un modelo de Antigravity, en una carpeta vacía y sin poder cambiar nada del ordenador. */
export async function askAntigravity(o: {
  model: string
  system: string
  prompt: string
  schema?: Record<string, unknown>
  signal?: AbortSignal
}): Promise<{ text: string; structured: unknown }> {
  const dir = await mkdtemp(join(tmpdir(), 'cerebro-agy-'))
  try {
    const prompt = `${o.system}\n\nResponde directamente con lo que se te da aquí: no uses herramientas ni leas archivos.\n\n${o.prompt}`
    const args = ['-p', prompt, '--model', o.model, '--output-format', 'json', '--mode', 'plan', '--sandbox', '--disable-slash-commands', '--print-timeout', '4m']
    if (o.schema) args.push('--json-schema', JSON.stringify(o.schema))
    const r = parseAnswer(await run(args, dir, 250_000, o.signal), o.schema)
    lastError = null
    return r
  } catch (e) {
    lastError = antigravityError(e instanceof Error ? e.message : String(e))
    throw new Error(lastError)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Para Ajustes: si está instalado y qué modelos ofrece. */
export async function antigravityStatus(): Promise<AntigravityStatus> {
  if (!executable()) return { installed: false, models: [], error: null }
  try {
    const models = parseModels(await run(['models'], tmpdir(), 20_000))
    return { installed: true, models, error: lastError ?? (models.length ? null : 'Antigravity no ha dado ningún modelo. Abre una terminal, ejecuta «agy» y entra con tu cuenta de Google.') }
  } catch (e) {
    return { installed: true, models: [], error: antigravityError(e instanceof Error ? e.message : String(e)) }
  }
}
