import { describe, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bridgeScript, findSameOpen, newItemFromClaude, withCerebroServer } from '../src/shared/claude-desktop'
import { handleRpc, isAllowedRequest } from '../src/shared/mcp-rpc'

describe('tareas que apunta Claude', () => {
  it('entran como propuesta, de tipo tarea por defecto', () => {
    expect(newItemFromClaude({ titulo: '  Enviar informe a Ana ', contexto: 'Lo pidió en la reunión' })).toMatchObject({
      kind: 'task', title: 'Enviar informe a Ana', status: 'proposed', sourceTool: 'Claude', context: 'Lo pidió en la reunión', dueDate: null
    })
  })
  it('entiende el tipo aunque venga con o sin tilde', () => {
    expect(newItemFromClaude({ titulo: 'x', tipo: 'Decision' }).kind).toBe('decision')
    expect(newItemFromClaude({ titulo: 'x', tipo: 'decisión' }).kind).toBe('decision')
    expect(newItemFromClaude({ titulo: 'x', tipo: 'encargo', fecha: '2026-12-04' })).toMatchObject({ kind: 'promise', dueDate: '2026-12-04' })
  })
  it('rechaza lo que no tiene sentido con un mensaje claro', () => {
    expect(() => newItemFromClaude({})).toThrow('Falta el título')
    expect(() => newItemFromClaude({ titulo: 'x', tipo: 'reunión' })).toThrow('Tipo no válido')
    expect(() => newItemFromClaude({ titulo: 'x', fecha: 'el jueves' })).toThrow('AAAA-MM-DD')
  })
  it('no duplica una tarea que ya está abierta', () => {
    const items = [
      { title: 'Enviar el informe trimestral a Ana', status: 'active' as const },
      { title: 'Revisar presupuesto', status: 'done' as const }
    ]
    expect(findSameOpen('Mandar a Ana el informe trimestral', items)?.title).toBe('Enviar el informe trimestral a Ana')
    expect(findSameOpen('Revisar presupuesto', items)).toBeNull()
  })
})

describe('configuración de la app de Claude', () => {
  const entry = { command: '/Applications/Segundo Cerebro.app/Contents/MacOS/Segundo Cerebro', args: ['/x/claude-bridge.cjs'], env: { ELECTRON_RUN_AS_NODE: '1' } }
  it('se añade sin tocar el resto', () => {
    const next = withCerebroServer({ preferences: { a: 1 }, mcpServers: { otro: { command: 'y' } } }, entry)
    expect(next).toEqual({ preferences: { a: 1 }, mcpServers: { otro: { command: 'y' }, 'segundo-cerebro': entry } })
  })
  it('no reescribe nada si ya estaba bien', () => {
    expect(withCerebroServer({ mcpServers: { 'segundo-cerebro': entry } }, entry)).toBeNull()
  })
  it('funciona con una configuración vacía', () => {
    expect(withCerebroServer({}, entry)).toEqual({ mcpServers: { 'segundo-cerebro': entry } })
  })
})

describe('puente entre la app de Claude y Segundo Cerebro', () => {
  const runBridge = (port: number, input: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'cerebro-bridge-'))
    const file = join(dir, 'bridge.cjs')
    writeFileSync(file, bridgeScript(port, ''))
    return new Promise<string[]>((resolve) => {
      const child = spawn(process.execPath, [file])
      let out = ''
      child.stdout.on('data', (c) => (out += c))
      child.on('close', () => resolve(out.split('\n').filter(Boolean)))
      child.stdin.end(input)
    })
  }

  it('pasa los mensajes a la app y devuelve sus respuestas', async () => {
    const tools = [{ name: 'eco', description: '', inputSchema: {}, run: (a: Record<string, unknown>) => a }]
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        if (!isAllowedRequest(req.headers, port)) return res.writeHead(403).end()
        const r = handleRpc(JSON.parse(body), tools)
        if (!r) return res.writeHead(202).end()
        res.writeHead(200).end(JSON.stringify(r))
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as { port: number }).port
    const lines = await runBridge(
      port,
      [
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
        JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'eco', arguments: { x: 'hola\nadiós' } } })
      ].join('\n') + '\n'
    )
    server.close()
    const replies = lines.map((l) => JSON.parse(l)).sort((a, b) => a.id - b.id)
    expect(replies).toHaveLength(2)
    expect(replies[0].result.serverInfo.name).toBe('segundo-cerebro')
    expect(JSON.parse(replies[1].result.content[0].text)).toEqual({ x: 'hola\nadiós' })
  })

  it('si la app está cerrada, lo dice en vez de quedarse colgado', async () => {
    const server = createServer()
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as { port: number }).port
    server.close()
    const lines = await runBridge(port, JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' }) + '\n')
    expect(JSON.parse(lines[0])).toMatchObject({ id: 7, error: { message: expect.stringContaining('no está abierto') } })
  }, 30_000)
})
