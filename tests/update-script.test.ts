import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installerScript } from '../src/shared/update-script'

// Un proceso que no existe: el guion no tiene que esperar a que se cierre nada.
const GONE_PID = 999_999

let dir: string
let target: string
let fresh: string

/** Ejecuta el guion con un «curl» falso que responde lo que diría GitHub (o falla si no hay respuesta). */
function run(expected: string, githubReply: string | null): void {
  const bin = join(dir, 'bin')
  mkdirSync(bin, { recursive: true })
  const reply = join(dir, 'reply.json')
  if (githubReply === null) rmSync(reply, { force: true })
  else writeFileSync(reply, githubReply)
  writeFileSync(join(bin, 'curl'), `#!/bin/sh\n[ -f "${reply}" ] || exit 22\ncat "${reply}"\n`)
  chmodSync(join(bin, 'curl'), 0o755)
  const script = installerScript({ pid: GONE_PID, repo: 'x/y', relaunch: false })
  execFileSync('/bin/sh', ['-c', script, 'install', target, fresh, expected], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }
  })
}

const installed = () => readFileSync(join(target, 'cual'), 'utf8')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cerebro-update-'))
  target = join(dir, 'Aplicaciones', 'Segundo Cerebro.app')
  fresh = join(dir, 'descarga', 'Segundo Cerebro.app')
  mkdirSync(target, { recursive: true })
  mkdirSync(fresh, { recursive: true })
  writeFileSync(join(target, 'cual'), 'vieja')
  writeFileSync(join(fresh, 'cual'), 'nueva')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('guion de instalación', () => {
  it('instala si GitHub dice que la descargada sigue siendo la última', () => {
    run('1.2.0', '{\n  "url": "x",\n  "tag_name": "v1.2.0",\n  "name": "Versión 1.2.0"\n}')
    expect(installed()).toBe('nueva')
    expect(existsSync(`${target}.old`)).toBe(false)
  })

  it('entiende la respuesta de GitHub también sin espacios ni saltos de línea', () => {
    run('1.2.0', '{"url":"x","tag_name":"v1.2.0","body":null}')
    expect(installed()).toBe('nueva')
  })

  it('no instala si la última ya es otra', () => {
    run('1.2.0', '{ "tag_name": "v1.1.5" }')
    expect(installed()).toBe('vieja')
    expect(existsSync(fresh)).toBe(true)
  })

  it('no instala si no puede preguntar a GitHub', () => {
    run('1.2.0', null)
    expect(installed()).toBe('vieja')
  })

  it('sin versión que comprobar (ya se comprobó justo antes), instala directamente', () => {
    run('', null)
    expect(installed()).toBe('nueva')
  })
})
