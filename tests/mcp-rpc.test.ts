import { describe, expect, it } from 'vitest'
import { handleRpc, isAllowedRequest, type RpcTool } from '../src/shared/mcp-rpc'

const tools: RpcTool[] = [
  { name: 'eco', description: 'Devuelve lo recibido', inputSchema: { type: 'object' }, run: (a) => ({ recibido: a.x }) },
  { name: 'roto', description: 'Falla', inputSchema: { type: 'object' }, run: () => { throw new Error('No existe esa tarea') } }
]

describe('handleRpc', () => {
  it('se presenta y dice que tiene herramientas', () => {
    const r = handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, tools)
    expect(r?.result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} } })
  })
  it('lista las herramientas sin la función interna', () => {
    const r = handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, tools) as { result: { tools: object[] } }
    expect(r.result.tools).toEqual([
      { name: 'eco', description: 'Devuelve lo recibido', inputSchema: { type: 'object' } },
      { name: 'roto', description: 'Falla', inputSchema: { type: 'object' } }
    ])
  })
  it('ejecuta una herramienta y devuelve el resultado como texto', () => {
    const r = handleRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'eco', arguments: { x: 'hola' } } }, tools)
    expect(JSON.parse((r?.result as { content: { text: string }[] }).content[0].text)).toEqual({ recibido: 'hola' })
  })
  it('un fallo de la herramienta se devuelve como error legible', () => {
    const r = handleRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'roto' } }, tools)
    expect(r?.result).toMatchObject({ isError: true, content: [{ text: 'No existe esa tarea' }] })
  })
  it('herramienta desconocida es un error', () => {
    expect(handleRpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nada' } }, tools)?.error).toBeDefined()
  })
  it('los avisos no llevan respuesta', () => {
    expect(handleRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, tools)).toBeNull()
  })
})

describe('isAllowedRequest', () => {
  it('acepta programas de este Mac', () => {
    expect(isAllowedRequest({ host: '127.0.0.1:47821' }, 47821)).toBe(true)
    expect(isAllowedRequest({ host: 'localhost:47821' }, 47821)).toBe(true)
  })
  it('rechaza páginas web y otros nombres de host', () => {
    expect(isAllowedRequest({ host: '127.0.0.1:47821', origin: 'https://malo.com' }, 47821)).toBe(false)
    expect(isAllowedRequest({ host: 'malo.com:47821' }, 47821)).toBe(false)
  })
})
