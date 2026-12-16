import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = new Map<string, string>()
const notes: Record<string, { id: string; title: string; plain: string; updatedAt: string; aiReadable: boolean }> = {}
const extractToInbox = vi.fn(async (_: { text: string }) => 1)
const runAgent = vi.fn(async (_: { prompt: string }) => ({ structured: { suggestions: [], entries: [] } }))
const searchNotes = vi.fn((..._: unknown[]) => [])

vi.mock('electron', () => ({}))
vi.mock('../src/main/db', () => ({
  getSetting: (k: string) => store.get(k) ?? null,
  setSetting: (k: string, v: string | null) => (v === null ? store.delete(k) : store.set(k, v)),
  getNote: (id: string) => notes[id] ?? null,
  listNotes: () => Object.values(notes),
  listItems: () => [],
  searchNotes,
  markNoteExtracted: () => undefined
}))
vi.mock('../src/main/events', () => ({ dataChanged: () => undefined, emit: () => undefined }))
vi.mock('../src/main/jira', () => ({ getSnapshot: () => null }))
vi.mock('../src/main/settings', () => ({ getSettings: () => ({}) }))
vi.mock('../src/main/flow-now', () => ({ currentFlow: () => [], hideCurrentFlow: () => null }))
vi.mock('../src/main/agent/connectors', () => ({}))
vi.mock('../src/main/agent/context', () => ({ baseSystem: (r: string) => r }))
vi.mock('../src/main/agent/extract', () => ({ extractToInbox, dismissedWithReason: () => [] }))
vi.mock('../src/main/agent/client', () => ({
  runAgent,
  setupError: (m: string) => new Error(m),
  friendlyError: (e: Error) => e.message,
  markAiFailure: () => undefined,
  markAiOk: () => undefined
}))
// Las herramientas del chat se guardan tal cual para poder llamarlas.
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  tool: (name: string, _d: string, _s: unknown, run: unknown) => ({ name, run }),
  createSdkMcpServer: (o: unknown) => o
}))

const { extractNote, noteClosed, noteEdited } = await import('../src/main/note-extract')
const { reviewNote } = await import('../src/main/meetings')
const { suggestRules } = await import('../src/main/agent/suggest-rules')
const { cerebroServer } = await import('../src/main/agent/app-mcp')

const settle = () => new Promise((r) => setTimeout(r, 10))
const useTool = async (name: string, args: unknown) => {
  const { tools } = cerebroServer({ allowWrites: false }) as unknown as { tools: { name: string; run: (a: unknown) => Promise<{ content: { text: string }[] }> }[] }
  return (await tools.find((t) => t.name === name)!.run(args)).content[0].text
}

describe('notas privadas: la IA no las lee', () => {
  beforeEach(() => {
    store.clear()
    vi.clearAllMocks()
    notes.priv = { id: 'priv', title: 'Sueldo', plain: 'secreto secretísimo', updatedAt: '2026-12-01', aiReadable: false }
    notes.pub = { id: 'pub', title: 'Grooming', plain: 'texto normal de la nota', updatedAt: '2026-12-01', aiReadable: true }
  })

  it('al cerrarla no se lee; si luego se permite, se lee', async () => {
    noteEdited('priv')
    noteClosed('priv')
    await settle()
    expect(extractToInbox).not.toHaveBeenCalled()
    notes.priv.aiReadable = true
    noteClosed('priv')
    await settle()
    expect(extractToInbox).toHaveBeenCalledTimes(1)
  })

  it('tampoco al analizarla o repartirla a mano', async () => {
    await expect(extractNote('priv')).rejects.toThrow('privada')
    await expect(reviewNote('priv')).rejects.toThrow('privada')
    expect(extractToInbox).not.toHaveBeenCalled()
    expect(runAgent).not.toHaveBeenCalled()
  })

  it('no entra en las sugerencias para Mi flujo', async () => {
    await suggestRules()
    const { prompt } = runAgent.mock.calls[0][0]
    expect(prompt).toContain('Grooming')
    expect(prompt).not.toMatch(/Sueldo|secreto/)
  })

  it('el chat no puede abrirla ni encontrarla', async () => {
    expect(await useTool('get_note', { id: 'priv' })).not.toMatch(/Sueldo|secreto/)
    expect(await useTool('get_note', { id: 'pub' })).toContain('texto normal')
    await useTool('search_notes', { query: 'secreto' })
    expect(searchNotes).toHaveBeenCalledWith('secreto', 8, true)
  })
})
